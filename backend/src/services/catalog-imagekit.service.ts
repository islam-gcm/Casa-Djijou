import { randomUUID } from "node:crypto";
import { Buffer } from "node:buffer";
import {optimizeCatalogImageLosslessly} from "./catalog-image-optimization.service.js";
import { catalogImageTypes, maxCatalogImageBytes, type CatalogImageAsset, type CatalogImageMime, type CatalogImageRef, type ImageUploadResult, type ImageVerificationResult } from "../models/catalog/imagekit.model.js";
import type { TrackihaOwnerPrincipal } from "../models/identity/trackiha-owner.model.js";

const uploadUrl = "https://upload.imagekit.io/api/v1/files/upload";
const managementOrigin = "https://api.imagekit.io";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const assetId = /^[A-Za-z0-9_-]{1,128}$/;
const generatedFilename = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$/;
const extension = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;
const maxResponseBytes = 256_000;
const maxDimension = 10_000;
const maxPixels = 40_000_000;

export type ImageKitConfig = Readonly<{ privateKey: string; urlEndpoint: string; storeId: string }>;
export type CatalogImageVerifier = (owner: TrackihaOwnerPrincipal, images: readonly CatalogImageRef[]) => Promise<ImageVerificationResult>;
export type CatalogImageService = {
  verify: CatalogImageVerifier;
  upload(owner: TrackihaOwnerPrincipal, mime: unknown, bytes: unknown): Promise<ImageUploadResult>;
};

export const isCatalogImageMime = (value: unknown): value is CatalogImageMime =>
  typeof value === "string" && (catalogImageTypes as readonly string[]).includes(value);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const positiveInt = (value: unknown, max: number): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= max;

const canonicalEndpoint = (value: string): string => {
  // V1 uses the default ImageKit account delivery endpoint, never an arbitrary host
  // or a client-provided URL. Canonical URLs are untransformed, query-free originals.
  if (!/^https:\/\/ik\.imagekit\.io\/[A-Za-z0-9_-]+\/?$/.test(value)) throw new Error("Invalid IMAGEKIT_URL_ENDPOINT");
  return value.replace(/\/$/, "");
};

const signatureMatches = (mime: CatalogImageMime, bytes: Buffer): boolean => {
  if (bytes.length < 12 || bytes.length > maxCatalogImageBytes) return false;
  switch (mime) {
    case "image/jpeg":
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
        bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
    case "image/png":
      return bytes.length >= 45 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
        bytes.readUInt32BE(8) === 13 && bytes.toString("ascii", 12, 16) === "IHDR" &&
        positiveInt(bytes.readUInt32BE(16), maxDimension) && positiveInt(bytes.readUInt32BE(20), maxDimension) &&
        bytes.readUInt32BE(16) * bytes.readUInt32BE(20) <= maxPixels &&
        bytes.readUInt32BE(bytes.length - 12) === 0 && bytes.toString("ascii", bytes.length - 8, bytes.length - 4) === "IEND";
    case "image/webp":
      return bytes.length >= 20 && bytes.toString("ascii", 0, 4) === "RIFF" &&
        bytes.readUInt32LE(4) === bytes.length - 8 && bytes.toString("ascii", 8, 12) === "WEBP" &&
        ["VP8 ", "VP8L", "VP8X"].includes(bytes.toString("ascii", 12, 16)) &&
        bytes.readUInt32LE(16) > 0 && bytes.readUInt32LE(16) <= bytes.length - 20;
  }
};

const boundedJson = async (response: Response): Promise<unknown> => {
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxResponseBytes)) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error("Invalid ImageKit response length");
  }
  if (!response.body) throw new Error("Missing ImageKit response");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxResponseBytes) {
        void reader.cancel().catch(() => undefined);
        throw new Error("Oversized ImageKit response");
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks, total).toString("utf8")) as unknown;
  } finally {
    reader.releaseLock();
  }
};

export const createImageKitCatalogService = (config: ImageKitConfig, fetcher: typeof fetch = fetch): CatalogImageService => {
  const endpoint = canonicalEndpoint(config.urlEndpoint);
  if (!uuid.test(config.storeId) || typeof config.privateKey !== "string" ||
      !/^[\x21-\x7e]{1,512}$/.test(config.privateKey) || config.privateKey.includes(":")) {
    throw new Error("Invalid ImageKit configuration");
  }
  const store = config.storeId.toLowerCase();
  const folder = `/casa-djijou/${store}/catalog`;
  const headers = {
    Authorization: `Basic ${Buffer.from(`${config.privateKey}:`, "utf8").toString("base64")}`,
    Accept: "application/json",
  };
  const allowed = (owner: TrackihaOwnerPrincipal): boolean =>
    owner?.role === "owner" && typeof owner.storeId === "string" && owner.storeId.toLowerCase() === store &&
    typeof owner.userId === "string" && uuid.test(owner.userId);

  // Only exact store/folder paths and generated UUID filenames are accepted. In
  // particular, prefix lookalikes, escaped names, traversal, custom delivery URLs
  // and transformations in a caller's URL cannot pass this boundary.
  const scopedFilename = (path: unknown): string | undefined => {
    if (typeof path !== "string" || !path.startsWith(folder + "/")) return undefined;
    const name = path.slice(folder.length + 1);
    return generatedFilename.test(name) ? name : undefined;
  };
  const scopedUrl = (url: unknown): boolean =>
    typeof url === "string" && url.startsWith(endpoint) && !!scopedFilename(url.slice(endpoint.length));

  // Live file details report a URL with a different format from the configured
  // endpoint, despite matching authenticated file ID/path and a working CDN.
  // Treat this informational provider URL as opaque; never store, resolve, or
  // fetch it. The exact authenticated filePath and server-owned endpoint form
  // the only permitted delivery URL. Whenever the provider URL differs (or is
  // absent), require independent public image validation at that canonical URL.

  const canonicalImageAvailable = async (image: CatalogImageAsset, signal: AbortSignal): Promise<"ok" | "invalid" | "unavailable"> => {
    if(!scopedUrl(image.url))return "invalid";
    try{
      // No management credentials on delivery requests. Do not follow redirects.
      const response=await fetcher(image.url,{method:"GET",headers:{Accept:image.mime},redirect:"error",cache:"no-store",signal});
      if(!response.ok){await response.body?.cancel().catch(()=>undefined);return [401,403,404].includes(response.status)?"invalid":"unavailable";}
      const mime=(response.headers.get("content-type")??"").split(";")[0]?.trim().toLowerCase();
      if(response.status!==200||mime!==image.mime||!response.body){await response.body?.cancel().catch(()=>undefined);return "invalid";}
      // Confirm a recognizable image header without downloading the entire CDN
      // asset again. Limit the retained prefix and cancel the remaining stream.
      const reader=response.body.getReader();const prefix=Buffer.alloc(24);let filled=0;
      try{
        while(filled<prefix.length){const {done,value}=await reader.read();if(done)break;const count=Math.min(prefix.length-filled,value.length);Buffer.from(value.subarray(0,count)).copy(prefix,filled);filled+=count;}
      }finally{void reader.cancel().catch(()=>undefined);reader.releaseLock();}
      if(image.mime==="image/png")return filled>=24&&prefix.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&prefix.toString("ascii",12,16)==="IHDR"&&prefix.readUInt32BE(16)===image.width&&prefix.readUInt32BE(20)===image.height?"ok":"invalid";
      if(image.mime==="image/jpeg")return filled>=3&&prefix[0]===0xff&&prefix[1]===0xd8&&prefix[2]===0xff?"ok":"invalid";
      return filled>=16&&prefix.toString("ascii",0,4)==="RIFF"&&prefix.toString("ascii",8,12)==="WEBP"&&["VP8 ","VP8L","VP8X"].includes(prefix.toString("ascii",12,16))?"ok":"invalid";
    }catch{return "unavailable";}
  };

  const asset = (raw: unknown, id: string, details: boolean): CatalogImageAsset | undefined => {
    if (!isObject(raw) || raw.fileId !== id || raw.fileType !== "image" ||
        !positiveInt(raw.width, maxDimension) || !positiveInt(raw.height, maxDimension) ||
        raw.width * raw.height > maxPixels || !positiveInt(raw.size, maxCatalogImageBytes)) return undefined;
    const filename = scopedFilename(raw.filePath);
    if (!filename || typeof raw.filePath!=="string" || raw.name !== filename) return undefined;
    const inferred = filename.endsWith(".jpg") ? "image/jpeg" : filename.endsWith(".png") ? "image/png" : "image/webp";
    // Upload API does not always return MIME/publication fields; authenticated
    // file details must confirm them before an asset is returned or attached.
    if (details && (raw.type !== "file" || raw.mime !== inferred || raw.isPrivateFile !== false || raw.isPublished !== true)) return undefined;
    return { fileId: id, url: endpoint + raw.filePath, mime: inferred, size: raw.size, width: raw.width, height: raw.height };
  };
  const details = async (id: string, signal: AbortSignal): Promise<{status: "ok"; asset: CatalogImageAsset} | {status: "invalid" | "unavailable"}> => {
    if (!assetId.test(id)) return { status: "invalid" };
    try {
      const response = await fetcher(`${managementOrigin}/v1/files/${id}/details`, {
        method: "GET", headers, redirect: "error", cache: "no-store", signal,
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        return { status: response.status === 404 ? "invalid" : "unavailable" };
      }
      const raw=await boundedJson(response);
      const parsed = asset(raw, id, true);
      if(!parsed)return {status:"invalid"};
      if(isObject(raw)&&raw.url!==parsed.url){
        const delivered=await canonicalImageAvailable(parsed,signal);
        if(delivered!=="ok")return {status:delivered};
      }
      return {status:"ok",asset:parsed};
    } catch {
      return { status: "unavailable" };
    }
  };

  let uploading = false;
  return {
    async verify(owner, images) {
      if (!allowed(owner)) return "forbidden";
      if (!Array.isArray(images) || images.length > 30 ||
          images.some(image => !image || typeof image.fileId !== "string" || !assetId.test(image.fileId) || !scopedUrl(image.url)) ||
          new Set(images.map(image => image.fileId)).size !== images.length) return "invalid";
      const signal = AbortSignal.timeout(30_000);
      for (const image of images) {
        if (signal.aborted) return "unavailable";
        const result = await details(image.fileId, signal);
        if (result.status !== "ok") return result.status;
        if (result.asset.url !== image.url) return "invalid";
      }
      return "verified";
    },
    async upload(owner, mime, bytes) {
      if (!allowed(owner)) return { status: "forbidden" };
      if (!isCatalogImageMime(mime) || !Buffer.isBuffer(bytes) || !signatureMatches(mime, bytes)) return { status: "invalid" };
      if (uploading) return { status: "busy" };
      uploading = true;
      const filename = `${randomUUID()}.${extension[mime]}`, uploadPath = `${folder}/${filename}`;
      try {
        const optimized=await optimizeCatalogImageLosslessly(mime,bytes);
        const form = new FormData();
        form.set("file", new Blob([Uint8Array.from(optimized)], { type: mime }), filename);
        form.set("fileName", filename);
        form.set("folder", folder);
        form.set("useUniqueFileName", "false");
        form.set("overwriteFile", "false");
        form.set("isPrivateFile", "false");
        form.set("isPublished", "true");
        // Independent provider-side MIME/size validation; no user input is
        // interpolated except the enum-tested MIME.
        form.set("checks", `"file.mime" IN ["${mime}"] AND "file.size" <= ${maxCatalogImageBytes}`);
        const response = await fetcher(uploadUrl, {
          method: "POST", headers, body: form, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(25_000),
        });
        if (!response.ok) {
          void response.body?.cancel().catch(() => undefined);
          // No automatic retries of a write. A timeout/5xx/redirect can leave an
          // asset behind, so return an owner-visible path for dashboard recovery.
          if ([400, 401, 403, 413, 422, 429].includes(response.status)) return { status: "unavailable" };
          return { status: "uncertain", uploadPath };
        }
        const raw = await boundedJson(response);
        if (!isObject(raw) || typeof raw.fileId !== "string" || !assetId.test(raw.fileId) || raw.filePath !== uploadPath) return { status: "uncertain", uploadPath };
        const uploaded = asset(raw, raw.fileId, false);
        if (!uploaded || uploaded.mime !== mime) return { status: "uncertain", uploadPath };
        const verified = await details(raw.fileId, AbortSignal.timeout(10_000));
        if (verified.status !== "ok" || verified.asset.url !== uploaded.url || verified.asset.mime !== uploaded.mime ||
            verified.asset.width !== uploaded.width || verified.asset.height !== uploaded.height || verified.asset.size !== uploaded.size) {
          return { status: "uncertain", uploadPath };
        }
        // If the upload response's URL was not canonical, check delivery even
        // if the subsequent metadata response uses the configured format.
        if(raw.url!==uploaded.url&&await canonicalImageAvailable(verified.asset,AbortSignal.timeout(10_000))!=="ok")return {status:"uncertain",uploadPath};
        return { status: "uploaded", asset: verified.asset };
      } catch {
        return { status: "uncertain", uploadPath };
      } finally {
        uploading = false;
      }
    },
  };
};

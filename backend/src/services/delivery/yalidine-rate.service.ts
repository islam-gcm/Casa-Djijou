import type { DeliveryFees } from "yalidine";
import type { YalidineBaseRates, YalidineHttpReader, YalidineRateReadResult, YalidineRateRoute } from "../../models/delivery/yalidine-rate.model.js";

const providerCode = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const feeEndpoint = /^\/fees\/\?from_wilaya_id=[1-9]\d{0,8}&to_wilaya_id=[1-9]\d{0,8}$/;
const geographyEndpoint = /^\/wilayas\/$|^\/(?:communes|centers)\/\?wilaya_id=[1-9]\d{0,8}$/;
const baseUrl = "https://api.yalidine.app/v1";
const maxResponseBytes = 1_000_000;

const parseBoundedJson = async (response: Response): Promise<unknown> => {
  if (!response.body) throw new Error("Yalidine response is empty");
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResponseBytes) {
        await reader.cancel();
        throw new Error("Yalidine fee response is too large");
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts, size))) as unknown;
};

const cooldownMs = (value: string | null, now: number): number => {
  const seconds = value !== null && /^\d+$/.test(value) ? Number(value)
    : value !== null && Number.isFinite(Date.parse(value)) ? Math.ceil((Date.parse(value) - now) / 1000) : 900;
  return Math.min(86400, Math.max(60, seconds)) * 1000;
};

/**
 * The selected SDK supplies the DeliveryFees shape but v0.2.1 lacks its README's
 * fee method. Its HTTPClient follows redirects with custom auth headers, so fee
 * requests use a fixed-origin transport instead of that client.
 */
export const createYalidineRateReader = (
  credentials: Readonly<{ apiId: string; apiToken: string }>,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
): YalidineHttpReader => {
  if (!credentials.apiId?.trim() || !credentials.apiToken?.trim()) throw new Error("Yalidine credentials are required");
  // A single process's public geography and fee routes share this reader.
  // Respect merchant rate-limit feedback rather than allowing repeated calls
  // after a 429 to exhaust quota further. No invented carrier quota is used.
  let cooldownUntil = 0;
  return Object.freeze({
    async get<T = unknown>(endpoint: string): Promise<{ data: T }> {
      if (!feeEndpoint.test(endpoint) && !geographyEndpoint.test(endpoint)) throw new Error("Invalid Yalidine read route");
      const startedAt=now();
      if(!Number.isSafeInteger(startedAt)||startedAt<0||startedAt<cooldownUntil) throw new Error("Yalidine read temporarily unavailable");
      const response = await fetcher(`${baseUrl}${endpoint}`, {
        method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5_000),
        headers: { "X-API-ID": credentials.apiId, "X-API-TOKEN": credentials.apiToken, "Accept": "application/json" },
      });
      if (response.status === 429) {
        const current=now();
        const observed=Number.isSafeInteger(current)&&current>=startedAt?current:startedAt;
        cooldownUntil = Math.max(cooldownUntil, observed + cooldownMs(response.headers.get("retry-after"), observed));
      }
      if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw new Error("Yalidine fee request failed"); }
      const length = response.headers.get("content-length");
      if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxResponseBytes)) {
        await response.body?.cancel().catch(() => undefined); throw new Error("Yalidine fee response is too large");
      }
      const data = await parseBoundedJson(response);
      return { data: data as T };
    },
  });
};

const minorFromDzd = (value: unknown): number | null | undefined => {
  if (value === null) return null;
  // Provider JSON numbers are only accepted at whole-DZD precision. Text can carry exact centimes.
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER / 100) return undefined;
    return value * 100;
  }
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,13})(?:\.\d{1,2})?$/.test(value)) return undefined;
  const [units, fraction = ""] = value.split(".");
  const minor = BigInt(units!) * 100n + BigInt(fraction.padEnd(2, "0"));
  return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : undefined;
};

/**
 * Reads the SDK-typed per-commune express tariff. It cannot certify pickup-center
 * coverage, weight/oversize/COD adjustments or the final customer charge.
 */
export const readYalidineBaseRates = async (
  reader: YalidineHttpReader,
  route: YalidineRateRoute,
  now: () => Date = () => new Date(),
): Promise<YalidineRateReadResult> => {
  if (!providerCode(route?.fromWilayaCode) || !providerCode(route.toWilayaCode) || !providerCode(route.toCommuneCode)) {
    return { status: "unavailable", reason: "INVALID_ROUTE" };
  }
  let raw: unknown;
  try {
    const query = new URLSearchParams({
      from_wilaya_id: String(route.fromWilayaCode),
      to_wilaya_id: String(route.toWilayaCode),
    });
    raw = (await reader.get<DeliveryFees>(`/fees/?${query.toString()}`)).data;
  } catch {
    return { status: "unavailable", reason: "PROVIDER_UNAVAILABLE" };
  }
  if (!object(raw) || !object(raw.per_commune)) return { status: "unavailable", reason: "INVALID_RESPONSE" };
  const commune = raw.per_commune[String(route.toCommuneCode)];
  if (commune === undefined) return { status: "unavailable", reason: "UNKNOWN_COMMUNE" };
  if (!object(commune) || commune.commune_id !== route.toCommuneCode) return { status: "unavailable", reason: "INVALID_RESPONSE" };
  const expressHomeMinor = minorFromDzd(commune.express_home);
  const expressDeskMinor = minorFromDzd(commune.express_desk);
  if (expressHomeMinor === undefined || expressDeskMinor === undefined) return { status: "unavailable", reason: "INVALID_RESPONSE" };
  const fetchedAt = now();
  if (!(fetchedAt instanceof Date) || Number.isNaN(fetchedAt.getTime())) return { status: "unavailable", reason: "INVALID_RESPONSE" };
  const rates: YalidineBaseRates = Object.freeze({
    source: "yalidine", route: Object.freeze({ ...route }), expressHomeMinor, expressDeskMinor,
    fetchedAt: fetchedAt.toISOString(), finalFeeVerified: false,
  });
  return { status: "available", rates };
};

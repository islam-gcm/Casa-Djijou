export const maxCatalogImageBytes = 5 * 1024 * 1024;
export const catalogImageTypes = ["image/jpeg", "image/png", "image/webp"] as const;
export type CatalogImageMime = typeof catalogImageTypes[number];

export type CatalogImageRef = Readonly<{ fileId: string; url: string }>;
export type CatalogImageAsset = CatalogImageRef & Readonly<{
  mime: CatalogImageMime;
  size: number;
  width: number;
  height: number;
}>;

export type ImageVerificationResult = "verified" | "invalid" | "unavailable" | "forbidden";
export type ImageUploadResult =
  | { status: "uploaded"; asset: CatalogImageAsset }
  | { status: "invalid" | "forbidden" | "busy" | "unavailable" }
  | { status: "uncertain"; uploadPath: string };

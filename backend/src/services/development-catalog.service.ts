import { readTrackihaCatalogFromRest, type TrackihaRestConfig } from "../models/catalog/trackiha-rest-source.model.js";
import { parseTrackihaDzdMinor } from "./trackiha-money.service.js";

export type DevelopmentCatalogConfig = TrackihaRestConfig & { storeId: string; allowedBarcodes: readonly string[] };
export type DevelopmentCatalogResult =
  | { status: "available"; mode: "live_trackiha_test_store"; observed_at: string; items: Array<{
      id: string; barcode: string; price_minor: number; currency: "DZD";
      in_stock: boolean; stock_total: string; stock_observed_at: string;
    }> }
  | { status: "unavailable" };

/** Temporary read-only development feed. It cannot place orders or mutate Trackiha. */
export const readDevelopmentCatalog = async (
  config: DevelopmentCatalogConfig | undefined,
  fetcher: typeof fetch = fetch,
): Promise<DevelopmentCatalogResult> => {
  if (!config || config.allowedBarcodes.length === 0 ||
      config.allowedBarcodes.some((barcode) => !/^[\x21-\x7E]{1,48}$/.test(barcode)) ||
      new Set(config.allowedBarcodes).size !== config.allowedBarcodes.length) return { status: "unavailable" };
  const source = await readTrackihaCatalogFromRest(config, config.storeId, new Date().toISOString(), fetcher);
  if (source.status !== "available") return { status: "unavailable" };
  const allowed = new Set(config.allowedBarcodes);
  const selected = source.items.filter((item) => allowed.has(item.barcode));
  if (selected.length !== allowed.size || new Set(selected.map((item) => item.barcode)).size !== selected.length) {
    return { status: "unavailable" };
  }
  const items: Extract<DevelopmentCatalogResult, { status: "available" }>["items"] = [];
  for (const item of selected) {
    const price = parseTrackihaDzdMinor(item.sell_price_dzd);
    if (price === null) return { status: "unavailable" };
    items.push({
      id: item.source.product_id, barcode: item.barcode, price_minor: price, currency: "DZD",
      in_stock: item.availability.in_stock, stock_total: item.availability.total_quantity,
      stock_observed_at: item.availability.observed_at,
    });
  }
  return { status: "available", mode: "live_trackiha_test_store", observed_at: source.observed_at, items };
};

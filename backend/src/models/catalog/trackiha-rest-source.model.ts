import type { CatalogSourceResult, TrackihaVariant, TrackihaVariantRow } from "./trackiha-source.model.js";
import { mapTrackihaVariant } from "./trackiha-source.model.js";

export type TrackihaRestConfig = { supabaseUrl: string; serverKey: string };
type RestProduct = {
  id: string;
  store_id: string;
  name: string;
  barcode: string | null;
  /** Exact PostgreSQL numeric text. JSON numbers are not acceptable at the money boundary. */
  sell_price: string;
  size_label: string | null;
  color: string | null;
  pattern: string | null;
  collection: string | null;
};
type RestLocation = { id: string; store_id: string; archived_at: string | null };
type RestStock = { product_id: string; location_id: string; store_id: string; quantity_on_hand: string | null };
type FetchLike = typeof fetch;

const pageSize = 500;
const maxRowsPerTable = 100_000;
const decimalPattern = /^\d+(?:\.\d{1,3})?$/;
const decimalScale = 1000n;

/**
 * Reads only public catalog fields through Supabase Data API. The server key
 * bypasses RLS and is therefore accepted only as a server-side dependency.
 * No endpoint or browser code should receive this config.
 */
export const readTrackihaCatalogFromRest = async (
  config: TrackihaRestConfig | undefined,
  storeId: string,
  observedAt = new Date().toISOString(),
  fetcher: FetchLike = fetch,
): Promise<CatalogSourceResult> => {
  if (!config?.supabaseUrl.trim() || !config.serverKey.trim()) {
    return { status: "unavailable", code: "SOURCE_NOT_CONFIGURED" };
  }
  if (!isUuid(storeId) || !Number.isFinite(Date.parse(observedAt))) {
    return { status: "unavailable", code: "SOURCE_UNAVAILABLE" };
  }

  try {
    const baseUrl = new URL(config.supabaseUrl);
    if (baseUrl.protocol !== "https:" || baseUrl.username || baseUrl.password) {
      return { status: "unavailable", code: "SOURCE_UNAVAILABLE" };
    }
    const products = await readPages<RestProduct>(baseUrl, "products", {
      // PostgREST casts numeric to text before JSON serialization, preserving
      // exact centimes rather than passing money through a JavaScript float.
      select: "id,store_id,name,barcode,sell_price::text,size_label,color,pattern,collection",
      store_id: `eq.${storeId}`,
      active: "eq.true",
      archived_at: "is.null",
      barcode: "not.is.null",
      order: "name.asc,id.asc",
    }, config.serverKey, fetcher);
    const locations = await readPages<RestLocation>(baseUrl, "locations", {
      select: "id,store_id,archived_at",
      store_id: `eq.${storeId}`,
      archived_at: "is.null",
      order: "id.asc",
    }, config.serverKey, fetcher);
    const activeLocationIds = new Set<string>();
    for (const location of locations) {
      if (!isUuid(location.id) || location.store_id.toLowerCase() !== storeId.toLowerCase() || location.archived_at !== null) {
        return { status: "unavailable", code: "SOURCE_UNAVAILABLE" };
      }
      activeLocationIds.add(location.id);
    }

    const stocks = await readPages<RestStock>(baseUrl, "product_stocks", {
      select: "product_id,location_id,store_id,quantity_on_hand::text",
      store_id: `eq.${storeId}`,
      order: "product_id.asc,location_id.asc",
    }, config.serverKey, fetcher);
    const availableByProduct = new Map<string, bigint>();
    for (const stock of stocks) {
      if (!isUuid(stock.product_id) || !isUuid(stock.location_id) || stock.store_id.toLowerCase() !== storeId.toLowerCase()) {
        return { status: "unavailable", code: "SOURCE_UNAVAILABLE" };
      }
      if (!activeLocationIds.has(stock.location_id) || stock.quantity_on_hand === null) continue;
      const quantity = parseQuantity(stock.quantity_on_hand);
      if (quantity === null) return { status: "unavailable", code: "SOURCE_UNAVAILABLE" };
      const key = stock.product_id.toLowerCase();
      availableByProduct.set(key, (availableByProduct.get(key) ?? 0n) + quantity);
    }

    const variants: TrackihaVariant[] = [];
    for (const product of products) {
      if (product.store_id.toLowerCase() !== storeId.toLowerCase() ||
          typeof product.name !== "string" || typeof product.sell_price !== "string") {
        return { status: "unavailable", code: "SOURCE_UNAVAILABLE" };
      }
      const row: TrackihaVariantRow = {
        source_product_id: product.id,
        source_store_id: product.store_id,
        source_name: product.name,
        source_barcode: product.barcode ?? "",
        sell_price_dzd: product.sell_price,
        size_label: product.size_label,
        color: product.color,
        pattern: product.pattern,
        collection: product.collection,
        available_quantity: formatQuantity(availableByProduct.get(product.id.toLowerCase()) ?? 0n),
      };
      const mapped = mapTrackihaVariant(row, observedAt);
      if (!mapped) return { status: "unavailable", code: "SOURCE_UNAVAILABLE" };
      variants.push(mapped);
    }

    return { status: "available", observed_at: observedAt, items: variants };
  } catch {
    // Avoid sending provider error bodies, request headers, or credentials to callers/logs.
    return { status: "unavailable", code: "SOURCE_UNAVAILABLE" };
  }
};

const readPages = async <Row>(
  baseUrl: URL,
  table: "products" | "locations" | "product_stocks",
  filters: Record<string, string>,
  serverKey: string,
  fetcher: FetchLike,
): Promise<Row[]> => {
  const rows: Row[] = [];
  for (let offset = 0; offset < maxRowsPerTable; offset += pageSize) {
    const url = new URL(`/rest/v1/${table}`, baseUrl);
    for (const [key, value] of Object.entries(filters)) url.searchParams.set(key, value);
    const response = await fetcher(url, {
      method: "GET",
      headers: {
        apikey: serverKey,
        Accept: "application/json",
        "Accept-Profile": "public",
        "Range-Unit": "items",
        Range: `${offset}-${offset + pageSize - 1}`,
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error("Trackiha source unavailable");
    const page: unknown = await response.json();
    if (!Array.isArray(page)) throw new Error("Invalid Trackiha response");
    rows.push(...page as Row[]);
    if (page.length < pageSize) return rows;
  }
  throw new Error("Trackiha response exceeded the safe row limit");
};

const parseQuantity = (value: unknown): bigint | null => {
  if (typeof value !== "string" || !decimalPattern.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole ?? "0") * decimalScale + BigInt(fraction.padEnd(3, "0"));
};

const formatQuantity = (value: bigint): string => {
  const whole = value / decimalScale;
  const fraction = (value % decimalScale).toString().padStart(3, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
};

const isUuid = (value: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

/**
 * Read-only adapter boundary for Trackiha sellable product rows.
 *
 * This module intentionally does not create a database connection. The deployed
 * schema and its grants/RLS must be checked before wiring a query executor.
 */

export type TrackihaVariantRow = {
  source_product_id: string;
  source_store_id: string;
  source_name: string;
  source_barcode: string;
  sell_price_dzd: string;
  size_label: string | null;
  color: string | null;
  pattern: string | null;
  collection: string | null;
  available_quantity: string;
};

export type TrackihaVariant = {
  source: { store_id: string; product_id: string };
  name: string;
  barcode: string;
  sell_price_dzd: string;
  base_sell_price_dzd?:string;
  sale_discount_dzd?:string;
  on_sale?:boolean;
  options: { size: string | null; color: string | null; pattern: string | null; collection: string | null };
  availability: { in_stock: boolean; total_quantity: string; observed_at: string };
};

export type QueryExecutor = {
  query<Row>(
    sql: string,
    values: readonly unknown[],
  ): Promise<{ rows: Row[] }>;
};

export type CatalogSourceResult =
  | { status: "available"; observed_at: string; items: TrackihaVariant[] }
  | { status: "unavailable"; code: "SOURCE_NOT_CONFIGURED" | "SOURCE_UNAVAILABLE" };

/**
 * SQL is deliberately parameterized and selects no cost, supplier, SKU, or
 * staff/customer fields. Availability is indicative on-hand stock only; the
 * later reservation slice must add reservation-aware availability.
 */
export const listSellableVariantsSql = `
  SELECT
    p.id::text AS source_product_id,
    p.store_id::text AS source_store_id,
    p.name AS source_name,
    p.barcode AS source_barcode,
    p.sell_price::text AS sell_price_dzd,
    p.size_label,
    p.color,
    p.pattern,
    p.collection,
    COALESCE(SUM(ps.quantity_on_hand) FILTER (WHERE l.id IS NOT NULL), 0)::text AS available_quantity
  FROM public.products AS p
  LEFT JOIN public.product_stocks AS ps
    ON ps.store_id = p.store_id AND ps.product_id = p.id
  LEFT JOIN public.locations AS l
    ON l.store_id = ps.store_id AND l.id = ps.location_id AND l.archived_at IS NULL
  WHERE p.store_id = $1::uuid AND p.active IS TRUE AND p.archived_at IS NULL
    AND p.barcode IS NOT NULL AND length(btrim(p.barcode)) > 0
  GROUP BY p.id, p.store_id, p.name, p.barcode, p.sell_price, p.size_label, p.color, p.pattern, p.collection
  ORDER BY p.name, p.id
`;

export function mapTrackihaVariant(row: TrackihaVariantRow, observedAt: string): TrackihaVariant | null {
  if (!isUuid(row.source_product_id) || !isUuid(row.source_store_id)) return null;
  if (typeof row.source_barcode !== "string" || row.source_barcode !== row.source_barcode.trim() ||
      !/^[\x20-\x7E]{1,48}$/.test(row.source_barcode)) return null;
  if (!isNonNegativeDecimal(row.sell_price_dzd, 2) || !isNonNegativeDecimal(row.available_quantity, 3)) return null;
  if (!Number.isFinite(Date.parse(observedAt))) return null;

  return {
    source: { store_id: row.source_store_id, product_id: row.source_product_id },
    name: row.source_name,
    barcode: row.source_barcode,
    // Keep PostgreSQL numeric text exact. Currency minor-unit conversion awaits
    // the approved price/receipt rule and must not round here.
    sell_price_dzd: row.sell_price_dzd,
    options: {
      size: row.size_label,
      color: row.color,
      pattern: row.pattern,
      collection: row.collection,
    },
    availability: {
      in_stock: decimalIsGreaterThanZero(row.available_quantity),
      total_quantity: row.available_quantity,
      observed_at: observedAt,
    },
  };
}

export async function readTrackihaVariants(
  executor: QueryExecutor | undefined,
  storeId: string,
  observedAt = new Date().toISOString(),
): Promise<CatalogSourceResult> {
  if (!executor) return { status: "unavailable", code: "SOURCE_NOT_CONFIGURED" };
  if (!isUuid(storeId) || !Number.isFinite(Date.parse(observedAt))) {
    return { status: "unavailable", code: "SOURCE_UNAVAILABLE" };
  }

  try {
    const result = await executor.query<TrackihaVariantRow>(listSellableVariantsSql, [storeId]);
    const items: TrackihaVariant[] = [];
    for (const row of result.rows) {
      const mapped = mapTrackihaVariant(row, observedAt);
      // Do not turn malformed source records into an apparently empty catalog.
      if (!mapped) return { status: "unavailable", code: "SOURCE_UNAVAILABLE" };
      items.push(mapped);
    }
    return { status: "available", observed_at: observedAt, items };
  } catch {
    // Do not leak SQL errors or credentials into a customer-facing result.
    return { status: "unavailable", code: "SOURCE_UNAVAILABLE" };
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isNonNegativeDecimal(value: string, scale: 2 | 3): boolean {
  if (typeof value !== "string") return false;
  if (scale === 2) return /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(value);
  return /^\d+(?:\.\d{1,3})?$/.test(value);
}

function decimalIsGreaterThanZero(value: string): boolean {
  // Decimal fields are validated and bounded by Trackiha's numeric(12,3).
  return Number(value) > 0;
}

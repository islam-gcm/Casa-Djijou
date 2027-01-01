import { z } from "zod";
import { ceilCustomerPriceMinor } from "../../services/customer-cash-pricing.service.js";
import { parseTrackihaDzdMinor,formatTrackihaDzdMinor } from "../../services/trackiha-money.service.js";
import type { QueryExecutor } from "./trackiha-source.model.js";

const page = z.string().regex(/^(0|[1-9]\d{0,4})$/).transform(Number);
const slug = z.string().min(1).max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const money = z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/);
// PostgreSQL numeric division can emit redundant trailing zeroes for exact
// centimes. Normalize only those zeroes, never round a sub-centime value.
const dbMoney = z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2}0{0,30})?$/).transform(value => {
  const [whole, fraction = ""] = value.split(".");
  return fraction.length ? whole + "." + fraction.slice(0, 2) : whole;
});
const optionFacet = z.string().trim().min(1).max(120);
const publicProduct = z.object({ id: z.string().uuid(), slug, locale: z.enum(["fr", "ar", "en"]), name: z.string().min(1), description: z.string().nullable(),
  categories: z.array(z.object({ slug, name: z.string().min(1) }).strict()),
  images: z.array(z.object({ url: z.string().url(), alt_text: z.string().nullable(), sort_order: z.number().int().nonnegative() }).strict()),
  variants: z.array(z.object({ id: z.string().uuid(), options: z.array(z.object({ type: z.string(), label: z.string(), code: z.string() }).strict()),
    sell_price_dzd: dbMoney, base_sell_price_dzd: dbMoney, sale_discount_dzd: dbMoney, on_sale: z.boolean(),
    availability: z.object({ in_stock: z.boolean(), total_quantity: z.string().regex(/^\d+(?:\.\d{1,3})?$/) }).strict(), observed_at: z.string().datetime({ offset: true }) }).strict()).min(1) }).strict();
export const publicBrowseQuery = z.object({
  locale: z.enum(["fr", "ar", "en"]).default("fr"),
  limit: page.optional().transform(v => v ?? 24).pipe(z.number().int().min(1).max(100)),
  offset: page.optional().transform(v => v ?? 0).pipe(z.number().int().min(0).max(10000)),
  q: z.string().trim().max(120).optional(), category: slug.optional(),
  available: z.enum(["true", "false"]).optional().transform(v => v === undefined ? undefined : v === "true"),
  minPrice: money.optional(), maxPrice: money.optional(), sale: z.enum(["true", "false"]).optional().transform(v => v === undefined ? undefined : v === "true"),
  sort: z.enum(["name", "price_asc", "price_desc", "newest"]).default("name"),
  options: z.string().max(600).optional(),
}).strict().superRefine((v, ctx) => {
  if (v.minPrice !== undefined && v.maxPrice !== undefined && Number(v.minPrice) > Number(v.maxPrice)) ctx.addIssue({ code: "custom", message: "minPrice exceeds maxPrice" });
  if (v.options !== undefined && !parseOptions(v.options)) ctx.addIssue({ code: "custom", path: ["options"], message: "Invalid option facets" });
});
export type PublicBrowseQuery = z.infer<typeof publicBrowseQuery>;

// A commerce-schema definer read contract performs filtering, descendant
// expansion, variant predicate intersection, count, and page selection in one
// statement/snapshot. Caller values are all parameters; limits are rechecked.
export const PUBLIC_BROWSE_SQL = `SELECT commerce.browse_public_catalog(
 $1::uuid,$2::text,$3::text,$4::integer,$5::integer,$6::text,$7::boolean,
 $8::numeric,$9::numeric,$10::boolean,$11::text,$12::jsonb,$13::text) AS result`;

export const readPublicBrowse = async (db: QueryExecutor, storeId: string, query: PublicBrowseQuery, productSlug: string | null = null): Promise<unknown> => {
  const optionFilters = query.options ? parseOptions(query.options) : [];
  if (!optionFilters) throw new Error("invalid options");
  // The installed RPC filters raw effective prices. Translate customer bounds
  // to the equivalent exact raw interval before pagination/counting.
  const min = query.minPrice === undefined ? null : parseTrackihaDzdMinor(query.minPrice)!;
  const max = query.maxPrice === undefined ? null : parseTrackihaDzdMinor(query.maxPrice)!;
  const rawMin = min === null ? null : min === 0 ? 0 : ceilCustomerPriceMinor(min)! - 999;
  const rawMax = max === null ? null : max - max % 1000;
  if(rawMin !== null && rawMax !== null && rawMin > rawMax) return {items:[],page:{limit:query.limit,offset:query.offset,total:0,hasMore:false,nextOffset:null}};
  const { rows } = await db.query<{ result: unknown }>(PUBLIC_BROWSE_SQL, [storeId, query.locale, query.q ?? null,
    query.limit, query.offset, query.category ?? null, query.available ?? null, rawMin === null ? null : formatTrackihaDzdMinor(rawMin),
    rawMax === null ? null : formatTrackihaDzdMinor(rawMax), query.sale ?? null, query.sort, JSON.stringify(optionFilters), productSlug]);
  if (!rows[0]) throw new Error("invalid browse result");
  return parsePublicPage(rows[0].result);
};

const parseOptions = (value: string): Array<{ type: string; code: string }> | null => {
  try {
    const parsed: unknown = JSON.parse(value);
    const result = z.array(z.object({ type: optionFacet, code: optionFacet }).strict()).max(8).safeParse(parsed);
    if (!result.success || new Set(result.data.map(v => v.type)).size !== result.data.length) return null;
    return result.data;
  } catch { return null; }
};
const parsePublicPage = (value: unknown) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid browse result");
  const v = value as Record<string, unknown>;
  const schema = z.object({ items: z.array(publicProduct), page: z.object({ limit: z.number().int().min(1).max(100), offset: z.number().int().min(0).max(10000),
    total: z.number().int().nonnegative(), hasMore: z.boolean(), nextOffset: z.number().int().nullable() }).strict() }).strict();
  const parsed=schema.parse(value);
  return {...parsed,items:parsed.items.map(item=>({...item,variants:item.variants.map(variant=>{
    const rawBase=parseTrackihaDzdMinor(variant.base_sell_price_dzd),rawNet=parseTrackihaDzdMinor(variant.sell_price_dzd),rawDiscount=parseTrackihaDzdMinor(variant.sale_discount_dzd);
    if(rawBase===null||rawNet===null||rawDiscount===null||rawBase-rawNet!==rawDiscount)throw new Error("invalid catalog money");
    const base=ceilCustomerPriceMinor(rawBase),net=ceilCustomerPriceMinor(rawNet);
    if(base===null||net===null||net>base)throw new Error("invalid customer price");
    const baseText=formatTrackihaDzdMinor(base), netText=formatTrackihaDzdMinor(net), discountText=formatTrackihaDzdMinor(base-net);
    if(baseText===null||netText===null||discountText===null)throw new Error("customer price overflow");
    return {...variant,base_sell_price_dzd:baseText,sell_price_dzd:netText,sale_discount_dzd:discountText};
  })}))};
};

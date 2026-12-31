import { z } from "zod";
import type { QueryExecutor } from "../models/catalog/trackiha-source.model.js";
import type { TrackihaOwnerPrincipal } from "../models/identity/trackiha-owner.model.js";
import { publicBrowseQuery, readPublicBrowse } from "../models/catalog/public-browse.model.js";

const handled = async <T>(fn: () => Promise<T>): Promise<T | { status: "unavailable" }> => { try { return await fn(); } catch(error) { if(typeof error==="object"&&error!==null&&"code" in error&&error.code==="CATALOG_COMMIT_UNCERTAIN")throw error;return { status: "unavailable" }; } };
const zUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validOwner = (owner: TrackihaOwnerPrincipal, storeId: string) => owner.role === "owner" && owner.storeId.toLowerCase() === storeId.toLowerCase() && zUuid.test(owner.userId);
const sourceQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), offset: z.coerce.number().int().min(0).max(10000).default(0),
  barcode: z.string().trim().min(1).max(48).optional(), match: z.enum(["prefix", "exact"]).default("prefix"),
  status: z.enum(["all", "mapped", "unmapped", "available", "out_of_stock", "unavailable", "excluded", "inactive", "archived"]).default("all") }).strict().refine(v => v.match !== "exact" || v.barcode !== undefined);

export const createCatalogDiscoveryService = (db: QueryExecutor, storeId: string) => ({
  async browse(raw: unknown, productSlug: string | null = null) {
    if (productSlug !== null && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(productSlug)) return { status: "invalid" as const };
    if (productSlug !== null && (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some(k => k !== "locale"))) return { status: "invalid" as const };
    const parsed = publicBrowseQuery.safeParse(productSlug === null ? raw : { locale: (raw as Record<string, unknown>).locale ?? "fr", limit: "1", offset: "0" });
    if (!parsed.success) return { status: "invalid" as const };
    return handled(async () => ({ status: "available" as const, result: await readPublicBrowse(db, storeId, parsed.data, productSlug) }));
  },
  async categories(locale: unknown) {
    if (locale !== "fr" && locale !== "ar" && locale !== "en") return { status: "invalid" as const };
    return handled(async () => {
      const { rows } = await db.query<{ result: unknown }>("SELECT commerce.read_public_categories($1::uuid,$2::text) AS result", [storeId, locale]);
      if (!rows[0] || !Array.isArray(rows[0].result) || !z.array(z.object({ slug: z.string(), name: z.string(), parentSlug: z.string().nullable(), sortOrder: z.number().int() }).strict()).safeParse(rows[0].result).success) throw new Error("invalid category result");
      return { status: "available" as const, items: rows[0].result };
    });
  },
  async category(locale: unknown, categorySlug: unknown) {
    if ((locale !== "fr" && locale !== "ar" && locale !== "en") || typeof categorySlug !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(categorySlug)) return { status: "invalid" as const };
    return handled(async () => {
      const { rows } = await db.query<{ result: unknown }>("SELECT commerce.read_public_category($1::uuid,$2::text,$3::text) AS result", [storeId, locale, categorySlug]);
      if (!rows[0]) throw new Error("invalid category result");
      if (rows[0].result === null) return { status: "not_found" as const };
      const checked = z.object({ slug: z.string(), name: z.string(), parentSlug: z.string().nullable(), sortOrder: z.number().int() }).strict().safeParse(rows[0].result);
      if (!checked.success) throw new Error("invalid category result");
      return { status: "available" as const, result: checked.data };
    });
  },
  async excludeSource(owner: TrackihaOwnerPrincipal, sourceProductId: unknown, raw: unknown) {
    if (!validOwner(owner, storeId)) return { status: "rejected" as const, reason: "FORBIDDEN" as const };
    if (typeof sourceProductId !== "string" || !zUuid.test(sourceProductId)) return { status: "rejected" as const, reason: "INVALID_INPUT" as const };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { status: "rejected" as const, reason: "INVALID_INPUT" as const };
    const body = raw as Record<string, unknown>;
    if (Object.keys(body).join(",") !== "excluded" || typeof body.excluded !== "boolean") return { status: "rejected" as const, reason: "INVALID_INPUT" as const };
    return handled(async () => {
      const { rows } = await db.query<{ changed: boolean }>("SELECT commerce.set_source_product_exclusion($1::uuid,$2::uuid,$3::uuid,$4::boolean) AS changed", [storeId, owner.userId, sourceProductId, body.excluded]);
      if (rows[0]?.changed !== true) return { status: "rejected" as const, reason: "CONFLICT" as const };
      return { status: "updated" as const, sourceProductId, excluded: body.excluded };
    });
  },
  async sourceProducts(owner: TrackihaOwnerPrincipal, raw: unknown) {
    if (!validOwner(owner, storeId)) return { status: "rejected" as const, reason: "FORBIDDEN" as const };
    const parsed = sourceQuery.safeParse(raw); if (!parsed.success) return { status: "rejected" as const, reason: "INVALID_INPUT" as const };
    return handled(async () => {
      const v = parsed.data;
      const { rows } = await db.query<{ item: unknown }>("SELECT commerce.search_admin_source_products_filtered($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::integer,$7::integer) AS item",
        [storeId, owner.userId, v.barcode ?? null, v.match, v.status, v.limit, v.offset]);
      return { status: "available" as const, items: rows.slice(0, v.limit).map(r => r.item), page: { limit: v.limit, offset: v.offset, hasMore: rows.length > v.limit, nextOffset: rows.length > v.limit && v.offset + v.limit <= 10000 ? v.offset + v.limit : null } };
    });
  },
});
export type CatalogDiscoveryService = ReturnType<typeof createCatalogDiscoveryService>;


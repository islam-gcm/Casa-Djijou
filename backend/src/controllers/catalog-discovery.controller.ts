import type { Request, Response } from "express";
import type { CatalogDiscoveryService } from "../services/catalog-discovery.service.js";
import type { TrackihaOwnerPrincipal } from "../models/identity/trackiha-owner.model.js";

const service = (req: Request) => req.app.locals.catalogDiscoveryService as CatalogDiscoveryService | undefined;
const unavailable = (res: Response): void => { res.status(503).json({ error: { code: "CATALOG_UNAVAILABLE", message: "Catalog unavailable", details: [] }, request_id: res.locals.requestId }); };
const invalid = (res: Response): void => { res.status(400).json({ error: { code: "INVALID_INPUT", message: "Invalid catalog query", details: [] }, request_id: res.locals.requestId }); };
export const browsePublicCatalog = async (req: Request, res: Response): Promise<void> => {
  res.set("Cache-Control", "no-store"); const api = service(req); if (!api) return unavailable(res);
  const productSlug = typeof req.params.slug === "string" ? req.params.slug : null;
  const result = await api.browse(req.query, productSlug);
  if (result.status === "invalid") { invalid(res); return; } if (result.status === "unavailable") { unavailable(res); return; }
  if (productSlug !== null && (result.result as { items?: unknown[] }).items?.length === 0) { res.status(404).json({ error: { code: "NOT_FOUND", message: "Product not found", details: [] }, request_id: res.locals.requestId }); return; }
  res.json({ data: result.result, request_id: res.locals.requestId });
};
export const getPublicCategories = async (req: Request, res: Response): Promise<void> => {
  res.set("Cache-Control", "no-store"); const api = service(req); if (!api) return unavailable(res);
  const result = await api.categories(req.query.locale ?? "fr");
  if (result.status === "invalid") { invalid(res); return; } if (result.status === "unavailable") { unavailable(res); return; }
  res.json({ data: result.items, request_id: res.locals.requestId });
};
export const getPublicCategory = async (req: Request, res: Response): Promise<void> => {
  res.set("Cache-Control", "no-store"); const api = service(req); if (!api) return unavailable(res);
  const result = await api.category(req.query.locale ?? "fr", req.params.slug);
  if (result.status === "invalid") { invalid(res); return; } if (result.status === "unavailable") { unavailable(res); return; }
  if (result.status === "not_found") { res.status(404).json({ error: { code: "NOT_FOUND", message: "Category not found", details: [] }, request_id: res.locals.requestId }); return; }
  res.json({ data: result.result, request_id: res.locals.requestId });
};
export const setSourceExclusion = async (req: Request, res: Response): Promise<void> => {
  const api = service(req); if (!api) { unavailable(res); return; }
  const result = await api.excludeSource(res.locals.trackihaOwner as TrackihaOwnerPrincipal, req.params.sourceProductId, req.body);
  if (result.status === "rejected") { const status = result.reason === "FORBIDDEN" ? 403 : result.reason === "CONFLICT" ? 409 : 400; res.status(status).json({ error: { code: result.reason, message: "Source preference rejected", details: [] }, request_id: res.locals.requestId }); return; }
  if (result.status === "unavailable") { unavailable(res); return; }
  res.json({ data: result, request_id: res.locals.requestId });
};
export const searchOwnerSourceProducts = async (req: Request, res: Response): Promise<void> => {
  const api = service(req); if (!api) { unavailable(res); return; }
  const result = await api.sourceProducts(res.locals.trackihaOwner as TrackihaOwnerPrincipal, req.query);
  if (result.status === "rejected") { const status = result.reason === "FORBIDDEN" ? 403 : 400; res.status(status).json({ error: { code: result.reason, message: "Source search rejected", details: [] }, request_id: res.locals.requestId }); return; }
  if (result.status === "unavailable") { unavailable(res); return; }
  res.set("Cache-Control", "no-store").json({ data: result, request_id: res.locals.requestId });
};

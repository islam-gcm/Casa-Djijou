import { Router } from "express";
import type { TrackihaOwnerAuthenticator } from "../models/identity/trackiha-owner.model.js";
import { requireTrackihaOwner } from "../middleware/trackiha-owner.middleware.js";
import { browsePublicCatalog, getPublicCategories, getPublicCategory, setSourceExclusion, searchOwnerSourceProducts } from "../controllers/catalog-discovery.controller.js";

/** Mount at /api/v1. Auth is applied only to the owner preference endpoint. */
export const createCatalogDiscoveryRouter = (authenticateOwner: TrackihaOwnerAuthenticator): Router => {
  const router = Router();
  router.get("/catalog/categories", getPublicCategories);
  router.get("/catalog/categories/:slug", getPublicCategory);
  router.get("/catalog/products", browsePublicCatalog);
  router.get("/catalog/products/:slug", browsePublicCatalog);
  const requireOwner = requireTrackihaOwner(authenticateOwner);
  router.get("/admin/catalog/source-products", requireOwner, searchOwnerSourceProducts);
  router.put("/admin/catalog/source-products/:sourceProductId/exclusion", requireOwner, setSourceExclusion);
  return router;
};

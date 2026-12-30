import { Router } from "express";
import { healthRouter } from "./health.routes.js";
import { localesRouter } from "./locales.routes.js";
import { demoRouter } from "./demo.routes.js";
import { requireLoopbackPeer } from "../middleware/demo-local.middleware.js";
import { developmentCatalogRouter } from "./development-catalog.routes.js";
import { createAdminRouter } from "./admin.routes.js";
import type { TrackihaOwnerAuthenticator } from "../models/identity/trackiha-owner.model.js";
import { deliveryRouter } from "./delivery.routes.js";
import { getPublishedCatalog } from "../controllers/catalog.controller.js";

export const createApiRouter = (demoEnabled: boolean, authenticateOwner: TrackihaOwnerAuthenticator): Router => {
  const apiRouter = Router();
  apiRouter.use(healthRouter);
  apiRouter.use(localesRouter);
  apiRouter.use("/admin", createAdminRouter(authenticateOwner));
  apiRouter.use("/delivery",deliveryRouter);
  apiRouter.get("/catalog",getPublishedCatalog);
  if (demoEnabled) apiRouter.use(requireLoopbackPeer, demoRouter);
  if (demoEnabled) apiRouter.use(requireLoopbackPeer, developmentCatalogRouter);
  return apiRouter;
};

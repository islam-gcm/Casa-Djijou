import { Router } from "express";
import { getAdminDeliveryBaseRates, getAdminSession,createAdminPromotion,listAdminPromotions,deactivateAdminPromotion,createAdminCategory,createAdminProduct,publishAdminProduct,editAdminProduct,listAdminCategories,listAdminProducts,getAdminProduct,searchAdminSourceProducts,listAdminSaleRules,createAdminSaleRule,deactivateAdminSaleRule } from "../controllers/admin.controller.js";
import { editAdminCategory,addAdminVariant,editAdminVariant } from "../controllers/admin.controller.js";
import { requireTrackihaOwner } from "../middleware/trackiha-owner.middleware.js";
import type { TrackihaOwnerAuthenticator } from "../models/identity/trackiha-owner.model.js";

import { createAdminOrdersRouter } from "./admin-orders.routes.js";
import { createAdminImageRouter } from "./admin-image.routes.js";
import { createAdminParcel,reconcileAdminParcel,beginAdminParcelCancellation,confirmAdminParcelCancellation } from "../controllers/admin-parcels.controller.js";

import { createAdminFinancialRouter } from "./admin-financial.routes.js";
import { getAdminChannelReport } from "../controllers/admin-channel-report.controller.js";

export const createAdminRouter = (authenticate: TrackihaOwnerAuthenticator): Router => {
  const router = Router();
  router.use(requireTrackihaOwner(authenticate));
  router.get("/session", getAdminSession);
  router.get("/delivery/base-rates", getAdminDeliveryBaseRates);
  router.get("/promotions",listAdminPromotions);
  router.post("/promotions",createAdminPromotion);
  router.post("/promotions/:promotionId/deactivate",deactivateAdminPromotion);
  router.get("/sale-rules",listAdminSaleRules);
  router.post("/sale-rules",createAdminSaleRule);
  router.post("/sale-rules/:ruleId/deactivate",deactivateAdminSaleRule);
  router.use("/catalog",createAdminImageRouter());
  router.get("/catalog/categories",listAdminCategories);
  router.get("/catalog/products",listAdminProducts);
  router.get("/catalog/products/:productId",getAdminProduct);
  router.get("/catalog/source-products",searchAdminSourceProducts);
  router.post("/catalog/categories",createAdminCategory);
  router.put("/catalog/categories/:categoryId",editAdminCategory);
  router.post("/catalog/products",createAdminProduct);
  router.put("/catalog/products/:productId",editAdminProduct);
  router.post("/catalog/products/:productId/variants",addAdminVariant);
  router.put("/catalog/products/:productId/variants/:variantId",editAdminVariant);
  router.post("/catalog/products/:productId/publication",publishAdminProduct);
  router.use("/orders",createAdminOrdersRouter());
  router.post("/orders/:orderId/parcel",createAdminParcel);
  router.post("/orders/:orderId/parcel/reconcile",reconcileAdminParcel);
  router.post("/orders/:orderId/parcel/cancellation/begin",beginAdminParcelCancellation);
  router.post("/orders/:orderId/parcel/cancellation/confirm",confirmAdminParcelCancellation);
  router.use(createAdminFinancialRouter());
  router.get("/finance/channel-merchandise",getAdminChannelReport);
  return router;
};

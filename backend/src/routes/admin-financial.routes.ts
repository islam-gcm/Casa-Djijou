import { Router } from "express";
import { correctAdminDelivery,getAdminDeliveryCorrection,getAdminOnlineTotals,receiveAdminReturn,recordAdminDeliveryOutcome } from "../controllers/admin-financial.controller.js";

/** Mount AFTER requireTrackihaOwner. Corrections remain unavailable unless the
 * independent reviewed DB gate is installed and enabled. */
export const createAdminFinancialRouter=():Router=>{
  const router=Router();
  router.post("/orders/:orderId/delivery-outcome",recordAdminDeliveryOutcome);
  router.post("/orders/:orderId/delivery-correction",correctAdminDelivery);
  router.get("/orders/:orderId/delivery-correction",getAdminDeliveryCorrection);
  router.post("/orders/:orderId/return-receipt",receiveAdminReturn);
  router.get("/finance/online-merchandise",getAdminOnlineTotals);
  return router;
};

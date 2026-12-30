import { Router } from "express";
import { applyAdminStockOperation,getAdminOrder,listAdminOrders } from "../controllers/admin-orders.controller.js";

/** Mount under the existing /admin router AFTER requireTrackihaOwner. */
export const createAdminOrdersRouter=():Router=>{
  const router=Router();
  router.get("/",listAdminOrders);
  router.get("/:orderId",getAdminOrder);
  router.post("/:orderId/stock-operation",applyAdminStockOperation);
  return router;
};

import { Router } from "express";
import { getDemo, patchDemoProduct, postDemoOrder, postDemoOrderAction, resetDemo } from "../controllers/demo.controller.js";

export const demoRouter = Router();
demoRouter.get("/demo", getDemo);
demoRouter.post("/demo/reset", resetDemo);
demoRouter.post("/demo/orders", postDemoOrder);
demoRouter.patch("/demo/products/:productId", patchDemoProduct);
demoRouter.post("/demo/orders/:orderId/:action", postDemoOrderAction);

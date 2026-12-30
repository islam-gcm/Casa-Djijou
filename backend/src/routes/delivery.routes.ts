import { Router } from "express";
import { getDeliveryWilayas,getDeliveryCommunes,getDeliveryCenters,getDeliveryQuote } from "../controllers/delivery.controller.js";

export const deliveryRouter=Router();
deliveryRouter.get("/wilayas",getDeliveryWilayas);
deliveryRouter.get("/communes",getDeliveryCommunes);
deliveryRouter.get("/centers",getDeliveryCenters);
deliveryRouter.get("/quote",getDeliveryQuote);

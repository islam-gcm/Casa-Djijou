import { Router } from "express";
import { getDevelopmentProducts } from "../controllers/development-catalog.controller.js";

export const developmentCatalogRouter = Router();
developmentCatalogRouter.get("/development/products", getDevelopmentProducts);

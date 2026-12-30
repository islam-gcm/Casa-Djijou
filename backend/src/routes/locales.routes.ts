import { Router } from "express";
import { getLocales } from "../controllers/locales.controller.js";

export const localesRouter = Router();
localesRouter.get("/locales", getLocales);

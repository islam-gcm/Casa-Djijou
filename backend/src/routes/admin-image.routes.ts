import express, { Router, type RequestHandler } from "express";
import { maxCatalogImageBytes } from "../models/catalog/imagekit.model.js";
import { isCatalogImageMime } from "../services/catalog-imagekit.service.js";
import { adminImageError, uploadAdminCatalogImage } from "../controllers/admin-image.controller.js";

// Called only after the existing owner middleware. Limit buffered image bodies
// per process, before Express consumes them. No compressed form or JSON bodies.
export const createAdminImageRouter = (): Router => {
  const router = Router();
  let active = 0;
  const guard: RequestHandler = (req, res, next) => {
    if (!req.app.locals.adminImageService) return adminImageError(res, 503, "IMAGEKIT_UNAVAILABLE", "Image upload is unavailable");
    if (!isCatalogImageMime(req.get("content-type")?.toLowerCase()) ||
        (req.get("content-encoding") ?? "identity").toLowerCase() !== "identity") {
      return adminImageError(res, 415, "INVALID_IMAGE_TYPE", "Use an uncompressed binary JPEG, PNG or WebP body");
    }
    if (active >= 2) return adminImageError(res, 429, "UPLOAD_BUSY", "Too many uploads are in progress");
    active++;
    let released = false;
    const release = () => { if (!released) { released = true; active--; } };
    res.once("finish", release);
    res.once("close", release);
    next();
  };
  router.post("/images", guard, express.raw({ type: () => true, limit: maxCatalogImageBytes, inflate: false }), uploadAdminCatalogImage);
  return router;
};

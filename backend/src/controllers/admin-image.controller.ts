import type { Request, Response } from "express";
import type { TrackihaOwnerPrincipal } from "../models/identity/trackiha-owner.model.js";
import { isCatalogImageMime, type CatalogImageService } from "../services/catalog-imagekit.service.js";

export const adminImageError = (res: Response, status: number, code: string, message: string, details: unknown[] = []): void => {
  res.status(status).json({ error: { code, message, details }, request_id: res.locals.requestId });
};

export const uploadAdminCatalogImage = async (req: Request, res: Response): Promise<void> => {
  const service = req.app.locals.adminImageService as CatalogImageService | undefined;
  if (!service) return adminImageError(res, 503, "IMAGEKIT_UNAVAILABLE", "Image upload is unavailable");
  const mime = req.get("content-type")?.toLowerCase();
  if (!isCatalogImageMime(mime) || !Buffer.isBuffer(req.body)) return adminImageError(res, 400, "INVALID_IMAGE", "Expected binary JPEG, PNG or WebP");
  const result = await service.upload(res.locals.trackihaOwner as TrackihaOwnerPrincipal, mime, req.body);
  switch (result.status) {
    case "uploaded":
      res.status(201).json({ data: result.asset, request_id: res.locals.requestId });
      return;
    case "forbidden":
      return adminImageError(res, 403, "FORBIDDEN", "Trackiha store owner access is required");
    case "invalid":
      return adminImageError(res, 400, "INVALID_IMAGE", "Image format, signature or size is invalid");
    case "busy":
      return adminImageError(res, 429, "UPLOAD_BUSY", "Another upload is in progress");
    case "uncertain":
      return adminImageError(res, 503, "UPLOAD_UNCERTAIN", "Check the ImageKit dashboard for this path before retrying", [{ uploadPath: result.uploadPath }]);
    case "unavailable":
      return adminImageError(res, 503, "IMAGEKIT_UNAVAILABLE", "Image upload is unavailable");
  }
};

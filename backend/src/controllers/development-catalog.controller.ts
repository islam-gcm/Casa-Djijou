import type { Request, Response } from "express";
import type { DevelopmentCatalogResult } from "../services/development-catalog.service.js";

export const getDevelopmentProducts = async (req: Request, res: Response): Promise<void> => {
  const reader = req.app.locals.developmentCatalogReader as (() => Promise<DevelopmentCatalogResult>) | undefined;
  const result = reader ? await reader() : { status: "unavailable" as const };
  if (result.status === "unavailable") {
    res.status(503).json({ error: { code: "CATALOG_UNAVAILABLE", message: "Development catalog unavailable", details: [] }, request_id: res.locals.requestId as string | undefined });
    return;
  }
  res.status(200).json({ data: result, request_id: res.locals.requestId as string | undefined });
};

import type { Request, Response } from "express";
import type { ApiData } from "../models/api.model.js";
import { getSupportedLocales } from "../models/locale.model.js";

export const getLocales = async (_req: Request, res: Response): Promise<void> => {
  const body: ApiData<{ locales: readonly string[] }> = {
    data: { locales: getSupportedLocales() },
    request_id: res.locals.requestId as string | undefined,
  };
  res.status(200).json(body);
};

import type { Request, Response } from "express";
import type { ApiData } from "../models/api.model.js";
import { getHealthStatus } from "../models/health.model.js";

export const getHealth = async (_req: Request, res: Response): Promise<void> => {
  const body: ApiData<ReturnType<typeof getHealthStatus>> = {
    data: getHealthStatus(),
    request_id: res.locals.requestId as string | undefined,
  };
  res.status(200).json(body);
};

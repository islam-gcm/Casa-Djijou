import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import type { Logger } from "pino";
import { createLogger } from "../logger.js";

const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const createRequestIdMiddleware = (logger: Logger | undefined): RequestHandler => {
  const requestLogger = logger ?? createLogger();
  return (req, res, next) => {
    const supplied = req.get("x-request-id");
    const requestId = supplied && requestIdPattern.test(supplied) ? supplied : randomUUID();
    res.setHeader("x-request-id", requestId);
    res.locals.requestId = requestId;
    const startedAt = process.hrtime.bigint();
    res.on("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      requestLogger.info({ requestId, method: req.method, statusCode: res.statusCode, durationMs }, "request completed");
    });
    next();
  };
};

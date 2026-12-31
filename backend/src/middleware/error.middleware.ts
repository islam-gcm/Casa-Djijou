import type { ErrorRequestHandler, RequestHandler } from "express";
import type { Logger } from "pino";
import { createLogger } from "../logger.js";

export const notFoundMiddleware: RequestHandler = (_req, res) => {
  res.status(404).json({
    error: { code: "NOT_FOUND", message: "Route not found", details: [] },
    request_id: res.locals.requestId as string | undefined,
  });
};

export const createErrorHandler = (logger: Logger | undefined): ErrorRequestHandler => {
  const errorLogger = logger ?? createLogger();
  return (error: unknown, _req, res, _next) => {
    const requestId = res.locals.requestId as string | undefined;
    const uncertainCatalogue=typeof error==="object"&&error!==null&&"code" in error&&error.code==="CATALOG_COMMIT_UNCERTAIN";
    const statusCode = uncertainCatalogue ? 503 : isPayloadTooLarge(error) ? 413 : isMalformedJson(error) ? 400 : 500;
    const code = uncertainCatalogue ? "CATALOG_COMMIT_UNCERTAIN" : statusCode === 413 ? "PAYLOAD_TOO_LARGE" : statusCode === 400 ? "INVALID_JSON" : "INTERNAL_ERROR";
    const message = uncertainCatalogue ? "Catalogue write outcome uncertain; reload the authoritative record before retrying" : statusCode === 413
      ? "Request body is too large"
      : statusCode === 400
        ? "Request body must be valid JSON"
        : "An unexpected error occurred";
    errorLogger.error({ requestId, statusCode, code }, "request failed");
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.status(statusCode).json({
      error: { code, message, details: [] },
      request_id: requestId,
    });
  };
};

const isPayloadTooLarge = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "type" in error && error.type === "entity.too.large";

const isMalformedJson = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "type" in error && error.type === "entity.parse.failed";

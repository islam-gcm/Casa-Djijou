import type { NextFunction, Request, Response, RequestHandler } from "express";
import type { TrackihaOwnerAuthenticator } from "../models/identity/trackiha-owner.model.js";
import { isTrackihaAccessToken } from "../services/identity/trackiha-owner.service.js";

const bearerToken = (req: Request): string | null => {
  let count = 0;
  // Node may collapse duplicate Authorization headers; reject them explicitly.
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    if (req.rawHeaders[i]?.toLowerCase() === "authorization") count++;
  }
  if (count !== 1) return null;
  const match = /^Bearer ([^\s]+)$/i.exec(req.get("authorization") ?? "");
  const token = match?.[1];
  return isTrackihaAccessToken(token) ? token : null;
};

const deny = (res: Response, status: 401 | 403 | 503): void => {
  const error = status === 401 ? { code: "UNAUTHENTICATED", message: "A valid Trackiha access token is required" }
    : status === 403 ? { code: "FORBIDDEN", message: "Trackiha store owner access is required" }
      : { code: "AUTH_UNAVAILABLE", message: "Admin authentication is temporarily unavailable" };
  if (status === 401) res.set("WWW-Authenticate", "Bearer");
  res.status(status).json({ error: { ...error, details: [] }, request_id: res.locals.requestId as string | undefined });
};

/** Install before every admin route. Only this middleware sets trackihaOwner. */
export const requireTrackihaOwner = (authenticate: TrackihaOwnerAuthenticator): RequestHandler =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    res.set("Cache-Control", "no-store");
    const token = bearerToken(req);
    if (!token) return deny(res, 401);
    try {
      const result = await authenticate(token);
      if (result.status === "authorized") {
        res.locals.trackihaOwner = result.principal;
      } else {
        return deny(res, result.status === "unauthenticated" ? 401 : result.status === "forbidden" ? 403 : 503);
      }
    } catch {
      return deny(res, 503);
    }
    next();
  };

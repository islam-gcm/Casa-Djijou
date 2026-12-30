import type { NextFunction, Request, Response } from "express";
import { isIP } from "node:net";

export function isLoopbackPeer(address: string | undefined): boolean {
  if (!address) return false;
  const normalized = address.toLowerCase().split("%", 1)[0] ?? "";
  return normalized === "::1" || normalized === "127.0.0.1" ||
    (normalized.startsWith("127.") && normalized.split(".").length === 4) ||
    (normalized.startsWith("::ffff:") && isLoopbackPeer(normalized.slice("::ffff:".length)));
}

export const requireLoopbackPeer = (req: Request, res: Response, next: NextFunction): void => {
  // Use the actual TCP peer. Forwarded headers can be supplied by any caller and are not trusted here.
  // Restrict Host as well: a public domain resolving to loopback must not gain
  // same-origin access to the unauthenticated local tester.
  const host = req.get("host");
  const origin = req.get("origin");
  const fetchSite = req.get("sec-fetch-site");
  if (!isLoopbackPeer(req.socket.remoteAddress) || !isLocalHostHeader(host) ||
      (origin !== undefined && !isLocalOrigin(origin)) || fetchSite === "cross-site") {
    res.status(404).json({
      error: { code: "NOT_FOUND", message: "Route not found", details: [] },
      request_id: res.locals.requestId as string | undefined,
    });
    return;
  }
  next();
};

const isLocalName = (hostname: string): boolean => hostname === "localhost" || (isIP(hostname) !== 0 && isLoopbackPeer(hostname));

const isLocalHostHeader = (host: string | undefined): boolean => {
  if (!host) return false;
  try {
    const url = new URL(`http://${host}`);
    return isLocalName(url.hostname.replace(/^\[|\]$/g, "")) && url.host === host;
  } catch {
    return false;
  }
};

const isLocalOrigin = (origin: string): boolean => {
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && isLocalName(url.hostname.replace(/^\[|\]$/g, "")) && url.origin === origin;
  } catch {
    return false;
  }
};

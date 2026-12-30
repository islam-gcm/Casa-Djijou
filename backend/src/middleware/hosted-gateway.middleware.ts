import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { RequestHandler } from "express";

export type HostedDeployment = Readonly<{ mode: "locked" | "database-check" | "active"; edgeSecret: string; siteOrigin?: string }>;
export const edgeSecretPattern = /^[a-f0-9]{64}$/;

/** Render must use an explicit deployment mode; normal local dev is unaffected. */
export function readHostedDeployment(env: NodeJS.ProcessEnv, required = false): HostedDeployment | undefined {
  const mode = env.CASA_HOSTED_MODE;
  if (!mode && !required && env.RENDER !== "true") return undefined;
  if (mode !== "locked" && mode !== "database-check" && mode !== "active") throw new Error("CASA_HOSTED_MODE must be locked, database-check or active");
  if (env.NODE_ENV !== "production") throw new Error("Hosted deployment requires NODE_ENV=production");
  if (!env.CASA_EDGE_PROXY_SECRET || !edgeSecretPattern.test(env.CASA_EDGE_PROXY_SECRET)) throw new Error("Configure a 64-character lowercase hexadecimal CASA_EDGE_PROXY_SECRET");
  if (mode !== "active") return {mode,edgeSecret:env.CASA_EDGE_PROXY_SECRET};
  if (env.COMMERCE_CLIENT_DEMO_READ_ONLY === "true" || env.COMMERCE_CLIENT_DEMO_SOURCE_ONLY === "true" || env.TRACKIHA_DEVELOPMENT_BARCODES?.trim()) throw new Error("Local demo/development catalogue configuration cannot be hosted");
  try {
    const url = new URL(env.PUBLIC_SITE_URL ?? "");
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash || !url.hostname.includes(".") || isIP(url.hostname) || url.hostname.endsWith(".localhost")) throw Error();
    return {mode,edgeSecret:env.CASA_EDGE_PROXY_SECRET,siteOrigin:url.origin};
  } catch { throw new Error("Active hosted deployment requires the reviewed public HTTPS site origin"); }
}

/** The shared edge token authenticates the Cloudflare proxy, not the end user.
 * Existing owner/customer checks remain mandatory. Direct Render requests can
 * access only non-database health. Never trust arbitrary forwarding headers. */
export const createHostedGatewayGuard = (policy: HostedDeployment): RequestHandler => (req,res,next) => {
  res.set("Cache-Control","no-store");
  if ((req.method === "GET" || req.method === "HEAD") && req.originalUrl === "/api/v1/health") return next();
  const reject=(status:number,code:string,message:string)=>{res.status(status).json({error:{code,message,details:[]},request_id:res.locals.requestId});};
  const supplied = req.get("x-casa-edge-token") ?? "";
  if (!edgeSecretPattern.test(supplied) || !timingSafeEqual(Buffer.from(supplied),Buffer.from(policy.edgeSecret))) return reject(403,"FORBIDDEN","Use the authorized website");
  if (policy.mode !== "active") return reject(503,"DEPLOYMENT_LOCKED","The website is not open for transactions");
  const origin = req.get("origin");
  if ((origin && origin !== policy.siteOrigin) || (!["GET","HEAD"].includes(req.method) && origin !== policy.siteOrigin)) return reject(403,"FORBIDDEN","Invalid website origin");
  const ip = req.get("x-casa-client-ip") ?? "";
  if (!isIP(ip)) return reject(403,"FORBIDDEN","Invalid gateway request");
  res.locals.hostedClientIp = ip;
  // Do not let downstream code mistakenly treat the shared gateway secret as a
  // customer credential or log it; the authenticated client IP stays in locals.
  delete req.headers["x-casa-edge-token"];
  delete req.headers["x-casa-client-ip"];
  next();
};

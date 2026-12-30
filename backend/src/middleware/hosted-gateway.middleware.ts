import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { RequestHandler } from "express";

export type HostedDeployment = Readonly<{ mode: "locked" | "database-check" | "site-test-pilot" | "active"; edgeSecret: string; siteOrigin?: string }>;
export const edgeSecretPattern = /^[a-f0-9]{64}$/;
const pilotReads=new Set(["/api/v1/admin/session","/api/v1/admin/catalog/categories","/api/v1/admin/catalog/products","/api/v1/admin/catalog/source-products"]);
const pilotDetail=/^\/api\/v1\/admin\/catalog\/products\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const hostedPilotAllows=(method:string,path:string)=>method==="GET"&&(pilotReads.has(path)||pilotDetail.test(path));

/** Render must use an explicit deployment mode; normal local dev is unaffected. */
export function readHostedDeployment(env: NodeJS.ProcessEnv, required = false): HostedDeployment | undefined {
  const mode = env.CASA_HOSTED_MODE;
  if (!mode && !required && env.RENDER !== "true") return undefined;
  if (mode !== "locked" && mode !== "database-check" && mode !== "site-test-pilot" && mode !== "active") throw new Error("CASA_HOSTED_MODE must be locked, database-check, site-test-pilot or active");
  if (env.NODE_ENV !== "production") throw new Error("Hosted deployment requires NODE_ENV=production");
  if (!env.CASA_EDGE_PROXY_SECRET || !edgeSecretPattern.test(env.CASA_EDGE_PROXY_SECRET)) throw new Error("Configure a 64-character lowercase hexadecimal CASA_EDGE_PROXY_SECRET");
  if (mode === "locked" || mode === "database-check") return {mode,edgeSecret:env.CASA_EDGE_PROXY_SECRET};
  if (env.COMMERCE_CLIENT_DEMO_READ_ONLY === "true" || env.COMMERCE_CLIENT_DEMO_SOURCE_ONLY === "true" || env.TRACKIHA_DEVELOPMENT_BARCODES?.trim()) throw new Error("Local demo/development catalogue configuration cannot be hosted");
  try {
    const url = new URL((mode==="site-test-pilot"?env.CASA_SITE_ORIGIN:env.PUBLIC_SITE_URL) ?? "");
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash || !url.hostname.includes(".") || isIP(url.hostname) || url.hostname.endsWith(".localhost")) throw Error();
    if(mode==="site-test-pilot" && url.origin!=="https://casa-djijou.pages.dev")throw Error();
    return {mode,edgeSecret:env.CASA_EDGE_PROXY_SECRET,siteOrigin:url.origin};
  } catch { throw new Error("Hosted deployment requires the reviewed public HTTPS site origin"); }
}

/** The shared edge token authenticates the Cloudflare proxy, not the end user.
 * Existing owner/customer checks remain mandatory. Direct Render requests can
 * access only non-database health. Never trust arbitrary forwarding headers. */
export const createHostedGatewayGuard = (policy: HostedDeployment): RequestHandler => {
  // Single-instance pilot budget: intentionally bounded even for malicious or
  // unauthenticated requests. No impact on the normal/active deployment.
  let windowStart=Date.now(),windowRequests=0,inFlight=0;
  return (req,res,next) => {
  res.set("Cache-Control","no-store");
  if ((req.method === "GET" || req.method === "HEAD") && req.originalUrl === "/api/v1/health") return next();
  const reject=(status:number,code:string,message:string)=>{res.status(status).json({error:{code,message,details:[]},request_id:res.locals.requestId});};
  const supplied = req.get("x-casa-edge-token") ?? "";
  if (!edgeSecretPattern.test(supplied) || !timingSafeEqual(Buffer.from(supplied),Buffer.from(policy.edgeSecret))) return reject(403,"FORBIDDEN","Use the authorized website");
  if (policy.mode === "locked" || policy.mode === "database-check") return reject(503,"DEPLOYMENT_LOCKED","The website is not open for transactions");
  const origin = req.get("origin");
  if ((origin && origin !== policy.siteOrigin) || (!["GET","HEAD"].includes(req.method) && origin !== policy.siteOrigin)) return reject(403,"FORBIDDEN","Invalid website origin");
  const ip = req.get("x-casa-client-ip") ?? "";
  if (!isIP(ip)) return reject(403,"FORBIDDEN","Invalid gateway request");
  if(policy.mode==="site-test-pilot"){
    if(!hostedPilotAllows(req.method,req.path)||req.originalUrl.length>2048)return reject(403,"SITE_TEST_READ_ONLY","Only approved Site Test catalogue reads are available");
    const now=Date.now();if(now-windowStart>=60000||now<windowStart){windowStart=now;windowRequests=0;}
    if(windowRequests>=60||inFlight>=4){res.set("Retry-After","10");return reject(429,"RATE_LIMITED","Site Test pilot request limit reached");}
    windowRequests++;inFlight++;let released=false;const release=()=>{if(!released){released=true;inFlight--;}};
    res.once("finish",release);res.once("close",release);
  }
  res.locals.hostedClientIp = ip;
  // Do not let downstream code mistakenly treat the shared gateway secret as a
  // customer credential or log it; the authenticated client IP stays in locals.
  delete req.headers["x-casa-edge-token"];
  delete req.headers["x-casa-client-ip"];
  next();
};};

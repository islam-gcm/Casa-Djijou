import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { RequestHandler } from "express";

export type HostedDeployment = Readonly<{ mode: "locked" | "database-check" | "site-test-pilot" | "client-catalogue" | "active"; edgeSecret: string; siteOrigin?: string }>;
export const edgeSecretPattern = /^[a-f0-9]{64}$/;
const pilotReads=new Set(["/api/v1/admin/session","/api/v1/admin/catalog/categories","/api/v1/admin/catalog/products","/api/v1/admin/catalog/source-products"]);
const pilotDetail=/^\/api\/v1\/admin\/catalog\/products\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const hostedPilotAllows=(method:string,path:string)=>method==="GET"&&(pilotReads.has(path)||pilotDetail.test(path));
const catalogueReads=new Set(["/api/v1/admin/promotions","/api/v1/admin/sale-rules"]);
const cataloguePosts=new Set(["/api/v1/admin/catalog/categories","/api/v1/admin/catalog/products","/api/v1/admin/catalog/images","/api/v1/admin/promotions","/api/v1/admin/sale-rules"]);
const uuidPath="[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const cataloguePostDetail=new RegExp(`^/api/v1/admin/(?:catalog/products/${uuidPath}/(?:variants|publication)|(?:promotions|sale-rules)/${uuidPath}/deactivate)$`);
const cataloguePutDetail=new RegExp(`^/api/v1/admin/catalog/(?:categories/${uuidPath}|products/${uuidPath}(?:/variants/${uuidPath})?|source-products/${uuidPath}/exclusion)$`);
/** A separate owner-only management surface; no public catalogue/customer/order/provider routes. */
export const hostedClientCatalogueAllows=(method:string,path:string)=>
  hostedPilotAllows(method,path)||(method==="GET"&&catalogueReads.has(path))||
  (method==="POST"&&(cataloguePosts.has(path)||cataloguePostDetail.test(path)))||
  (method==="PUT"&&cataloguePutDetail.test(path));

/** Render must use an explicit deployment mode; normal local dev is unaffected. */
export function readHostedDeployment(env: NodeJS.ProcessEnv, required = false): HostedDeployment | undefined {
  const mode = env.CASA_HOSTED_MODE;
  if (!mode && !required && env.RENDER !== "true") return undefined;
  if (mode !== "locked" && mode !== "database-check" && mode !== "site-test-pilot" && mode !== "client-catalogue" && mode !== "active") throw new Error("CASA_HOSTED_MODE must be locked, database-check, site-test-pilot, client-catalogue or active");
  if (env.NODE_ENV !== "production") throw new Error("Hosted deployment requires NODE_ENV=production");
  if (!env.CASA_EDGE_PROXY_SECRET || !edgeSecretPattern.test(env.CASA_EDGE_PROXY_SECRET)) throw new Error("Configure a 64-character lowercase hexadecimal CASA_EDGE_PROXY_SECRET");
  if (mode === "locked" || mode === "database-check") return {mode,edgeSecret:env.CASA_EDGE_PROXY_SECRET};
  if (env.COMMERCE_CLIENT_DEMO_READ_ONLY === "true" || env.COMMERCE_CLIENT_DEMO_SOURCE_ONLY === "true" || env.TRACKIHA_DEVELOPMENT_BARCODES?.trim()) throw new Error("Local demo/development catalogue configuration cannot be hosted");
  try {
    const scoped=mode==="site-test-pilot"||mode==="client-catalogue";
    const url = new URL((scoped?env.CASA_SITE_ORIGIN:env.PUBLIC_SITE_URL) ?? "");
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash || !url.hostname.includes(".") || isIP(url.hostname) || url.hostname.endsWith(".localhost")) throw Error();
    if(scoped && url.origin!=="https://casa-djijou.pages.dev")throw Error();
    return {mode,edgeSecret:env.CASA_EDGE_PROXY_SECRET,siteOrigin:url.origin};
  } catch { throw new Error("Hosted deployment requires the reviewed public HTTPS site origin"); }
}

/** The shared edge token authenticates the Cloudflare proxy, not the end user.
 * Existing owner/customer checks remain mandatory. Direct Render requests can
 * access only non-database health. Never trust arbitrary forwarding headers. */
export const createHostedGatewayGuard = (policy: HostedDeployment): RequestHandler => {
  // Single-instance pilot budget: intentionally bounded even for malicious or
  // unauthenticated requests. No impact on the normal/active deployment.
  let windowStart=Date.now(),windowRequests=0,inFlight=0,clientWriteInFlight=false;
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
  if(policy.mode==="client-catalogue"){
    const write=req.method!=="GET";
    if(!hostedClientCatalogueAllows(req.method,req.path)||req.originalUrl.length>2048||(write&&req.originalUrl!==req.path))return reject(403,"CATALOGUE_ONLY","Only approved website catalogue management is available");
    const now=Date.now();if(now-windowStart>=60000||now<windowStart){windowStart=now;windowRequests=0;}
    if(windowRequests>=60||inFlight>=4||(write&&clientWriteInFlight)){res.set("Retry-After","10");return reject(429,"RATE_LIMITED","Catalogue request limit reached");}
    windowRequests++;inFlight++;let released=false;const release=()=>{if(!released){released=true;inFlight--;}};
    res.once("finish",release);res.once("close",release);
    // Serialize complete write requests, including external image verification.
    // A disconnected write may still be running; do NOT release on close. If
    // finish is never emitted, preserve the fence until an operator reconciles
    // the operation and restarts this catalogue-only instance.
    if(write){clientWriteInFlight=true;res.once("finish",()=>{clientWriteInFlight=false;});}
    res.locals.hostedCatalogueMode="client-catalogue";
  }
  res.locals.hostedClientIp = ip;
  // Do not let downstream code mistakenly treat the shared gateway secret as a
  // customer credential or log it; the authenticated client IP stays in locals.
  delete req.headers["x-casa-edge-token"];
  delete req.headers["x-casa-client-ip"];
  next();
};};

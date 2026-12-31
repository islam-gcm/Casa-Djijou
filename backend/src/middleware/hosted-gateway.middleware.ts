import {isReviewedSiteOrigin} from "../hosted-site-origin.js";
import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { RequestHandler } from "express";

export type HostedDeployment = Readonly<{ mode: "locked" | "database-check" | "site-test-pilot" | "client-catalogue" | "public-preview" | "active"; edgeSecret: string; siteOrigin?: string }>;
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

// Public preview is not the full runtime. In particular, do not allow order
// creation, cancellation, stock, parcel, return, settlement or campaign release
// just because a future service happens to register one of those routes.
const previewGets=new Set([
  "/api/v1/locales","/api/v1/catalog/categories","/api/v1/catalog/products",
  "/api/v1/delivery/wilayas","/api/v1/delivery/communes","/api/v1/delivery/centers","/api/v1/delivery/quote",
  "/api/v1/account/session","/api/v1/account/profile","/api/v1/account/addresses","/api/v1/account/wishlist","/api/v1/account/marketing-preference","/api/v1/account/orders",
  "/api/v1/admin/dashboard/order-activity","/api/v1/admin/customers","/api/v1/admin/orders","/api/v1/admin/delivery/base-rates",
  "/api/v1/admin/marketing/campaigns","/api/v1/admin/marketing/campaigns/preview","/marketing/unsubscribe",
  "/api/v1/admin/finance/channel-merchandise"
]);
const previewPosts=new Set([
  "/api/v1/account/signup","/api/v1/account/login","/api/v1/account/logout","/api/v1/account/verify-email","/api/v1/account/request-password-reset","/api/v1/account/reset-password",
  "/api/v1/account/addresses","/api/v1/account/email-change/request","/api/v1/account/email-change/confirm","/api/v1/account/guest/session",
  "/api/v1/checkout/quote","/api/v1/checkout/preview","/api/v1/marketing/unsubscribe","/api/v1/admin/marketing/campaigns/prepare"
]);
const previewGetDetail=new RegExp(`^/api/v1/(?:catalog/(?:products|categories)/[a-z0-9]+(?:-[a-z0-9]+)*|account/orders/${uuidPath}|admin/(?:orders/${uuidPath}|customers/${uuidPath}(?:/orders)?|marketing/campaigns/${uuidPath}(?:/status)?))$`);
const previewAddress=new RegExp(`^/api/v1/account/addresses/${uuidPath}$`);
const previewPutDetail=new RegExp(`^/api/v1/account/(?:wishlist/${uuidPath}|addresses/${uuidPath}/default)$`);
export const hostedPublicPreviewAllows=(method:string,path:string)=>
  hostedClientCatalogueAllows(method,path)||
  (method==="GET"&&(previewGets.has(path)||previewGetDetail.test(path)))||
  (method==="POST"&&previewPosts.has(path))||
  (method==="PUT"&&(["/api/v1/account/password","/api/v1/account/marketing-preference"].includes(path)||previewPutDetail.test(path)))||
  (method==="PATCH"&&(path==="/api/v1/account/profile"||previewAddress.test(path)))||
  (method==="DELETE"&&previewAddress.test(path));

/** Render must use an explicit deployment mode; normal local dev is unaffected. */
export function readHostedDeployment(env: NodeJS.ProcessEnv, required = false): HostedDeployment | undefined {
  const mode = env.CASA_HOSTED_MODE;
  if (!mode && !required && env.RENDER !== "true") return undefined;
  if (mode !== "locked" && mode !== "database-check" && mode !== "site-test-pilot" && mode !== "client-catalogue" && mode !== "public-preview" && mode !== "active") throw new Error("CASA_HOSTED_MODE must be locked, database-check, site-test-pilot, client-catalogue, public-preview or active");
  if (env.NODE_ENV !== "production") throw new Error("Hosted deployment requires NODE_ENV=production");
  if (!env.CASA_EDGE_PROXY_SECRET || !edgeSecretPattern.test(env.CASA_EDGE_PROXY_SECRET)) throw new Error("Configure a 64-character lowercase hexadecimal CASA_EDGE_PROXY_SECRET");
  if (mode === "locked" || mode === "database-check") return {mode,edgeSecret:env.CASA_EDGE_PROXY_SECRET};
  if (env.COMMERCE_CLIENT_DEMO_READ_ONLY === "true" || env.COMMERCE_CLIENT_DEMO_SOURCE_ONLY === "true" || env.TRACKIHA_DEVELOPMENT_BARCODES?.trim()) throw new Error("Local demo/development catalogue configuration cannot be hosted");
  try {
    const scoped=mode==="site-test-pilot"||mode==="client-catalogue"||mode==="public-preview";
    const url = new URL((scoped?env.CASA_SITE_ORIGIN:env.PUBLIC_SITE_URL) ?? "");
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash || !url.hostname.includes(".") || isIP(url.hostname) || url.hostname.endsWith(".localhost")) throw Error();
    if(scoped && !isReviewedSiteOrigin(env.CASA_SITE_ORIGIN))throw Error();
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
  let publicWindowStart=Date.now(),publicRequests=0,publicInFlight=0,adminRequests=0,adminInFlight=0;
  const publicPeers=new Map<string,number>();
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
  if(policy.mode==="public-preview"){
    const write=req.method!=="GET",admin=req.path.startsWith("/api/v1/admin/");
    if(!hostedPublicPreviewAllows(req.method,req.path)||req.originalUrl.length>2048||(write&&req.originalUrl!==req.path))return reject(403,"PREVIEW_ONLY","Order placement and operational transactions are not open");
    const now=Date.now();
    if(now-publicWindowStart>=60000||now<publicWindowStart){publicWindowStart=now;publicRequests=0;adminRequests=0;publicPeers.clear();}
    const peer=`${admin?'admin':'public'}:${ip}`;
    const peerCount=publicPeers.get(peer)??0;
    if((!publicPeers.has(peer)&&publicPeers.size>=512)||peerCount>=(admin?60:30)||(admin?(adminRequests>=60||adminInFlight>=4||(write&&clientWriteInFlight)):(publicRequests>=120||publicInFlight>=4))){res.set("Retry-After","10");return reject(429,"RATE_LIMITED","Website request limit reached");}
    publicPeers.set(peer,peerCount+1);
    if(admin){adminRequests++;adminInFlight++;}else{publicRequests++;publicInFlight++;}
    let released=false;const release=()=>{if(!released){released=true;if(admin)adminInFlight--;else publicInFlight--;}};
    res.once("finish",release);res.once("close",release);
    if(admin&&write){clientWriteInFlight=true;res.once("finish",()=>{clientWriteInFlight=false;});}
    res.locals.hostedCatalogueMode="public-preview";
  }
  res.locals.hostedClientIp = ip;
  // Do not let downstream code mistakenly treat the shared gateway secret as a
  // customer credential or log it; the authenticated client IP stays in locals.
  delete req.headers["x-casa-edge-token"];
  delete req.headers["x-casa-client-ip"];
  next();
};};

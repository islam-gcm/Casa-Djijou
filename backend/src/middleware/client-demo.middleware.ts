import type {RequestHandler} from "express";
import type {ClientDemoPolicy} from "../services/client-demo-policy.service.js";
import {requireLoopbackPeer} from "./demo-local.middleware.js";

// Explicit read routes only: no customer data, checkout, provider calls, test
// runners or financial mutations. Newly added routes remain blocked by default.
const sourceOnlyReads=new Set(["/api/v1/health","/api/v1/locales","/api/v1/admin/session","/api/v1/admin/catalog/source-products"]);
const exactReads=new Set(["/api/v1/health","/api/v1/locales","/api/v1/catalog","/api/v1/catalog/categories","/api/v1/catalog/products","/api/v1/admin/session","/api/v1/admin/catalog/categories","/api/v1/admin/catalog/products","/api/v1/admin/catalog/source-products","/api/v1/admin/promotions","/api/v1/admin/sale-rules"]);
const publicDetail=/^\/api\/v1\/catalog\/(?:products|categories)\/[a-z0-9][a-z0-9-]{0,159}$/;
const adminDetail=/^\/api\/v1\/admin\/catalog\/products\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const createClientDemoGuard=(policy:ClientDemoPolicy):RequestHandler=>(req,res,next)=>{
 res.set("Cache-Control","no-store");
 requireLoopbackPeer(req,res,()=>{
  const path=req.path;
  if(policy.sourceOnly){if(req.method==="GET"&&sourceOnlyReads.has(path)){next();return;}}else if(req.method==="GET"&&(exactReads.has(path)||publicDetail.test(path)||adminDetail.test(path)||(policy.reports&&(path==="/api/v1/admin/finance/channel-merchandise"||path==="/api/v1/admin/dashboard/order-activity")))){next();return;}
  res.status(403).json({error:{code:"PRIVATE_DEMO_READ_ONLY",message:"This operation is unavailable in the private read-only demonstration",details:[]},request_id:res.locals.requestId});
 });
};

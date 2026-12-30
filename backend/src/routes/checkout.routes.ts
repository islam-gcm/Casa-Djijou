import { Router,type Request,type Response } from "express";
import { createCustomerActionGuard,customerError,readCustomerCookie,readNamedPrivateCookie,requireCustomerOrigin,type CustomerHttpConfig } from "../middleware/customer-access.middleware.js";
import { guestCheckoutCookieName } from "./order-access.routes.js";
import type { CheckoutActor,CheckoutPlacementRepository,CheckoutPlacementRequest } from "../models/checkout-placement.model.js";
import { checkoutScopeKey,placePendingOrder } from "../services/checkout-placement.service.js";
import { previewCheckout } from "../services/checkout-preview.service.js";
import { hashPresentedCustomerToken } from "../services/identity/customer-token.service.js";
import type { createCheckoutDeliveryRepository } from "../models/delivery/checkout-delivery-repository.model.js";
import type { CustomerIdentityService } from "../services/identity/customer-identity.service.js";
import type { OrderAccessService } from "../services/order-read.service.js";
import type { YalidineDeliveryService } from "../services/delivery/yalidine-delivery.service.js";

export type CheckoutRouteDependencies={config:CustomerHttpConfig;storeId:string;secret:string;identity:CustomerIdentityService;orderAccess:OrderAccessService;delivery:YalidineDeliveryService;quotes:ReturnType<typeof createCheckoutDeliveryRepository>;placement:CheckoutPlacementRepository;checkStockReady:()=>Promise<boolean>;checkPreviewReady?:()=>Promise<boolean>};
const data=(res:Response,status:number,value:unknown)=>{res.status(status).json({data:value,request_id:res.locals.requestId});};
const positive=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0&&v<1_000_000_000;
const object=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==="object"&&!Array.isArray(v);
export const createCheckoutRouter=(deps:CheckoutRouteDependencies):Router=>{
  const {config,storeId,secret,identity,orderAccess,delivery,quotes,placement,checkStockReady}=deps;
  const router=Router(),guard=createCustomerActionGuard(config);
  router.use(requireCustomerOrigin(config));
  const actor=async(req:Request):Promise<CheckoutActor|null>=>{
    const accountToken=readCustomerCookie(req,config.secureCookie),accountHash=hashPresentedCustomerToken(accountToken);
    const customer=await identity.authenticate(accountToken);
    if(customer&&accountHash)return {kind:"account",storeId,serverSubject:customer.id,sessionTokenHash:accountHash};
    const guestToken=readNamedPrivateCookie(req,guestCheckoutCookieName(config.secureCookie)),guestHash=hashPresentedCustomerToken(guestToken);
    const guest=await orderAccess.authenticateGuestCheckout(guestToken);
    return guest&&guestHash?{kind:"guest_session",storeId,serverSubject:guest.id,sessionTokenHash:guestHash}:null;
  };
  // A browser cannot submit one of the raw public delivery estimates as payment evidence.
  router.post("/quote",guard("checkout_quote",async(req,res)=>{
    const viewer=await actor(req);if(!viewer)return customerError(res,401,"CHECKOUT_SESSION_REQUIRED","Start a guest checkout or sign in first");
    if(!object(req.body))return customerError(res,400,"INVALID_ROUTE","Invalid delivery route");
    const {wilaya,commune,service,center}=req.body;
    if(!positive(wilaya)||!positive(commune)||(service!=="home"&&service!=="pickup")||(service==="pickup"&&!positive(center))||(service==="home"&&center!==undefined))return customerError(res,400,"INVALID_ROUTE","Invalid delivery route");
    try{
      const live=await delivery.quote(wilaya,commune,service,positive(center)?center:undefined);
      if(!live)return customerError(res,422,"DELIVERY_SERVICE_UNAVAILABLE","No verified tariff available");
      data(res,201,await quotes.persist(checkoutScopeKey(secret,viewer),live));
    }catch{return customerError(res,503,"DELIVERY_UNAVAILABLE","Delivery information is temporarily unavailable");}
  }));
  router.post("/preview",guard("checkout_preview",async(req,res)=>{
    const viewer=await actor(req);if(!viewer)return customerError(res,401,"CHECKOUT_SESSION_REQUIRED","Start a guest checkout or sign in first");
    if(!placement.previewRequired||!await deps.checkPreviewReady?.())return customerError(res,503,"CHECKOUT_UNAVAILABLE","Checkout preview is not open yet");
    const result=await previewCheckout(placement,viewer,req.body,secret);
    if(result.status==="rejected")return customerError(res,result.reason==="INVALID_INPUT"?400:result.reason==="CHECKOUT_SESSION_REQUIRED"?401:result.reason==="CHECKOUT_BUSY"||result.reason==="CHECKOUT_UNAVAILABLE"?503:409,result.reason,"Refresh the checkout details");
    data(res,201,result.preview);
  }));
  router.post("/orders",guard("place_order",async(req,res)=>{
    const viewer=await actor(req);if(!viewer)return customerError(res,401,"CHECKOUT_SESSION_REQUIRED","Start a guest checkout or sign in first");
    if(!placement.previewRequired||!await deps.checkPreviewReady?.()||!await checkStockReady())return customerError(res,503,"CHECKOUT_UNAVAILABLE","Orders are not open yet");
    if(!object(req.body))return customerError(res,400,"INVALID_INPUT","Invalid checkout request");
    const result=await placePendingOrder(placement,viewer,req.body as unknown as CheckoutPlacementRequest,secret,new Date().toISOString());
    if(result.status==="rejected")return customerError(res,result.reason==="INVALID_INPUT"||result.reason==="PREVIEW_REQUIRED"?400:result.reason==="CHECKOUT_SESSION_REQUIRED"?401:result.reason==="CHECKOUT_BUSY"||result.reason==="CHECKOUT_UNAVAILABLE"?503:409,result.reason,"Checkout could not be placed; refresh the order details");
    data(res,result.status==="placed"?201:200,{order_id:result.order.id,reference:result.order.publicCode,status:result.order.status});
  }));
  return router;
};

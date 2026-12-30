import { Router,type Request,type Response } from "express";
import { createCustomerActionGuard,customerError,readCustomerCookie,readNamedPrivateCookie,requireCustomerOrigin,type CustomerHttpConfig } from "../middleware/customer-access.middleware.js";
import type { OrderAccessService } from "../services/order-read.service.js";

export const guestCheckoutCookieName=(secure:boolean)=>secure?"__Host-cdj_guest_checkout":"cdj_guest_checkout";
const guestOrderCookieName=(secure:boolean)=>secure?"__Host-cdj_guest_order":"cdj_guest_order";
const body=(req:Request):Record<string,unknown>=>req.body&&typeof req.body==="object"&&!Array.isArray(req.body)?req.body:{};
const data=(res:Response,status:number,value:unknown)=>{res.status(status).json({data:value,request_id:res.locals.requestId});};
const invalid=(res:Response)=>customerError(res,400,"INVALID_INPUT","Invalid request or expired verification");
const missing=(res:Response)=>customerError(res,404,"ORDER_NOT_FOUND","Order not found");
const numberParam=(input:unknown):number|undefined=>input===undefined?undefined:typeof input==="string"&&/^\d{1,5}$/.test(input)?Number(input):NaN;
const setPrivateCookie=(res:Response,name:string,secure:boolean,cookie:{token:string;expiresAt:string})=>res.cookie(name,cookie.token,{httpOnly:true,secure,sameSite:"strict",path:"/",expires:new Date(cookie.expiresAt)});
export const createOrderAccessRouter=(config:CustomerHttpConfig,service:OrderAccessService):Router=>{
  const router=Router(),guard=createCustomerActionGuard(config);
  router.use(requireCustomerOrigin(config));
  router.post("/guest/session",guard("guest_checkout",async(req,res)=>{
    if(await service.authenticateGuestCheckout(readNamedPrivateCookie(req,guestCheckoutCookieName(config.secureCookie))))return data(res,200,{status:"issued"});
    const result=await service.issueGuestCheckoutSession();
    setPrivateCookie(res,guestCheckoutCookieName(config.secureCookie),config.secureCookie,result.cookie);
    data(res,201,{status:"issued"});
  }));
  router.post("/guest/tracking/request",guard("guest_tracking",async(req,res)=>{
    const {reference,email,locale}=body(req),result=await service.requestGuestTracking({reference,email,locale});
    if(result.status!=="accepted")return invalid(res);
    data(res,202,{status:"accepted"});
  }));
  router.post("/guest/tracking/redeem",guard("guest_redeem",async(req,res)=>{
    const {challengeId,token}=body(req),result=await service.redeemGuestTracking({challengeId,token});
    if(result.status!=="verified")return invalid(res);
    setPrivateCookie(res,guestOrderCookieName(config.secureCookie),config.secureCookie,result.cookie);
    data(res,200,{status:"verified",order_id:result.orderId});
  }));
  router.get("/guest/orders/:orderId",async(req,res)=>{
    const result=await service.getGuestOrder({grantToken:readNamedPrivateCookie(req,guestOrderCookieName(config.secureCookie)),orderId:req.params.orderId});
    if(result.status!=="available")return missing(res);
    data(res,200,result.order);
  });
  router.get("/orders",async(req,res)=>{
    const limit=numberParam(req.query.limit),offset=numberParam(req.query.offset);
    const result=await service.listCustomerOrders({sessionToken:readCustomerCookie(req,config.secureCookie),...(limit===undefined?{}:{limit}),...(offset===undefined?{}:{offset})});
    if(result.status==="unauthenticated")return customerError(res,401,"UNAUTHENTICATED","Customer sign-in required");
    if(result.status!=="available")return invalid(res);
    data(res,200,{items:result.items,next_offset:result.nextOffset});
  });
  router.get("/orders/:orderId",async(req,res)=>{
    const result=await service.getCustomerOrder({sessionToken:readCustomerCookie(req,config.secureCookie),orderId:req.params.orderId});
    if(result.status!=="available")return missing(res);
    data(res,200,result.order);
  });
  return router;
};

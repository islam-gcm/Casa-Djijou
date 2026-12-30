import type { Request,Response } from "express";
import { customerError,readCustomerCookie,readNamedPrivateCookie,type CustomerHttpConfig } from "../middleware/customer-access.middleware.js";
import type { CancellationRequestRepository } from "../models/cancellation-request-repository.model.js";
import type { TrackihaOwnerPrincipal } from "../models/identity/trackiha-owner.model.js";

const respond=(res:Response,status:number,data:unknown):void=>{res.status(status).json({data,request_id:res.locals.requestId});};
const unavailable=(res:Response)=>customerError(res,503,"CANCELLATION_REQUEST_UNAVAILABLE","Cancellation requests are temporarily unavailable");
const missing=(res:Response)=>customerError(res,404,"ORDER_NOT_FOUND","Order not found");
const empty=(req:Request)=>req.body&&typeof req.body==="object"&&!Array.isArray(req.body)&&Object.keys(req.body).length===0;

export const createCustomerCancellationController=(repo:CancellationRequestRepository,config:CustomerHttpConfig,kind:"account"|"guest",action:"read"|"request")=>async(req:Request,res:Response):Promise<void>=>{
 if(action==="request"&&!empty(req))return customerError(res,400,"INVALID_INPUT","Only an empty request is accepted");
 const token=kind==="account"?readCustomerCookie(req,config.secureCookie):readNamedPrivateCookie(req,config.secureCookie?"__Host-cdj_guest_order":"cdj_guest_order");
 try{const result=await repo.customer(kind,token,req.params.orderId,action);if(!result)return missing(res);
   if(result.status==="not_eligible")return customerError(res,409,"CANCELLATION_NOT_ELIGIBLE","Contact customer support; the order cannot be canceled online");
   respond(res,200,result);
 }catch{return unavailable(res);}
};
export const createAdminCancellationController=(repo:CancellationRequestRepository,action:"read"|"decline")=>async(req:Request,res:Response):Promise<void>=>{
 if(action==="decline"&&!empty(req))return customerError(res,400,"INVALID_INPUT","Only an empty request is accepted");
 const principal=res.locals.trackihaOwner as TrackihaOwnerPrincipal;
 try{const result=await repo.admin(principal,req.params.orderId,action);if(!result)return missing(res);respond(res,200,result);}catch{return unavailable(res);}
};
export const createAdminCancellationListController=(repo:CancellationRequestRepository)=>async(req:Request,res:Response):Promise<void>=>{
 const parse=(v:unknown,fallback:number)=>v===undefined?fallback:typeof v==="string"&&/^\d{1,5}$/.test(v)?Number(v):NaN;
 const limit=parse(req.query.limit,20),offset=parse(req.query.offset,0);
 if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>10000)return customerError(res,400,"INVALID_INPUT","Invalid pagination");
 try{const result=await repo.list(res.locals.trackihaOwner as TrackihaOwnerPrincipal,limit,offset);if(!result)return customerError(res,403,"FORBIDDEN","Owner access required");respond(res,200,result);}catch{return unavailable(res);}
};

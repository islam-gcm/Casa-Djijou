import type { Request,Response } from "express";
import type { AdminFinanceRejection,AdminFinancialRepository } from "../models/admin-financial-repository.model.js";
import type { TrackihaOwnerPrincipal } from "../models/identity/trackiha-owner.model.js";

const repo=(req:Request)=>req.app.locals.adminFinancialRepository as AdminFinancialRepository|undefined;
const owner=(res:Response)=>res.locals.trackihaOwner as TrackihaOwnerPrincipal;
const reject=(res:Response,reason:AdminFinanceRejection):void=>{
  const failures={INVALID_INPUT:[400,"INVALID_INPUT","Invalid financial operation input"],
    FORBIDDEN:[403,"FORBIDDEN","Trackiha store owner access is required"],
    NOT_FOUND:[404,"NOT_FOUND","Order not found"],
    CONFLICT:[409,"FINANCIAL_OPERATION_CONFLICT","Financial operation conflicts with order state or existing receipt"],
    UNAVAILABLE:[503,"FINANCIAL_INTEGRATION_UNAVAILABLE","Online financial integration is unavailable"]} as const;
  const [status,code,message]=failures[reason];
  res.status(status).json({error:{code,message,details:[]},request_id:res.locals.requestId});
};
const reply=(res:Response,result:{status:"available";data:unknown}|{status:"rejected";reason:AdminFinanceRejection}):void=>{
  if(result.status==="rejected")return reject(res,result.reason);
  res.json({data:result.data,request_id:res.locals.requestId});
};

export const recordAdminDeliveryOutcome=async(req:Request,res:Response):Promise<void>=>{
  const service=repo(req);
  if(!service)return reject(res,"UNAVAILABLE");
  if(!req.is("application/json"))return reject(res,"INVALID_INPUT");
  try{reply(res,await service.recordDelivery(owner(res),req.params.orderId,req.body));}
  catch{return reject(res,"UNAVAILABLE");}
};

export const receiveAdminReturn=async(req:Request,res:Response):Promise<void>=>{
  const service=repo(req);
  if(!service)return reject(res,"UNAVAILABLE");
  if(!req.is("application/json"))return reject(res,"INVALID_INPUT");
  try{reply(res,await service.receiveReturn(owner(res),req.params.orderId,req.body));}
  catch{return reject(res,"UNAVAILABLE");}
};

export const correctAdminDelivery=async(req:Request,res:Response):Promise<void>=>{
  const service=repo(req);
  if(!service)return reject(res,"UNAVAILABLE");
  if(!req.is("application/json"))return reject(res,"INVALID_INPUT");
  try{reply(res,await service.correctDelivery(owner(res),req.params.orderId,req.body));}
  catch{return reject(res,"UNAVAILABLE");}
};

export const getAdminDeliveryCorrection=async(req:Request,res:Response):Promise<void>=>{
  const service=repo(req);
  if(!service)return reject(res,"UNAVAILABLE");
  try{reply(res,await service.readCorrection(owner(res),req.params.orderId));}
  catch{return reject(res,"UNAVAILABLE");}
};

export const getAdminOnlineTotals=async(req:Request,res:Response):Promise<void>=>{
  const service=repo(req);
  if(!service)return reject(res,"UNAVAILABLE");
  try{reply(res,await service.onlineTotals(owner(res),req.query));}
  catch{return reject(res,"UNAVAILABLE");}
};

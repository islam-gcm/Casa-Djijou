import type { Request,Response } from "express";
import type { TrackihaOwnerPrincipal } from "../models/identity/trackiha-owner.model.js";
import type { OnlineParcelService } from "../services/delivery/online-parcel.service.js";
const owner=(res:Response)=>res.locals.trackihaOwner as TrackihaOwnerPrincipal;
const unavailable=(res:Response)=>{res.status(503).json({error:{code:"PARCEL_INTEGRATION_UNAVAILABLE",message:"Parcel integration is not enabled",details:[]},request_id:res.locals.requestId});};
const reply=(res:Response,result:Awaited<ReturnType<OnlineParcelService["create"]>>)=>{
  if(result.status==="unavailable")return unavailable(res);
  if(result.status==="invalid_input"){
    res.status(400).json({error:{code:"INVALID_INPUT",message:"Parcel details are invalid or unavailable",details:[]},request_id:res.locals.requestId});return;
  }
  res.status(["verified","canceled","cancellation_pending"].includes(result.status)?200:409).json({data:result,request_id:res.locals.requestId});
};
export const createAdminParcel=async(req:Request,res:Response):Promise<void>=>{
  const service=req.app.locals.adminOnlineParcelService as OnlineParcelService|undefined;
  if(!service)return unavailable(res);
  if(!req.is("application/json")||typeof req.params.orderId!=="string")return reply(res,{status:"invalid_input"});
  try{reply(res,await service.create(owner(res),req.params.orderId,req.body));}catch{return unavailable(res);}
};
export const reconcileAdminParcel=async(req:Request,res:Response):Promise<void>=>{
  const service=req.app.locals.adminOnlineParcelService as OnlineParcelService|undefined;
  if(!service)return unavailable(res);
  if(typeof req.params.orderId!=="string"||Object.keys(req.body??{}).length>0)return reply(res,{status:"invalid_input"});
  try{reply(res,await service.reconcile(owner(res),req.params.orderId));}catch{return unavailable(res);}
};

export const beginAdminParcelCancellation=async(req:Request,res:Response):Promise<void>=>{
  const service=req.app.locals.adminOnlineParcelService as OnlineParcelService|undefined;
  if(!service)return unavailable(res);
  if(!req.is("application/json")||typeof req.params.orderId!=="string")return reply(res,{status:"invalid_input"});
  try{reply(res,await service.beginCancellation(owner(res),req.params.orderId,req.body));}catch{return unavailable(res);}
};
export const confirmAdminParcelCancellation=async(req:Request,res:Response):Promise<void>=>{
  const service=req.app.locals.adminOnlineParcelService as OnlineParcelService|undefined;
  if(!service)return unavailable(res);
  if(!req.is("application/json")||typeof req.params.orderId!=="string")return reply(res,{status:"invalid_input"});
  try{reply(res,await service.confirmCancellation(owner(res),req.params.orderId,req.body));}catch{return unavailable(res);}
};

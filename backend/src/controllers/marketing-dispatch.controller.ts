import type {Request,Response} from "express";
import type {TrackihaOwnerPrincipal} from "../models/identity/trackiha-owner.model.js";
import type {MarketingDispatchRepository} from "../models/email/marketing-dispatch-repository.model.js";
import {customerError} from "../middleware/customer-access.middleware.js";

const error=(res:Response,status:string)=>{
  const errors={invalid_input:[400,"INVALID_INPUT","Invalid campaign release"],conflict:[409,"REQUEST_CONFLICT","Campaign release conflicts with an existing operation"],audience_changed:[409,"AUDIENCE_CHANGED","Review the prepared audience again"],disabled:[503,"MARKETING_SEND_DISABLED","Marketing sending is disabled"],not_found:[404,"NOT_FOUND","Campaign not found"],forbidden:[403,"FORBIDDEN","Store owner required"],unavailable:[503,"MARKETING_UNAVAILABLE","Marketing dispatch unavailable"]} as const;
  const value=errors[status as keyof typeof errors];
  if(!value)return false;
  customerError(res,value[0],value[1],value[2]);return true;
};
export const createAdminMarketingDispatchController=(repo:MarketingDispatchRepository,releaseEnabled:boolean)=>{
  const owner=(res:Response)=>res.locals.trackihaOwner as TrackihaOwnerPrincipal|undefined;
  const reply=(res:Response,result:{status:string})=>{if(!error(res,result.status))res.status(200).json({data:result,request_id:res.locals.requestId});};
  let active=0;
  const run=async(res:Response,handle:()=>Promise<{status:string}>)=>{
    if(active>=2)return customerError(res,429,"RATE_LIMITED","Please try again shortly");
    active++;
    try{reply(res,await handle());}catch{customerError(res,503,"MARKETING_UNAVAILABLE","Marketing dispatch unavailable");}finally{active--;}
  };
  return {
    release:async(req:Request,res:Response):Promise<void>=>{
      if(!releaseEnabled){error(res,"disabled");return;}
      if(!req.is("application/json"))return customerError(res,400,"INVALID_INPUT","JSON required");
      await run(res,()=>repo.release(owner(res),req.params.campaignId,req.body));
    },
    cancel:async(req:Request,res:Response):Promise<void>=>{
      if(!req.is("application/json")||!req.body||typeof req.body!=="object"||Array.isArray(req.body)||Object.keys(req.body).length!==0)return customerError(res,400,"INVALID_INPUT","Empty JSON object required");
      await run(res,()=>repo.cancel(owner(res),req.params.campaignId));
    },
    status:async(req:Request,res:Response):Promise<void>=>run(res,()=>repo.status(owner(res),req.params.campaignId)),
  };
};

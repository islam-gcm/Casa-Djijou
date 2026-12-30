import type { Request,Response } from "express";
import type { TrackihaOwnerPrincipal } from "../models/identity/trackiha-owner.model.js";
import { customerError } from "../middleware/customer-access.middleware.js";
import type { MarketingCampaignService } from "../services/email/marketing-campaign.service.js";
import type { AccountThrottle } from "../services/identity/customer-rate-limit.service.js";

export type MarketingUnsubscribeConfig={origin:string;throttle:AccountThrottle};

/** Link navigation only displays a frontend confirmation page. Explicit POST
 * requires the same website origin; no session or arbitrary address is used. */
export const createMarketingUnsubscribeController=(service:MarketingCampaignService,config:MarketingUnsubscribeConfig)=>{
  let active=0;
  return async(req:Request,res:Response):Promise<void>=>{
    if(req.get("origin")!==config.origin||!req.is("application/json"))
      return customerError(res,403,"FORBIDDEN","Unsubscribe confirmation requires the website origin and JSON");
    if(active>=2)return customerError(res,429,"RATE_LIMITED","Please try again shortly");
    active++;
    try{
      let allowed:boolean;
      try{allowed=await config.throttle("marketing_unsubscribe",(res.locals.hostedClientIp as string|undefined)??req.socket.remoteAddress??"unknown",undefined);}
      catch{return customerError(res,503,"UNSUBSCRIBE_UNAVAILABLE","Please try again shortly");}
      if(!allowed)return customerError(res,429,"RATE_LIMITED","Please try again shortly");
      const result=await service.unsubscribe(req.body);
      if(result.status==="invalid_input")return customerError(res,400,"INVALID_INPUT","Invalid confirmation link");
      if(result.status==="unavailable")return customerError(res,503,"UNSUBSCRIBE_UNAVAILABLE","Please try again shortly");
      // No distinction between nonexistent, stale, consumed or active token.
      res.status(200).json({data:{status:"confirmation_processed"},request_id:res.locals.requestId});
    }finally{active--;}
  };
};

export const createAdminMarketingController=(service:MarketingCampaignService)=>{
  const owner=(locals:Record<string,unknown>)=>locals.trackihaOwner as TrackihaOwnerPrincipal|undefined;
  let active=0;
  return {
    preview:async(_req:Request,res:Response):Promise<void>=>{
      if(active>=2)return customerError(res,429,"RATE_LIMITED","Please try again shortly");
      active++;
      try{
        const result=await service.preview(owner(res.locals));
        if(result.status==="available"){res.json({data:result.preview,request_id:res.locals.requestId});return;}
        return customerError(res,result.status==="forbidden"?403:503,result.status==="forbidden"?"FORBIDDEN":"MARKETING_UNAVAILABLE","Campaign preview unavailable");
      }finally{active--;}
    },
    prepare:async(req:Request,res:Response):Promise<void>=>{
      if(!req.is("application/json"))return customerError(res,400,"INVALID_INPUT","JSON required");
      if(active>=2)return customerError(res,429,"RATE_LIMITED","Please try again shortly");
      active++;
      try{
        const result=await service.prepare(owner(res.locals),req.body);
        if(result.status==="prepared"){res.status(200).json({data:result,request_id:res.locals.requestId});return;}
        const errors={
          forbidden:[403,"FORBIDDEN","Campaign preparation not authorized"],
          unavailable:[503,"MARKETING_UNAVAILABLE","Campaign preparation unavailable"],
          invalid_input:[400,"INVALID_INPUT","Invalid campaign"],
          conflict:[409,"REQUEST_CONFLICT","Request ID already used with different campaign details"],
          audience_changed:[409,"AUDIENCE_CHANGED","Recipient count changed; preview the audience again"],
          rate_limited:[429,"RATE_LIMITED","Only one new campaign can be prepared per hour"],
        } as const;
        const [status,code,message]=errors[result.status];
        customerError(res,status,code,message);
      }finally{active--;}
    },
  };
};


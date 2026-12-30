import type {Request,Response} from "express";
import type {TrackihaOwnerPrincipal} from "../models/identity/trackiha-owner.model.js";
import type {MarketingHistoryRepository} from "../models/email/marketing-history-repository.model.js";
const owner=(r:Response)=>r.locals.trackihaOwner as TrackihaOwnerPrincipal|undefined;
const err=(r:Response,status:number,code:string):void=>{r.status(status).json({error:{code,message:"Campaign history unavailable",details:[]},request_id:r.locals.requestId});};
export const createMarketingHistoryController=(repo:MarketingHistoryRepository)=>({
 list:async(req:Request,res:Response):Promise<void>=>{const result=await repo.list(owner(res),req.query);if(result.status==="invalid_input")return err(res,400,"INVALID_INPUT");if(result.status==="forbidden")return err(res,403,"FORBIDDEN");if(result.status!=="ok")return err(res,503,"MARKETING_UNAVAILABLE");res.json({data:result.value,request_id:res.locals.requestId});},
 detail:async(req:Request,res:Response):Promise<void>=>{const result=await repo.detail(owner(res),req.params.campaignId);if(result.status==="invalid_input")return err(res,400,"INVALID_INPUT");if(result.status==="forbidden")return err(res,403,"FORBIDDEN");if(result.status==="not_found")return err(res,404,"NOT_FOUND");if(result.status!=="ok")return err(res,503,"MARKETING_UNAVAILABLE");res.json({data:result.value,request_id:res.locals.requestId});}
});

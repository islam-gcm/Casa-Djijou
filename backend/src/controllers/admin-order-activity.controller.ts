import type {Request,Response} from "express";
import type {TrackihaOwnerPrincipal} from "../models/identity/trackiha-owner.model.js";
import type {AdminOrderActivityRepository} from "../models/admin-order-activity.model.js";
import {customerError} from "../middleware/customer-access.middleware.js";

export const createAdminOrderActivityController=(repo:AdminOrderActivityRepository)=>async(req:Request,res:Response):Promise<void>=>{
  const result=await repo.read(res.locals.trackihaOwner as TrackihaOwnerPrincipal,req.query);
  if(result.status==="available"){res.json({data:result.data,request_id:res.locals.requestId});return;}
  if(result.status==="invalid_input")return customerError(res,400,"INVALID_INPUT","Valid UTC start and exclusive end (maximum 366 days) required");
  if(result.status==="forbidden")return customerError(res,403,"FORBIDDEN","Store owner required");
  return customerError(res,503,"ORDER_ACTIVITY_UNAVAILABLE","Reviewed order activity is unavailable");
};

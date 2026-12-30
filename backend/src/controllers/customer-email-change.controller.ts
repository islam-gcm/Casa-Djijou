import type {Request,Response} from "express";
import {z} from "zod";
import {customerCookieName,customerError,readCustomerCookie,type CustomerHttpConfig} from "../middleware/customer-access.middleware.js";
import type {CustomerEmailChangeService} from "../services/identity/customer-email-change.service.js";
const requestBody=z.object({currentPassword:z.string().min(1).max(1024),newEmail:z.string().min(3).max(254)}).strict();
const confirmBody=z.object({requestId:z.string().uuid(),token:z.string().regex(/^[A-Za-z0-9_-]{43}$/),currentPassword:z.string().min(1).max(1024)}).strict();
export const createCustomerEmailChangeController=(service:CustomerEmailChangeService,config:CustomerHttpConfig)=>({
 request:async(req:Request,res:Response):Promise<void>=>{const input=requestBody.safeParse(req.body);if(!input.success)return customerError(res,400,"INVALID_INPUT","Invalid account input");
  const result=await service.request(readCustomerCookie(req,config.secureCookie),input.data);if(result.status==="invalid_credentials")return customerError(res,401,"INVALID_CREDENTIALS","Current password is invalid");if(result.status==="invalid_input")return customerError(res,400,"INVALID_INPUT","Invalid account input");res.status(202).json({data:{status:"accepted"},request_id:res.locals.requestId});},
 confirm:async(req:Request,res:Response):Promise<void>=>{const input=confirmBody.safeParse(req.body);if(!input.success)return customerError(res,400,"INVALID_INPUT","Invalid email change confirmation");
  const result=await service.confirm(readCustomerCookie(req,config.secureCookie),input.data);if(result.status!=="changed")return customerError(res,400,"INVALID_CHALLENGE","Email change confirmation is invalid or expired");
  res.clearCookie(customerCookieName(config.secureCookie),{httpOnly:true,secure:config.secureCookie,sameSite:"strict",path:"/"});res.status(200).json({data:{status:"changed",signInRequired:true},request_id:res.locals.requestId});}
});

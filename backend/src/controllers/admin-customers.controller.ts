import type {Request,Response} from "express";
import {z} from "zod";
import type {AdminCustomersRepository} from "../models/admin-customers-repository.model.js";
import type {TrackihaOwnerPrincipal} from "../models/identity/trackiha-owner.model.js";

const query=z.object({q:z.string().trim().max(120).optional(),limit:z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.number().int().min(1).max(50)).optional(),offset:z.string().regex(/^(?:0|[1-9]\d{0,4})$/).transform(Number).pipe(z.number().int().min(0).max(10_000)).optional()}).strict();
const owner=(res:Response)=>res.locals.trackihaOwner as TrackihaOwnerPrincipal|undefined;
const fail=(res:Response,status:number,code:string):void=>{res.status(status).json({error:{code,message:"Customer directory unavailable",details:[]},request_id:res.locals.requestId});};
export const createAdminCustomersController=(repo:AdminCustomersRepository)=>({
 list:async(req:Request,res:Response):Promise<void>=>{
  const input=query.safeParse(req.query);if(!input.success)return fail(res,400,"INVALID_INPUT");
  const result=await repo.list(owner(res),{...(input.data.q?{q:input.data.q}:{}),limit:input.data.limit??20,offset:input.data.offset??0});
  if(result.status==="forbidden")return fail(res,403,"FORBIDDEN");if(result.status!=="ok")return fail(res,503,"CUSTOMER_DIRECTORY_UNAVAILABLE");res.json({data:result.value,request_id:res.locals.requestId});
 },
 detail:async(req:Request,res:Response):Promise<void>=>{
  const limit=Number(req.query.limit??20),offset=Number(req.query.offset??0);if(!/^[1-9]\d?$/.test(String(req.query.limit??20))||limit>50||!/^(?:0|[1-9]\d{0,4})$/.test(String(req.query.offset??0))||offset>10_000)return fail(res,400,"INVALID_INPUT");
  const result=await repo.detail(owner(res),req.params.customerId,limit,offset);if(result.status==="invalid_input")return fail(res,400,"INVALID_INPUT");if(result.status==="forbidden")return fail(res,403,"FORBIDDEN");if(result.status==="not_found")return fail(res,404,"NOT_FOUND");if(result.status!=="ok")return fail(res,503,"CUSTOMER_DIRECTORY_UNAVAILABLE");res.json({data:result.value,request_id:res.locals.requestId});
 },
 orders:async(req:Request,res:Response):Promise<void>=>{
  const limit=Number(req.query.limit??20),offset=Number(req.query.offset??0);if(!/^[1-9]\d?$/.test(String(req.query.limit??20))||limit>50||!/^(?:0|[1-9]\d{0,4})$/.test(String(req.query.offset??0))||offset>10_000)return fail(res,400,"INVALID_INPUT");
  const result=await repo.orders(owner(res),req.params.customerId,limit,offset);if(result.status==="invalid_input")return fail(res,400,"INVALID_INPUT");if(result.status==="forbidden")return fail(res,403,"FORBIDDEN");if(result.status==="not_found")return fail(res,404,"NOT_FOUND");if(result.status!=="ok")return fail(res,503,"CUSTOMER_DIRECTORY_UNAVAILABLE");res.json({data:result.value,request_id:res.locals.requestId});
 }
});

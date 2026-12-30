import type { Request,Response } from "express";
import { z } from "zod";
import { adminOrderStatus,type AdminOrdersRepository } from "../models/admin-orders-repository.model.js";
import type { createOnlineStockRepository } from "../models/online-stock-repository.model.js";
import type { TrackihaOwnerPrincipal } from "../models/identity/trackiha-owner.model.js";

export type AdminOnlineStockRepository=ReturnType<typeof createOnlineStockRepository>;
const uuid=z.string().uuid();
const operation=z.object({requestId:uuid,
  action:z.enum(["phone_confirmed","phone_refused","phone_unanswered","cancel","prepare","dispatch"])}).strict();
const queryInput=z.object({
  status:adminOrderStatus.optional(),
  limit:z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.number().int().min(1).max(50)).optional(),
  offset:z.string().regex(/^(?:0|[1-9]\d{0,4})$/).transform(Number).pipe(z.number().int().min(0).max(10_000)).optional(),
}).strict();
const error=(res:Response,status:number,code:string,message:string):void=>{
  res.status(status).json({error:{code,message,details:[]},request_id:res.locals.requestId});
};
const reject=(res:Response,reason:"INVALID_INPUT"|"FORBIDDEN"|"NOT_FOUND"):void=>
  error(res,{INVALID_INPUT:400,FORBIDDEN:403,NOT_FOUND:404}[reason],reason,"Admin order operation rejected");
const unavailable=(res:Response):void=>error(res,503,"ORDER_MANAGEMENT_UNAVAILABLE","Order management is unavailable");
const owner=(res:Response)=>res.locals.trackihaOwner as TrackihaOwnerPrincipal;
const repository=(req:Request)=>req.app.locals.adminOrdersRepository as AdminOrdersRepository|undefined;

export const listAdminOrders=async(req:Request,res:Response):Promise<void>=>{
  const input=queryInput.safeParse(req.query);
  if(!input.success)return reject(res,"INVALID_INPUT");
  const repo=repository(req);
  if(!repo)return unavailable(res);
  const {status,limit=20,offset=0}=input.data;
  try{
    const result=await repo.list(owner(res),{...(status?{status}:{}),limit,offset});
    if(result.status==="rejected")return reject(res,result.reason);
    res.json({data:{items:result.items,next_offset:result.next_offset},request_id:res.locals.requestId});
  }catch{return unavailable(res);}
};

export const getAdminOrder=async(req:Request,res:Response):Promise<void>=>{
  const id=uuid.safeParse(req.params.orderId);
  if(!id.success)return reject(res,"INVALID_INPUT");
  const repo=repository(req);
  if(!repo)return unavailable(res);
  try{
    const result=await repo.get(owner(res),id.data);
    if(result.status==="rejected")return reject(res,result.reason);
    res.json({data:result.order,request_id:res.locals.requestId});
  }catch{return unavailable(res);}
};

export const applyAdminStockOperation=async(req:Request,res:Response):Promise<void>=>{
  const id=uuid.safeParse(req.params.orderId),input=operation.safeParse(req.body);
  if(!req.is("application/json")||!id.success||!input.success)return reject(res,"INVALID_INPUT");
  // Explicit deployment-side dependency gate plus SQL's per-store review gate.
  // Never construct or attach this repository implicitly from admin read access.
  const repo=req.app.locals.adminOnlineStockRepository as AdminOnlineStockRepository|undefined;
  if(!repo)return error(res,503,"STOCK_INTEGRATION_UNAVAILABLE","Stock integration is not enabled");
  try{
    const result=await repo.apply(owner(res),id.data,input.data.requestId,input.data.action);
    // Blocked attempts are persisted by the SQL operation (including phone
    // attempt evidence); retry the same request ID for the same blocked result.
    res.status(result.outcome==="blocked"?409:200).json({data:result,request_id:res.locals.requestId});
  }catch(e){
    const code=typeof e==="object"&&e!==null&&"code" in e?e.code:undefined;
    if(code==="42501")return reject(res,"FORBIDDEN");
    if(code==="P0002")return reject(res,"NOT_FOUND");
    if(code==="22023")return error(res,409,"OPERATION_CONFLICT","Stock operation conflicts with an existing request");
    if(code==="55000"){
      // The existing draft uses 55000 for both disabled integration and invalid
      // state. Classify only the exact known internal gate error; never expose
      // database exception strings or details to callers.
      if(e instanceof Error&&e.message==="Online stock integration not enabled")
        return error(res,503,"STOCK_INTEGRATION_UNAVAILABLE","Stock integration is not enabled");
      return error(res,409,"INVALID_ORDER_STATE","Stock operation unavailable for current order state");
    }
    return error(res,503,"STOCK_INTEGRATION_UNAVAILABLE","Stock operation is temporarily unavailable");
  }
};

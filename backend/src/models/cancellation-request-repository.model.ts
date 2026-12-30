import { z } from "zod";
import type { TransactionalQueryExecutor } from "./database.model.js";
import type { TrackihaOwnerPrincipal } from "./identity/trackiha-owner.model.js";
import { hashPresentedCustomerToken } from "../services/identity/customer-token.service.js";

const uuid=z.uuid();
const timestamp=z.string().refine(v=>Number.isFinite(Date.parse(v))).transform(v=>new Date(v).toISOString());
const view=z.object({status:z.enum(["pending","declined","canceled","closed"]),request_id:uuid,requested_at:timestamp,declined_at:timestamp.nullable()});
const result=z.union([view,z.object({status:z.enum(["none","not_eligible"])})]);
const list=z.array(view.extend({order_id:uuid,reference:z.string().min(1).max(128),order_status:z.enum(["pending_confirmation","confirmed","refused","preparing","dispatched","delivered","canceled","delivery_failed","returned"])})).max(51);

export const createCancellationRequestRepository=(db:TransactionalQueryExecutor,storeId:string)=>{
 if(!uuid.safeParse(storeId).success)throw Error("Invalid store scope");
 const owner=(principal:TrackihaOwnerPrincipal)=>principal.role==="owner"&&principal.storeId===storeId&&uuid.safeParse(principal.userId).success;
 const call=async(sql:string,values:unknown[])=>db.transaction(async tx=>{
   await tx.query("SET LOCAL lock_timeout='750ms'",[]);
   const rows=(await tx.query<{value:unknown}>(sql,values)).rows;
   if(rows.length!==1)throw Error("Cancellation request unavailable");return rows[0]!.value;
 });
 return {
   async customer(kind:"account"|"guest",rawToken:unknown,orderId:unknown,action:"read"|"request"){
     const tokenHash=hashPresentedCustomerToken(rawToken);
     if(!tokenHash||!uuid.safeParse(orderId).success)return null;
     const value=await call("SELECT commerce.customer_cancellation_request($1::uuid,$2::uuid,$3,$4,$5) AS value",[storeId,orderId,kind,tokenHash,action]);
     return value===null?null:result.parse(value);
   },
   async admin(principal:TrackihaOwnerPrincipal,orderId:unknown,action:"read"|"decline"){
     if(!owner(principal)||!uuid.safeParse(orderId).success)return null;
     const value=await call("SELECT commerce.admin_cancellation_request($1::uuid,$2::uuid,$3::uuid,$4) AS value",[storeId,principal.userId,orderId,action]);
     return value===null?null:result.parse(value);
   },
   async list(principal:TrackihaOwnerPrincipal,limit:number,offset:number){
     if(!owner(principal)||!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>10000)return null;
     const value=await call("SELECT commerce.list_admin_cancellation_requests($1::uuid,$2::uuid,$3::integer,$4::integer) AS value",[storeId,principal.userId,limit+1,offset]);
     if(value===null)return null;const rows=list.parse(value);
     return {items:rows.slice(0,limit),next_offset:rows.length>limit&&offset+limit<=10000?offset+limit:null};
   },
 };
};
export type CancellationRequestRepository=ReturnType<typeof createCancellationRequestRepository>;

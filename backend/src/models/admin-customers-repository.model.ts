import { z } from "zod";
import type { QueryExecutor } from "./catalog/trackiha-source.model.js";
import type { TrackihaOwnerPrincipal } from "./identity/trackiha-owner.model.js";

const uuid=z.string().uuid().transform(v=>v.toLowerCase());
const money=z.string().regex(/^(?:0|[1-9]\d{0,18})$/);
const status=z.enum(["pending_confirmation","confirmed","refused","preparing","dispatched","delivered","canceled","delivery_failed","returned"]);
const customer=z.object({id:uuid,email:z.string().email().max(254),name:z.string().max(200).nullable(),phone:z.string().max(32).nullable(),email_verified:z.boolean(),disabled:z.boolean(),created_at:z.string().datetime({offset:true}),order_count:z.number().int().nonnegative(),recognized_sale_count:z.number().int().nonnegative(),recognized_gross_minor:money.nullable(),recognized_return_minor:money.nullable(),recognized_net_minor:money.nullable(),placed_merchandise_minor:money,placed_delivery_minor:money,placed_total_minor:money,status_counts:z.record(z.string(),z.number().int().nonnegative())}).strict();
const order=z.object({id:uuid,reference:z.string().min(1).max(80),status,created_at:z.string().datetime({offset:true}),merchandise_subtotal_minor:money,discount_minor:money,delivery_fee_minor:money,total_minor:money,recognized_minor:money.nullable(),returned_minor:money.nullable()}).strict();
const fail=z.object({status:z.enum(["not_found","forbidden","unavailable"])}).strict();
const listResult=z.object({items:z.array(customer).max(50),next_offset:z.number().int().nonnegative().nullable()}).strict();
const detailResult=z.object({customer,orders:z.array(order).max(50),next_offset:z.number().int().nonnegative().nullable()}).strict();
const ordersResult=z.object({customer_id:uuid,items:z.array(order).max(50),next_offset:z.number().int().nonnegative().nullable()}).strict();
const listInput=z.object({q:z.string().trim().max(120).optional(),limit:z.number().int().min(1).max(50),offset:z.number().int().min(0).max(10_000)}).strict();
export type AdminCustomerListInput=z.infer<typeof listInput>;
export const createAdminCustomersRepository=(db:QueryExecutor,configuredStoreId:string)=>{
 const store=uuid.parse(configuredStoreId);
 const authorized=(o:TrackihaOwnerPrincipal|undefined)=>o?.role==="owner"&&o.storeId.toLowerCase()===store&&uuid.safeParse(o.userId).success;
 const invoke=async<T>(owner:TrackihaOwnerPrincipal,sql:string,args:unknown[],schema:z.ZodType<T>)=>{
  const {rows}=await db.query<{result:unknown}>(sql,[store,owner.userId,...args]);
  if(rows.length!==1)throw new Error("Customer directory unavailable");
  return schema.parse(rows[0]?.result);
 };
 const run=async<T>(owner:TrackihaOwnerPrincipal|undefined,sql:string,args:unknown[],schema:z.ZodType<T>)=>{
  if(!authorized(owner)||!owner)return {status:"forbidden" as const};
  try { const value=await invoke(owner,sql,args,z.union([schema,fail])); const failure=fail.safeParse(value);return failure.success?failure.data:{status:"ok" as const,value:value as T}; }
  catch{return {status:"unavailable" as const};}
 };
 return {
  list:(o:TrackihaOwnerPrincipal|undefined,raw:AdminCustomerListInput)=>run(o,"SELECT commerce.admin_customer_directory_list($1::uuid,$2::uuid,$3::text,$4::integer,$5::integer) AS result",[raw.q??null,raw.limit,raw.offset],listResult),
  detail:(o:TrackihaOwnerPrincipal|undefined,id:unknown,limit:number,offset:number)=>{const parsed=uuid.safeParse(id);return parsed.success?run(o,"SELECT commerce.admin_customer_directory_detail($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::integer) AS result",[parsed.data,limit,offset],detailResult):Promise.resolve({status:"invalid_input" as const});},
  orders:(o:TrackihaOwnerPrincipal|undefined,id:unknown,limit:number,offset:number)=>{const parsed=uuid.safeParse(id);return parsed.success?run(o,"SELECT commerce.admin_customer_directory_orders($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::integer) AS result",[parsed.data,limit,offset],ordersResult):Promise.resolve({status:"invalid_input" as const});},
 };
};
export type AdminCustomersRepository=ReturnType<typeof createAdminCustomersRepository>;

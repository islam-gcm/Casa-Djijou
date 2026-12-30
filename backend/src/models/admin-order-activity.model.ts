import {z} from "zod";
import type {QueryExecutor} from "./catalog/trackiha-source.model.js";
import type {TrackihaOwnerPrincipal} from "./identity/trackiha-owner.model.js";
import {isValidUtcTimestamp} from "../services/utc-timestamp.service.js";
import {adminOrderStatus} from "./admin-orders-repository.model.js";

const utc=z.string().refine(isValidUtcTimestamp).transform(v=>new Date(v).toISOString());
export const adminActivityRange=z.object({from:utc,to:utc}).strict().refine(v=>Date.parse(v.to)>Date.parse(v.from)&&Date.parse(v.to)-Date.parse(v.from)<=366*86400000);
const whole=z.string().regex(/^(0|[1-9]\d{0,63})$/);
const group=z.object({status:adminOrderStatus,count:whole,merchandiseMinor:whole,discountMinor:whole,deliveryFeeMinor:whole,codMinor:whole}).strict();
const statusCount=adminOrderStatus.options.length;
const report=z.object({countsBasis:z.literal("placed_in_period_current_status"),amountsBasis:z.literal("original_order_snapshots_not_revenue"),
  placedOrderCount:whole,placedMerchandiseMinor:whole,placedDiscountMinor:whole,placedDeliveryFeeMinor:whole,placedCodMinor:whole,byStatus:z.array(group).length(statusCount)}).strict()
  .refine(v=>{
    if(new Set(v.byStatus.map(r=>r.status)).size!==statusCount)return false;
    if(v.byStatus.some(r=>BigInt(r.merchandiseMinor)+BigInt(r.deliveryFeeMinor)!==BigInt(r.codMinor)||(r.count==="0"&&[r.merchandiseMinor,r.discountMinor,r.deliveryFeeMinor,r.codMinor].some(a=>a!=="0"))))return false;
    return ([['count','placedOrderCount'],['merchandiseMinor','placedMerchandiseMinor'],['discountMinor','placedDiscountMinor'],['deliveryFeeMinor','placedDeliveryFeeMinor'],['codMinor','placedCodMinor']] as const)
      .every(([row,total])=>v.byStatus.reduce((s,r)=>s+BigInt(r[row]),0n)===BigInt(v[total]));
  });
export const createAdminOrderActivityRepository=(db:QueryExecutor,configuredStoreId:string)=>{
  const store=z.uuid().parse(configuredStoreId).toLowerCase();
  return {async read(owner:TrackihaOwnerPrincipal,raw:unknown){
    if(owner?.role!=="owner"||owner.storeId.toLowerCase()!==store||!z.uuid().safeParse(owner.userId).success)return {status:"forbidden" as const};
    const range=adminActivityRange.safeParse(raw);if(!range.success)return {status:"invalid_input" as const};
    try{
      const {from,to}=range.data;
      const {rows}=await db.query<{report:unknown}>("SELECT commerce.read_admin_order_activity($1::uuid,$2::uuid,$3::timestamptz,$4::timestamptz) AS report",[store,owner.userId,from,to]);
      if(rows.length!==1)return {status:"unavailable" as const};
      const parsed=report.safeParse(rows[0]?.report);
      return parsed.success?{status:"available" as const,data:{period:{from,to},currency:"DZD" as const,...parsed.data}}:{status:"unavailable" as const};
    }catch(error){return {status:typeof error==="object"&&error!==null&&"code" in error&&error.code==="42501"?"forbidden" as const:"unavailable" as const};}
  }};
};
export type AdminOrderActivityRepository=ReturnType<typeof createAdminOrderActivityRepository>;

import {z} from "zod";
import type {QueryExecutor} from "../catalog/trackiha-source.model.js";
import type {TrackihaOwnerPrincipal} from "../identity/trackiha-owner.model.js";
import {isValidUtcTimestamp} from "../../services/utc-timestamp.service.js";
const uuid=z.string().uuid().transform(v=>v.toLowerCase());
const timestamp=z.string().datetime({offset:true});
const count=z.number().int().min(0).max(1000);
const state=z.enum(["prepared","released","cancelled","expired","completed"]);
const row=z.object({campaign_id:uuid,kind:z.enum(["announcement","sale"]),locale:z.enum(["fr","ar","en"]),status:state,created_at:timestamp,recipient_count:count,accepted:count,uncertain:count,blocked:count,skipped:count,pending:count,claimed:count,sending:count,cancelled:count,expired:count}).strict();
const detail=row.extend({title:z.string().min(1).max(120),message:z.string().min(1).max(4000),expires_at:timestamp.nullable()}).strict();
const listSchema=z.object({items:z.array(row).max(50),next_offset:z.number().int().nonnegative().nullable()}).strict();
const fail=z.object({status:z.enum(["invalid_input","not_found","forbidden","unavailable"])}).strict();
const filters=z.object({status:state.optional(),kind:z.enum(["announcement","sale"]).optional(),locale:z.enum(["fr","ar","en"]).optional(),from:z.string().refine(isValidUtcTimestamp).optional(),to:z.string().refine(isValidUtcTimestamp).optional(),limit:z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.number().int().min(1).max(50)).optional(),offset:z.string().regex(/^(?:0|[1-9]\d{0,4})$/).transform(Number).pipe(z.number().int().min(0).max(10_000)).optional()}).strict().refine(v=>!v.from||!v.to||Date.parse(v.from)<Date.parse(v.to));
export const createMarketingHistoryRepository=(db:QueryExecutor,configuredStoreId:string)=>{
 const store=uuid.parse(configuredStoreId);
 const allowed=(o:TrackihaOwnerPrincipal|undefined)=>o?.role==="owner"&&o.storeId.toLowerCase()===store&&uuid.safeParse(o.userId).success;
 const call=async<T>(o:TrackihaOwnerPrincipal,sql:string,args:unknown[],schema:z.ZodType<T>)=>{const {rows}=await db.query<{result:unknown}>(sql,[store,o.userId,...args]);if(rows.length!==1)throw new Error("Campaign history unavailable");return schema.parse(rows[0]?.result);};
 const exec=async<T>(o:TrackihaOwnerPrincipal|undefined,sql:string,args:unknown[],schema:z.ZodType<T>)=>{if(!allowed(o)||!o)return {status:"forbidden" as const};try{const x=await call(o,sql,args,z.union([schema,fail]));const failure=fail.safeParse(x);return failure.success?failure.data:{status:"ok" as const,value:x as T};}catch{return {status:"unavailable" as const};}};
 return {
  list:async(o:TrackihaOwnerPrincipal|undefined,raw:unknown)=>{const p=filters.safeParse(raw);if(!p.success)return {status:"invalid_input" as const};const v=p.data;return exec(o,"SELECT commerce.marketing_campaign_history_list($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::timestamptz,$7::timestamptz,$8::integer,$9::integer) AS result",[v.status??null,v.kind??null,v.locale??null,v.from??null,v.to??null,v.limit??20,v.offset??0],listSchema);},
  detail:(o:TrackihaOwnerPrincipal|undefined,id:unknown)=>{const p=uuid.safeParse(id);return p.success?exec(o,"SELECT commerce.marketing_campaign_history_detail($1::uuid,$2::uuid,$3::uuid) AS result",[p.data],detail):Promise.resolve({status:"invalid_input" as const});}
 };
};
export type MarketingHistoryRepository=ReturnType<typeof createMarketingHistoryRepository>;

import {z} from "zod";
import type { QueryExecutor } from "./catalog/trackiha-source.model.js";
import type { TrackihaOwnerPrincipal } from "./identity/trackiha-owner.model.js";
import {isValidUtcTimestamp} from "../services/utc-timestamp.service.js";
const decimal=z.string().regex(/^-?\d{1,50}(?:\.\d{1,1000})?$/);
const count=z.string().regex(/^\d{1,20}$/);
const channel=z.object({sale_count:count,return_receipt_count:count,net_merchandise_dzd:decimal,net_cogs_dzd:decimal,gross_profit_dzd:decimal,
 correction_count:count.optional(),correction_merchandise_dzd:decimal.optional(),correction_cogs_dzd:decimal.optional(),
 online_stock_loss_dzd:decimal.refine(v=>!v.startsWith('-')).optional(),profit_after_online_stock_loss_dzd:decimal.optional(),
}).refine(x=>[x.correction_count,x.correction_merchandise_dzd,x.correction_cogs_dzd].every(v=>v===undefined)
  ||[x.correction_count,x.correction_merchandise_dzd,x.correction_cogs_dzd].every(v=>v!==undefined))
 .refine(x=>(x.online_stock_loss_dzd===undefined)===(x.profit_after_online_stock_loss_dzd===undefined));
const result=z.object({retail:channel,online:channel,combined:channel});
const utc=z.string().refine(isValidUtcTimestamp).transform(v=>new Date(v).toISOString());
const dates=z.object({from:utc,to:utc}).strict().refine(x=>Date.parse(x.to)>Date.parse(x.from)&&Date.parse(x.to)-Date.parse(x.from)<=366*86400000);
const exact=(...values:string[])=>{
 const scale=Math.max(...values.map(v=>(v.split('.')[1]??'').length));
 return values.map(v=>{const [whole,fraction='']=v.replace(/^-/,'').split('.');return (v.startsWith('-')?-1n:1n)*BigInt(whole+fraction.padEnd(scale,'0'));});
};
const sumMatches=(a:string,b:string,c:string)=>{const [x,y,z]=exact(a,b,c);return (x!+y!)===z;};
const reconciles=(r:z.infer<typeof result>)=>{
 const {retail,online,combined}=r;
 if([retail,online,combined].some(c=>!sumMatches(c.net_cogs_dzd,c.gross_profit_dzd,c.net_merchandise_dzd)))return false;
 if(!(['sale_count','return_receipt_count','net_merchandise_dzd','net_cogs_dzd','gross_profit_dzd'] as const).every(k=>sumMatches(retail[k],online[k],combined[k])))return false;
 const hasCorrection=retail.correction_count!==undefined;
 if([online,combined].some(c=>(c.correction_count!==undefined)!==hasCorrection))return false;
 if(hasCorrection){
   for(const k of ['correction_count','correction_merchandise_dzd','correction_cogs_dzd'] as const){
     const a=retail[k]!,b=online[k]!,c=combined[k]!;
     if(exact(a)[0]!==0n||b.startsWith('-')||c.startsWith('-')||!sumMatches(a,b,c))return false;
   }
 }
 const hasLoss=retail.online_stock_loss_dzd!==undefined;
 if([online,combined].some(c=>(c.online_stock_loss_dzd!==undefined)!==hasLoss))return false;
 if(hasLoss){
   if(exact(retail.online_stock_loss_dzd!)[0]!==0n)return false;
   if([retail,online,combined].some(c=>!sumMatches(c.online_stock_loss_dzd!,c.profit_after_online_stock_loss_dzd!,c.gross_profit_dzd)))return false;
   for(const k of ['online_stock_loss_dzd','profit_after_online_stock_loss_dzd'] as const){
     if(!sumMatches(retail[k]!,online[k]!,combined[k]!))return false;
   }
 }
 return true;
};
export const channelReportRange=dates;
export const prelaunchChannelReportSignature="commerce.read_prelaunch_channel_merchandise_totals(uuid,uuid,timestamp with time zone,timestamp with time zone)";
export const createChannelReportRepository=(db:QueryExecutor,storeId:string,mode:"financial"|"prelaunch"="financial")=>{
 const store=z.uuid().parse(storeId).toLowerCase();
 return {async read(principal:TrackihaOwnerPrincipal,raw:unknown){
  if(principal.role!=="owner"||principal.storeId.toLowerCase()!==store)throw new Error("Report denied");
  const {from,to}=dates.parse(raw);
  const statement=mode==="prelaunch"?"SELECT commerce.read_prelaunch_channel_merchandise_totals($1::uuid,$2::uuid,$3::timestamptz,$4::timestamptz) AS report":"SELECT commerce.read_channel_merchandise_totals($1::uuid,$2::uuid,$3::timestamptz,$4::timestamptz) AS report";
  const {rows}=await db.query<{report:unknown}>(statement,[store,z.uuid().parse(principal.userId),from,to]);
  if(rows.length!==1)throw new Error("Report unavailable");
  const report=result.parse(rows[0]!.report);
  if(!reconciles(report))throw new Error("Channel report totals do not reconcile");
  if(mode==="prelaunch"){
    // A prelaunch RPC must prove an empty ledger, not return estimates. Require
    // all Phase 5 correction/loss fields as well as the exact zero online values.
    const online=report.online;
    if(Object.values(online).length!==10||Object.values(online).some(v=>typeof v!=="string"||exact(v)[0]!==0n))throw new Error("Prelaunch report is incomplete or contains online history");
  }
  // The API verifies financial data, not which frontend version is deployed.
  return {source:"trackiha_retail_and_commerce_online_ledger" as const,trackiha_ui_integrated:null,period:{from,to},currency:"DZD" as const,...report};
 }};
};
export type ChannelReportRepository=ReturnType<typeof createChannelReportRepository>;

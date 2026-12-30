import { z } from "zod";
import type { QueryExecutor } from "./catalog/trackiha-source.model.js";
import type { TrackihaOwnerPrincipal } from "./identity/trackiha-owner.model.js";
import { isValidUtcTimestamp } from "../services/utc-timestamp.service.js";

const uuid=z.string().uuid().transform(v=>v.toLowerCase());
const reference=z.string().trim().min(1).max(200).regex(/^[^\u0000-\u001f\u007f]+$/);
const utc=z.string().refine(isValidUtcTimestamp).transform(v=>new Date(v).toISOString());
const quantity=z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/)
  .refine(v=>/^\d+(?:\.\d+)?$/.test(v)&&BigInt(v.replace(".",""))>0n);

const deliveryInput=z.object({requestId:uuid,outcome:z.enum(["delivered","delivery_failed"]),proofReference:reference,proofEventTime:utc}).strict();
const correctionInput=z.object({requestId:uuid,outcome:z.literal("delivery_failed"),proofReference:reference,
  proofEventTime:utc,reason:z.string().trim().min(1).max(1000).regex(/^[^\u0000-\u001f\u007f]+$/)}).strict();
const allocation=z.object({reservation_id:uuid,quantity,condition:z.enum(["sellable","damaged"]).optional()}).strict();
const returnInput=z.object({requestId:uuid,receiptReference:reference,
  allocations:z.array(allocation).min(1).max(1000).refine(items=>new Set(items.map(i=>i.reservation_id)).size===items.length)
    .refine(items=>items.every(i=>i.condition!==undefined)||items.every(i=>i.condition===undefined))}).strict();
const periodInput=z.object({from:utc,to:utc}).strict().refine(v=>Date.parse(v.to)>Date.parse(v.from));

const deliveryResult=z.discriminatedUnion("status",[
  z.object({status:z.literal("delivered"),online_sale_id:uuid}),
  z.object({status:z.literal("delivery_failed"),online_sale_id:z.null()}),
]);
const exactMinor=z.string().regex(/^(?:0|[1-9]\d{0,18})$/).refine(v=>/^\d+$/.test(v)&&BigInt(v)<=9_223_372_036_854_775_807n);
const correctionResult=z.object({status:z.literal("delivery_failed"),correction_id:uuid,merchandise_reversal_minor:exactMinor});
const auditTimestamp=z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/)
  .refine(v=>isValidUtcTimestamp(v.replace(/(\.\d{3})\d{3}Z$/,"$1Z")));
const correctionAudit=z.discriminatedUnion("status",[
  z.object({status:z.literal("none")}).strict(),
  z.object({status:z.literal("corrected"),correction_id:uuid,corrected_by:uuid,original_sale_id:uuid,
    proof_reference:reference,proof_event_time:auditTimestamp,processed_at:auditTimestamp,
    reason:correctionInput.shape.reason,merchandise_reversal_minor:exactMinor,
    cogs_reversal_dzd:z.string().max(1024).regex(/^(?:0|[1-9]\d*)(?:\.\d+)?$/)}).strict(),
]).refine(v=>v.status!=="corrected"||v.proof_event_time<=v.processed_at);
const returnResult=z.object({status:z.enum(["delivered","delivery_failed","returned"]),receipt_id:uuid,merchandise_reversal_minor:exactMinor})
  .refine(v=>v.status!=="delivery_failed"||v.merchandise_reversal_minor==="0");
// Ledger aggregates are exact decimal text, not JavaScript numbers. Sum of
// multiple bigint rows can legitimately exceed bigint, and net totals may be
// negative if a period contains more returned merchandise than recognized sales.
const sumMinor=z.string().regex(/^(?:0|[1-9]\d{0,127})$/);
const signedSumMinor=z.string().regex(/^-?(?:0|[1-9]\d{0,127})$/);
const nonnegativeDecimal=z.string().max(1024).regex(/^(?:0|[1-9]\d*)(?:\.\d+)?$/);
const signedDecimal=z.string().max(1024).regex(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/);
const decimalMath=(...values:string[]):bigint[]=>{
  const scale=Math.max(...values.map(v=>(v.split(".")[1]??"").length));
  return values.map(v=>{
    const minus=v.startsWith("-");
    const [whole,decimal=""]=v.replace(/^-/,"").split(".");
    return (minus?-1n:1n)*BigInt(whole+decimal.padEnd(scale,"0"));
  });
};
const centimesAsDzd=(minor:string):string=>{
  const signed=minor.startsWith("-");
  const digits=minor.replace(/^-/,"").padStart(3,"0");
  return (signed?"-":"")+digits.slice(0,-2)+"."+digits.slice(-2);
};
const totalsResult=z.object({channel:z.literal("online"),sale_count:sumMinor,return_receipt_count:sumMinor,
  sales_merchandise_minor:sumMinor,returns_merchandise_minor:sumMinor,net_merchandise_minor:signedSumMinor,
  sales_cogs_dzd:nonnegativeDecimal,returns_cogs_dzd:nonnegativeDecimal,net_cogs_dzd:signedDecimal,gross_profit_dzd:signedDecimal,
  correction_count:sumMinor.optional(),correction_merchandise_minor:sumMinor.optional(),correction_cogs_dzd:nonnegativeDecimal.optional(),
  online_stock_loss_dzd:nonnegativeDecimal.optional(),profit_after_online_stock_loss_dzd:signedDecimal.optional(),
}).refine(v=>{
  if(!signedSumMinor.safeParse(v.net_merchandise_minor).success||!sumMinor.safeParse(v.sales_merchandise_minor).success||
    !sumMinor.safeParse(v.returns_merchandise_minor).success||!nonnegativeDecimal.safeParse(v.sales_cogs_dzd).success||
    !nonnegativeDecimal.safeParse(v.returns_cogs_dzd).success||!signedDecimal.safeParse(v.net_cogs_dzd).success||
    !signedDecimal.safeParse(v.gross_profit_dzd).success)return false;
  const supplied=[v.correction_count,v.correction_merchandise_minor,v.correction_cogs_dzd];
  if(supplied.some(x=>x!==undefined)&&supplied.some(x=>x===undefined))return false;
  const correctionMinor=v.correction_merchandise_minor??"0",correctionCogs=v.correction_cogs_dzd??"0";
  if(!sumMinor.safeParse(correctionMinor).success||!nonnegativeDecimal.safeParse(correctionCogs).success)return false;
  if(BigInt(v.net_merchandise_minor)!==BigInt(v.sales_merchandise_minor)-BigInt(v.returns_merchandise_minor)-BigInt(correctionMinor))return false;
  const [sales,returns,net,profit,revenue,corrections]=decimalMath(v.sales_cogs_dzd,v.returns_cogs_dzd,v.net_cogs_dzd,
    v.gross_profit_dzd,centimesAsDzd(v.net_merchandise_minor),correctionCogs);
  if(sales! - returns! - corrections! !== net || revenue! - net! !== profit)return false;
  // Older reviewed reader versions omit both fields; never infer a reported zero.
  const loss=v.online_stock_loss_dzd,adjusted=v.profit_after_online_stock_loss_dzd;
  if(loss===undefined||adjusted===undefined)return loss===undefined&&adjusted===undefined;
  const [gross,stockLoss,afterLoss]=decimalMath(v.gross_profit_dzd,loss,adjusted);
  return gross! - stockLoss! === afterLoss;
});

export type AdminFinanceRejection="INVALID_INPUT"|"FORBIDDEN"|"NOT_FOUND"|"CONFLICT"|"UNAVAILABLE";
type Result<T>={status:"available";data:T}|{status:"rejected";reason:AdminFinanceRejection};
const rejected=(reason:AdminFinanceRejection)=>({status:"rejected" as const,reason});
const classify=(error:unknown):AdminFinanceRejection=>{
  if(typeof error!=="object"||!error||!("code" in error))return "UNAVAILABLE";
  if(error.code==="42501")return "FORBIDDEN";
  if(error.code==="P0002")return "NOT_FOUND";
  if(error.code==="55000"&&"message" in error&&["Online financial integration not enabled","Delivery correction integration not enabled"].includes(String(error.message)))return "UNAVAILABLE";
  // Evidence/state mismatch, duplicate receipt, over-return, or request reuse.
  // SQL message/details can contain sensitive references, so never expose them.
  if(["22023","23505","55000"].includes(String(error.code)))return "CONFLICT";
  return "UNAVAILABLE";
};

export const createAdminFinancialRepository=(db:QueryExecutor,configuredStoreId:string)=>{
  const storeId=uuid.parse(configuredStoreId);
  const authorized=(principal:TrackihaOwnerPrincipal):boolean=>principal?.role==="owner"&&
    uuid.safeParse(principal.storeId).data===storeId&&uuid.safeParse(principal.userId).success;
  const call=async<T>(sql:string,args:readonly unknown[],schema:z.ZodType<T>):Promise<Result<T>>=>{
    try{
      const {rows}=await db.query<{result:unknown}>(sql,args);
      if(rows.length!==1)return rejected("UNAVAILABLE");
      const result=schema.safeParse(rows[0]?.result);
      if(!result.success)return rejected("UNAVAILABLE");
      return {status:"available",data:result.data};
    }catch(e){return rejected(classify(e));}
  };
  return {
    async recordDelivery(principal:TrackihaOwnerPrincipal,orderId:unknown,raw:unknown){
      if(!authorized(principal))return rejected("FORBIDDEN");
      const id=uuid.safeParse(orderId),input=deliveryInput.safeParse(raw);
      if(!id.success||!input.success)return rejected("INVALID_INPUT");
      const v=input.data;
      const sql=v.outcome==="delivered"?
        "SELECT commerce.record_online_delivery($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::timestamptz) AS result":
        "SELECT commerce.record_online_delivery_failure($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::timestamptz) AS result";
      const result=await call(sql,[storeId,id.data,principal.userId,v.requestId,v.proofReference,v.proofEventTime],deliveryResult);
      if(result.status==="available"&&result.data.status!==v.outcome)return rejected("UNAVAILABLE");
      return result;
    },
    async receiveReturn(principal:TrackihaOwnerPrincipal,orderId:unknown,raw:unknown){
      if(!authorized(principal))return rejected("FORBIDDEN");
      const id=uuid.safeParse(orderId),input=returnInput.safeParse(raw);
      if(!id.success||!input.success)return rejected("INVALID_INPUT");
      const v=input.data;
      // All refund/reversal amounts are derived from the checkout/dispatch
      // snapshots in SQL. Explicit condition uses the separately reviewed
      // additive receipt function; no such RPC in Phase 2 means unavailable.
      const sql=v.allocations[0]?.condition===undefined
        ?"SELECT commerce.receive_online_return($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::jsonb) AS result"
        :"SELECT commerce.receive_conditioned_online_return($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::jsonb) AS result";
      return call(sql,
        [storeId,id.data,principal.userId,v.requestId,v.receiptReference,JSON.stringify(v.allocations)],returnResult);
    },
    async correctDelivery(principal:TrackihaOwnerPrincipal,orderId:unknown,raw:unknown){
      if(!authorized(principal))return rejected("FORBIDDEN");
      const id=uuid.safeParse(orderId),input=correctionInput.safeParse(raw);
      if(!id.success||!input.success)return rejected("INVALID_INPUT");
      const v=input.data;
      // No caller-supplied money or stock changes. SQL locks/revalidates the owner,
      // original dispatch and original immutable sale, and fails closed before
      // the reviewed gate is enabled.
      return call("SELECT commerce.correct_online_delivery_failure($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::timestamptz,$7::text) AS result",
        [storeId,id.data,principal.userId,v.requestId,v.proofReference,v.proofEventTime,v.reason],correctionResult);
    },
    async readCorrection(principal:TrackihaOwnerPrincipal,orderId:unknown){
      if(!authorized(principal))return rejected("FORBIDDEN");
      const id=uuid.safeParse(orderId);
      if(!id.success)return rejected("INVALID_INPUT");
      return call("SELECT commerce.read_online_delivery_correction($1::uuid,$2::uuid,$3::uuid) AS result",
        [storeId,id.data,principal.userId],correctionAudit);
    },
    async onlineTotals(principal:TrackihaOwnerPrincipal,raw:unknown){
      if(!authorized(principal))return rejected("FORBIDDEN");
      const period=periodInput.safeParse(raw);
      if(!period.success)return rejected("INVALID_INPUT");
      const result=await call("SELECT commerce.read_online_merchandise_totals($1::uuid,$2::uuid,$3::timestamptz,$4::timestamptz) AS result",
        [storeId,principal.userId,period.data.from,period.data.to],totalsResult);
      if(result.status==="rejected")return result;
      return {status:"available" as const,data:{...result.data,source:"commerce_online_ledger" as const,
        trackiha_report_integrated:false as const,period:period.data}};
    },
  };
};
export type AdminFinancialRepository=ReturnType<typeof createAdminFinancialRepository>;



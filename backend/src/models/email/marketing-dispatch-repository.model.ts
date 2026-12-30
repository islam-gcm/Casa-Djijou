import {z} from "zod";
import type {QueryExecutor} from "../catalog/trackiha-source.model.js";
import type {TrackihaOwnerPrincipal} from "../identity/trackiha-owner.model.js";
import {isValidUtcTimestamp} from "../../services/utc-timestamp.service.js";

const uuid=z.string().uuid().transform(v=>v.toLowerCase());
const utc=z.string().refine(isValidUtcTimestamp).transform(v=>new Date(v).toISOString());
const storedUtc=z.string().datetime({offset:true});
const count=z.number().int().min(0).max(1000);
const fail=z.object({status:z.enum(["invalid_input","conflict","audience_changed","disabled","not_found","forbidden","unavailable"])}).strict();
const releaseInput=z.object({requestId:uuid,expectedRecipients:count.min(1),expiresAt:utc}).strict();
const released=z.object({status:z.literal("released"),campaignId:uuid,recipientCount:count.min(1),expiresAt:storedUtc}).strict();
const cancelled=z.object({status:z.literal("cancelled"),campaignId:uuid}).strict();
const campaignStatus=z.object({status:z.enum(["prepared","released","cancelled","expired","completed"]),campaignId:uuid,recipientCount:count.min(1),expiresAt:storedUtc.nullable(),pending:count,claimed:count,sending:count,accepted:count,uncertain:count,blocked:count,skipped:count,cancelled:count,expired:count}).strict()
  .refine(v=>v.pending+v.claimed+v.sending+v.accepted+v.uncertain+v.blocked+v.skipped+v.cancelled+v.expired===v.recipientCount);
const claimed=z.object({status:z.literal("claimed"),campaignId:uuid,claimId:uuid,email:z.string().email().max(254),title:z.string().min(1).max(120),message:z.string().min(1).max(4000),kind:z.enum(["announcement","sale"]),locale:z.enum(["fr","ar","en"])}).strict();
const idle=z.object({status:z.enum(["idle","disabled"])}).strict();
const authorization=z.object({status:z.enum(["authorized","deferred","stale","disabled","skipped"])}).strict();
const skipped=z.object({status:z.enum(["skipped","stale"])}).strict();
const finished=z.object({status:z.enum(["recorded","stale"])}).strict();
const providerId=z.string().min(1).max(500).regex(/^[^\u0000-\u001f\u007f]+$/);
const hash=z.string().regex(/^[0-9a-f]{64}$/);
export type MarketingClaim=z.infer<typeof claimed>;
export type MarketingDispatchOutcome="accepted"|"uncertain"|"blocked";

/** Fixed SQL only; owner and store supplied from authenticated context, not
 * arbitrary request fields. Internal recipient-bearing claims never used by HTTP. */
export const createMarketingDispatchRepository=(db:QueryExecutor,configuredStoreId:string)=>{
  const store=uuid.parse(configuredStoreId);
  const allowed=(owner:TrackihaOwnerPrincipal|undefined)=>owner?.role==="owner"&&owner.storeId.toLowerCase()===store&&uuid.safeParse(owner.userId).success;
  const get=async<T>(sql:string,values:readonly unknown[],schema:z.ZodType<T>):Promise<T>=>{
    const {rows}=await db.query<{result:unknown}>(sql,[store,...values]);
    if(rows.length!==1)throw new Error("Marketing dispatch unavailable");
    return schema.parse(rows[0]?.result);
  };
  const failure=(status:z.infer<typeof fail>["status"])=>({status});
  const ownerCall=async<T>(sql:string,values:readonly unknown[],schema:z.ZodType<T>)=>{
    try{return await get(sql,values,z.union([schema,fail]));}catch(error){
      return failure(typeof error==="object"&&error!==null&&"code" in error&&error.code==="42501"?"forbidden":"unavailable");
    }
  };
  return {
    async ready(){try{return await get("SELECT commerce.marketing_dispatch_ready($1::uuid) AS result",[],z.boolean());}catch{return false;}},
    async release(owner:TrackihaOwnerPrincipal|undefined,campaignId:unknown,raw:unknown){
      if(!allowed(owner)||!owner)return failure("forbidden");
      const id=uuid.safeParse(campaignId),input=releaseInput.safeParse(raw);if(!id.success||!input.success)return failure("invalid_input");
      const {requestId,expectedRecipients,expiresAt}=input.data;
      return ownerCall("SELECT commerce.marketing_dispatch_release($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::timestamptz) AS result",[owner.userId,id.data,requestId,expectedRecipients,expiresAt],released);
    },
    async cancel(owner:TrackihaOwnerPrincipal|undefined,campaignId:unknown){
      if(!allowed(owner)||!owner)return failure("forbidden");const id=uuid.safeParse(campaignId);if(!id.success)return failure("invalid_input");
      return ownerCall("SELECT commerce.marketing_dispatch_cancel($1::uuid,$2::uuid,$3::uuid) AS result",[owner.userId,id.data],cancelled);
    },
    async status(owner:TrackihaOwnerPrincipal|undefined,campaignId:unknown){
      if(!allowed(owner)||!owner)return failure("forbidden");const id=uuid.safeParse(campaignId);if(!id.success)return failure("invalid_input");
      return ownerCall("SELECT commerce.marketing_dispatch_status($1::uuid,$2::uuid,$3::uuid) AS result",[owner.userId,id.data],campaignStatus);
    },
    claim:()=>get("SELECT commerce.marketing_dispatch_claim($1::uuid) AS result",[],z.union([claimed,idle])),
    authorize:(claimId:string,tokenHash:string)=>get("SELECT commerce.marketing_dispatch_authorize($1::uuid,$2::uuid,$3::text) AS result",[uuid.parse(claimId),hash.parse(tokenHash)],authorization),
    skip:(claimId:string)=>get("SELECT commerce.marketing_dispatch_skip($1::uuid,$2::uuid) AS result",[uuid.parse(claimId)],skipped),
    finish:(claimId:string,outcome:MarketingDispatchOutcome,messageId:string|null)=>{
      if(!["accepted","uncertain","blocked"].includes(outcome)||(outcome==="accepted"?!providerId.safeParse(messageId).success:messageId!==null))throw new Error("Invalid marketing dispatch outcome");
      return get("SELECT commerce.marketing_dispatch_finish($1::uuid,$2::uuid,$3::text,$4::text) AS result",[uuid.parse(claimId),outcome,messageId],finished);
    }
  };
};
export type MarketingDispatchRepository=ReturnType<typeof createMarketingDispatchRepository>;

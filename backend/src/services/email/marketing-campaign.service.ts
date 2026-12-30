import { z } from "zod";
import type { QueryExecutor } from "../../models/catalog/trackiha-source.model.js";
import type { TrackihaOwnerPrincipal } from "../../models/identity/trackiha-owner.model.js";
import { hashPresentedCustomerToken } from "../identity/customer-token.service.js";

const uuid = z.string().uuid();
const previewSchema = z.object({
  recipientCount:z.number().int().min(0).max(1000),
  audienceTooLarge:z.boolean(),
  maxRecipients:z.literal(1000),
  sendingEnabled:z.literal(false),
}).strict().refine(p=>!p.audienceTooLarge||p.recipientCount===1000);
const prepareSchema = z.object({
  requestId:uuid,
  kind:z.enum(["announcement","sale"]),
  locale:z.enum(["fr","ar","en"]),
  title:z.string().trim().min(1).max(120),
  message:z.string().trim().min(1).max(4000),
  expectedRecipients:z.number().int().min(1).max(1000),
}).strict();
const preparedSchema = z.object({
  status:z.literal("prepared"),
  campaignId:uuid,
  recipientCount:z.number().int().min(1).max(1000),
  sendingEnabled:z.literal(false),
}).strict();
const rejectedSchema = z.object({
  status:z.enum(["invalid_input","conflict","rate_limited","audience_changed"]),
}).strict();

type Failure={status:"forbidden"|"unavailable"|"invalid_input"};
type Preview={status:"available";preview:z.infer<typeof previewSchema>}|Failure;
type Prepare=z.infer<typeof preparedSchema>|z.infer<typeof rejectedSchema>|Failure;
type Unsubscribe={status:"confirmed"|"inactive"|"invalid_input"|"unavailable"};

/** Durable non-sendable snapshots only. No external recipient address, sender
 * or actor is accepted from request JSON and no API can mint a token. */
export const createMarketingCampaignService = (db:QueryExecutor,configuredStoreId:string) => {
  const storeId=uuid.parse(configuredStoreId).toLowerCase();
  const allowed=(owner:TrackihaOwnerPrincipal|undefined)=>owner?.role==="owner"&&
    owner.storeId.toLowerCase()===storeId&&uuid.safeParse(owner.userId).success;
  const run=async(sql:string,values:readonly unknown[]):Promise<unknown>=>{
    const {rows}=await db.query<{result:unknown}>(sql,values);
    if(rows.length!==1)throw new Error("Marketing database unavailable");
    return rows[0]?.result;
  };
  const databaseFailure=(error:unknown):Failure=>({
    status:typeof error==="object"&&error!==null&&"code" in error&&error.code==="42501"?"forbidden":"unavailable",
  });
  return {
    preview:async(owner:TrackihaOwnerPrincipal|undefined):Promise<Preview>=>{
      if(!allowed(owner)||!owner)return {status:"forbidden"};
      try{
        const parsed=previewSchema.safeParse(await run(
          "SELECT commerce.marketing_campaign_preview($1::uuid,$2::uuid) AS result",[storeId,owner.userId]));
        return parsed.success?{status:"available",preview:parsed.data}:{status:"unavailable"};
      }catch(error){return databaseFailure(error);}
    },
    prepare:async(owner:TrackihaOwnerPrincipal|undefined,raw:unknown):Promise<Prepare>=>{
      if(!allowed(owner)||!owner)return {status:"forbidden"};
      const parsed=prepareSchema.safeParse(raw);
      if(!parsed.success)return {status:"invalid_input"};
      const input=parsed.data;
      try{
        const result=await run("SELECT commerce.marketing_campaign_prepare($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::text,$8::integer) AS result",
          [storeId,owner.userId,input.requestId,input.kind,input.locale,input.title,input.message,input.expectedRecipients]);
        const output=z.union([preparedSchema,rejectedSchema]).safeParse(result);
        return output.success?output.data:{status:"unavailable"};
      }catch(error){return databaseFailure(error);}
    },
    unsubscribe:async(raw:unknown):Promise<Unsubscribe>=>{
      const parsed=z.object({token:z.string()}).strict().safeParse(raw);
      const hash=parsed.success?hashPresentedCustomerToken(parsed.data.token):null;
      if(!hash)return {status:"invalid_input"};
      try{
        const value=await run("SELECT commerce.marketing_confirm_unsubscribe($1::uuid,$2::text) AS result",[storeId,hash]);
        return value===true?{status:"confirmed"}:value===false?{status:"inactive"}:{status:"unavailable"};
      }catch{return {status:"unavailable"};}
    },
  };
};
export type MarketingCampaignService=ReturnType<typeof createMarketingCampaignService>;

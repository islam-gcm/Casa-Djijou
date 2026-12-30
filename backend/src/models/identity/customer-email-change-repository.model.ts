import {z} from "zod";
import type {QueryExecutor} from "../catalog/trackiha-source.model.js";

const uuid=z.string().uuid();
const prepared=z.object({recipientEmail:z.string().email().max(254),locale:z.enum(["fr","ar","en"]),kind:z.enum(["email_change_verify","email_change_notice"]),requestId:uuid,actionUrlRequired:z.boolean()}).strict();
const requestResult=z.object({status:z.literal("accepted")}).strict();
const confirmResult=z.object({status:z.enum(["changed","invalid"])}).strict();
export type EmailChangeOutboxClaim=Readonly<{storeId:string;id:string;claimToken:string;kind:"email_change_verify"|"email_change_notice";aggregateId:string;eventVersion:number}>;
export type PreparedEmailChangeMessage=z.infer<typeof prepared>;

/** Fixed SQL and configured store only. No direct table grants are needed by callers. */
export const createCustomerEmailChangeRepository=(db:QueryExecutor,configuredStoreId:string)=>{
 const store=uuid.parse(configuredStoreId).toLowerCase();
 const queryOne=async<T>(sql:string,values:unknown[],schema:z.ZodType<T>):Promise<T>=>{const {rows}=await db.query<{result:unknown}>(sql,values);if(rows.length!==1)throw new Error("Email change unavailable");return schema.parse(rows[0]?.result);};
 return {
  async passwordHashForSession(sessionHash:string):Promise<string|null>{const {rows}=await db.query<{password_hash:string}>(`SELECT c.password_hash FROM commerce.customers c JOIN commerce.customer_sessions s ON s.store_id=c.store_id AND s.customer_id=c.id WHERE c.store_id=$1::uuid AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND c.disabled_at IS NULL AND c.email_verified_at IS NOT NULL`,[store,sessionHash]);return rows.length===1&&typeof rows[0]?.password_hash==="string"?rows[0].password_hash:null;},
  request:async(sessionHash:string,expectedPasswordHash:string,newEmail:string)=>queryOne("SELECT commerce.request_customer_email_change($1::uuid,$2::text,$3::text,$4::text) AS result",[store,sessionHash,expectedPasswordHash,newEmail],requestResult),
  confirm:async(sessionHash:string,requestId:string,tokenHash:string,expectedPasswordHash:string)=>queryOne("SELECT commerce.confirm_customer_email_change($1::uuid,$2::text,$3::uuid,$4::text,$5::text) AS result",[store,sessionHash,requestId,tokenHash,expectedPasswordHash],confirmResult),
  /** Called by the opt-in resolver adapter. Digest only is persisted. */
  prepareMessage:async(claim:EmailChangeOutboxClaim,tokenHash:string|null,lifetimeMinutes:number)=>{
   if(claim.storeId.toLowerCase()!==store)throw new Error("Email claim store mismatch");
   return queryOne("SELECT commerce.prepare_customer_email_change_message($1::uuid,$2::uuid,$3::uuid,$4::text,$5::uuid,$6::integer,$7::text,$8::integer) AS result",
    [store,claim.id,claim.claimToken,claim.kind,claim.aggregateId,claim.eventVersion,tokenHash,lifetimeMinutes],z.union([prepared,z.null()]));
  }
 };
};
export type CustomerEmailChangeRepository=ReturnType<typeof createCustomerEmailChangeRepository>;

import {z} from "zod";
import type {QueryExecutor} from "../../models/catalog/trackiha-source.model.js";
import type {TransactionalMessageResolver} from "../../models/email/email-outbox.model.js";
import type {BrevoEmailChangeTemplateIds} from "../../models/email/brevo-template-catalog.model.js";
import {normalizeCustomerEmail} from "../identity/customer-email.service.js";
import {issueCustomerToken} from "../identity/customer-token.service.js";
import {parsePublicSiteOrigin} from "./brevo-message-resolver.service.js";

const resolution=z.strictObject({recipientEmail:z.string(),locale:z.enum(["fr","ar","en"]),kind:z.enum(["email_change_verify","email_change_notice"]),requestId:z.uuid(),actionUrlRequired:z.boolean()});
/** Keep new transactional security events separate from the existing four
 * resolvers. Raw tokens are generated locally and never written to storage. */
export const withEmailChangeResolver=(core:TransactionalMessageResolver,config:{db:QueryExecutor;storeId:string;publicSiteUrl:string;templateIds:BrevoEmailChangeTemplateIds}):TransactionalMessageResolver=>{
 const origin=parsePublicSiteOrigin(config.publicSiteUrl),store=z.uuid().parse(config.storeId).toLowerCase();
 return async claim=>{
  if(claim.kind!=="email_change_verify"&&claim.kind!=="email_change_notice")return core(claim);
  try{
   const verify=claim.kind==="email_change_verify";
   if(claim.priority!=="account"||claim.storeId.toLowerCase()!==store||claim.eventVersion!==(verify?1:2)||![claim.id,claim.claimToken,claim.aggregateId].every(v=>z.uuid().safeParse(v).success))throw new Error("Invalid claim");
   const issued=verify?issueCustomerToken():null;
   const {rows}=await config.db.query<{result:unknown}>(`SELECT commerce.prepare_customer_email_change_message($1::uuid,$2::uuid,$3::uuid,$4::text,$5::uuid,$6::integer,$7::text,$8::integer) AS result`,[store,claim.id,claim.claimToken,claim.kind,claim.aggregateId,claim.eventVersion,issued?.tokenHash??null,verify?15:0]);
   if(rows.length!==1)throw new Error("Invalid resolution");
   const value=resolution.parse(rows[0]?.result),recipient=normalizeCustomerEmail(value.recipientEmail);
   if(!recipient||recipient!==value.recipientEmail||value.kind!==claim.kind||value.requestId!==claim.aggregateId||value.actionUrlRequired!==verify)throw new Error("Invalid resolution");
   const templateId=config.templateIds[claim.kind][value.locale];
   if(!Number.isSafeInteger(templateId)||templateId<=0)throw new Error("Email templates unavailable");
   if(!issued)return {to:recipient,templateId,params:{}};
   const url=new URL("/account/email-change/confirm",origin);
   url.hash=new URLSearchParams({request_id:claim.aggregateId,token:issued.raw}).toString();
   return {to:recipient,templateId,params:{action_url:url.toString()}};
  }catch{throw new Error("Email change resolution failed");}
 };
};

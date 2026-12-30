import {normalizeCustomerEmail} from "./customer-email.service.js";
import {verifyCustomerPassword} from "./customer-password.service.js";
import {hashPresentedCustomerToken} from "./customer-token.service.js";
import type {CustomerEmailChangeRepository,EmailChangeOutboxClaim} from "../../models/identity/customer-email-change-repository.model.js";
const dummyVerifier=`scrypt$v1$131072$8$1$${Buffer.alloc(16).toString("base64url")}$${Buffer.alloc(64).toString("base64url")}`;
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
export const createCustomerEmailChangeService=(repo:CustomerEmailChangeRepository)=>({
 async request(sessionToken:unknown,input:{currentPassword:unknown;newEmail:unknown}){
  const sessionHash=hashPresentedCustomerToken(sessionToken),email=normalizeCustomerEmail(input.newEmail);
  if(!sessionHash||!email||typeof input.currentPassword!=="string"||Buffer.byteLength(input.currentPassword,"utf8")>1024)return {status:"invalid_input" as const};
  const encoded=await repo.passwordHashForSession(sessionHash),valid=await verifyCustomerPassword(input.currentPassword,encoded??dummyVerifier);
  if(!encoded||!valid)return {status:"invalid_credentials" as const};
  await repo.request(sessionHash,encoded,email);return {status:"accepted" as const};
 },
 async confirm(sessionToken:unknown,input:{requestId:unknown;token:unknown;currentPassword:unknown}){
  const sessionHash=hashPresentedCustomerToken(sessionToken),tokenHash=hashPresentedCustomerToken(input.token);
  if(!sessionHash||!tokenHash||!uuid(input.requestId)||typeof input.currentPassword!=="string"||Buffer.byteLength(input.currentPassword,"utf8")>1024)return {status:"invalid_challenge" as const};
  const encoded=await repo.passwordHashForSession(sessionHash),valid=await verifyCustomerPassword(input.currentPassword,encoded??dummyVerifier);
  if(!encoded||!valid)return {status:"invalid_challenge" as const};
  const result=await repo.confirm(sessionHash,input.requestId,tokenHash,encoded);return result.status==="changed"?{status:"changed" as const}:{status:"invalid_challenge" as const};
 },
 async prepare(claim:EmailChangeOutboxClaim,tokenHash:string|null,lifetimeMinutes:number){
  if(!uuid(claim.id)||!uuid(claim.claimToken)||!uuid(claim.aggregateId)||!uuid(claim.storeId)||claim.eventVersion!== (claim.kind==="email_change_verify"?1:2))throw new Error("Invalid email-change claim");
  return repo.prepareMessage(claim,tokenHash,lifetimeMinutes);
 }
});
export type CustomerEmailChangeService=ReturnType<typeof createCustomerEmailChangeService>;

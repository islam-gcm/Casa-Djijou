import { createCustomerIdentityRepository, type CustomerAddressWriteInput, type PersistentCustomerIdentityRepository } from "../../models/identity/customer-identity-repository.model.js";
import {AddressGeographyUnavailable,type VerifiedAddressGeography} from "../../models/identity/customer-address-geography.model.js";
import type { TransactionalQueryExecutor } from "../../models/database.model.js";
import { supportedLocales, type SupportedLocale } from "../../models/locale.model.js";
import { normalizeCustomerEmail } from "./customer-email.service.js";
import { hashCustomerPassword, validCustomerPassword, verifyCustomerPassword } from "./customer-password.service.js";
import { hashPresentedCustomerToken, issueCustomerToken } from "./customer-token.service.js";

const isLocale = (locale: unknown): locale is SupportedLocale => supportedLocales.some((value) => value === locale);
// Keep the raw-input size limit identical for enrollment and verification,
// including decomposed Unicode passwords that NFC could shrink.
const validNewPassword = (value: unknown): value is string => typeof value === "string" &&
  Buffer.byteLength(value,"utf8") <= 1024 && validCustomerPassword(value);
const accepted = () => ({ status: "accepted" } as const);
const invalidInput = () => ({ status: "invalid_input" } as const);
const invalidCredentials = () => ({ status: "invalid_credentials" } as const);
const invalidChallenge = () => ({ status: "invalid_challenge" } as const);
const geographyUnavailable = () => ({ status: "geography_unavailable" } as const);
export type AddressGeographyVerifier=(wilayaCode:number,communeCode:number)=>Promise<VerifiedAddressGeography|null>;

// A syntactically valid dummy verifier performs the same scrypt work for a
// missing account. Its result is ignored even if the password somehow matches.
const dummyVerifier = `scrypt$v1$131072$8$1$${Buffer.alloc(16).toString("base64url")}$${Buffer.alloc(64).toString("base64url")}`;

/**
 * Website-only operations. Inputs are validated before reaching SQL. Expected
 * outcomes are status discriminants; infrastructure failures reject for a
 * generic 5xx response. Signup/reset request never reports account existence.
 * At the HTTP boundary rate-limit auth requests and bound concurrent scrypt
 * work. Never log email, passwords, raw tokens, or their hashes.
 */
export const customerIdentityServiceFromRepository = (repo: PersistentCustomerIdentityRepository) => ({
  async profile(customerId:string){return repo.getProfile(customerId);},
  async updateProfile(customerId:string,sessionToken:unknown,input:{name:unknown;phone:unknown;locale:unknown}){
    const name=input.name===null?null:typeof input.name==="string"?input.name.trim():undefined;
    const phone=input.phone===null?null:typeof input.phone==="string"?input.phone.trim():undefined;
    if(name===undefined||phone===undefined||!isLocale(input.locale)||name!==null&&(!name||[...name].length>120)||phone!==null&&(!/^\+?[0-9 ()-]{7,24}$/.test(phone)))return invalidInput();
    const sessionHash=hashPresentedCustomerToken(sessionToken);if(!sessionHash)return {status:"unavailable" as const};const profile=await repo.updateProfile(customerId,sessionHash,{name,phone,locale:input.locale});return profile?{status:"updated" as const,profile}:{status:"unavailable" as const};
  },
  async addresses(customerId:string){return repo.listAddresses(customerId);},
  async addAddress(customerId:string,sessionToken:unknown,input:Record<string,unknown>,verifyGeography?:AddressGeographyVerifier){
    const hash=hashPresentedCustomerToken(sessionToken);if(!hash)return {status:"unavailable" as const};
    const parsed=await resolveAddress(input,verifyGeography);if(parsed.status!=="available")return parsed;
    try{const address=await repo.addAddress(customerId,hash,parsed.value);return address==="invalid_geography"?invalidInput():address?{status:"saved" as const,address}:{status:"unavailable" as const};}
    catch(error){if(error instanceof AddressGeographyUnavailable)return geographyUnavailable();throw error;}
  },
  async updateAddress(customerId:string,addressId:string,sessionToken:unknown,input:Record<string,unknown>,verifyGeography?:AddressGeographyVerifier){
    if(!isUuid(addressId))return invalidInput();const hash=hashPresentedCustomerToken(sessionToken);if(!hash)return {status:"unavailable" as const};
    const parsed=await resolveAddress(input,verifyGeography);if(parsed.status!=="available")return parsed;
    try{const address=await repo.updateAddress(customerId,addressId,hash,parsed.value);return address?{status:"updated" as const,address}:{status:"not_found" as const};}
    catch(error){if(error instanceof AddressGeographyUnavailable)return geographyUnavailable();throw error;}
  },
  async setDefaultAddress(customerId:string,addressId:string,sessionToken:unknown){if(!isUuid(addressId))return invalidInput();const hash=hashPresentedCustomerToken(sessionToken);if(!hash)return {status:"unavailable" as const};return await repo.setDefaultAddress(customerId,addressId,hash)?{status:"updated" as const}:{status:"not_found" as const};},
  async deleteAddress(customerId:string,addressId:string,sessionToken:unknown){if(!isUuid(addressId))return invalidInput();const hash=hashPresentedCustomerToken(sessionToken);if(!hash)return {status:"unavailable" as const};return await repo.deleteAddress(customerId,addressId,hash)?{status:"deleted" as const}:{status:"not_found" as const};},
  async changePassword(customerId:string,sessionToken:unknown,input:{currentPassword:unknown;newPassword:unknown}){
    const oldHash=await repo.getPasswordHash(customerId);const proof=await verifyCustomerPassword(input.currentPassword,oldHash??dummyVerifier);
    if(!oldHash||!proof||!validNewPassword(input.newPassword))return invalidCredentials();
    const sessionHash=hashPresentedCustomerToken(sessionToken);if(!sessionHash)return invalidCredentials();const newHash=await hashCustomerPassword(input.newPassword);return await repo.changePassword(customerId,sessionHash,oldHash,newHash)?{status:"changed" as const}:{status:"invalid_credentials" as const};
  },
  async signup(input: { email: unknown; password: unknown; locale: unknown }) {
    const email = normalizeCustomerEmail(input.email);
    if (!email || !validNewPassword(input.password) || !isLocale(input.locale)) return invalidInput();
    const passwordHash = await hashCustomerPassword(input.password);
    await repo.createOrResendSignup(email,passwordHash,input.locale);
    return accepted();
  },

  /** The raw session token is for a secure HttpOnly cookie only, never JSON. */
  async login(input: { email: unknown; password: unknown }) {
    const email = normalizeCustomerEmail(input.email);
    if (!email || typeof input.password !== "string" || Buffer.byteLength(input.password,"utf8") > 1024) return invalidCredentials();
    const account = await repo.findByEmail(email);
    const proof = await verifyCustomerPassword(input.password,account?.password_hash ?? dummyVerifier);
    if (!proof || !account?.email_verified || account.disabled) return invalidCredentials();
    const token = issueCustomerToken();
    const session = await repo.createSession(account.id, account.password_hash, token.tokenHash);
    if (!session) return invalidCredentials();
    return { status: "authenticated" as const, account: { id: account.id, email: account.email },
      cookie: { token: token.raw, expiresAt: session.expiresAt } };
  },

  /** Verify explicit email ownership AND knowledge of the account password, from a POST. */
  async verifyEmail(input: { token: unknown; password: unknown }) {
    const tokenHash = hashPresentedCustomerToken(input.token);
    if (!tokenHash || typeof input.password !== "string" || Buffer.byteLength(input.password,"utf8") > 1024) return invalidChallenge();
    const target = await repo.findVerificationTarget(tokenHash);
    const proof = await verifyCustomerPassword(input.password,target?.password_hash ?? dummyVerifier);
    if (!target || !proof || !await repo.verifyEmail(tokenHash, target.password_hash)) return invalidChallenge();
    return { status: "verified" as const };
  },

  async requestPasswordReset(input: { email: unknown; locale: unknown }) {
    const email = normalizeCustomerEmail(input.email);
    if (!email || !isLocale(input.locale)) return invalidInput();
    await repo.requestPasswordReset(email,input.locale);
    return accepted();
  },

  async completePasswordReset(input: { token: unknown; password: unknown }) {
    const tokenHash = hashPresentedCustomerToken(input.token);
    if (!tokenHash) return invalidChallenge();
    if (!validNewPassword(input.password)) return invalidInput();
    const passwordHash = await hashCustomerPassword(input.password);
    if (!await repo.resetPassword(tokenHash,passwordHash)) return invalidChallenge();
    return { status: "reset" as const };
  },

  /** Authentication rechecks expiry, revocation and active verified state in storage. */
  async authenticate(rawCookieToken: unknown) {
    const tokenHash = hashPresentedCustomerToken(rawCookieToken);
    if (!tokenHash) return null;
    return repo.findActiveSession(tokenHash);
  },

  async logout(rawCookieToken: unknown) {
    const tokenHash = hashPresentedCustomerToken(rawCookieToken);
    if (tokenHash) await repo.revokeSession(tokenHash);
    // The HTTP layer always clears the cookie, even if already expired/revoked.
    return { status: "logged_out" as const };
  },
});

const isUuid=(value:unknown):value is string=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const parseAddress=(input:Record<string,unknown>)=>{
  const str=(key:string,max:number,required=true):string|null|undefined=>{const v=input[key];if(v===null&&!required)return null;if(typeof v!=="string")return undefined;const t=v.trim();return t.length>0&&[...t].length<=max?t:undefined;};
  const nickname=str("nickname",60,false),recipient_name=str("recipientName",120),phone=str("phone",24),street_address=str("streetAddress",300),wilaya_id=input.wilayaId,commune_id=input.communeId,dataset_version_id=input.datasetVersionId;
  if(nickname===undefined||!recipient_name||!phone||!/^\+?[0-9 ()-]{7,24}$/.test(phone)||!street_address)return null;
  const common={nickname,recipient_name,phone,street_address};
  const code=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0&&v<1_000_000_000;
  const hasCodes=Object.hasOwn(input,"wilayaCode")||Object.hasOwn(input,"communeCode");
  if(hasCodes){
    // Never mix private dataset UUIDs with carrier location codes. The caller
    // cannot supply provider evidence or choose the server's dataset version.
    if(Object.hasOwn(input,"wilayaId")||Object.hasOwn(input,"communeId")||Object.hasOwn(input,"datasetVersionId")||!code(input.wilayaCode)||!code(input.communeCode))return null;
    return {...common,wilayaCode:input.wilayaCode,communeCode:input.communeCode};
  }
  if(!isUuid(wilaya_id)||!isUuid(commune_id)||!isUuid(dataset_version_id))return null;
  return {...common,wilaya_id,commune_id,dataset_version_id};
};

const resolveAddress=async(input:Record<string,unknown>,verify?:AddressGeographyVerifier):Promise<{status:"available";value:CustomerAddressWriteInput}|ReturnType<typeof invalidInput>|ReturnType<typeof geographyUnavailable>>=>{
  const parsed=parseAddress(input);if(!parsed)return invalidInput();
  if(!("wilayaCode" in parsed))return {status:"available",value:parsed};
  if(!verify)return geographyUnavailable();
  const {wilayaCode,communeCode,...common}=parsed;
  try{
    const verified=await verify(wilayaCode,communeCode);if(!verified)return invalidInput();
    if(verified.wilayaCode!==wilayaCode||verified.communeCode!==communeCode)return geographyUnavailable();
    return {status:"available",value:{...common,verifiedGeography:verified}};
  }catch{return geographyUnavailable();}
};

export const createCustomerIdentityService = (db: TransactionalQueryExecutor, storeId: string) =>
  customerIdentityServiceFromRepository(createCustomerIdentityRepository(db,storeId));

export type CustomerIdentityService = ReturnType<typeof createCustomerIdentityService>;

import type { TransactionalQueryExecutor } from "../models/database.model.js";
import { supportedLocales, type SupportedLocale } from "../models/locale.model.js";
import { createOrderReadRepository, type PersistentOrderReadRepository } from "../models/order-read-repository.model.js";
import { normalizeCustomerEmail } from "./identity/customer-email.service.js";
import { hashPresentedCustomerToken, issueCustomerToken } from "./identity/customer-token.service.js";
import { resolveGuestCheckoutSession } from "./identity/guest-order-access.service.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validId = (value: unknown): value is string => typeof value === "string" && uuid.test(value);
const validLocale = (value: unknown): value is SupportedLocale => supportedLocales.some((locale) => locale===value);
const invalidInput = () => ({ status:"invalid_input" } as const);
const notFound = () => ({ status:"not_found" } as const);
const invalidChallenge = () => ({status:"invalid_challenge"} as const);
const normalizeReference = (value: unknown): string | null => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value.trim()) ? value.trim() : null;

/** Raw session/grant tokens belong exclusively in separate secure HttpOnly
 * cookies. No method interprets guest checkout sessions as order grants. */
export const orderAccessServiceFromRepository = (repo:PersistentOrderReadRepository,configuredStoreId:string) => ({
  async issueGuestCheckoutSession() {
    const token=issueCustomerToken();
    const session=await repo.createGuestCheckoutSession(token.tokenHash);
    return {status:"issued" as const,cookie:{token:token.raw,expiresAt:session.expiresAt}};
  },

  async authenticateGuestCheckout(rawToken:unknown) {
    const hash=hashPresentedCustomerToken(rawToken);
    if(!hash)return null;
    const session=await repo.findCheckoutSession(hash);
    const viewer=resolveGuestCheckoutSession(session,configuredStoreId.toLowerCase(),rawToken,new Date().toISOString());
    return viewer?{id:viewer.sessionId}:null;
  },

  /** For syntactically valid input, always give the same acknowledgement,
   * including for unknown/mismatched/registered orders and throttled requests. */
  async requestGuestTracking(input:{reference:unknown;email:unknown;locale:unknown}) {
    const email=normalizeCustomerEmail(input.email), reference=normalizeReference(input.reference);
    if(!email||!reference||!validLocale(input.locale))return invalidInput();
    await repo.enqueueGuestTracking(reference,email,input.locale);
    return {status:"accepted" as const};
  },

  /** Redeem by POST after landing on the fragment URL. Never consume via GET. */
  async redeemGuestTracking(input:{challengeId:unknown;token:unknown}) {
    const challengeHash=hashPresentedCustomerToken(input.token);
    if(!challengeHash||!validId(input.challengeId))return invalidChallenge();
    const issued=issueCustomerToken();
    const grant=await repo.redeemGuestTracking(input.challengeId,challengeHash,issued.tokenHash);
    if(!grant)return invalidChallenge();
    return {status:"verified" as const,orderId:grant.orderId,cookie:{token:issued.raw,expiresAt:grant.expiresAt}};
  },

  async listCustomerOrders(input:{sessionToken:unknown;limit?:unknown;offset?:unknown}) {
    const hash=hashPresentedCustomerToken(input.sessionToken);
    if(!hash)return {status:"unauthenticated" as const};
    const limit=input.limit===undefined?20:input.limit,offset=input.offset===undefined?0:input.offset;
    if(typeof limit!=="number"||!Number.isSafeInteger(limit)||limit<1||limit>50||typeof offset!=="number"||!Number.isSafeInteger(offset)||offset<0||offset>10_000)return invalidInput();
    const rows=await repo.listCustomerOrders(hash,limit+1,offset);
    if(!rows)return {status:"unauthenticated" as const};
    const nextOffset=rows.length>limit&&offset+limit<=10_000?offset+limit:null;
    return {status:"available" as const,items:rows.slice(0,limit),nextOffset};
  },

  async getCustomerOrder(input:{sessionToken:unknown;orderId:unknown}) {
    const hash=hashPresentedCustomerToken(input.sessionToken);
    if(!validId(input.orderId))return invalidInput();
    if(!hash)return notFound();
    const order=await repo.getCustomerOrder(hash,input.orderId);
    return order?{status:"available" as const,order}:notFound();
  },

  async getGuestOrder(input:{grantToken:unknown;orderId:unknown}) {
    const hash=hashPresentedCustomerToken(input.grantToken);
    if(!validId(input.orderId))return invalidInput();
    if(!hash)return notFound();
    const order=await repo.getGuestOrder(hash,input.orderId);
    return order?{status:"available" as const,order}:notFound();
  },
});

export const createOrderAccessService = (db:TransactionalQueryExecutor,storeId:string) => orderAccessServiceFromRepository(createOrderReadRepository(db,storeId),storeId);
export type OrderAccessService = ReturnType<typeof createOrderAccessService>;

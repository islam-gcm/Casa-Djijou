import { timingSafeEqual } from "node:crypto";
import type { GuestCheckoutSession, GuestOrderAccessGrant, GuestOrderEmailChallenge } from "../../models/identity/guest-order-access.model.js";
import type { OrderViewer } from "../../models/order-access.model.js";
import { isValidUtcTimestamp } from "../utc-timestamp.service.js";
import { normalizeCustomerEmail } from "./customer-email.service.js";
import { hashPresentedCustomerToken } from "./customer-token.service.js";

const hashShape = /^[0-9a-f]{64}$/;
const validTime = (value: string | null): value is string => isValidUtcTimestamp(value);
const validId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.trim() === value;
const equalHash = (a: string, b: string): boolean => hashShape.test(a) && hashShape.test(b) &&
  timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));

/** Checkout session grants only cart/checkout scope, never order detail access. */
export const resolveGuestCheckoutSession = (
  session: GuestCheckoutSession | null, storeId: string, rawToken: unknown, now: string,
): { sessionId: string } | null => {
  const tokenHash = hashPresentedCustomerToken(rawToken);
  if (!session || !tokenHash || !validId(storeId) || !validId(session.id) || session.storeId !== storeId ||
      !equalHash(session.tokenHash, tokenHash) ||
      session.revokedAt !== null || !validTime(now) || !validTime(session.expiresAt) ||
      Date.parse(now) >= Date.parse(session.expiresAt)) return null;
  return { sessionId: session.id };
};

/** Precondition only: SQL must consume once and insert grant atomically. */
export const validGuestOrderEmailChallenge = (
  challenge: GuestOrderEmailChallenge | null,
  order: { storeId: string; orderId: string; customerEmail: string; customerAccountId: string | null },
  rawToken: unknown,
  now: string,
): boolean => {
  const tokenHash = hashPresentedCustomerToken(rawToken);
  const normalizedOrderEmail = normalizeCustomerEmail(order?.customerEmail);
  return Boolean(challenge && tokenHash && normalizedOrderEmail &&
    validId(order.storeId) && validId(order.orderId) && order.customerAccountId === null &&
    challenge.storeId === order.storeId && challenge.orderId === order.orderId &&
    challenge.emailSnapshot === normalizedOrderEmail && challenge.tokenHash !== null &&
    equalHash(challenge.tokenHash, tokenHash) &&
    (challenge.deliveryState === "sending" || challenge.deliveryState === "accepted") &&
    challenge.consumedAt === null && validTime(now) && validTime(challenge.expiresAt) &&
    Date.parse(now) < Date.parse(challenge.expiresAt));
};

/** Emits the exact verified_guest viewer required by the existing private order guard. */
export const resolveGuestOrderViewer = (
  grant: GuestOrderAccessGrant | null,
  order: { storeId: string; orderId: string; customerEmail: string; customerAccountId: string | null },
  rawGrantToken: unknown,
  now: string,
): OrderViewer | null => {
  const tokenHash = hashPresentedCustomerToken(rawGrantToken);
  const normalizedOrderEmail = normalizeCustomerEmail(order?.customerEmail);
  if (!grant || !tokenHash || !normalizedOrderEmail ||
      !validId(order.storeId) || !validId(order.orderId) || order.customerAccountId !== null ||
      grant.storeId !== order.storeId || grant.orderId !== order.orderId ||
      grant.emailSnapshot !== normalizedOrderEmail || !equalHash(grant.tokenHash, tokenHash) ||
      grant.revokedAt !== null || !validTime(now) || !validTime(grant.verifiedAt) ||
      !validTime(grant.expiresAt) || Date.parse(grant.verifiedAt) > Date.parse(now) ||
      Date.parse(now) >= Date.parse(grant.expiresAt) ||
      Date.parse(grant.expiresAt) - Date.parse(grant.verifiedAt) > 15 * 60_000) return null;
  return { kind: "verified_guest", grant: {
    storeId: grant.storeId, orderId: grant.orderId, verificationMethod: "email",
    verifiedAt: grant.verifiedAt, expiresAt: grant.expiresAt, state: "active",
  } };
};

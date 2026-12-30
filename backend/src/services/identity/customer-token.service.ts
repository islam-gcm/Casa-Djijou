import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { CustomerEmailChallenge, CustomerSession } from "../../models/identity/customer-identity.model.js";

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const tokenBytes = 32;
const hash = (raw: string): string => createHash("sha256").update(raw, "ascii").digest("hex");

export type IssuedToken = { raw: string; tokenHash: string };

/** Raw token goes only to a secure cookie or one Brevo security link; DB keeps its hash. */
export const issueCustomerToken = (): IssuedToken => {
  const raw = randomBytes(tokenBytes).toString("base64url");
  return { raw, tokenHash: hash(raw) };
};

export const hashPresentedCustomerToken = (value: unknown): string | null => {
  if (typeof value !== "string" || !tokenPattern.test(value) || Buffer.from(value, "base64url").length !== tokenBytes) return null;
  return hash(value);
};

const sameHash = (left: string, right: string): boolean =>
  /^[0-9a-f]{64}$/.test(left) && /^[0-9a-f]{64}$/.test(right) &&
  timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));

export const authorizeCustomerSession = (
  session: CustomerSession | null,
  storeId: string,
  presentedToken: unknown,
  now: string,
): { accountId: string } | null => {
  const tokenHash = hashPresentedCustomerToken(presentedToken);
  const timestamp = Date.parse(now);
  if (!session || !tokenHash || !Number.isFinite(timestamp) || session.storeId !== storeId ||
      !sameHash(session.tokenHash, tokenHash) || session.revokedAt !== null ||
      !Number.isFinite(Date.parse(session.expiresAt)) || timestamp >= Date.parse(session.expiresAt)) return null;
  return { accountId: session.accountId };
};

/** Precondition only; repository must consume a matching challenge atomically. */
export const validCustomerEmailChallenge = (
  challenge: CustomerEmailChallenge | null,
  storeId: string,
  accountId: string,
  purpose: CustomerEmailChallenge["purpose"],
  emailSnapshot: string,
  presentedToken: unknown,
  now: string,
): boolean => {
  const tokenHash = hashPresentedCustomerToken(presentedToken);
  const timestamp = Date.parse(now);
  return Boolean(challenge && tokenHash && Number.isFinite(timestamp) &&
    challenge.storeId === storeId && challenge.accountId === accountId && challenge.purpose === purpose &&
    challenge.emailSnapshot === emailSnapshot && challenge.tokenHash !== null &&
    sameHash(challenge.tokenHash, tokenHash) &&
    (challenge.deliveryState === "sending" || challenge.deliveryState === "accepted") &&
    challenge.consumedAt === null && challenge.expiresAt !== null &&
    Number.isFinite(Date.parse(challenge.expiresAt)) && timestamp < Date.parse(challenge.expiresAt));
};

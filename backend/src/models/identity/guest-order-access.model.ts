export type GuestCheckoutSession = {
  id: string;
  storeId: string;
  tokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
};

export type GuestOrderEmailChallenge = {
  id: string;
  storeId: string;
  orderId: string;
  emailSnapshot: string;
  tokenHash: string | null;
  deliveryState: "pending" | "sending" | "accepted" | "unavailable";
  expiresAt: string | null;
  consumedAt: string | null;
};

export type GuestOrderAccessGrant = {
  id: string;
  storeId: string;
  orderId: string;
  emailSnapshot: string;
  tokenHash: string;
  verifiedAt: string;
  expiresAt: string;
  revokedAt: string | null;
};

/** Every lookup is store-scoped. Repository methods must run as trusted Express DB role. */
export type GuestOrderAccessRepository = {
  findCheckoutSession(storeId: string, tokenHash: string): Promise<GuestCheckoutSession | null>;
  findGrant(storeId: string, orderId: string, tokenHash: string): Promise<GuestOrderAccessGrant | null>;
  /** Outbox has challenge ID only. Persist hash and expiry on first sender claim before calling Brevo. */
  prepareChallengeSendAtomic(input: { challengeId: string; tokenHash: string; now: string; expiresAt: string }): Promise<
    | { claimed: true; storeId: string; orderId: string; emailSnapshot: string }
    | { claimed: false }
  >;
  recordChallengeDelivery(input: {
    challengeId: string; state: "accepted" | "unavailable"; providerMessageId: string | null;
  }): Promise<void>;
  /** One transaction: lock challenge/order, require guest and unchanged order email,
   * consume once, then insert hashed grant with no more than 15 minutes of life. */
  redeemChallengeAndIssueGrantAtomic(input: {
    storeId: string; orderId: string; emailSnapshot: string; challengeTokenHash: string;
    grantTokenHash: string; now: string; grantExpiresAt: string;
  }): Promise<{ granted: true; grantId: string } | { granted: false }>;
};

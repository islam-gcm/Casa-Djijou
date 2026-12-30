/** Website-only principals. These IDs never refer to auth.users or Trackiha staff. */
export type CustomerAccount = {
  id: string;
  storeId: string;
  email: string;
  passwordHash: string;
  emailVerifiedAt: string | null;
  disabledAt: string | null;
};

export type CustomerSession = {
  accountId: string;
  storeId: string;
  tokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
};

export type CustomerEmailChallenge = {
  id: string;
  accountId: string;
  storeId: string;
  purpose: "verify_email" | "reset_password";
  emailSnapshot: string;
  tokenHash: string | null;
  expiresAt: string | null;
  deliveryState: "pending" | "sending" | "accepted" | "unavailable";
  consumedAt: string | null;
};

/** Repository implementations must enforce store scope and atomic single use in SQL. */
export type CustomerIdentityRepository = {
  findByEmail(storeId: string, normalizedEmail: string): Promise<CustomerAccount | null>;
  findSession(storeId: string, tokenHash: string): Promise<CustomerSession | null>;
  /** First sender claim: pending -> sending, storing token hash before Brevo. */
  prepareEmailChallengeSendAtomic(input: {
    challengeId: string; tokenHash: string; now: string; expiresAt: string;
  }): Promise<
    | { claimed: true; storeId: string; accountId: string; purpose: CustomerEmailChallenge["purpose"]; emailSnapshot: string }
    | { claimed: false }
  >;
  recordEmailChallengeDelivery(input: {
    challengeId: string; state: "accepted" | "unavailable";
    providerMessageId: string | null;
  }): Promise<void>; // Never move sending/unknown back to pending for automatic retry.
  verifyEmailAtomic(input: {
    storeId: string; accountId: string; emailSnapshot: string; tokenHash: string; now: string;
  }): Promise<boolean>; // Consume challenge and mark this exact account email verified together.
  resetPasswordAtomic(input: {
    storeId: string; accountId: string; emailSnapshot: string; tokenHash: string; now: string;
    newPasswordHash: string;
  }): Promise<boolean>; // Consume challenge, change hash, and revoke every old session together.
};

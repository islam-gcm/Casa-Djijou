import type { BrevoSendResult, BrevoTemplateMessage } from "./brevo.model.js";

/** Only transactional events belong in this queue; campaigns require separate consent/capacity controls. */
export type CoreTransactionalEmailKind =
  | "account_verify"
  | "password_reset"
  | "guest_order_access"
  | "order_placed";
export type EmailChangeKind = "email_change_verify" | "email_change_notice";
export type TransactionalEmailKind = CoreTransactionalEmailKind | EmailChangeKind;

export type EmailPriority = "account" | "order";

export type EmailIntent = Readonly<{
  storeId: string;
  kind: TransactionalEmailKind;
  aggregateId: string;
  eventVersion: number;
  priority: EmailPriority;
}>;

/** An exclusive, persisted claim. A crash after this point requires reconciliation, never an automatic resend. */
export type ClaimedEmail = EmailIntent & Readonly<{
  id: string;
  claimToken: string;
}>;

export type EmailOutboxRepository = {
  /** Atomic UPDATE of one pending row using a lock (SKIP LOCKED), account priority first. */
  claimNext(): Promise<ClaimedEmail | null>;
  /** Every completion is fenced by id + claimToken and changes exactly one claimed row. */
  markAccepted(id: string, claimToken: string, providerMessageId: string): Promise<void>;
  markUncertain(id: string, claimToken: string): Promise<void>;
  markBlocked(id: string, claimToken: string, code: "NOT_CONFIGURED" | "INVALID_MESSAGE" | "RESOLUTION_FAILED"): Promise<void>;
};

/** Resolve from trusted business data at send time. Do not store recipient or token-bearing URLs in the outbox. */
export type TransactionalMessageResolver = (claim: ClaimedEmail) => Promise<BrevoTemplateMessage>;
export type TransactionalMailSender = (message: BrevoTemplateMessage) => Promise<BrevoSendResult>;

export type EmailOutboxWorkResult =
  | { status: "idle" }
  | { status: "accepted"; id: string }
  | { status: "uncertain"; id: string }
  | { status: "blocked"; id: string };

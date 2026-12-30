import type {
  ClaimedEmail, EmailIntent, EmailOutboxRepository, EmailOutboxWorkResult,
  TransactionalEmailKind, TransactionalMailSender, TransactionalMessageResolver,
} from "../../models/email/email-outbox.model.js";

const accountKinds = new Set<TransactionalEmailKind>(["account_verify", "password_reset", "guest_order_access","email_change_verify","email_change_notice"]);
const orderKinds = new Set<TransactionalEmailKind>(["order_placed"]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Build only a stable event identity; enqueue this in the same transaction as the business event. */
export const makeTransactionalEmailIntent = (input: {
  storeId: string; kind: TransactionalEmailKind; aggregateId: string; eventVersion: number;
}): EmailIntent | null => {
  if (!input || !uuid.test(input.storeId) || !uuid.test(input.aggregateId) ||
      !Number.isSafeInteger(input.eventVersion) || input.eventVersion < 1 || input.eventVersion > 2_147_483_647 ||
      (!accountKinds.has(input.kind) && !orderKinds.has(input.kind))) return null;
  return Object.freeze({
    storeId: input.storeId, kind: input.kind, aggregateId: input.aggregateId,
    eventVersion: input.eventVersion, priority: accountKinds.has(input.kind) ? "account" : "order",
  });
};

/**
 * One claim, at most one provider call. The repository must persist an exclusive
 * claim before returning it, fence completions by token, and never reclaim it.
 * A lost response can follow acceptance, so provider failures are uncertain.
 */
export const processNextTransactionalEmail = async (dependencies: {
  repository: EmailOutboxRepository;
  resolveMessage: TransactionalMessageResolver;
  send: TransactionalMailSender;
}): Promise<EmailOutboxWorkResult> => {
  const claim = await dependencies.repository.claimNext();
  if (!claim) return { status: "idle" };

  let message: Awaited<ReturnType<TransactionalMessageResolver>>;
  try {
    message = await dependencies.resolveMessage(claim);
  } catch {
    await dependencies.repository.markBlocked(claim.id, claim.claimToken, "RESOLUTION_FAILED");
    return { status: "blocked", id: claim.id };
  }

  // Deliberately do not catch thrown send exceptions here: the claimed row is
  // then ambiguous. A separate claim-timeout reconciliation marks it uncertain.
  const result = await dependencies.send(message);
  if (result.status === "accepted") {
    await dependencies.repository.markAccepted(claim.id, claim.claimToken, result.messageId);
    return { status: "accepted", id: claim.id };
  }
  if (result.code === "NOT_CONFIGURED" || result.code === "INVALID_MESSAGE") {
    await dependencies.repository.markBlocked(claim.id, claim.claimToken, result.code);
    return { status: "blocked", id: claim.id };
  }
  await dependencies.repository.markUncertain(claim.id, claim.claimToken);
  return { status: "uncertain", id: claim.id };
};

/** A row left claimed past its deadline is uncertain; only a reviewed manual operation may reissue. */
export const isClaimOverdue = (claim: Pick<ClaimedEmail, "id"> & { claimedAt: string }, now: string, timeoutMs: number): boolean => {
  const started = Date.parse(claim.claimedAt);
  const current = Date.parse(now);
  return Number.isFinite(started) && Number.isFinite(current) &&
    Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && current - started >= timeoutMs;
};

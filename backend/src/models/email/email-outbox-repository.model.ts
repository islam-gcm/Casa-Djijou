import type { QueryExecutor } from "../catalog/trackiha-source.model.js";
import type { ClaimedEmail, EmailOutboxRepository, TransactionalEmailKind } from "./email-outbox.model.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const kinds = new Set<TransactionalEmailKind>(["account_verify", "password_reset", "guest_order_access", "order_placed"]);
const extendedKinds = new Set<TransactionalEmailKind>([...kinds,"email_change_verify","email_change_notice"]);
const isUuid = (value: unknown): value is string => typeof value === "string" && uuid.test(value);

// One statement holds the selected row lock until its claim is persisted.
// Execute with an autocommit database client (never an uncommitted transaction).
const accountKinds=new Set<TransactionalEmailKind>(["account_verify","password_reset"]);
const extendedAccountKinds=new Set<TransactionalEmailKind>([...accountKinds,"email_change_verify","email_change_notice"]);
const makeClaimEmailSql=(emailChangeEnabled:boolean,accountOnly=false)=>{
  const effectivePriority=emailChangeEnabled?"CASE WHEN event_kind IN ('email_change_verify','email_change_notice') THEN 0 ELSE priority END":"priority";
  const allowedKinds=accountOnly?(emailChangeEnabled?"'account_verify','password_reset','email_change_verify','email_change_notice'":"'account_verify','password_reset'"):(emailChangeEnabled?"'account_verify','password_reset','guest_order_access','order_placed','email_change_verify','email_change_notice'":"'account_verify','password_reset','guest_order_access','order_placed'");
  return `WITH candidate AS (
  SELECT id,${effectivePriority} AS priority FROM commerce.email_outbox
  WHERE store_id = $1::uuid AND status = 'pending' AND event_kind IN (${allowedKinds})
  ORDER BY ${effectivePriority}, created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
), budget AS (
  INSERT INTO commerce.email_daily_budget(store_id,budget_day,attempts,order_attempts)
  SELECT $1::uuid,(clock_timestamp() AT TIME ZONE 'UTC')::date,1,CASE WHEN candidate.priority=1 THEN 1 ELSE 0 END FROM candidate
  ON CONFLICT(store_id,budget_day) DO UPDATE SET
    attempts=commerce.email_daily_budget.attempts+1,
    order_attempts=commerce.email_daily_budget.order_attempts+EXCLUDED.order_attempts
  WHERE commerce.email_daily_budget.attempts<240 AND (EXCLUDED.order_attempts=0 OR commerce.email_daily_budget.order_attempts<160)
  RETURNING store_id
)
UPDATE commerce.email_outbox AS event
SET status = 'claimed', attempt_count = 1, claim_token = gen_random_uuid(), claimed_at = clock_timestamp()
FROM candidate,budget WHERE event.id = candidate.id AND event.store_id = budget.store_id AND event.store_id = $1::uuid AND event.status = 'pending'
RETURNING event.id, event.store_id, event.event_kind, event.aggregate_id, event.event_version, event.claim_token, candidate.priority`;
};
export const claimEmailSql=makeClaimEmailSql(false);
export const claimEmailChangeEnabledSql=makeClaimEmailSql(true);
export const claimAccountEmailSql=makeClaimEmailSql(true,true);
const claimCoreAccountEmailSql=makeClaimEmailSql(false,true);

export const finishEmailSql = `WITH finished AS (
 UPDATE commerce.email_outbox
 SET status = $4, resolved_at = clock_timestamp(), provider_message_id = $5, failure_code = $6
 WHERE store_id = $1::uuid AND id = $2::uuid AND claim_token = $3::uuid AND status = 'claimed'
   AND ($4 <> 'accepted' OR message_prepared_at IS NOT NULL)
 RETURNING id,store_id,event_kind,aggregate_id,message_prepared_at
), customer_delivery AS (
 UPDATE commerce.customer_email_challenges AS challenge
 SET delivery_state = CASE WHEN $4='accepted' THEN 'accepted' ELSE 'unavailable' END,
   provider_message_id = CASE WHEN $4='accepted' THEN $5 ELSE NULL END
 FROM finished WHERE finished.event_kind IN ('account_verify','password_reset')
   AND challenge.store_id=finished.store_id AND challenge.id=finished.aggregate_id
   AND challenge.delivery_state='sending' AND $4 IN ('accepted','blocked')
   AND finished.message_prepared_at IS NOT NULL AND challenge.send_started_at=finished.message_prepared_at
 RETURNING challenge.id
), guest_delivery AS (
 UPDATE commerce.guest_order_email_challenges AS challenge
 SET delivery_state = CASE WHEN $4='accepted' THEN 'accepted' ELSE 'unavailable' END,
   provider_message_id = CASE WHEN $4='accepted' THEN $5 ELSE NULL END
 FROM finished WHERE finished.event_kind='guest_order_access'
   AND challenge.store_id=finished.store_id AND challenge.id=finished.aggregate_id
   AND challenge.delivery_state='sending' AND $4 IN ('accepted','blocked')
   AND finished.message_prepared_at IS NOT NULL AND challenge.send_started_at=finished.message_prepared_at
 RETURNING challenge.id
) SELECT id FROM finished`;

// Account-only preview never claims or finishes guest tracking or order messages.
export const finishAccountEmailSql=finishEmailSql.split(", guest_delivery AS (")[0]!
  .replace("AND ($4 <> 'accepted'", "AND event_kind IN ('account_verify','password_reset','email_change_verify','email_change_notice')\n   AND ($4 <> 'accepted'")+" SELECT id FROM finished";
/** Store-scoped production persistence contract. Requires reviewed commerce grants and an autocommit executor. */
export const createEmailOutboxRepository = (db: QueryExecutor, storeId: string, options:{emailChangeEnabled?:boolean;accountOnly?:boolean}={}): EmailOutboxRepository => {
  if (!isUuid(storeId)) throw new Error("Invalid outbox store configuration");
  const finish = async (id: string, token: string, status: "accepted" | "uncertain" | "blocked", messageId: string | null, failure: string | null): Promise<void> => {
    if (!isUuid(id) || !isUuid(token)) throw new Error("Invalid outbox claim identity");
    const result = await db.query<{id:string}>(options.accountOnly?finishAccountEmailSql:finishEmailSql, [storeId,id,token,status,messageId,failure]);
    if (result.rows.length !== 1 || result.rows[0]?.id.toLowerCase() !== id.toLowerCase()) throw new Error("Outbox claim is no longer current");
  };
  return {
    async claimNext(): Promise<ClaimedEmail | null> {
      const sql=options.accountOnly?(options.emailChangeEnabled?claimAccountEmailSql:claimCoreAccountEmailSql):(options.emailChangeEnabled?claimEmailChangeEnabledSql:claimEmailSql);
      const result = await db.query<Record<string, unknown>>(sql,[storeId]);
      if (!result.rows.length) return null;
      const row = result.rows[0]!;
      const kind = row.event_kind as TransactionalEmailKind;
      if (result.rows.length !== 1 || !isUuid(row.id) || !isUuid(row.store_id) || row.store_id.toLowerCase() !== storeId.toLowerCase() ||
          !isUuid(row.aggregate_id) || !isUuid(row.claim_token) || !(options.accountOnly?(options.emailChangeEnabled?extendedAccountKinds:accountKinds):(options.emailChangeEnabled?extendedKinds:kinds)).has(kind) || typeof row.event_version !== "number" || !Number.isSafeInteger(row.event_version) || row.event_version < 1 ||
          row.priority !== (kind === "order_placed" ? 1 : 0)) throw new Error("Invalid outbox claim result");
      return Object.freeze({ id:row.id, storeId:row.store_id, kind, aggregateId:row.aggregate_id, eventVersion:row.event_version, claimToken:row.claim_token, priority:kind === "order_placed" ? "order" : "account" });
    },
    async markAccepted(id,token,messageId) {
      if (typeof messageId !== "string" || !messageId.trim() || messageId.length > 512 || /[\u0000-\u001f]/.test(messageId)) throw new Error("Invalid provider message ID");
      await finish(id,token,"accepted",messageId,null);
    },
    async markUncertain(id,token) { await finish(id,token,"uncertain",null,null); },
    async markBlocked(id,token,reason) {
      if (!["NOT_CONFIGURED","INVALID_MESSAGE","RESOLUTION_FAILED"].includes(reason)) throw new Error("Invalid outbox failure code");
      await finish(id,token,"blocked",null,reason);
    },
  };
};

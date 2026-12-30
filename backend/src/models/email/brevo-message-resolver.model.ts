/**
 * Every message is resolved from a store-scoped, still-current outbox claim.
 * The outbox preparation marker is written once, with the challenge hash (when
 * applicable), in the same statement. Never return raw tokens from SQL.
 *
 * Parameters: configured store, claim ID, claim token, event kind, aggregate ID,
 * event version, then token hash and lifetime minutes for challenge messages.
 */
const fencedClaim = `fenced_claim AS MATERIALIZED (
  SELECT e.id, e.store_id, e.event_kind, e.aggregate_id
  FROM commerce.email_outbox AS e
  WHERE e.store_id = $1::uuid AND e.id = $2::uuid
    AND e.claim_token = $3::uuid AND e.event_kind = $4::text
    AND e.aggregate_id = $5::uuid AND e.event_version = $6::integer
    AND e.status = 'claimed' AND e.attempt_count = 1
    AND e.message_prepared_at IS NULL
  FOR UPDATE OF e
)`;

const prepareChallengeHeader = `UPDATE commerce.email_outbox AS e
SET message_prepared_at = prepared.send_started_at
FROM prepared
WHERE e.id = prepared.outbox_id AND e.store_id = $1::uuid
  AND e.status = 'claimed' AND e.claim_token = $3::uuid
  AND e.message_prepared_at IS NULL
RETURNING prepared.email_snapshot AS recipient_email, prepared.locale`;

export const prepareCustomerEmailChallengeSql = `WITH ${fencedClaim},
locked_account AS MATERIALIZED (
  SELECT customer.id AS customer_id, customer.email, challenge.id, challenge.store_id, claim.id AS outbox_id, claim.event_kind
  FROM fenced_claim AS claim
  JOIN commerce.customer_email_challenges AS challenge
    ON challenge.id = claim.aggregate_id AND challenge.store_id = claim.store_id
  JOIN commerce.customers AS customer
    ON customer.id = challenge.customer_id AND customer.store_id = challenge.store_id
  WHERE claim.event_kind IN ('account_verify', 'password_reset')
    AND customer.disabled_at IS NULL AND customer.email = challenge.email_snapshot
    AND ((claim.event_kind = 'account_verify' AND challenge.purpose = 'verify_email' AND customer.email_verified_at IS NULL)
      OR (claim.event_kind = 'password_reset' AND challenge.purpose = 'reset_password'))
  FOR UPDATE OF customer
), eligible AS MATERIALIZED (
  SELECT challenge.id, challenge.store_id, locked_account.outbox_id
  FROM locked_account
  JOIN commerce.customer_email_challenges AS challenge
    ON challenge.id = locked_account.id AND challenge.store_id = locked_account.store_id
    AND challenge.customer_id = locked_account.customer_id AND challenge.email_snapshot = locked_account.email
  WHERE challenge.delivery_state = 'pending' AND challenge.token_hash IS NULL AND challenge.consumed_at IS NULL
    AND ((locked_account.event_kind = 'account_verify' AND challenge.purpose = 'verify_email')
      OR (locked_account.event_kind = 'password_reset' AND challenge.purpose = 'reset_password'))
  FOR UPDATE OF challenge
), preparation AS MATERIALIZED (
  SELECT eligible.*, clock_timestamp() AS send_at FROM eligible
), prepared AS (
  UPDATE commerce.customer_email_challenges AS challenge
  SET delivery_state = 'sending', token_hash = $7::text,
    send_started_at = preparation.send_at,
    expires_at = preparation.send_at + $8::integer * interval '1 minute'
  FROM preparation
  WHERE challenge.id = preparation.id AND challenge.store_id = preparation.store_id
    AND challenge.delivery_state = 'pending' AND challenge.token_hash IS NULL
    AND challenge.consumed_at IS NULL
  RETURNING preparation.outbox_id, challenge.email_snapshot, challenge.locale, challenge.send_started_at
)
${prepareChallengeHeader}`;

export const prepareGuestOrderEmailChallengeSql = `WITH ${fencedClaim},
eligible AS MATERIALIZED (
  SELECT challenge.id, challenge.store_id, claim.id AS outbox_id
  FROM fenced_claim AS claim
  JOIN commerce.guest_order_email_challenges AS challenge
    ON challenge.id = claim.aggregate_id AND challenge.store_id = claim.store_id
  JOIN commerce.orders AS customer_order
    ON customer_order.id = challenge.order_id AND customer_order.store_id = challenge.store_id
  WHERE claim.event_kind = 'guest_order_access'
    AND challenge.delivery_state = 'pending' AND challenge.token_hash IS NULL
    AND challenge.consumed_at IS NULL AND customer_order.customer_account_id IS NULL
    AND challenge.email_snapshot = lower(btrim(customer_order.customer_email))
  FOR UPDATE OF challenge
), preparation AS MATERIALIZED (
  SELECT eligible.*, clock_timestamp() AS send_at FROM eligible
), prepared AS (
  UPDATE commerce.guest_order_email_challenges AS challenge
  SET delivery_state = 'sending', token_hash = $7::text,
    send_started_at = preparation.send_at,
    expires_at = preparation.send_at + $8::integer * interval '1 minute'
  FROM preparation
  WHERE challenge.id = preparation.id AND challenge.store_id = preparation.store_id
    AND challenge.delivery_state = 'pending' AND challenge.token_hash IS NULL
    AND challenge.consumed_at IS NULL
  RETURNING preparation.outbox_id, challenge.email_snapshot, challenge.locale, challenge.send_started_at
)
${prepareChallengeHeader}`;

/** Receipt uses the original immutable DZD/order reference snapshots and the
 * stored locale. No private order details or alternate recipient from the caller.
 * The initial-order template says confirmation is still pending, so a later
 * status blocks a stale initial notification. Order rows need only SELECT. */
export const prepareOrderPlacedEmailSql = `WITH ${fencedClaim},
eligible AS MATERIALIZED (
  SELECT claim.id AS outbox_id, lower(btrim(customer_order.customer_email)) AS recipient_email,
    customer_order.locale, customer_order.public_code AS order_reference,
    customer_order.total_minor::text AS total_minor
  FROM fenced_claim AS claim
  JOIN commerce.orders AS customer_order
    ON customer_order.id = claim.aggregate_id AND customer_order.store_id = claim.store_id
  WHERE claim.event_kind = 'order_placed' AND customer_order.currency = 'DZD'
    AND customer_order.status = 'pending_confirmation'
    AND (customer_order.customer_account_id IS NULL OR EXISTS (
      SELECT 1 FROM commerce.customers AS customer
      WHERE customer.id = customer_order.customer_account_id AND customer.store_id = customer_order.store_id
        AND customer.email = lower(btrim(customer_order.customer_email))
        AND customer.disabled_at IS NULL AND customer.email_verified_at IS NOT NULL
      FOR UPDATE OF customer
    ))
)
UPDATE commerce.email_outbox AS e SET message_prepared_at = clock_timestamp()
FROM eligible
WHERE e.id = eligible.outbox_id AND e.store_id = $1::uuid
  AND e.status = 'claimed' AND e.claim_token = $3::uuid
  AND e.message_prepared_at IS NULL
RETURNING eligible.recipient_email, eligible.locale, eligible.order_reference, eligible.total_minor`;

export type PreparedChallengeEmailRow = { recipient_email: string; locale: string };
export type PreparedOrderPlacedEmailRow = PreparedChallengeEmailRow & { order_reference: string; total_minor: string };

import type { TransactionalQueryExecutor } from "./database.model.js";
import type { SupportedLocale } from "./locale.model.js";
import type { OrderStatus } from "./order.model.js";
import type { GuestCheckoutSession } from "./identity/guest-order-access.model.js";

/** Customer-facing snapshots only. Money and quantity are exact bigint text. */
export type OrderReadSummary = Readonly<{
  order_id: string;
  reference: string;
  status: OrderStatus;
  delivery_service: "home" | "pickup";
  currency: "DZD";
  merchandise_subtotal_minor: string;
  discount_minor: string;
  delivery_fee_minor: string;
  total_minor: string;
  created_at: string;
  updated_at: string;
}>;

export type OrderReadItem = Readonly<{
  id: string;
  product_id: string;
  variant_id: string;
  product_name: string;
  variant_label: string;
  quantity: string;
  unit_price_minor: string;
  gross_amount_minor: string;
  allocated_discount_minor: string;
  net_amount_minor: string;
}>;

export type OrderReadDetail = OrderReadSummary & Readonly<{ items: readonly OrderReadItem[] }>;

type OrderSummaryRow = Omit<OrderReadSummary, "created_at" | "updated_at"> & { created_at: Date | string; updated_at: Date | string };
type OrderDetailRow = OrderSummaryRow & { items: unknown };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const tokenHashPattern = /^[0-9a-f]{64}$/;
const statuses = new Set<OrderStatus>(["pending_confirmation", "confirmed", "refused", "preparing", "dispatched", "delivered", "canceled", "delivery_failed", "returned"]);
const metadataText = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= 2048 && !/[\u0000-\u001f]/.test(value);
const bigintText = (value: unknown): value is string => typeof value === "string" && /^(?:0|[1-9]\d{0,18})$/.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n;
const validTime = (value: unknown): string => {
  if (typeof value !== "string" && !(value instanceof Date)) throw new Error("Invalid stored order data");
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) throw new Error("Invalid stored order data");
  return time.toISOString();
};

const mapSummary = (row: OrderSummaryRow): OrderReadSummary => {
  if (!uuid.test(row.order_id) || !metadataText(row.reference) || !statuses.has(row.status) ||
    !["home", "pickup"].includes(row.delivery_service) || row.currency !== "DZD" ||
    !bigintText(row.merchandise_subtotal_minor) || !bigintText(row.discount_minor) ||
    !bigintText(row.delivery_fee_minor) || !bigintText(row.total_minor)) throw new Error("Invalid stored order data");
  const subtotal = BigInt(row.merchandise_subtotal_minor), discount = BigInt(row.discount_minor), fee = BigInt(row.delivery_fee_minor);
  if (discount > subtotal || subtotal - discount + fee !== BigInt(row.total_minor)) throw new Error("Invalid stored order total");
  return {
    order_id: row.order_id, reference: row.reference, status: row.status, delivery_service: row.delivery_service, currency: row.currency,
    merchandise_subtotal_minor: row.merchandise_subtotal_minor, discount_minor: row.discount_minor,
    delivery_fee_minor: row.delivery_fee_minor, total_minor: row.total_minor,
    created_at: validTime(row.created_at), updated_at: validTime(row.updated_at),
  };
};

const mapItem = (unknownRow: unknown): OrderReadItem => {
  if (!unknownRow || typeof unknownRow !== "object" || Array.isArray(unknownRow)) throw new Error("Invalid stored order item");
  const row = unknownRow as OrderReadItem;
  if (!uuid.test(row.id) || !uuid.test(row.product_id) || !uuid.test(row.variant_id) || !metadataText(row.product_name) || !metadataText(row.variant_label) ||
    !bigintText(row.quantity) || !bigintText(row.unit_price_minor) || !bigintText(row.gross_amount_minor) ||
    !bigintText(row.allocated_discount_minor) || !bigintText(row.net_amount_minor)) throw new Error("Invalid stored order item");
  if (BigInt(row.quantity) <= 0n || BigInt(row.quantity) * BigInt(row.unit_price_minor) !== BigInt(row.gross_amount_minor) ||
    BigInt(row.allocated_discount_minor) > BigInt(row.gross_amount_minor) || BigInt(row.gross_amount_minor) - BigInt(row.allocated_discount_minor) !== BigInt(row.net_amount_minor)) {
    throw new Error("Invalid stored order item amounts");
  }
  // Allowlist every field (never spread an untrusted database/provider row).
  return { id: row.id, product_id: row.product_id, variant_id: row.variant_id, product_name: row.product_name,
    variant_label: row.variant_label, quantity: row.quantity, unit_price_minor: row.unit_price_minor, gross_amount_minor: row.gross_amount_minor,
    allocated_discount_minor: row.allocated_discount_minor, net_amount_minor: row.net_amount_minor };
};

const mapDetail = (row: OrderDetailRow): OrderReadDetail => {
  if (!Array.isArray(row.items)) throw new Error("Invalid stored order items");
  return { ...mapSummary(row), items: row.items.map(mapItem) };
};

const orderColumns = `o.id AS order_id,o.public_code AS reference,o.status,o.delivery_service,o.currency,
  o.merchandise_subtotal_minor::text AS merchandise_subtotal_minor,o.merchandise_discount_minor::text AS discount_minor,
  o.delivery_fee_minor::text AS delivery_fee_minor,o.total_minor::text AS total_minor,o.created_at,o.updated_at`;

const account = `authenticated AS MATERIALIZED (
  SELECT c.id FROM commerce.customer_sessions AS s
  JOIN commerce.customers AS c ON c.id = s.customer_id AND c.store_id = s.store_id
  WHERE s.store_id = $1::uuid AND s.token_hash = $2::text AND s.revoked_at IS NULL
    AND s.created_at <= statement_timestamp() AND s.expires_at > statement_timestamp()
    AND c.disabled_at IS NULL AND c.email_verified_at IS NOT NULL
)`;

const orderItems = `COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'id',i.id,'product_id',i.product_id,'variant_id',i.variant_id,'product_name',i.product_name_snapshot,
    'variant_label',i.variant_label_snapshot,'quantity',i.quantity::text,'unit_price_minor',i.unit_price_minor::text,
    'gross_amount_minor',i.gross_amount_minor::text,'allocated_discount_minor',i.allocated_discount_minor::text,
    'net_amount_minor',i.net_amount_minor::text) ORDER BY i.created_at,i.id)
  FROM commerce.order_items AS i WHERE i.store_id=o.store_id AND i.order_id=o.id),'[]'::jsonb) AS items`;

// An authenticated account with zero orders yields one row (order_id NULL),
// while an expired/revoked/absent account session yields zero rows.
export const listCustomerOrdersSql = `WITH ${account}
SELECT ${orderColumns} FROM authenticated AS a
LEFT JOIN LATERAL (
  SELECT own.id,own.public_code,own.status,own.delivery_service,own.currency,
    own.merchandise_subtotal_minor,own.merchandise_discount_minor,own.delivery_fee_minor,own.total_minor,own.created_at,own.updated_at
  FROM commerce.orders AS own
  WHERE own.store_id=$1::uuid AND own.customer_account_id=a.id
  ORDER BY own.created_at DESC,own.id DESC LIMIT $3::integer OFFSET $4::integer
) AS o ON TRUE
ORDER BY o.created_at DESC,o.id DESC`;

export const getCustomerOrderSql = `WITH ${account}
SELECT ${orderColumns},${orderItems}
FROM commerce.orders AS o JOIN authenticated AS a ON a.id=o.customer_account_id
WHERE o.store_id=$1::uuid AND o.id=$3::uuid`;

export const getGuestOrderSql = `SELECT ${orderColumns},${orderItems}
FROM commerce.orders AS o JOIN commerce.guest_order_access_grants AS g
  ON g.store_id=o.store_id AND g.order_id=o.id
WHERE o.store_id=$1::uuid AND o.id=$3::uuid AND o.customer_account_id IS NULL
  AND g.token_hash=$2::text AND g.email_snapshot=lower(btrim(o.customer_email))
  AND g.revoked_at IS NULL AND g.verified_at<=statement_timestamp() AND g.expires_at>statement_timestamp()
  AND g.expires_at<=g.verified_at+interval '15 minutes'`;

export const redeemGuestTrackingSql = `WITH eligible AS MATERIALIZED (
  SELECT c.id,c.store_id,c.order_id,c.email_snapshot
  FROM commerce.guest_order_email_challenges AS c JOIN commerce.orders AS o
    ON o.id=c.order_id AND o.store_id=c.store_id
  WHERE c.store_id=$1::uuid AND c.id=$2::uuid AND c.token_hash=$3::text
    AND c.consumed_at IS NULL AND c.delivery_state IN ('sending','accepted') AND c.expires_at>clock_timestamp()
    AND o.customer_account_id IS NULL AND c.email_snapshot=lower(btrim(o.customer_email))
  FOR UPDATE OF c
), consumed AS (
  UPDATE commerce.guest_order_email_challenges AS c SET consumed_at=clock_timestamp()
  FROM eligible WHERE c.store_id=eligible.store_id AND c.id=eligible.id AND c.order_id=eligible.order_id
    AND c.email_snapshot=eligible.email_snapshot AND c.token_hash=$3::text AND c.consumed_at IS NULL
    AND c.delivery_state IN ('sending','accepted') AND c.expires_at>clock_timestamp()
  RETURNING c.store_id,c.order_id,c.email_snapshot,c.consumed_at
)
INSERT INTO commerce.guest_order_access_grants(store_id,order_id,email_snapshot,token_hash,verified_at,expires_at)
SELECT store_id,order_id,email_snapshot,$4::text,consumed_at,consumed_at+interval '15 minutes' FROM consumed
RETURNING id,order_id,expires_at`;

/** Restricted commerce-role repository. No database grants on Trackiha required. */
export const createOrderReadRepository = (db: TransactionalQueryExecutor, configuredStoreId: string) => {
  if (!uuid.test(configuredStoreId)) throw new Error("Invalid order store configuration");
  const storeId = configuredStoreId.toLowerCase();

  return {
    async createGuestCheckoutSession(tokenHash: string): Promise<{ id: string; expiresAt: string }> {
      if (!tokenHashPattern.test(tokenHash)) throw new Error("Invalid checkout session digest");
      const result = await db.query<{ id: string; expires_at: Date | string }>(`INSERT INTO commerce.guest_checkout_sessions(store_id,token_hash,created_at,expires_at)
        VALUES($1::uuid,$2,statement_timestamp(),statement_timestamp()+interval '24 hours') RETURNING id,expires_at`, [storeId,tokenHash]);
      const row = result.rows[0];
      if (result.rows.length !== 1 || !row || !uuid.test(row.id)) throw new Error("Could not issue checkout session");
      return { id: row.id, expiresAt: validTime(row.expires_at) };
    },

    async findCheckoutSession(tokenHash: string): Promise<GuestCheckoutSession | null> {
      if (!tokenHashPattern.test(tokenHash)) return null;
      const result = await db.query<{ id: string; store_id: string; token_hash: string; expires_at: string | Date }>(`SELECT id,store_id,token_hash,expires_at
        FROM commerce.guest_checkout_sessions WHERE store_id=$1::uuid AND token_hash=$2
          AND revoked_at IS NULL AND created_at<=statement_timestamp() AND expires_at>statement_timestamp()`, [storeId,tokenHash]);
      if (result.rows.length === 0) return null;
      const row = result.rows[0]!;
      if (result.rows.length !== 1 || !uuid.test(row.id) || row.store_id !== storeId || row.token_hash !== tokenHash) throw new Error("Invalid checkout session result");
      return { id:row.id,storeId,tokenHash,expiresAt:validTime(row.expires_at),revokedAt:null };
    },

    /** Unknown code/email and throttled exact matches have identical results.
     * Serialize by recipient, not only by order, so multiple orders cannot be
     * used to evade the DB-side generation limit. */
    async enqueueGuestTracking(reference: string, email: string, locale: SupportedLocale): Promise<void> {
      await db.transaction(async (tx) => {
        const result = await tx.query<{ id: string }>(`SELECT id FROM commerce.orders
          WHERE store_id=$1::uuid AND public_code=$2 AND lower(btrim(customer_email))=$3 AND customer_account_id IS NULL`, [storeId,reference,email]);
        if (result.rows.length === 0) return;
        if (result.rows.length !== 1 || !uuid.test(result.rows[0]!.id)) throw new Error("Invalid private order match");
        const orderId = result.rows[0]!.id;
        // The xact lock uses a namespaced deterministic advisory value; a hash
        // collision can only serialize unrelated recipients (never authorize).
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text,0))", [`commerce:guest-tracking:${storeId}:${email}`]);
        const limit = await tx.query<{ allowed: boolean }>(`SELECT NOT EXISTS (
          SELECT 1 FROM commerce.guest_order_email_challenges WHERE store_id=$1::uuid AND email_snapshot=$2
            AND created_at>clock_timestamp()-interval '60 seconds'
        ) AND (SELECT count(*) FROM commerce.guest_order_email_challenges WHERE store_id=$1::uuid AND email_snapshot=$2
            AND created_at>clock_timestamp()-interval '1 hour')<5 AS allowed`, [storeId,email]);
        if (limit.rows.length !== 1 || typeof limit.rows[0]?.allowed !== "boolean") throw new Error("Guest tracking limit unavailable");
        if (!limit.rows[0].allowed) return;
        const challenge = await tx.query<{ id: string }>(`INSERT INTO commerce.guest_order_email_challenges(store_id,order_id,email_snapshot,locale)
          VALUES($1::uuid,$2::uuid,$3,$4) RETURNING id`, [storeId,orderId,email,locale]);
        const challengeId = challenge.rows[0]?.id;
        if (challenge.rows.length !== 1 || !challengeId || !uuid.test(challengeId)) throw new Error("Could not create guest challenge");
        await tx.query(`INSERT INTO commerce.email_outbox(store_id,event_kind,aggregate_id,event_version)
          VALUES($1::uuid,'guest_order_access',$2::uuid,1)`, [storeId,challengeId]);
      });
    },

    async redeemGuestTracking(challengeId: string, challengeHash: string, grantHash: string): Promise<{ orderId: string; expiresAt: string } | null> {
      if (!uuid.test(challengeId) || !tokenHashPattern.test(challengeHash) || !tokenHashPattern.test(grantHash) || challengeHash === grantHash) return null;
      const result = await db.query<{ id: string; order_id: string; expires_at: string | Date }>(redeemGuestTrackingSql,[storeId,challengeId,challengeHash,grantHash]);
      if (result.rows.length === 0) return null;
      const row = result.rows[0]!;
      if (result.rows.length !== 1 || !uuid.test(row.id) || !uuid.test(row.order_id)) throw new Error("Invalid guest access grant result");
      return { orderId:row.order_id,expiresAt:validTime(row.expires_at) };
    },

    async listCustomerOrders(sessionHash: string, limit: number, offset: number): Promise<readonly OrderReadSummary[] | null> {
      if (!tokenHashPattern.test(sessionHash)) return null;
      if (!Number.isSafeInteger(limit) || limit<1 || limit>51 || !Number.isSafeInteger(offset) || offset<0 || offset>10_000) throw new Error("Invalid order pagination");
      const result = await db.query<OrderSummaryRow | { order_id:null }>(listCustomerOrdersSql,[storeId,sessionHash,limit,offset]);
      if (result.rows.length===0) return null;
      if (result.rows.length===1 && result.rows[0]?.order_id===null) return [];
      return result.rows.map((row) => {
        if (row.order_id===null) throw new Error("Invalid order history result");
        return mapSummary(row);
      });
    },

    async getCustomerOrder(sessionHash: string,orderId: string): Promise<OrderReadDetail | null> {
      if (!tokenHashPattern.test(sessionHash) || !uuid.test(orderId)) return null;
      const result = await db.query<OrderDetailRow>(getCustomerOrderSql,[storeId,sessionHash,orderId]);
      if (result.rows.length===0) return null;
      if (result.rows.length!==1) throw new Error("Invalid customer order result");
      return mapDetail(result.rows[0]!);
    },

    async getGuestOrder(grantHash: string,orderId: string): Promise<OrderReadDetail | null> {
      if (!tokenHashPattern.test(grantHash) || !uuid.test(orderId)) return null;
      const result = await db.query<OrderDetailRow>(getGuestOrderSql,[storeId,grantHash,orderId]);
      if (result.rows.length===0) return null;
      if (result.rows.length!==1) throw new Error("Invalid guest order result");
      return mapDetail(result.rows[0]!);
    },
  };
};

export type PersistentOrderReadRepository = ReturnType<typeof createOrderReadRepository>;

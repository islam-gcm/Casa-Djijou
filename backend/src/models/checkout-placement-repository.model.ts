import { randomBytes } from "node:crypto";
import type { QueryExecutor } from "./catalog/trackiha-source.model.js";
import type { TransactionalQueryExecutor } from "./database.model.js";
import type { CheckoutPlacementRepository, CheckoutPlacementTransaction, CheckoutRejection, LockedPromotion, PendingOrderRecord, PendingOrderWrite, TrustedSellableLine } from "./checkout-placement.model.js";
import type { YalidineFeeQuote } from "./checkout-quote.model.js";
import type { SupportedLocale } from "./locale.model.js";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const hash = /^[a-f0-9]{64}$/;
const isUuid = (value: unknown): value is string => typeof value === "string" && uuid.test(value);
const exactMinor = (value: unknown): number | null => {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const amount = BigInt(value);
  return amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : null;
};

export class CheckoutPersistenceRejected extends Error {
  constructor(readonly reason: CheckoutRejection) {
    super("Checkout persistence precondition changed");
    this.name = "CheckoutPersistenceRejected";
  }
}

/** The source loader must read authoritative Trackiha identities, current prices,
 * and reservation-aware stock. Only a trusted implementation may be injected.
 * No Trackiha public schema grants or write operations are introduced here.
 */
export type CheckoutTrustedSourceLoader = (tx: QueryExecutor, storeId: string, variantIds: readonly string[], locale: SupportedLocale) => Promise<readonly TrustedSellableLine[]>;

type QuoteRow = {
  id: string; location_dataset_version_id: string;
  origin_wilaya_id: string; destination_wilaya_id: string; destination_commune_id: string;
  destination_wilaya_name: string; destination_commune_name: string;
  service: "home" | "pickup"; pickup_center_id: string | null; pickup_center_name: string | null; pickup_center_address: string | null;
  fee_minor: string; observed_at: Date | string; expires_at: Date | string;
};
type MetaRow = { id: string; product_id: string; source_product_id: string; source_barcode: string; product_name: string; option_labels: (string | null)[] };
type PromotionRow = { id: string; code: string; starts_at: Date | string; ends_at: Date | string; discount_kind: "fixed_dzd" | "percentage";
  fixed_amount_minor: string | null; percentage_basis_points: number | null; total_usage_limit: number };

const validText = (v: unknown, limit = 256): v is string => typeof v === "string" && v.length > 0 && v.length <= limit && v === v.trim() && !/[\u0000-\u001f]/.test(v);
const timestamp = (v: Date | string) => new Date(v).toISOString();

/** Scoped quote is a persisted server record, never a customer-supplied fee. */
const verifiedQuoteSql = `SELECT q.id,q.location_dataset_version_id,q.origin_wilaya_id,q.destination_wilaya_id,q.destination_commune_id,
  q.destination_wilaya_name,q.destination_commune_name,q.service,q.pickup_center_id::text,q.pickup_center_name,q.pickup_center_address,
  q.fee_minor::text,q.observed_at,q.expires_at
  FROM commerce.delivery_quotes q
  JOIN commerce.location_dataset_versions d ON d.store_id=q.store_id AND d.id=q.location_dataset_version_id
  JOIN commerce.wilayas ow ON ow.store_id=q.store_id AND ow.dataset_version_id=d.id AND ow.id=q.origin_wilaya_id
  JOIN commerce.wilayas dw ON dw.store_id=q.store_id AND dw.dataset_version_id=d.id AND dw.id=q.destination_wilaya_id
  JOIN commerce.communes dc ON dc.store_id=q.store_id AND dc.dataset_version_id=d.id AND dc.wilaya_id=dw.id AND dc.id=q.destination_commune_id
  WHERE q.store_id=$1::uuid AND q.scope_key=$2 AND q.id=$3::uuid
    AND q.observed_at<=clock_timestamp() AND q.expires_at>clock_timestamp()
    AND d.status='verified' AND d.effective_from <= timezone('Africa/Algiers',clock_timestamp())::date
    AND (d.effective_until IS NULL OR d.effective_until > timezone('Africa/Algiers',clock_timestamp())::date)
    AND ow.valid_from <= timezone('Africa/Algiers',clock_timestamp())::date AND (ow.valid_until IS NULL OR ow.valid_until > timezone('Africa/Algiers',clock_timestamp())::date)
    AND dw.valid_from <= timezone('Africa/Algiers',clock_timestamp())::date AND (dw.valid_until IS NULL OR dw.valid_until > timezone('Africa/Algiers',clock_timestamp())::date)
    AND dc.valid_from <= timezone('Africa/Algiers',clock_timestamp())::date AND (dc.valid_until IS NULL OR dc.valid_until > timezone('Africa/Algiers',clock_timestamp())::date)`;

const quoteFromRow = (row: QuoteRow, servicePoint: string | undefined): YalidineFeeQuote | null => {
  const feeMinor = exactMinor(row.fee_minor);
  if (feeMinor === null || !isUuid(row.id) || !isUuid(row.location_dataset_version_id) || !isUuid(row.origin_wilaya_id) ||
      !isUuid(row.destination_wilaya_id) || !isUuid(row.destination_commune_id) || !validText(row.destination_wilaya_name) ||
      !validText(row.destination_commune_name) || (row.service !== "home" && row.service !== "pickup")) return null;
  if (row.service === "pickup" ? row.pickup_center_id !== servicePoint || !row.pickup_center_id ||
      !/^\d+$/.test(row.pickup_center_id) || !validText(row.pickup_center_name) || !validText(row.pickup_center_address,512)
    : servicePoint !== undefined || row.pickup_center_id !== null || row.pickup_center_name !== null || row.pickup_center_address !== null) return null;
  const fetchedAt = timestamp(row.observed_at), expiresAt = timestamp(row.expires_at);
  return { source: "yalidine", feeMinor, fetchedAt, expiresAt, originWilayaId: row.origin_wilaya_id,
    destinationWilayaId: row.destination_wilaya_id, destinationCommuneId: row.destination_commune_id, service: row.service };
};

const sellableMetaSql = `SELECT v.id,v.product_id,v.source_product_id,v.source_barcode,t.name AS product_name,
  COALESCE((SELECT jsonb_agg(CASE WHEN ov.active THEN ot.label ELSE NULL END ORDER BY ov.sort_order,ov.id)
    FROM commerce.variant_option_values vo JOIN commerce.option_values ov ON ov.store_id=vo.store_id AND ov.id=vo.option_value_id
    LEFT JOIN commerce.option_value_translations ot ON ot.store_id=ov.store_id AND ot.option_value_id=ov.id AND ot.locale=$3
    WHERE vo.store_id=v.source_store_id AND vo.variant_id=v.id),'[]'::jsonb) AS option_labels
  FROM commerce.product_variants v
  JOIN commerce.products p ON p.store_id=v.source_store_id AND p.id=v.product_id AND p.status='published'
  JOIN commerce.product_translations t ON t.store_id=p.store_id AND t.product_id=p.id AND t.locale=$3
  WHERE v.source_store_id=$1::uuid AND v.id=ANY($2::uuid[]) AND v.active`;

/** Requires a real READ COMMITTED PostgreSQL transaction on one connection.
 * Per-key advisory locks serialize first placement + retry, even before an order
 * exists. The promo row lock serializes permanent-redemption capacity checks.
 */
export const createCheckoutPlacementRepository = (db: TransactionalQueryExecutor, configuredStoreId: string,
  loadTrustedSellableLines: CheckoutTrustedSourceLoader, options:{reviewedPreview?:true}={}): CheckoutPlacementRepository => {
  if (!isUuid(configuredStoreId)) throw new Error("Invalid checkout store configuration");
  const storeId = configuredStoreId.toLowerCase();
  const exactStore = (value: string): void => { if (value.toLowerCase() !== storeId) throw new CheckoutPersistenceRejected("INVALID_INPUT"); };

  return {
    ...(options.reviewedPreview?{previewRequired:true as const}:{}),
    transaction: work => db.transaction(async (tx) => {
      if(options.reviewedPreview)await tx.query("SET LOCAL lock_timeout='750ms'",[]);
      let lockedKey: {scope:string; key:string} | null = null;
      let lockedPromotion: LockedPromotion | null = null;
      const readQuote = async (scope: string, reference: string, servicePoint?: string): Promise<{row:QuoteRow;quote:YalidineFeeQuote} | null> => {
        if (!hash.test(scope) || !isUuid(reference)) return null;
        const { rows } = await tx.query<QuoteRow>(verifiedQuoteSql,[storeId,scope,reference]);
        if (rows.length !== 1) return null;
        const row = rows[0]!, quote = quoteFromRow(row,servicePoint);
        return quote ? {row,quote} : null;
      };

      const transaction: CheckoutPlacementTransaction = {
        ...(options.reviewedPreview?{
          async authorizeActor(actor) {
            exactStore(actor.storeId);
            if(!isUuid(actor.serverSubject)||!actor.sessionTokenHash||!hash.test(actor.sessionTokenHash))return false;
            if(actor.kind==="account") {
              // Same account-before-session lock order as credential rotation. No Trackiha locks.
              const account=await tx.query<{id:string}>(`SELECT id FROM commerce.customers WHERE store_id=$1::uuid AND id=$2::uuid AND email_verified_at IS NOT NULL AND disabled_at IS NULL FOR UPDATE`,[storeId,actor.serverSubject]);
              if(account.rows.length!==1)return false;
              const session=await tx.query<{id:string}>(`SELECT id FROM commerce.customer_sessions WHERE store_id=$1::uuid AND customer_id=$2::uuid AND token_hash=$3 AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE`,[storeId,actor.serverSubject,actor.sessionTokenHash]);
              return session.rows.length===1;
            }
            const session=await tx.query<{id:string}>(`SELECT id FROM commerce.guest_checkout_sessions WHERE store_id=$1::uuid AND id=$2::uuid AND token_hash=$3 AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE`,[storeId,actor.serverSubject,actor.sessionTokenHash]);
            return session.rows.length===1;
          },
          async createPreview(scope,quoteReference,evidenceHash,expiresAt) {
            if(!lockedKey||lockedKey.scope!==scope||!hash.test(evidenceHash)||!isUuid(quoteReference))throw new CheckoutPersistenceRejected("INVALID_INPUT");
            const {rows}=await tx.query<{id:string;expires_at:Date|string}>("SELECT * FROM commerce.create_checkout_preview($1::uuid,$2,$3::uuid,$4,$5::timestamptz)",[storeId,scope,quoteReference,evidenceHash,expiresAt]);
            if(rows.length!==1)throw new CheckoutPersistenceRejected("PREVIEW_UNAVAILABLE");
            return {id:rows[0]!.id,expiresAt:timestamp(rows[0]!.expires_at)};
          },
          async lockPreview(scope,previewId,quoteReference) {
            if(!lockedKey||lockedKey.scope!==scope||!isUuid(previewId)||!isUuid(quoteReference))return null;
            const {rows}=await tx.query<{evidence_hash:string;expired:boolean;consumed:boolean}>("SELECT * FROM commerce.lock_checkout_preview($1::uuid,$2,$3::uuid,$4::uuid)",[storeId,scope,previewId,quoteReference]);
            return rows.length===1?{evidenceHash:rows[0]!.evidence_hash,expired:rows[0]!.expired,consumed:rows[0]!.consumed}:null;
          },
          async consumePreview(scope,previewId,orderId) {
            if(!lockedKey||lockedKey.scope!==scope)throw new CheckoutPersistenceRejected("PREVIEW_UNAVAILABLE");
            const {rows}=await tx.query<{ok:boolean}>("SELECT commerce.consume_checkout_preview($1::uuid,$2,$3::uuid,$4::uuid) AS ok",[storeId,scope,previewId,orderId]).catch((error:unknown)=>{
              if(typeof error==="object"&&error!==null&&"constraint" in error&&["checkout_preview_quote_consumed_once","checkout_preview_order_consumed_once"].includes(String(error.constraint)))throw new CheckoutPersistenceRejected("PREVIEW_CONSUMED");
              throw error;
            });
            if(rows.length!==1||rows[0]?.ok!==true)throw new CheckoutPersistenceRejected("PREVIEW_EXPIRED");
          },
        } satisfies Pick<CheckoutPlacementTransaction,"authorizeActor"|"createPreview"|"lockPreview"|"consumePreview">:{}),
        async lockIdempotency(scopeKey,keyHash) {
          if (!hash.test(scopeKey) || !hash.test(keyHash) || lockedKey !== null) throw new Error("Invalid checkout lock identity");
          await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))`,[`casa-checkout:${storeId}:${scopeKey}`,keyHash]);
          lockedKey = {scope:scopeKey,key:keyHash};
        },
        async findExisting(requestStore,scope,key) {
          exactStore(requestStore);
          if (!lockedKey || lockedKey.scope !== scope || lockedKey.key !== key) throw new Error("Checkout scope not locked");
          const { rows } = await tx.query<{id:string;public_code:string;request_fingerprint:string}>(`SELECT id,public_code,request_fingerprint
            FROM commerce.orders WHERE store_id=$1::uuid AND idempotency_scope_key=$2 AND idempotency_key_hash=$3`,[storeId,scope,key]);
          if (!rows.length) return null;
          const order = rows[0]!;
          // This is the original placement acknowledgement, not a current order-status lookup.
          return {id:order.id,publicCode:order.public_code,requestFingerprint:order.request_fingerprint,status:"pending_confirmation"};
        },
        async loadSellableLines(requestStore,variantIds,locale) {
          exactStore(requestStore);
          if (!variantIds.length || variantIds.length>100 || variantIds.some(id=>!isUuid(id)) || !["fr","ar","en"].includes(locale)) return [];
          if(options.reviewedPreview)return loadTrustedSellableLines(tx,storeId,variantIds,locale);
          const { rows } = await tx.query<MetaRow>(sellableMetaSql,[storeId,[...variantIds],locale]);
          if (rows.length !== variantIds.length) return [];
          const source = await loadTrustedSellableLines(tx,storeId,variantIds,locale);
          if (source.length !== variantIds.length) return [];
          return rows.flatMap(meta => {
            const matched = source.filter(line => line.variantId === meta.id);
            const row = matched[0];
            if (matched.length !== 1 || !row || row.productId !== meta.product_id || row.sourceProductId !== meta.source_product_id ||
              row.sourceBarcode !== meta.source_barcode || !row.active || !validText(meta.product_name) || !Array.isArray(meta.option_labels) ||
              meta.option_labels.some(label=>!validText(label))) return [];
            const variantLabel = meta.option_labels.length ? meta.option_labels.join(" / ") : meta.product_name;
            return validText(variantLabel) ? [{...row, productName:meta.product_name, variantLabel}] : [];
          });
        },
        async loadVerifiedDeliveryQuote(requestStore,scope,reference,servicePoint) {
          exactStore(requestStore);
          if (!lockedKey || lockedKey.scope !== scope) throw new Error("Checkout scope not locked");
          return (await readQuote(scope,reference,servicePoint))?.quote ?? null;
        },
        async loadPromotionForUpdate(requestStore,code) {
          exactStore(requestStore);
          const { rows } = await tx.query<PromotionRow>(`SELECT id,code,starts_at,ends_at,discount_kind,fixed_amount_minor::text,
            percentage_basis_points,total_usage_limit FROM commerce.promotions WHERE store_id=$1::uuid AND lower(code)=lower($2)
            AND active AND starts_at<=clock_timestamp() AND ends_at>clock_timestamp() FOR UPDATE`,[storeId,code]);
          if (rows.length!==1) return null;
          const promo=rows[0]!;
          const eligibility=await tx.query<{product_id:string}>(`SELECT product_id FROM commerce.promotion_eligible_products
            WHERE store_id=$1::uuid AND promotion_id=$2::uuid ORDER BY product_id`,[storeId,promo.id]);
          const redemption=await tx.query<{total:string}>(`SELECT count(*)::text AS total FROM commerce.promotion_redemptions
            WHERE store_id=$1::uuid AND promotion_id=$2::uuid`,[storeId,promo.id]);
          const totalUsage=exactMinor(redemption.rows[0]?.total);
          const fixed=exactMinor(promo.fixed_amount_minor);
          const discount = promo.discount_kind === "fixed_dzd" && fixed !== null && fixed > 0
            ? {kind:"fixed" as const,amountMinor:fixed}
            : promo.discount_kind === "percentage" && Number.isInteger(promo.percentage_basis_points) &&
              promo.percentage_basis_points!>0 && promo.percentage_basis_points!<=10000
              ? {kind:"percentage" as const,basisPoints:promo.percentage_basis_points!} : null;
          if (totalUsage===null || !discount || !Number.isSafeInteger(promo.total_usage_limit) || promo.total_usage_limit<1) return null;
          lockedPromotion={id:promo.id,totalUsage,promotion:{code:promo.code,startsAt:timestamp(promo.starts_at),endsAt:timestamp(promo.ends_at),
            eligibleProductIds:eligibility.rows.map(row=>row.product_id),discount,totalUsageLimit:promo.total_usage_limit}};
          return lockedPromotion;
        },
        async insertPending(write: PendingOrderWrite): Promise<PendingOrderRecord> {
          exactStore(write.storeId);
          if(options.reviewedPreview){const gate=await tx.query<{ready:boolean}>("SELECT commerce.checkout_integration_ready($1::uuid) AS ready",[storeId]);if(gate.rows.length!==1||gate.rows[0]?.ready!==true)throw new CheckoutPersistenceRejected("CHECKOUT_UNAVAILABLE");}
          if (!lockedKey || lockedKey.scope!==write.scopeKey || lockedKey.key!==write.idempotencyKeyHash || !hash.test(write.requestFingerprint)) throw new Error("Checkout write scope not locked");
          if (write.customerAccountId !== null) {
            if (!isUuid(write.customerAccountId)) throw new CheckoutPersistenceRejected("INVALID_INPUT");
            const account=await tx.query<{id:string}>(`SELECT id FROM commerce.customers WHERE store_id=$1::uuid AND id=$2::uuid
              AND email=$3 AND email_verified_at IS NOT NULL AND disabled_at IS NULL FOR UPDATE`,[storeId,write.customerAccountId,write.customer.email]);
            if (account.rows.length!==1) throw new CheckoutPersistenceRejected("INVALID_INPUT");
          }
          const snapshot=write.snapshot;
          if (write.promotionId!==null) {
            if (!lockedPromotion || lockedPromotion.id!==write.promotionId || lockedPromotion.promotion.code!==write.promotionCode ||
              lockedPromotion.totalUsage>=lockedPromotion.promotion.totalUsageLimit) throw new CheckoutPersistenceRejected("PRICING_CHANGED");
            const stillValid=await tx.query<{id:string}>(`SELECT id FROM commerce.promotions WHERE store_id=$1::uuid AND id=$2::uuid
              AND active AND starts_at<=clock_timestamp() AND ends_at>clock_timestamp()`,[storeId,write.promotionId]);
            if (stillValid.rows.length!==1) throw new CheckoutPersistenceRejected("PRICING_CHANGED");
          } else if (write.promotionCode!==null || snapshot.discountMinor!==0) throw new CheckoutPersistenceRejected("PRICING_CHANGED");

          const current=await readQuote(write.scopeKey,write.delivery.quoteReference,write.address.servicePoint);
          if (!current || current.quote.service!==snapshot.deliveryService || current.quote.originWilayaId!==snapshot.originWilayaId ||
            current.quote.destinationWilayaId!==snapshot.destinationWilayaId || current.quote.destinationCommuneId!==snapshot.destinationCommuneId ||
            current.quote.feeMinor!==snapshot.deliveryFeeMinor || current.quote.fetchedAt!==snapshot.carrier.fetchedAt || current.quote.expiresAt!==snapshot.carrier.expiresAt) throw new CheckoutPersistenceRejected("QUOTE_UNAVAILABLE");
          const q=current.row;
          const publicCode=`CD-${randomBytes(12).toString("hex").toUpperCase()}`;
          const order=await tx.query<{id:string}>(`INSERT INTO commerce.orders(store_id,public_code,idempotency_scope_key,customer_account_id,
            customer_email,customer_name,customer_phone,locale,merchandise_subtotal_minor,merchandise_discount_minor,delivery_fee_minor,tax_minor,total_minor,
            promotion_id,promo_code_snapshot,idempotency_key_hash,request_fingerprint,delivery_service,location_dataset_version_id,
            origin_wilaya_id,destination_wilaya_id,destination_commune_id,delivery_quote_reference,delivery_quote_observed_at,delivery_quote_valid_until)
            VALUES($1::uuid,$2,$3,$4::uuid,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::uuid,$15,$16,$17,$18,$19::uuid,$20::uuid,$21::uuid,$22::uuid,$23,$24::timestamptz,$25::timestamptz)
            RETURNING id`,[storeId,publicCode,write.scopeKey,write.customerAccountId,write.customer.email,write.customer.name,write.customer.phone,
            write.locale,snapshot.merchandiseSubtotalMinor,snapshot.discountMinor,snapshot.deliveryFeeMinor,snapshot.taxMinor,snapshot.totalMinor,
            write.promotionId,write.promotionCode,write.idempotencyKeyHash,write.requestFingerprint,snapshot.deliveryService,q.location_dataset_version_id,
            snapshot.originWilayaId,snapshot.destinationWilayaId,snapshot.destinationCommuneId,q.id,current.quote.fetchedAt,current.quote.expiresAt]).catch((error:unknown)=>{
              // The quote can expire between the final read and actual INSERT.
              // Let the transaction roll back, then expose only the safe reason.
              if (typeof error==="object" && error!==null && "constraint" in error && error.constraint==="orders_quote_evidence_check") {
                throw new CheckoutPersistenceRejected("QUOTE_UNAVAILABLE");
              }
              throw error;
            });
          const orderId=order.rows[0]?.id;
          if (!orderId) throw new Error("Pending checkout was not inserted");
          const pickupSnapshot=q.service==="pickup" ? `${q.pickup_center_id} — ${q.pickup_center_name}, ${q.pickup_center_address}` : null;
          await tx.query(`INSERT INTO commerce.order_addresses(store_id,order_id,delivery_service,recipient_name,recipient_phone,wilaya_name_snapshot,
            commune_name_snapshot,street_address,additional_details,service_point_snapshot) VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9,$10)`,
            [storeId,orderId,q.service,write.customer.name,write.customer.phone,q.destination_wilaya_name,q.destination_commune_name,
              q.service==="home" ? write.address.streetAddress ?? null : null,write.address.details ?? null,pickupSnapshot]);
          const trusted=new Map(write.lines.map(line=>[line.variantId,line]));
          if (trusted.size!==snapshot.lines.length) throw new CheckoutPersistenceRejected("CATALOG_CHANGED");
          for (const line of snapshot.lines) {
            const source=trusted.get(line.variantId);
            if (!source || line.productId!==source.productId || line.unitPriceMinor!==source.unitPriceMinor) throw new CheckoutPersistenceRejected("CATALOG_CHANGED");
            await tx.query(`INSERT INTO commerce.order_items(store_id,order_id,product_id,variant_id,source_product_id,product_name_snapshot,
              variant_label_snapshot,source_barcode_snapshot,quantity,unit_price_minor,gross_amount_minor,allocated_discount_minor,net_amount_minor,base_unit_price_minor,automatic_sale_id,automatic_unit_discount_minor)
              VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::uuid,$16)`,[storeId,orderId,line.productId,line.variantId,
              source.sourceProductId,source.productName,source.variantLabel,source.sourceBarcode,line.quantity,line.unitPriceMinor,line.lineTotalMinor,
              line.allocatedDiscountMinor,line.netLineMinor,source.baseUnitPriceMinor??source.unitPriceMinor,source.automaticSaleId??null,source.automaticUnitDiscountMinor??0]);
          }
          if (write.promotionId!==null) await tx.query(`INSERT INTO commerce.promotion_redemptions(store_id,promotion_id,order_id)
            VALUES($1::uuid,$2::uuid,$3::uuid)`,[storeId,write.promotionId,orderId]);
          await tx.query(`INSERT INTO commerce.order_events(store_id,order_id,event_type,to_status,actor_kind,actor_reference)
            VALUES($1::uuid,$2::uuid,'placed','pending_confirmation','customer',$3)`,[storeId,orderId,write.scopeKey]);
          await tx.query(`INSERT INTO commerce.email_outbox(store_id,event_kind,aggregate_id,event_version) VALUES($1::uuid,'order_placed',$2::uuid,1)`,[storeId,orderId]);
          return {id:orderId,publicCode,status:"pending_confirmation",requestFingerprint:write.requestFingerprint};
        },
      };
      return work(transaction);
    }),
  };
};

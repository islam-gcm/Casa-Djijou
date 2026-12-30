import { createHmac, timingSafeEqual } from "node:crypto";
import type { CheckoutActor, CheckoutPlacementRepository, CheckoutPlacementRequest, PlacementResult } from "../models/checkout-placement.model.js";
import { calculateCheckoutCommercialPricing, validateCheckoutSellableLines } from "./checkout-commercial-pricing.service.js";
import { isValidUtcTimestamp } from "./utc-timestamp.service.js";
import { normalizeCustomerEmail } from "./identity/customer-email.service.js";
import { supportedLocales } from "../models/locale.model.js";
import { CheckoutPersistenceRejected } from "../models/checkout-placement-repository.model.js";
import { fingerprintCheckoutPreviewEvidence } from "./checkout-preview-evidence.service.js";
import { normalizeCheckoutMobile,normalizeCheckoutRecipientName,validCheckoutStreetAddress } from "./checkout-carrier-compatibility.service.js";

const validText = (value: unknown, max = 256): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max && value === value.trim() && !/[\u0000-\u001f]/.test(value);
const validId = (value: unknown): value is string => validText(value, 128);
const validStoreId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export const checkoutScopeKey=(secret:string,actor:CheckoutActor):string=>createHmac("sha256",secret).update("scope").update("\0").update(`${actor.storeId}:${actor.kind}:${actor.serverSubject}`).digest("hex");

/** Checkout's transaction boundary. No caller may supply a price, stock claim,
 * promotion usage, quote fee, verified identity or source product ID.
 */
export const placePendingOrder = async (
  repository: CheckoutPlacementRepository,
  actor: CheckoutActor,
  request: CheckoutPlacementRequest,
  secret: string,
  now: string,
): Promise<PlacementResult> => {
  const name=normalizeCheckoutRecipientName(request?.customer?.name),phone=normalizeCheckoutMobile(request?.customer?.phone);
  if (!validText(secret, 512) || secret.length < 32 || !isValidUtcTimestamp(now) ||
      !actor || (actor.kind !== "account" && actor.kind !== "guest_session") ||
      !validStoreId(actor.storeId) || !validId(actor.serverSubject) || (actor.kind==="account"&&!validStoreId(actor.serverSubject)) ||
      !request || !validText(request.idempotencyKey, 128) || request.idempotencyKey.length < 16 ||
      !supportedLocales.includes(request.locale) ||
      !Array.isArray(request.lines) || request.lines.length === 0 || request.lines.length > 100 ||
      request.lines.some((line) => !line || !validId(line.variantId) || !Number.isSafeInteger(line.quantity) || line.quantity < 1) ||
      new Set(request.lines.map((line) => line.variantId)).size !== request.lines.length ||
      (request.promoCode !== undefined && (typeof request.promoCode!=="string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(request.promoCode))) ||
      !request.delivery || !validId(request.delivery.originWilayaId) || !validId(request.delivery.destinationWilayaId) ||
      !validId(request.delivery.destinationCommuneId) || !validId(request.delivery.quoteReference) ||
      (request.delivery.service !== "home" && request.delivery.service !== "pickup") ||
      !request.customer || !name || !normalizeCustomerEmail(request.customer.email) || !phone ||
      !request.address || (request.delivery.service === "home" && (!validCheckoutStreetAddress(request.address.streetAddress)||request.address.servicePoint!==undefined)) ||
      (request.delivery.service === "pickup" && (!validText(request.address.servicePoint, 256)||request.address.streetAddress!==undefined)) ||
      (request.address.details !== undefined && !validText(request.address.details, 512))) {
    return { status: "rejected", reason: "INVALID_INPUT" };
  }
  const sortedLines = [...request.lines].sort((a, b) => a.variantId.localeCompare(b.variantId));
  if(repository.previewRequired&&!validStoreId(request.previewId))return {status:"rejected",reason:"PREVIEW_REQUIRED"};
  const promoCode = request.promoCode?.toUpperCase();
  const customer = { name, phone, email: normalizeCustomerEmail(request.customer.email)! };
  const canonical = JSON.stringify({
    ...(repository.previewRequired?{previewId:request.previewId}:{}),
    locale:request.locale,lines: sortedLines.map((line) => [line.variantId, line.quantity]), promoCode: promoCode ?? null,
    delivery: [request.delivery.service, request.delivery.originWilayaId, request.delivery.destinationWilayaId,
      request.delivery.destinationCommuneId, request.delivery.quoteReference],
    customer: [customer.name, customer.email, customer.phone],
    address: [request.address.streetAddress ?? null, request.address.servicePoint ?? null, request.address.details ?? null],
  });
  const hmac = (domain: string, value: string): string => createHmac("sha256", secret).update(domain).update("\0").update(value).digest("hex");
  const scopeKey = checkoutScopeKey(secret,actor);
  const keyHash = hmac("idempotency", request.idempotencyKey);
  const fingerprint = hmac("checkout-request", canonical);

  try{return await repository.transaction(async (tx): Promise<PlacementResult> => {
    await tx.lockIdempotency(scopeKey, keyHash);
    if(repository.previewRequired&&(!tx.authorizeActor||!await tx.authorizeActor(actor)))return {status:"rejected",reason:"CHECKOUT_SESSION_REQUIRED"};
    const existing = await tx.findExisting(actor.storeId, scopeKey, keyHash);
    if (existing) return existing.requestFingerprint === fingerprint
      ? { status: "replayed", order: existing }
      : { status: "rejected", reason: "IDEMPOTENCY_CONFLICT" };

    const preview=repository.previewRequired?await tx.lockPreview?.(scopeKey,request.previewId!,request.delivery.quoteReference):null;
    if(repository.previewRequired){
      if(!preview||!tx.consumePreview)return {status:"rejected",reason:"PREVIEW_UNAVAILABLE"};
      if(preview.consumed)return {status:"rejected",reason:"PREVIEW_CONSUMED"};
      if(preview.expired)return {status:"rejected",reason:"PREVIEW_EXPIRED"};
    }
    // Lock promo capacity before the source statement. That statement is the commercial
    // observation point; no public table locks or provider calls are made.
    const lockedPromo=repository.previewRequired&&promoCode?await tx.loadPromotionForUpdate(actor.storeId,promoCode):null;
    if(repository.previewRequired&&promoCode&&!lockedPromo)return {status:"rejected",reason:"PRICING_CHANGED"};
    const rows = await tx.loadSellableLines(actor.storeId, sortedLines.map((line) => line.variantId),request.locale);
    const catalog = validateCheckoutSellableLines(sortedLines, rows);
    if (catalog.status !== "valid") return { status: "rejected", reason: repository.previewRequired?catalog.reason:"CATALOG_CHANGED" };

    const carrierQuote = await tx.loadVerifiedDeliveryQuote(actor.storeId, scopeKey, request.delivery.quoteReference,request.address.servicePoint);
    if (!carrierQuote) return { status: "rejected", reason: "QUOTE_UNAVAILABLE" };
    const promotion = repository.previewRequired?lockedPromo: promoCode ? await tx.loadPromotionForUpdate(actor.storeId, promoCode) : null;
    if (promoCode && !promotion) return { status: "rejected", reason: "PRICING_CHANGED" };
    const commercial = calculateCheckoutCommercialPricing({
      selections: sortedLines, rows, deliveryService: request.delivery.service,
      originWilayaId: request.delivery.originWilayaId, destinationWilayaId: request.delivery.destinationWilayaId,
      destinationCommuneId: request.delivery.destinationCommuneId, carrierQuote, now:repository.previewRequired?new Date().toISOString():now,
      ...(promoCode ? { promoCode } : {}), promotion,
    });
    if (commercial.status !== "priced") return { status: "rejected", reason: commercial.reason };
    if(repository.previewRequired){
      const computed=fingerprintCheckoutPreviewEvidence({snapshot:commercial.pricing.snapshot,lines:rows,scopeKey,locale:request.locale,quoteReference:request.delivery.quoteReference,
        ...(request.address.servicePoint===undefined?{}:{pickupCenterId:request.address.servicePoint}),...(promotion?{appliedPromoId:promotion.id,appliedPromoCode:promoCode!,promotion}:{}),secret});
      if(!computed||!preview||! /^[0-9a-f]{64}$/.test(preview.evidenceHash)||!timingSafeEqual(Buffer.from(computed,"hex"),Buffer.from(preview.evidenceHash,"hex")))return {status:"rejected",reason:"PRICING_CHANGED"};
      if(rows.some(row=>row.commercialValidUntil!==undefined&&Date.parse(row.commercialValidUntil)<=Date.now()))return {status:"rejected",reason:"PRICING_CHANGED"};
    }
    const order = await tx.insertPending({
      storeId: actor.storeId, scopeKey, idempotencyKeyHash: keyHash, requestFingerprint: fingerprint,
      locale:request.locale,customerAccountId:actor.kind==="account"?actor.serverSubject:null,
      customer, address: request.address, delivery: request.delivery,
      snapshot: commercial.pricing.snapshot, lines: sortedLines.map((line) => catalog.byId.get(line.variantId)!),
      promotionId: promotion?.id ?? null,
      promotionCode:promotion?promoCode??null:null,
    });
    if(repository.previewRequired){
      if(rows.some(row=>row.commercialValidUntil!==undefined&&Date.parse(row.commercialValidUntil)<=Date.now()))throw new CheckoutPersistenceRejected("PRICING_CHANGED");
      await tx.consumePreview!(scopeKey,request.previewId!,order.id);
    }
    return { status: "placed", order };
  });}catch(error){
    if(error instanceof CheckoutPersistenceRejected)return {status:"rejected",reason:error.reason};
    // The unique quote-consumption index can still be the final concurrency
    // arbiter. The transaction has rolled back (including order/outbox/promo),
    // so report a conflict instead of a misleading internal-server failure.
    if(repository.previewRequired&&typeof error==="object"&&error!==null&&"code" in error&&error.code==="23505"&&"constraint" in error&&error.constraint==="checkout_preview_quote_consumed_once")return {status:"rejected",reason:"PREVIEW_CONSUMED"};
    if(repository.previewRequired&&isCheckoutContention(error))return {status:"rejected",reason:"CHECKOUT_BUSY"};
    throw error;
  }
};

export const isCheckoutContention=(error:unknown):boolean=>typeof error==="object"&&error!==null&&"code" in error&&["55P03","40001","40P01","57014"].includes(String(error.code));

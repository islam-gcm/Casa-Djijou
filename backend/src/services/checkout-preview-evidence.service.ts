import { createHmac } from "node:crypto";
import type { CheckoutMoneySnapshot } from "../models/checkout-quote.model.js";
import type { LockedPromotion, TrustedSellableLine } from "../models/checkout-placement.model.js";
import type { SupportedLocale } from "../models/locale.model.js";
import { isValidUtcTimestamp } from "./utc-timestamp.service.js";
import { calculateCheckoutCommercialPricing } from "./checkout-commercial-pricing.service.js";

export type CheckoutPreviewEvidenceInput = Readonly<{
  snapshot: CheckoutMoneySnapshot;
  lines: readonly TrustedSellableLine[];
  scopeKey: string;
  locale: SupportedLocale;
  quoteReference: string;
  pickupCenterId?: string;
  appliedPromoId?: string;
  appliedPromoCode?: string;
  promotion?: LockedPromotion | null;
  secret: string;
}>;

const text = (v: unknown, max = 256): v is string => typeof v === "string" && v.length > 0 && v.length <= max && v === v.trim() && !/[\u0000-\u001f]/.test(v);
const minor = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const add = (values: readonly number[]): bigint => values.reduce((sum, n) => sum + BigInt(n), 0n);

/** Returns an opaque, domain-separated MAC for exact preview terms, or null on inconsistent evidence. */
export const fingerprintCheckoutPreviewEvidence = (input: CheckoutPreviewEvidenceInput): string | null => {
  if (!input || !input.snapshot || !Array.isArray(input.lines) || !Array.isArray(input.snapshot.lines) ||
      input.lines.length === 0 || input.lines.length > 100 || input.lines.length !== input.snapshot.lines.length ||
      !text(input.scopeKey, 128) || !/^[a-f0-9]{64}$/.test(input.scopeKey) || !text(input.secret, 512) || input.secret.length < 32 ||
      !["fr", "ar", "en"].includes(input.locale) || !text(input.quoteReference, 128)) return null;
  const s = input.snapshot;
  if (s.currency !== "DZD" || (s.deliveryService !== "home" && s.deliveryService !== "pickup") ||
      !text(s.originWilayaId) || !text(s.destinationWilayaId) || !text(s.destinationCommuneId) ||
      !minor(s.deliveryFeeMinor) || !minor(s.eligibleSubtotalMinor) || !minor(s.merchandiseSubtotalMinor) ||
      !minor(s.discountMinor) || s.taxMinor !== 0 || !minor(s.totalMinor) || !s.carrier || s.carrier.source !== "yalidine" ||
      !isValidUtcTimestamp(s.carrier.fetchedAt) || !isValidUtcTimestamp(s.carrier.expiresAt) || !isValidUtcTimestamp(s.quotedAt) ||
      Date.parse(s.carrier.fetchedAt) > Date.parse(s.quotedAt) || Date.parse(s.quotedAt) >= Date.parse(s.carrier.expiresAt) ||
      Date.parse(s.carrier.expiresAt) <= Date.parse(s.carrier.fetchedAt)) return null;
  if (s.deliveryService === "pickup" ? !text(input.pickupCenterId, 128) : input.pickupCenterId !== undefined) return null;

  const trustedByVariant = new Map<string, TrustedSellableLine>();
  const sourceIds = new Set<string>();
  for (const row of input.lines) {
    if (!row || !row.active || !text(row.variantId, 128) || !text(row.productId, 128) || !text(row.sourceProductId, 128) ||
        !text(row.sourceBarcode, 48) || !text(row.productName) || !text(row.variantLabel) || !minor(row.unitPriceMinor) || trustedByVariant.has(row.variantId) || sourceIds.has(row.sourceProductId)) return null;
    const base = row.baseUnitPriceMinor ?? row.unitPriceMinor;
    const auto = row.automaticUnitDiscountMinor ?? 0;
    if (!minor(base) || !minor(auto) || base !== row.unitPriceMinor + auto ||
        (row.automaticSaleId !== undefined && !text(row.automaticSaleId, 128)) ||
        (row.automaticSaleId === undefined && (base !== row.unitPriceMinor || auto !== 0))) return null;
    trustedByVariant.set(row.variantId, row);
    sourceIds.add(row.sourceProductId);
  }

  const seen = new Set<string>();
  const materialLines: unknown[] = [];
  let gross = 0n, allocated = 0n, net = 0n;
  for (const line of s.lines) {
    const row = line && trustedByVariant.get(line.variantId);
    if (!line || !row || seen.has(line.variantId) || line.productId !== row.productId ||
        !Number.isSafeInteger(line.quantity) || line.quantity < 1 || !minor(line.unitPriceMinor) || line.unitPriceMinor !== row.unitPriceMinor ||
        !minor(line.lineTotalMinor) || !minor(line.allocatedDiscountMinor) || !minor(line.netLineMinor) ||
        BigInt(line.quantity) * BigInt(line.unitPriceMinor) !== BigInt(line.lineTotalMinor) ||
        BigInt(line.lineTotalMinor) - BigInt(line.allocatedDiscountMinor) !== BigInt(line.netLineMinor)) return null;
    seen.add(line.variantId);
    gross += BigInt(line.lineTotalMinor); allocated += BigInt(line.allocatedDiscountMinor); net += BigInt(line.netLineMinor);
    materialLines.push([line.variantId, line.productId, row.sourceProductId, row.sourceBarcode, row.productName, row.variantLabel, line.quantity, line.unitPriceMinor,
      row.baseUnitPriceMinor ?? row.unitPriceMinor, row.automaticUnitDiscountMinor ?? 0, row.automaticSaleId ?? null,
      line.lineTotalMinor, line.allocatedDiscountMinor, line.netLineMinor]);
  }
  if (seen.size !== trustedByVariant.size || gross !== BigInt(s.merchandiseSubtotalMinor) || allocated !== BigInt(s.discountMinor) ||
      net + BigInt(s.deliveryFeeMinor) !== BigInt(s.totalMinor) ||
      s.eligibleSubtotalMinor > s.merchandiseSubtotalMinor ||
      (input.appliedPromoId === undefined && (input.appliedPromoCode !== undefined || input.promotion || s.discountMinor !== 0 || s.eligibleSubtotalMinor !== s.merchandiseSubtotalMinor))) return null;

  let promo: unknown = null;
  if (input.appliedPromoId !== undefined) {
    const p = input.promotion;
    if (!p || typeof p !== "object" || !p.promotion || typeof p.promotion !== "object" || !text(input.appliedPromoId, 128) ||
        !text(p.id, 128) || p.id !== input.appliedPromoId || !text(input.appliedPromoCode, 64) || !text(p.promotion.code, 64) ||
        p.promotion.code.toUpperCase() !== input.appliedPromoCode.toUpperCase() || !Array.isArray(p.promotion.eligibleProductIds) ||
        !Number.isSafeInteger(p.totalUsage) || p.totalUsage < 0 || !Number.isSafeInteger(p.promotion.totalUsageLimit) ||
        p.totalUsage >= p.promotion.totalUsageLimit || !isValidUtcTimestamp(p.promotion.startsAt) || !isValidUtcTimestamp(p.promotion.endsAt) ||
        Date.parse(p.promotion.startsAt) > Date.parse(s.quotedAt) || Date.parse(s.quotedAt) >= Date.parse(p.promotion.endsAt) ||
        Date.parse(p.promotion.endsAt) <= Date.parse(p.promotion.startsAt)) return null;
    const automaticProducts = new Set(input.lines.filter(row => row.automaticSaleId !== undefined).map(row => row.productId));
    const eligible = new Set(p.promotion.eligibleProductIds);
    const discount = p.promotion.discount;
    if (s.eligibleSubtotalMinor <= 0 || [...eligible].some(id => !text(id, 128)) || !discount ||
        (discount.kind === "fixed" ? !minor(discount.amountMinor) || discount.amountMinor === 0 :
          discount.kind === "percentage" ? !Number.isSafeInteger(discount.basisPoints) || discount.basisPoints < 1 || discount.basisPoints > 10000 : true) ||
        s.lines.some(l => l.allocatedDiscountMinor > 0 && (!eligible.has(l.productId) || automaticProducts.has(l.productId))) ||
        add(s.lines.filter(l => eligible.has(l.productId) && !automaticProducts.has(l.productId)).map(l => l.lineTotalMinor)) !== BigInt(s.eligibleSubtotalMinor)) return null;
    promo = [p.id, p.promotion.code.toUpperCase(), p.promotion.startsAt, p.promotion.endsAt,
      p.promotion.discount.kind === "fixed" ? ["fixed", p.promotion.discount.amountMinor] : ["percentage", p.promotion.discount.basisPoints],
      [...eligible].sort(), p.promotion.totalUsageLimit];
  }
  if (gross < allocated || (input.appliedPromoId !== undefined && input.appliedPromoCode === undefined)) return null;

  // Reuse the exact shared checkout rules, rather than treating an arithmetically
  // balanced but incorrectly allocated discount as valid evidence. The stock
  // quantity and remaining uses need only be sufficient; neither is part of
  // the material price hash. This is still not a reservation or a DB lock.
  const recalculated = calculateCheckoutCommercialPricing({
    selections: s.lines.map(({ variantId, quantity }) => ({ variantId, quantity })),
    rows: input.lines,
    deliveryService: s.deliveryService,
    originWilayaId: s.originWilayaId,
    destinationWilayaId: s.destinationWilayaId,
    destinationCommuneId: s.destinationCommuneId,
    carrierQuote: { ...s.carrier, feeMinor: s.deliveryFeeMinor, service: s.deliveryService,
      originWilayaId: s.originWilayaId, destinationWilayaId: s.destinationWilayaId,
      destinationCommuneId: s.destinationCommuneId },
    now: s.quotedAt,
    ...(input.appliedPromoCode === undefined ? {} : { promoCode: input.appliedPromoCode }),
    ...(input.promotion === undefined ? {} : { promotion: input.promotion }),
  });
  if (recalculated.status !== "priced") return null;
  const current = recalculated.pricing.snapshot;
  const currentLines = new Map(current.lines.map(line => [line.variantId, line]));
  if (current.eligibleSubtotalMinor !== s.eligibleSubtotalMinor || current.discountMinor !== s.discountMinor ||
      current.totalMinor !== s.totalMinor || s.lines.some(line => {
        const actual = currentLines.get(line.variantId);
        return !actual || actual.allocatedDiscountMinor !== line.allocatedDiscountMinor || actual.netLineMinor !== line.netLineMinor;
      })) return null;
  materialLines.sort((a, b) => { const x = String((a as unknown[])[0]), y = String((b as unknown[])[0]); return x < y ? -1 : x > y ? 1 : 0; });
  const canonical = JSON.stringify(["checkout-preview-evidence-v1", input.scopeKey, input.locale, materialLines, promo,
    s.currency, s.eligibleSubtotalMinor, s.merchandiseSubtotalMinor, s.discountMinor, s.taxMinor, s.totalMinor,
    s.deliveryService, s.originWilayaId, s.destinationWilayaId, s.destinationCommuneId, input.pickupCenterId ?? null,
    input.quoteReference, s.deliveryFeeMinor, s.carrier.source, s.carrier.fetchedAt, s.carrier.expiresAt]);
  return createHmac("sha256", input.secret).update("casa-djijou:checkout-preview-evidence\0").update(canonical).digest("hex");
};

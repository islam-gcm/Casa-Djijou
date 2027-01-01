import type { PromotionPricingInput, PromotionPricingResult } from "../models/promotion.model.js";
import { CUSTOMER_CASH_INCREMENT_MINOR } from "./customer-cash-pricing.service.js";
import { isValidUtcTimestamp } from "./utc-timestamp.service.js";

const isSafeNonnegativeInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const invalid = (): PromotionPricingResult => ({ valid: false, reason: "INVALID_INPUT" });

/** Pure quote calculation. Usage is only a preview snapshot; checkout redemption needs an atomic store operation. */
export const calculatePromotionPricing = (input: PromotionPricingInput): PromotionPricingResult => {
  if (!input || !Array.isArray(input.lines) || !Array.isArray(input.appliedCodes) ||
      !isSafeNonnegativeInteger(input.deliveryFeeMinor) || !isValidUtcTimestamp(input.now) ||
      !isSafeNonnegativeInteger(input.observedTotalUsage)) return invalid();
  if (input.appliedCodes.length > 1) return { valid: false, reason: "MULTIPLE_PROMOTION_CODES" };

  let merchandiseSubtotal = 0n;
  for (const line of input.lines) {
    if (!line || typeof line.productId !== "string" || line.productId.length === 0 ||
        !isSafeNonnegativeInteger(line.quantity) || line.quantity === 0 ||
        !isSafeNonnegativeInteger(line.unitPriceMinor) ||
        (input.roundCustomerMerchandise && BigInt(line.unitPriceMinor) % CUSTOMER_CASH_INCREMENT_MINOR !== 0n)) return invalid();
    merchandiseSubtotal += BigInt(line.quantity) * BigInt(line.unitPriceMinor);
    if (merchandiseSubtotal > BigInt(Number.MAX_SAFE_INTEGER)) return invalid();
  }

  let eligibleSubtotal = merchandiseSubtotal;
  let discount = 0n;
  const promotion = input.promotion;
  if (input.appliedCodes.length === 1) {
    if (!promotion || typeof input.appliedCodes[0] !== "string" ||
        typeof promotion.code !== "string" || promotion.code.length === 0 ||
        input.appliedCodes[0].toLowerCase() !== promotion.code.toLowerCase() ||
        !isValidUtcTimestamp(promotion.startsAt) || !isValidUtcTimestamp(promotion.endsAt) ||
        !Array.isArray(promotion.eligibleProductIds) ||
        !isSafeNonnegativeInteger(promotion.totalUsageLimit) || promotion.totalUsageLimit === 0) return invalid();

    const now = Date.parse(input.now);
    const start = Date.parse(promotion.startsAt);
    const end = Date.parse(promotion.endsAt);
    if (end <= start) return invalid();
    if (now < start) return { valid: false, reason: "PROMOTION_NOT_YET_VALID" };
    if (now > end) return { valid: false, reason: "PROMOTION_EXPIRED" };
    if (input.observedTotalUsage >= promotion.totalUsageLimit) {
      return { valid: false, reason: "PROMOTION_USAGE_LIMIT_REACHED" };
    }

    const eligible = new Set<string>();
    for (const id of promotion.eligibleProductIds) {
      if (typeof id !== "string" || id.length === 0) return invalid();
      eligible.add(id);
    }
    eligibleSubtotal = input.lines.reduce((sum, line) => eligible.has(line.productId)
      ? sum + BigInt(line.quantity) * BigInt(line.unitPriceMinor) : sum, 0n);

    if (promotion.discount?.kind === "fixed") {
      if (!isSafeNonnegativeInteger(promotion.discount.amountMinor) || promotion.discount.amountMinor === 0) return invalid();
      discount = BigInt(promotion.discount.amountMinor);
    } else if (promotion.discount?.kind === "percentage") {
      const bp = promotion.discount.basisPoints;
      if (!isSafeNonnegativeInteger(bp) || bp === 0 || bp > 10000) return invalid();
      // Half-up rounding to the nearest centime, with exact integer arithmetic.
      discount = (eligibleSubtotal * BigInt(bp) + 5000n) / 10000n;
    } else return invalid();
    if (discount > eligibleSubtotal) discount = eligibleSubtotal;
  }

  if (input.roundCustomerMerchandise) {
    // Rounded customer units make the undiscounted subtotal a cash multiple.
    // Reduce the coupon by its remainder rather than adding an unaccounted surcharge.
    if (merchandiseSubtotal % CUSTOMER_CASH_INCREMENT_MINOR !== 0n || BigInt(input.deliveryFeeMinor) % CUSTOMER_CASH_INCREMENT_MINOR !== 0n) return invalid();
    discount = discount / CUSTOMER_CASH_INCREMENT_MINOR * CUSTOMER_CASH_INCREMENT_MINOR;
  }
  const total = merchandiseSubtotal - discount + BigInt(input.deliveryFeeMinor);
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) return invalid();
  return {
    valid: true,
    eligibleSubtotalMinor: Number(eligibleSubtotal),
    merchandiseSubtotalMinor: Number(merchandiseSubtotal),
    discountMinor: Number(discount),
    deliveryFeeMinor: input.deliveryFeeMinor,
    taxMinor: 0,
    totalMinor: Number(total),
  };
};

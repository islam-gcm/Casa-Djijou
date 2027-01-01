import type { CheckoutQuoteInput, CheckoutQuoteResult } from "../models/checkout-quote.model.js";
import { CUSTOMER_CASH_INCREMENT_MINOR } from "./customer-cash-pricing.service.js";
import { calculatePromotionPricing } from "./promotion-pricing.service.js";
import { isValidUtcTimestamp } from "./utc-timestamp.service.js";

const safeNonnegative = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const safePositive = (value: unknown): value is number => safeNonnegative(value) && value > 0;
const locationId = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && value === value.trim();
/** Pure server-side quote composition. This performs no availability check, reservation, or persistence. */
export const assembleCheckoutQuote = (input: CheckoutQuoteInput): CheckoutQuoteResult => {
  if (!input || !Array.isArray(input.lines) || input.lines.length === 0 ||
      (input.deliveryService !== "home" && input.deliveryService !== "pickup") || !isValidUtcTimestamp(input.now) ||
      !locationId(input.originWilayaId) || !locationId(input.destinationWilayaId) || !locationId(input.destinationCommuneId) ||
      !Array.isArray(input.appliedCodes) || !safeNonnegative(input.observedTotalUsage)) {
    return { status: "unavailable", reason: "INVALID_INPUT" };
  }

  const seen = new Set<string>();
  const snapshotLines: { variantId: string; productId: string; quantity: number; unitPriceMinor: number; lineTotalMinor: number }[] = [];
  for (const line of input.lines) {
    if (!line || typeof line.variantId !== "string" || !line.variantId.trim() ||
        typeof line.productId !== "string" || !line.productId.trim() || seen.has(line.variantId) ||
        !safePositive(line.quantity) || !safeNonnegative(line.unitPriceMinor)) {
      return { status: "unavailable", reason: "INVALID_INPUT" };
    }
    seen.add(line.variantId);
    const lineTotal = BigInt(line.quantity) * BigInt(line.unitPriceMinor);
    if (lineTotal > BigInt(Number.MAX_SAFE_INTEGER)) return { status: "unavailable", reason: "INVALID_INPUT" };
    // Project only customer-facing quote fields; repository rows may carry private cost/supplier metadata.
    snapshotLines.push({
      variantId: line.variantId,
      productId: line.productId,
      quantity: line.quantity,
      unitPriceMinor: line.unitPriceMinor,
      lineTotalMinor: Number(lineTotal),
    });
  }

  const carrier = input.carrierQuote;
  if (!carrier || carrier.source !== "yalidine" || !safeNonnegative(carrier.feeMinor)) {
    return { status: "unavailable", reason: "DELIVERY_FEE_UNAVAILABLE" };
  }
  if (!isValidUtcTimestamp(carrier.fetchedAt) || !isValidUtcTimestamp(carrier.expiresAt) || !isValidUtcTimestamp(input.now) ||
      Date.parse(carrier.expiresAt) <= Date.parse(carrier.fetchedAt) || Date.parse(carrier.fetchedAt) > Date.parse(input.now) ||
      Date.parse(carrier.expiresAt) <= Date.parse(input.now)) {
    return { status: "unavailable", reason: "DELIVERY_FEE_STALE" };
  }
  if (carrier.service !== input.deliveryService) {
    return { status: "unavailable", reason: "DELIVERY_SERVICE_UNAVAILABLE" };
  }
  if (carrier.originWilayaId !== input.originWilayaId ||
      carrier.destinationWilayaId !== input.destinationWilayaId ||
      carrier.destinationCommuneId !== input.destinationCommuneId) {
    return { status: "unavailable", reason: "DELIVERY_ROUTE_MISMATCH" };
  }

  const pricing = calculatePromotionPricing({
    lines: input.lines.map(({ productId, quantity, unitPriceMinor }) => ({ productId, quantity, unitPriceMinor })),
    deliveryFeeMinor: carrier.feeMinor,
    ...(input.roundCustomerMerchandise ? {roundCustomerMerchandise:true} : {}),
    now: input.now,
    appliedCodes: input.appliedCodes,
    ...(input.promotion === undefined ? {} : { promotion: input.promotion }),
    observedTotalUsage: input.observedTotalUsage,
  });
  if (!pricing.valid) {
    return pricing.reason === "INVALID_INPUT" || pricing.reason === "MULTIPLE_PROMOTION_CODES"
      ? { status: "unavailable", reason: "INVALID_INPUT" }
      : { status: "changed", reason: "PRICING_CHANGED" };
  }

  // Allocate only an applied discount. The promotion object is not validated by
  // pricing when no code was applied, so do not inspect its eligibility then.
  // Stable variant IDs break equal-remainder ties independent of cart order.
  const eligibleIds = pricing.discountMinor > 0 ? new Set(input.promotion!.eligibleProductIds) : new Set<string>();
  const lineGross = snapshotLines.map((line) => BigInt(line.lineTotalMinor));
  const eligibleIndexes = snapshotLines.map((line, index) => eligibleIds.has(line.productId) ? index : -1).filter((index) => index >= 0);
  const eligibleGross = eligibleIndexes.reduce((sum, index) => sum + lineGross[index]!, 0n);
  const allocated = snapshotLines.map(() => 0n);
  if (pricing.discountMinor > 0 && eligibleGross > 0n) {
    // Allocate whole cash increments for new customer quotes, preserving
    // exact centime allocation for the existing generic accounting helper.
    const increment = input.roundCustomerMerchandise ? CUSTOMER_CASH_INCREMENT_MINOR : 1n;
    const discount = BigInt(pricing.discountMinor) / increment;
    const shares = eligibleIndexes.map((index) => {
      const product = discount * lineGross[index]!;
      const floor = product / eligibleGross;
      return { index, floor, remainder: product % eligibleGross };
    });
    let remaining = discount - shares.reduce((sum, share) => sum + share.floor, 0n);
    const byRemainder = [...shares].sort((a, b) => {
      if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
      const leftId = snapshotLines[a.index]!.variantId;
      const rightId = snapshotLines[b.index]!.variantId;
      return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
    });
    for (const share of shares) allocated[share.index] = share.floor * increment;
    for (const share of byRemainder) {
      if (remaining === 0n) break;
      allocated[share.index] = allocated[share.index]! + increment;
      remaining -= 1n;
    }
  }
  const allocatedTotal = allocated.reduce((sum, value) => sum + value, 0n);
  if (allocatedTotal !== BigInt(pricing.discountMinor) || allocated.some((amount, index) => amount > lineGross[index]!)) {
    return { status: "unavailable", reason: "INVALID_INPUT" };
  }

  const lines = Object.freeze(snapshotLines.map((line, index) => Object.freeze({
    ...line,
    allocatedDiscountMinor: Number(allocated[index]!),
    netLineMinor: Number(lineGross[index]! - allocated[index]!),
  })));
  const snapshot = Object.freeze({
    currency: "DZD" as const,
    lines,
    deliveryService: input.deliveryService,
    originWilayaId: input.originWilayaId,
    destinationWilayaId: input.destinationWilayaId,
    destinationCommuneId: input.destinationCommuneId,
    deliveryFeeMinor: pricing.deliveryFeeMinor,
    eligibleSubtotalMinor: pricing.eligibleSubtotalMinor,
    merchandiseSubtotalMinor: pricing.merchandiseSubtotalMinor,
    discountMinor: pricing.discountMinor,
    taxMinor: 0 as const,
    totalMinor: pricing.totalMinor,
    carrier: Object.freeze({ source: "yalidine" as const, fetchedAt: carrier.fetchedAt, expiresAt: carrier.expiresAt }),
    quotedAt: input.now,
  });
  return { status: "quoted", snapshot, stockReserved: false, availability: "not_claimed" };
};

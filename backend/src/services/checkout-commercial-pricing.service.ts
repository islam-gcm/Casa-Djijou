import type { LockedPromotion, TrustedSellableLine } from "../models/checkout-placement.model.js";
import type { CheckoutDeliveryService, CheckoutMoneySnapshot, YalidineFeeQuote } from "../models/checkout-quote.model.js";
import { ceilCustomerPriceMinor } from "./customer-cash-pricing.service.js";
import { assembleCheckoutQuote } from "./checkout-quote.service.js";
import { carrierCanRepresentPurchase } from "./checkout-carrier-compatibility.service.js";

export type CheckoutPricingSelection = Readonly<{ variantId: string; quantity: number }>;
export type CheckoutPricedLine = Readonly<{
  variantId: string; productId: string; quantity: number; baseUnitPriceMinor: number;
  automaticUnitDiscountMinor: number; unitPriceMinor: number; lineTotalMinor: number;
  automaticDiscountMinor: number; promotionDiscountMinor: number; netLineMinor: number;
}>;
export type CheckoutCommercialPricing = Readonly<{
  lines: readonly CheckoutPricedLine[]; baseSubtotalMinor: number; merchandiseSubtotalMinor: number; eligibleSubtotalMinor: number;
  automaticDiscountMinor: number; promotionDiscountMinor: number; deliveryFeeMinor: number;
  taxMinor: 0; totalMinor: number; snapshot: CheckoutMoneySnapshot;
}>;
export type CheckoutCommercialPricingResult =
  | { status: "priced"; pricing: CheckoutCommercialPricing }
  | { status: "rejected"; reason: "CATALOG_CHANGED" | "OUT_OF_STOCK" | "PRICING_CHANGED" | "QUOTE_UNAVAILABLE" | "INVALID_INPUT" };

const validText = (value: unknown, max = 256): value is string => typeof value === "string" && value.length > 0 && value.length <= max && value === value.trim() && !/[\u0000-\u001f]/.test(value);
const validStoreId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const enoughStock = (quantity: unknown, requested: number): boolean => {
  if (typeof quantity !== "string" || !/^\d{1,18}(?:\.\d{1,3})?$/.test(quantity)) return false;
  const [whole, fraction = ""] = quantity.split(".");
  return BigInt(whole!) * 1000n + BigInt(fraction.padEnd(3, "0")) >= BigInt(requested) * 1000n;
};

/** Validate repository data and requested quantities without side effects. */
export const validateCheckoutSellableLines = (selections: readonly CheckoutPricingSelection[], rows: readonly TrustedSellableLine[]) => {
  if (!Array.isArray(selections) || !Array.isArray(rows) || selections.length === 0 || selections.length > 100 || rows.length > 100 ||
      new Set(selections.map(line => line?.variantId)).size !== selections.length ||
      selections.some(line => !line || !validText(line.variantId, 128) || !Number.isSafeInteger(line.quantity) || line.quantity < 1)) {
    return { status: "rejected" as const, reason: "CATALOG_CHANGED" as const };
  }
  const byId = new Map<string, TrustedSellableLine>();
  const sourceIds = new Set<string>();
  for (const row of rows) {
    if (!row || row.active !== true || !validText(row.variantId, 128) || !validText(row.productId, 128) || !validText(row.sourceProductId, 128) ||
        !validText(row.sourceBarcode, 48) || !validText(row.productName) || !validText(row.variantLabel) ||
        !Number.isSafeInteger(row.unitPriceMinor) || row.unitPriceMinor < 0 || byId.has(row.variantId) || sourceIds.has(row.sourceProductId) ||
        (row.automaticSaleId !== undefined && (!validStoreId(row.automaticSaleId) || !Number.isSafeInteger(row.baseUnitPriceMinor) ||
          !Number.isSafeInteger(row.automaticUnitDiscountMinor) || row.automaticUnitDiscountMinor! < 0 || row.baseUnitPriceMinor !== row.unitPriceMinor + row.automaticUnitDiscountMinor!)) ||
        (row.automaticSaleId === undefined && ((row.automaticUnitDiscountMinor ?? 0) !== 0 || (row.baseUnitPriceMinor ?? row.unitPriceMinor) !== row.unitPriceMinor))) {
      return { status: "rejected" as const, reason: "CATALOG_CHANGED" as const };
    }
    byId.set(row.variantId, row); sourceIds.add(row.sourceProductId);
  }
  if (byId.size !== selections.length || selections.some(line => !byId.has(line.variantId)) ||
      rows.some(row=>typeof row.sellableQuantity!=="string"||!/^\d{1,18}(?:\.\d{1,3})?$/.test(row.sellableQuantity))) {
    return { status: "rejected" as const, reason: "CATALOG_CHANGED" as const };
  }
  if(selections.some(line=>!enoughStock(byId.get(line.variantId)!.sellableQuantity,line.quantity)))return {status:"rejected" as const,reason:"OUT_OF_STOCK" as const};
  return { status: "valid" as const, byId };
};

/** Pure commercial quote over already trusted catalog and carrier evidence. */
export const calculateCheckoutCommercialPricing = (input: {
  selections: readonly CheckoutPricingSelection[]; rows: readonly TrustedSellableLine[];
  deliveryService: CheckoutDeliveryService; originWilayaId: string; destinationWilayaId: string;
  destinationCommuneId: string; carrierQuote: YalidineFeeQuote | null; now: string;
  promoCode?: string; promotion?: LockedPromotion | null;
}): CheckoutCommercialPricingResult => {
  const validation = validateCheckoutSellableLines(input.selections, input.rows);
  if (validation.status !== "valid") return validation;
  const { byId } = validation;
  // Do not reprice an immutable delivery quote or a trusted unit at placement.
  // Older non-rounded quotes must be refreshed and accepted before checkout.
  if (input.rows.some(row => ceilCustomerPriceMinor(row.unitPriceMinor) !== row.unitPriceMinor ||
      ceilCustomerPriceMinor(row.baseUnitPriceMinor??row.unitPriceMinor) !== (row.baseUnitPriceMinor??row.unitPriceMinor)))
    return {status:"rejected",reason:"PRICING_CHANGED"};
  if (input.carrierQuote && ceilCustomerPriceMinor(input.carrierQuote.feeMinor) !== input.carrierQuote.feeMinor)
    return {status:"rejected",reason:"QUOTE_UNAVAILABLE"};
  const promoCode = input.promoCode;
  if (promoCode && !input.promotion) return { status: "rejected", reason: "PRICING_CHANGED" };
  if (promoCode && (!input.promotion || !input.promotion.promotion || !Array.isArray(input.promotion.promotion.eligibleProductIds) ||
      !Number.isSafeInteger(input.promotion.totalUsage) || input.promotion.totalUsage < 0)) return { status: "rejected", reason: "PRICING_CHANGED" };
  const automaticProducts = new Set(input.rows.filter(row => row.automaticSaleId !== undefined).map(row => row.productId));
  const promotion = input.promotion?.promotion;
  const eligiblePromotion = promotion ? { ...promotion, eligibleProductIds: promotion.eligibleProductIds.filter(id => !automaticProducts.has(id)) } : undefined;
  if (eligiblePromotion && !input.rows.some(row => eligiblePromotion.eligibleProductIds.includes(row.productId) && row.unitPriceMinor > 0)) {
    return { status: "rejected", reason: "PRICING_CHANGED" };
  }
  const quote = assembleCheckoutQuote({
    lines: input.selections.map(line => ({ variantId: line.variantId, productId: byId.get(line.variantId)!.productId, quantity: line.quantity, unitPriceMinor: byId.get(line.variantId)!.unitPriceMinor })),
    deliveryService: input.deliveryService, originWilayaId: input.originWilayaId,
    destinationWilayaId: input.destinationWilayaId, destinationCommuneId: input.destinationCommuneId,
    carrierQuote: input.carrierQuote, roundCustomerMerchandise:true, now: input.now, appliedCodes: promoCode ? [promoCode] : [],
    ...(eligiblePromotion ? { promotion: eligiblePromotion } : {}), observedTotalUsage: input.promotion?.totalUsage ?? 0,
  });
  if (quote.status !== "quoted") return { status: "rejected", reason: quote.reason === "PRICING_CHANGED" ? "PRICING_CHANGED" : "QUOTE_UNAVAILABLE" };
  const lines = quote.snapshot.lines.map(line => {
    const trusted = byId.get(line.variantId)!;
    const automaticUnitDiscountMinor = trusted.automaticUnitDiscountMinor ?? 0;
    const automaticDiscount = BigInt(automaticUnitDiscountMinor) * BigInt(line.quantity);
    const baseTotal = BigInt(trusted.baseUnitPriceMinor ?? trusted.unitPriceMinor) * BigInt(line.quantity);
    if (automaticDiscount > BigInt(Number.MAX_SAFE_INTEGER) || baseTotal > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Object.freeze({ ...line, baseUnitPriceMinor: trusted.baseUnitPriceMinor ?? trusted.unitPriceMinor,
      automaticUnitDiscountMinor, automaticDiscountMinor: Number(automaticDiscount), promotionDiscountMinor: line.allocatedDiscountMinor });
  });
  if (lines.some(line => line === null)) return { status: "rejected", reason: "QUOTE_UNAVAILABLE" };
  const baseSubtotal = lines.reduce((sum, line) => sum + BigInt(line!.baseUnitPriceMinor) * BigInt(line!.quantity), 0n);
  const automaticDiscount = lines.reduce((sum, line) => sum + BigInt(line!.automaticDiscountMinor), 0n);
  if (baseSubtotal > BigInt(Number.MAX_SAFE_INTEGER) || automaticDiscount > BigInt(Number.MAX_SAFE_INTEGER)) return { status: "rejected", reason: "QUOTE_UNAVAILABLE" };
  if(!carrierCanRepresentPurchase(input.selections,byId,quote.snapshot.totalMinor))return {status:"rejected",reason:"INVALID_INPUT"};
  return { status: "priced", pricing: Object.freeze({
    lines: Object.freeze(lines as CheckoutPricedLine[]), baseSubtotalMinor: Number(baseSubtotal), merchandiseSubtotalMinor: quote.snapshot.merchandiseSubtotalMinor,
    eligibleSubtotalMinor: quote.snapshot.eligibleSubtotalMinor, automaticDiscountMinor: Number(automaticDiscount),
    promotionDiscountMinor: quote.snapshot.discountMinor, deliveryFeeMinor: quote.snapshot.deliveryFeeMinor,
    taxMinor: 0, totalMinor: quote.snapshot.totalMinor, snapshot: quote.snapshot,
  }) };
};

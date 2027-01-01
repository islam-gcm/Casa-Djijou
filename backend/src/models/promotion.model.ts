/** Monetary values are integer minor units (centimes). */
export type PromotionDiscount =
  | { kind: "fixed"; amountMinor: number }
  /** 100 basis points = 1%; 10,000 basis points = 100%. */
  | { kind: "percentage"; basisPoints: number };

export type Promotion = {
  code: string;
  startsAt: string;
  endsAt: string;
  eligibleProductIds: readonly string[];
  discount: PromotionDiscount;
  /** Positive total redemptions allowed across all customers. */
  totalUsageLimit: number;
};

export type PromotionPricingLine = { productId: string; quantity: number; unitPriceMinor: number };

export type PromotionPricingInput = {
  lines: readonly PromotionPricingLine[];
  deliveryFeeMinor: number;
  /** Apply only to a new customer checkout; legacy accounting remains exact. */
  roundCustomerMerchandise?: boolean;
  now: string;
  appliedCodes: readonly string[];
  promotion?: Promotion;
  /** Trusted server snapshot used for preview only; redemption must be atomic. */
  observedTotalUsage: number;
};

export type PromotionPricingResult =
  | { valid: true; eligibleSubtotalMinor: number; merchandiseSubtotalMinor: number; discountMinor: number; deliveryFeeMinor: number; taxMinor: 0; totalMinor: number }
  | { valid: false; reason: "INVALID_INPUT" | "MULTIPLE_PROMOTION_CODES" | "PROMOTION_NOT_YET_VALID" | "PROMOTION_EXPIRED" | "PROMOTION_USAGE_LIMIT_REACHED" };

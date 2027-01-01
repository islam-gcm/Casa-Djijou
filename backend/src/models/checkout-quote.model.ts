import type { Promotion } from "./promotion.model.js";

export type CheckoutDeliveryService = "home" | "pickup";
export type CheckoutQuoteLineInput = {
  variantId: string;
  productId: string;
  quantity: number;
  /** Trusted server-loaded Trackiha price in minor units. */
  unitPriceMinor: number;
};

export type YalidineFeeQuote = {
  /** Set only by the trusted server adapter; this pure assembler cannot prove provider origin. */
  source: "yalidine" | string;
  feeMinor: number;
  fetchedAt: string;
  expiresAt: string;
  originWilayaId: string;
  destinationWilayaId: string;
  destinationCommuneId: string;
  service: CheckoutDeliveryService;
};

export type CheckoutQuoteInput = {
  lines: readonly CheckoutQuoteLineInput[];
  deliveryService: CheckoutDeliveryService;
  /** Server-resolved, versioned internal location IDs, not provider codes. */
  originWilayaId: string;
  destinationWilayaId: string;
  destinationCommuneId: string;
  carrierQuote: YalidineFeeQuote | null;
  roundCustomerMerchandise?: boolean;
  now: string;
  appliedCodes: readonly string[];
  promotion?: Promotion;
  observedTotalUsage: number;
};

export type CheckoutMoneySnapshot = Readonly<{
  currency: "DZD";
  lines: readonly Readonly<{ variantId: string; productId: string; quantity: number; unitPriceMinor: number; lineTotalMinor: number; allocatedDiscountMinor: number; netLineMinor: number }>[];
  deliveryService: CheckoutDeliveryService;
  originWilayaId: string;
  destinationWilayaId: string;
  destinationCommuneId: string;
  deliveryFeeMinor: number;
  eligibleSubtotalMinor: number;
  merchandiseSubtotalMinor: number;
  discountMinor: number;
  taxMinor: 0;
  totalMinor: number;
  carrier: Readonly<{ source: "yalidine"; fetchedAt: string; expiresAt: string }>;
  quotedAt: string;
}>;

export type CheckoutQuoteResult =
  | { status: "quoted"; snapshot: CheckoutMoneySnapshot; stockReserved: false; availability: "not_claimed" }
  | { status: "unavailable"; reason: "DELIVERY_FEE_UNAVAILABLE" | "DELIVERY_FEE_STALE" | "DELIVERY_SERVICE_UNAVAILABLE" | "DELIVERY_ROUTE_MISMATCH" | "INVALID_INPUT" }
  | { status: "changed"; reason: "PRICING_CHANGED" };

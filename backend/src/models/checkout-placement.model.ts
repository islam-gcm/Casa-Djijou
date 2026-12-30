import type { CheckoutMoneySnapshot, CheckoutDeliveryService, YalidineFeeQuote } from "./checkout-quote.model.js";
import type { Promotion } from "./promotion.model.js";
import type { SupportedLocale } from "./locale.model.js";

/** Guest checkout needs a server-issued session; email is verified later for private tracking. */
export type CheckoutActor = { kind: "account" | "guest_session"; storeId: string; serverSubject: string; sessionTokenHash?: string };
export type CheckoutPlacementRequest = {
  idempotencyKey: string;
  previewId?: string;
  locale: SupportedLocale;
  lines: readonly { variantId: string; quantity: number }[];
  promoCode?: string;
  delivery: {
    service: CheckoutDeliveryService;
    originWilayaId: string;
    destinationWilayaId: string;
    destinationCommuneId: string;
    quoteReference: string;
  };
  customer: { name: string; email: string; phone: string };
  address: { streetAddress?: string; servicePoint?: string; details?: string };
};

export type TrustedSellableLine = {
  variantId: string; productId: string; sourceProductId: string; sourceBarcode: string;
  productName: string; variantLabel: string; unitPriceMinor: number; active: boolean;
  baseUnitPriceMinor?:number;
  automaticUnitDiscountMinor?:number;
  automaticSaleId?:string;
  commercialValidUntil?:string;
  sellableQuantity: string;
};
export type LockedPromotion = { id: string; promotion: Promotion; totalUsage: number };
export type PendingOrderRecord = { id: string; publicCode: string; status: "pending_confirmation"; requestFingerprint: string };
export type PendingOrderWrite = {
  storeId: string;
  locale: SupportedLocale;
  customerAccountId: string | null;
  scopeKey: string; idempotencyKeyHash: string; requestFingerprint: string;
  customer: CheckoutPlacementRequest["customer"];
  address: CheckoutPlacementRequest["address"];
  delivery: CheckoutPlacementRequest["delivery"];
  snapshot: CheckoutMoneySnapshot;
  lines: readonly TrustedSellableLine[];
  promotionId: string | null;
  promotionCode: string | null;
};

/** The concrete adapter must hold one DB transaction for all methods below.
 * lockIdempotency must serialize the scoped key, including when no order exists.
 * loadPromotionForUpdate must lock promo capacity. insertPending must atomically
 * write order/items, one permanent redemption (if selected), and one outbox event.
 */
export type CheckoutPlacementTransaction = {
  lockIdempotency(scopeKey: string, keyHash: string): Promise<void>;
  findExisting(storeId: string, scopeKey: string, keyHash: string): Promise<PendingOrderRecord | null>;
  /** Verify current Trackiha barcode -> product ID, current price, and web publication for this store. */
  loadSellableLines(storeId: string, variantIds: readonly string[], locale: SupportedLocale): Promise<readonly TrustedSellableLine[]>;
  /** Return only a server-persisted provider quote bound to this store and customer scope. */
  loadVerifiedDeliveryQuote(storeId: string, scopeKey: string, reference: string, servicePoint?:string): Promise<YalidineFeeQuote | null>;
  loadPromotionForUpdate(storeId: string, code: string): Promise<LockedPromotion | null>;
  insertPending(write: PendingOrderWrite): Promise<PendingOrderRecord>;
  authorizeActor?(actor: CheckoutActor): Promise<boolean>;
  createPreview?(scopeKey:string, quoteReference:string, evidenceHash:string, expiresAt:string):Promise<{id:string;expiresAt:string}>;
  lockPreview?(scopeKey:string,previewId:string,quoteReference:string):Promise<{evidenceHash:string; expired:boolean; consumed:boolean}|null>;
  consumePreview?(scopeKey:string,previewId:string,orderId:string):Promise<void>;
};
export type CheckoutPlacementRepository = {
  /** Required in the production adapter; legacy adapters are isolated test fixtures. */
  previewRequired?:true;
  transaction<T>(work: (tx: CheckoutPlacementTransaction) => Promise<T>): Promise<T>;
};

export type PlacementResult =
  | { status: "placed" | "replayed"; order: PendingOrderRecord }
  | { status: "rejected"; reason: CheckoutRejection };
export type CheckoutRejection = "INVALID_INPUT" | "IDEMPOTENCY_CONFLICT" | "CATALOG_CHANGED" | "OUT_OF_STOCK" | "QUOTE_UNAVAILABLE" | "PRICING_CHANGED" | "PREVIEW_REQUIRED" | "PREVIEW_EXPIRED" | "PREVIEW_UNAVAILABLE" | "PREVIEW_CONSUMED" | "CHECKOUT_SESSION_REQUIRED" | "CHECKOUT_BUSY" | "CHECKOUT_UNAVAILABLE";

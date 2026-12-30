import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { CheckoutActor, CheckoutPlacementRepository, CheckoutRejection } from "../models/checkout-placement.model.js";
import { CheckoutPersistenceRejected } from "../models/checkout-placement-repository.model.js";
import { checkoutScopeKey,isCheckoutContention } from "./checkout-placement.service.js";
import { calculateCheckoutCommercialPricing } from "./checkout-commercial-pricing.service.js";
import { fingerprintCheckoutPreviewEvidence } from "./checkout-preview-evidence.service.js";

const uuid=z.uuid().refine(v=>v===v.toLowerCase());
const previewSchema=z.strictObject({
  locale:z.enum(["fr","ar","en"]),
  lines:z.array(z.strictObject({variantId:uuid,quantity:z.number().int().positive().max(Number.MAX_SAFE_INTEGER)})).min(1).max(100).refine(v=>new Set(v.map(x=>x.variantId)).size===v.length),
  promoCode:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/).optional(),
  delivery:z.strictObject({service:z.enum(["home","pickup"]),originWilayaId:uuid,destinationWilayaId:uuid,destinationCommuneId:uuid,quoteReference:uuid,
    servicePoint:z.string().regex(/^[1-9]\d{0,8}$/).optional()}).refine(v=>v.service==="pickup"?v.servicePoint!==undefined:v.servicePoint===undefined),
});

type PreviewResult={status:"rejected";reason:CheckoutRejection}|{status:"previewed";preview:{
  previewId:string;expiresAt:string;currency:"DZD";locale:"fr"|"ar"|"en";stockReserved:false;
  lines:readonly {variantId:string;productId:string;quantity:number;productName:string;variantLabel:string;availableQuantity:string;baseUnitPriceMinor:number;automaticUnitDiscountMinor:number;unitPriceMinor:number;lineTotalMinor:number;automaticDiscountMinor:number;promotionDiscountMinor:number;netLineMinor:number}[];
  baseSubtotalMinor:number;merchandiseSubtotalMinor:number;automaticDiscountMinor:number;promotionDiscountMinor:number;eligibleSubtotalMinor:number;deliveryFeeMinor:number;taxMinor:0;totalMinor:number;
  promo:{code:string;remainingUses:number}|null;delivery:z.infer<typeof previewSchema>["delivery"];
}};

/** Preview uses the same trusted pricing as placement. No stock hold, order,
 * promotion redemption, outbox event or carrier call. The already verified
 * scoped delivery quote supplies all route and tariff evidence. */
export const previewCheckout=async(repository:CheckoutPlacementRepository,actor:CheckoutActor,input:unknown,secret:string):Promise<PreviewResult>=>{
  const parsed=previewSchema.safeParse(input);
  if(!parsed.success)return {status:"rejected",reason:"INVALID_INPUT"};
  if(!repository.previewRequired||!actor||!uuid.safeParse(actor.storeId).success||!uuid.safeParse(actor.serverSubject).success||!actor.sessionTokenHash||! /^[a-f0-9]{64}$/.test(actor.sessionTokenHash)||typeof secret!=="string"||secret.length<32)return {status:"rejected",reason:"CHECKOUT_UNAVAILABLE"};
  const body=parsed.data, scopeKey=checkoutScopeKey(secret,actor), promoCode=body.promoCode?.toUpperCase();
  const sortedLines=[...body.lines].sort((a,b)=>a.variantId.localeCompare(b.variantId));
  try{return await repository.transaction(async(tx):Promise<PreviewResult>=>{
    if(!tx.authorizeActor||!tx.createPreview)return {status:"rejected",reason:"CHECKOUT_UNAVAILABLE"};
    // Unique short-lived commerce-only advisory key establishes the transaction's actor scope.
    await tx.lockIdempotency(scopeKey,randomBytes(32).toString("hex"));
    if(!await tx.authorizeActor(actor))return {status:"rejected",reason:"CHECKOUT_SESSION_REQUIRED"};
    const promo=promoCode?await tx.loadPromotionForUpdate(actor.storeId,promoCode):null;
    if(promoCode&&!promo)return {status:"rejected",reason:"PRICING_CHANGED"};
    const rows=await tx.loadSellableLines(actor.storeId,sortedLines.map(x=>x.variantId),body.locale);
    const fee=await tx.loadVerifiedDeliveryQuote(actor.storeId,scopeKey,body.delivery.quoteReference,body.delivery.servicePoint);
    if(!fee)return {status:"rejected",reason:"QUOTE_UNAVAILABLE"};
    const now=new Date().toISOString();
    const priced=calculateCheckoutCommercialPricing({selections:sortedLines,rows,deliveryService:body.delivery.service,originWilayaId:body.delivery.originWilayaId,destinationWilayaId:body.delivery.destinationWilayaId,destinationCommuneId:body.delivery.destinationCommuneId,carrierQuote:fee,now,...(promoCode?{promoCode}:{}),promotion:promo});
    if(priced.status!=="priced")return priced;
    const {snapshot,lines,...money}=priced.pricing;
    const evidenceHash=fingerprintCheckoutPreviewEvidence({snapshot,lines:rows,scopeKey,locale:body.locale,quoteReference:body.delivery.quoteReference,...(body.delivery.servicePoint?{pickupCenterId:body.delivery.servicePoint}:{}),...(promo?{appliedPromoId:promo.id,appliedPromoCode:promoCode!,promotion:promo}:{}),secret});
    if(!evidenceHash)return {status:"rejected",reason:"PRICING_CHANGED"};
    const expires=Math.min(Date.parse(now)+180_000,Date.parse(fee.expiresAt),promo?Date.parse(promo.promotion.endsAt):Infinity,...rows.map(row=>row.commercialValidUntil?Date.parse(row.commercialValidUntil):Infinity));
    if(!Number.isFinite(expires)||expires<=Date.now())return {status:"rejected",reason:"PREVIEW_EXPIRED"};
    const saved=await tx.createPreview(scopeKey,body.delivery.quoteReference,evidenceHash,new Date(expires).toISOString());
    const trusted=new Map(rows.map(row=>[row.variantId,row]));
    return {status:"previewed",preview:{previewId:saved.id,expiresAt:saved.expiresAt,currency:"DZD",locale:body.locale,stockReserved:false,
      // Explicitly project only website IDs and public commercial facts.
      lines:lines.map(({variantId,productId,quantity,baseUnitPriceMinor,automaticUnitDiscountMinor,unitPriceMinor,lineTotalMinor,automaticDiscountMinor,promotionDiscountMinor,netLineMinor})=>({variantId,productId,quantity,productName:trusted.get(variantId)!.productName,variantLabel:trusted.get(variantId)!.variantLabel,availableQuantity:trusted.get(variantId)!.sellableQuantity,baseUnitPriceMinor,automaticUnitDiscountMinor,unitPriceMinor,lineTotalMinor,automaticDiscountMinor,promotionDiscountMinor,netLineMinor})),
      ...money,promo:promo?{code:promoCode!,remainingUses:promo.promotion.totalUsageLimit-promo.totalUsage}:null,delivery:body.delivery}};
  });}catch(error){
    if(error instanceof CheckoutPersistenceRejected)return {status:"rejected",reason:error.reason};
    if(isCheckoutContention(error))return {status:"rejected",reason:"CHECKOUT_BUSY"};
    throw error;
  }
};

import type { CheckoutTrustedSourceLoader } from "../checkout-placement-repository.model.js";
import { parseTrackihaDzdMinor } from "../../services/trackiha-money.service.js";
import { ceilCustomerPriceMinor } from "../../services/customer-cash-pricing.service.js";
import { automaticSalePrice } from "../../services/automatic-sale-pricing.service.js";
import type { PromotionDiscount } from "../promotion.model.js";

/** Only the reviewed definer function may expose reservation-aware source data. */
export const loadCheckoutSource:CheckoutTrustedSourceLoader=async(tx,storeId,variantIds,locale)=>{
  if(variantIds.some(v=>!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v)))return [];
  // STABLE source RPC and website sale-rule lookup share one statement snapshot.
  // The source reader already validates publication, locale and option labels.
  const {rows}=await tx.query<{variant_id:string;product_id:string;source_product_id:string;source_barcode:string;product_name:string;variant_label:string;unit_price_dzd:string;sellable_quantity:string;active:boolean;sale_id:string|null;discount_kind:string|null;fixed_amount_minor:string|null;percentage_basis_points:number|null;valid_until:Date|string|null}>(`SELECT s.*,CASE WHEN r.starts_at<=statement_timestamp() AND (r.ends_at IS NULL OR r.ends_at>statement_timestamp()) THEN r.id END AS sale_id,
    r.discount_kind,r.fixed_amount_minor::text,r.percentage_basis_points,
    CASE WHEN r.starts_at>statement_timestamp() THEN r.starts_at WHEN r.ends_at>statement_timestamp() THEN r.ends_at END AS valid_until
    FROM commerce.read_checkout_source($1::uuid,$2::uuid[],$3::text) s
    LEFT JOIN commerce.product_sale_rules r ON r.store_id=$1::uuid AND r.product_id=s.product_id AND r.active`,[storeId,[...variantIds],locale]);
  return rows.flatMap(row=>{
    const price=parseTrackihaDzdMinor(row.unit_price_dzd);
    if(price===null)return [];
    const base=ceilCustomerPriceMinor(price);if(base===null||base>999_999_999_999)return [];
    const rule:PromotionDiscount|null=row.sale_id?(row.discount_kind==="fixed_dzd"?{kind:"fixed",amountMinor:Number(row.fixed_amount_minor)}:{kind:"percentage",basisPoints:row.percentage_basis_points??0}):null;
    const computed=automaticSalePrice(price,rule);if(!computed)return [];
    return [{variantId:row.variant_id,productId:row.product_id,sourceProductId:row.source_product_id,sourceBarcode:row.source_barcode,productName:row.product_name,variantLabel:row.variant_label,...computed,baseUnitPriceMinor:base,...(row.sale_id?{automaticSaleId:row.sale_id}:{}),...(row.valid_until?{commercialValidUntil:new Date(row.valid_until).toISOString()}:{}),sellableQuantity:row.sellable_quantity,active:row.active===true}];
  });
};

import { ceilCustomerPriceMinor } from "./customer-cash-pricing.service.js";
import type { PromotionDiscount } from "../models/promotion.model.js";

/** An automatic reduction is recalculated from the current Trackiha unit price.
 * Fixed reductions clamp at zero; percentage reduction rounds half up. */
export const automaticSalePrice=(baseMinor:number,rule:PromotionDiscount|null):{unitPriceMinor:number;automaticUnitDiscountMinor:number}|null=>{
  if(!Number.isSafeInteger(baseMinor)||baseMinor<0)return null;
  const roundedBase=ceilCustomerPriceMinor(baseMinor);
  if(roundedBase===null)return null;
  if(!rule)return {unitPriceMinor:roundedBase,automaticUnitDiscountMinor:0};
  let amount:bigint;
  if(rule.kind==="fixed"&&Number.isSafeInteger(rule.amountMinor)&&rule.amountMinor>0)amount=BigInt(rule.amountMinor);
  else if(rule.kind==="percentage"&&Number.isSafeInteger(rule.basisPoints)&&rule.basisPoints>=1&&rule.basisPoints<=10000)amount=(BigInt(baseMinor)*BigInt(rule.basisPoints)+5000n)/10000n;
  else return null;
  const discount=Number(amount>BigInt(baseMinor)?BigInt(baseMinor):amount);
  const roundedNet=ceilCustomerPriceMinor(baseMinor-discount);
  return roundedNet===null?null:{unitPriceMinor:roundedNet,automaticUnitDiscountMinor:roundedBase-roundedNet};
};

import type { TrustedSellableLine } from "../models/checkout-placement.model.js";

/** Mirror the reviewed Yalidine parcel adapter's bounds. This is a local
 * representability check, not a carrier availability or tariff assertion. */
export const maxCarrierCodMinor = 15_000_000;
const carrierText=(value:unknown,max:number):value is string=>typeof value==="string"&&value.length>0&&value.length<=max&&value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value);

export const normalizeCheckoutRecipientName=(value:unknown):string|null=>{
  if(!carrierText(value,160))return null;
  const [given,...family]=value.split(/\s+/);
  const surname=family.join(" ");
  if(!carrierText(given,80)||!carrierText(surname,80)||/\p{N}/u.test(value)||!/\p{L}/u.test(given)||!/\p{L}/u.test(surname))return null;
  const normalized=`${given} ${surname}`;
  return normalized.length<=160?normalized:null;
};

/** Accept local and international Algerian mobile notation, consistently
 * snapshot the 10-digit form consumed by the parcel mapper. Never guess a
 * country code or invent a client contact. */
export const normalizeCheckoutMobile=(value:unknown):string|null=>{
  if(!carrierText(value,32)||!/^\+?[0-9 ()-]+$/.test(value))return null;
  let digits=value.replace(/[ ()-]/g,"");
  if(/^(?:\+213|00213)[567]\d{8}$/.test(digits))digits="0"+digits.slice(-9);
  return /^0[567]\d{8}$/.test(digits)?digits:null;
};

export const validCheckoutStreetAddress=(value:unknown):value is string=>carrierText(value,300);

/** Match commerce.read_online_parcel_plan's item summary exactly (ordering
 * has no effect on length). Reject rather than truncate merchandise details. */
export const carrierCanRepresentPurchase=(selections:readonly {variantId:string;quantity:number}[],rows:ReadonlyMap<string,TrustedSellableLine>,totalMinor:number):boolean=>{
  if(!Number.isSafeInteger(totalMinor)||totalMinor<0||totalMinor>maxCarrierCodMinor)return false;
  const labels:string[]=[];
  for(const {variantId,quantity} of selections){
    const row=rows.get(variantId);if(!row)return false;
    labels.push(`${quantity} x ${row.productName} (${row.variantLabel})`);
  }
  return carrierText(labels.join(", "),500);
};

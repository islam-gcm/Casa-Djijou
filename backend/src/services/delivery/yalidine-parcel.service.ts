import type { CreateParcelRequest } from "yalidine";
import type { YalidineDeliveryService } from "./yalidine-delivery.service.js";

type VerifiedQuote=NonNullable<Awaited<ReturnType<YalidineDeliveryService["quote"]>>>;
export type ParcelDraft={orderId:string;firstName:string;lastName:string;phone:string;streetAddress?:string;productList:string;merchandiseMinor:number;lengthCm:number;widthCm:number;heightCm:number;weightKg:number};
const text=(v:unknown,max:number):v is string=>typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=max&&!/[\x00-\x1f\x7f-\x9f]/.test(v);
const object=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const money=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const dim=(v:number)=>Number.isFinite(v)&&v>0&&v<=100;
const identifier=(v:unknown):v is string=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,90}$/.test(v);
const positiveCode=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0;

/** Map the approved customer tariff into an all-inclusive COD amount. With
 * freeshipping=true the carrier should not add its delivery fee again. Its
 * actual fee and any surcharges are merchant-side, not Trackiha sales. */
export const buildYalidineParcel=(draft:ParcelDraft,quote:VerifiedQuote,now=Date.now(),customerFeeMinor=quote.feeMinor):CreateParcelRequest=>{
  const observedAt=Date.parse(quote.fetchedAt),expiresAt=Date.parse(quote.expiresAt);
  if(!identifier(draft.orderId)||!text(draft.firstName,80)||!text(draft.lastName,80)||!/^0[567]\d{8}$/.test(draft.phone)||!text(draft.productList,500)||!money(draft.merchandiseMinor)||!money(quote.feeMinor)||!money(customerFeeMinor)||
      quote.source!=="yalidine"||quote.currency!=="DZD"||quote.policy!=="customer_base_express_tariff"||quote.originWilayaCode!==16||
      !Number.isSafeInteger(now)||!Number.isSafeInteger(observedAt)||!Number.isSafeInteger(expiresAt)||new Date(observedAt).toISOString()!==quote.fetchedAt||new Date(expiresAt).toISOString()!==quote.expiresAt||observedAt>now||expiresAt<=now||expiresAt-observedAt>5*60_000||
      !positiveCode(quote.destinationWilayaCode)||!positiveCode(quote.destinationCommuneCode)||!text(quote.originWilayaName,300)||!text(quote.destinationWilayaName,300)||!text(quote.destinationCommuneName,300)||
      !dim(draft.lengthCm)||!dim(draft.widthCm)||!dim(draft.heightCm)||!Number.isFinite(draft.weightKg)||draft.weightKg<=0||draft.weightKg>20)throw new Error("Invalid parcel draft or expired tariff");
  const pickup=quote.service==="pickup";
  if(pickup&&(!positiveCode(quote.centerId)||!text(quote.centerAddress,300)||!text(quote.centerName,300)))throw new Error("Verified pickup center is required");
  if(!pickup&&(quote.service!=="home"||quote.centerId!==undefined||quote.centerName!==undefined||quote.centerAddress!==undefined||!text(draft.streetAddress,300)))throw new Error("Street address is required for home delivery");
  const total=draft.merchandiseMinor+customerFeeMinor;
  if(!money(total)||total>15_000_000)throw new Error("COD is outside supported bounds");
  return {order_id:draft.orderId,from_wilaya_name:quote.originWilayaName,firstname:draft.firstName,familyname:draft.lastName,contact_phone:draft.phone,
    address:pickup?quote.centerAddress!:draft.streetAddress!,to_commune_name:quote.destinationCommuneName,to_wilaya_name:quote.destinationWilayaName,product_list:draft.productList,
    price:total/100,do_insurance:false,declared_value:draft.merchandiseMinor/100,length:draft.lengthCm,width:draft.widthCm,height:draft.heightCm,weight:draft.weightKg,
    freeshipping:true,is_stopdesk:pickup,...(pickup?{stopdesk_id:quote.centerId!}:{}),has_exchange:false};
};

const base="https://api.yalidine.app/v1";
async function boundedJson(response:Response):Promise<unknown>{
  const declared=response.headers.get("content-length");
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>1_000_000)){
    await response.body?.cancel().catch(()=>undefined);throw new Error("Carrier response too large");
  }
  if(!response.body)throw new Error("Empty carrier response");
  const stream=response.body.getReader(),parts:Uint8Array[]=[];let length=0;
  try{while(true){const {done,value}=await stream.read();if(done)break;length+=value.byteLength;if(length>1_000_000){await stream.cancel();throw new Error("Carrier response too large");}parts.push(value);}}
  finally{stream.releaseLock();}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts,length))) as unknown;
}
export type ParcelCreateResult={status:"created";orderId:string;tracking:string;label:string|null;importId:number|null}|{status:"rejected";orderId:string;message:string}|{status:"uncertain";orderId:string};
const safeLabel=(v:unknown):string|null=>{
  if(typeof v!=="string")return null;
  try{const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password&&(u.hostname==="yalidine.app"||u.hostname.endsWith(".yalidine.app")||u.hostname==="yalidine.com"||u.hostname.endsWith(".yalidine.com"))?u.href:null;}catch{return null;}
};
/** Explicit single POST, fixed origin, no automatic retries. An unconfirmed
 * response requires read-only reconciliation by order_id. Never blindly retry. */
export const createYalidineParcelClient=(credentials:{apiId:string;apiToken:string},fetcher:typeof fetch=fetch)=>{
  if(!credentials.apiId?.trim()||!credentials.apiToken?.trim())throw new Error("Yalidine credentials required");
  const headers={"X-API-ID":credentials.apiId,"X-API-TOKEN":credentials.apiToken,Accept:"application/json"};
  const request=(path:string,opts:RequestInit)=>fetcher(`${base}${path}`,{...opts,headers:{...headers,...opts.headers},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
  return {
    async createOnce(parcel:CreateParcelRequest):Promise<ParcelCreateResult>{
      const orderId=parcel.order_id;
      if(!identifier(orderId))throw new Error("Invalid order reference");
      try{
        const response=await request("/parcels",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify([parcel])});
        // A non-2xx may follow an ambiguous upstream commit. Never turn it
        // into a definitive rejection merely because its body looks familiar.
        if(!response.ok){await response.body?.cancel().catch(()=>undefined);return {status:"uncertain",orderId};}
        const body=await boundedJson(response),row=object(body)&&Object.keys(body).length===1&&Object.hasOwn(body,orderId)?body[orderId]:null;
        if(object(row)&&row.order_id===orderId&&row.success===false&&row.tracking===null&&text(row.message,300))return {status:"rejected",orderId,message:row.message};
        if(object(row)&&row.order_id===orderId&&row.success===true&&identifier(row.tracking))return {status:"created",orderId,tracking:row.tracking,label:safeLabel(row.label),importId:typeof row.import_id==="number"&&Number.isSafeInteger(row.import_id)?row.import_id:null};
        return {status:"uncertain",orderId};
      }catch{return {status:"uncertain",orderId};}
    },
    async findByOrder(orderId:string):Promise<readonly Record<string,unknown>[]> {
      if(!identifier(orderId))throw new Error("Invalid order reference");
      const response=await request(`/parcels/?${new URLSearchParams({order_id:orderId})}`,{method:"GET"});
      if(!response.ok){await response.body?.cancel().catch(()=>undefined);throw new Error("Carrier parcel lookup unavailable");}
      const body=await boundedJson(response);
      // The live merchant empty lookup omitted has_more. Preserve only this
      // narrow known shape; nonempty proof requires explicit completeness.
      if(!object(body)||!Array.isArray(body.data)||body.data.length>100||!body.data.every(object)||body.total_data!==body.data.length||
        (body.has_more!==false&&!(body.has_more===undefined&&body.data.length===0)))throw new Error("Incomplete parcel lookup");
      if(body.data.some(row=>row.order_id!==orderId))throw new Error("Carrier lookup did not filter by order");
      return body.data;
    },
  };
};


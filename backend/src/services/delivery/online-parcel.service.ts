import { z } from "zod";
import type { OnlineParcelOutcome, OnlineParcelPlan, OnlineParcelRepository } from "../../models/delivery/online-parcel-repository.model.js";
import type { TrackihaOwnerPrincipal } from "../../models/identity/trackiha-owner.model.js";
import type { YalidineDeliveryService } from "./yalidine-delivery.service.js";
import { buildYalidineParcel, type createYalidineParcelClient } from "./yalidine-parcel.service.js";

const dimensionsSchema=z.object({lengthCm:z.number().positive().max(100),widthCm:z.number().positive().max(100),heightCm:z.number().positive().max(100),weightKg:z.number().positive().max(20)}).strict();
type Carrier=Pick<ReturnType<typeof createYalidineParcelClient>,"createOnce"|"findByOrder">;
type Result={status:"verified";tracking:string}|{status:"rejected"|"needs_reconciliation"|"unavailable"|"invalid_input"|"cancellation_pending"|"canceled"};
const minor=(v:unknown):number|null=>{
  // Reject even small extra fractions; verification must never round a
  // mismatching carrier total into the immutable checkout amount.
  if((typeof v!=="number"&&typeof v!=="string")||! /^(?:0|[1-9]\d{0,13})(?:\.\d{1,2})?$/.test(String(v)))return null;
  const [whole,fraction=""] = String(v).split(".");
  const scaled=BigInt(whole!)*100n+BigInt(fraction.padEnd(2,"0"));
  return scaled<=BigInt(Number.MAX_SAFE_INTEGER)?Number(scaled):null;
};
const carrierFlag=(v:unknown,expected:boolean)=>v===expected||v===(expected?1:0);
const recipient=(p:OnlineParcelPlan)=>{
  const [firstName,...family]=p.recipientName.split(/\s+/);
  if(!firstName||!family.length)return null;
  return {firstName,lastName:family.join(" ")};
};
/** No raw carrier response, label token, or recipient information returned.
 * Verify the exact order, COD, service, origin and destination before dispatch.
 * A mismatch or missing/duplicated record requires manual reconciliation. */
export const verifyOnlineParcel=(p:OnlineParcelPlan,rows:readonly Record<string,unknown>[],expectedTracking?:string):OnlineParcelOutcome=>{
  const r=rows[0],name=recipient(p);
  if(!r||rows.length!==1||!name||r.order_id!==p.orderRef||typeof r.tracking!=="string"||!/^[A-Za-z0-9_-]{1,90}$/.test(r.tracking)||
     (expectedTracking!==undefined&&r.tracking!==expectedTracking)||minor(r.price)!==p.codMinor||!carrierFlag(r.freeshipping,true)||
     minor(r.declared_value)!==p.merchandiseMinor||r.from_wilaya_id!==16||r.to_wilaya_id!==p.destinationWilaya||r.to_commune_id!==p.destinationCommune||
     !carrierFlag(r.is_stopdesk,p.service==="pickup")||(p.service==="pickup"?r.stopdesk_id!==p.centerId:r.stopdesk_id!==null)||
     r.firstname!==name.firstName||r.familyname!==name.lastName||r.contact_phone!==p.phone||
     (p.service==="home"&&r.address!==p.streetAddress))return {status:"uncertain"};
  const carrierFeeMinor=minor(r.delivery_fee);
  return carrierFeeMinor===null?{status:"uncertain"}:{status:"verified",tracking:r.tracking,carrierFeeMinor};
};

/** The durable claim commits BEFORE the POST. A crash between claim and POST,
 * or after POST, always requires read-only reconciliation, never a second POST.
 * Fresh coverage confirms the original route; the checkout fee is NOT repriced.
 * The caller controls separate explicit readiness gates (no live automatic calls). */
export const createOnlineParcelService=(repo:OnlineParcelRepository,delivery:Pick<YalidineDeliveryService,"quote">,carrier:Carrier,enabled:()=>boolean,now:()=>number=Date.now)=>{
  const persist=async(principal:TrackihaOwnerPrincipal,orderId:string,outcome:OnlineParcelOutcome):Promise<Result>=>{
    const state=await repo.record(principal,orderId,outcome);
    if(state==="verified"){
      const p=await repo.read(principal,orderId);
      return p.tracking?{status:"verified",tracking:p.tracking}:{status:"needs_reconciliation"};
    }
    return {status:state==="rejected"?"rejected":"needs_reconciliation"};
  };
  const observe=async(p:OnlineParcelPlan,tracking?:string):Promise<OnlineParcelOutcome>=>{
    try{return verifyOnlineParcel(p,await carrier.findByOrder(p.orderRef),tracking);}catch{return {status:"uncertain"};}
  };
  return {
    async create(principal:TrackihaOwnerPrincipal,orderId:string,rawDimensions:unknown):Promise<Result>{
      if(!enabled())return {status:"unavailable"};
      const dimensions=dimensionsSchema.safeParse(rawDimensions);
      if(!dimensions.success||!z.uuid().safeParse(orderId).success)return {status:"invalid_input"};
      let claimed=false;
      try{
        const p=await repo.read(principal,orderId);
        if(p.cancellationStatus)return {status:p.cancellationStatus==="confirmed"?"canceled":"cancellation_pending"};
        if(p.intentStatus==="verified"&&p.tracking)return {status:"verified",tracking:p.tracking};
        if(p.intentStatus!==null)return {status:p.intentStatus==="rejected"?"rejected":"needs_reconciliation"};
        const name=recipient(p);if(!name)return {status:"invalid_input"};
        const quote=await delivery.quote(p.destinationWilaya,p.destinationCommune,p.service,p.centerId??undefined);
        if(!quote||quote.destinationWilayaCode!==p.destinationWilaya||quote.destinationCommuneCode!==p.destinationCommune||quote.service!==p.service||
           quote.destinationWilayaName!==p.destinationWilayaName||quote.destinationCommuneName!==p.destinationCommuneName||
           (p.service==="pickup"&&(quote.centerId!==p.centerId||quote.centerName!==p.centerName||quote.centerAddress!==p.centerAddress)))return {status:"unavailable"};
        // Current provider coverage/cost can differ; customer COD is the
        // immutable placed-order fee, not the carrier's current base rate.
        const parcel=buildYalidineParcel({orderId:p.orderRef,...name,phone:p.phone,productList:p.productList,merchandiseMinor:p.merchandiseMinor,
          ...(p.streetAddress?{streetAddress:p.streetAddress}:{}),...dimensions.data},quote,now(),p.customerFeeMinor);
        claimed=await repo.claim(principal,orderId);
        if(!claimed)return {status:"needs_reconciliation"};
        const result=await carrier.createOnce(parcel);
        // A provider rejection is accepted only if the exact reference lookup
        // also confirms no matching record. All uncertain outcomes stay fenced.
        if(result.status==="rejected"&&result.orderId===p.orderRef){
          const rows=await carrier.findByOrder(p.orderRef);
          return await persist(principal,orderId,rows.length===0?{status:"rejected"}:verifyOnlineParcel(p,rows));
        }
        const tracking=result.status==="created"&&result.orderId===p.orderRef?result.tracking:undefined;
        return await persist(principal,orderId,await observe(p,tracking));
      }catch{return {status:claimed?"needs_reconciliation":"unavailable"};}
    },
    async beginCancellation(principal:TrackihaOwnerPrincipal,orderId:string,raw:unknown):Promise<Result>{
      if(!enabled())return {status:"unavailable"};
      const input=z.object({requestId:z.uuid()}).strict().safeParse(raw);
      if(!input.success||!z.uuid().safeParse(orderId).success)return {status:"invalid_input"};
      try{const state=await repo.beginCancellation(principal,orderId,input.data.requestId);return {status:state==="confirmed"?"canceled":"cancellation_pending"};}catch{return {status:"needs_reconciliation"};}
    },
    async confirmCancellation(principal:TrackihaOwnerPrincipal,orderId:string,raw:unknown):Promise<Result>{
      if(!enabled())return {status:"unavailable"};
      const input=z.object({proofReference:z.string().trim().min(1).max(200).regex(/^[^\x00-\x1f]+$/)}).strict().safeParse(raw);
      if(!input.success||!z.uuid().safeParse(orderId).success)return {status:"invalid_input"};
      try{
        const p=await repo.read(principal,orderId);
        if(!p.cancellationStatus||p.intentStatus!=="verified")return {status:"needs_reconciliation"};
        if(p.cancellationStatus==="pending"&&(await carrier.findByOrder(p.orderRef)).length!==0)return {status:"cancellation_pending"};
        const state=await repo.confirmCancellation(principal,orderId,input.data.proofReference);
        return {status:state==="confirmed"?"canceled":"cancellation_pending"};
      }catch{return {status:"needs_reconciliation"};}
    },
    async reconcile(principal:TrackihaOwnerPrincipal,orderId:string):Promise<Result>{
      if(!enabled())return {status:"unavailable"};
      if(!z.uuid().safeParse(orderId).success)return {status:"invalid_input"};
      try{
        const p=await repo.read(principal,orderId);
        if(p.cancellationStatus)return {status:p.cancellationStatus==="confirmed"?"canceled":"cancellation_pending"};
        if(p.intentStatus==="verified"&&p.tracking)return {status:"verified",tracking:p.tracking};
        if(p.intentStatus==="rejected")return {status:"rejected"};
        if(p.intentStatus===null)return {status:"invalid_input"};
        return await persist(principal,orderId,await observe(p));
      }catch{return {status:"needs_reconciliation"};}
    }
  };
};
export type OnlineParcelService=ReturnType<typeof createOnlineParcelService>;



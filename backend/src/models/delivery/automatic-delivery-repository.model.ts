import { z } from "zod";
import type { QueryExecutor } from "../catalog/trackiha-source.model.js";

const identifier=z.string().regex(/^[A-Za-z0-9_-]{1,90}$/);
const money=z.number().int().min(0).max(15_000_000);
const timestamp=z.iso.datetime({offset:true});
const uuid=z.uuid();
const candidateSchema=z.object({
  orderId:uuid,tracking:identifier,orderReference:identifier,expectedCodMinor:money,leaseId:uuid,dispatchedAt:timestamp
}).strict();
const evidenceSchema=z.object({
  tracking:identifier,orderReference:identifier,codMinor:money,parcelStatus:z.literal("Livré"),historyStatus:z.literal("Livré"),
  eventTime:timestamp,observedAt:timestamp
}).strict();
const reasonSchema=z.enum(["not_delivered","carrier_unavailable","evidence_mismatch","rate_limited"]);
const resultSchema=z.enum(["recognized","already_terminal","stale_claim"]);

export type DeliveryCandidate=z.infer<typeof candidateSchema>;
export type DeliveryEvidence=z.infer<typeof evidenceSchema>;
export type DeliveryDeferralReason=z.infer<typeof reasonSchema>;
export type AutomaticDeliveryRepository={
  ready():Promise<boolean>;
  claim(limit:number):Promise<DeliveryCandidate[]>;
  defer(candidate:DeliveryCandidate,reason:DeliveryDeferralReason,retrySeconds:number):Promise<boolean>;
  recognize(candidate:DeliveryCandidate,evidence:DeliveryEvidence):Promise<z.infer<typeof resultSchema>>;
};

/** Bound to the configured private commerce store/executor. No untrusted
 * HTTP controller exposes these calls, and no owner identity is fabricated.
 * The DB validates active gates, verified parcel mapping, lease, timing,
 * dispatch movements and financial invariants in one transaction. */
export const createAutomaticDeliveryRepository=(db:QueryExecutor,storeId:string):AutomaticDeliveryRepository=>{
  const store=uuid.parse(storeId).toLowerCase();
  const one=async(sql:string,values:unknown[])=>{
    const rows=(await db.query<{result:unknown}>(sql,[store,...values])).rows;
    if(rows.length!==1)throw new Error("Invalid automatic-delivery DB result");
    return rows[0]!.result;
  };
  return {
    async ready(){
      try{return z.boolean().parse(await one("SELECT commerce.automatic_delivery_ready($1::uuid) AS result",[]));}catch{return false;}
    },
    async claim(limit){
      const bounded=z.number().int().min(1).max(25).parse(limit);
      return z.array(candidateSchema).max(bounded).parse(await one("SELECT commerce.claim_automatic_delivery($1::uuid,$2::integer) AS result",[bounded]));
    },
    async defer(candidate,reason,retrySeconds){
      const c=candidateSchema.parse(candidate),r=reasonSchema.parse(reason),s=z.number().int().min(60).max(86_400).parse(retrySeconds);
      return z.boolean().parse(await one("SELECT commerce.defer_automatic_delivery($1::uuid,$2::uuid,$3::uuid,$4::text,$5::integer) AS result",[c.orderId,c.leaseId,r,s]));
    },
    async recognize(candidate,evidence){
      const c=candidateSchema.parse(candidate),e=evidenceSchema.parse(evidence);
      if(c.tracking!==e.tracking||c.orderReference!==e.orderReference||c.expectedCodMinor!==e.codMinor||
         Date.parse(e.eventTime)<Date.parse(c.dispatchedAt)||Date.parse(e.eventTime)>Date.parse(e.observedAt))
        throw new Error("Yalidine evidence does not match claimed delivery");
      return resultSchema.parse(await one(
        "SELECT commerce.recognize_automatic_delivery($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::bigint,$7::text,$8::text,$9::timestamptz,$10::timestamptz) AS result",
        [c.orderId,c.leaseId,e.tracking,e.orderReference,e.codMinor,e.parcelStatus,e.historyStatus,e.eventTime,e.observedAt]));
    }
  };
};

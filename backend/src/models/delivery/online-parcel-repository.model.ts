import { z } from "zod";
import type { QueryExecutor } from "../catalog/trackiha-source.model.js";
import type { TrackihaOwnerPrincipal } from "../identity/trackiha-owner.model.js";

const minor=z.string().regex(/^\d{1,15}$/).transform(Number).refine(Number.isSafeInteger);
const status=z.enum(["started","uncertain","rejected","verified"]);
const identifier=z.string().regex(/^[A-Za-z0-9_-]{1,90}$/);
const plan=z.object({
  orderRef:identifier,merchandiseMinor:minor,customerFeeMinor:minor,codMinor:minor,
  recipientName:z.string().trim().min(1).max(160),phone:z.string().regex(/^0[567]\d{8}$/),streetAddress:z.string().max(300).nullable(),
  service:z.enum(["home","pickup"]),destinationWilaya:z.number().int().positive(),destinationCommune:z.number().int().positive(),
  destinationWilayaName:z.string().min(1).max(300),destinationCommuneName:z.string().min(1).max(300),
  centerName:z.string().min(1).max(300).nullable(),centerAddress:z.string().min(1).max(300).nullable(),centerId:z.string().regex(/^\d{1,10}$/).transform(Number).nullable(),productList:z.string().min(1).max(500),
  intentStatus:status.nullable(),tracking:identifier.nullable(),cancellationStatus:z.enum(["pending","confirmed"]).nullable()
}).refine(p=>p.codMinor===p.merchandiseMinor+p.customerFeeMinor&&p.codMinor<=15_000_000&&
  (p.service==="pickup"?p.centerId!==null&&p.centerId>0&&p.centerName!==null&&p.centerAddress!==null:p.centerId===null&&p.centerName===null&&p.centerAddress===null&&!!p.streetAddress)&&
  ((p.intentStatus==="verified")===(p.tracking!==null)));
export type OnlineParcelPlan=z.infer<typeof plan>;
export type OnlineParcelOutcome={status:"uncertain"|"rejected"}|{status:"verified";tracking:string;carrierFeeMinor:number};
export type OnlineParcelRepository={
  read(principal:TrackihaOwnerPrincipal,orderId:string):Promise<OnlineParcelPlan>;
  claim(principal:TrackihaOwnerPrincipal,orderId:string):Promise<boolean>;
  beginCancellation(principal:TrackihaOwnerPrincipal,orderId:string,requestId:string):Promise<"pending"|"confirmed">;
  confirmCancellation(principal:TrackihaOwnerPrincipal,orderId:string,proofReference:string):Promise<"pending"|"confirmed">;
  record(principal:TrackihaOwnerPrincipal,orderId:string,result:OnlineParcelOutcome):Promise<z.infer<typeof status>>;
};

export const createOnlineParcelRepository=(db:QueryExecutor,storeId:string):OnlineParcelRepository=>{
  const store=z.uuid().parse(storeId).toLowerCase();
  const args=(principal:TrackihaOwnerPrincipal,orderId:string)=>{
    if(principal.role!=="owner"||principal.storeId.toLowerCase()!==store)throw new Error("Parcel operation not authorized");
    return [store,z.uuid().parse(orderId),z.uuid().parse(principal.userId)];
  };
  const one=async (sql:string,params:unknown[])=>{
    const result=await db.query<{result:unknown}>(sql,params);
    if(result.rows.length!==1)throw new Error("Invalid parcel response");
    return result.rows[0]!.result;
  };
  return {
    async read(principal,orderId){return plan.parse(await one("SELECT commerce.read_online_parcel_plan($1::uuid,$2::uuid,$3::uuid) AS result",args(principal,orderId)));},
    async claim(principal,orderId){return z.boolean().parse(await one("SELECT commerce.claim_online_parcel($1::uuid,$2::uuid,$3::uuid) AS result",args(principal,orderId)));},
    async beginCancellation(principal,orderId,requestId){return z.enum(["pending","confirmed"]).parse(await one("SELECT commerce.begin_online_parcel_cancellation($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",[...args(principal,orderId),z.uuid().parse(requestId)]));},
    async confirmCancellation(principal,orderId,proofReference){return z.enum(["pending","confirmed"]).parse(await one("SELECT commerce.confirm_online_parcel_cancellation($1::uuid,$2::uuid,$3::uuid,$4::text) AS result",[...args(principal,orderId),proofReference]));},
    async record(principal,orderId,result){
      return status.parse(await one("SELECT commerce.record_online_parcel_result($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::bigint) AS result",
       [...args(principal,orderId),result.status,result.status==="verified"?result.tracking:null,result.status==="verified"?result.carrierFeeMinor:null]));
    }
  };
};




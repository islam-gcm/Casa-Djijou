import { ceilCustomerPriceMinor } from "../../services/customer-cash-pricing.service.js";
import type { QueryExecutor } from "../catalog/trackiha-source.model.js";
import type { TransactionalQueryExecutor } from "../database.model.js";
import type { YalidineDeliveryService } from "../../services/delivery/yalidine-delivery.service.js";

type LiveQuote=NonNullable<Awaited<ReturnType<YalidineDeliveryService["quote"]>>>;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const one=async<T>(tx:QueryExecutor,statement:string,values:readonly unknown[]):Promise<T>=>{
  const result=await tx.query<T>(statement,values);if(result.rows.length!==1)throw new Error("Verified delivery mapping unavailable");return result.rows[0]!;
};

/** Writes only data from the server-side, verified carrier adapter. The quote
 * is scoped to one guest checkout session or authenticated customer account. */
export const createCheckoutDeliveryRepository=(db:TransactionalQueryExecutor,storeId:string)=>{
  if(!uuid.test(storeId))throw new Error("Invalid delivery store");
  return {async persist(scopeKey:string,quote:LiveQuote){
    if(!/^[0-9a-f]{64}$/.test(scopeKey)||quote.source!=="yalidine"||quote.policy!=="customer_base_express_tariff"||quote.originWilayaCode!==16||!Number.isSafeInteger(quote.feeMinor)||ceilCustomerPriceMinor(quote.feeMinor)!==quote.feeMinor)throw new Error("Invalid trusted quote");
    // Algeria's merchant tariff day is UTC+01:00, matching the SQL quote validation.
    const day=new Date(Date.parse(quote.fetchedAt)+3600_000).toISOString().slice(0,10),nextDay=new Date(`${day}T00:00:00.000+01:00`);nextDay.setUTCDate(nextDay.getUTCDate()+1);
    const expiresAt=new Date(Math.min(Date.parse(quote.expiresAt),nextDay.getTime())).toISOString();
    return db.transaction(async tx=>{
      const version=`merchant-base-v1-${day}`;
      await tx.query("INSERT INTO commerce.location_dataset_versions(store_id,source_name,source_version,effective_from,effective_until,status) VALUES($1,'Yalidine merchant geography',$2,$3::date,$3::date+1,'verified') ON CONFLICT(store_id,source_name,source_version) DO NOTHING",[storeId,version,day]);
      const dataset=await one<{id:string}>(tx,"SELECT id FROM commerce.location_dataset_versions WHERE store_id=$1 AND source_name='Yalidine merchant geography' AND source_version=$2 AND status='verified'",[storeId,version]);
      const wilaya=async(code:number,name:string)=>{
        await tx.query("INSERT INTO commerce.wilayas(store_id,dataset_version_id,yalidine_code,valid_from,valid_until) VALUES($1,$2,$3,$4::date,$4::date+1) ON CONFLICT(store_id,dataset_version_id,yalidine_code) DO NOTHING",[storeId,dataset.id,code,day]);
        const row=await one<{id:string}>(tx,"SELECT id FROM commerce.wilayas WHERE store_id=$1 AND dataset_version_id=$2 AND yalidine_code=$3",[storeId,dataset.id,code]);
        await tx.query("INSERT INTO commerce.wilaya_translations(store_id,dataset_version_id,wilaya_id,locale,name) VALUES($1,$2,$3,'fr',$4) ON CONFLICT DO NOTHING",[storeId,dataset.id,row.id,name]);return row.id;
      };
      const origin=await wilaya(quote.originWilayaCode,quote.originWilayaName),destination=await wilaya(quote.destinationWilayaCode,quote.destinationWilayaName);
      await tx.query("INSERT INTO commerce.communes(store_id,dataset_version_id,wilaya_id,yalidine_code,valid_from,valid_until) VALUES($1,$2,$3,$4,$5::date,$5::date+1) ON CONFLICT(store_id,dataset_version_id,yalidine_code) DO NOTHING",[storeId,dataset.id,destination,quote.destinationCommuneCode,day]);
      const commune=await one<{id:string}>(tx,"SELECT id FROM commerce.communes WHERE store_id=$1 AND dataset_version_id=$2 AND wilaya_id=$3 AND yalidine_code=$4",[storeId,dataset.id,destination,quote.destinationCommuneCode]);
      await tx.query("INSERT INTO commerce.commune_translations(store_id,dataset_version_id,commune_id,locale,name) VALUES($1,$2,$3,'fr',$4) ON CONFLICT DO NOTHING",[storeId,dataset.id,commune.id,quote.destinationCommuneName]);
      const saved=await one<{id:string}>(tx,`INSERT INTO commerce.delivery_quotes(store_id,scope_key,location_dataset_version_id,origin_wilaya_id,destination_wilaya_id,destination_commune_id,destination_wilaya_name,destination_commune_name,service,pickup_center_id,pickup_center_name,pickup_center_address,fee_minor,observed_at,expires_at)
       SELECT $1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7,$8,$9,$10::bigint,$11,$12,$13::bigint,$14::timestamptz,$15::timestamptz
       WHERE $14::timestamptz<=clock_timestamp() AND $15::timestamptz>clock_timestamp() RETURNING id`,[storeId,scopeKey,dataset.id,origin,destination,commune.id,quote.destinationWilayaName,quote.destinationCommuneName,quote.service,quote.centerId??null,quote.centerName??null,quote.centerAddress??null,quote.feeMinor,quote.fetchedAt,expiresAt]);
      return {quoteReference:saved.id,originWilayaId:origin,destinationWilayaId:destination,destinationCommuneId:commune.id,feeMinor:quote.feeMinor,currency:"DZD" as const,service:quote.service,expiresAt,...(quote.centerId===undefined?{}:{servicePoint:String(quote.centerId)} )};
    });
  }};
};

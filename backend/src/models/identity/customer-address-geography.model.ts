import type { QueryExecutor } from "../catalog/trackiha-source.model.js";

export type VerifiedAddressGeography = Readonly<{ wilayaCode:number; communeCode:number; wilayaName:string; communeName:string; observedAt:string }>;
export type AddressGeographyIdentity = {dataset_version_id:string;wilaya_id:string;commune_id:string};
export class AddressGeographyUnavailable extends Error {}
// Use the carrier tariff's Algiers day, not a UTC-configured database session day.
export const merchantDaySql = "(clock_timestamp() AT TIME ZONE 'Africa/Algiers')::date";
const one=async<T>(tx:QueryExecutor,sql:string,values:readonly unknown[]):Promise<T>=>{
 const {rows}=await tx.query<T>(sql,values);if(rows.length!==1)throw new AddressGeographyUnavailable("Verified address geography unavailable");return rows[0]!;
};

/** Only called inside a customer/session-locked address write, after reading
 * Yalidine's actual available geography. Exactly the selected pair; no quote,
 * fee, reservation, provider mutation or Trackiha operation. Uses the same
 * merchant dataset/version key as checkout; conflicting mappings fail closed. */
export async function materializeAddressGeography(tx:QueryExecutor,store:string,g:VerifiedAddressGeography):Promise<AddressGeographyIdentity>{
 const observed=Date.parse(g.observedAt);
 if(!Number.isFinite(observed)||new Date(observed).toISOString()!==g.observedAt||![g.wilayaCode,g.communeCode].every(v=>Number.isSafeInteger(v)&&v>0&&v<1_000_000_000)||![g.wilayaName,g.communeName].every(v=>typeof v==="string"&&v===v.trim()&&v.length>0&&v.length<=300&&!/[\x00-\x1f\x7f]/.test(v)))throw new AddressGeographyUnavailable("Invalid address geography evidence");
 const day=new Date(observed+3600_000).toISOString().slice(0,10),version=`merchant-base-v1-${day}`;
 const current=await one<{valid:boolean}>(tx,`SELECT $1::date=${merchantDaySql} AND $2::timestamptz<=clock_timestamp() AND $2::timestamptz>clock_timestamp()-interval '5 minutes' AS valid`,[day,g.observedAt]);
 if(!current.valid)throw new AddressGeographyUnavailable("Address geography evidence expired");
 await tx.query("INSERT INTO commerce.location_dataset_versions(store_id,source_name,source_version,effective_from,effective_until,status) VALUES($1,'Yalidine merchant geography',$2,$3::date,$3::date+1,'verified') ON CONFLICT(store_id,source_name,source_version) DO NOTHING",[store,version,day]);
 const dataset=await one<{id:string}>(tx,`SELECT id FROM commerce.location_dataset_versions WHERE store_id=$1 AND source_name='Yalidine merchant geography' AND source_version=$2 AND status='verified' AND effective_from=$3::date AND effective_until=$3::date+1`,[store,version,day]);
 await tx.query("INSERT INTO commerce.wilayas(store_id,dataset_version_id,yalidine_code,valid_from,valid_until) VALUES($1,$2,$3,$4::date,$4::date+1) ON CONFLICT(store_id,dataset_version_id,yalidine_code) DO NOTHING",[store,dataset.id,g.wilayaCode,day]);
 const wilaya=await one<{id:string}>(tx,"SELECT id FROM commerce.wilayas WHERE store_id=$1 AND dataset_version_id=$2 AND yalidine_code=$3 AND valid_from<=$4::date AND (valid_until IS NULL OR valid_until>$4::date)",[store,dataset.id,g.wilayaCode,day]);
 await tx.query("INSERT INTO commerce.wilaya_translations(store_id,dataset_version_id,wilaya_id,locale,name) VALUES($1,$2,$3,'fr',$4) ON CONFLICT DO NOTHING",[store,dataset.id,wilaya.id,g.wilayaName]);
 await tx.query("INSERT INTO commerce.communes(store_id,dataset_version_id,wilaya_id,yalidine_code,valid_from,valid_until) VALUES($1,$2,$3,$4,$5::date,$5::date+1) ON CONFLICT(store_id,dataset_version_id,yalidine_code) DO NOTHING",[store,dataset.id,wilaya.id,g.communeCode,day]);
 const commune=await one<{id:string}>(tx,"SELECT id FROM commerce.communes WHERE store_id=$1 AND dataset_version_id=$2 AND wilaya_id=$3 AND yalidine_code=$4 AND valid_from<=$5::date AND (valid_until IS NULL OR valid_until>$5::date)",[store,dataset.id,wilaya.id,g.communeCode,day]);
 await tx.query("INSERT INTO commerce.commune_translations(store_id,dataset_version_id,commune_id,locale,name) VALUES($1,$2,$3,'fr',$4) ON CONFLICT DO NOTHING",[store,dataset.id,commune.id,g.communeName]);
 return {dataset_version_id:dataset.id,wilaya_id:wilaya.id,commune_id:commune.id};
}


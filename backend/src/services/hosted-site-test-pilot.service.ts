import {isReviewedSiteOrigin} from "../hosted-site-origin.js";
import {Pool,type PoolConfig} from "pg";
import type {QueryExecutor} from "../models/catalog/trackiha-source.model.js";
import type {TrackihaOwnerAuthenticator} from "../models/identity/trackiha-owner.model.js";
import {createTrackihaOwnerAuthenticator} from "./identity/trackiha-owner.service.js";
import {HOSTED_SITE_TEST_STORE,hostedDatabaseCheckConfig,verifyHostedDatabase} from "./hosted-database-check.service.js";
import {createAdminCatalogService} from "./admin-catalog.service.js";
import {createCatalogDiscoveryService} from "./catalog-discovery.service.js";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const publishable=/^sb_publishable_[A-Za-z0-9_-]{16,128}$/;
// These are the exact parameterized SELECTs in the existing owner catalogue
// services. New or changed statements, public reads, mutations and reporting
// are denied until explicitly reviewed. Keep the SQL layer fail-closed even
// if someone adds a route or manipulates a browser request.
export const hostedPilotReadSql=Object.freeze({
  categories:"SELECT commerce.list_admin_categories($1::uuid,$2::uuid,$3::integer,$4::integer) AS item",
  products:"SELECT commerce.list_admin_products($1::uuid,$2::uuid,$3::text,$4::integer,$5::integer) AS item",
  product:"SELECT commerce.read_admin_product($1::uuid,$2::uuid,$3::uuid) AS item",
  source:"SELECT commerce.search_admin_source_products_filtered($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::integer,$7::integer) AS item",
});
const statementArity=new Map<string,number>([[hostedPilotReadSql.categories,4],[hostedPilotReadSql.products,5],[hostedPilotReadSql.product,3],[hostedPilotReadSql.source,7]]);

export function hostedPilotConfig(env:NodeJS.ProcessEnv){
  if(env.CASA_HOSTED_MODE!=="site-test-pilot"||env.NODE_ENV!=="production"||!isReviewedSiteOrigin(env.CASA_SITE_ORIGIN))throw Error("Hosted Site Test pilot requires the reviewed canonical site");
  const ownerId=env.CASA_SITE_TEST_OWNER_ID?.toLowerCase(),key=env.TRACKIHA_SUPABASE_PUBLISHABLE_KEY;
  if(!ownerId||!uuid.test(ownerId)||!key||!publishable.test(key))throw Error("Hosted Site Test pilot requires the existing Site Test owner UUID and Supabase publishable key");
  if(env.TRACKIHA_SUPABASE_SERVER_KEY?.trim()||Object.entries(env).some(([name,value])=>/^(?:BREVO|YALIDINE|IMAGEKIT)_/.test(name)&&value?.trim()))throw Error("Remove privileged Trackiha and provider credentials from the pilot");
  const probeEnv={...env,CASA_HOSTED_MODE:"database-check"};
  const poolConfig:PoolConfig={...hostedDatabaseCheckConfig(probeEnv),application_name:"casa_djijou_site_test_pilot",idleTimeoutMillis:10000};
  return {ownerId,key,poolConfig,probeEnv};
}

export const restrictHostedPilotOwner=(authenticate:TrackihaOwnerAuthenticator,ownerId:string):TrackihaOwnerAuthenticator=>async token=>{
 const result=await authenticate(token);
 if(result.status!=="authorized")return result;
 return result.principal.role==="owner"&&result.principal.storeId.toLowerCase()===HOSTED_SITE_TEST_STORE&&result.principal.userId.toLowerCase()===ownerId?result:{status:"forbidden"};
};

type PilotConnection={query(statement:string,values?:unknown[]):Promise<{rows:unknown[]}>;release(destroy?:boolean):void};
type PilotPool={connect():Promise<PilotConnection>;end():Promise<void>;on(event:"error",listener:()=>void):unknown};

export function createHostedPilotReader(pool:PilotPool,ownerId:string):QueryExecutor{
 let pending=0;
 return {async query<Row>(statement:string,values:readonly unknown[]){
  if(statementArity.get(statement)!==values.length||values[0]!==HOSTED_SITE_TEST_STORE||values[1]!==ownerId||pending>=4)throw Error("Site Test catalogue query denied");
  pending++;let client:PilotConnection|undefined,discard=true;
  try{
   client=await pool.connect();
   // Existing reviewed SELECT RPCs lock only the scoped active owner row.
   // PostgreSQL READ ONLY disallows row locks, so permit precisely these
   // statements inside a bounded transaction and NEVER commit.
   await client.query("BEGIN");
   await client.query("SET LOCAL statement_timeout='4000ms'");
   await client.query("SET LOCAL lock_timeout='500ms'");
   await client.query("SET LOCAL idle_in_transaction_session_timeout='5000ms'");
   await client.query("SELECT set_config('casa.store_id',$1,true)",[HOSTED_SITE_TEST_STORE]);
   const result=await client.query(statement,[...values]);
   await client.query("ROLLBACK");discard=false;
   return {rows:result.rows as Row[]};
  }catch{
   if(client)try{await client.query("ROLLBACK");}catch{/* discard connection */}
   throw Error("Site Test catalogue read unavailable");
  }finally{client?.release(discard);pending--;}
 }};
}

export async function startHostedSiteTestPilot(env:NodeJS.ProcessEnv){
 const {ownerId,key,poolConfig,probeEnv}=hostedPilotConfig(env);
 await verifyHostedDatabase(probeEnv);
 const pool=new Pool(poolConfig);pool.on("error",()=>{});
 const db=createHostedPilotReader(pool,ownerId);
 const authenticateOwner=restrictHostedPilotOwner(createTrackihaOwnerAuthenticator({supabaseUrl:env.TRACKIHA_SUPABASE_URL!,apiKey:key,storeId:HOSTED_SITE_TEST_STORE}),ownerId);
 return {authenticateOwner,adminCatalogService:createAdminCatalogService(db,HOSTED_SITE_TEST_STORE),catalogDiscoveryService:createCatalogDiscoveryService(db,HOSTED_SITE_TEST_STORE),close:()=>pool.end()};
}


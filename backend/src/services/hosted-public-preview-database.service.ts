import { AsyncLocalStorage } from "node:async_hooks";
import type { QueryExecutor } from "../models/catalog/trackiha-source.model.js";
import type { TransactionalQueryExecutor } from "../models/database.model.js";
import type { HostedClientCataloguePool } from "./hosted-client-catalogue-executor.service.js";

const writable = new Set([
  "customers", "customer_sessions", "customer_email_challenges", "customer_addresses", "customer_rate_limits",
  "guest_checkout_sessions", "delivery_quotes", "location_dataset_versions", "wilayas", "wilaya_translations",
  "communes", "commune_translations", "email_outbox", "email_daily_budget",
]);
const publicFunctions = new Set(["read_public_categories","read_public_category","browse_public_catalog","read_checkout_source"]);
const accountFunctions = new Set([
  ...publicFunctions,"lock_configured_owner","read_customer_wishlist","set_customer_wishlist_item","customer_marketing_preference",
  "request_customer_email_change","confirm_customer_email_change","prepare_customer_email_change_message",
  "create_checkout_preview","checkout_integration_ready","read_admin_order_activity",
  "admin_customer_directory_list","admin_customer_directory_detail","admin_customer_directory_orders",
  "marketing_campaign_preview","marketing_campaign_prepare","marketing_confirm_unsubscribe",
  "marketing_campaign_history_list","marketing_campaign_history_detail",
]);
const ownerFunctions = new Set(["lock_configured_owner","read_admin_order_activity","admin_customer_directory_list","admin_customer_directory_detail","admin_customer_directory_orders","marketing_campaign_preview","marketing_campaign_prepare","marketing_campaign_history_list","marketing_campaign_history_detail"]);
const allowedErrors = new Set(["42501","23505","23503","23514","22023","P0002","P0003","55P03","57014","40001","40P01"]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Fixed, parameterized, transaction-local setup. A single round trip replaces
// four sequential setup calls on the bounded hosted connection. No request
// input controls the settings, and the business SQL guard still denies set_config.
export const hostedPreviewTransactionSetupSql = `SELECT
  pg_catalog.set_config('statement_timeout','5000ms',true),
  pg_catalog.set_config('lock_timeout','750ms',true),
  pg_catalog.set_config('idle_in_transaction_session_timeout','6000ms',true),
  pg_catalog.set_config('casa.store_id',$1,true)`;
const denied=()=>Object.assign(new Error("Public-preview database operation denied"),{code:"42501"});
const unavailable=()=>new Error("Public-preview database unavailable");
const safeDriverError=(error:unknown)=>{
  const code=typeof error==="object"&&error!==null&&"code" in error?error.code:undefined;
  return typeof code==="string"&&allowedErrors.has(code)?Object.assign(unavailable(),{code}):unavailable();
};

/** Defense in depth for trusted, parameterized repository SQL. This is not a
 * parser or untrusted SQL sandbox: only these application repositories receive
 * the executor, never request strings. The role/RLS scope, read-only catalogue
 * transactions and separately enforced route/DAO boundaries remain essential. */
export function assertHostedPreviewStatement(statement:string,values:readonly unknown[],storeId:string,readOnly:boolean,ownerId?:string){
  // One existing preview DAO sets a bounded local lock timeout. The executor
  // starts at the same limit; no other SET/session statement is accepted.
  if(!readOnly&&statement==="SET LOCAL lock_timeout='750ms'"&&values.length===0)return;
  if(typeof statement!=="string"||statement.length>50_000||!Array.isArray(values)||values.length>50)throw denied();
  const sql=statement.replace(/'(?:''|[^'])*'/g,"''").replace(/--[^\n]*/g,"").replace(/\/\*[\s\S]*?\*\//g,"").toLowerCase();
  if(!/^\s*(?:select|with|insert\s+into|update|delete\s+from)\b/.test(sql)||/[;\\]/.test(sql)||
    /\b(?:public|auth|storage)\s*\./.test(sql)||/\b(?:copy|truncate|alter|drop|create|grant|revoke|call|set_config|dblink\w*)\b/.test(sql))throw denied();
  if(/\bcommerce\s*\./.test(sql)&&values[0]!==storeId)throw denied();
  // Known repository SQL uses unquoted schema/table/function identifiers.
  // Any quoted mutation target or unknown schema is deliberately unsupported.
  const mutations=[...sql.matchAll(/\b(?:insert\s+into|delete\s+from|(?<!for\s)(?<!do\s)update)\s+([^\s(]+)(?=\s|\(|$)/g)];
  if(mutations.some(match=>readOnly||!match[1]!.startsWith("commerce.")||!writable.has(match[1]!.slice(9))))throw denied();
  for(const match of sql.matchAll(/\bcommerce\s*\.\s*([a-z_0-9]+)\s*\(/g)){
    const name=match[1]!;
    // INSERT target followed by column list is not a function.
    if(writable.has(name)&&mutations.some(m=>m[1]===`commerce.${name}`))continue;
    if(!(readOnly?publicFunctions:accountFunctions).has(name))throw denied();
    if(ownerFunctions.has(name)&&(!ownerId||values[1]!==ownerId))throw denied();
  }
  if(/pg_advisory/.test(sql)){
    if(readOnly||statement!=="SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))"||values.length!==2||
      typeof values[0]!=="string"||!values[0].startsWith(`casa-checkout:${storeId}:`)||
      !/^[a-f0-9]{64}$/.test(values[0].slice(`casa-checkout:${storeId}:`.length))||
      typeof values[1]!=="string"||!/^[a-f0-9]{64}$/.test(values[1]))throw denied();
  }
}

/** Shared bounded pool, acquired per transaction; no role/session scope or
 * timeout left on a recycled connection, no automatic retry. The read-only
 * catalogue connection rolls back and account-only metadata commits existing
 * commerce repository transactions. Driver details never cross the boundary. */
export function createHostedPreviewDatabase(pool:HostedClientCataloguePool,storeId:string,readOnly=false,ownerId?:string):TransactionalQueryExecutor{
  if(!uuid.test(storeId)||(ownerId!==undefined&&!uuid.test(ownerId)))throw denied();
  let pending=0;
  const context=new AsyncLocalStorage<{taint:()=>void}>();
  const noNested=()=>{const active=context.getStore();if(active){active.taint();throw denied();}};
  async function transaction<T>(work:(tx:QueryExecutor)=>Promise<T>):Promise<T>{
    noNested();
    if(pending>=4)throw unavailable();
    pending++;
    let conn:Awaited<ReturnType<HostedClientCataloguePool["connect"]>>|undefined;
    let discard=true,committing=false;
    try{
      try{
        conn=await pool.connect();
        await conn.query(readOnly?"BEGIN READ ONLY":"BEGIN");
        await conn.query(hostedPreviewTransactionSetupSql,[storeId]);
      }catch(error){throw safeDriverError(error);}
      const client=conn;
      let active=true,busy:Promise<unknown>|undefined,tainted=false;
      const taint=()=>{tainted=true;};
      const tx:QueryExecutor={async query<Row>(statement:string,values:readonly unknown[]){
        if(!active||busy||tainted){taint();throw denied();}
        try{assertHostedPreviewStatement(statement,values,storeId,readOnly,ownerId);}catch(error){taint();throw error;}
        const bound=values.map(value=>Array.isArray(value)?[...value]:value);
        const call=async()=>{
          try{return {rows:(await client.query(statement,bound)).rows as Row[]};}
          catch(error){taint();throw safeDriverError(error);}
        };
        const own=call();busy=own;
        try{return await own;}finally{busy=undefined;}
      }};
      let value:T;
      try{value=await context.run({taint},()=>work(tx));}
      finally{active=false;if(busy){taint();try{await busy;}catch{/* roll back */}}}
      if(tainted)throw denied();
      committing=!readOnly;
      try{await client.query(readOnly?"ROLLBACK":"COMMIT");}
      catch{throw unavailable();}
      discard=false;return value;
    }catch(error){
      if(conn&&!committing)try{await conn.query("ROLLBACK");}catch{/* discard */}
      // A lost COMMIT response may have persisted commerce-only account data;
      // never retry and never reveal the driver detail.
      throw committing?unavailable():error;
    }finally{try{conn?.release(discard);}catch{/* unusable connection */}finally{pending--;}}
  }
  return {transaction,query:async<Row>(statement:string,values:readonly unknown[])=>transaction(tx=>tx.query<Row>(statement,values))};
}

import { Pool } from "pg";
import { readFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { rootCertificates } from "node:tls";
import type { QueryExecutor } from "../models/catalog/trackiha-source.model.js";
import type { TransactionalQueryExecutor } from "../models/database.model.js";

/** Only dedicated role connections in the configured Supabase project are accepted.
 * Passwords and connection strings never appear in error text or logs. */
export const validateCommerceDatabaseUrl=(value:string,projectUrl:string):string=>{
  try {
    const project=new URL(projectUrl);
    const ref=/^([a-z0-9]+)\.supabase\.co$/i.exec(project.hostname)?.[1];
    const db=new URL(value);
    if(project.protocol!=="https:"||!ref||!["postgres:","postgresql:"].includes(db.protocol)||!db.username||!db.password||db.hash||db.pathname!=="/postgres")throw Error();
    const username=decodeURIComponent(db.username);
    if(/^(?:postgres|supabase_admin|service_role|anon|authenticated)(?:\.|$)/i.test(username))throw Error();
    const direct=db.hostname===`db.${ref}.supabase.co`&&username==="casa_commerce_backend"&&(!db.port||db.port==="5432");
    const pooler=db.hostname.endsWith(".pooler.supabase.com")&&username===`casa_commerce_backend.${ref}`&&db.port==="5432";
    if(!direct&&!pooler)throw Error();
    for(const [key,val] of db.searchParams){if(key!=="sslmode"||!["require","verify-full"].includes(val))throw Error();}
    // pg connectionString SSL query options can override the explicit TLS object.
    db.search="";
    return db.toString();
  }catch{throw new Error("Invalid COMMERCE_DATABASE_URL: use the dedicated commerce role and the configured Supabase direct/session pooler with verified TLS");}
};

export type CommerceDatabase=TransactionalQueryExecutor & {close():Promise<void>};

/** An optional locally trusted Supabase CA augments the Node trust roots.
 * Never take certificate paths from connection-URL options or disable
 * verification. The path must be supplied by the deployment operator. */
export const commerceTlsOptions=(caPath=process.env.COMMERCE_DATABASE_ROOT_CA):{rejectUnauthorized:true;ca?:string[]}=>{
  if(!caPath?.trim())return {rejectUnauthorized:true};
  try{
    const pem=readFileSync(caPath,"utf8");
    const blocks=pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
    if(!blocks?.length)throw Error();
    const certificates=blocks.map(block=>{
      const certificate=new X509Certificate(block);
      if(!certificate.ca)throw Error();
      return certificate.toString();
    });
    return {rejectUnauthorized:true,ca:[...new Set([...rootCertificates,...certificates])]};
  }catch{throw new Error("Invalid COMMERCE_DATABASE_ROOT_CA: configure a trusted CA certificate file");}
};
export const createCommerceDatabase=(databaseUrl:string,projectUrl:string,storeId:string,onConnectionError:()=>void=()=>{}):CommerceDatabase=>{
  const connectionString=validateCommerceDatabaseUrl(databaseUrl,projectUrl);
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(storeId))throw new Error("Invalid configured commerce store ID");
  const pool=new Pool({connectionString,ssl:commerceTlsOptions(),max:5,connectionTimeoutMillis:5000,idleTimeoutMillis:30000,application_name:"casa_djijou_backend"});
  pool.on("error",()=>onConnectionError());
  const query:QueryExecutor["query"]=async<Row>(statement:string,values:readonly unknown[])=>{
    const client=await pool.connect();
    try{
      // Session-pooler startup options are not portable; explicitly establish
      // scope on every checkout of a pooled database connection.
      await client.query("SELECT set_config('casa.store_id',$1,false),set_config('statement_timeout','10000',false)",[storeId.toLowerCase()]);
      return {rows:(await client.query(statement,[...values])).rows as Row[]};
    }finally{client.release();}
  };
  return {query,
    async transaction<T>(work:(tx:QueryExecutor)=>Promise<T>):Promise<T>{
      const client=await pool.connect();
      let discard=false;
      try{
        await client.query("BEGIN");
        await client.query("SELECT set_config('casa.store_id',$1,true),set_config('statement_timeout','10000',true)",[storeId.toLowerCase()]);
        const tx:QueryExecutor={query:async<Row>(statement:string,values:readonly unknown[])=>({rows:(await client.query(statement,[...values])).rows as Row[]})};
        const result=await work(tx);
        await client.query("COMMIT");
        return result;
      }catch(error){try{await client.query("ROLLBACK");}catch{discard=true;}throw error;}
      finally{client.release(discard);}
    },
    close:()=>pool.end(),
  };
};

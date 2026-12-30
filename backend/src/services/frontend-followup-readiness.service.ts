import type { QueryExecutor } from "../models/catalog/trackiha-source.model.js";

/** Fixed server-owned metadata contracts only. No customer, order, stock,
 * provider or gate actions. Missing/differently granted objects fail closed. */
export const createFollowupRpcReadiness=(db:QueryExecutor,storeId:string,signatures:readonly string[],privateTables:readonly string[]=[],privateHelpers:readonly string[]=[])=>async():Promise<boolean>=>{
 try{
  const {rows}=await db.query<{ready:boolean}>(`SELECT current_user='casa_commerce_backend' AND current_setting('casa.store_id',true)=$1::text
  AND NOT EXISTS(SELECT 1 FROM unnest($2::text[]) AS x(signature) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(x.signature)
   WHERE p.oid IS NULL OR NOT p.prosecdef OR pg_get_userbyid(p.proowner)<>'postgres' OR NOT has_function_privilege(current_user,p.oid,'EXECUTE')
    OR has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE') OR has_function_privilege('service_role',p.oid,'EXECUTE'))
  AND NOT EXISTS(SELECT 1 FROM unnest($3::text[]) AS x(name) LEFT JOIN pg_class c ON c.oid=to_regclass(x.name)
   WHERE c.oid IS NULL OR NOT c.relrowsecurity OR has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
   OR has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
  AND NOT EXISTS(SELECT 1 FROM unnest($4::text[]) AS x(signature) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(x.signature)
   WHERE p.oid IS NULL OR has_function_privilege(current_user,p.oid,'EXECUTE') OR has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE') OR has_function_privilege('service_role',p.oid,'EXECUTE')) AS ready`,[storeId,[...signatures],[...privateTables],[...privateHelpers]]);
  return rows.length===1&&rows[0]?.ready===true;
 }catch{return false;}
};

export const cancellationFollowupContract={rpcs:["commerce.customer_cancellation_request(uuid,uuid,text,text,text)","commerce.admin_cancellation_request(uuid,uuid,uuid,text)","commerce.list_admin_cancellation_requests(uuid,uuid,integer,integer)"],tables:["commerce.order_cancellation_requests"],helpers:["commerce.cancellation_request_view(text,uuid,timestamp with time zone,timestamp with time zone)"]} as const;
export const ownerHistoryFollowupContract=["commerce.admin_customer_directory_list(uuid,uuid,text,integer,integer)","commerce.admin_customer_directory_detail(uuid,uuid,uuid,integer,integer)","commerce.admin_customer_directory_orders(uuid,uuid,uuid,integer,integer)","commerce.marketing_campaign_history_list(uuid,uuid,text,text,text,timestamp with time zone,timestamp with time zone,integer,integer)","commerce.marketing_campaign_history_detail(uuid,uuid,uuid)"] as const;

export const discoveryFollowupContract={rpcs:["commerce.set_source_product_exclusion(uuid,uuid,uuid,boolean)","commerce.search_admin_source_products_filtered(uuid,uuid,text,text,text,integer,integer)","commerce.read_public_categories(uuid,text)","commerce.read_public_category(uuid,text,text)","commerce.browse_public_catalog(uuid,text,text,integer,integer,text,boolean,numeric,numeric,boolean,text,jsonb,text)"],tables:["commerce.source_product_exclusions"]} as const;
export const emailChangeFollowupContract={rpcs:["commerce.request_customer_email_change(uuid,text,text,text)","commerce.confirm_customer_email_change(uuid,text,uuid,text,text)","commerce.prepare_customer_email_change_message(uuid,uuid,uuid,text,uuid,integer,text,integer)"],tables:["commerce.customer_email_change_requests"]} as const;
export const createEmailChangeFollowupReadiness=(db:QueryExecutor,storeId:string)=>async():Promise<boolean>=>{
 if(!await createFollowupRpcReadiness(db,storeId,emailChangeFollowupContract.rpcs,emailChangeFollowupContract.tables)())return false;
 try{
  const {rows}=await db.query<{ready:boolean}>(`SELECT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=to_regclass('commerce.email_outbox') AND c.conname='email_outbox_kind_check' AND c.convalidated AND pg_get_constraintdef(c.oid) LIKE '%email_change_verify%' AND pg_get_constraintdef(c.oid) LIKE '%email_change_notice%')
  AND EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=to_regclass('commerce.customers') AND t.tgname='zz_casa_marketing_reverification_guard' AND t.tgenabled IN ('O','A') AND NOT t.tgisinternal)
  AND EXISTS(SELECT 1 FROM pg_index i WHERE i.indexrelid=to_regclass('commerce.customer_email_change_single_live_idx') AND i.indisunique AND i.indisvalid AND i.indpred IS NOT NULL) AS ready`,[]);
  return rows.length===1&&rows[0]?.ready===true;
 }catch{return false;}
};

/** Profiles use the existing scoped customer role, not new security-definer writes. */
export const createProfileFollowupReadiness=(db:QueryExecutor,storeId:string)=>async():Promise<boolean>=>{
 try{
  const {rows}=await db.query<{ready:boolean}>(`SELECT current_user='casa_commerce_backend' AND current_setting('casa.store_id',true)=$1::text
    AND to_regclass('commerce.customer_addresses') IS NOT NULL
    AND EXISTS (SELECT 1 FROM pg_class c WHERE c.oid=to_regclass('commerce.customer_addresses') AND c.relrowsecurity AND pg_get_userbyid(c.relowner)='postgres')
    AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=to_regclass('commerce.customer_addresses') AND p.polname='customer_addresses_store_scope' AND p.polroles=ARRAY[(SELECT oid FROM pg_roles WHERE rolname=current_user)])
    AND (SELECT count(*) FROM pg_attribute WHERE attrelid=to_regclass('commerce.customers') AND attname IN ('full_name','phone','locale') AND NOT attisdropped)=3
    AND EXISTS (SELECT 1 FROM pg_index WHERE indexrelid=to_regclass('commerce.customer_addresses_single_default_idx') AND indrelid=to_regclass('commerce.customer_addresses') AND indisunique AND indisvalid AND indpred IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r(role) WHERE has_table_privilege(r.role,to_regclass('commerce.customer_addresses'),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
    AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) x(priv) WHERE NOT has_table_privilege(current_user,to_regclass('commerce.customer_addresses'),x.priv))
    AND NOT has_table_privilege(current_user,to_regclass('commerce.customer_addresses'),'TRUNCATE,REFERENCES,TRIGGER') AS ready`,[storeId]);
  return rows.length===1&&rows[0]?.ready===true;
 }catch{return false;}
};

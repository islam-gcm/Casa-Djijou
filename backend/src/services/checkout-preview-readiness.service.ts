import type { QueryExecutor } from "../models/catalog/trackiha-source.model.js";

/** Metadata-only, fails closed on Phase 5 (new contract is absent). The final
 * migration package still needs exact fingerprints and native validation. */
export const checkoutPreviewReadinessSql=`SELECT
 current_user='casa_commerce_backend' AND current_setting('casa.store_id',true)=$1::text
 AND EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('commerce.checkout_previews') AND relrowsecurity)
 AND NOT coalesce(has_table_privilege(current_user,to_regclass('commerce.checkout_previews'),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),true)
 AND NOT coalesce(has_table_privilege('anon',to_regclass('commerce.checkout_previews'),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),true)
 AND NOT coalesce(has_table_privilege('authenticated',to_regclass('commerce.checkout_previews'),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),true)
 AND NOT coalesce(has_table_privilege('service_role',to_regclass('commerce.checkout_previews'),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),true)
 AND (SELECT bool_and(coalesce(p.prosecdef AND pg_get_userbyid(p.proowner)='postgres'
   AND has_function_privilege(current_user,p.oid,'EXECUTE') AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
   AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE') AND NOT has_function_privilege('service_role',p.oid,'EXECUTE'),false))
 FROM unnest(ARRAY['commerce.create_checkout_preview(uuid,text,uuid,text,timestamp with time zone)','commerce.lock_checkout_preview(uuid,text,uuid,uuid)','commerce.consume_checkout_preview(uuid,text,uuid,uuid)']) s(signature)
 LEFT JOIN pg_proc p ON p.oid=to_regprocedure(s.signature))
 AND (SELECT count(*)=2 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
 WHERE i.indrelid=to_regclass('commerce.checkout_previews') AND i.indisunique AND i.indisvalid AND i.indpred IS NOT NULL
 AND c.relname IN ('checkout_preview_quote_consumed_once','checkout_preview_order_consumed_once')) AS ready`;

export const createCheckoutPreviewReadiness=(db:QueryExecutor,storeId:string)=>async():Promise<boolean>=>{
 try{const {rows}=await db.query<{ready:boolean}>(checkoutPreviewReadinessSql,[storeId]);return rows.length===1&&rows[0]?.ready===true;}catch{return false;}
};

import {isReviewedSiteOrigin} from "../hosted-site-origin.js";
import {Pool,type PoolConfig} from "pg";
import type {TrackihaOwnerAuthenticator} from "../models/identity/trackiha-owner.model.js";
import {createTrackihaOwnerAuthenticator} from "./identity/trackiha-owner.service.js";
import {HOSTED_SITE_TEST_STORE,hostedDatabaseCheckConfig,verifyHostedScope} from "./hosted-database-check.service.js";
import {createHostedClientCatalogueExecutor} from "./hosted-client-catalogue-executor.service.js";
import {createAdminCatalogService} from "./admin-catalog.service.js";
import {createCatalogDiscoveryService} from "./catalog-discovery.service.js";
import {createAdminPromotionService} from "./admin-promotions.service.js";
import {createAdminSaleRuleService} from "./admin-sale-rules.service.js";
import {createImageKitCatalogService} from "./catalog-imagekit.service.js";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const publishable=/^sb_publishable_[A-Za-z0-9_-]{16,128}$/;
const reviewedProject="https://livbacvtwuppqsqeqlni.supabase.co";

/** Distinct opt-in scope, not an override of the tested Site Test mode. The
 * operator must verify real owner/store and closed individual gates in the
 * reviewed administrator preflight. Never load full server.ts in this mode. */
export function hostedClientCatalogueConfig(env:NodeJS.ProcessEnv){
 if(env.CASA_HOSTED_MODE!=="client-catalogue"||env.NODE_ENV!=="production"||!isReviewedSiteOrigin(env.CASA_SITE_ORIGIN)||env.TRACKIHA_SUPABASE_URL!==reviewedProject)throw Error("Client catalogue requires the reviewed project and canonical site");
 const storeId=env.CASA_CLIENT_STORE_ID?.toLowerCase(),ownerId=env.CASA_CLIENT_OWNER_ID?.toLowerCase(),key=env.TRACKIHA_SUPABASE_PUBLISHABLE_KEY;
 if(!storeId||!uuid.test(storeId)||storeId===HOSTED_SITE_TEST_STORE||!ownerId||!uuid.test(ownerId)||ownerId===env.CASA_SITE_TEST_OWNER_ID?.toLowerCase()||!key||!publishable.test(key))throw Error("Client catalogue requires a distinct reviewed client store and existing owner UUID, and the publishable key");
 if(env.TRACKIHA_SUPABASE_SERVER_KEY?.trim()||Object.entries(env).some(([name,value])=>/^(?:BREVO|YALIDINE)_/.test(name)&&value?.trim()))throw Error("Privileged Trackiha and email/carrier credentials are not permitted in client catalogue mode");
 // Preserve TRACKIHA_STORE_ID as Site Test for the independent database-check
 // and rollback mode; use only the explicitly configured client scope below.
 const base=hostedDatabaseCheckConfig({...env,CASA_HOSTED_MODE:"database-check"});
 const privateKey=env.IMAGEKIT_PRIVATE_KEY,urlEndpoint=env.IMAGEKIT_URL_ENDPOINT;
 if(!privateKey||!urlEndpoint)throw Error("Client catalogue management requires the reviewed ImageKit credentials");
 const imageConfig={privateKey,urlEndpoint,storeId};
 // Validate shape only, no provider call at startup.
 createImageKitCatalogService(imageConfig);
 const poolConfig:PoolConfig={...base,application_name:"casa_djijou_client_catalogue",idleTimeoutMillis:10000};
 return {storeId,ownerId,key,imageConfig,poolConfig};
}

export function restrictHostedClientOwner(authenticate:TrackihaOwnerAuthenticator,storeId:string,ownerId:string):TrackihaOwnerAuthenticator{
 return async token=>{const result=await authenticate(token);if(result.status!=="authorized")return result;
 return result.principal.role==="owner"&&result.principal.storeId===storeId&&result.principal.userId===ownerId?result:{status:"forbidden"};};
}

// Fail before listening when the existing installed catalogue contract or
// supporting RLS grants are missing. Never modify permissions to pass it.
export const hostedClientCatalogueContractSql=`SELECT
  NOT EXISTS(SELECT 1 FROM unnest(ARRAY[
   'commerce.list_admin_categories(uuid,uuid,integer,integer)',
   'commerce.list_admin_products(uuid,uuid,text,integer,integer)',
   'commerce.read_admin_product(uuid,uuid,uuid)',
   'commerce.search_admin_source_products_filtered(uuid,uuid,text,text,text,integer,integer)',
   'commerce.create_catalog_category(uuid,uuid,text,uuid,jsonb)',
   'commerce.edit_catalog_category(uuid,uuid,uuid,text,uuid,jsonb,integer)',
   'commerce.add_catalog_variant(uuid,uuid,uuid,text,jsonb)',
   'commerce.edit_catalog_variant(uuid,uuid,uuid,uuid,boolean,jsonb)',
   'commerce.create_catalog_product(uuid,uuid,jsonb)',
   'commerce.edit_catalog_product(uuid,uuid,uuid,jsonb)',
   'commerce.set_catalog_publication(uuid,uuid,uuid,text)',
   'commerce.set_source_product_exclusion(uuid,uuid,uuid,boolean)',
   'commerce.lock_configured_owner(uuid,uuid)'
  ]) AS f(signature) WHERE NOT coalesce(has_function_privilege(current_user,to_regprocedure(f.signature),'EXECUTE'),false)) AS catalogue_rpc_contract,
  NOT EXISTS(SELECT 1 FROM (VALUES
   ('commerce.products','SELECT'),('commerce.product_images','SELECT'),
   ('commerce.promotions','SELECT'),('commerce.promotions','INSERT'),('commerce.promotions','UPDATE'),
   ('commerce.promotion_eligible_products','SELECT'),('commerce.promotion_eligible_products','INSERT'),
   ('commerce.promotion_redemptions','SELECT'),
   ('commerce.product_sale_rules','SELECT'),('commerce.product_sale_rules','INSERT'),('commerce.product_sale_rules','UPDATE')
  ) AS t(name,privilege) WHERE NOT coalesce(has_table_privilege(current_user,to_regclass(t.name),t.privilege),false)) AS website_discount_and_image_contract,
  NOT EXISTS(SELECT 1 FROM unnest(ARRAY['commerce.promotions','commerce.promotion_eligible_products','commerce.promotion_redemptions','commerce.product_sale_rules']) t(name) LEFT JOIN pg_class c ON c.oid=to_regclass(t.name) WHERE c.oid IS NULL OR NOT c.relrowsecurity OR c.relowner=current_user::regrole) AS discount_rls`;
export const hostedClientCatalogueContract={sql:hostedClientCatalogueContractSql,expected:["catalogue_rpc_contract","website_discount_and_image_contract","discount_rls"] as const};

export async function startHostedClientCatalogue(env:NodeJS.ProcessEnv){
 const {storeId,ownerId,key,imageConfig,poolConfig}=hostedClientCatalogueConfig(env);
 await verifyHostedScope(poolConfig,storeId,undefined,hostedClientCatalogueContract);
 const pool=new Pool(poolConfig);pool.on("error",()=>{});
 const db=createHostedClientCatalogueExecutor(pool,storeId,ownerId);
 const authenticateOwner=restrictHostedClientOwner(createTrackihaOwnerAuthenticator({supabaseUrl:reviewedProject,apiKey:key,storeId}),storeId,ownerId);
 const image=createImageKitCatalogService(imageConfig);
 return {authenticateOwner,adminCatalogService:createAdminCatalogService(db,storeId,image.verify),catalogDiscoveryService:createCatalogDiscoveryService(db,storeId),adminPromotionService:createAdminPromotionService(db,storeId),adminSaleRuleService:createAdminSaleRuleService(db,storeId),adminImageService:image,close:()=>pool.end()};
}

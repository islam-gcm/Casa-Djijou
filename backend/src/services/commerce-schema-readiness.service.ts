import type { QueryExecutor } from "../models/catalog/trackiha-source.model.js";

export type CommerceReadinessFeatures = {
  catalogue?: boolean;
  identity?: boolean;
  wishlist?: boolean;
  consent?: boolean;
  dashboard?: boolean;
  marketingPreparation?: boolean;
  marketingDispatch?: boolean;
};

const baseSql = `SELECT current_user::text AS role,
  current_setting('casa.store_id',true) AS scope,
  EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND NOT rolinherit AND NOT rolbypassrls AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication)
    AND has_schema_privilege(current_user,'commerce','USAGE') AND NOT has_schema_privilege(current_user,'commerce','CREATE') AS role_restricted,
  to_regclass('commerce.product_images') IS NOT NULL
    AND to_regclass('commerce.product_variants') IS NOT NULL
    AND to_regclass('commerce.customer_rate_limits') IS NOT NULL
    AND to_regclass('commerce.email_daily_budget') IS NOT NULL AS base_ready,
  to_regclass('commerce.products') IS NOT NULL
    AND to_regclass('commerce.product_translations') IS NOT NULL
    AND to_regclass('commerce.categories') IS NOT NULL
    AND to_regclass('commerce.product_categories') IS NOT NULL
    AND to_regclass('commerce.variant_option_values') IS NOT NULL
    AND to_regclass('commerce.option_values') IS NOT NULL AS catalogue_ready,
  to_regclass('commerce.customers') IS NOT NULL
    AND to_regclass('commerce.customer_sessions') IS NOT NULL
    AND to_regclass('commerce.customer_email_challenges') IS NOT NULL
    AND to_regclass('commerce.email_outbox') IS NOT NULL AS identity_ready`;

// Fixed, exact signatures only. to_regprocedure resolves overloads by argument
// types; has_function_privilege checks the effective login role, including grants.
const rpcSql = `SELECT
  (SELECT bool_and(coalesce(has_function_privilege(current_user,to_regprocedure(signature),'EXECUTE'),false)) FROM unnest(ARRAY[
    'commerce.read_checkout_source(uuid,uuid[],text)', 'commerce.lock_configured_owner(uuid,uuid)',
    'commerce.create_catalog_category(uuid,uuid,text,uuid,jsonb)', 'commerce.create_catalog_product(uuid,uuid,jsonb)',
    'commerce.edit_catalog_product(uuid,uuid,uuid,jsonb)', 'commerce.set_catalog_publication(uuid,uuid,uuid,text)',
    'commerce.list_admin_categories(uuid,uuid,integer,integer)', 'commerce.list_admin_products(uuid,uuid,text,integer,integer)',
    'commerce.read_admin_product(uuid,uuid,uuid)', 'commerce.search_admin_source_products(uuid,uuid,text,text,integer,integer)',
    'commerce.edit_catalog_category(uuid,uuid,uuid,text,uuid,jsonb,integer)', 'commerce.add_catalog_variant(uuid,uuid,uuid,text,jsonb)',
    'commerce.edit_catalog_variant(uuid,uuid,uuid,uuid,boolean,jsonb)']) AS rpc(signature)) AS catalogue_rpc,
  (to_regprocedure('commerce.read_admin_order_activity(uuid,uuid,timestamp with time zone,timestamp with time zone)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.read_admin_order_activity(uuid,uuid,timestamp with time zone,timestamp with time zone)'),'EXECUTE')) AS dashboard_rpc,
  (to_regprocedure('commerce.read_channel_merchandise_totals(uuid,uuid,timestamp with time zone,timestamp with time zone)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.read_channel_merchandise_totals(uuid,uuid,timestamp with time zone,timestamp with time zone)'),'EXECUTE')) AS channel_report_rpc,
  (to_regprocedure('commerce.read_customer_wishlist(uuid,text)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.read_customer_wishlist(uuid,text)'),'EXECUTE')) AS wishlist_read_rpc,
  (to_regprocedure('commerce.set_customer_wishlist_item(uuid,text,uuid,boolean)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.set_customer_wishlist_item(uuid,text,uuid,boolean)'),'EXECUTE')) AS wishlist_set_rpc,
  (to_regprocedure('commerce.customer_marketing_preference(uuid,text,boolean)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.customer_marketing_preference(uuid,text,boolean)'),'EXECUTE')) AS consent_rpc,
  (to_regprocedure('commerce.marketing_campaign_preview(uuid,uuid)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.marketing_campaign_preview(uuid,uuid)'),'EXECUTE')) AS marketing_preview_rpc,
  (to_regprocedure('commerce.marketing_campaign_prepare(uuid,uuid,uuid,text,text,text,text,integer)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.marketing_campaign_prepare(uuid,uuid,uuid,text,text,text,text,integer)'),'EXECUTE')) AS marketing_prepare_rpc,
  (to_regprocedure('commerce.marketing_confirm_unsubscribe(uuid,text)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.marketing_confirm_unsubscribe(uuid,text)'),'EXECUTE')) AS marketing_unsubscribe_rpc,
  (to_regprocedure('commerce.marketing_dispatch_ready(uuid)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.marketing_dispatch_ready(uuid)'),'EXECUTE')) AS dispatch_ready_rpc,
  (to_regprocedure('commerce.marketing_dispatch_release(uuid,uuid,uuid,uuid,integer,timestamp with time zone)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.marketing_dispatch_release(uuid,uuid,uuid,uuid,integer,timestamp with time zone)'),'EXECUTE')) AS dispatch_release_rpc,
  (to_regprocedure('commerce.marketing_dispatch_cancel(uuid,uuid,uuid)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.marketing_dispatch_cancel(uuid,uuid,uuid)'),'EXECUTE')) AS dispatch_cancel_rpc,
  (to_regprocedure('commerce.marketing_dispatch_status(uuid,uuid,uuid)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.marketing_dispatch_status(uuid,uuid,uuid)'),'EXECUTE')) AS dispatch_status_rpc,
  (to_regprocedure('commerce.marketing_dispatch_claim(uuid)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.marketing_dispatch_claim(uuid)'),'EXECUTE')) AS dispatch_claim_rpc,
  (to_regprocedure('commerce.marketing_dispatch_authorize(uuid,uuid,text)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.marketing_dispatch_authorize(uuid,uuid,text)'),'EXECUTE')) AS dispatch_authorize_rpc,
  (to_regprocedure('commerce.marketing_dispatch_skip(uuid,uuid)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.marketing_dispatch_skip(uuid,uuid)'),'EXECUTE')) AS dispatch_skip_rpc,
  (to_regprocedure('commerce.marketing_dispatch_finish(uuid,uuid,text,text)') IS NOT NULL AND has_function_privilege(current_user,to_regprocedure('commerce.marketing_dispatch_finish(uuid,uuid,text,text)'),'EXECUTE')) AS dispatch_finish_rpc,
  EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc f ON f.oid=t.tgfoid
    WHERE n.nspname='commerce' AND c.relname='customers' AND t.tgname='zz_casa_marketing_reverification_guard'
      AND NOT t.tgisinternal AND t.tgenabled='O' AND t.tgtype=17
      AND f.prosecdef AND pg_get_userbyid(f.proowner)='postgres'
      AND NOT has_function_privilege(current_user,f.oid,'EXECUTE')
      AND NOT has_function_privilege('anon',f.oid,'EXECUTE')
      AND NOT has_function_privilege('authenticated',f.oid,'EXECUTE')
      AND NOT has_function_privilege('service_role',f.oid,'EXECUTE')
      AND t.tgfoid=to_regprocedure('commerce.invalidate_marketing_consent_on_reverification()')
      AND t.tgattr::text=(SELECT string_agg(attnum::text,' ' ORDER BY CASE attname WHEN 'email' THEN 1 ELSE 2 END) FROM pg_attribute WHERE attrelid=c.oid AND attname IN ('email','email_verified_at') AND NOT attisdropped))
    AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=to_regclass('commerce.marketing_consent_events')
      AND a.attname='source' AND a.atttypid='text'::regtype AND a.attnotnull AND NOT a.attisdropped)
    AND EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=to_regclass('commerce.marketing_consent_events')
      AND c.conname='marketing_consent_event_source_check' AND c.contype='c' AND c.convalidated) AS reverification_guard`;

type BaseRow = { role: string; scope: string | null; role_restricted: boolean; base_ready: boolean; catalogue_ready: boolean; identity_ready: boolean };
type RpcRow = Record<string, boolean>;

export const createCommerceSchemaReadiness = (db: QueryExecutor, storeId: string) => {
  const validate = async (features: CommerceReadinessFeatures): Promise<boolean> => {
    try {
      const base = await db.query<BaseRow>(baseSql, []);
      const row = base.rows[0];
      if (base.rows.length !== 1 || row?.role !== "casa_commerce_backend" ||
          row.scope !== storeId.toLowerCase() || row.role_restricted !== true || row.base_ready !== true) return false;
      if (features.catalogue && row.catalogue_ready !== true) return false;
      if (features.identity && row.identity_ready !== true) return false;
      const needsRpc = features.catalogue || features.dashboard || features.wishlist || features.consent || features.marketingPreparation || features.marketingDispatch;
      if (!needsRpc) return true;
      const rpc = await db.query<RpcRow>(rpcSql, []);
      const r = rpc.rows[0];
      if (rpc.rows.length !== 1 || !r) return false;
      const required = [
        [features.catalogue, "catalogue_rpc"], [features.dashboard, "dashboard_rpc"], [features.dashboard, "channel_report_rpc"],
        [features.wishlist, "wishlist_read_rpc"], [features.wishlist, "wishlist_set_rpc"],
        [features.consent, "consent_rpc"], [features.consent, "marketing_unsubscribe_rpc"],
        [features.consent, "reverification_guard"],
        [features.marketingPreparation, "marketing_preview_rpc"], [features.marketingPreparation, "marketing_prepare_rpc"],
        [features.marketingDispatch, "dispatch_ready_rpc"], [features.marketingDispatch, "dispatch_release_rpc"],
        [features.marketingDispatch, "dispatch_cancel_rpc"], [features.marketingDispatch, "dispatch_status_rpc"],
        [features.marketingDispatch, "dispatch_claim_rpc"], [features.marketingDispatch, "dispatch_authorize_rpc"],
        [features.marketingDispatch, "dispatch_skip_rpc"], [features.marketingDispatch, "dispatch_finish_rpc"],
        [features.marketingDispatch, "reverification_guard"],
      ] as const;
      return required.every(([enabled, name]) => !enabled || r[name] === true);
    } catch { return false; }
  };
  return {
    async require(features: CommerceReadinessFeatures): Promise<void> {
      if (!await validate(features)) throw new Error("Commerce database capability readiness check failed");
    },
    dispatchReady: () => validate({ marketingDispatch: true }),
  };
};

export const commerceSchemaReadinessSql = { base: baseSql, rpc: rpcSql };


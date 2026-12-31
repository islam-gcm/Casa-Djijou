import { Pool, type PoolConfig } from "pg";
import { commerceTlsOptions, validateCommerceDatabaseUrl } from "./database.service.js";

// The first hosted database connection is limited to the existing test store.
// It is not a real-client read/pilot, and it never initializes the application
// database pool, owner authenticator, business routes, or provider workers.
export const HOSTED_SITE_TEST_STORE = "135d5f1d-5e4b-4263-ac82-aa7b2c616c8c";

export function hostedDatabaseCheckConfig(env: NodeJS.ProcessEnv): PoolConfig {
  if (env.CASA_HOSTED_MODE !== "database-check" || env.NODE_ENV !== "production" ||
      env.TRACKIHA_STORE_ID?.toLowerCase() !== HOSTED_SITE_TEST_STORE) {
    throw new Error("Hosted database verification requires the reviewed Site Test scope");
  }
  if (Object.entries(env).some(([key,value]) =>
    (/^COMMERCE_.*_ENABLED$/.test(key) || /^COMMERCE_CLIENT_DEMO_(READ_ONLY|SOURCE_ONLY)$/.test(key)) &&
    value !== undefined && value !== "" && value !== "false") || env.TRACKIHA_DEVELOPMENT_BARCODES?.trim()) {
    throw new Error("Hosted database verification requires all commerce and demo switches disabled");
  }
  if (!env.COMMERCE_DATABASE_URL || !env.TRACKIHA_SUPABASE_URL || !env.COMMERCE_DATABASE_ROOT_CA?.trim()) {
    throw new Error("Hosted database verification requires the dedicated URL, project URL and trusted CA file");
  }
  return {
    connectionString: validateCommerceDatabaseUrl(env.COMMERCE_DATABASE_URL, env.TRACKIHA_SUPABASE_URL),
    ssl: commerceTlsOptions(env.COMMERCE_DATABASE_ROOT_CA),
    max: 1, connectionTimeoutMillis: 8000, query_timeout: 12000,
    application_name: "casa_djijou_hosted_readonly_check",
  };
}

// Fixed catalogue metadata and the two reviewed non-locking readiness RPCs.
// checkout_integration_ready=false proves the complete checkout gate is not
// open; it does NOT prove that every individual database gate is absent.
// Never call automatic_delivery_ready (it takes locks) or the report reader.
export const hostedDatabaseChecksSql = `SELECT
  current_setting('transaction_read_only')='on' AS read_only_transaction,
  session_user::text='casa_commerce_backend' AND current_user::text='casa_commerce_backend' AS restricted_role,
  current_setting('casa.store_id',true)=$1::text AS site_test_scope,
  EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=current_user AND rolcanlogin AND NOT rolinherit AND NOT rolbypassrls AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication)
    AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=current_user::regrole) AS role_limits_ok,
  has_schema_privilege(current_user,'commerce','USAGE') AND NOT has_schema_privilege(current_user,'commerce','CREATE')
    AND NOT has_schema_privilege(current_user,'public','CREATE')
    AND NOT has_schema_privilege('anon','commerce','USAGE') AND NOT has_schema_privilege('authenticated','commerce','USAGE') AND NOT has_schema_privilege('service_role','commerce','USAGE') AS schema_isolation,
  NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','auth','storage') AND c.relkind IN ('r','p','v','m','f') AND has_schema_privilege(current_user,n.oid,'USAGE') AND (has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) AS no_direct_trackiha_tables,
  NOT EXISTS(SELECT 1 FROM unnest(ARRAY['commerce.products','commerce.categories','commerce.customers','commerce.orders','commerce.product_images','commerce.product_variants','commerce.checkout_previews','commerce.customer_addresses']) t(name) LEFT JOIN pg_catalog.pg_class c ON c.oid=to_regclass(t.name) WHERE c.oid IS NULL OR NOT c.relrowsecurity OR c.relowner=current_user::regrole) AS commerce_rls,
  coalesce(has_function_privilege(current_user,to_regprocedure('commerce.read_prelaunch_channel_merchandise_totals(uuid,uuid,timestamptz,timestamptz)'),'EXECUTE'),false) AS phase7_reader_contract,
  NOT commerce.checkout_integration_ready($1::uuid) AS checkout_integration_disabled,
  NOT commerce.marketing_dispatch_ready($1::uuid) AS marketing_dispatch_disabled`;

const expected = ["read_only_transaction","restricted_role","site_test_scope","role_limits_ok","schema_isolation","no_direct_trackiha_tables","commerce_rls","phase7_reader_contract","checkout_integration_disabled","marketing_dispatch_disabled"] as const;

type ProbeConnection = { query(statement: string, values?: unknown[]): Promise<{rows: Record<string,unknown>[]}>; release(destroy?: boolean): void };
type ProbePool = { connect(): Promise<ProbeConnection>; end(): Promise<void>; on(event: "error", listener: () => void): unknown };

export async function verifyHostedDatabase(env: NodeJS.ProcessEnv, makePool: (config: PoolConfig) => ProbePool = config => new Pool(config)): Promise<void> {
  await verifyHostedScope(hostedDatabaseCheckConfig(env),HOSTED_SITE_TEST_STORE,makePool);
}

/** Shared internal metadata-only probe. The callers independently validate
 * mode and scope; database-check remains pinned to Site Test. Never execute
 * business reads/writes or provider operations from this probe. */
export async function verifyHostedScope(config:PoolConfig,scope:string,makePool:(config:PoolConfig)=>ProbePool=config=>new Pool(config), additional?:{sql:string;expected:readonly string[]}):Promise<void>{
  const pool = makePool(config);
  pool.on("error",()=>{});
  let client: ProbeConnection | undefined;
  let stage = "connection";
  try {
    client = await pool.connect();
    stage = "read_only_transaction";
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY");
    await client.query("SET LOCAL statement_timeout='5000ms'");
    await client.query("SET LOCAL lock_timeout='1000ms'");
    await client.query("SELECT set_config('casa.store_id',$1,true)",[scope]);
    stage = "metadata";
    const {rows} = await client.query(hostedDatabaseChecksSql,[scope]);
    const failed = expected.filter(key=>rows[0]?.[key]!==true);
    if (rows.length!==1 || Object.keys(rows[0]??{}).length!==expected.length || failed.length) {
      stage = `metadata:${failed.join(',')||'unexpected_result'}`;
      throw new Error();
    }
    if(additional){
      stage="catalogue_contract";
      const {rows}=await client.query(additional.sql);
      const failed=additional.expected.filter(key=>rows[0]?.[key]!==true);
      if(rows.length!==1||Object.keys(rows[0]??{}).length!==additional.expected.length||failed.length){stage=`catalogue_contract:${failed.join(',')||'unexpected_result'}`;throw new Error();}
    }
  } catch {
    // Never propagate driver errors (which can contain credentials/DB details).
    throw new Error(`Hosted ${additional?"client catalogue":"Site Test"} database verification failed (${stage})`);
  } finally {
    if(client) {
      // Always discard this single connection, even if rollback could not be
      // acknowledged. There is no COMMIT and no remaining pool after startup.
      try { await client.query("ROLLBACK"); } catch { /* discard session */ }
      client.release(true);
    }
    await pool.end().catch(()=>{throw new Error("Hosted database verification could not close the connection");});
  }
}

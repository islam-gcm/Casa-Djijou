/* Test-only defense in depth. No mutation routes or provider diagnostics. */
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const exactPaths=new Set([
 '/api/v1/health','/api/v1/admin/session',
 '/api/v1/admin/catalog/categories','/api/v1/admin/catalog/products','/api/v1/admin/catalog/source-products',
 '/api/v1/admin/promotions','/api/v1/admin/sale-rules','/api/v1/admin/orders','/api/v1/admin/cancellation-requests',
 '/api/v1/admin/dashboard/order-activity','/api/v1/admin/finance/channel-merchandise','/api/v1/admin/finance/online-merchandise',
 '/api/v1/admin/customers','/api/v1/admin/marketing/campaigns','/api/v1/admin/marketing/campaigns/preview',
 '/api/v1/catalog/categories','/api/v1/catalog/products'
]);
const dynamicPaths=[
 new RegExp('^/api/v1/admin/catalog/products/'+uuid+'$','i'),
 new RegExp('^/api/v1/admin/orders/'+uuid+'(?:/delivery-correction)?$','i'),
 new RegExp('^/api/v1/admin/cancellation-requests/'+uuid+'$','i'),
 new RegExp('^/api/v1/admin/customers/'+uuid+'(?:/orders)?$','i'),
 new RegExp('^/api/v1/admin/marketing/campaigns/'+uuid+'(?:/status)?$','i'),
 /^\/api\/v1\/catalog\/(?:categories|products)\/[a-z0-9]+(?:-[a-z0-9]+)*$/
];
export function allowedPilotRequest(method,raw) {
 if(method!=='GET'||typeof raw!=='string'||!raw.startsWith('/api/v1/')||raw.length>4096)return false;
 const path=raw.split('?')[0];
 if(!path||/[\\%#\u0000-\u0020]/.test(path)||path.includes('//')||path.includes('/../')||path.includes('/./'))return false;
 return exactPaths.has(path)||dynamicPaths.some(pattern=>pattern.test(path));
}
const readFunctions=new Set([
 'lock_configured_owner','list_admin_categories','list_admin_products','read_admin_product','search_admin_source_products','search_admin_source_products_filtered',
 'read_public_categories','read_public_category','browse_public_catalog',
 'read_admin_order_activity','read_channel_merchandise_totals','read_online_delivery_correction','read_online_merchandise_totals',
 'admin_customer_directory_detail','admin_customer_directory_list','admin_customer_directory_orders','admin_cancellation_request','list_admin_cancellation_requests',
 'marketing_campaign_history_detail','marketing_campaign_history_list','marketing_campaign_preview','marketing_dispatch_status'
]);
export function assertReadSql(statement,values) {
 if(typeof statement!=='string'||!Array.isArray(values))throw Error('READ_ONLY_TEST_SQL_BLOCKED');
 if(/^SET LOCAL lock_timeout='\d+ms'$/i.test(statement.trim()))return;
 if(!/^\s*SELECT\b/i.test(statement)||/;|--|\/\*|\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|CREATE|DROP|COPY|CALL|DO|MERGE|GRANT|REVOKE|NEXTVAL|SETVAL|PG_ADVISORY_LOCK|PG_SLEEP)\b/i.test(statement))throw Error('READ_ONLY_TEST_SQL_BLOCKED');
 const calls=[...statement.matchAll(/\bcommerce\.([a-z_0-9]+)\s*\(/gi)].map(m=>m[1].toLowerCase());
 if(calls.some(name=>!readFunctions.has(name)))throw Error('READ_ONLY_TEST_SQL_BLOCKED');
 if(calls.includes('admin_cancellation_request')&&values[3]!=='read')throw Error('READ_ONLY_TEST_SQL_BLOCKED');
}
export function validatePilotEnvironment(cfg,expectedStore) {
 if(!expectedStore||cfg.TRACKIHA_STORE_ID?.toLowerCase()!==expectedStore.toLowerCase())throw Error('SITE_TEST_SCOPE_REQUIRED');
 if(Object.entries(cfg).some(([k,v])=>/^COMMERCE_.*ENABLED$/.test(k)&&v!==''&&v!=='false'))throw Error('KEEP_ALL_COMMERCE_GATES_OFF');
 if(!cfg.TRACKIHA_SUPABASE_URL||!cfg.TRACKIHA_SUPABASE_SERVER_KEY||!cfg.COMMERCE_DATABASE_URL)throw Error('SITE_TEST_CONFIGURATION_REQUIRED');
}
/* The reviewed owner reads acquire short membership locks. Every read
   transaction is rolled back even on success; the driver never commits it. */
export function rollbackReadAdapter(database) {
 function transaction(work) {
  const rollback=Symbol('pilot.rollback');
  let output;
  return database.transaction(async tx=>{
   await tx.query("SET LOCAL lock_timeout='500ms'",[]);
   const reader={query:(statement,values)=>{assertReadSql(statement,values);return tx.query(statement,values);}};
   output=await work(reader);
   throw rollback;
  }).catch(error=>{if(error===rollback)return output;throw error;});
 }
 return {transaction,query:(statement,values)=>transaction(tx=>tx.query(statement,values)),close:()=>database.close()};
}

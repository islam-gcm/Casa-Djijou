/* Fixed acceptance scenario; never a general-purpose write API. Site Test only.
   Uses the existing reviewed catalogue service and commerce-owned RPCs.
   No production gate changes, provider clients, or Trackiha DML. */
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {rollbackReadAdapter} from './site-test-readonly-policy.mjs';

export const rollbackPath='/api/v1/admin/site-test/rollback-check';
export const allowedRollbackRequest=(method,path)=>method==='POST'&&path===rollbackPath;
const barcode='0000000003056';
const statements=new Set([
 'SELECT commerce.list_admin_categories($1::uuid,$2::uuid,$3::integer,$4::integer) AS item',
 'SELECT commerce.read_admin_product($1::uuid,$2::uuid,$3::uuid) AS item',
 'SELECT commerce.search_admin_source_products_filtered($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::integer,$7::integer) AS item',
 'SELECT commerce.create_catalog_category($1::uuid,$2::uuid,$3,$4::uuid,$5::jsonb) AS id',
 'SELECT commerce.edit_catalog_category($1::uuid,$2::uuid,$3::uuid,$4::text,$5::uuid,$6::jsonb,$7::integer) AS changed',
 'SELECT commerce.set_source_product_exclusion($1::uuid,$2::uuid,$3::uuid,$4::boolean) AS changed',
 'SELECT commerce.create_catalog_product($1::uuid,$2::uuid,$3::jsonb) AS id',
 'SELECT commerce.edit_catalog_product($1::uuid,$2::uuid,$3::uuid,$4::jsonb) AS changed',
 'SELECT commerce.edit_catalog_variant($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::boolean,$6::jsonb) AS changed',
]);
export function assertScenarioSql(statement,values,store,user) {
 if(!statements.has(statement)||!Array.isArray(values)||values[0]!==store||values[1]!==user)
  throw Error('ROLLBACK_SQL_BLOCKED');
}
const requireCheck=(value,stage)=>{if(!value)throw Error(stage);};
const names={fr:'Test temporaire',ar:'اختبار مؤقت',en:'Temporary test'};
const updatedNames={fr:'Test temporaire modifié',ar:'اختبار مؤقت معدل',en:'Temporary test edited'};
const search={barcode,match:'exact',status:'all',limit:'10',offset:'0'};
const categories=async (catalog,owner)=>{
 const result=await catalog.listCategories(owner,{limit:'100',offset:'0'});
 requireCheck(result.status==='available'&&!result.page.hasMore,'CATEGORY_READ');
 return result.items;
};
const source=async(discovery,owner)=>{
 const result=await discovery.sourceProducts(owner,search);
 requireCheck(result.status==='available'&&!result.page.hasMore&&result.items.length<=1,'SOURCE_READ');
 return result.items[0]??null;
};
const eligible=row=>row&&typeof row.name==='string'&&row.name.startsWith('[TEST] ')&&row.barcode===barcode&&
 row.mappingConflict===false&&row.excluded===false&&!row.mappedProductId&&!row.mappedVariantId;
const same=(before,after,stage)=>requireCheck(isDeepStrictEqual(before,after),stage);

export async function runRollbackScenario({database,scope,owner,createCatalog,createDiscovery}) {
 requireCheck(owner.role==='owner'&&owner.storeId===scope&&typeof owner.userId==='string','SITE_TEST_OWNER_REQUIRED');
 const rollback=Symbol('deliberate rollback');
 const slug='site-test-rollback-'+randomUUID();
 const checks=[];
 const pass=key=>checks.push({key,status:'passed'});
 let baselineCategories,baselineSource,productId,categoryId;
 const readonly=rollbackReadAdapter(database);
 const readCatalog=createCatalog(readonly,scope);
 const readDiscovery=createDiscovery(readonly,scope);
 // Bound every statement and the maximum connection-idle time. Never commit.
 try {
  await database.transaction(async tx=>{
   await tx.query("SET LOCAL lock_timeout='500ms'",[]);
   await tx.query("SET LOCAL statement_timeout='3000ms'",[]);
   await tx.query("SET LOCAL idle_in_transaction_session_timeout='5000ms'",[]);
   const executor={query:(statement,values)=>{
    assertScenarioSql(statement,values,scope,owner.userId);
    return tx.query(statement,values);
   }};
   const catalog=createCatalog(executor,scope),discovery=createDiscovery(executor,scope);
   baselineCategories=await categories(catalog,owner);
   baselineSource=await source(discovery,owner);
   const category=await catalog.createCategory(owner,{slug,parentId:null,names});
   requireCheck(category.status==='created','CATEGORY_CREATE');
   categoryId=category.id;
   requireCheck((await categories(catalog,owner)).some(c=>c.id===categoryId&&c.slug===slug),'CATEGORY_READBACK');
   pass('category_create');
   requireCheck((await catalog.editCategory(owner,categoryId,{slug,parentId:null,names:updatedNames,sortOrder:37})).status==='updated','CATEGORY_EDIT');
   requireCheck((await categories(catalog,owner)).some(c=>c.id===categoryId&&c.sortOrder===37),'CATEGORY_EDIT_READBACK');
   pass('category_edit');
   if(eligible(baselineSource)){
    const sourceId=baselineSource.sourceProductId;
    requireCheck((await discovery.excludeSource(owner,sourceId,{excluded:true})).status==='updated','SOURCE_EXCLUDE');
    requireCheck((await source(discovery,owner))?.excluded===true,'SOURCE_EXCLUDE_READBACK');
    requireCheck((await discovery.excludeSource(owner,sourceId,{excluded:false})).status==='updated','SOURCE_REINCLUDE');
    same(baselineSource,await source(discovery,owner),'SOURCE_REINCLUDE_READBACK');
    pass('source_exclusion');
    const metadata={slug:slug+'-product',names,descriptions:{fr:'',ar:'',en:''},categoryIds:[categoryId],images:[]};
    const product=await catalog.createProduct(owner,{...metadata,variants:[{barcode,options:[]}]});
    requireCheck(product.status==='created','DRAFT_CREATE');
    productId=product.id;
    const read=await catalog.readProduct(owner,productId);
    requireCheck(read.status==='available'&&read.item.status==='draft'&&read.item.variants?.length===1&&read.item.variants[0].barcode===barcode,'DRAFT_READBACK');
    const variantId=read.item.variants[0].id;
    const mapped=await source(discovery,owner);
    requireCheck(mapped?.mappedProductId===productId&&mapped?.mappedVariantId===variantId,'BARCODE_MAPPING');
    same(baselineSource.basePriceDzd,mapped.basePriceDzd,'SOURCE_PRICE');
    same(baselineSource.availability,mapped.availability,'SOURCE_STOCK');
    pass('barcode_import');
    requireCheck((await catalog.editProduct(owner,productId,{...metadata,names:updatedNames})).status==='updated','DRAFT_EDIT');
    requireCheck((await catalog.editVariant(owner,productId,variantId,{active:false,options:[]})).status==='updated','VARIANT_DISABLE');
    const changed=await catalog.readProduct(owner,productId);
    requireCheck(changed.status==='available'&&changed.item.status==='draft'&&changed.item.variants[0].active===false,'DRAFT_EDIT_READBACK');
    pass('draft_edit');
   } else {
    for(const key of ['source_exclusion','barcode_import','draft_edit'])checks.push({key,status:'skipped'});
   }
   throw rollback;
  });
  // A transaction adapter that returns normally is not acceptable.
  throw Error('ROLLBACK_NOT_OBSERVED');
 } catch(error) {
  if(error!==rollback)throw error;
 }
 // These reads use independent rollback-only SQL transactions after rollback.
 same(baselineCategories,await categories(readCatalog,owner),'CATEGORY_ROLLBACK_VERIFICATION');
 same(baselineSource,await source(readDiscovery,owner),'SOURCE_ROLLBACK_VERIFICATION');
 if(productId){
  const read=await readCatalog.readProduct(owner,productId);
  requireCheck(read.status==='rejected'&&read.reason==='NOT_FOUND','DRAFT_ROLLBACK_VERIFICATION');
 }
 requireCheck(Boolean(categoryId),'CATEGORY_NOT_TESTED');
 pass('rollback_verified');
 return {checks};
}

import { AsyncLocalStorage } from "node:async_hooks";
import type { QueryExecutor } from "../models/catalog/trackiha-source.model.js";
import type { TransactionalQueryExecutor } from "../models/database.model.js";

/** Exact reviewed SQL only. SELECT RPCs that modify commerce metadata are
 * classified as writes; a SELECT prefix is not evidence of read-only behavior.
 * All values remain bound parameters. No SQL rewriting/heuristic matching. */
export const hostedClientCatalogueSql = Object.freeze({
  categories: "SELECT commerce.list_admin_categories($1::uuid,$2::uuid,$3::integer,$4::integer) AS item",
  products: "SELECT commerce.list_admin_products($1::uuid,$2::uuid,$3::text,$4::integer,$5::integer) AS item",
  product: "SELECT commerce.read_admin_product($1::uuid,$2::uuid,$3::uuid) AS item",
  source: "SELECT commerce.search_admin_source_products_filtered($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::integer,$7::integer) AS item",
  imageRefs: "SELECT provider_file_id AS \"fileId\",path_or_url AS url FROM commerce.product_images WHERE store_id=$1::uuid AND product_id=$2::uuid AND status='active' LIMIT 31",
  createCategory: "SELECT commerce.create_catalog_category($1::uuid,$2::uuid,$3,$4::uuid,$5::jsonb) AS id",
  editCategory: "SELECT commerce.edit_catalog_category($1::uuid,$2::uuid,$3::uuid,$4::text,$5::uuid,$6::jsonb,$7::integer) AS changed",
  addVariant: "SELECT commerce.add_catalog_variant($1::uuid,$2::uuid,$3::uuid,$4::text,$5::jsonb) AS id",
  editVariant: "SELECT commerce.edit_catalog_variant($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::boolean,$6::jsonb) AS changed",
  createProduct: "SELECT commerce.create_catalog_product($1::uuid,$2::uuid,$3::jsonb) AS id",
  editProduct: "SELECT commerce.edit_catalog_product($1::uuid,$2::uuid,$3::uuid,$4::jsonb) AS changed",
  publication: "SELECT commerce.set_catalog_publication($1::uuid,$2::uuid,$3::uuid,$4::text) AS changed",
  exclusion: "SELECT commerce.set_source_product_exclusion($1::uuid,$2::uuid,$3::uuid,$4::boolean) AS changed",
  ownerLock: "SELECT commerce.lock_configured_owner($1::uuid,$2::uuid) AS allowed",
  promotionProducts: "SELECT id FROM commerce.products WHERE store_id=$1::uuid AND id=ANY($2::uuid[]) AND status<>'archived'",
  insertPromotion: `INSERT INTO commerce.promotions(store_id,code,discount_kind,fixed_amount_minor,percentage_basis_points,starts_at,ends_at,total_usage_limit)
          VALUES($1::uuid,$2,$3,$4::bigint,$5::integer,$6::timestamptz,$7::timestamptz,$8::integer) RETURNING id`,
  promotionEligibility: "INSERT INTO commerce.promotion_eligible_products(store_id,promotion_id,product_id) SELECT $1::uuid,$2::uuid,id FROM unnest($3::uuid[]) AS ids(id)",
  listPromotions: `SELECT p.id,p.code,p.discount_kind,p.fixed_amount_minor::text,p.percentage_basis_points,p.starts_at,p.ends_at,p.total_usage_limit,p.active,
        (SELECT count(*)::text FROM commerce.promotion_redemptions r WHERE r.store_id=p.store_id AND r.promotion_id=p.id) AS used,
        (SELECT coalesce(jsonb_agg(x.product_id ORDER BY x.product_id),'[]'::jsonb) FROM commerce.promotion_eligible_products x WHERE x.store_id=p.store_id AND x.promotion_id=p.id) AS product_ids
        FROM commerce.promotions p WHERE store_id=$1::uuid ORDER BY created_at DESC,id LIMIT 500`,
  deactivatePromotion: "UPDATE commerce.promotions SET active=false,updated_at=clock_timestamp() WHERE store_id=$1::uuid AND id=$2::uuid RETURNING id",
  saleProduct: "SELECT id FROM commerce.products WHERE store_id=$1::uuid AND id=$2::uuid AND status<>'archived'",
  expireSales: "UPDATE commerce.product_sale_rules SET active=false,deactivated_at=clock_timestamp() WHERE store_id=$1::uuid AND product_id=$2::uuid AND active AND ends_at<=clock_timestamp()",
  insertSale: "INSERT INTO commerce.product_sale_rules(store_id,product_id,discount_kind,fixed_amount_minor,percentage_basis_points,starts_at,ends_at) VALUES($1::uuid,$2::uuid,$3,$4::bigint,$5::integer,$6::timestamptz,$7::timestamptz) RETURNING id",
  listSales: "SELECT id,product_id,discount_kind,fixed_amount_minor::text,percentage_basis_points,starts_at,ends_at,active FROM commerce.product_sale_rules WHERE store_id=$1::uuid ORDER BY created_at DESC,id LIMIT 500",
  deactivateSale: "UPDATE commerce.product_sale_rules SET active=false,deactivated_at=COALESCE(deactivated_at,clock_timestamp()) WHERE store_id=$1::uuid AND id=$2::uuid RETURNING id",
});
const sql = hostedClientCatalogueSql;
type Key = keyof typeof sql;
type Operation = Readonly<{ key: Key; arity: number; kind: "read" | "id" | "changed" | "image" | "lock" | "direct-read" | "direct-write"; }>;
const operations = new Map<string,Operation>();
function register(key:Key,arity:number,kind:Operation["kind"]){operations.set(sql[key],{key,arity,kind});}
register("categories",4,"read");register("products",5,"read");register("product",3,"read");register("source",7,"read");
register("imageRefs",2,"image");register("createCategory",5,"id");register("editCategory",7,"changed");
register("addVariant",5,"id");register("editVariant",6,"changed");register("createProduct",3,"id");
register("editProduct",4,"changed");register("publication",4,"changed");register("exclusion",4,"changed");
register("ownerLock",2,"lock");register("promotionProducts",2,"direct-read");register("insertPromotion",8,"direct-write");
register("promotionEligibility",3,"direct-write");register("listPromotions",1,"direct-read");register("deactivatePromotion",2,"direct-write");
register("saleProduct",2,"direct-read");register("expireSales",2,"direct-write");register("insertSale",7,"direct-write");
register("listSales",1,"direct-read");register("deactivateSale",2,"direct-write");

type Result = {rows: unknown[];rowCount?:number|null};
type Connection = { query(statement:string,values?:unknown[]):Promise<Result>; release(destroy?:boolean):void };
export type HostedClientCataloguePool = { connect():Promise<Connection> };
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const supportedStates=new Set(["42501","23505","22023","P0002","P0003","23503","23514","55P03","57014","40001","40P01"]);
const failure=()=>new Error("Hosted catalogue operation unavailable");
const deny=()=>Object.assign(new Error("Hosted catalogue operation denied"),{code:"42501"});
const sanitize=(error:unknown)=>{
  const code=typeof error==="object"&&error!==null&&"code" in error?error.code:undefined;
  return typeof code==="string"&&supportedStates.has(code)?Object.assign(failure(),{code}):failure();
};
const uncertainty=()=>Object.assign(new Error("Catalogue write outcome uncertain; reload before retrying"),{code:"CATALOG_COMMIT_UNCERTAIN"});
const record=(v:unknown):Record<string,unknown>|null=>typeof v==="object"&&v!==null&&!Array.isArray(v)?v as Record<string,unknown>:null;
const validUuid=(v:unknown):v is string=>typeof v==="string"&&uuid.test(v.toLowerCase());
const validBoundValue=(v:unknown):boolean=>v===null||typeof v==="string"||typeof v==="boolean"||(typeof v==="number"&&Number.isFinite(v))||(Array.isArray(v)&&v.length<=1000&&v.every(validUuid));
// The input array must not remain mutable across a pool acquisition or driver
// await. Snapshot both outer and UUID arrays; only this private copy is sent.
function snapshot(values:readonly unknown[]):unknown[] {
  if(!Array.isArray(values)||!values.every(validBoundValue))throw deny();
  return values.map(v=>Array.isArray(v)?[...v]:v);
}
const singleField=(row:unknown,key:string):unknown=>{const r=record(row);return r&&Object.keys(r).length===1&&Object.hasOwn(r,key)?r[key]:undefined;};
const ownerLocked=(r:Result)=>r.rows.length===1&&singleField(r.rows[0],"allowed")===true;
const exactId=(r:Result)=>r.rows.length===1&&validUuid(singleField(r.rows[0],"id"))?singleField(r.rows[0],"id") as string:null;
const sameId=(a:unknown,b:unknown)=>validUuid(a)&&validUuid(b)&&a.toLowerCase()===b.toLowerCase();
function checkDirectResult(operation:Operation,result:Result,values:readonly unknown[]):void {
  switch(operation.key){
    case "ownerLock":
      if(result.rows.length!==1||typeof singleField(result.rows[0],"allowed")!=="boolean")throw failure();
      break;
    case "promotionProducts":{
      const ids=result.rows.map(r=>singleField(r,"id"));
      const requested=values[1] as string[];
      if(!Array.isArray(requested)||ids.some(id=>!validUuid(id)||!requested.some(r=>sameId(id,r)))||new Set(ids.map(id=>(id as string).toLowerCase())).size!==ids.length)throw failure();
      break;
    }
    case "saleProduct":
    case "deactivatePromotion":
    case "deactivateSale":
      if(result.rows.length>1||(result.rows.length===1&&!sameId(singleField(result.rows[0],"id"),values[1])))throw failure();
      break;
    case "insertPromotion":
    case "insertSale":
      if(!exactId(result))throw failure();
      break;
    case "promotionEligibility":
      if(result.rows.length!==0||(result.rowCount!=null&&result.rowCount!==(values[2] as unknown[]).length))throw failure();
      break;
    case "expireSales":
      if(result.rows.length!==0||(result.rowCount!=null&&(result.rowCount<0||result.rowCount>1)))throw failure();
      break;
  }
}

// Successful compound transactions must follow a complete reviewed sequence.
// Calling a different callback cannot commit a partial promotion definition or
// a sale-rule expiration without the replacement rule.
const writeSequences:ReadonlyArray<Readonly<{keys:readonly Key[];status:"created"|"deactivated";idAt:number}>>=[
  {keys:["ownerLock","promotionProducts","insertPromotion","promotionEligibility"],status:"created",idAt:2},
  {keys:["ownerLock","saleProduct","expireSales","insertSale"],status:"created",idAt:3},
  {keys:["ownerLock","deactivatePromotion"],status:"deactivated",idAt:1},
  {keys:["ownerLock","deactivateSale"],status:"deactivated",idAt:1},
];
const directSequences:readonly (readonly Key[])[]=[...writeSequences.map(x=>x.keys),["ownerLock","listPromotions"],["ownerLock","listSales"]];

/** Pool must be configured separately with max=1, verified TLS, and a bounded
 * connect timeout. This executor never retries a request or expands privileges.
 * Every query carries the scoped store in a local transaction; the only COMMIT
 * paths are the exact approved commerce metadata changes. */
export function createHostedClientCatalogueExecutor(pool:HostedClientCataloguePool,storeId:string,ownerId:string):TransactionalQueryExecutor {
  if(!uuid.test(storeId)||!uuid.test(ownerId))throw Error("Invalid hosted catalogue scope");
  let pending=0;
  const context=new AsyncLocalStorage<{taint:()=>void}>();
  function noNested(){const active=context.getStore();if(active){active.taint();throw deny();}}
  function lookup(statement:string,values:readonly unknown[],compound:boolean):Operation {
    const operation=operations.get(statement);
    if(!operation||operation.arity!==values.length||values[0]!==storeId||!values.every(validBoundValue))throw deny();
    if(compound){
      if(operation.kind!=="lock"&&operation.kind!=="direct-read"&&operation.kind!=="direct-write")throw deny();
      if(operation.kind==="lock"&&values[1]!==ownerId)throw deny();
      if(operation.key==="promotionProducts"&&(!Array.isArray(values[1])||values[1].length===0))throw deny();
      if(operation.key==="promotionEligibility"&&(!validUuid(values[1])||!Array.isArray(values[2])||values[2].length===0))throw deny();
    }else{
      if(operation.kind==="lock"||operation.kind.startsWith("direct-"))throw deny();
      if(operation.kind!=="image"&&values[1]!==ownerId)throw deny();
      if(operation.kind==="image"&&(typeof values[1]!=="string"||!uuid.test(values[1])))throw deny();
    }
    return operation;
  }
  async function execute<T>(work:(conn:Connection)=>Promise<{value:T;commit:boolean}>):Promise<T>{
    if(pending>=4)throw failure();
    pending++;let conn:Connection|undefined,discard=true,committing=false;
    try{
      conn=await pool.connect();
      await conn.query("BEGIN");
      await conn.query("SET LOCAL statement_timeout='5000ms'");
      await conn.query("SET LOCAL lock_timeout='500ms'");
      await conn.query("SET LOCAL idle_in_transaction_session_timeout='6000ms'");
      await conn.query("SELECT set_config('casa.store_id',$1,true)",[storeId]);
      const result=await work(conn);
      committing=result.commit;
      if(committing){
        try{await conn.query("COMMIT");}
        catch{throw uncertainty();}
      }else await conn.query("ROLLBACK");
      discard=false;return result.value;
    }catch(error){
      // A failed COMMIT acknowledgement may have persisted the metadata. Never
      // retry or return success; discard this connection and tell caller to read.
      if(!committing&&conn)try{await conn.query("ROLLBACK");}catch{/* discard */}
      if(committing)throw uncertainty();
      throw sanitize(error);
    }finally{
      // Never expose a driver release detail. Transaction acknowledgement was
      // already handled above, and a release error does not justify a retry.
      try{conn?.release(discard);}catch{/* connection unusable */}finally{pending--;}
    }
  }
  return {
    async query<Row>(statement:string,values:readonly unknown[]){
      noNested();
      const bound=snapshot(values),operation=lookup(statement,bound,false);
      return execute(async conn=>{
        if(operation.kind==="image"){
          // Publication's private image-reference read has no actor argument;
          // independently lock the exact configured active owner first.
          const auth=await conn.query(sql.ownerLock,[storeId,ownerId]);
          if(!ownerLocked(auth))throw deny();
        }
        const result=await conn.query(statement,bound);
        let commit=false;
        if(operation.kind==="id"){
          const id=singleField(result.rows[0],"id");
          if(result.rows.length!==1||(id!==null&&!validUuid(id)))throw failure();
          commit=id!==null;
        }else if(operation.kind==="changed"){
          const changed=singleField(result.rows[0],"changed");
          if(result.rows.length!==1||typeof changed!=="boolean")throw failure();
          commit=changed;
        }
        return {value:{rows:result.rows as Row[]},commit};
      });
    },
    async transaction<T>(work:(tx:QueryExecutor)=>Promise<T>):Promise<T>{
      noNested();
      return execute(async conn=>{
        const history:{key:Key;values:readonly unknown[];result:Result}[]=[];
        let active=true,busy:Promise<unknown>|undefined,tainted=false,authorized=false,wrote=false;
        const taint=()=>{tainted=true;};
        const tx:QueryExecutor={async query<Row>(statement:string,values:readonly unknown[]){
          if(!active||busy||tainted){taint();throw deny();}
          let operation:Operation,bound:unknown[];
          try{
            bound=snapshot(values);
            operation=lookup(statement,bound,true);
            const candidate=[...history.map(s=>s.key),operation.key];
            if(!directSequences.some(s=>candidate.every((key,i)=>s[i]===key))||
              (operation.kind!=="lock"&&!authorized))throw deny();
            // A compound create cannot use a different product/promotion than
            // the preceding checked selection/insert.
            if(operation.key==="insertPromotion"&&history[1]?.result.rows.length!==(history[1]?.values[1] as string[]).length)throw deny();
            if(operation.key==="promotionEligibility"&&(bound[1]!==exactId(history[2]!.result)||
              JSON.stringify(bound[2])!==JSON.stringify(history[1]?.values[1])))throw deny();
            if((operation.key==="expireSales"||operation.key==="insertSale")&&(!sameId(exactId(history[1]!.result),bound[1])||bound[1]!==history[1]?.values[1]))throw deny();
          }catch(error){taint();throw error;}
          const query=async()=>{
            try{
              const result=await conn.query(statement,bound);
              checkDirectResult(operation,result,bound);
              if(operation.kind==="lock")authorized=ownerLocked(result);
              if(operation.kind==="direct-write")wrote=true;
              history.push({key:operation.key,values:bound,result});
              return {rows:result.rows as Row[]};
            }catch(error){taint();throw sanitize(error);}
          };
          const own=query();busy=own;
          try{return await own;}finally{busy=undefined;}
        }};
        let result:T;
        try {result=await context.run({taint},()=>work(tx));}
        finally{
          active=false;
          // A callback must await its own query before finishing; if it does
          // not, first drain the one in-flight operation, then rollback.
          if(busy){taint();try{await busy;}catch{/* execute discards/rolls back */}}
        }
        if(tainted)throw deny();
        const status=record(result)?.status;
        if(status==="created"||status==="deactivated"){
          const sequence=writeSequences.find(s=>s.status===status&&s.keys.length===history.length&&s.keys.every((k,i)=>history[i]?.key===k));
          const id=sequence&&exactId(history[sequence.idAt]!.result);
          if(!sequence||!wrote||!authorized||!id||record(result)?.id!==id)throw deny();
          return {value:result,commit:true};
        }
        // Legitimate rejected results and reads return normally after rollback;
        // a purported successful write with unexpected status is never reported.
        if(wrote&&status!=="rejected")throw deny();
        return {value:result,commit:false};
      });
    },
  };
}

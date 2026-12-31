import { z } from "zod";
import type { QueryExecutor } from "../models/catalog/trackiha-source.model.js";
import type { TrackihaOwnerPrincipal } from "../models/identity/trackiha-owner.model.js";
import type { CatalogImageVerifier } from "./catalog-imagekit.service.js";
import type { CatalogImageRef } from "../models/catalog/imagekit.model.js";

const id=z.string().uuid();
const slug=z.string().min(1).max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const text=z.string().trim().min(1).max(240);
const description=z.string().trim().max(4000);
const translations=z.object({fr:text,ar:text,en:text}).strict();
const descriptions=z.object({fr:description,ar:description,en:description}).strict();
const category=z.object({slug,parentId:id.nullable(),names:translations}).strict();
const categoryEdit=category.extend({sortOrder:z.number().int().min(0).max(10000)});
const option=z.object({type:slug,code:slug,labels:translations}).strict();
const variant=z.object({barcode:z.string().regex(/^[\x21-\x7e][\x20-\x7e]{0,47}$/).refine(v=>v===v.trim()),options:z.array(option).max(8).refine(v=>new Set(v.map(o=>o.type)).size===v.length)}).strict();
const variantEdit=variant.omit({barcode:true}).extend({active:z.boolean()});
const image=z.object({fileId:text,url:z.string().url().refine(raw=>{const u=new URL(raw);return u.protocol==="https:"&&u.hostname==="ik.imagekit.io"&&!u.username&&!u.password&&!u.port;}),altText:text,sortOrder:z.number().int().min(0).max(1000)}).strict();
const product=z.object({slug,names:translations,descriptions,categoryIds:z.array(id).min(1).max(30).refine(v=>new Set(v.map(x=>x.toLowerCase())).size===v.length),variants:z.array(variant).min(1).max(100).refine(v=>new Set(v.map(o=>o.barcode)).size===v.length),images:z.array(image).max(30).refine(v=>new Set(v.map(i=>i.fileId)).size===v.length)}).strict();
const productMetadata=product.omit({variants:true});
const publication=z.enum(["draft","published","archived"]);
const pageNumber=(min:number,max:number,initial:number)=>z.string().regex(/^(0|[1-9]\d{0,4})$/).transform(Number).pipe(z.number().int().min(min).max(max)).optional().transform(v=>v??initial);
const pageQuery=z.object({limit:pageNumber(1,100,30),offset:pageNumber(0,10000,0)}).strict();
const productsQuery=pageQuery.extend({status:publication.optional()});
const sourceQuery=pageQuery.extend({barcode:variant.shape.barcode.optional(),match:z.enum(["prefix","exact"]).optional().transform(v=>v??"prefix")}).refine(v=>v.match!=="exact"||v.barcode!==undefined);
export type CatalogRejection="INVALID_INPUT"|"FORBIDDEN"|"CONFLICT"|"NOT_FOUND"|"IMAGEKIT_UNAVAILABLE"|"CATALOG_UNAVAILABLE";
const rejected=(reason:CatalogRejection)=>({status:"rejected" as const,reason});
const handle=async<T>(operation:()=>Promise<T>)=>{try{return await operation();}catch(error){
  const code=typeof error==="object"&&error!==null&&"code" in error?error.code:undefined;
  if(code==="42501")return rejected("FORBIDDEN");if(code==="23505")return rejected("CONFLICT");
  if(code==="22023"||code==="P0002"||code==="P0003"||code==="23503"||code==="23514")return rejected("INVALID_INPUT");throw error;
}};
// New owner catalogue operations depend on the pending review migrations.
// A failed query or missing RPC is unavailability, not an empty catalogue or
// a successful edit.
const handleReviewed=async<T>(operation:()=>Promise<T>)=>{try{return await handle(operation);}catch(error){if(typeof error==="object"&&error!==null&&"code" in error&&error.code==="CATALOG_COMMIT_UNCERTAIN")throw error;return rejected("CATALOG_UNAVAILABLE");}};
const pageResult=(rows:{item:Record<string,unknown>}[],limit:number,offset:number)=>({status:"available" as const,items:rows.slice(0,limit).map(row=>row.item),
  page:{limit,offset,hasMore:rows.length>limit,nextOffset:rows.length>limit&&offset+limit<=10000?offset+limit:null}});
/** Website metadata only; source barcode is resolved in the scoped SQL routine.
 * Product drafts require explicit publication; real photos are supplied through ImageKit. */
export const createAdminCatalogService=(db:QueryExecutor,configuredStoreId:string,verifyImages:CatalogImageVerifier=async()=>"unavailable")=>{
  const store=id.parse(configuredStoreId).toLowerCase();
  const allowed=(owner:TrackihaOwnerPrincipal)=>owner.role==="owner"&&owner.storeId.toLowerCase()===store&&id.safeParse(owner.userId).success;
  const checkImages=async(owner:TrackihaOwnerPrincipal,images:readonly CatalogImageRef[])=>{
    if(images.length===0)return null;
    try{
      const result=await verifyImages(owner,images);
      return result==="verified"?null:rejected(result==="forbidden"?"FORBIDDEN":result==="invalid"?"INVALID_INPUT":"IMAGEKIT_UNAVAILABLE");
    }catch{return rejected("IMAGEKIT_UNAVAILABLE");}
  };
  return {
    async listCategories(owner:TrackihaOwnerPrincipal,raw:unknown){
      if(!allowed(owner))return rejected("FORBIDDEN");const parsed=pageQuery.safeParse(raw);if(!parsed.success)return rejected("INVALID_INPUT");
      const {limit,offset}=parsed.data;
      return handleReviewed(async()=>pageResult((await db.query<{item:Record<string,unknown>}>("SELECT commerce.list_admin_categories($1::uuid,$2::uuid,$3::integer,$4::integer) AS item",[store,owner.userId,limit,offset])).rows,limit,offset));
    },
    async listProducts(owner:TrackihaOwnerPrincipal,raw:unknown){
      if(!allowed(owner))return rejected("FORBIDDEN");const parsed=productsQuery.safeParse(raw);if(!parsed.success)return rejected("INVALID_INPUT");
      const {limit,offset,status}=parsed.data;
      return handleReviewed(async()=>pageResult((await db.query<{item:Record<string,unknown>}>("SELECT commerce.list_admin_products($1::uuid,$2::uuid,$3::text,$4::integer,$5::integer) AS item",[store,owner.userId,status??null,limit,offset])).rows,limit,offset));
    },
    async readProduct(owner:TrackihaOwnerPrincipal,productId:unknown){
      if(!allowed(owner))return rejected("FORBIDDEN");if(!id.safeParse(productId).success)return rejected("INVALID_INPUT");
      return handleReviewed(async()=>{const {rows}=await db.query<{item:Record<string,unknown>|null}>("SELECT commerce.read_admin_product($1::uuid,$2::uuid,$3::uuid) AS item",[store,owner.userId,productId]);
        return rows[0]?.item?{status:"available" as const,item:rows[0].item}:rejected("NOT_FOUND");});
    },
    async searchSourceProducts(owner:TrackihaOwnerPrincipal,raw:unknown){
      if(!allowed(owner))return rejected("FORBIDDEN");const parsed=sourceQuery.safeParse(raw);if(!parsed.success)return rejected("INVALID_INPUT");
      const {limit,offset,match,barcode}=parsed.data;
      return handleReviewed(async()=>pageResult((await db.query<{item:Record<string,unknown>}>("SELECT commerce.search_admin_source_products($1::uuid,$2::uuid,$3::text,$4::text,$5::integer,$6::integer) AS item",[store,owner.userId,barcode??null,match,limit,offset])).rows,limit,offset));
    },
    async createCategory(owner:TrackihaOwnerPrincipal,raw:unknown){
      if(!allowed(owner))return rejected("FORBIDDEN");const parsed=category.safeParse(raw);if(!parsed.success)return rejected("INVALID_INPUT");
      return handle(async()=>{const v=parsed.data;const {rows}=await db.query<{id:string}>("SELECT commerce.create_catalog_category($1::uuid,$2::uuid,$3,$4::uuid,$5::jsonb) AS id",[store,owner.userId,v.slug,v.parentId,JSON.stringify(v.names)]);if(!rows[0]?.id)throw new Error("Category creation failed");return {status:"created" as const,id:rows[0].id};});
    },
    async editCategory(owner:TrackihaOwnerPrincipal,categoryId:unknown,raw:unknown){
      if(!allowed(owner))return rejected("FORBIDDEN");const parsed=categoryEdit.safeParse(raw);
      if(!id.safeParse(categoryId).success||!parsed.success)return rejected("INVALID_INPUT");
      const v=parsed.data;
      return handleReviewed(async()=>{const {rows}=await db.query<{changed:boolean}>("SELECT commerce.edit_catalog_category($1::uuid,$2::uuid,$3::uuid,$4::text,$5::uuid,$6::jsonb,$7::integer) AS changed",[store,owner.userId,categoryId,v.slug,v.parentId,JSON.stringify(v.names),v.sortOrder]);return rows[0]?.changed?{status:"updated" as const}:rejected("NOT_FOUND");});
    },
    async addVariant(owner:TrackihaOwnerPrincipal,productId:unknown,raw:unknown){
      if(!allowed(owner))return rejected("FORBIDDEN");const parsed=variant.safeParse(raw);
      if(!id.safeParse(productId).success||!parsed.success)return rejected("INVALID_INPUT");
      return handleReviewed(async()=>{const {rows}=await db.query<{id:string|null}>("SELECT commerce.add_catalog_variant($1::uuid,$2::uuid,$3::uuid,$4::text,$5::jsonb) AS id",[store,owner.userId,productId,parsed.data.barcode,JSON.stringify(parsed.data.options)]);return rows[0]?.id?{status:"created" as const,id:rows[0].id}:rejected("NOT_FOUND");});
    },
    async editVariant(owner:TrackihaOwnerPrincipal,productId:unknown,variantId:unknown,raw:unknown){
      if(!allowed(owner))return rejected("FORBIDDEN");const parsed=variantEdit.safeParse(raw);
      if(!id.safeParse(productId).success||!id.safeParse(variantId).success||!parsed.success)return rejected("INVALID_INPUT");
      return handleReviewed(async()=>{const {rows}=await db.query<{changed:boolean}>("SELECT commerce.edit_catalog_variant($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::boolean,$6::jsonb) AS changed",[store,owner.userId,productId,variantId,parsed.data.active,JSON.stringify(parsed.data.options)]);return rows[0]?.changed?{status:"updated" as const}:rejected("NOT_FOUND");});
    },
    async createProduct(owner:TrackihaOwnerPrincipal,raw:unknown){
      if(!allowed(owner))return rejected("FORBIDDEN");const parsed=product.safeParse(raw);if(!parsed.success)return rejected("INVALID_INPUT");
      const imageFailure=await checkImages(owner,parsed.data.images);if(imageFailure)return imageFailure;
      return handle(async()=>{const {rows}=await db.query<{id:string}>("SELECT commerce.create_catalog_product($1::uuid,$2::uuid,$3::jsonb) AS id",[store,owner.userId,JSON.stringify(parsed.data)]);if(!rows[0]?.id)throw new Error("Product creation failed");return {status:"created" as const,id:rows[0].id};});
    },
    async editProduct(owner:TrackihaOwnerPrincipal,productId:unknown,raw:unknown){
      if(!allowed(owner))return rejected("FORBIDDEN");const parsed=productMetadata.safeParse(raw);if(!id.safeParse(productId).success||!parsed.success)return rejected("INVALID_INPUT");
      const imageFailure=await checkImages(owner,parsed.data.images);if(imageFailure)return imageFailure;
      return handle(async()=>{const {rows}=await db.query<{changed:boolean}>("SELECT commerce.edit_catalog_product($1::uuid,$2::uuid,$3::uuid,$4::jsonb) AS changed",[store,owner.userId,productId,JSON.stringify(parsed.data)]);return rows[0]?.changed?{status:"updated" as const}:rejected("NOT_FOUND");});
    },
    async publish(owner:TrackihaOwnerPrincipal,productId:unknown,status:unknown){
      if(!allowed(owner))return rejected("FORBIDDEN");if(!id.safeParse(productId).success||!publication.safeParse(status).success)return rejected("INVALID_INPUT");
      if(status==="published"){
        // The runtime role only sees its configured store. Every metadata
        // create/edit also verifies incoming references before its own SQL
        // routine; no alternate API may add unchecked active image rows.
        const {rows}=await db.query<CatalogImageRef>("SELECT provider_file_id AS \"fileId\",path_or_url AS url FROM commerce.product_images WHERE store_id=$1::uuid AND product_id=$2::uuid AND status='active' LIMIT 31",[store,productId]);
        if(rows.length===0||rows.length>30)return rejected("INVALID_INPUT");
        const imageFailure=await checkImages(owner,rows);if(imageFailure)return imageFailure;
      }
      return handle(async()=>{const {rows}=await db.query<{changed:boolean}>("SELECT commerce.set_catalog_publication($1::uuid,$2::uuid,$3::uuid,$4::text) AS changed",[store,owner.userId,productId,status]);return rows[0]?.changed?{status:"updated" as const}:rejected("NOT_FOUND");});
    },
  };
};
export type AdminCatalogService=ReturnType<typeof createAdminCatalogService>;

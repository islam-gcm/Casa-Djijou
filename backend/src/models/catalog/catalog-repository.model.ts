import { z } from "zod";
import type { CatalogRepository } from "./catalog.model.js";
import type { QueryExecutor } from "./trackiha-source.model.js";

const uuid=z.string().uuid();
const nonempty=z.string().trim().min(1);
const locale=z.enum(["fr","ar","en"]);
const imageUrl=z.string().url().refine(value=>{const url=new URL(value);return url.protocol==="https:"&&!url.username&&!url.password;});
const metadata=z.object({id:uuid,store_id:uuid,slug:nonempty,locale,name:nonempty,description:z.string().nullable(),
  categories:z.array(z.object({slug:nonempty,name:nonempty})),
  images:z.array(z.object({url:imageUrl,alt_text:z.string().nullable(),sort_order:z.number().int()})),
  variants:z.array(z.object({id:uuid,source_store_id:uuid,source_product_id:uuid,source_barcode:z.string().min(1).max(48),active:z.boolean(),options:z.array(z.object({type:nonempty,label:nonempty,code:nonempty}))})),
});

/** Read a published commerce catalog in one database snapshot. Missing translations
 * have NULL names/labels and fail validation; Trackiha names and images are never selected. */
export const publishedMetadataSql=`SELECT p.id, p.store_id, p.slug, $2::text AS locale, t.name, t.description,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('slug',c.slug,'name',ct.name) ORDER BY c.sort_order,c.id)
   FROM commerce.product_categories pc JOIN commerce.categories c ON c.store_id=pc.store_id AND c.id=pc.category_id AND c.active
   LEFT JOIN commerce.category_translations ct ON ct.store_id=c.store_id AND ct.category_id=c.id AND ct.locale=$2
   WHERE pc.store_id=p.store_id AND pc.product_id=p.id),'[]'::jsonb) AS categories,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('url',i.path_or_url,'alt_text',i.alt_text,'sort_order',i.sort_order) ORDER BY i.sort_order,i.id)
   FROM commerce.product_images i WHERE i.store_id=p.store_id AND i.product_id=p.id AND i.status='active'),'[]'::jsonb) AS images,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',v.id,'source_store_id',v.source_store_id,'source_product_id',v.source_product_id,
   'source_barcode',v.source_barcode,'active',v.active,'options',COALESCE((SELECT jsonb_agg(jsonb_build_object('type',ov.option_type,'label',ot.label,'code',ov.code) ORDER BY ov.sort_order,ov.id)
     FROM commerce.variant_option_values vo JOIN commerce.option_values ov ON ov.store_id=vo.store_id AND ov.id=vo.option_value_id AND ov.active
     LEFT JOIN commerce.option_value_translations ot ON ot.store_id=ov.store_id AND ot.option_value_id=ov.id AND ot.locale=$2
     WHERE vo.store_id=v.source_store_id AND vo.variant_id=v.id),'[]'::jsonb)) ORDER BY v.id)
   FROM commerce.product_variants v WHERE v.source_store_id=p.store_id AND v.product_id=p.id AND v.active),'[]'::jsonb) AS variants
 FROM commerce.products p LEFT JOIN commerce.product_translations t ON t.store_id=p.store_id AND t.product_id=p.id AND t.locale=$2
 WHERE p.store_id=$1::uuid AND p.status='published' ORDER BY p.slug,p.id LIMIT 10001`;

export const createCatalogRepository=(db:QueryExecutor):CatalogRepository=>({
  async readPublishedCatalog(storeId,requestedLocale){
    if(!uuid.safeParse(storeId).success||!locale.safeParse(requestedLocale).success)return {status:"unavailable"};
    try{
      const result=await db.query<unknown>(publishedMetadataSql,[storeId,requestedLocale]);
      if(result.rows.length>10000)return {status:"unavailable"};
      const parsed=z.array(metadata).safeParse(result.rows);
      if(!parsed.success||parsed.data.some(row=>row.store_id.toLowerCase()!==storeId.toLowerCase()||row.locale!==requestedLocale||row.variants.some(v=>v.source_store_id.toLowerCase()!==storeId.toLowerCase())))return {status:"unavailable"};
      return {status:"available",items:parsed.data};
    }catch{return {status:"unavailable"};}
  },
});

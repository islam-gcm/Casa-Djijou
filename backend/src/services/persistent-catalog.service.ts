import type { TransactionalQueryExecutor } from "../models/database.model.js";
import { createCatalogRepository } from "../models/catalog/catalog-repository.model.js";
import type { CatalogLocale,CatalogReadResult } from "../models/catalog/catalog.model.js";
import { loadCheckoutSource } from "../models/catalog/checkout-source.model.js";
import { formatTrackihaDzdMinor } from "./trackiha-money.service.js";
import { readPublishedCatalog } from "./catalog.service.js";
import type { TrackihaVariant } from "../models/catalog/trackiha-source.model.js";

/** Published ecommerce metadata, current Trackiha barcode/UUID and aggregate
 * reservation-aware quantity. No warehouse, retail split, costs or source names. */
export const createPersistentCatalogReader=(db:TransactionalQueryExecutor,storeId:string)=>async(locale:CatalogLocale):Promise<CatalogReadResult>=>{
  try{return await db.transaction(async tx=>{
    const metadata=await createCatalogRepository(tx).readPublishedCatalog(storeId,locale);
    if(metadata.status!=="available")return {status:"unavailable",code:"CATALOG_UNAVAILABLE"};
    const variants=metadata.items.flatMap(product=>product.variants.filter(v=>v.active));
    if(new Set(variants.map(v=>v.id)).size!==variants.length||variants.length>1000)return {status:"unavailable",code:"CATALOG_UNAVAILABLE"};
    const observed_at=new Date().toISOString(),rows=variants.length?await loadCheckoutSource(tx,storeId,variants.map(v=>v.id),locale):[];
    if(rows.length!==variants.length)return {status:"unavailable",code:"SOURCE_MAPPING_MISSING"};
    const items:TrackihaVariant[]=[];
    for(const row of rows){
      const price=formatTrackihaDzdMinor(row.unitPriceMinor),mapping=variants.find(v=>v.id===row.variantId);
      if(!row.active||!price||!mapping||mapping.source_product_id!==row.sourceProductId||mapping.source_barcode!==row.sourceBarcode||!/^\d{1,18}(?:\.\d{1,3})?$/.test(row.sellableQuantity))return {status:"unavailable",code:"SOURCE_UNAVAILABLE"};
      const base=formatTrackihaDzdMinor(row.baseUnitPriceMinor??row.unitPriceMinor),discount=formatTrackihaDzdMinor(row.automaticUnitDiscountMinor??0);
      if(!base||!discount)return {status:"unavailable",code:"SOURCE_UNAVAILABLE"};
      items.push({source:{store_id:storeId,product_id:row.sourceProductId},name:row.productName,barcode:row.sourceBarcode,sell_price_dzd:price,base_sell_price_dzd:base,sale_discount_dzd:discount,on_sale:row.automaticSaleId!==undefined,options:{size:null,color:null,pattern:null,collection:null},availability:{in_stock:/[1-9]/.test(row.sellableQuantity),total_quantity:row.sellableQuantity,observed_at}});
    }
    return readPublishedCatalog({readPublishedCatalog:async()=>metadata},{status:"available",observed_at,items},storeId,locale);
  });}catch{return {status:"unavailable",code:"SOURCE_UNAVAILABLE"};}
};
export type PersistentCatalogReader=ReturnType<typeof createPersistentCatalogReader>;

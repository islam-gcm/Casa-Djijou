import {ApiError} from '../../api/client';
import {cataloguePage,catalogueBarcode} from './catalogue-contract';

export type SourceRow={sourceProductId:string;name:string;barcode:string|null;basePriceDzd:string|null;availability?:{status:string;totalQuantity?:string|null;inStock?:boolean|null};mappingConflict?:boolean;mappedVariantId?:string|null;mappedProductId?:string|null;excluded?:boolean};
export type SourcePage={limit:number;offset:number;hasMore:boolean;nextOffset:number|null};
export type SourceStatus='all'|'mapped'|'unmapped'|'available'|'out_of_stock'|'unavailable'|'excluded'|'inactive'|'archived';
export type SourceQuery={barcode:string;match:'prefix'|'exact';status:SourceStatus;offset:number};
export function sourceQueryPath(query:SourceQuery):string {
 const params=new URLSearchParams({limit:'30',offset:String(query.offset)});
 if(query.barcode){params.set('barcode',query.barcode);params.set('match',query.match);}
 if(query.status!=='all')params.set('status',query.status);
 return '/api/v1/admin/catalog/source-products?'+params;
}
export function sourceImportable(row:SourceRow,status:SourceStatus):boolean {
 return row.excluded===false&&!row.mappedVariantId&&!row.mappingConflict&&row.availability?.status==='available'&&typeof row.availability.totalQuantity==='string'&&/^\d+(?:\.\d+)?$/.test(row.availability.totalQuantity)&&typeof row.barcode==='string'&&catalogueBarcode(row.barcode)&&typeof row.basePriceDzd==='string'&&/^\d{1,10}(?:\.\d{1,2})?$/.test(row.basePriceDzd)&&status!=='inactive'&&status!=='archived';
}
export function sourcePageFromEnvelope(raw:unknown,httpStatus=200):{rows:SourceRow[];page:SourcePage}{
 const {items,page}=cataloguePage(raw,httpStatus);
 if(items.some(item=>{const row=item as SourceRow|null;return !row||typeof row.sourceProductId!=='string'||typeof row.name!=='string'||typeof row.barcode!=='string'&&row.barcode!==null||typeof row.basePriceDzd!=='string'&&row.basePriceDzd!==null||typeof row.excluded!=='undefined'&&typeof row.excluded!=='boolean';}))throw new ApiError(httpStatus,'INVALID_RESPONSE');
 return {rows:items as SourceRow[],page};
}

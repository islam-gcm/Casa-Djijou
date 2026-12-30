import {ApiError} from '../../api/client';

export type CataloguePage={limit:number;offset:number;hasMore:boolean;nextOffset:number|null};
export type Names=Record<'fr'|'ar'|'en',string>;

export function cataloguePage(raw:unknown,httpStatus=200):{items:unknown[];page:CataloguePage}{
 if(!raw||typeof raw!=='object')throw new ApiError(httpStatus,'INVALID_RESPONSE');
 const envelope=raw as {data?:unknown;page?:unknown;error?:{code?:string}};
 if(envelope.error||httpStatus<200||httpStatus>=300)throw new ApiError(httpStatus,envelope.error?.code??'REQUEST_FAILED');
 // Owner catalogue endpoints return data:[] and top-level pagination. The
 // source discovery endpoint additionally accepts its reviewed nested envelope.
 const nested=envelope.data&&!Array.isArray(envelope.data)&&typeof envelope.data==='object'?envelope.data as {items?:unknown;page?:unknown;status?:string}:null;
 const items=Array.isArray(envelope.data)?envelope.data:nested?.items;
 const page=Array.isArray(envelope.data)?envelope.page:nested?.page;
 if(!Array.isArray(items)||!page||typeof page!=='object'||nested&&nested.status!=='available')throw new ApiError(httpStatus,'INVALID_RESPONSE');
 const p=page as CataloguePage;
 if(!Number.isInteger(p.offset)||p.offset<0||p.offset>10000||!Number.isInteger(p.limit)||p.limit<1||p.limit>100||items.length>p.limit||typeof p.hasMore!=='boolean'||(p.nextOffset!==null&&(!p.hasMore||p.nextOffset!==p.offset+p.limit||p.nextOffset>10000))||p.hasMore&&p.nextOffset===null&&p.offset+p.limit<=10000)throw new ApiError(httpStatus,'INVALID_RESPONSE');
 return {items,page:p};
}

export function translated(value:unknown):Names{
 const out={fr:'',ar:'',en:''};
 if(value&&typeof value==='object')for(const locale of ['fr','ar','en'] as const){
  const label=(value as Record<string,unknown>)[locale];if(typeof label==='string')out[locale]=label;
 }
 return out;
}
export const catalogueSlug=(value:string)=>value.length<=120&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
export const catalogueBarcode=(value:string)=>/^[\x21-\x7e][\x20-\x7e]{0,47}$/.test(value)&&value===value.trim();
export const catalogueNames=(value:Names)=>Object.values(value).every(v=>v.trim().length>0&&v.trim().length<=240);
export function categoryParentAllowed(id:string,parent:string|null,rows:{id:string;parentId:string|null}[]):boolean{
 if(!parent)return true;
 const seen=new Set([id]);
 for(let node:string|null=parent;node!==null;){
  if(seen.has(node))return false;
  seen.add(node);
  const item=rows.find(r=>r.id===node);
  if(!item)return false;
  node=item.parentId;
 }
 return true;
}

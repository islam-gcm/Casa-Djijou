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
type SlugRow={id:string;slug:string};

/** Product URL suggestions are website metadata, never Trackiha identifiers. */
export function productSlugFromFrenchName(name:string):string{
 return name.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'')
  .replace(/œ/g,'oe').replace(/æ/g,'ae').replace(/×/g,'x')
  .replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,120).replace(/-+$/g,'');
}
export const productSlugTaken=(slug:string,id:string,rows:readonly SlugRow[])=>rows.some(row=>row.slug===slug&&row.id!==id);
export function suggestProductSlug(name:string,rows:readonly SlugRow[]):string{
 const base=productSlugFromFrenchName(name);
 if(!base)return '';
 const taken=new Set(rows.map(row=>row.slug));
 if(!taken.has(base))return base;
 for(let number=2;;number++){
  const suffix=`-${number}`;
  const candidate=base.slice(0,120-suffix.length).replace(/-+$/g,'')+suffix;
  if(!taken.has(candidate))return candidate;
 }
}
export function updateProductName<T extends {id:string;slug:string;names:Names}>(product:T,locale:keyof Names,name:string,automaticSlug:boolean,rows:readonly SlugRow[]):T{
 return {...product,names:{...product.names,[locale]:name},slug:!product.id&&automaticSlug&&locale==='fr'?suggestProductSlug(name,rows):product.slug};
}
export const catalogueBarcode=(value:string)=>/^[\x21-\x7e][\x20-\x7e]{0,47}$/.test(value)&&value===value.trim();
export const catalogueNames=(value:Names)=>Object.values(value).every(v=>v.trim().length>0&&v.trim().length<=240);
type DraftIssue='slug'|'slug_conflict'|'names'|'categories_loading'|'no_active_categories'|'categories'|'variants';
/** One validation result for both the visible save blockers and the submit guard. */
export function productDraftIssues(product:{slug:string;names:Names;categoryIds:string[]},state:{categoriesReady:boolean;activeCategoryIds:readonly string[];slugConflict:boolean;variantsValid:boolean}):DraftIssue[]{
 const issues:DraftIssue[]=[];
 if(!catalogueSlug(product.slug))issues.push('slug');
 else if(state.slugConflict)issues.push('slug_conflict');
 if(!catalogueNames(product.names))issues.push('names');
 if(!state.categoriesReady)issues.push('categories_loading');
 else if(!state.activeCategoryIds.length)issues.push('no_active_categories');
 else if(!product.categoryIds.length||product.categoryIds.length>30||product.categoryIds.some(id=>!state.activeCategoryIds.includes(id)))issues.push('categories');
 if(!state.variantsValid)issues.push('variants');
 return issues;
}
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

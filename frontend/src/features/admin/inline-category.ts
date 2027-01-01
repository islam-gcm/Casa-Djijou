import {ApiError} from '../../api/client';
import {catalogueMutationUncertain} from './catalogue-mutation-policy';
import {catalogueNames,catalogueSlug,categoryParentAllowed,productSlugFromFrenchName,type Names} from './catalogue-contract';

export type InlineCategoryDraft={slug:string;names:Names;parentId:string|null;automaticSlug:boolean};
export type CategoryRow={id:string;slug:string;parentId:string|null;active:boolean;names:Names};
export type CategoryCreatePayload=Pick<InlineCategoryDraft,'slug'|'names'|'parentId'>;
export type PendingCategory={id:string|null;slug:string};

export const blankInlineCategory=():InlineCategoryDraft=>({slug:'',names:{fr:'',ar:'',en:''},parentId:null,automaticSlug:true});
export function suggestCategorySlug(name:string,rows:readonly Pick<CategoryRow,'slug'>[]):string {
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
export function updateCategoryName(draft:InlineCategoryDraft,locale:keyof Names,value:string,rows:readonly Pick<CategoryRow,'slug'>[]):InlineCategoryDraft {
 return {...draft,names:{...draft.names,[locale]:value},slug:locale==='fr'&&draft.automaticSlug?suggestCategorySlug(value,rows):draft.slug};
}
export function updateInlineCategoryName(draft:InlineCategoryDraft,locale:keyof Names,value:string):InlineCategoryDraft {
 return updateCategoryName(draft,locale,value,[]);
}
export function inlineCategoryIssues(draft:InlineCategoryDraft,rows:readonly CategoryRow[],ready:boolean,selectedCount:number){
 const issues:('list'|'names'|'slug'|'duplicate'|'parent'|'limit')[]=[];
 if(!ready)issues.push('list');
 if(!catalogueNames(draft.names))issues.push('names');
 if(!catalogueSlug(draft.slug))issues.push('slug');
 else if(rows.some(row=>row.slug===draft.slug))issues.push('duplicate');
 if(!categoryParentAllowed('new',draft.parentId,[...rows]))issues.push('parent');
 if(selectedCount>=30)issues.push('limit');
 return issues;
}

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function readCreatedCategoryId(response:unknown):string {
 if(!response||typeof response!=='object'||Array.isArray(response))throw new ApiError(200,'INVALID_RESPONSE');
 const data=response as {status?:unknown;id?:unknown};
 if(data.status!=='created'||typeof data.id!=='string'||!uuid.test(data.id))throw new ApiError(200,'INVALID_RESPONSE');
 return data.id;
}

export type CategoryResolution={status:'selected';id:string}|{status:'existing'}|{status:'missing'}|{status:'unavailable'};
export function resolveCreatedCategory(pending:PendingCategory,rows:readonly CategoryRow[]|null):CategoryResolution {
 if(!rows)return {status:'unavailable'};
 if(pending.id!==null){
  const exact=rows.filter(row=>row.id===pending.id&&row.slug===pending.slug&&row.active===true);
  return exact.length===1?{status:'selected',id:exact[0].id}:{status:'unavailable'};
 }
 // When the write acknowledgement is uncertain, a slug match alone does not
 // prove this attempt created it. Let the owner review and select manually.
 return rows.some(row=>row.slug===pending.slug)?{status:'existing'}:{status:'missing'};
}

export type InlineCategoryResult={status:'selected';id:string}|{status:'reconcile';pending:PendingCategory};
export async function createInlineCategory(draft:InlineCategoryDraft,post:(payload:CategoryCreatePayload)=>Promise<unknown>,refresh:()=>Promise<readonly CategoryRow[]|null>):Promise<InlineCategoryResult>{
 const payload:CategoryCreatePayload={slug:draft.slug,parentId:draft.parentId,names:{...draft.names}};
 let id:string;
 try{id=readCreatedCategoryId(await post(payload));}
 catch(error){
  if(!(error instanceof ApiError)||catalogueMutationUncertain(error))return {status:'reconcile',pending:{id:null,slug:draft.slug}};
  throw error;
 }
 const pending={id,slug:draft.slug};
 let rows:readonly CategoryRow[]|null=null;
 try{rows=await refresh();}catch{/* A confirmed creation is never replayed after a failed read. */}
 const resolution=resolveCreatedCategory(pending,rows);
 return resolution.status==='selected'?resolution:{status:'reconcile',pending};
}

/** Extend the current draft only; never replace names, descriptions, images or variants. */
export function selectCategoryForDraft<T extends {categoryIds:string[]}>(product:T,id:string):T {
 if(product.categoryIds.includes(id)||product.categoryIds.length>=30)return product;
 return {...product,categoryIds:[...product.categoryIds,id]};
}

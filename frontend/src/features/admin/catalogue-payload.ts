export type CatalogueMetadata = {slug:string;names:Record<'fr'|'ar'|'en',string>;descriptions:Record<'fr'|'ar'|'en',string>;categoryIds:string[];images:{fileId:string;url:string;altText:string;sortOrder:number}[]};
export type CatalogueVariantEdit = {active:boolean;options:{type:string;code:string;labels:Record<'fr'|'ar'|'en',string>}[]};
export const productMetadataPayload=(product:CatalogueMetadata):CatalogueMetadata=>({slug:product.slug,names:{...product.names},descriptions:{...product.descriptions},categoryIds:[...product.categoryIds],images:product.images.map(image=>({...image}))});
export const variantEditPayload=(variant:CatalogueVariantEdit):CatalogueVariantEdit=>({active:variant.active,options:variant.options.map(option=>({...option,labels:{...option.labels}}))});
export const publicationPayload=(status:'draft'|'published'|'archived')=>({status});

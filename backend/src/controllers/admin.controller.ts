import type { Request, Response } from "express";
import type { TrackihaOwnerPrincipal } from "../models/identity/trackiha-owner.model.js";
import type { YalidineRateReadResult } from "../models/delivery/yalidine-rate.model.js";
import type { AdminPromotionService } from "../services/admin-promotions.service.js";
import type { AdminCatalogService,CatalogRejection } from "../services/admin-catalog.service.js";
import type { AdminSaleRuleService } from "../services/admin-sale-rules.service.js";

export type AdminRateReader = (wilaya: number, commune: number) => Promise<YalidineRateReadResult>;

export const getAdminSession = async (_req: Request, res: Response): Promise<void> => {
  const principal = res.locals.trackihaOwner as TrackihaOwnerPrincipal;
  const mode=res.locals.hostedCatalogueMode;
  res.json({ data: mode==="client-catalogue"||mode==="public-preview"?{...principal,catalogueMode:mode}:principal, request_id: res.locals.requestId });
};

const code = (value: unknown): number | null => {
  if (typeof value !== "string" || !/^[1-9]\d{0,8}$/.test(value)) return null;
  return Number(value);
};

/** Provider diagnostic only. Does not certify a customer fee or create a parcel. */
export const getAdminDeliveryBaseRates = async (req: Request, res: Response): Promise<void> => {
  const wilaya = code(req.query.wilaya);
  const commune = code(req.query.commune);
  if (wilaya === null || commune === null) {
    res.status(400).json({ error: { code: "INVALID_ROUTE", message: "Valid destination wilaya and commune codes are required", details: [] }, request_id: res.locals.requestId });
    return;
  }
  const reader = req.app.locals.adminRateReader as AdminRateReader | undefined;
  const result = reader ? await reader(wilaya, commune) : { status: "unavailable" as const, reason: "PROVIDER_UNAVAILABLE" as const };
  if (result.status === "unavailable") {
    res.status(503).json({ error: { code: result.reason, message: "Carrier base rates unavailable", details: [] }, request_id: res.locals.requestId });
    return;
  }
  res.json({ data: result.rates, request_id: res.locals.requestId });
};
const promotionService=(req:Request)=>req.app.locals.adminPromotionService as AdminPromotionService|undefined;
const principal=(res:Response)=>res.locals.trackihaOwner as TrackihaOwnerPrincipal;
const promotionUnavailable=(res:Response):void=>{res.status(503).json({error:{code:"PROMOTIONS_UNAVAILABLE",message:"Promotion management unavailable",details:[]},request_id:res.locals.requestId});};
const promotionRejected=(res:Response,reason:"INVALID_INPUT"|"FORBIDDEN"|"CONFLICT"|"NOT_FOUND"):void=>{
  res.status(({INVALID_INPUT:400,FORBIDDEN:403,CONFLICT:409,NOT_FOUND:404})[reason]).json({error:{code:reason,message:"Promotion operation rejected",details:[]},request_id:res.locals.requestId});
};
export const createAdminPromotion=async(req:Request,res:Response):Promise<void>=>{
  if(!req.is("application/json"))return promotionRejected(res,"INVALID_INPUT");
  const service=promotionService(req);if(!service)return promotionUnavailable(res);
  const result=await service.create(principal(res),req.body);
  if(result.status==="rejected")return promotionRejected(res,result.reason);
  res.status(201).json({data:result,request_id:res.locals.requestId});
};
export const listAdminPromotions=async(req:Request,res:Response):Promise<void>=>{
  const service=promotionService(req);if(!service)return promotionUnavailable(res);
  const result=await service.list(principal(res));
  if(result.status==="rejected")return promotionRejected(res,result.reason);
  res.json({data:result.items,request_id:res.locals.requestId});
};
export const deactivateAdminPromotion=async(req:Request,res:Response):Promise<void>=>{
  const service=promotionService(req);if(!service)return promotionUnavailable(res);
  const result=await service.deactivate(principal(res),req.params.promotionId);
  if(result.status==="rejected")return promotionRejected(res,result.reason);
  res.json({data:result,request_id:res.locals.requestId});
};
const catalogService=(req:Request)=>req.app.locals.adminCatalogService as AdminCatalogService|undefined;
const catalogUnavailable=(res:Response):void=>{res.status(503).json({error:{code:"CATALOG_UNAVAILABLE",message:"Catalog management unavailable",details:[]},request_id:res.locals.requestId});};
const catalogRejected=(res:Response,reason:CatalogRejection):void=>{res.status(({INVALID_INPUT:400,FORBIDDEN:403,CONFLICT:409,NOT_FOUND:404,IMAGEKIT_UNAVAILABLE:503,CATALOG_UNAVAILABLE:503})[reason]).json({error:{code:reason,message:"Catalog operation rejected",details:[]},request_id:res.locals.requestId});};
export const listAdminCategories=async(req:Request,res:Response):Promise<void>=>{
  const service=catalogService(req);if(!service)return catalogUnavailable(res);
  const result=await service.listCategories(principal(res),req.query);if(result.status==="rejected")return catalogRejected(res,result.reason);
  res.json({data:result.items,page:result.page,request_id:res.locals.requestId});
};
export const listAdminProducts=async(req:Request,res:Response):Promise<void>=>{
  const service=catalogService(req);if(!service)return catalogUnavailable(res);
  const result=await service.listProducts(principal(res),req.query);if(result.status==="rejected")return catalogRejected(res,result.reason);
  res.json({data:result.items,page:result.page,request_id:res.locals.requestId});
};
export const getAdminProduct=async(req:Request,res:Response):Promise<void>=>{
  const service=catalogService(req);if(!service)return catalogUnavailable(res);
  const result=await service.readProduct(principal(res),req.params.productId);if(result.status==="rejected")return catalogRejected(res,result.reason);
  res.json({data:result.item,request_id:res.locals.requestId});
};
export const searchAdminSourceProducts=async(req:Request,res:Response):Promise<void>=>{
  const service=catalogService(req);if(!service)return catalogUnavailable(res);
  const result=await service.searchSourceProducts(principal(res),req.query);if(result.status==="rejected")return catalogRejected(res,result.reason);
  res.json({data:result.items,page:result.page,request_id:res.locals.requestId});
};
export const createAdminCategory=async(req:Request,res:Response):Promise<void>=>{
  if(!req.is("application/json"))return catalogRejected(res,"INVALID_INPUT");
  const service=catalogService(req);if(!service)return catalogUnavailable(res);
  const result=await service.createCategory(principal(res),req.body);if(result.status==="rejected")return catalogRejected(res,result.reason);
  res.status(201).json({data:result,request_id:res.locals.requestId});
};
export const editAdminCategory=async(req:Request,res:Response):Promise<void>=>{
  if(!req.is("application/json"))return catalogRejected(res,"INVALID_INPUT");
  const service=catalogService(req);if(!service)return catalogUnavailable(res);
  const result=await service.editCategory(principal(res),req.params.categoryId,req.body);if(result.status==="rejected")return catalogRejected(res,result.reason);
  res.json({data:result,request_id:res.locals.requestId});
};
export const addAdminVariant=async(req:Request,res:Response):Promise<void>=>{
  if(!req.is("application/json"))return catalogRejected(res,"INVALID_INPUT");
  const service=catalogService(req);if(!service)return catalogUnavailable(res);
  const result=await service.addVariant(principal(res),req.params.productId,req.body);if(result.status==="rejected")return catalogRejected(res,result.reason);
  res.status(201).json({data:result,request_id:res.locals.requestId});
};
export const editAdminVariant=async(req:Request,res:Response):Promise<void>=>{
  if(!req.is("application/json"))return catalogRejected(res,"INVALID_INPUT");
  const service=catalogService(req);if(!service)return catalogUnavailable(res);
  const result=await service.editVariant(principal(res),req.params.productId,req.params.variantId,req.body);if(result.status==="rejected")return catalogRejected(res,result.reason);
  res.json({data:result,request_id:res.locals.requestId});
};
export const createAdminProduct=async(req:Request,res:Response):Promise<void>=>{
  if(!req.is("application/json"))return catalogRejected(res,"INVALID_INPUT");
  const service=catalogService(req);if(!service)return catalogUnavailable(res);
  const result=await service.createProduct(principal(res),req.body);if(result.status==="rejected")return catalogRejected(res,result.reason);
  res.status(201).json({data:result,request_id:res.locals.requestId});
};
export const publishAdminProduct=async(req:Request,res:Response):Promise<void>=>{
  if(!req.is("application/json"))return catalogRejected(res,"INVALID_INPUT");
  const service=catalogService(req);if(!service)return catalogUnavailable(res);
  const result=await service.publish(principal(res),req.params.productId,req.body?.status);if(result.status==="rejected")return catalogRejected(res,result.reason);
  res.json({data:result,request_id:res.locals.requestId});
};
export const editAdminProduct=async(req:Request,res:Response):Promise<void>=>{
  if(!req.is("application/json"))return catalogRejected(res,"INVALID_INPUT");
  const service=catalogService(req);if(!service)return catalogUnavailable(res);
  const result=await service.editProduct(principal(res),req.params.productId,req.body);if(result.status==="rejected")return catalogRejected(res,result.reason);
  res.json({data:result,request_id:res.locals.requestId});
};
const saleService=(req:Request)=>req.app.locals.adminSaleRuleService as AdminSaleRuleService|undefined;
export const listAdminSaleRules=async(req:Request,res:Response):Promise<void>=>{
  const service=saleService(req);if(!service)return promotionUnavailable(res);const result=await service.list(principal(res));
  if(result.status==="rejected")return promotionRejected(res,result.reason);res.json({data:result.items,request_id:res.locals.requestId});
};
export const createAdminSaleRule=async(req:Request,res:Response):Promise<void>=>{
  if(!req.is("application/json"))return promotionRejected(res,"INVALID_INPUT");const service=saleService(req);if(!service)return promotionUnavailable(res);
  const result=await service.create(principal(res),req.body);if(result.status==="rejected")return promotionRejected(res,result.reason);res.status(201).json({data:result,request_id:res.locals.requestId});
};
export const deactivateAdminSaleRule=async(req:Request,res:Response):Promise<void>=>{
  const service=saleService(req);if(!service)return promotionUnavailable(res);const result=await service.deactivate(principal(res),req.params.ruleId);
  if(result.status==="rejected")return promotionRejected(res,result.reason);res.json({data:result,request_id:res.locals.requestId});
};

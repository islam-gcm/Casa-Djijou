import type { Request,Response } from "express";
import type { PersistentCatalogReader } from "../services/persistent-catalog.service.js";
import { projectPublicCatalog } from "../services/public-catalog-projection.service.js";

export const getPublishedCatalog=async(req:Request,res:Response):Promise<void>=>{
  const locale=req.query.locale??"fr";
  res.set("Cache-Control","no-store");
  if(locale!=="fr"&&locale!=="ar"&&locale!=="en"){
    res.status(400).json({error:{code:"INVALID_LOCALE",message:"Locale must be fr, ar or en",details:[]},request_id:res.locals.requestId});return;
  }
  const read=req.app.locals.catalogReader as PersistentCatalogReader|undefined;
  const result=read?await read(locale):{status:"unavailable" as const,code:"CATALOG_UNAVAILABLE"};
  if(result.status!=="available"){
    res.status(503).json({error:{code:result.code,message:"Catalog unavailable",details:[]},request_id:res.locals.requestId});return;
  }
  res.json({data:projectPublicCatalog(result),request_id:res.locals.requestId});
};

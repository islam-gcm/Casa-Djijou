import type { Request, Response } from "express";
import type { YalidineDeliveryService } from "../services/delivery/yalidine-delivery.service.js";

const code = (value:unknown):number|null => typeof value === "string" && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : null;
const error = (res:Response,status:number,errorCode:string,message:string):void => {
  res.status(status).json({error:{code:errorCode,message,details:[]},request_id:res.locals.requestId});
};
const provider = (req:Request):YalidineDeliveryService => {
  const service=req.app.locals.deliveryService as YalidineDeliveryService|undefined;
  if(!service)throw new Error("Carrier unavailable");
  return service;
};
const success = (res:Response,data:unknown):void => {
  res.set("Cache-Control","no-store");
  res.json({data,request_id:res.locals.requestId});
};
const unavailable = (res:Response):void => error(res,503,"DELIVERY_UNAVAILABLE","Delivery information is temporarily unavailable");

export const getDeliveryWilayas=async(req:Request,res:Response):Promise<void>=>{
  try{success(res,await provider(req).wilayas());}catch{unavailable(res);}
};
export const getDeliveryCommunes=async(req:Request,res:Response):Promise<void>=>{
  const wilaya=code(req.query.wilaya);
  if(wilaya===null)return error(res,400,"INVALID_ROUTE","Valid wilaya code is required");
  try{success(res,await provider(req).communes(wilaya));}catch{unavailable(res);}
};
export const getDeliveryCenters=async(req:Request,res:Response):Promise<void>=>{
  const wilaya=code(req.query.wilaya),commune=code(req.query.commune);
  if(wilaya===null||commune===null)return error(res,400,"INVALID_ROUTE","Valid wilaya and commune codes are required");
  try{success(res,await provider(req).centers(wilaya,commune));}catch{unavailable(res);}
};
export const getDeliveryQuote=async(req:Request,res:Response):Promise<void>=>{
  const wilaya=code(req.query.wilaya),commune=code(req.query.commune),service=req.query.service;
  const center=req.query.center===undefined?undefined:code(req.query.center);
  if(wilaya===null||commune===null||center===null||(service!=="home"&&service!=="pickup")||(service==="pickup"&&center===undefined)||(service==="home"&&center!==undefined))return error(res,400,"INVALID_ROUTE","Valid route and delivery service are required; pickup requires a center");
  try{
    const quote=await provider(req).quote(wilaya,commune,service,center);
    if(!quote)return error(res,422,"DELIVERY_SERVICE_UNAVAILABLE","No verified customer fee is available for this destination and service");
    success(res,quote);
  }catch{unavailable(res);}
};

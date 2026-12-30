import type { Request,Response } from "express";
import type { CustomerRouteDependencies } from "./customer.controller.js";
import { customerError,readCustomerCookie } from "../middleware/customer-access.middleware.js";

const handle=async(req:Request,res:Response,write:boolean):Promise<void>=>{
  const {wishlist,config}=req.app.locals.customerIdentity as CustomerRouteDependencies;
  if(!wishlist)return customerError(res,503,"WISHLIST_UNAVAILABLE","Wishlist is temporarily unavailable");
  const cookie=readCustomerCookie(req,config.secureCookie);
  const result=write?await wishlist.set(cookie,req.params.productId,req.body):await wishlist.list(cookie);
  if(result.status==="available"){res.status(200).json({data:result.data,request_id:res.locals.requestId});return;}
  if(result.status==="unauthenticated")return customerError(res,401,"UNAUTHENTICATED","Verified customer sign-in required");
  if(result.status==="invalid_input")return customerError(res,400,"INVALID_INPUT","Invalid wishlist item");
  if(result.status==="not_found")return customerError(res,404,"NOT_FOUND","Product is not listed");
  if(result.status==="capacity")return customerError(res,409,"WISHLIST_FULL","Wishlist limit reached");
  return customerError(res,503,"WISHLIST_UNAVAILABLE","Wishlist is temporarily unavailable");
};
export const getCustomerWishlist=async(req:Request,res:Response):Promise<void>=>handle(req,res,false);
export const setCustomerWishlistItem=async(req:Request,res:Response):Promise<void>=>handle(req,res,true);

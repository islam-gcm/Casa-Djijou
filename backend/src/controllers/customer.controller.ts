import type { Request,Response } from "express";
import type { AddressGeographyVerifier,CustomerIdentityService } from "../services/identity/customer-identity.service.js";
import type { YalidineDeliveryService } from "../services/delivery/yalidine-delivery.service.js";
import { customerCookieName,customerError,readCustomerCookie,type CustomerHttpConfig } from "../middleware/customer-access.middleware.js";
import type { MarketingConsentService } from "../services/email/marketing-consent.service.js";
import type { CustomerWishlistService } from "../services/identity/customer-wishlist.service.js";

export type CustomerRouteDependencies={service:CustomerIdentityService;config:CustomerHttpConfig;marketingConsent?:MarketingConsentService;wishlist?:CustomerWishlistService};
const deps=(req:Request)=>req.app.locals.customerIdentity as CustomerRouteDependencies;
const body=(req:Request):Record<string,unknown>=>req.body&&typeof req.body==="object"&&!Array.isArray(req.body)?req.body:{};
const data=(res:Response,status:number,value:unknown):void=>{res.status(status).json({data:value,request_id:res.locals.requestId});};
const invalid=(res:Response):void=>customerError(res,400,"INVALID_INPUT","Invalid account input or expired challenge");
const geographyUnavailable=(res:Response):void=>customerError(res,503,"ADDRESS_GEOGRAPHY_UNAVAILABLE","Current delivery geography is temporarily unavailable");
const addressVerifier=(req:Request):AddressGeographyVerifier|undefined=>{
  const delivery=req.app.locals.deliveryService as YalidineDeliveryService|undefined;
  return delivery?.addressGeography;
};
const cookieOptions=(secure:boolean)=>({httpOnly:true,secure,sameSite:"strict" as const,path:"/"});

export const signupCustomer=async(req:Request,res:Response):Promise<void>=>{
  const {email,password,locale}=body(req);
  const result=await deps(req).service.signup({email,password,locale});
  if(result.status==="invalid_input")return invalid(res);
  data(res,202,{status:"accepted"});
};
export const loginCustomer=async(req:Request,res:Response):Promise<void>=>{
  const {email,password}=body(req);const {service,config}=deps(req);
  const result=await service.login({email,password});
  if(result.status!=="authenticated")return customerError(res,401,"INVALID_CREDENTIALS","Invalid email/password or unavailable account");
  res.cookie(customerCookieName(config.secureCookie),result.cookie.token,{...cookieOptions(config.secureCookie),expires:new Date(result.cookie.expiresAt)});
  data(res,200,{account:result.account});
};
export const verifyCustomerEmail=async(req:Request,res:Response):Promise<void>=>{
  const {token,password}=body(req);const result=await deps(req).service.verifyEmail({token,password});
  if(result.status!=="verified")return invalid(res);
  data(res,200,{status:"verified"});
};
export const requestCustomerReset=async(req:Request,res:Response):Promise<void>=>{
  const {email,locale}=body(req);const result=await deps(req).service.requestPasswordReset({email,locale});
  if(result.status==="invalid_input")return invalid(res);
  data(res,202,{status:"accepted"});
};
export const resetCustomerPassword=async(req:Request,res:Response):Promise<void>=>{
  const {token,password}=body(req);const {service,config}=deps(req);const result=await service.completePasswordReset({token,password});
  if(result.status!=="reset")return invalid(res);
  res.clearCookie(customerCookieName(config.secureCookie),cookieOptions(config.secureCookie));
  data(res,200,{status:"reset"});
};
export const getCustomerSession=async(req:Request,res:Response):Promise<void>=>{
  const {service,config}=deps(req);const account=await service.authenticate(readCustomerCookie(req,config.secureCookie));
  if(!account)return customerError(res,401,"UNAUTHENTICATED","Customer sign-in required");
  data(res,200,{account});
};
export const logoutCustomer=async(req:Request,res:Response):Promise<void>=>{
  const {service,config}=deps(req);await service.logout(readCustomerCookie(req,config.secureCookie));
  res.clearCookie(customerCookieName(config.secureCookie),cookieOptions(config.secureCookie));
  data(res,200,{status:"logged_out"});
};

const authenticatedCustomer=async(req:Request,res:Response)=>{const {service,config}=deps(req);const sessionToken=readCustomerCookie(req,config.secureCookie);const account=await service.authenticate(sessionToken);if(!account){customerError(res,401,"UNAUTHENTICATED","Verified customer sign-in required");return null;}return {service,config,account,sessionToken};};
export const getCustomerProfile=async(req:Request,res:Response):Promise<void>=>{const ctx=await authenticatedCustomer(req,res);if(ctx)data(res,200,await ctx.service.profile(ctx.account.id));};
export const patchCustomerProfile=async(req:Request,res:Response):Promise<void>=>{const ctx=await authenticatedCustomer(req,res);if(!ctx)return;const b=body(req);const result=await ctx.service.updateProfile(ctx.account.id,ctx.sessionToken,{name:b.name,phone:b.phone,locale:b.locale});if(result.status==="invalid_input")return invalid(res);if(result.status==="unavailable")return customerError(res,401,"UNAUTHENTICATED","Verified customer sign-in required");data(res,200,result.profile);};
export const getCustomerAddresses=async(req:Request,res:Response):Promise<void>=>{const ctx=await authenticatedCustomer(req,res);if(ctx)data(res,200,await ctx.service.addresses(ctx.account.id));};
export const postCustomerAddress=async(req:Request,res:Response):Promise<void>=>{const ctx=await authenticatedCustomer(req,res);if(!ctx)return;const result=await ctx.service.addAddress(ctx.account.id,ctx.sessionToken,body(req),addressVerifier(req));if(result.status==="invalid_input")return invalid(res);if(result.status==="geography_unavailable")return geographyUnavailable(res);if(result.status==="unavailable")return customerError(res,401,"UNAUTHENTICATED","Verified customer sign-in required");data(res,201,result.address);};
const addressParam=(req:Request):string=>{const value=req.params.addressId;return typeof value==="string"?value:"";};
export const patchCustomerAddress=async(req:Request,res:Response):Promise<void>=>{const ctx=await authenticatedCustomer(req,res);if(!ctx)return;const result=await ctx.service.updateAddress(ctx.account.id,addressParam(req),ctx.sessionToken,body(req),addressVerifier(req));if(result.status==="invalid_input")return invalid(res);if(result.status==="geography_unavailable")return geographyUnavailable(res);if(result.status==="not_found")return customerError(res,404,"ADDRESS_NOT_FOUND","Saved address not found");if(result.status==="unavailable")return customerError(res,401,"UNAUTHENTICATED","Verified customer sign-in required");data(res,200,result.address);};
export const putCustomerDefaultAddress=async(req:Request,res:Response):Promise<void>=>{const ctx=await authenticatedCustomer(req,res);if(!ctx)return;const result=await ctx.service.setDefaultAddress(ctx.account.id,addressParam(req),ctx.sessionToken);if(result.status==="invalid_input")return invalid(res);if(result.status==="not_found")return customerError(res,404,"ADDRESS_NOT_FOUND","Saved address not found");if(result.status==="unavailable")return customerError(res,401,"UNAUTHENTICATED","Verified customer sign-in required");data(res,200,{status:"updated"});};
export const deleteCustomerAddress=async(req:Request,res:Response):Promise<void>=>{const ctx=await authenticatedCustomer(req,res);if(!ctx)return;const result=await ctx.service.deleteAddress(ctx.account.id,addressParam(req),ctx.sessionToken);if(result.status==="invalid_input")return invalid(res);if(result.status==="not_found")return customerError(res,404,"ADDRESS_NOT_FOUND","Saved address not found");if(result.status==="unavailable")return customerError(res,401,"UNAUTHENTICATED","Verified customer sign-in required");data(res,200,{status:"deleted"});};
export const putCustomerPassword=async(req:Request,res:Response):Promise<void>=>{const ctx=await authenticatedCustomer(req,res);if(!ctx)return;const result=await ctx.service.changePassword(ctx.account.id,ctx.sessionToken,{currentPassword:body(req).currentPassword,newPassword:body(req).newPassword});if(result.status!=="changed")return customerError(res,401,"INVALID_CREDENTIALS","Current password is invalid or new password does not meet requirements");res.clearCookie(customerCookieName(ctx.config.secureCookie),cookieOptions(ctx.config.secureCookie));data(res,200,{status:"changed",signInRequired:true});};

const marketingPreference=async(req:Request,res:Response,write:boolean):Promise<void>=>{
  const {marketingConsent,config}=deps(req);
  if(!marketingConsent)return customerError(res,503,"MARKETING_CONSENT_UNAVAILABLE","Marketing preferences are temporarily unavailable");
  const cookie=readCustomerCookie(req,config.secureCookie);
  const result=write?await marketingConsent.update(cookie,req.body):await marketingConsent.read(cookie);
  if(result.status==="available")return data(res,200,result.preference);
  if(result.status==="unauthenticated")return customerError(res,401,"UNAUTHENTICATED","Verified customer sign-in required");
  if(result.status==="invalid_input")return customerError(res,400,"INVALID_INPUT","Explicit marketing preference and consent version required");
  return customerError(res,503,"MARKETING_CONSENT_UNAVAILABLE","Marketing preferences are temporarily unavailable");
};
export const getCustomerMarketingPreference=async(req:Request,res:Response):Promise<void>=>marketingPreference(req,res,false);
export const updateCustomerMarketingPreference=async(req:Request,res:Response):Promise<void>=>marketingPreference(req,res,true);

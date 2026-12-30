import type { Request,Response,RequestHandler } from "express";
import type { AccountAction,AccountThrottle } from "../services/identity/customer-rate-limit.service.js";

export type CustomerHttpConfig={origin:string;secureCookie:boolean;throttle:AccountThrottle;profileEnabled?:boolean};
export const customerCookieName=(secure:boolean)=>secure?"__Host-cdj_session":"cdj_session";
const cookieToken=/^[A-Za-z0-9_-]{43}$/;
export const readNamedPrivateCookie=(req:Request,name:string):string|null=>{
  const matches=(req.get("cookie")??"").split(";").map(value=>value.trim()).filter(value=>value.startsWith(`${name}=`));
  if(matches.length!==1)return null;
  const token=matches[0]!.slice(name.length+1);
  return cookieToken.test(token)?token:null;
};
export const readCustomerCookie=(req:Request,secure:boolean):string|null=>readNamedPrivateCookie(req,customerCookieName(secure));
export const customerError=(res:Response,status:number,code:string,message:string):void=>{
  res.status(status).json({error:{code,message,details:[]},request_id:res.locals.requestId});
};
export const requireCustomerOrigin=(config:CustomerHttpConfig):RequestHandler=>(req,res,next)=>{
  res.set("Cache-Control","no-store");
  if(req.method!=="GET"&&(req.get("origin")!==config.origin||!req.is("application/json")))return customerError(res,403,"FORBIDDEN","Account requests require the authorized website origin and JSON");
  next();
};
/** Limit costly account work globally in this process; shared DB counter is
 * checked first, and no browser-provided forwarding header is trusted. */
export const createCustomerActionGuard=(config:CustomerHttpConfig)=>{
  let active=0;
  return (action:AccountAction,handle:(req:Request,res:Response)=>Promise<void>):RequestHandler=>async(req:Request,res:Response):Promise<void>=>{
    if(active>=2)return customerError(res,429,"RATE_LIMITED","Please try again shortly");
    active++;
    try{
      const email=req.body&&typeof req.body==="object"&&!Array.isArray(req.body)?(action==="email_change_request"?req.body.newEmail:req.body.email):undefined;
      let allowed:boolean;
      try{allowed=await config.throttle(action,(res.locals.hostedClientIp as string|undefined)??req.socket.remoteAddress??"unknown",email);}
      catch{return customerError(res,503,"AUTH_UNAVAILABLE","Account service is temporarily unavailable");}
      if(!allowed)return customerError(res,429,"RATE_LIMITED","Please try again shortly");
      await handle(req,res);
    }finally{active--;}
  };
};


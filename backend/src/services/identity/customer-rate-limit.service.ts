import { createHmac } from "node:crypto";
import type { QueryExecutor } from "../../models/catalog/trackiha-source.model.js";
import { normalizeCustomerEmail } from "./customer-email.service.js";

export type AccountAction="signup"|"login"|"verify"|"reset_request"|"reset_complete"|"account_profile"|"account_password"|"email_change_request"|"email_change_confirm"|"guest_checkout"|"guest_tracking"|"guest_redeem"|"checkout_quote"|"checkout_preview"|"place_order"|"cancellation_request"|"marketing_unsubscribe";
export type AccountThrottle=(action:AccountAction,peer:string,email:unknown)=>Promise<boolean>;
const rateSql=`INSERT INTO commerce.customer_rate_limits(store_id,rate_key,attempts,expires_at)
 VALUES($1::uuid,$2,1,clock_timestamp()+make_interval(secs=>$3::integer))
 ON CONFLICT(store_id,rate_key) DO UPDATE SET
 attempts=CASE WHEN commerce.customer_rate_limits.expires_at<=clock_timestamp() THEN 1 ELSE LEAST(commerce.customer_rate_limits.attempts+1,$4::integer+1) END,
 expires_at=CASE WHEN commerce.customer_rate_limits.expires_at<=clock_timestamp() THEN clock_timestamp()+make_interval(secs=>$3::integer) ELSE commerce.customer_rate_limits.expires_at END
 RETURNING attempts`;

/** All processes share these DB counters. Check global and network limits before
 * allocating a new email key. Separate deployment edge limits remain advisable. */
export const createAccountThrottle=(db:QueryExecutor,storeId:string,secret:string):AccountThrottle=>{
  if(!/^[A-Za-z0-9_-]{43,128}$/.test(secret))throw new Error("Invalid COMMERCE_SECRET: supply at least 32 random bytes in base64url");
  const key=(scope:string,value:string)=>createHmac("sha256",secret).update(`account-rate:${storeId}:${scope}:`).update(value).digest("hex");
  const allowed=async(hash:string,limit:number)=>{
    const result=await db.query<{attempts:number}>(rateSql,[storeId,hash,900,limit]);
    if(result.rows.length!==1||!Number.isSafeInteger(result.rows[0]?.attempts))throw new Error("Rate limit unavailable");
    return result.rows[0]!.attempts<=limit;
  };
  return async(action,peer,email)=>{
    if(!await allowed(key("global",action),500))return false;
    if(!await allowed(key(`peer:${action}`,peer),30))return false;
    const normalized=normalizeCustomerEmail(email);
    return normalized===null||await allowed(key(`email:${action}`,normalized),8);
  };
};

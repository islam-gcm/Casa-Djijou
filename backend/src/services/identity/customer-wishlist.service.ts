import { z } from "zod";
import type { QueryExecutor } from "../../models/catalog/trackiha-source.model.js";
import { hashPresentedCustomerToken } from "./customer-token.service.js";

const uuid=z.string().uuid().transform(v=>v.toLowerCase());
const item=z.object({productId:uuid,slug:z.string().min(1).max(120).nullable(),listed:z.boolean(),addedAt:z.string().datetime({offset:true})}).strict()
  .refine(v=>v.listed===(v.slug!==null));
const items=z.array(item).max(200);
const input=z.object({saved:z.boolean()}).strict();
const mutation=z.object({productId:uuid,saved:z.boolean()}).strict();
type Failure="unauthenticated"|"invalid_input"|"not_found"|"capacity"|"unavailable";
type Result<T>={status:"available";data:T}|{status:Failure};
const failure=(status:Failure)=>({status});
/** Wishlist contents are website product IDs/metadata only; no stock writes,
 * customer-supplied account IDs, price snapshots or guest session trust. */
export const createCustomerWishlistService=(db:QueryExecutor,configuredStoreId:string)=>{
  const store=uuid.parse(configuredStoreId);
  const call=async<T>(cookie:unknown,sql:string,values:readonly unknown[],schema:z.ZodType<T>):Promise<Result<T>>=>{
    const hash=hashPresentedCustomerToken(cookie);if(!hash)return failure("unauthenticated");
    try{
      const {rows}=await db.query<{result:unknown}>(sql,[store,hash,...values]);
      if(rows.length!==1)return failure("unavailable");
      if(rows[0]?.result===null)return failure("unauthenticated");
      const parsed=schema.safeParse(rows[0]?.result);
      return parsed.success?{status:"available",data:parsed.data}:failure("unavailable");
    }catch(error){
      const code=typeof error==="object"&&error!==null&&"code" in error?error.code:undefined;
      return failure(code==="P0002"?"not_found":code==="54000"?"capacity":code==="22023"?"invalid_input":"unavailable");
    }
  };
  return {
    list:(cookie:unknown)=>call(cookie,"SELECT commerce.read_customer_wishlist($1::uuid,$2::text) AS result",[],items),
    async set(cookie:unknown,productId:unknown,raw:unknown){
      const id=uuid.safeParse(productId),body=input.safeParse(raw);
      if(!id.success||!body.success)return failure("invalid_input");
      const result=await call(cookie,"SELECT commerce.set_customer_wishlist_item($1::uuid,$2::text,$3::uuid,$4::boolean) AS result",[id.data,body.data.saved],mutation);
      if(result.status==="available"&&(result.data.productId!==id.data||result.data.saved!==body.data.saved))return failure("unavailable");
      return result;
    }
  };
};
export type CustomerWishlistService=ReturnType<typeof createCustomerWishlistService>;

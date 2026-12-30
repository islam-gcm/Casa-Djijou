import { z } from "zod";
import type { TransactionalQueryExecutor } from "../models/database.model.js";
import type { TrackihaOwnerPrincipal } from "../models/identity/trackiha-owner.model.js";
import { isValidUtcTimestamp } from "./utc-timestamp.service.js";

const id=z.string().uuid();
const dates=z.string().refine(isValidUtcTimestamp);
const common={code:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/).transform(v=>v.toUpperCase()),startsAt:dates,endsAt:dates,totalUsageLimit:z.number().int().min(1).max(2_147_483_647),productIds:z.array(id).min(1).max(1000).refine(v=>new Set(v.map(x=>x.toLowerCase())).size===v.length)};
const input=z.discriminatedUnion("kind",[
  z.object({...common,kind:z.literal("fixed_dzd"),fixedAmountMinor:z.number().int().min(1).max(999_999_999_999)}).strict(),
  z.object({...common,kind:z.literal("percentage"),percentageBasisPoints:z.number().int().min(1).max(10_000)}).strict(),
]);
const errorCode=(error:unknown):unknown=>typeof error==="object"&&error!==null&&"code" in error?error.code:undefined;
const rejected=(reason:"INVALID_INPUT"|"FORBIDDEN"|"CONFLICT"|"NOT_FOUND")=>({status:"rejected" as const,reason});

/** Promotion definitions are immutable through this API. Deactivate an old code
 * and create a fresh one for changed rules; consumedredemptions remain intact. */
export const createAdminPromotionService=(db:TransactionalQueryExecutor,configuredStoreId:string)=>{
  const storeId=id.parse(configuredStoreId).toLowerCase();
  const authorized=async(tx:Parameters<Parameters<TransactionalQueryExecutor["transaction"]>[0]>[0],owner:TrackihaOwnerPrincipal)=>{
    if(owner.role!=="owner"||owner.storeId.toLowerCase()!==storeId||!id.safeParse(owner.userId).success)return false;
    return (await tx.query<{allowed:boolean}>("SELECT commerce.lock_configured_owner($1::uuid,$2::uuid) AS allowed",[storeId,owner.userId])).rows[0]?.allowed===true;
  };
  return {
    async create(owner:TrackihaOwnerPrincipal,raw:unknown){
      const parsed=input.safeParse(raw);if(!parsed.success)return rejected("INVALID_INPUT");
      const v=parsed.data;
      if(Date.parse(v.endsAt)<=Date.parse(v.startsAt)||Date.parse(v.endsAt)<=Date.now())return rejected("INVALID_INPUT");
      try{return await db.transaction(async tx=>{
        if(!await authorized(tx,owner))return rejected("FORBIDDEN");
        const products=await tx.query<{id:string}>("SELECT id FROM commerce.products WHERE store_id=$1::uuid AND id=ANY($2::uuid[]) AND status<>'archived'",[storeId,v.productIds]);
        if(products.rows.length!==v.productIds.length)return rejected("INVALID_INPUT");
        const result=await tx.query<{id:string}>(`INSERT INTO commerce.promotions(store_id,code,discount_kind,fixed_amount_minor,percentage_basis_points,starts_at,ends_at,total_usage_limit)
          VALUES($1::uuid,$2,$3,$4::bigint,$5::integer,$6::timestamptz,$7::timestamptz,$8::integer) RETURNING id`,[storeId,v.code,v.kind,v.kind==="fixed_dzd"?v.fixedAmountMinor:null,v.kind==="percentage"?v.percentageBasisPoints:null,v.startsAt,v.endsAt,v.totalUsageLimit]);
        const promotionId=result.rows[0]?.id;if(!promotionId)throw new Error("Promo create failed");
        await tx.query("INSERT INTO commerce.promotion_eligible_products(store_id,promotion_id,product_id) SELECT $1::uuid,$2::uuid,id FROM unnest($3::uuid[]) AS ids(id)",[storeId,promotionId,v.productIds]);
        return {status:"created" as const,id:promotionId,code:v.code};
      });}catch(error){if(errorCode(error)==="23505")return rejected("CONFLICT");throw error;}
    },
    async list(owner:TrackihaOwnerPrincipal){return db.transaction(async tx=>{
      if(!await authorized(tx,owner))return rejected("FORBIDDEN");
      const {rows}=await tx.query(`SELECT p.id,p.code,p.discount_kind,p.fixed_amount_minor::text,p.percentage_basis_points,p.starts_at,p.ends_at,p.total_usage_limit,p.active,
        (SELECT count(*)::text FROM commerce.promotion_redemptions r WHERE r.store_id=p.store_id AND r.promotion_id=p.id) AS used,
        (SELECT coalesce(jsonb_agg(x.product_id ORDER BY x.product_id),'[]'::jsonb) FROM commerce.promotion_eligible_products x WHERE x.store_id=p.store_id AND x.promotion_id=p.id) AS product_ids
        FROM commerce.promotions p WHERE store_id=$1::uuid ORDER BY created_at DESC,id LIMIT 500`,[storeId]);
      return {status:"available" as const,items:rows};
    });},
    async deactivate(owner:TrackihaOwnerPrincipal,promotionId:unknown){
      if(!id.safeParse(promotionId).success)return rejected("INVALID_INPUT");
      return db.transaction(async tx=>{
        if(!await authorized(tx,owner))return rejected("FORBIDDEN");
        const {rows}=await tx.query<{id:string}>("UPDATE commerce.promotions SET active=false,updated_at=clock_timestamp() WHERE store_id=$1::uuid AND id=$2::uuid RETURNING id",[storeId,promotionId]);
        return rows.length===1?{status:"deactivated" as const,id:rows[0]!.id}:rejected("NOT_FOUND");
      });
    },
  };
};
export type AdminPromotionService=ReturnType<typeof createAdminPromotionService>;

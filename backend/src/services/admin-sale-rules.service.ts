import { z } from "zod";
import type { TransactionalQueryExecutor } from "../models/database.model.js";
import type { QueryExecutor } from "../models/catalog/trackiha-source.model.js";
import type { TrackihaOwnerPrincipal } from "../models/identity/trackiha-owner.model.js";
import { isValidUtcTimestamp } from "./utc-timestamp.service.js";
const id=z.string().uuid(),date=z.string().refine(isValidUtcTimestamp);
const common={productId:id,startsAt:date,endsAt:date.nullable()};
const input=z.discriminatedUnion("kind",[z.object({...common,kind:z.literal("fixed_dzd"),fixedAmountMinor:z.number().int().min(1).max(999_999_999_999)}).strict(),z.object({...common,kind:z.literal("percentage"),percentageBasisPoints:z.number().int().min(1).max(10000)}).strict()]);
const reject=(reason:"INVALID_INPUT"|"FORBIDDEN"|"CONFLICT"|"NOT_FOUND")=>({status:"rejected" as const,reason});
export const createAdminSaleRuleService=(db:TransactionalQueryExecutor,configuredStoreId:string)=>{
  const store=id.parse(configuredStoreId).toLowerCase();
  const allowed=async(tx:QueryExecutor,owner:TrackihaOwnerPrincipal)=>owner.role==="owner"&&owner.storeId.toLowerCase()===store&&id.safeParse(owner.userId).success&&(await tx.query<{allowed:boolean}>("SELECT commerce.lock_configured_owner($1::uuid,$2::uuid) AS allowed",[store,owner.userId])).rows[0]?.allowed===true;
  return {
    async create(owner:TrackihaOwnerPrincipal,raw:unknown){
      const parsed=input.safeParse(raw);if(!parsed.success)return reject("INVALID_INPUT");const v=parsed.data;
      if(v.endsAt!==null&&(Date.parse(v.endsAt)<=Date.parse(v.startsAt)||Date.parse(v.endsAt)<=Date.now()))return reject("INVALID_INPUT");
      try{return await db.transaction(async tx=>{
        if(!await allowed(tx,owner))return reject("FORBIDDEN");
        const product=await tx.query<{id:string}>("SELECT id FROM commerce.products WHERE store_id=$1::uuid AND id=$2::uuid AND status<>'archived'",[store,v.productId]);if(product.rows.length!==1)return reject("INVALID_INPUT");
        await tx.query("UPDATE commerce.product_sale_rules SET active=false,deactivated_at=clock_timestamp() WHERE store_id=$1::uuid AND product_id=$2::uuid AND active AND ends_at<=clock_timestamp()",[store,v.productId]);
        const {rows}=await tx.query<{id:string}>(`INSERT INTO commerce.product_sale_rules(store_id,product_id,discount_kind,fixed_amount_minor,percentage_basis_points,starts_at,ends_at) VALUES($1::uuid,$2::uuid,$3,$4::bigint,$5::integer,$6::timestamptz,$7::timestamptz) RETURNING id`,[store,v.productId,v.kind,v.kind==="fixed_dzd"?v.fixedAmountMinor:null,v.kind==="percentage"?v.percentageBasisPoints:null,v.startsAt,v.endsAt]);
        if(!rows[0]?.id)throw new Error("Sale rule not created");return {status:"created" as const,id:rows[0].id};
      });}catch(error){if(typeof error==="object"&&error!==null&&"code" in error&&error.code==="23505")return reject("CONFLICT");throw error;}
    },
    async list(owner:TrackihaOwnerPrincipal){return db.transaction(async tx=>{
      if(!await allowed(tx,owner))return reject("FORBIDDEN");const {rows}=await tx.query("SELECT id,product_id,discount_kind,fixed_amount_minor::text,percentage_basis_points,starts_at,ends_at,active FROM commerce.product_sale_rules WHERE store_id=$1::uuid ORDER BY created_at DESC,id LIMIT 500",[store]);return {status:"available" as const,items:rows};
    });},
    async deactivate(owner:TrackihaOwnerPrincipal,ruleId:unknown){
      if(!id.safeParse(ruleId).success)return reject("INVALID_INPUT");return db.transaction(async tx=>{
        if(!await allowed(tx,owner))return reject("FORBIDDEN");const {rows}=await tx.query<{id:string}>("UPDATE commerce.product_sale_rules SET active=false,deactivated_at=COALESCE(deactivated_at,clock_timestamp()) WHERE store_id=$1::uuid AND id=$2::uuid RETURNING id",[store,ruleId]);return rows[0]?{status:"deactivated" as const,id:rows[0].id}:reject("NOT_FOUND");
      });
    },
  };
};
export type AdminSaleRuleService=ReturnType<typeof createAdminSaleRuleService>;

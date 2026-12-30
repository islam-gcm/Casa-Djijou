import { z } from "zod";
import type { QueryExecutor } from "./catalog/trackiha-source.model.js";
import type { TransactionalQueryExecutor } from "./database.model.js";
import type { TrackihaOwnerPrincipal } from "./identity/trackiha-owner.model.js";

export const adminOrderStatus = z.enum([
  "pending_confirmation", "confirmed", "refused", "preparing", "dispatched", "delivered",
  "canceled", "delivery_failed", "returned",
]);
const uuid = z.string().uuid();
const money = z.string().regex(/^(?:0|[1-9]\d{0,18})$/).refine(v=>BigInt(v)<=9_223_372_036_854_775_807n);
const timestamp = z.union([z.string(),z.date()]).transform((v, ctx)=>{
  const time = new Date(v);
  if(!Number.isFinite(time.getTime())){
    ctx.addIssue({code:"custom",message:"Invalid stored date"});
    return z.NEVER;
  }
  return time.toISOString();
});
const text = z.string().min(1).max(4096);
const service = z.enum(["home","pickup"]);
const summary = z.object({
  order_id:uuid,reference:text,status:adminOrderStatus,currency:z.literal("DZD"),delivery_service:service,
  merchandise_subtotal_minor:money,discount_minor:money,delivery_fee_minor:money,total_minor:money,
  created_at:timestamp,updated_at:timestamp,
}).refine(v=>BigInt(v.merchandise_subtotal_minor)>=BigInt(v.discount_minor)&&
  BigInt(v.merchandise_subtotal_minor)-BigInt(v.discount_minor)+BigInt(v.delivery_fee_minor)===BigInt(v.total_minor));
const item = z.object({
  id:uuid,product_id:uuid,variant_id:uuid,source_product_id:uuid,barcode:text,
  product_name:text,variant_label:text,quantity:money,base_unit_price_minor:money.nullable(),
  unit_price_minor:money,automatic_unit_discount_minor:money,automatic_sale_id:uuid.nullable(),
  gross_amount_minor:money,allocated_discount_minor:money,net_amount_minor:money,
}).refine(v=>BigInt(v.quantity)>0n&&BigInt(v.quantity)*BigInt(v.unit_price_minor)===BigInt(v.gross_amount_minor)&&
  BigInt(v.gross_amount_minor)>=BigInt(v.allocated_discount_minor)&&BigInt(v.gross_amount_minor)-BigInt(v.allocated_discount_minor)===BigInt(v.net_amount_minor)&&
  (v.automatic_sale_id===null ? BigInt(v.automatic_unit_discount_minor)===0n&&
    (v.base_unit_price_minor===null||v.base_unit_price_minor===v.unit_price_minor) :
    v.base_unit_price_minor!==null&&BigInt(v.base_unit_price_minor)===BigInt(v.unit_price_minor)+BigInt(v.automatic_unit_discount_minor)&&v.allocated_discount_minor==="0"));
const address = z.object({
  recipient_name:text,recipient_phone:text,wilaya:text,commune:text,street_address:z.string().max(4096).nullable(),
  additional_details:z.string().max(4096).nullable(),service_point:z.string().max(4096).nullable(),
});
const attempt = z.object({id:uuid,outcome:z.enum(["confirmed","refused","unanswered"]),attempted_at:timestamp});
const event = z.object({id:money,event_type:text,from_status:adminOrderStatus.nullable(),to_status:adminOrderStatus.nullable(),
  actor_kind:z.enum(["customer","staff","system"]),occurred_at:timestamp,
  reason:z.enum(["insufficient_stock","stock_conflict","stock_source_changed"]).nullable()});
const reservation = z.object({id:uuid,order_item_id:uuid,location_id:uuid,location_kind:z.enum(["warehouse","retail"]),
  quantity:z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,3})?$/).refine(v=>Number(v)>0),
  status:z.enum(["active","released","fulfilled"])});
const detail = z.object({customer_email:text,customer_name:text,customer_phone:text,address:address.nullable(),
  items:z.array(item).min(1),phone_attempts:z.array(attempt).max(101),events:z.array(event).max(101),reservations:z.array(reservation)});

const listInput = z.object({
  status:adminOrderStatus.optional(),limit:z.number().int().min(1).max(50),offset:z.number().int().min(0).max(10_000),
}).strict();
export type AdminOrderListInput = z.infer<typeof listInput>;
const summaryColumns = `o.id AS order_id, o.public_code AS reference,o.status,o.currency,o.delivery_service,
  o.merchandise_subtotal_minor::text AS merchandise_subtotal_minor,o.merchandise_discount_minor::text AS discount_minor,
  o.delivery_fee_minor::text AS delivery_fee_minor,o.total_minor::text AS total_minor,o.created_at,o.updated_at`;

export const adminListOrdersSql = `SELECT ${summaryColumns}
  FROM commerce.orders o
  WHERE o.store_id=$1::uuid AND ($2::text IS NULL OR o.status=$2::text)
  ORDER BY o.created_at DESC,o.id DESC LIMIT $3::integer OFFSET $4::integer`;

// A single snapshot statement avoids assembling incompatible order/hold/status
// views across separate queries. Deliberately allowlist fields rather than
// returning order fingerprints, idempotency digests, raw event details, tokens
// or any provider payload. The queue has no customer contact information.
export const adminGetOrderSql = `SELECT ${summaryColumns},o.customer_email,o.customer_name,o.customer_phone,
  (SELECT jsonb_build_object('recipient_name',a.recipient_name,'recipient_phone',a.recipient_phone,
    'wilaya',a.wilaya_name_snapshot,'commune',a.commune_name_snapshot,'street_address',a.street_address,
    'additional_details',a.additional_details,'service_point',a.service_point_snapshot)
    FROM commerce.order_addresses a WHERE a.store_id=o.store_id AND a.order_id=o.id) AS address,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id',i.id,'product_id',i.product_id,'variant_id',i.variant_id,
    'source_product_id',i.source_product_id,'barcode',i.source_barcode_snapshot,'product_name',i.product_name_snapshot,
    'variant_label',i.variant_label_snapshot,'quantity',i.quantity::text,'base_unit_price_minor',i.base_unit_price_minor::text,
    'unit_price_minor',i.unit_price_minor::text,'automatic_unit_discount_minor',i.automatic_unit_discount_minor::text,
    'automatic_sale_id',i.automatic_sale_id,'gross_amount_minor',i.gross_amount_minor::text,
    'allocated_discount_minor',i.allocated_discount_minor::text,'net_amount_minor',i.net_amount_minor::text)
    ORDER BY i.created_at,i.id) FROM commerce.order_items i WHERE i.store_id=o.store_id AND i.order_id=o.id),'[]'::jsonb) AS items,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'outcome',a.outcome,'attempted_at',a.attempted_at)
      ORDER BY a.attempted_at DESC,a.id DESC) FROM
    (SELECT id,outcome,attempted_at FROM commerce.order_phone_attempts p WHERE p.store_id=o.store_id AND p.order_id=o.id
      ORDER BY attempted_at DESC,id DESC LIMIT 101) a),'[]'::jsonb) AS phone_attempts,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id',e.id::text,'event_type',e.event_type,'from_status',e.from_status,
    'to_status',e.to_status,'actor_kind',e.actor_kind,'occurred_at',e.occurred_at,
    'reason',CASE WHEN e.details->>'reason' IN ('insufficient_stock','stock_conflict','stock_source_changed')
      THEN e.details->>'reason' ELSE NULL END) ORDER BY e.occurred_at DESC,e.id DESC) FROM
    (SELECT id,event_type,from_status,to_status,actor_kind,occurred_at,details FROM commerce.order_events x
      WHERE x.store_id=o.store_id AND x.order_id=o.id ORDER BY occurred_at DESC,id DESC LIMIT 101) e),'[]'::jsonb) AS events,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id',r.id,'order_item_id',r.order_item_id,'location_id',r.location_id,
    'location_kind',r.location_kind,'quantity',r.quantity::text,'status',r.status)
    ORDER BY r.order_item_id,r.location_kind,r.location_id)
    FROM commerce.online_stock_reservations r WHERE r.store_id=o.store_id AND r.order_id=o.id),'[]'::jsonb) AS reservations
  FROM commerce.orders o WHERE o.store_id=$1::uuid AND o.id=$2::uuid`;

const rejected = (reason:"INVALID_INPUT"|"FORBIDDEN"|"NOT_FOUND")=>({status:"rejected" as const,reason});

export const createAdminOrdersRepository = (db:TransactionalQueryExecutor,configuredStoreId:string) => {
  const storeId=uuid.parse(configuredStoreId).toLowerCase();
  const authorized=async(tx:QueryExecutor,principal:TrackihaOwnerPrincipal):Promise<boolean>=>{
    if(principal.role!=="owner"||principal.storeId.toLowerCase()!==storeId||!uuid.safeParse(principal.userId).success)return false;
    const result=await tx.query<{allowed:boolean}>("SELECT commerce.lock_configured_owner($1::uuid,$2::uuid) AS allowed",[storeId,principal.userId]);
    return result.rows.length===1&&result.rows[0]?.allowed===true;
  };
  return {
    async list(principal:TrackihaOwnerPrincipal,raw:AdminOrderListInput){
      const input=listInput.safeParse(raw);
      if(!input.success)return rejected("INVALID_INPUT");
      const v=input.data;
      return db.transaction(async tx=>{
        if(!await authorized(tx,principal))return rejected("FORBIDDEN");
        const {rows}=await tx.query(adminListOrdersSql,[storeId,v.status??null,v.limit+1,v.offset]);
        const orders=rows.map(row=>summary.parse(row));
        return {status:"available" as const,items:orders.slice(0,v.limit),
          next_offset:orders.length>v.limit&&v.offset+v.limit<=10_000?v.offset+v.limit:null};
      });
    },
    async get(principal:TrackihaOwnerPrincipal,orderId:string){
      if(!uuid.safeParse(orderId).success)return rejected("INVALID_INPUT");
      return db.transaction(async tx=>{
        if(!await authorized(tx,principal))return rejected("FORBIDDEN");
        const {rows}=await tx.query(adminGetOrderSql,[storeId,orderId]);
        if(rows.length===0)return rejected("NOT_FOUND");
        if(rows.length!==1)throw new Error("Invalid admin order result");
        const header=summary.parse(rows[0]);
        const data=detail.parse(rows[0]);
        if(data.items.reduce((sum,i)=>sum+BigInt(i.gross_amount_minor),0n)!==BigInt(header.merchandise_subtotal_minor)||
          data.items.reduce((sum,i)=>sum+BigInt(i.allocated_discount_minor),0n)!==BigInt(header.discount_minor))throw new Error("Invalid order snapshot totals");
        return {status:"available" as const,order:{...header,...data,events:data.events.slice(0,100),
          phone_attempts:data.phone_attempts.slice(0,100),more_events:data.events.length>100,more_phone_attempts:data.phone_attempts.length>100}};
      });
    },
  };
};
export type AdminOrdersRepository=ReturnType<typeof createAdminOrdersRepository>;

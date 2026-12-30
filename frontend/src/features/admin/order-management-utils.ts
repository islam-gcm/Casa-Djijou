export const orderStatuses=['pending_confirmation','confirmed','refused','preparing','dispatched','delivered','canceled','delivery_failed','returned'] as const;
export type OrderStatus=typeof orderStatuses[number];
export type StockAction='phone_confirmed'|'phone_refused'|'phone_unanswered'|'prepare'|'dispatch'|'cancel';
export type ParcelStatus='verified'|'rejected'|'needs_reconciliation'|'cancellation_pending'|'canceled'|'unknown';
export type ParcelResult={status:ParcelStatus;tracking?:string};
export type Reservation={id:string;order_item_id:string;location_kind:string;quantity:string;status:string};
export type AllocationDraft={quantity:string;condition:'sellable'|'damaged'};
export type Allocation={reservation_id:string;quantity:string;condition:'sellable'|'damaged'};
export type Dimensions={lengthCm:string;widthCm:string;heightCm:string;weightKg:string};
export const emptyDimensions=():Dimensions=>({lengthCm:'',widthCm:'',heightCm:'',weightKg:''});
export const isUuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
export const isOrderStatus=(v:unknown):v is OrderStatus=>typeof v==='string'&&(orderStatuses as readonly string[]).includes(v);
export const isReference=(v:string,max=200):boolean=>v.trim().length>0&&v.trim().length<=max&&!/[\u0000-\u001f\u007f]/.test(v.trim());

/** Parcel functions in 20261226002500 require preparing, never dispatched. */
export const canManageParcel=(status:string)=>status==='preparing';
export const canRecordDelivery=(status:string)=>status==='dispatched';
export const canReceiveReturn=(status:string)=>['delivered','delivery_failed','returned'].includes(status);
export function stockActions(status:string,verifiedParcel=false):StockAction[]{
  if(status==='pending_confirmation')return ['phone_confirmed','phone_refused','phone_unanswered','cancel'];
  if(status==='confirmed')return ['prepare','cancel'];
  if(status==='preparing')return verifiedParcel?['dispatch','cancel']:['cancel'];
  return [];
}
export function parcelDimensions(d:Dimensions):Record<keyof Dimensions,number>|null{
 const out={} as Record<keyof Dimensions,number>;
 for(const key of Object.keys(emptyDimensions()) as (keyof Dimensions)[]){
  const raw=d[key].trim();const value=Number(raw);
  if(!/^\d+(?:\.\d+)?$/.test(raw)||!Number.isFinite(value)||value<=0||value>(key==='weightKg'?20:100))return null;
  out[key]=value;
 }
 return out;
}
const quantityPattern=/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/;
function quantityMilli(v:string,strict=true):bigint|null{
 if(!(strict?quantityPattern:/^(?:0|[1-9]\d{0,11})(?:\.\d{1,3})?$/).test(v))return null;
 const [whole,fraction='']=v.split('.');
 return BigInt(whole)*1000n+BigInt(fraction.padEnd(3,'0'));
}
/** Every nonempty allocation must be valid; prior receipts aren't in this API so the server remains authoritative. */
export function returnAllocations(reservations:Reservation[],drafts:Record<string,AllocationDraft>):Allocation[]|null{
 const out:Allocation[]=[];
 for(const [id,draft] of Object.entries(drafts)){
  if(draft.quantity==='')continue;
  const reservation=reservations.find(r=>r.id===id&&r.status==='fulfilled');
  if(!reservation||!isUuid(id)||!['sellable','damaged'].includes(draft.condition))return null;
  const qty=quantityMilli(draft.quantity),max=quantityMilli(reservation.quantity,false);
  if(qty===null||max===null||qty<=0n||qty>max)return null;
  out.push({reservation_id:id,quantity:draft.quantity,condition:draft.condition});
 }
 return out.length>0&&out.length<=1000?out:null;
}
export function orderListPath(cancellations:boolean,filter:string,offset=0):string{
 if(!Number.isInteger(offset)||offset<0||offset>10000||(!cancellations&&filter&&!isOrderStatus(filter)))throw Error('INVALID_ORDER_QUERY');
 const params=new URLSearchParams({limit:'50',offset:String(offset)});
 if(!cancellations&&filter)params.set('status',filter);
 return (cancellations?'/admin/cancellation-requests':'/admin/orders')+'?'+params;
}
export type OrderQueueRow={order_id:string;reference:string;status:string;order_status?:OrderStatus;total_minor?:string;created_at?:string;requested_at?:string;delivery_service?:'home'|'pickup'};
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
export function parseOrderPage(raw:unknown,cancellations:boolean):{items:OrderQueueRow[];next_offset:number|null}{
 if(!record(raw)||!Array.isArray(raw.items)||raw.items.length>50||
   (raw.next_offset!==null&&(!Number.isInteger(raw.next_offset)||Number(raw.next_offset)<1||Number(raw.next_offset)>10000)))throw Error('INVALID_RESPONSE');
 const items=raw.items.map(v=>{
  if(!record(v)||!isUuid(v.order_id)||typeof v.reference!=='string'||!v.reference)throw Error('INVALID_RESPONSE');
  if(cancellations){
    if(!['pending','declined','canceled','closed'].includes(String(v.status))||!isOrderStatus(v.order_status)||typeof v.requested_at!=='string')throw Error('INVALID_RESPONSE');
  }else if(!isOrderStatus(v.status)||typeof v.total_minor!=='string'||!/^\d+$/.test(v.total_minor)||typeof v.created_at!=='string')throw Error('INVALID_RESPONSE');
  return v as OrderQueueRow;
 });
 if(new Set(items.map(i=>i.order_id)).size!==items.length)throw Error('INVALID_RESPONSE');
 return {items,next_offset:raw.next_offset as number|null};
}
/** Read only exact server-provided statuses; a 409 may carry a real persisted blocked or reconciliation result. */
export class OrderApiError extends Error {
 constructor(readonly status:number,readonly code:string){super(code);this.name='OrderApiError';}
}
export function parseOrderEnvelope(status:number,raw:unknown,allowConflictData=false):unknown{
 if(!record(raw))throw new OrderApiError(status,'INVALID_RESPONSE');
 if(status<200||status>=300){
  if(status===409&&allowConflictData&&record(raw.data)&&!raw.error)return raw.data;
  const code=record(raw.error)&&typeof raw.error.code==='string'?raw.error.code:'REQUEST_FAILED';
  throw new OrderApiError(status,code);
 }
 if(raw.error||!('data' in raw)||raw.data===undefined)throw new OrderApiError(status,'INVALID_RESPONSE');
 return raw.data;
}
export function interpretOperation(path:string,raw:unknown):{kind:'applied'}|{kind:'blocked';reason:string}|{kind:'parcel';parcel:ParcelResult}{
 if(!record(raw))throw Error('INVALID_RESPONSE');
 if(path.endsWith('/stock-operation')){
   if(raw.outcome==='applied'&&isOrderStatus(raw.status)&&raw.reason===null)return {kind:'applied'};
   if(raw.outcome==='blocked'&&isOrderStatus(raw.status)&&['insufficient_stock','stock_conflict','stock_source_changed'].includes(String(raw.reason)))return {kind:'blocked',reason:String(raw.reason)};
 }else if(path.includes('/parcel')){
   const status=String(raw.status);
   if(status==='verified'&&typeof raw.tracking==='string'&&/^[A-Za-z0-9_-]{1,90}$/.test(raw.tracking))return {kind:'parcel',parcel:{status,tracking:raw.tracking}};
   if(['rejected','needs_reconciliation','cancellation_pending','canceled'].includes(status))return {kind:'parcel',parcel:{status:status as ParcelStatus}};
 }else if(path.endsWith('/delivery-outcome')){
   if(raw.status==='delivered'&&isUuid(raw.online_sale_id)||raw.status==='delivery_failed'&&raw.online_sale_id===null)return {kind:'applied'};
 }else if(path.endsWith('/delivery-correction')){
   if(raw.status==='delivery_failed'&&isUuid(raw.correction_id))return {kind:'applied'};
 }else if(path.endsWith('/return-receipt')){
   if(['delivered','delivery_failed','returned'].includes(String(raw.status))&&isUuid(raw.receipt_id))return {kind:'applied'};
 }else if(path.endsWith('/decline')&&raw.status==='declined')return {kind:'applied'};
 throw Error('INVALID_RESPONSE');
}
export const formatMinorDzd = (minor: unknown, locale: string): string => {
 if(typeof minor!=='string'||!/^[-]?\d+$/.test(minor))return '—';
 const amount=BigInt(minor);const value=amount<0n?-amount:amount;
 const language=locale==='ar'?'ar-DZ':locale==='en'?'en':'fr-DZ';
 const whole=new Intl.NumberFormat(language,{maximumFractionDigits:0}).format(value/100n);
 const fraction=value%100n;
 const decimal=new Intl.NumberFormat(language).formatToParts(.1).find(p=>p.type==='decimal')?.value??'.';
 const fractional=new Intl.NumberFormat(language,{minimumIntegerDigits:2,maximumFractionDigits:0,useGrouping:false}).format(fraction);
 return (amount<0n?'−':'')+whole+(fraction?decimal+fractional:'')+' DA';
};
/** Staff enter delivery evidence in current Algiers civil time (UTC+01:00). */
export function algeriaProofTime(value:string):string|null {
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))return null;
 const utcRead=Date.parse(value+':00.000Z');
 if(!Number.isFinite(utcRead)||new Date(utcRead).toISOString().slice(0,16)!==value)return null;
 return new Date(utcRead-3600000).toISOString();
}

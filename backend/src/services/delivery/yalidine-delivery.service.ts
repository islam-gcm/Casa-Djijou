import type { YalidineHttpReader } from "../../models/delivery/yalidine-rate.model.js";
import { ceilCustomerPriceMinor } from "../customer-cash-pricing.service.js";
import { readYalidineBaseRates } from "./yalidine-rate.service.js";

export type DeliveryWilaya = { id: number; name: string };
export type DeliveryCommune = { id: number; name: string; wilayaId: number; pickupAvailable: boolean };
export type DeliveryCenter = { id: number; name: string; address: string; communeId: number };
type CacheEntry = { data: unknown; observedAt: number };
const originWilayaCode = 16; // Client-confirmed carrier handoff in Algiers.
const freshnessMs = 5 * 60_000; // Proposed engineering default; checkout re-fetches independently.
const obj = (v: unknown): v is Record<string,unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const positive = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v < 1_000_000_000;
const label = (v: unknown): v is string => typeof v === "string" && v.trim() === v && v.length > 0 && v.length <= 300 && !/[\x00-\x1f\x7f]/.test(v);
const flag = (v: unknown): v is 0 | 1 => v === 0 || v === 1;
const validClock = (v: number): boolean => Number.isSafeInteger(v) && v >= 0 && v <= 8_640_000_000_000_000 - freshnessMs;

/** Reads the complete live payload. Fail closed on unexpected pagination rather than offering incomplete coverage. */
const completeRows = (value: unknown): Record<string,unknown>[] => {
  if (!obj(value) || value.has_more !== false || !Array.isArray(value.data) || value.data.length > 1000 ||
      value.total_data !== value.data.length || !value.data.every(obj)) throw new Error("Invalid or incomplete carrier geography");
  return value.data;
};

const unique = <T extends {id:number}>(rows: T[]): T[] => {
  if (new Set(rows.map(x=>x.id)).size !== rows.length) throw new Error("Duplicate carrier location");
  return rows;
};

/** Public delivery lookup: cache raw fixed-origin provider reads, coalesce in-flight requests,
 * and restrict fee/center queries to verified available geography. Fees are base express
 * tariffs, per the client's 2026-12-26 policy; other carrier charges are shop-side. */
export const createYalidineDeliveryService = (reader: YalidineHttpReader, now: () => number = Date.now) => {
  const cache = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Promise<CacheEntry>>();
  const get = async (endpoint: string): Promise<CacheEntry> => {
    const startedAt = now();
    if(!validClock(startedAt))throw new Error("Carrier observation clock unavailable");
    const cached = cache.get(endpoint);
    if(cached&&startedAt<cached.observedAt)throw new Error("Carrier observation clock regressed");
    if (cached && startedAt - cached.observedAt < freshnessMs) return cached;
    const pending = inFlight.get(endpoint);
    if (pending) return pending;
    if (inFlight.size >= 4) throw new Error("Carrier lookup capacity reached");
    const operation = (async () => {
      const data = (await reader.get(endpoint)).data;
      const entry = { data, observedAt: now() };
      if(!validClock(entry.observedAt)||entry.observedAt<startedAt)throw new Error("Carrier observation clock unavailable");
      if (cache.size >= 256) cache.delete(cache.keys().next().value!);
      cache.set(endpoint,entry);
      return entry;
    })();
    inFlight.set(endpoint,operation);
    try { return await operation; } finally { inFlight.delete(endpoint); }
  };
  const readWilayas = async () => {
    const entry=await get("/wilayas/"),rows = completeRows(entry.data);
    const locations=unique(rows.map(r=>{
      if (!positive(r.id) || !label(r.name) || !flag(r.is_deliverable)) throw new Error("Invalid carrier wilaya");
      return {id:r.id,name:r.name,deliverable:r.is_deliverable};
    })).filter(r=>r.deliverable===1).map(({id,name})=>({id,name}));
    return {locations,observedAt:entry.observedAt};
  };
  const readCommunes=async (wilayaId:number)=>{
    const entry=await get(`/communes/?wilaya_id=${wilayaId}`),rows = completeRows(entry.data);
    const locations=unique(rows.map(r=>{
      if (!positive(r.id) || !label(r.name) || r.wilaya_id!==wilayaId || !flag(r.is_deliverable) || !flag(r.has_stop_desk)) throw new Error("Invalid carrier commune");
      return {id:r.id,name:r.name,wilayaId,pickupAvailable:r.has_stop_desk===1,deliverable:r.is_deliverable};
    })).filter(r=>r.deliverable===1).map(({deliverable:_,...row})=>row);
    return {locations,observedAt:entry.observedAt};
  };
  const readCenters=async (wilayaId:number,communeId:number)=>{
    const entry=await get(`/centers/?wilaya_id=${wilayaId}`),rows = completeRows(entry.data);
    // Validate identity, uniqueness and geography for every row before filtering.
    // A complete carrier page can contain an unusable display label. Do not
    // suppress unrelated verified centers or invent a name/address for that row.
    const identified=unique(rows.map(r=>{
      if (!positive(r.center_id) || !positive(r.commune_id) || r.wilaya_id!==wilayaId) throw new Error("Invalid carrier center");
      return {id:r.center_id,name:r.name,address:r.address,communeId:r.commune_id};
    }));
    const locations:DeliveryCenter[]=identified.flatMap(r=>{
      if(r.communeId!==communeId)return [];
      const name=typeof r.name==="string"?r.name.trim():null,address=typeof r.address==="string"?r.address.trim():null;
      // Whitespace normalization only; never coerce missing or invalid labels.
      if(!label(name)||!label(address))return [];
      return [{id:r.id,name,address,communeId:r.communeId}];
    });
    return {locations,observedAt:entry.observedAt};
  };
  const wilayas=async ():Promise<DeliveryWilaya[]> => (await readWilayas()).locations;
  const communes=async(wilayaId:number):Promise<DeliveryCommune[]>=>{
    if(!positive(wilayaId)||!(await wilayas()).some(r=>r.id===wilayaId))return [];
    return (await readCommunes(wilayaId)).locations;
  };
  const centers=async(wilayaId:number,communeId:number):Promise<DeliveryCenter[]>=>{
    if(!positive(communeId)||!(await communes(wilayaId)).some(r=>r.id===communeId&&r.pickupAvailable))return [];
    return (await readCenters(wilayaId,communeId)).locations;
  };
  const pair=async(wilayaId:number,communeId:number)=>{
    if(!positive(wilayaId)||!positive(communeId))return null;
    const wilayaPage=await readWilayas(),destination=wilayaPage.locations.find(r=>r.id===wilayaId);
    if(!destination)return null;
    const communePage=await readCommunes(wilayaId),commune=communePage.locations.find(r=>r.id===communeId);
    if(!commune)return null;
    const observedAt=Math.min(wilayaPage.observedAt,communePage.observedAt),current=now();
    if(!validClock(current)||current<Math.max(wilayaPage.observedAt,communePage.observedAt)||current>=observedAt+freshnessMs)return null;
    return {destination,commune,origin:wilayaPage.locations.find(row=>row.id===originWilayaCode),observedAt,latestObservedAt:Math.max(wilayaPage.observedAt,communePage.observedAt)};
  };
  /** Read the selected carrier-coded pair without obtaining a tariff or
   * creating a quote/order. A saved address is never a delivery guarantee. */
  const addressGeography=async(wilayaId:number,communeId:number)=>{
    const location=await pair(wilayaId,communeId);
    return location?{wilayaCode:location.destination.id,communeCode:location.commune.id,wilayaName:location.destination.name,
      communeName:location.commune.name,observedAt:new Date(location.observedAt).toISOString()}:null;
  };
  const quote = async (wilayaId:number,communeId:number,service:"home"|"pickup",centerId?:number) => {
    // Fail closed for untrusted runtime callers as well as typed controllers.
    if(!positive(wilayaId)||!positive(communeId)||(service!=="home"&&service!=="pickup")||
      (service==="home"?centerId!==undefined:!positive(centerId)))return null;
    const location=await pair(wilayaId,communeId);
    if(!location?.origin)return null;
    const {origin,destination,commune}=location;
    const centerPage=service==="pickup"&&commune.pickupAvailable&&positive(centerId)?await readCenters(wilayaId,communeId):undefined;
    const pickupCenter=centerPage?.locations.find(row=>row.id===centerId);
    if (service === "pickup" && !pickupCenter) return null;
    if (service === "home" && centerId!==undefined) return null;
    const route={fromWilayaCode:originWilayaCode,toWilayaCode:wilayaId,toCommuneCode:communeId};
    const endpoint=`/fees/?from_wilaya_id=${originWilayaCode}&to_wilaya_id=${wilayaId}`;
    const feeData=await get(endpoint);
    const cachedReader:YalidineHttpReader={get:async <T>(path:string)=>{if(path!==endpoint)throw new Error("Mismatched fee route");return {data:feeData.data as T};}};
    const result=await readYalidineBaseRates(cachedReader,route,()=>new Date(feeData.observedAt));
    if(result.status!=="available") return null;
    const rawFeeMinor=service==="home"?result.rates.expressHomeMinor:result.rates.expressDeskMinor;
    const feeMinor=ceilCustomerPriceMinor(rawFeeMinor);
    // The checkout fee cannot outlive underlying verified geography/center
    // evidence: use the oldest constituent observation, never the response time.
    const observedNow=now(),oldest=Math.min(location.observedAt,centerPage?.observedAt??feeData.observedAt,feeData.observedAt);
    const latest=Math.max(location.latestObservedAt,centerPage?.observedAt??feeData.observedAt,feeData.observedAt);
    if(feeMinor===null || !validClock(observedNow)||observedNow<latest||observedNow>=oldest+freshnessMs) return null;
    return {source:"yalidine" as const, currency:"DZD" as const, feeMinor, service, originWilayaCode,originWilayaName:origin.name,destinationWilayaCode:wilayaId,destinationWilayaName:destination.name,destinationCommuneCode:communeId,destinationCommuneName:commune.name, ...(pickupCenter===undefined?{}:{centerId:pickupCenter.id,centerName:pickupCenter.name,centerAddress:pickupCenter.address}), fetchedAt:new Date(oldest).toISOString(),expiresAt:new Date(oldest+freshnessMs).toISOString(), policy:"customer_base_express_tariff" as const};
  };
  return {wilayas,communes,centers,quote,addressGeography};
};

export type YalidineDeliveryService = ReturnType<typeof createYalidineDeliveryService>;

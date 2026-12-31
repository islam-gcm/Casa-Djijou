import {useEffect,useRef,useState} from 'react';

type Expiring={expiresAt:string};
type RequestState<T>={key:string|null;revision:number;status:'idle'|'loading'|'ready'|'error'|'expired';value?:T;error?:unknown};
export const checkoutKey=(...parts:unknown[])=>JSON.stringify(parts);
export const isFresh=(value:Expiring,now=Date.now())=>Number.isFinite(Date.parse(value.expiresAt))&&Date.parse(value.expiresAt)>now;

/** The pickup quote depends on the selected, verified center, not only the commune. */
export function deliverySelection(wilaya:string,commune:string,service:'home'|'pickup',center:string,
  wilayas:readonly {id:number}[],communes:readonly {id:number;wilayaId:number;pickupAvailable:boolean}[],centers:readonly {id:number;communeId:number}[]){
  if(!wilayas.some(w=>String(w.id)===wilaya))return null;
  const selected=communes.find(c=>String(c.id)===commune&&String(c.wilayaId)===wilaya);
  if(!selected)return null;
  if(service==='home')return {wilaya:Number(wilaya),commune:selected.id,service};
  if(!selected.pickupAvailable||!centers.some(c=>String(c.id)===center&&c.communeId===selected.id))return null;
  return {wilaya:Number(wilaya),commune:selected.id,service,center:Number(center)};
}

/** Cancel pending work and ignore even late responses from a transport that cannot abort. */
export function scheduleCheckoutRequest<T>(delay:number,request:(signal:AbortSignal)=>Promise<T>,resolve:(value:T)=>void,reject:(error:unknown)=>void){
  const controller=new AbortController();
  const timer=setTimeout(()=>{
    if(controller.signal.aborted)return;
    Promise.resolve().then(()=>{controller.signal.throwIfAborted();return request(controller.signal);}).then(value=>{
      if(!controller.signal.aborted)resolve(value);
    },error=>{if(!controller.signal.aborted)reject(error);});
  },delay);
  return ()=>{clearTimeout(timer);controller.abort();};
}

/** Results are keyed by the full request inputs and retry revision. No previous
 * quote or total is visible while a different request is pending. An expired
 * result needs a deliberate refresh: no background polling or retry loop. */
export function useAutomaticCheckoutRequest<T extends Expiring>(key:string|null,enabled:boolean,delay:number,request:(signal:AbortSignal)=>Promise<T>){
  const [revision,setRevision]=useState(0);
  const [state,setState]=useState<RequestState<T>>({key:null,revision:0,status:'idle'});
  const requestRef=useRef(request);requestRef.current=request;
  useEffect(()=>{
    if(!enabled)return;
    if(!key){setState({key:null,revision,status:'idle'});return;}
    setState({key,revision,status:'loading'});
    const execute=requestRef.current;
    return scheduleCheckoutRequest(delay,execute,value=>{
      setState({key,revision,status:isFresh(value)?'ready':'expired',value});
    },error=>setState({key,revision,status:'error',error}));
  },[key,enabled,delay,revision]);
  useEffect(()=>{
    if(!enabled||state.key!==key||state.revision!==revision||state.status!=='ready'||!state.value)return;
    const timer=setTimeout(()=>setState(old=>old===state?{...old,status:'expired'}:old),Math.min(2_147_483_647,Math.max(0,Date.parse(state.value.expiresAt)-Date.now())));
    return()=>clearTimeout(timer);
  },[state,key,enabled,revision]);
  const matches=key!==null&&state.key===key&&state.revision===revision;
  const status=!key?'idle':!matches?'loading':enabled&&state.status==='ready'&&state.value&&!isFresh(state.value)?'expired':state.status;
  return {status,value:matches&&status==='ready'?state.value??null:null,error:matches&&status==='error'?state.error:undefined,retry:()=>setRevision(old=>old+1)};
}

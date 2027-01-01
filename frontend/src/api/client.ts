import {useCallback,useEffect,useState} from 'react';
import {createCategoryRequestPool} from './category-request';
import {createAccountReadQueue} from './account-read-queue';
import {hostedPublicPreview} from '../features/admin/pilot-mode';
import {publicPreviewBlocksOrderPlacement} from '../features/checkout/preview-policy';

export class ApiError extends Error {
  constructor(public status:number,public code:string,public requestId?:string){
    super(code);this.name='ApiError';
  }
}
type Envelope<T>={data?:T;error?:{code?:string};request_id?:string};
const accountReads=createAccountReadQueue(2);
export async function api<T>(path:string,init:RequestInit={}):Promise<T>{
  if((init.method??'GET').toUpperCase()==='GET'&&path.startsWith('/account/'))return accountReads(()=>request<T>(path,init),init.signal);
  return request<T>(path,init);
}
async function request<T>(path:string,init:RequestInit):Promise<T>{
  if(!path.startsWith('/')||path.startsWith('//'))throw new ApiError(0,'INVALID_REQUEST');
  if(publicPreviewBlocksOrderPlacement(hostedPublicPreview,path,init.method))throw new ApiError(403,'CHECKOUT_UNAVAILABLE');
  // Account mutations without parameters still require a JSON body at the server's origin/CSRF guard.
  const method=(init.method??'GET').toUpperCase();
  const bodylessAccountMutation=(method==='POST'&&path==='/account/logout')||(method==='PUT'&&/^\/account\/addresses\/[^/]+\/default$/.test(path))||(method==='DELETE'&&/^\/account\/addresses\/[^/]+$/.test(path));
  if(bodylessAccountMutation&&init.body==null)init={...init,body:'{}'};
  const headers=new Headers(init.headers);
  headers.set('Accept','application/json');
  if(typeof init.body==='string'&&!headers.has('Content-Type'))headers.set('Content-Type','application/json');
  let response:Response;
  try{response=await fetch('/api/v1'+path,{...init,headers,credentials:'same-origin',cache:'no-store'});}
  catch(err){if(err instanceof DOMException&&err.name==='AbortError')throw err;throw new ApiError(0,'NETWORK_UNAVAILABLE');}
  let envelope:Envelope<T>;
  try{envelope=await response.json() as Envelope<T>;}catch{throw new ApiError(response.status,'INVALID_RESPONSE');}
  if(!response.ok||envelope.error)throw new ApiError(response.status,envelope.error?.code??'REQUEST_FAILED',envelope.request_id);
  if(!('data' in envelope))throw new ApiError(response.status,'INVALID_RESPONSE',envelope.request_id);
  return envelope.data as T;
}
const categoryRequest=createCategoryRequestPool<unknown>((path,signal)=>api(path,{signal}));
export function useResource<T>(path:string|null){
  const [version,setVersion]=useState(0);
  const [state,setState]=useState<{path:string|null;data?:T;error:ApiError|null;loading:boolean}>({path:null,error:null,loading:false});
  const reload=useCallback(()=>{setState({path,error:null,loading:path!==null});setVersion(v=>v+1);},[path]);
  useEffect(()=>{
    if(!path){setState({path:null,error:null,loading:false});return;}
    const ctrl=new AbortController();
    setState({path,error:null,loading:true});
    const request=/^\/catalog\/categories\?locale=(fr|en|ar)$/.test(path)?categoryRequest(path,ctrl.signal) as Promise<T>:api<T>(path,{signal:ctrl.signal});
    request.then(data=>{
      if(!ctrl.signal.aborted)setState({path,data,error:null,loading:false});
    }).catch(error=>{
      if(!ctrl.signal.aborted)setState({path,error:error instanceof ApiError?error:new ApiError(0,'NETWORK_UNAVAILABLE'),loading:false});
    });
    return()=>ctrl.abort();
  },[path,version]);
  return {data:state.path===path?state.data:undefined,error:state.path===path?state.error:null,loading:path!==null&&(state.path!==path||state.loading),reload};
}

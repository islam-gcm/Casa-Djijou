/** No cache, retry, or mutation. Limit a single browser's simultaneous account
 * reads so the dashboard cannot overwhelm the hosted preview gateway. */
export function createAccountReadQueue(limit=2){
  let active=0;
  const pending: Array<()=>void>=[];
  function drain(){while(active<limit&&pending.length>0)pending.shift()!();}
  return function enqueue<T>(load:()=>Promise<T>,signal?:AbortSignal|null):Promise<T>{
    if(signal?.aborted)return Promise.reject(signal.reason);
    return new Promise<T>((resolve,reject)=>{
      function abortQueued(){const index=pending.indexOf(start);if(index<0)return;pending.splice(index,1);reject(signal?.reason);}
      function start(){
        signal?.removeEventListener('abort',abortQueued);
        if(signal?.aborted){reject(signal.reason);return;}
        active++;
        Promise.resolve().then(load).then(resolve,reject).finally(()=>{active--;drain();});
      }
      pending.push(start);signal?.addEventListener('abort',abortQueued,{once:true});drain();
    });
  };
}

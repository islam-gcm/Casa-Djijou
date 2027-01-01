/** Share only a currently running public category request. No settled data, credentials,
 * private resources, stock or order responses are cached. Each consumer can detach. */
export function createCategoryRequestPool<T>(load:(path:string,signal:AbortSignal)=>Promise<T>){
  type Entry={controller:AbortController;promise:Promise<T>;users:number};
  const pending=new Map<string,Entry>();
  return function categoryRequest(path:string,signal:AbortSignal):Promise<T>{
    if(signal.aborted)return Promise.reject(signal.reason);
    let entry=pending.get(path);
    if(!entry){
      const controller=new AbortController();
      const created:Entry={controller,users:0,promise:undefined as unknown as Promise<T>};
      created.promise=Promise.resolve().then(()=>load(path,controller.signal)).finally(()=>{if(pending.get(path)===created)pending.delete(path);});
      pending.set(path,created);entry=created;
    }
    const current=entry;current.users++;
    return new Promise<T>((resolve,reject)=>{
      let active=true;
      function detach(){
        if(!active)return false;
        active=false;signal.removeEventListener('abort',onAbort);current.users--;
        // React's immediate cleanup/re-subscribe must not cancel a still-used request.
        queueMicrotask(()=>{if(current.users===0&&pending.get(path)===current){pending.delete(path);current.controller.abort();}});
        return true;
      }
      function onAbort(){if(detach())reject(signal.reason);}
      signal.addEventListener('abort',onAbort,{once:true});
      current.promise.then(value=>{if(detach())resolve(value);},error=>{if(detach())reject(error);});
    });
  };
}

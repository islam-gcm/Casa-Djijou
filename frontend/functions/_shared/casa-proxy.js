// Cloudflare Pages Functions: same-origin API gateway. No database connections,
// no supplier/provider credentials, no user-controlled upstream or redirects.
const secretPattern=/^[a-f0-9]{64}$/;
const allowedMethods=new Set(['GET','HEAD','POST','PUT','PATCH','DELETE']);
const allowedRequestHeaders=['accept','authorization','cookie','content-type','origin','referer','idempotency-key','x-request-id'];
const allowedResponseHeaders=['content-type','content-security-policy','x-content-type-options','x-frame-options','referrer-policy','retry-after','x-request-id','www-authenticate','allow','vary'];
const error=(status,code,message)=>Response.json({error:{code,message,details:[]}},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const origin=(value,render=false)=>{
  if(typeof value!=='string')throw Error();const u=new URL(value);
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.pathname!=='/'||u.search||u.hash||!u.hostname.includes('.')||(render&&!/^[a-z0-9-]+\.onrender\.com$/.test(u.hostname)))throw Error();return u.origin;
};
async function readBounded(request,limit){
 const length=request.headers.get('content-length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>limit))throw new RangeError();
 if(!request.body)return undefined;const reader=request.body.getReader(),chunks=[];let total=0;
 try{for(;;){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit)throw new RangeError();chunks.push(value);}const bytes=new Uint8Array(total);let off=0;for(const chunk of chunks){bytes.set(chunk,off);off+=chunk.byteLength;}return bytes;}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export async function proxyCasaRequest({request,env},fetcher=fetch){
 let upstream,site,url;try{upstream=origin(env.CASA_RENDER_ORIGIN,true);site=origin(env.CASA_SITE_ORIGIN);url=new URL(request.url);if(!secretPattern.test(env.CASA_EDGE_PROXY_SECRET??''))throw Error();}catch{return error(503,'GATEWAY_UNAVAILABLE','Website API unavailable');}
 if(url.origin!==site)return error(403,'FORBIDDEN','Invalid website host');
 if(!(url.pathname.startsWith('/api/v1/')||url.pathname==='/marketing/unsubscribe')||/%(?:2f|5c|00|2e)/i.test(url.pathname))return error(404,'NOT_FOUND','Not found');
 if(!allowedMethods.has(request.method))return error(405,'METHOD_NOT_ALLOWED','Unsupported method');
 const browserOrigin=request.headers.get('origin');const safe=['GET','HEAD'].includes(request.method);
 if((browserOrigin&&browserOrigin!==site)||(!safe&&browserOrigin!==site))return error(403,'FORBIDDEN','Invalid website origin');
 // Cloudflare sets CF-Connecting-IP on incoming edge requests. Do not forward
 // user-supplied X-Forwarded-For, Host or X-Casa-* headers.
 const ip=request.headers.get('cf-connecting-ip')??'';
 if(!/^[0-9a-f:.]{3,45}$/i.test(ip))return error(503,'GATEWAY_UNAVAILABLE','Website API unavailable');
 const headers=new Headers();for(const name of allowedRequestHeaders){const value=request.headers.get(name);if(value!==null)headers.set(name,value);}
 headers.set('x-casa-edge-token',env.CASA_EDGE_PROXY_SECRET);headers.set('x-casa-client-ip',ip);headers.set('cache-control','no-store');
 const target=new URL(upstream);target.pathname=url.pathname;target.search=url.search;
 let body;
 if(!safe){
  if((request.headers.get('content-encoding')??'identity').toLowerCase()!=='identity')return error(415,'UNSUPPORTED_ENCODING','Unsupported request encoding');
  const image=request.method==='POST'&&url.pathname==='/api/v1/admin/catalog/images';
  try{body=await readBounded(request,image?5*1024*1024:64*1024);}catch(e){return error(e instanceof RangeError?413:400,'INVALID_BODY','Request body rejected');}
 }
 try{
  const response=await fetcher(target.toString(),{method:request.method,headers,body,redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(90000)});
  if(response.status>=300&&response.status<400){await response.body?.cancel().catch(()=>{});return error(502,'GATEWAY_UNAVAILABLE','Unexpected upstream redirect');}
  const resultHeaders=new Headers();for(const name of allowedResponseHeaders){const value=response.headers.get(name);if(value!==null)resultHeaders.set(name,value);}
  const cookies=typeof response.headers.getSetCookie==='function'?response.headers.getSetCookie():typeof response.headers.getAll==='function'?response.headers.getAll('Set-Cookie'):[];
  if(response.headers.has('set-cookie')&&!cookies.length)throw Error();
  for(const value of cookies)resultHeaders.append('Set-Cookie',value);
  resultHeaders.set('Cache-Control','no-store');resultHeaders.set('X-Content-Type-Options','nosniff');
  return new Response(response.body,{status:response.status,headers:resultHeaders});
 }catch{return error(502,'GATEWAY_UNAVAILABLE','Website API unavailable');}
}

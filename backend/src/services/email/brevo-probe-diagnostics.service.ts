/** Only emit fixed, non-sensitive diagnostic categories. Never echo a provider
 * body, IP, account identifier, email, key or arbitrary resource name. */
export type BrevoProbeDiagnostic="account_read_permission_missing"|"permission_missing"|"ip_not_authorized"|"authentication_failed"|"rate_limited"|"forbidden_unspecified"|"provider_unavailable"|"unexpected_response";

export const classifyBrevoProbeError=(status:number,body:unknown):BrevoProbeDiagnostic=>{
  const value=body&&typeof body==="object"?body as Record<string,unknown>:{};
  const message=typeof value.message==="string"?value.message.toLowerCase().slice(0,4096):"";
  const code=typeof value.code==="string"?value.code.toLowerCase().slice(0,128):"";
  if((status===401||status===403)&&(/(?:ip address|ip)\b.{0,120}(?:not authorized|unauthorized|not allowed|unrecognized|whitelist|authori[sz]e)|(?:unrecognized|unauthorized|unknown|unapproved|blocked)\s+ip\b/.test(message)||["ip_not_authorized","unauthorized_ip"].includes(code)))return "ip_not_authorized";
  if(status===403&&/access denied for resource\s+["']?account\b/.test(message))return "account_read_permission_missing";
  if(status===403&&(/access denied for resource|required permission|insufficient permission/.test(message)||code==="access_denied"))return "permission_missing";
  if(status===401)return "authentication_failed";
  if(status===403)return "forbidden_unspecified";
  if(status===429)return "rate_limited";
  if(status>=500)return "provider_unavailable";
  return "unexpected_response";
};

/** Parse only bounded JSON error responses; a network/proxy error may instead
 * supply HTML, in which case the fixed status classification is sufficient. */
export const readBrevoProbeError=async(response:Response):Promise<BrevoProbeDiagnostic>=>{
  let body:unknown;
  const max=8192;
  if(response.headers.get("content-type")?.toLowerCase().includes("json")&&response.body){
    const reader=response.clone().body?.getReader();
    if(reader){
      try{
        const decoder=new TextDecoder();let size=0,text="";
        while(true){const item=await reader.read();if(item.done){text+=decoder.decode();body=JSON.parse(text);break;}size+=item.value.byteLength;if(size>max){void reader.cancel().catch(()=>undefined);break;}text+=decoder.decode(item.value,{stream:true});}
      }catch{/* A malformed response remains an unspecified error. */}finally{reader.releaseLock();}
    }
  }
  return classifyBrevoProbeError(response.status,body);
};

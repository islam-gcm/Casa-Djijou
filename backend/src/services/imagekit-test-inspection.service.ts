import { pilotStoreId } from "./provider-acceptance.service.js";

const management="https://api.imagekit.io";
const folder=`/casa-djijou/${pilotStoreId}/catalog`;
const filenamePattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.png$/;
const object=(value:unknown):value is Record<string,unknown>=>typeof value==="object"&&value!==null&&!Array.isArray(value);
const maxBytes=1_000_000;
const assetId=/^[A-Za-z0-9_-]{1,128}$/;
export const validTestFilename=(name:unknown):name is string=>typeof name==="string"&&filenamePattern.test(name);
async function boundedJson(response:Response):Promise<unknown>{
  if(!response.ok||!response.body){await response.body?.cancel().catch(()=>undefined);throw new Error("ImageKit response unavailable");}
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>maxBytes){await reader.cancel();throw new Error("ImageKit response exceeded diagnostic limit");}chunks.push(value);}}
  finally{reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks,size).toString("utf8")) as unknown;
}
const scalar=(value:unknown)=>typeof value==="string"&&/^[A-Za-z0-9_+./-]{1,80}$/.test(value)?value:null;
const bool=(value:unknown)=>typeof value==="boolean"?value:null;
const num=(value:unknown)=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=0?value:null;

/** Exact test-store path, fixed management origin, GET only. Report only a
 * small allowlisted shape of the matched asset, never other account files. */
export const inspectImageKitTestAsset=async(config:{privateKey:string;urlEndpoint:string;filename:string},fetcher:typeof fetch=fetch)=>{
  if(!validTestFilename(config.filename)||!config.privateKey?.trim()||!/^https:\/\/ik\.imagekit\.io\/[A-Za-z0-9_-]+\/?$/.test(config.urlEndpoint))throw new Error("Invalid test asset configuration");
  const expectedPath=`${folder}/${config.filename}`;
  const expectedUrl=config.urlEndpoint.replace(/\/$/,"")+expectedPath;
  const headers={Authorization:`Basic ${Buffer.from(`${config.privateKey}:`,"utf8").toString("base64")}`,Accept:"application/json"};
  const read=async(url:URL)=>boundedJson(await fetcher(url.toString(),{method:"GET",headers,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10_000)}));
  const list=new URL("/v1/files",management);list.searchParams.set("path",folder);list.searchParams.set("type","file");list.searchParams.set("limit","100");
  const rows=await read(list);
  if(!Array.isArray(rows)||rows.length>100||!rows.every(object))throw new Error("Unexpected ImageKit list response");
  const matches=rows.filter(row=>row.filePath===expectedPath);
  if(matches.length!==1)return {status:matches.length===0?"not_found_in_page":"ambiguous",completePage:rows.length<100};
  const match=matches[0]!;
  if(typeof match.fileId!=="string"||!assetId.test(match.fileId))throw new Error("Invalid ImageKit file identifier");
  const details=await read(new URL(`/v1/files/${match.fileId}/details`,management));
  if(!object(details))throw new Error("Invalid ImageKit detail response");
  const summary=(row:Record<string,unknown>)=>({fileIdMatches:row.fileId===match.fileId,pathMatches:row.filePath===expectedPath,nameMatches:row.name===config.filename,urlMatches:row.url===expectedUrl,
    providerUrlIsImageKitPath:typeof row.url==="string"&&row.url.endsWith(expectedPath)&&/^https:\/\/ik\.imagekit\.io\/[A-Za-z0-9_-]+\/?$/.test(row.url.slice(0,-expectedPath.length)),
    type:scalar(row.type),fileType:scalar(row.fileType),mime:scalar(row.mime),isPrivateFile:bool(row.isPrivateFile),isPublished:bool(row.isPublished),width:num(row.width),height:num(row.height),size:num(row.size)});
  const detailSummary=summary(details);
  let cdnStatus:number|null=null,cdnImageMime:string|null=null;
  if(detailSummary.fileIdMatches&&detailSummary.pathMatches){
    // Fetch the canonical configured public URL, not an arbitrary response URL;
    // no private API key is ever supplied to the CDN.
    try{
      const response=await fetcher(expectedUrl,{method:"GET",headers:{Accept:"image/png"},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10_000)});
      cdnStatus=response.status;const contentType=response.headers.get("content-type")?.split(";")[0];
      cdnImageMime=contentType&&/^image\/[A-Za-z0-9.+-]+$/.test(contentType)?contentType:null;
      await response.body?.cancel().catch(()=>undefined);
    }catch{/* a failed CDN read is not publication evidence */}
  }
  return {status:"inspected",fileId:match.fileId,list:summary(match),details:detailSummary,cdnStatus,cdnImageMime};
};

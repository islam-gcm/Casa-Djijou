import { deflateSync } from "node:zlib";
import type { BrevoTemplateMessage } from "../models/email/brevo.model.js";
import type { BrevoProvisionConfig, BrevoTemplateProvisionResult } from "./email/brevo-template-provisioning.service.js";
import type { BrevoTransactionalTemplateIds } from "../models/email/brevo-template-catalog.model.js";
import { provisionBrevoTemplates } from "./email/brevo-template-provisioning.service.js";
import { sendBrevoTransactionalTemplate } from "./email/brevo-transactional.service.js";
import type { CoreTransactionalEmailKind } from "../models/email/email-outbox.model.js";

export const pilotStoreId="135d5f1d-5e4b-4263-ac82-aa7b2c616c8c";
const emailPattern=/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
export const isTestRecipient=(recipient:unknown):recipient is string=>typeof recipient==="string"&&recipient.length<=254&&emailPattern.test(recipient)&&!/[\u0000-\u001f\u007f]/.test(recipient);
export const assertPilotConfig=(env:NodeJS.ProcessEnv):void=>{
  if(env.TRACKIHA_STORE_ID?.toLowerCase()!==pilotStoreId)throw new Error("Provider acceptance is restricted to Site Test");
  const flags=["COMMERCE_EMAIL_ENABLED","COMMERCE_ORDER_WRITES_ENABLED","COMMERCE_AUTO_DELIVERY_ENABLED","COMMERCE_CATALOG_ENABLED","COMMERCE_IMAGEKIT_ENABLED","COMMERCE_MARKETING_CONSENT_ENABLED","COMMERCE_WISHLIST_ENABLED","COMMERCE_DASHBOARD_ENABLED","COMMERCE_MARKETING_PREPARATION_ENABLED","COMMERCE_MARKETING_SEND_ENABLED"];
  if(flags.some(flag=>env[flag]!==undefined&&env[flag]!==""&&env[flag]!=="false"))throw new Error("Disable commerce runtime activation flags before the isolated provider test");
};

export const buildTestMessage=(entry:BrevoTemplateProvisionResult,recipient:string):BrevoTemplateMessage=>{
  if(!isTestRecipient(recipient)||entry.status!=="existing"||entry.definition.category!=="transactional"||entry.isActive!==true||!Number.isSafeInteger(entry.templateId)||!entry.templateId||entry.templateId<1)throw new Error("Invalid transactional test template or recipient");
  const {kind,locale}=entry.definition;
  return {to:recipient,templateId:entry.templateId,params:kind==="order_placed"?{order_reference:`TEST-NOT-AN-ORDER-${locale.toUpperCase()}`,total_dzd:"1234.56"}:{action_url:`https://example.invalid/casa-djijou-test/${kind}/${locale}`}};
};

type Mode="transactional"|"marketing";
type AcceptanceResult={kind:string;locale:string;status:"accepted"|"unavailable"};
type Options={config:BrevoProvisionConfig;ids:BrevoTransactionalTemplateIds;recipient:string;mode:Mode;report:(result:AcceptanceResult)=>void;fetcher?:typeof fetch;wait?:()=>Promise<void>};
/** Test exact reviewed assets only; one explicit private recipient, never a
 * campaign, contact list, new template, order, account or database action. */
export const testBrevoTemplates=async(options:Options)=>{
  const {config,ids,recipient,mode,report}=options;
  if(!isTestRecipient(recipient))throw new Error("Specify exactly one valid test email");
  const fetcher=options.fetcher??fetch;
  const wait=options.wait??(()=>new Promise<void>(resolve=>setTimeout(resolve,1000)));
  const inventory=await provisionBrevoTemplates({config,apply:false,senderConfirmed:true,fetcher});
  const selected=inventory.filter(item=>item.definition.category===mode);
  if(selected.length!==(mode==="transactional"?12:6)||selected.some(item=>item.status!=="existing"||!Number.isSafeInteger(item.templateId)||!item.templateId||item.templateId<1||
    (mode==="transactional"?(item.isActive!==true||ids[item.definition.kind as CoreTransactionalEmailKind][item.definition.locale]!==item.templateId):item.isActive!==false)))throw new Error("Template metadata/status differs from reviewed assets; no email sent");
  let accepted=0;
  for(const item of selected){
    await wait();
    let ok=false;
    if(mode==="transactional"){
      ok=(await sendBrevoTransactionalTemplate({apiKey:config.apiKey},buildTestMessage(item,recipient),fetcher)).status==="accepted";
    }else{
      // Provider's single-template test-preview endpoint, NOT a campaign send
      // or activation. Never omit emailTo (which would use the whole test list).
      try{
        const response=await fetcher(`https://api.brevo.com/v3/smtp/templates/${item.templateId}/sendTest`,{method:"POST",redirect:"error",headers:{"api-key":config.apiKey,"content-type":"application/json",accept:"application/json"},body:JSON.stringify({emailTo:[recipient]}),signal:AbortSignal.timeout(10_000)});
        ok=response.status===204;await response.body?.cancel().catch(()=>undefined);
      }catch{/* uncertain accept: do not retry */}
    }
    report({kind:item.definition.kind,locale:item.definition.locale,status:ok?"accepted":"unavailable"});
    if(!ok)return {accepted,requested:selected.length,stopped:true};
    accepted++;
  }
  return {accepted,requested:selected.length,stopped:false};
};

function crc32(buffer:Buffer):number{
  let crc=0xffffffff;
  for(const byte of buffer){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  return (crc^0xffffffff)>>>0;
}
function pngChunk(type:string,body:Buffer):Buffer{
  const typeBytes=Buffer.from(type,"ascii"),length=Buffer.alloc(4),crc=Buffer.alloc(4);
  length.writeUInt32BE(body.length);crc.writeUInt32BE(crc32(Buffer.concat([typeBytes,body])));
  return Buffer.concat([length,typeBytes,body,crc]);
}
/** Two original, small public test images, no outside artwork or user data. */
export const pilotPng=(variant:0|1,compressionLevel?:number):Buffer=>{
  const width=160,height=120,header=Buffer.alloc(13);
  header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
  const raw=Buffer.alloc((width*3+1)*height);
  const palette=variant===0?[[239,232,221],[147,112,89]]:[[204,224,216],[76,120,113]];
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const offset=y*(width*3+1)+1+x*3;
    const color=palette[(Math.floor(x/16)+Math.floor(y/16))%2]!;
    raw[offset]=color[0]!;raw[offset+1]=color[1]!;raw[offset+2]=color[2]!;
  }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk("IHDR",header),pngChunk("IDAT",deflateSync(raw,{level:compressionLevel??-1})),pngChunk("IEND",Buffer.alloc(0))]);
};


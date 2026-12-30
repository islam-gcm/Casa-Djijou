import type { BrevoMarketingConfig, MarketingSuppression } from "../../models/email/brevo-marketing.model.js";
import { normalizeCustomerEmail } from "../identity/customer-email.service.js";
import { createBrevoMarketingProvider } from "./brevo-marketing.service.js";
import { readBrevoProbeError, type BrevoProbeDiagnostic } from "./brevo-probe-diagnostics.service.js";

type ProbeReport = { resource: "account" | "senders" | "test-recipient" | "suppression-list"; account: "marketing" | "transactional"; status: number; diagnostic?: BrevoProbeDiagnostic };
/** A single-recipient read-only acceptance probe. The wrapper independently
 * denies every POST, non-Brevo origin, other contact, and non-account request
 * made using the transactional key. Reports are fixed labels, not addresses. */
export const probeDedicatedMarketing = async(config:BrevoMarketingConfig,recipient:string|null,report:(event:ProbeReport)=>void,fetcher:typeof fetch=fetch) => {
  if(config.isolation!=="dedicated_account"||recipient!==null&&normalizeCustomerEmail(recipient)!==recipient)throw Error("Invalid dedicated marketing probe");
  const onlyRead:typeof fetch=async(input,init)=>{
    const url=new URL(input instanceof Request?input.url:String(input));
    if(init?.method!=="GET"||url.origin!=="https://api.brevo.com"||url.username||url.password||url.hash||init.body!=null||init.redirect!=="error")throw Error("Probe refused non-read request");
    const key=new Headers(init.headers).get("api-key");
    const account=key===config.apiKey?"marketing":key===config.transactionalApiKey?"transactional":null;
    if(!account)throw Error("Probe refused unknown credential");
    let resource:ProbeReport["resource"]|undefined;
    if(url.pathname==="/v3/account"&&!url.search)resource="account";
    else if(account==="marketing"&&url.pathname==="/v3/senders"&&!url.search)resource="senders";
    else if(account==="marketing"&&recipient!==null){
      if(url.pathname===`/v3/contacts/${encodeURIComponent(recipient)}`&&url.search==="?identifierType=email_id")resource="test-recipient";
      else if(url.pathname==="/v3/smtp/blockedContacts"&&/^\?limit=100&offset=[0-9]{1,3}&sort=asc$/.test(url.search)&&Number(url.searchParams.get("offset"))%100===0)resource="suppression-list";
    }
    if(!resource)throw Error("Probe refused unexpected endpoint");
    const response=await fetcher(input,init);
    const diagnostic=!response.ok&&!(resource==="test-recipient"&&response.status===404)?await readBrevoProbeError(response):undefined;
    report({resource,account,status:response.status,...(diagnostic?{diagnostic}:{})});
    return response;
  };
  const provider=createBrevoMarketingProvider(config,onlyRead);
  const readiness=await provider.checkReadiness();
  const suppression:MarketingSuppression|null=recipient===null?null:readiness==="ready"?await provider.checkSuppression(recipient):"unavailable";
  return {readiness,suppression};
};

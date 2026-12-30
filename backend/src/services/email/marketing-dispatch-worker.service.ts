import type {MarketingDispatchRepository} from "../../models/email/marketing-dispatch-repository.model.js";
import {issueCustomerToken} from "../identity/customer-token.service.js";

export type MarketingProvider={
  checkReadiness():Promise<"ready"|"unavailable">;
  checkSuppression(email:string):Promise<"clear"|"suppressed"|"unavailable">;
  send(input:{recipient:string;kind:"announcement"|"sale";locale:"fr"|"ar"|"en";title:string;message:string;dispatchId:string;unsubscribeToken:string}):Promise<{status:"accepted";messageId:string}|{status:"uncertain"|"blocked";code:string}>;
};
type Dependencies={repository:Pick<MarketingDispatchRepository,"claim"|"authorize"|"skip"|"finish">;provider:MarketingProvider;shouldContinue?:()=>boolean};
export type MarketingWorkerResult="idle"|"deferred"|"skipped"|"accepted"|"uncertain"|"blocked"|"unavailable";

/** Single-recipient flow: pre-authorize GETs only; no remote send if the DB
 * authorization fails or is uncertain. An authorized POST is never retried.
 * Consent is checked by SQL at authorization immediately before provider send. */
export const processNextMarketingDispatch=async({repository,provider,shouldContinue=()=>true}:Dependencies):Promise<MarketingWorkerResult>=>{
  if(!shouldContinue())return "idle";
  let claim;
  try{claim=await repository.claim();}catch{return "unavailable";}
  if(claim.status!=="claimed")return "idle";
  try{
    if(!shouldContinue()||await provider.checkReadiness()!=="ready"||!shouldContinue())return "deferred";
    const suppression=await provider.checkSuppression(claim.email);
    if(suppression==="unavailable"||!shouldContinue())return "deferred";
    if(suppression==="suppressed"){
      const skipped=await repository.skip(claim.claimId);
      return skipped.status==="skipped"?"skipped":"deferred";
    }
    const token=issueCustomerToken();
    const authorization=await repository.authorize(claim.claimId,token.tokenHash);
    if(authorization.status!=="authorized")return authorization.status==="skipped"?"skipped":"deferred";
    // If authorization committed but its response was lost, this invocation
    // never gets here. SQL's stale sending sweep handles it as uncertain.
    if(!shouldContinue()){
      const finished=await repository.finish(claim.claimId,"blocked",null);return finished.status==="recorded"?"blocked":"unavailable";
    }
    let result:Awaited<ReturnType<MarketingProvider["send"]>>;
    try{result=await provider.send({recipient:claim.email,kind:claim.kind,locale:claim.locale,title:claim.title,message:claim.message,dispatchId:claim.claimId,unsubscribeToken:token.raw});}
    catch{result={status:"uncertain",code:"PROVIDER_UNAVAILABLE"};}
    const validId=result.status==="accepted"&&typeof result.messageId==="string"&&result.messageId.trim().length>0&&result.messageId.length<=500&&!/[\u0000-\u001f\u007f]/.test(result.messageId);
    const outcome=result.status==="accepted"?(validId?"accepted":"uncertain"):result.status==="blocked"?"blocked":"uncertain";
    const finished=await repository.finish(claim.claimId,outcome,result.status==="accepted"&&validId?result.messageId:null);
    // A lost/stale final record is a reconciliation issue, not a retry.
    return finished.status==="recorded"?outcome:"unavailable";
  }catch{return "unavailable";}
};

/** No eager send, no retry of ambiguous attempts, bounded failure backoff.
 * A DB-authorized worker is opt-in; setup must check both runtime and DB gate. */
export const startMarketingDispatchWorker=(dependencies:Omit<Dependencies,"shouldContinue">&{enabled:boolean;onFailure:()=>void})=>{
  let running=dependencies.enabled,timer:ReturnType<typeof setTimeout>|undefined,active:Promise<void>|undefined;
  const schedule=(delay:number)=>{if(!running)return;timer=setTimeout(()=>{
    active=(async()=>{
      const result=await processNextMarketingDispatch({...dependencies,shouldContinue:()=>running});
      if(result==="unavailable"||result==="uncertain")dependencies.onFailure();
      // A lost/ambiguous provider response is never retried, and backoff
      // avoids monopolizing provider/DB capacity during an outage.
      schedule(["unavailable","deferred","uncertain","blocked"].includes(result)?120_000:result==="idle"?30_000:10_000);
    })().catch(()=>{dependencies.onFailure();schedule(120_000);}).finally(()=>{active=undefined;});
  },delay);timer.unref();};
  schedule(10_000);
  return {async stop(){running=false;if(timer)clearTimeout(timer);await active;}};
};

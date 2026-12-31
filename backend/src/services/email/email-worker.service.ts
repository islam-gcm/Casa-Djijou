import type { QueryExecutor } from "../../models/catalog/trackiha-source.model.js";
import type { EmailOutboxRepository,TransactionalMessageResolver,TransactionalMailSender } from "../../models/email/email-outbox.model.js";
import { processNextTransactionalEmail } from "./email-outbox.service.js";

/** A single in-process loop. Database claim fences and daily budget coordinate
 * separate replicas. Never retries an ambiguous provider send. */
export const startEmailWorker=(dependencies:{db:QueryExecutor;storeId:string;repository:EmailOutboxRepository;resolveMessage:TransactionalMessageResolver;send:TransactionalMailSender;onFailure:()=>void;accountOnly?:boolean})=>{
  let running=true;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let active:Promise<void>|undefined;
  let nextMaintenance=0;
  const step=async()=>{
    try{
      if(Date.now()>=nextMaintenance){
        // A lost response is uncertain; never requeue a claim or destroy its token.
        await dependencies.db.query("UPDATE commerce.email_outbox SET status='uncertain',resolved_at=clock_timestamp() WHERE store_id=$1::uuid AND status='claimed' AND claimed_at<clock_timestamp()-interval '5 minutes'"+(dependencies.accountOnly?" AND event_kind IN ('account_verify','password_reset','email_change_verify','email_change_notice')":""),[dependencies.storeId]);
        await dependencies.db.query("DELETE FROM commerce.customer_rate_limits WHERE store_id=$1::uuid AND expires_at<clock_timestamp()-interval '1 day'",[dependencies.storeId]);
        nextMaintenance=Date.now()+15*60_000;
      }
      await processNextTransactionalEmail(dependencies);
    }catch{dependencies.onFailure();}
  };
  const schedule=()=>{if(!running)return;timer=setTimeout(()=>{active=step().finally(()=>{active=undefined;schedule();});},dependencies.accountOnly?10000:3000);timer.unref();};
  schedule();
  return {async stop(){running=false;if(timer)clearTimeout(timer);await active;}};
};

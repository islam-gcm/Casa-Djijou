import type {BrevoEmailChangeTemplateIds,BrevoTransactionalTemplateIds} from "../../models/email/brevo-template-catalog.model.js";
import type {EmailChangeKind} from "../../models/email/email-outbox.model.js";
import {supportedLocales,type SupportedLocale} from "../../models/locale.model.js";

const kinds=["email_change_verify","email_change_notice"] as const;
/** New credentials/templates are optional; the old twelve templates stay independent. */
export const readBrevoEmailChangeTemplateIds=(env:NodeJS.ProcessEnv,core:BrevoTransactionalTemplateIds):BrevoEmailChangeTemplateIds=>{
 const used=new Set(Object.values(core).flatMap(map=>Object.values(map)));
 const result={} as Record<EmailChangeKind,Record<SupportedLocale,number>>;
 for(const kind of kinds){
  const map={} as Record<SupportedLocale,number>;
  for(const locale of supportedLocales){
   const key=`BREVO_TEMPLATE_${kind.toUpperCase()}_${locale.toUpperCase()}`,value=env[key]?.trim()??"",id=Number(value);
   if(!/^[1-9]\d*$/.test(value)||!Number.isSafeInteger(id)||used.has(id))throw new Error(`Incomplete or duplicate email change template: ${key}`);
   used.add(id);map[locale]=id;
  }
  result[kind]=Object.freeze(map);
 }
 return Object.freeze(result);
};

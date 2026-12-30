import type {SupportedLocale} from "../../models/locale.model.js";
export type CustomerEmailChangeTemplateKind="email_change_verify"|"email_change_notice";
export type CustomerEmailChangeTemplate=Readonly<{kind:CustomerEmailChangeTemplateKind;locale:SupportedLocale;subject:string;htmlContent:string;requiredParams:readonly string[]}>;

/** Standalone copy definitions for the opt-in resolver adapter; no Brevo IDs or provider activation. */
const copy:Readonly<Record<CustomerEmailChangeTemplateKind,Readonly<Record<SupportedLocale,{subject:string;body:string;button?:string}>>>>=Object.freeze({
 email_change_verify:Object.freeze({
  fr:{subject:"Confirmez le changement d’adresse Casa Djijou",body:"Une demande de changement de l’adresse e-mail de votre compte Casa Djijou a été reçue. Confirmez-la avec le bouton ci-dessous. Si vous n’êtes pas à l’origine de cette demande, ignorez ce message.",button:"Confirmer l’adresse"},
  ar:{subject:"تأكيد تغيير البريد الإلكتروني في Casa Djijou",body:"وصلنا طلب لتغيير البريد الإلكتروني لحسابك في Casa Djijou. أكّد الطلب من الزر أدناه. إذا لم تطلب ذلك، فتجاهل هذه الرسالة.",button:"تأكيد البريد الإلكتروني"},
  en:{subject:"Confirm your Casa Djijou email change",body:"We received a request to change the email address on your Casa Djijou account. Confirm it using the button below. If you did not request this, ignore this message.",button:"Confirm email address"}
 }),
 email_change_notice:Object.freeze({
  fr:{subject:"L’adresse de votre compte Casa Djijou a changé",body:"L’adresse e-mail de votre compte Casa Djijou vient d’être modifiée. Si vous n’êtes pas à l’origine de ce changement, contactez l’assistance depuis le site Casa Djijou."},
  ar:{subject:"تم تغيير البريد الإلكتروني لحساب Casa Djijou",body:"تم تغيير البريد الإلكتروني لحسابك في Casa Djijou. إذا لم تقم بهذا التغيير، فتواصل مع الدعم من موقع Casa Djijou."},
  en:{subject:"Your Casa Djijou account email changed",body:"The email address on your Casa Djijou account has changed. If you did not make this change, contact support from the Casa Djijou website."}
 })
});
const escapeHtml=(s:string)=>s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
export const customerEmailChangeTemplate=(kind:CustomerEmailChangeTemplateKind,locale:SupportedLocale):CustomerEmailChangeTemplate=>{
 const item=copy[kind][locale],rtl=locale==="ar"?" dir=\"rtl\" lang=\"ar\"":"";
 const button=item.button?`<p><a href="{{ params.action_url }}">${escapeHtml(item.button)}</a></p>`:"";
 return Object.freeze({kind,locale,subject:item.subject,htmlContent:`<!doctype html><html${rtl}><body><main><h1>${escapeHtml(item.subject)}</h1><p>${escapeHtml(item.body)}</p>${button}</main></body></html>`,requiredParams:item.button?["action_url"]:[]});
};

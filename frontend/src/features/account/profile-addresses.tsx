import { useState, type FormEvent } from 'react';
import { Check, MapPin, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { api, ApiError, useResource } from '../../api/client';
import type { Locale } from '../../api/types';
import { useLocale } from '../../ui/preferences';
import { useShop } from '../../ui/shop';
import { useNavigate } from 'react-router-dom';
import { profileUpdateBody,validNewCustomerPassword } from './account-data';

type Profile = { id:string; email:string; name:string|null; phone:string|null; locale:Locale };
type Address = { id:string; nickname:string|null; recipient_name:string; phone:string; street_address:string; wilaya_id:string; commune_id:string; dataset_version_id:string; wilaya_code_snapshot:number; commune_code_snapshot:number; is_default:boolean };
const tx=(locale:Locale,fr:string,ar:string,en:string)=>locale==='ar'?ar:locale==='en'?en:fr;

export function ProfilePanel(){
  const {locale,t,setLocale}=useLocale();
  const resource=useResource<Profile>('/account/profile');
  const [name,setName]=useState<string|null>(null),[phone,setPhone]=useState<string|null>(null),[preferredLocale,setPreferredLocale]=useState<Locale|null>(null);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[failed,setFailed]=useState(false);
  const [newEmail,setNewEmail]=useState(''),[currentPassword,setCurrentPassword]=useState(''),[emailBusy,setEmailBusy]=useState(false),[emailMessage,setEmailMessage]=useState(''),[emailFailed,setEmailFailed]=useState(false);
  const profile=resource.data;
  async function requestEmailChange(event:FormEvent){
    event.preventDefault();if(!profile||emailBusy)return;
    setEmailBusy(true);setEmailFailed(false);setEmailMessage('');
    try{
      await api('/account/email-change/request',{method:'POST',body:JSON.stringify({newEmail:newEmail.trim(),currentPassword})});
      setEmailMessage(tx(locale,'Si cette adresse peut être utilisée, un lien de confirmation vous sera envoyé.','إذا كان العنوان متاحًا، فسيُرسل رابط تأكيد إليه.','If this email can be used, a confirmation link will be sent.'));
      setNewEmail('');
    }catch{setEmailFailed(true);}finally{setEmailBusy(false);setCurrentPassword('');}
  }
  const currentName=name??profile?.name??'',currentPhone=phone??profile?.phone??'',currentLocale=preferredLocale??profile?.locale??locale;
  async function save(event:FormEvent){event.preventDefault();if(!profile)return;setBusy(true);setFailed(false);setMessage('');try{const updated=await api<Profile>('/account/profile',{method:'PATCH',body:JSON.stringify(profileUpdateBody(currentName,currentPhone,currentLocale))});setName(updated.name??'');setPhone(updated.phone??'');setPreferredLocale(updated.locale);setLocale(updated.locale);setMessage(tx(locale,'Profil enregistré.','تم حفظ الملف الشخصي.','Profile saved.'));}catch{setFailed(true);}finally{setBusy(false);}}
  return <section className="account-panel" aria-labelledby="profile-title" dir={locale==='ar'?'rtl':'ltr'}>
    <div className="account-section-heading"><div><h2 id="profile-title">{tx(locale,'Mon profil','ملفي الشخصي','My profile')}</h2></div></div>
    {resource.loading&&<div className="state-box" role="status">{tx(locale,'Chargement du profil.','جارٍ تحميل الملف الشخصي.','Loading your profile.')}</div>}
    {resource.error&&<div className="state-box" role="alert"><p>{tx(locale,'Votre profil est momentanément indisponible.','الملف الشخصي غير متاح حاليًا.','Your profile is temporarily unavailable.')}</p><button className="button secondary" onClick={resource.reload}>{tx(locale,'Réessayer','إعادة المحاولة','Try again')}</button></div>}
    {profile&&!resource.error&&<form className="account-profile-form" onSubmit={save}>
      <label>{tx(locale,'Adresse e-mail','البريد الإلكتروني','Email address')}<input value={profile.email} readOnly disabled aria-describedby="profile-email-note"/></label><small id="profile-email-note">{tx(locale,'Le changement d’adresse e-mail se gère séparément.','يُدار تغيير البريد الإلكتروني بشكل منفصل.','Email changes are handled separately.')}</small>
      <label>{tx(locale,'Nom complet','الاسم الكامل','Full name')}<input autoComplete="name" maxLength={120} value={currentName} onChange={e=>setName(e.target.value)}/></label>
      <label>{tx(locale,'Téléphone','الهاتف','Phone')}<input autoComplete="tel" inputMode="tel" maxLength={24} value={currentPhone} onChange={e=>setPhone(e.target.value)}/></label>
      <label>{tx(locale,'Langue préférée','اللغة المفضلة','Preferred language')}<select value={currentLocale} onChange={e=>setPreferredLocale(e.target.value as Locale)}><option value="fr">Français</option><option value="en">English</option><option value="ar">العربية</option></select></label>
      {message&&<p className="account-inline-success" role="status"><Check size={16}/>{message}</p>}{failed&&<p className="account-inline-error" role="alert">{tx(locale,'Enregistrement impossible. Vérifiez les champs puis réessayez.','تعذر الحفظ. تحقق من الحقول ثم أعد المحاولة.','Could not save. Check the fields and try again.')}</p>}
      <button className="button primary" type="submit" disabled={busy}>{busy?tx(locale,'Enregistrement…','جارٍ الحفظ…','Saving…'):tx(locale,'Enregistrer le profil','حفظ الملف الشخصي','Save profile')}</button>
    </form>}
    {profile&&!resource.error&&<form className="account-profile-form" onSubmit={requestEmailChange}>
      <h3>{tx(locale,'Changer mon adresse e-mail','تغيير بريدي الإلكتروني','Change my email')}</h3>
      <label>{tx(locale,'Nouvelle adresse e-mail','البريد الإلكتروني الجديد','New email address')}<input type="email" autoComplete="email" maxLength={254} value={newEmail} onChange={e=>setNewEmail(e.target.value)} required/></label>
      <label>{tx(locale,'Mot de passe actuel','كلمة المرور الحالية','Current password')}<input type="password" autoComplete="current-password" maxLength={1024} value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)} required/></label>
      <p className="account-address-note">{tx(locale,'Confirmez le lien reçu sur la nouvelle adresse avec votre mot de passe actuel.','أكد الرابط المرسل إلى العنوان الجديد باستخدام كلمة المرور الحالية.','Confirm the link sent to the new address using your current password.')}</p>
      {emailMessage&&<p className="account-inline-success" role="status">{emailMessage}</p>}
      {emailFailed&&<p className="account-inline-error" role="alert">{tx(locale,'Demande impossible. Vérifiez votre mot de passe et réessayez.','تعذر الطلب. تحقق من كلمة المرور وحاول مجددًا.','Request could not be completed. Check your password and retry.')}</p>}
      <button className="button secondary" type="submit" disabled={emailBusy||!newEmail.trim()||!currentPassword||newEmail.trim().toLowerCase()===profile.email.toLowerCase()}>{tx(locale,'Demander le changement','طلب التغيير','Request change')}</button>
    </form>}
  </section>;
}

/** Explicit preference change only. Saving never sends marketing email. */
export function AccountSecurityPreferences(){
  const {locale}=useLocale(); const {refreshSession}=useShop();const navigate=useNavigate();
  const preference=useResource<{subscribed:boolean;policyVersion:'marketing-v1'}>('/account/marketing-preference');
  const [subscription,setSubscription]=useState<boolean|null>(null),[consentBusy,setConsentBusy]=useState(false),[consentFailed,setConsentFailed]=useState(false),[consentSaved,setConsentSaved]=useState(false);
  const subscribed=subscription??preference.data?.subscribed;
  async function savePreference(event:FormEvent){
    event.preventDefault();if(!preference.data||subscribed===undefined||consentBusy)return;
    setConsentBusy(true);setConsentFailed(false);setConsentSaved(false);
    try{
      const result=await api<{subscribed:boolean;policyVersion:'marketing-v1'}>('/account/marketing-preference',{method:'PUT',body:JSON.stringify({subscribed,policyVersion:'marketing-v1'})});
      setSubscription(result.subscribed);setConsentSaved(true);
    }catch{setConsentFailed(true);}finally{setConsentBusy(false);}
  }
  const [currentPassword,setCurrentPassword]=useState(''),[newPassword,setNewPassword]=useState(''),[passwordBusy,setPasswordBusy]=useState(false),[passwordFailed,setPasswordFailed]=useState(false);
  async function changePassword(event:FormEvent){
    event.preventDefault();if(passwordBusy||!currentPassword||!validNewCustomerPassword(newPassword))return;
    setPasswordFailed(false);setPasswordBusy(true);
    try{
      await api('/account/password',{method:'PUT',body:JSON.stringify({currentPassword,newPassword})});
      refreshSession();navigate('/account/login',{replace:true});
    }catch{setPasswordFailed(true);}finally{setPasswordBusy(false);setCurrentPassword('');setNewPassword('');}
  }
  return <section className="account-panel" dir={locale==='ar'?'rtl':'ltr'}>
    <h2>{tx(locale,'Sécurité et préférences','الأمان والتفضيلات','Security and preferences')}</h2>
    <form className="account-profile-form" onSubmit={changePassword}>
      <h3>{tx(locale,'Changer le mot de passe','تغيير كلمة المرور','Change password')}</h3>
      <label>{tx(locale,'Mot de passe actuel','كلمة المرور الحالية','Current password')}<input required type="password" autoComplete="current-password" maxLength={1024} value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)}/></label>
      <label>{tx(locale,'Nouveau mot de passe','كلمة المرور الجديدة','New password')}<input required type="password" autoComplete="new-password" minLength={8} maxLength={1024} value={newPassword} onChange={e=>setNewPassword(e.target.value)}/></label>
      <small>{tx(locale,'8 caractères minimum, avec une majuscule et un chiffre. Vous devrez vous reconnecter après le changement.','8 أحرف على الأقل، مع حرف لاتيني كبير ورقم. ستحتاج إلى تسجيل الدخول مجدداً بعد التغيير.','At least 8 characters, including an uppercase letter and a number. You will need to sign in again after the change.')}</small>
      {passwordFailed&&<p className="account-inline-error" role="alert">{tx(locale,'Changement impossible. Vérifiez votre mot de passe et réessayez.','تعذر التغيير. تحقق من كلمة المرور وحاول مجددًا.','Could not change password. Check your password and retry.')}</p>}
      <button className="button secondary" disabled={passwordBusy||!currentPassword||!validNewCustomerPassword(newPassword)} type="submit">{tx(locale,'Changer le mot de passe','تغيير كلمة المرور','Change password')}</button>
    </form>
    <form className="account-profile-form" onSubmit={savePreference}>
      <h3>{tx(locale,'E-mails promotionnels','رسائل العروض الترويجية','Promotional email')}</h3>
      {preference.loading?<p role="status">{tx(locale,'Chargement.','جارٍ التحميل.','Loading.')}</p>
      :preference.error||!preference.data?<p role="alert">{tx(locale,'Préférences momentanément indisponibles.','التفضيلات غير متاحة حاليًا.','Preferences temporarily unavailable.')}</p>
      :<><label style={{display:'flex',alignItems:'center',gap:'.5rem',flexDirection:'row'}}><input type="checkbox" style={{width:'auto',minHeight:0}} checked={subscribed===true} onChange={e=>{setSubscription(e.target.checked);setConsentSaved(false);}}/>{tx(locale,'Je souhaite recevoir les annonces et offres promotionnelles de Casa Djijou.','أرغب في تلقي إعلانات وعروض كازا جيجو.','I want to receive Casa Djijou announcements and promotional offers.')}</label>
      <small>{tx(locale,'Facultatif. Vous pouvez retirer votre consentement à tout moment sans affecter les e-mails de sécurité ou de commande.','اختياري. يمكنك سحب موافقتك في أي وقت دون التأثير على رسائل الأمان أو الطلبات.','Optional. Withdraw consent at any time without affecting security or order emails.')}</small>
      {consentSaved&&<p className="account-inline-success" role="status">{tx(locale,'Préférence enregistrée.','تم حفظ التفضيل.','Preference saved.')}</p>}
      {consentFailed&&<p className="account-inline-error" role="alert">{tx(locale,'Préférence non enregistrée. Réessayez.','لم يتم حفظ التفضيل. حاول مجددًا.','Preference not saved. Try again.')}</p>}
      <button className="button secondary" type="submit" disabled={consentBusy}>{tx(locale,'Enregistrer ma préférence','حفظ تفضيلي','Save preference')}</button></>}
    </form>
  </section>;
}

type LocationOption={id:number;name:string};
type AddressFormFields={nickname:string;recipient:string;phone:string;street:string;wilaya:string;commune:string};
const blankAddress=():AddressFormFields=>({nickname:'',recipient:'',phone:'',street:'',wilaya:'',commune:''});
function AddressEditor({address,onClose,onSaved}:{address:Address|null;onClose:()=>void;onSaved:()=>void}){
  const {locale}=useLocale();
  const [fields,setFields]=useState<AddressFormFields>(()=>address?{nickname:address.nickname??'',recipient:address.recipient_name,phone:address.phone,street:address.street_address,wilaya:String(address.wilaya_code_snapshot),commune:String(address.commune_code_snapshot)}:blankAddress());
  const [busy,setBusy]=useState(false),[error,setError]=useState(false);
  const wilayas=useResource<LocationOption[]>('/delivery/wilayas');
  const communes=useResource<LocationOption[]>(fields.wilaya?'/delivery/communes?wilaya='+encodeURIComponent(fields.wilaya):null);
  const valid=!!wilayas.data?.some(x=>String(x.id)===fields.wilaya)&&!!communes.data?.some(x=>String(x.id)===fields.commune)&&!wilayas.error&&!communes.error&&!wilayas.loading&&!communes.loading;
  function field<K extends keyof AddressFormFields>(key:K,value:AddressFormFields[K]){setFields(old=>({...old,[key]:value,...(key==='wilaya'?{commune:''}:{})}));}
  async function save(event:FormEvent){event.preventDefault();if(!valid||busy)return;setBusy(true);setError(false);
    try{await api(address?'/account/addresses/'+encodeURIComponent(address.id):'/account/addresses',{method:address?'PATCH':'POST',body:JSON.stringify({nickname:fields.nickname.trim()||null,recipientName:fields.recipient.trim(),phone:fields.phone.trim(),streetAddress:fields.street.trim(),wilayaCode:Number(fields.wilaya),communeCode:Number(fields.commune)})});onSaved();}
    catch{setError(true);}finally{setBusy(false);}
  }
  return <form className="account-profile-form" onSubmit={save}>
    <label>{tx(locale,'Nom de l’adresse','اسم العنوان','Address name')}<input maxLength={60} value={fields.nickname} onChange={e=>field('nickname',e.target.value)}/></label>
    <label>{tx(locale,'Destinataire','المستلم','Recipient')}<input required maxLength={120} value={fields.recipient} onChange={e=>field('recipient',e.target.value)}/></label>
    <label>{tx(locale,'Téléphone','الهاتف','Phone')}<input required maxLength={24} inputMode="tel" value={fields.phone} onChange={e=>field('phone',e.target.value)}/></label>
    <label>{tx(locale,'Wilaya','الولاية','Wilaya')}<select required value={fields.wilaya} onChange={e=>field('wilaya',e.target.value)} disabled={busy||wilayas.loading||!!wilayas.error}><option value="">{tx(locale,'Choisir','اختر','Select')}</option>{wilayas.data?.map(w=><option key={w.id} value={String(w.id)}>{w.id} — {w.name}</option>)}</select></label>
    <label>{tx(locale,'Commune','البلدية','Commune')}<select required value={fields.commune} onChange={e=>field('commune',e.target.value)} disabled={busy||!fields.wilaya||communes.loading||!!communes.error}><option value="">{tx(locale,'Choisir','اختر','Select')}</option>{communes.data?.map(c=><option key={c.id} value={String(c.id)}>{c.name}</option>)}</select></label>
    <label>{tx(locale,'Adresse','العنوان','Street address')}<textarea required maxLength={300} rows={3} value={fields.street} onChange={e=>field('street',e.target.value)}/></label>
    {(error||wilayas.error||communes.error)&&<p className="account-inline-error" role="alert">{tx(locale,'Adresse ou localisation indisponible. Vérifiez les informations et réessayez.','تعذر حفظ العنوان. تحقق من المعلومات وأعد المحاولة.','Address or location unavailable. Check your details and retry.')} <button type="button" className="button secondary" onClick={()=>{wilayas.reload();communes.reload();}}>{tx(locale,'Réessayer','إعادة المحاولة','Retry')}</button></p>}
    <div className="account-address-actions"><button className="button primary" type="submit" disabled={!valid||busy}>{tx(locale,'Enregistrer','حفظ','Save')}</button><button className="button secondary" type="button" disabled={busy} onClick={onClose}>{tx(locale,'Annuler','إلغاء','Cancel')}</button></div>
  </form>;
}

export function AddressBook(){
  const {locale}=useLocale();
  const resource=useResource<Address[]>('/account/addresses');
  const [editing,setEditing]=useState<Address|null>(null),[adding,setAdding]=useState(false),[busyId,setBusyId]=useState(''),[error,setError]=useState(false),[success,setSuccess]=useState('');
  const close=()=>{setAdding(false);setEditing(null);};
  const saved=()=>{close();setSuccess(tx(locale,'Adresse enregistrée.','تم حفظ العنوان.','Address saved.'));resource.reload();};
  async function mutate(id:string,action:'default'|'delete') {if(action==='delete'&&!window.confirm(tx(locale,'Supprimer cette adresse enregistrée ?','حذف هذا العنوان؟','Delete this saved address?')))return;setBusyId(id);setError(false);setSuccess('');try{if(action==='default')await api('/account/addresses/'+encodeURIComponent(id)+'/default',{method:'PUT'});else await api('/account/addresses/'+encodeURIComponent(id),{method:'DELETE'});setSuccess(action==='default'?tx(locale,'Adresse par défaut mise à jour.','تم تحديث العنوان الافتراضي.','Default address updated.'):tx(locale,'Adresse supprimée.','تم حذف العنوان.','Address deleted.'));resource.reload();}catch{setError(true);}finally{setBusyId('');}}
  return <section className="account-panel" aria-labelledby="addresses-title" dir={locale==='ar'?'rtl':'ltr'}>
    <div className="account-section-heading"><h2 id="addresses-title">{tx(locale,'Mes adresses','عناويني','My addresses')}</h2><button className="button secondary account-address-add" type="button" disabled={adding||!!editing||!!busyId||!!resource.error||resource.loading} onClick={()=>{setSuccess('');setError(false);setAdding(true);}}><Plus size={16}/>{tx(locale,'Ajouter une adresse','إضافة عنوان','Add address')}</button></div>
    <p className="account-address-note">{tx(locale,'Les adresses enregistrées restent des repères personnels. Le tarif et la destination sont vérifiés à nouveau lors du choix de livraison.','يتم التحقق من الوجهة والتكلفة مجدداً عند اختيار التوصيل.','Delivery destination and fee are checked again at checkout.')}</p>
    {adding&&<AddressEditor address={null} onClose={close} onSaved={saved}/>}
    {resource.loading&&<div className="state-box" role="status">{tx(locale,'Chargement des adresses.','جارٍ تحميل العناوين.','Loading addresses.')}</div>}
    {resource.error&&<div className="state-box" role="alert"><p>{tx(locale,'Vos adresses sont momentanément indisponibles.','العناوين غير متاحة مؤقتاً.','Your addresses are temporarily unavailable.')}</p><button className="button secondary" onClick={resource.reload}>{tx(locale,'Réessayer','إعادة المحاولة','Try again')}</button></div>}
    {error&&<p className="account-inline-error" role="alert">{tx(locale,'Cette modification n’a pas abouti.','تعذر حفظ التعديل.','That change did not complete.')}</p>}{success&&<p className="account-inline-success" role="status"><Check size={16}/>{success}</p>}
    {!adding&&!resource.loading&&!resource.error&&resource.data?.length===0&&<div className="state-box">{tx(locale,'Aucune adresse enregistrée.','لا توجد عناوين محفوظة.','No saved addresses.')}</div>}
    {!!resource.data?.length&&<div className="account-address-list">{resource.data.map(address=><article className="account-address-card" key={address.id}>
      {editing?.id===address.id?<AddressEditor address={address} onClose={close} onSaved={saved}/>:<><div className="account-address-copy"><div className="account-address-title"><MapPin size={17}/><h3>{address.nickname||address.recipient_name}</h3>{address.is_default&&<span className="account-default-badge"><Star size={13}/>{tx(locale,'Par défaut','افتراضي','Default')}</span>}</div><p>{address.recipient_name} · {address.phone}</p><p>{address.street_address}</p><small>{tx(locale,'Wilaya','الولاية','Wilaya')} {address.wilaya_code_snapshot} · {tx(locale,'Commune','البلدية','Commune')} {address.commune_code_snapshot}</small></div><div className="account-address-actions"><button className="button secondary" type="button" disabled={adding||!!editing||!!busyId} onClick={()=>{setSuccess('');setEditing(address);}}><Pencil size={15}/>{tx(locale,'Modifier','تعديل','Edit')}</button>{!address.is_default&&<button className="button secondary" type="button" disabled={adding||!!editing||!!busyId} onClick={()=>void mutate(address.id,'default')}>{tx(locale,'Définir par défaut','تعيين كافتراضي','Set as default')}</button>}<button className="button secondary account-danger-action" type="button" disabled={adding||!!editing||!!busyId} onClick={()=>void mutate(address.id,'delete')}><Trash2 size={15}/>{tx(locale,'Supprimer','حذف','Delete')}</button></div></>}
    </article>)}</div>}
  </section>;
}
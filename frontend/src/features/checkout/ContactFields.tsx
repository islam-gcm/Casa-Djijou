import { useState } from 'react';
import { normalizeAlgerianMobile, normalizeCheckoutName, normalizeCheckoutEmail } from './contact-validation';

type Props = {
  t: (fr: string, ar: string, en: string) => string;
  preview: boolean;
  name: string; setName: (value: string) => void;
  email: string; setEmail: (value: string) => void;
  phone: string; setPhone: (value: string) => void;
  accountEmail: boolean;
};

export function ContactFields({t,preview,name,setName,email,setEmail,phone,setPhone,accountEmail}: Props) {
  const [touched,setTouched] = useState({name:false,email:false,phone:false});
  const touch = (key: keyof typeof touched) => setTouched(previous => ({...previous,[key]:true}));
  const invalidName = touched.name && (!preview || !!name.trim()) && !normalizeCheckoutName(name);
  const invalidEmail = touched.email && (!preview || !!email.trim()) && !normalizeCheckoutEmail(email);
  const invalidPhone = touched.phone && (!preview || (!!phone.trim() && phone.trim() !== '+213')) && !normalizeAlgerianMobile(phone);
  return <>
    {preview && <p className="checkout-muted">{t('Les coordonnées sont facultatives pour cet aperçu et ne sont pas envoyées. Elles seront obligatoires pour commander.','بيانات الاتصال اختيارية للمعاينة ولا يتم إرسالها. ستكون إلزامية عند الطلب.','Contact details are optional for this preview and are not sent. They will be required to place an order.')}</p>}
    <div className="checkout-fields">
      <label>{t('Nom complet','الاسم واللقب','Full name')}
        <input value={name} onChange={e=>setName(e.target.value)} onBlur={()=>touch('name')} autoComplete={preview?'off':'name'} required={!preview} maxLength={160} aria-invalid={invalidName} aria-describedby={invalidName?'checkout-name-error':undefined} placeholder={t('Prénom et nom','الاسم واللقب','First and last name')}/>
        {invalidName && <span id="checkout-name-error" className="checkout-field-error" role="status">{t('Saisissez votre prénom et votre nom.','أدخل اسمك ولقبك.','Enter your first and last name.')}</span>}
      </label>
      <label>{t('Téléphone mobile','رقم الهاتف المحمول','Mobile phone')}
        <input type="tel" inputMode="tel" dir="ltr" value={phone} onChange={e=>setPhone(e.target.value)} onBlur={()=>{touch('phone');const normalized=normalizeAlgerianMobile(phone);if(normalized)setPhone(normalized);}} autoComplete={preview?'off':'tel'} required={!preview} maxLength={32} placeholder="+213 5XX XX XX XX" aria-invalid={invalidPhone} aria-describedby={invalidPhone?'checkout-phone-hint checkout-phone-error':'checkout-phone-hint'}/>
        <span className="checkout-muted" id="checkout-phone-hint">{t('Algérie : +213 suivi de 9 chiffres, commençant par 5, 6 ou 7.','الجزائر: ‎+213 متبوع بتسعة أرقام تبدأ بـ 5 أو 6 أو 7.','Algeria: +213 followed by 9 digits, starting with 5, 6 or 7.')}</span>
        {invalidPhone && <span id="checkout-phone-error" className="checkout-field-error" role="status">{t('Saisissez un numéro mobile algérien valide.','أدخل رقم هاتف محمول جزائريًا صالحًا.','Enter a valid Algerian mobile number.')}</span>}
      </label>
      <label className="checkout-wide">{t('E-mail','البريد الإلكتروني','Email')}
        <input type="email" value={email} onChange={e=>setEmail(e.target.value)} onBlur={()=>touch('email')} autoComplete={preview?'off':'email'} required={!preview} maxLength={254} readOnly={accountEmail} aria-invalid={invalidEmail} aria-describedby={invalidEmail?'checkout-email-error':undefined}/>
        {invalidEmail && <span id="checkout-email-error" className="checkout-field-error" role="status">{t('Saisissez une adresse e-mail valide.','أدخل بريدًا إلكترونيًا صالحًا.','Enter a valid email address.')}</span>}
      </label>
    </div>
  </>;
}

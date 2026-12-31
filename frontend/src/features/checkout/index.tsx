import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../../api/client';
import type { CartLine } from '../../api/types';
import { useLocale } from '../../ui/preferences';
import { useShop } from '../../ui/shop';
import { hostedPublicPreview } from '../admin/pilot-mode';
import './checkout.css';

type Wilaya = { id: number; name: string };
type Commune = { id: number; name: string; wilayaId: number; pickupAvailable: boolean };
type Center = { id: number; name: string; address: string; communeId: number };
type Quote = { quoteReference: string; originWilayaId: string; destinationWilayaId: string; destinationCommuneId: string; feeMinor: number; currency: 'DZD'; service: 'home' | 'pickup'; expiresAt: string; servicePoint?: string };
type Preview = { previewId: string; expiresAt: string; currency: 'DZD'; stockReserved: false; lines: Array<{ variantId: string; productName: string; variantLabel: string; quantity: number; netLineMinor: number; availableQuantity: string }>; baseSubtotalMinor: number; merchandiseSubtotalMinor: number; automaticDiscountMinor: number; promotionDiscountMinor: number; eligibleSubtotalMinor: number; deliveryFeeMinor: number; taxMinor: 0; totalMinor: number };
type Stage = 'details' | 'review' | 'placed';

export const money = (minor: number, locale: string) => {
  if(!Number.isSafeInteger(minor)||minor<0)return '—';
  const language=locale==='ar'?'ar-DZ':locale==='fr'?'fr-DZ':'en';
  const whole=new Intl.NumberFormat(language,{maximumFractionDigits:0});
  const decimal=new Intl.NumberFormat(language).formatToParts(.1).find(p=>p.type==='decimal')?.value??'.';
  const fraction=new Intl.NumberFormat(language,{minimumIntegerDigits:2,useGrouping:false});
  return `${whole.format(BigInt(minor)/100n)}${decimal}${fraction.format(minor%100)} ${locale==='ar'?'دج':'DA'}`;
};
export const minorFromDzd = (value: string) => { if(!/^\d+(?:\.\d{1,2})?$/.test(value))return NaN;const [whole,fraction='']=value.split('.');const amount=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));return amount<=BigInt(Number.MAX_SAFE_INTEGER)?Number(amount):NaN; };
const requestKey = () => crypto.randomUUID();

function getMessage(error: unknown, t: (fr: string, ar: string, en: string) => string) {
  if (error instanceof ApiError && (error.code === 'CHECKOUT_UNAVAILABLE' || error.code === 'DELIVERY_UNAVAILABLE' || error.code === 'DELIVERY_SERVICE_UNAVAILABLE')) return t('La commande en ligne est momentanément indisponible. Aucun montant ni frais n’a été confirmé.', 'الطلب عبر الإنترنت غير متاح مؤقتاً. لم يتم تأكيد أي مبلغ أو رسوم.', 'Online ordering is temporarily unavailable. No amount or delivery fee has been confirmed.');
  if (error instanceof ApiError) {
    if (error.code === 'NETWORK_UNAVAILABLE') return t('Connexion interrompue. Réessayez sans modifier la commande.', 'انقطع الاتصال. أعد المحاولة دون تغيير الطلب.', 'Connection interrupted. Retry without changing the order.');
    if (error.code === 'PREVIEW_EXPIRED') return t('L’aperçu a expiré. Vérifiez à nouveau le total.', 'انتهت صلاحية المعاينة. تحقق من الإجمالي مجدداً.', 'The preview expired. Review the total again.');
    if (error.code === 'OUT_OF_STOCK') return t('Le stock a changé. Modifiez votre panier puis réessayez.', 'تغير المخزون. عدّل سلتك ثم أعد المحاولة.', 'Stock changed. Update your cart and try again.');
    return t('La vérification n’a pas abouti. Actualisez les informations puis réessayez.', 'تعذر إكمال التحقق. حدّث المعلومات ثم أعد المحاولة.', 'Verification did not complete. Refresh the details and try again.');
  }
  return t('Une erreur est survenue. Vérifiez votre connexion puis réessayez.', 'حدث خطأ. تحقق من الاتصال ثم أعد المحاولة.', 'Something went wrong. Check your connection and try again.');
}

export function CartPage() {
  const { locale, t } = useLocale();
  const { cart, remove, setQuantity } = useShop();
  const navigate = useNavigate();
  const lines = cart;
  const subtotal = useMemo(() => lines.reduce((sum, line) => sum + minorFromDzd(line.priceDzd) * line.quantity, 0), [lines]);
  const title = t('Votre panier', 'سلة التسوق', 'Your cart');
  return <section className="checkout-page section-wrap" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
    <h1>{title}</h1>
    {lines.length === 0 ? <div className="state-box cart-empty-state"><p>{t('Votre panier est vide.', 'سلة التسوق فارغة.', 'Your cart is empty.')}</p><Link className="button primary button-sweep" to="/shop"><span>{t('Découvrir la collection','اكتشف المجموعة','Explore the collection')}</span></Link></div> : <>
      <div className="checkout-cart-list">{lines.map(line => <CartRow key={line.variantId} line={line} locale={locale} t={t} onRemove={() => remove(line.variantId)} onQuantity={q => setQuantity(line.variantId, q)} disabled={false} />)}</div>
      <aside className="checkout-summary"><div><span>{t('Sous-total indicatif', 'المجموع الفرعي التقديري', 'Indicative subtotal')}</span><strong>{money(subtotal, locale)}</strong></div><p>{t('Le montant final, le stock et les frais seront vérifiés avant validation.', 'سيتم التحقق من المبلغ النهائي والمخزون ورسوم التوصيل قبل التأكيد.', 'Final pricing, stock, and delivery fees will be checked before confirmation.')}</p><button className="button primary" onClick={() => navigate('/checkout')}>{hostedPublicPreview?t('Calculer les frais et le total','حساب رسوم التوصيل والإجمالي','Calculate delivery and total'):t('Continuer vers la commande', 'متابعة الطلب', 'Continue to checkout')}</button></aside>
    </>}
  </section>;
}

function CartRow({ line, locale, t, onRemove, onQuantity, disabled }: { line: CartLine; locale: string; t: (fr: string, ar: string, en: string) => string; onRemove: () => void; onQuantity: (quantity: number) => void; disabled: boolean }) {
  return <article className="checkout-cart-row">{line.image ? <img src={line.image} alt="" /> : <div className="checkout-image-placeholder" aria-hidden="true"/>}<div className="checkout-cart-info"><strong>{line.name}</strong><span>{line.variantLabel}</span><span>{money(minorFromDzd(line.priceDzd), locale)} · {t('Stock indicatif', 'المخزون التقديري', 'Indicative stock')}: {line.stock}</span></div><label className="checkout-quantity">{t('Quantité', 'الكمية', 'Quantity')}<input type="number" min="1" max="99" value={line.quantity} disabled={disabled} onChange={e => onQuantity(Math.max(1, Math.min(99, Number(e.target.value) || 1)))} /></label>{!disabled && <button className="checkout-link" onClick={onRemove}>{t('Retirer', 'إزالة', 'Remove')}</button>}</article>;
}

export function CheckoutPage() {
  const { locale, t } = useLocale();
  const shop = useShop();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const directMode = params.get('mode') === 'buy';
  const lines = directMode ? (shop.direct ? [shop.direct] : []) : shop.cart;
  const [stage, setStage] = useState<Stage>('details');
  const [identityMode, setIdentityMode] = useState<'guest' | 'account'>(shop.session ? 'account' : 'guest');
  const [wilayas, setWilayas] = useState<Wilaya[]>([]); const [communes, setCommunes] = useState<Commune[]>([]); const [centers, setCenters] = useState<Center[]>([]);
  const [wilaya, setWilaya] = useState(''); const [commune, setCommune] = useState(''); const [service, setService] = useState<'home' | 'pickup'>('home'); const [center, setCenter] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null); const [preview, setPreview] = useState<Preview | null>(null); const [loading, setLoading] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [name, setName] = useState(''); const [email, setEmail] = useState(shop.session?.email ?? ''); const [phone, setPhone] = useState(''); const [street, setStreet] = useState(''); const [promoCode, setPromoCode] = useState(''); const [details, setDetails] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [attempt, setAttempt] = useState<{ key: string; body: Record<string, unknown>; actorId: string | null; direct: boolean } | null>(null);
  const [orderReference, setOrderReference] = useState('');
  const placing = useRef(false);
  const tr = (fr: string, ar: string, en: string) => t(fr, ar, en);

  const locked = attempt !== null;
  const scope = `${directMode}:${shop.session?.id ?? 'guest'}:${identityMode}:${locale}:${wilaya}:${commune}:${service}:${center}:${promoCode}:${lines.map(x=>`${x.variantId}:${x.quantity}`).join('|')}`;
  const scopeRef=useRef(scope);scopeRef.current=scope;
  const sessionReady=!shop.sessionLoading&&!shop.sessionError&&(identityMode==='guest'||!!shop.session);
  useEffect(()=>{if(!locked||stage==='placed')return;const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[locked,stage]);
  useEffect(() => { if (shop.session) setIdentityMode('account'); }, [shop.session?.id]);
  useEffect(() => { if (!lines.length) return; let active = true; api<Wilaya[]>('/delivery/wilayas').then(r => { if (active) setWilayas(r); }).catch(e => { if (active) setError(getMessage(e, tr)); }); return () => { active = false; }; }, [lines.length > 0]);
  useEffect(() => { if (!lines.length || !wilaya) { setCommunes([]); setCommune(''); return; } let active = true; api<Commune[]>(`/delivery/communes?wilaya=${encodeURIComponent(wilaya)}`).then(r => { if (active) setCommunes(r); }).catch(e => { if (active) setError(getMessage(e, tr)); }); return () => { active = false; }; }, [wilaya, lines.length > 0]);
  useEffect(() => { if (!lines.length || !wilaya || !commune || service !== 'pickup') { setCenters([]); setCenter(''); return; } let active = true; api<Center[]>(`/delivery/centers?wilaya=${encodeURIComponent(wilaya)}&commune=${encodeURIComponent(commune)}`).then(r => { if (active) setCenters(r); }).catch(e => { if (active) setError(getMessage(e, tr)); }); return () => { active = false; }; }, [wilaya, commune, service, lines.length > 0]);
  useEffect(() => { if (locked) return; setQuote(null); setPreview(null); setAccepted(false); }, [directMode,shop.session?.id,identityMode,wilaya,commune,service,center]);
  useEffect(()=>{if(!locked){setPreview(null);setAccepted(false);}},[scope]);
  useEffect(()=>{if(!locked)setAccepted(false);},[name,email,phone,street,details]);

  const establishSession = async () => {
    if (identityMode === 'guest' && !shop.session) await api('/account/guest/session', { method: 'POST', body: JSON.stringify({}) });
  };
  const requestQuote = async () => {
    if (locked || loading || !lines.length || !sessionReady) return;
    const requestScope=scope;
    setError(''); setNotice(''); setQuote(null); setPreview(null);
    if (!wilaya || !commune || (service === 'pickup' && !center)) { setError(tr('Choisissez une wilaya, une commune et, pour un retrait, un point de livraison.', 'يرجى اختيار الولاية والبلدية ونقطة الاستلام عند اختيار التوصيل إلى نقطة.', 'Choose a wilaya and commune, plus a pickup point for pickup delivery.')); return; }
    setLoading(true);
    try { await establishSession(); const result = await api<Quote>('/checkout/quote', { method: 'POST', body: JSON.stringify({ wilaya: Number(wilaya), commune: Number(commune), service, ...(service === 'pickup' ? { center: Number(center) } : {}) }) }); if(scopeRef.current===requestScope)setQuote(result); }
    catch (e) { setError(getMessage(e, tr)); } finally { setLoading(false); }
  };
  const requestPreview = async () => {
    if (locked || loading || !quote || !lines.length || !sessionReady) return;
    const requestScope=scope;
    if (Date.parse(quote.expiresAt) <= Date.now()) { setQuote(null); setPreview(null); setError(tr('Tarif expiré. Demandez-en un nouveau.', 'انتهت صلاحية التسعيرة. اطلب واحدة جديدة.', 'Delivery quote expired. Request a new one.')); return; }
    setError(''); setNotice(''); setLoading(true);
    try {
      await establishSession();
      const input = { locale, lines: lines.map(l => ({ variantId: l.variantId, quantity: l.quantity })), ...(promoCode.trim() ? { promoCode: promoCode.trim() } : {}), delivery: { service, originWilayaId: quote.originWilayaId, destinationWilayaId: quote.destinationWilayaId, destinationCommuneId: quote.destinationCommuneId, quoteReference: quote.quoteReference, ...(service === 'pickup' ? { servicePoint: quote.servicePoint } : {}) } };
      const result = await api<Preview>('/checkout/preview', { method: 'POST', body: JSON.stringify(input) }); if(scopeRef.current===requestScope){setPreview(result); setAccepted(false); setStage('review');}
    } catch (e) { setError(getMessage(e, tr)); setPreview(null); } finally { setLoading(false); }
  };
  const placeOrder = async () => {
    if (hostedPublicPreview) return;
    if (!preview || !accepted || !quote || loading || placing.current || !sessionReady) return;
    if (attempt && attempt.actorId !== (shop.session?.id ?? null)) { setError(tr('Account session changed; sign in again with the account used for this attempt.', 'تغيرت جلسة الحساب؛ سجّل الدخول بالحساب المستخدم في المحاولة.', 'The account session changed. Sign in with the account used for this attempt before retrying.')); return; }
    if (!attempt && (Date.parse(preview.expiresAt) <= Date.now() || Date.parse(quote.expiresAt) <= Date.now())) { setPreview(null); setAccepted(false); setError(tr('The preview or delivery quote expired. Review the total again.', 'انتهت صلاحية المعاينة أو التسعيرة. تحقق من الإجمالي مجدداً.', 'The preview or delivery quote expired. Review the total again.')); return; }
    placing.current=true;setError(''); setNotice(''); setLoading(true);
    const current = attempt ?? { key: requestKey(), actorId: shop.session?.id ?? null, direct: directMode, body: { locale, lines: lines.map(l => ({ variantId: l.variantId, quantity: l.quantity })), ...(promoCode.trim() ? { promoCode: promoCode.trim() } : {}), delivery: { service, originWilayaId: quote.originWilayaId, destinationWilayaId: quote.destinationWilayaId, destinationCommuneId: quote.destinationCommuneId, quoteReference: quote.quoteReference }, customer: { name: name.trim(), email: email.trim(), phone: phone.trim() }, address: { ...(service === 'home' ? { streetAddress: street.trim() } : { servicePoint: center }), ...(details.trim() ? { details: details.trim() } : {}) }, previewId: preview.previewId } };
    setAttempt(current);
    try { const result = await api<{ order_id: string; reference: string; status: string }>('/checkout/orders', { method: 'POST', body: JSON.stringify({ idempotencyKey: current.key, ...current.body }) }); setOrderReference(result.reference); setStage('placed'); shop.clearPurchased((current.body.lines as Array<{ variantId: string }>).map(l => l.variantId), current.direct); }
    catch (e) { const msg = getMessage(e, tr); setError(msg); if (e instanceof ApiError && ['INVALID_INPUT', 'CATALOG_CHANGED', 'OUT_OF_STOCK', 'QUOTE_UNAVAILABLE', 'PRICING_CHANGED', 'PREVIEW_REQUIRED', 'PREVIEW_EXPIRED', 'PREVIEW_UNAVAILABLE'].includes(e.code)) { setQuote(null); setPreview(null); setAccepted(false); setAttempt(null); setNotice(tr('Les conditions ont changé. Vérifiez à nouveau le tarif et le total.', 'تغيرت الشروط. تحقق مجدداً من التسعيرة والإجمالي.', 'Terms changed. Check the delivery fee and total again.')); } else setNotice(tr('Si la connexion a été interrompue, réessayez ici avec la même commande.', 'إذا انقطع الاتصال، أعد المحاولة هنا بالطلب نفسه.', 'If disconnected, retry here to resend the same order.')); }
    finally { placing.current=false;setLoading(false); }
  };
  const fresh = preview && Date.parse(preview.expiresAt) > Date.now();
  if (!lines.length && !locked && stage !== 'placed') return <section className="checkout-page section-wrap" dir={locale === 'ar' ? 'rtl' : 'ltr'}><div className="state-box">{tr('Votre panier est vide.', 'سلة التسوق فارغة.', 'Your cart is empty.')} <button className="checkout-link" onClick={() => navigate('/cart')}>{tr('Retour au panier', 'العودة إلى السلة', 'Back to cart')}</button></div></section>;
  return <section className="checkout-page section-wrap" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
<h1>{hostedPublicPreview ? tr('Calculer le total','حساب الإجمالي','Review checkout total') : stage === 'placed' ? tr('Demande reçue', 'تم استلام الطلب', 'Order request received') : tr('Livraison et paiement', 'التوصيل والدفع', 'Delivery and payment')}</h1>
    {hostedPublicPreview && <p className="checkout-alert" role="status">{tr('Les commandes ne sont pas encore ouvertes. Consultez les frais de livraison et le total sans créer de commande ni réserver de stock.','الطلبات غير متاحة بعد. يمكنك الاطلاع على رسوم التوصيل والإجمالي دون إنشاء طلب أو حجز المخزون.','Orders are not open yet. You can check the delivery fee and total without creating an order or reserving stock.')}</p>}
    {stage === 'placed' ? <section className="state-box"><h2>{tr('Commande en attente de confirmation', 'الطلب بانتظار التأكيد', 'Order pending confirmation')}</h2><p>{tr('Notre équipe confirmera votre commande par téléphone.', 'سنتصل بك لتأكيد طلبك.', 'We’ll confirm your order by phone.')}</p><strong>{orderReference}</strong></section> : <>
      <fieldset disabled={locked || loading || shop.sessionLoading} className="checkout-locked-fields">
      <section className="checkout-panel"><h2>{hostedPublicPreview?tr('Mode de consultation','طريقة الاطلاع','Preview mode'):tr('Vos coordonnées','بياناتك الشخصية','Your details')}</h2>{!shop.session && <fieldset className="checkout-choice"><legend>{hostedPublicPreview?tr('Type de consultation','نوع الاطلاع','Preview type'):tr('Type de commande','نوع الطلب','Checkout type')}</legend><label><input type="radio" checked={identityMode === 'guest'} onChange={() => setIdentityMode('guest')} />{tr('Continuer en invité', 'المتابعة كضيف', 'Continue as guest')}</label><label><input type="radio" checked={identityMode === 'account'} onChange={() => setIdentityMode('account')} />{tr('Compte client', 'حساب العميل', 'Customer account')}</label></fieldset>}{shop.session && <p className="checkout-muted">{hostedPublicPreview?tr('Cet aperçu utilise votre compte client.','تستخدم المعاينة حسابك.','This preview uses your customer account.'):tr('Cette commande utilise votre compte client.','سيستخدم طلبك حسابك.','This order will use your signed-in customer account.')}</p>}{identityMode === 'account' && !shop.session && <p className="checkout-muted">{tr('Connectez-vous pour poursuivre.', 'سجّل الدخول للمتابعة.', 'Sign in to continue.')} <button type="button" className="checkout-link" onClick={() => navigate("/account/login", { state: { returnTo: window.location.pathname + window.location.search } })}>{tr('Se connecter','تسجيل الدخول','Sign in')}</button></p>}{!hostedPublicPreview&&<div className="checkout-fields"><label>{tr('Nom complet', 'الاسم الكامل', 'Full name')}<input value={name} onChange={e => setName(e.target.value)} autoComplete="name" /></label><label>{tr('E-mail', 'البريد الإلكتروني', 'Email')}<input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" /></label><label>{tr('Téléphone', 'الهاتف', 'Phone')}<input type="tel" value={phone} onChange={e => setPhone(e.target.value)} autoComplete="tel" /></label></div>}</section>
      <section className="checkout-panel"><h2>{tr('Mode de livraison', 'طريقة التوصيل', 'Delivery method')}</h2><div className="checkout-fields"><label>{tr('Wilaya', 'الولاية', 'Wilaya')}<select value={wilaya} onChange={e => { setWilaya(e.target.value); setCommune(''); }}><option value="">{tr('Choisir', 'اختر', 'Choose')}</option>{wilayas.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label><label>{tr('Commune', 'البلدية', 'Commune')}<select value={commune} disabled={!wilaya} onChange={e => setCommune(e.target.value)}><option value="">{tr('Choisir', 'اختر', 'Choose')}</option>{communes.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label><label>{tr('Service', 'الخدمة', 'Service')}<select value={service} onChange={e => setService(e.target.value as 'home' | 'pickup')}><option value="home">{tr('À domicile', 'توصيل للمنزل', 'Home delivery')}</option><option value="pickup" disabled={!communes.find(x => String(x.id) === commune)?.pickupAvailable}>{tr('Point de retrait', 'نقطة استلام', 'Pickup point')}</option></select></label>{service === 'pickup' && <label>{tr('Point de retrait', 'نقطة الاستلام', 'Pickup point')}<select value={center} onChange={e => setCenter(e.target.value)}><option value="">{tr('Choisir', 'اختر', 'Choose')}</option>{centers.map(x => <option key={x.id} value={x.id}>{x.name} — {x.address}</option>)}</select></label>}{!hostedPublicPreview && service === 'home' && <label className="checkout-wide">{tr('Adresse', 'العنوان', 'Street address')}<input value={street} onChange={e => setStreet(e.target.value)} autoComplete="street-address" /></label>}{!hostedPublicPreview&&<label className="checkout-wide">{tr('Détails complémentaires (facultatif)', 'تفاصيل إضافية (اختياري)', 'Additional details (optional)')}<textarea value={details} onChange={e => setDetails(e.target.value)} rows={2} /></label>}</div><div className="checkout-inline"><button className="button secondary" onClick={requestQuote} disabled={loading || !sessionReady}>{loading ? tr('Vérification…', 'جارٍ التحقق…', 'Checking…') : tr('Obtenir les frais de livraison', 'احصل على رسوم التوصيل', 'Get delivery fee')}</button>{quote && <span>{tr('Tarif vérifié jusqu’au', 'التسعيرة صالحة حتى', 'Verified fee until')} {new Date(quote.expiresAt).toLocaleString(locale)} · <strong>{money(quote.feeMinor,locale)}</strong></span>}</div></section>
      <section className="checkout-panel"><h2>{tr('Promotion', 'رمز ترويجي', 'Promotion')}</h2><label className="checkout-promo">{tr('Code promo (facultatif)', 'رمز ترويجي (اختياري)', 'Promo code (optional)')}<input value={promoCode} onChange={e => setPromoCode(e.target.value)} /></label><button className="button primary" disabled={loading || !quote || !sessionReady} onClick={requestPreview}>{tr('Vérifier le total', 'تحقق من الإجمالي', 'Review total')}</button></section>
      </fieldset>
      {preview && <section className="checkout-panel checkout-review"><h2>{hostedPublicPreview?tr('Aperçu du total','معاينة الإجمالي','Total preview'):tr('Vérifiez votre commande','راجع طلبك','Review your order')}</h2>{!fresh && !attempt && <p className="checkout-alert">{tr('Cet aperçu a expiré. Demandez un nouvel aperçu.', 'انتهت صلاحية المعاينة. اطلب معاينة جديدة.', 'This preview expired. Request a fresh preview.')}</p>}<ul className="checkout-preview-lines">{preview.lines.map(line => <li key={line.variantId}><span>{line.productName} · {line.variantLabel} × {line.quantity}</span><strong>{money(line.netLineMinor, locale)}</strong></li>)}</ul><dl><div><dt>{tr('Produits', 'المنتجات', 'Merchandise')}</dt><dd>{money(preview.baseSubtotalMinor, locale)}</dd></div><div><dt>{tr('Réduction automatique', 'الخصم التلقائي', 'Automatic discount')}</dt><dd>−{money(preview.automaticDiscountMinor, locale)}</dd></div><div><dt>{tr('Réduction promotionnelle', 'الخصم الترويجي', 'Promotion discount')}</dt><dd>−{money(preview.promotionDiscountMinor, locale)}</dd></div><div><dt>{tr('Livraison', 'التوصيل', 'Delivery')}</dt><dd>{money(preview.deliveryFeeMinor, locale)}</dd></div><div><dt>{tr('Taxe', 'الضريبة', 'Tax')}</dt><dd>{money(preview.taxMinor, locale)}</dd></div><div className="checkout-total"><dt>{hostedPublicPreview?tr('Total estimé avec livraison','الإجمالي المقدّر مع التوصيل','Estimated total including delivery'):tr('Total à payer à la livraison','الإجمالي المستحق عند الاستلام','Total due on delivery')}</dt><dd>{money(preview.totalMinor, locale)}</dd></div></dl><p className="checkout-muted">{hostedPublicPreview?tr('Aucun paiement, aucune commande et aucune réservation de stock.','لا دفع ولا طلب ولا حجز للمخزون.','No payment, order or stock reservation is made.'):tr('Stock non réservé avant confirmation. Paiement à la livraison.','لا يتم حجز المخزون قبل التأكيد. الدفع عند الاستلام.','Stock is not reserved until confirmation. Pay on delivery.')}</p>{!hostedPublicPreview&&<><label className="checkout-accept"><input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} />{tr('J’accepte le montant affiché et souhaite envoyer ma commande.', 'أوافق على المبلغ المعروض وأرغب في إرسال طلبي.', 'I accept the displayed total and want to submit my order.')}</label><button className="button primary" onClick={placeOrder} disabled={!accepted || (!fresh && !attempt) || loading || !sessionReady || !name.trim() || !email.trim() || !phone.trim() || (service === 'home' && !street.trim())}>{loading ? tr('Envoi…', 'جارٍ الإرسال…', 'Submitting…') : tr('Confirmer la commande', 'تأكيد الطلب', 'Confirm order')}</button></>}</section>}
      {shop.sessionError && <p className="checkout-alert" role="alert">{tr('Session indisponible. Réessayez avant de commander.','الجلسة غير متاحة. حاول مرة أخرى قبل الطلب.','Session unavailable. Retry before ordering.')}</p>}{error && <p className="checkout-alert" role="alert">{error}</p>}{notice && <p className="checkout-muted" role="status">{notice}</p>}
    </>}
  </section>;
}



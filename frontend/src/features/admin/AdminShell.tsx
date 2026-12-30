import {lazy,Suspense,useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {createClient,type SupabaseClient} from '@supabase/supabase-js';
import {Link,useLocation,useNavigate} from 'react-router-dom';
import {ArrowUpRight,BarChart3,Boxes,Layers3,PackageSearch,ShoppingBag,Truck,Undo2,Ban,Wallet,Tag,Users,Mail,Menu,X,Sun,Moon,LogOut,ShieldCheck} from 'lucide-react';
import {useLocale} from '../../ui/preferences';
import {ApiError,api} from '../../api/client';
import {DashboardOverview} from './DashboardOverview';
import {SourceManagement} from './SourceManagement';
import './admin-shell.css';

const CatalogueManagement=lazy(()=>import('./CatalogueManagement').then(m=>({default:m.CatalogueManagement})));
const OrdersManagement=lazy(()=>import('./OrdersManagement').then(m=>({default:m.OrdersManagement})));
const CommercialManagement=lazy(()=>import('./CommercialManagement').then(m=>({default:m.CommercialManagement})));

type AdminSession={userId:string;storeId:string;role:string;email?:string};
const supabaseUrl=import.meta.env.VITE_TRACKIHA_SUPABASE_URL as string|undefined;
const supabasePublicKey=import.meta.env.VITE_TRACKIHA_SUPABASE_ANON_KEY as string|undefined;
import {siteTestReadOnly as readOnlyPilot,siteTestRollback,clientDemoReadOnly,hostedSiteTestReadOnly} from './pilot-mode';
import {SiteTestRollback} from './SiteTestRollback';
let supabase:SupabaseClient|null=null;
function ownerAuth(){
 if(!supabaseUrl||!supabasePublicKey)throw new Error('admin.auth.config');
 if(!supabase)supabase=createClient(supabaseUrl,supabasePublicKey,{auth:{persistSession:!clientDemoReadOnly&&!hostedSiteTestReadOnly,autoRefreshToken:!clientDemoReadOnly&&!hostedSiteTestReadOnly,detectSessionInUrl:false,storageKey:hostedSiteTestReadOnly?'cdj.hosted.site-test.auth.v1':clientDemoReadOnly?'cdj.private.demo.auth.v1':'cdj.owner.auth.v1'}});
 return supabase;
}

export function AdminApp(){
 const {locale,t,setLocale,theme,toggleTheme}=useLocale();
 const location=useLocation();const navigate=useNavigate();
 const section=location.pathname.split('/').filter(Boolean)[1]||'dashboard';
 const params=new URLSearchParams(location.search);
 const [owner,setOwner]=useState<AdminSession|null>(null),[ready,setReady]=useState(false),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[navOpen,setNavOpen]=useState(false);
 const acceptedOwner=useRef<string|null>(null),generation=useRef(0);const menuButton=useRef<HTMLButtonElement>(null);
 const authConfigured=Boolean(supabaseUrl&&supabasePublicKey);
 const clearOwner=useCallback(()=>{generation.current++;acceptedOwner.current=null;setOwner(null);setReady(true);},[]);
 useEffect(()=>{
  let active=true;const version=++generation.current;
  const init=async()=>{try{const {data}=await ownerAuth().auth.getSession();if(data.session){const verified=await api<AdminSession>('/admin/session',{headers:{Authorization:`Bearer ${data.session.access_token}`}});if(verified.role!=='owner'||verified.userId!==data.session.user.id)throw new ApiError(403,'FORBIDDEN');if(active&&version===generation.current){acceptedOwner.current=verified.userId;setOwner(verified);}}}catch(error){if(active&&version===generation.current){acceptedOwner.current=null;setOwner(null);if(error instanceof ApiError&&error.status===403){setMessage(t('Ce compte n’a pas accès à cette boutique.','هذا الحساب لا يملك صلاحية الوصول إلى هذا المتجر.','This account does not have access to this store.'));try{await ownerAuth().auth.signOut({scope:'local'});}catch{/* fail closed */}}else if(authConfigured)setMessage(t('Vérification propriétaire indisponible.','التحقق من المالك غير متاح.','Owner verification unavailable.'));}}finally{if(active)setReady(true);}};
  void init();const subscription=authConfigured?ownerAuth().auth.onAuthStateChange((_event,next)=>{if(!next||acceptedOwner.current&&next.user.id!==acceptedOwner.current)clearOwner();}).data.subscription:null;
  return()=>{active=false;subscription?.unsubscribe();};
 },[authConfigured,clearOwner]);
 useEffect(()=>{setNavOpen(false);},[location.pathname,location.search]);
 useEffect(()=>{if(!navOpen)return;const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){setNavOpen(false);menuButton.current?.focus();}};window.addEventListener('keydown',escape);return()=>window.removeEventListener('keydown',escape);},[navOpen]);
 const getToken=useCallback(async()=>{const {data}=await ownerAuth().auth.getSession();const session=data.session;if(!acceptedOwner.current||!session?.access_token||session.user.id!==acceptedOwner.current)throw new ApiError(401,'UNAUTHENTICATED');return session.access_token;},[]);
 const signIn=async(event:FormEvent)=>{event.preventDefault();if(busy||!authConfigured)return;const version=++generation.current;setBusy(true);setMessage('');let authenticated=false;try{const {data,error}=await ownerAuth().auth.signInWithPassword({email:email.trim(),password});if(error||!data.session)throw new Error('auth');authenticated=true;const verified=await api<AdminSession>('/admin/session',{headers:{Authorization:`Bearer ${data.session.access_token}`}});if(verified.role!=='owner'||verified.userId!==data.session.user.id)throw new ApiError(403,'FORBIDDEN');if(version===generation.current){acceptedOwner.current=verified.userId;setOwner(verified);setPassword('');}}catch(error){acceptedOwner.current=null;setOwner(null);setMessage(error instanceof ApiError&&error.status===403?t('Accès propriétaire refusé.','تم رفض صلاحية المالك.','Owner access denied.'):authenticated?t('Vérification du compte indisponible. Réessayez lorsque l’API est connectée.','تعذر التحقق من الحساب. أعد المحاولة عند اتصال الواجهة البرمجية.','Account verification unavailable. Retry when the API is connected.'):t('Connexion impossible. Vérifiez vos identifiants et réessayez.','تعذر تسجيل الدخول. تحقق من بياناتك وأعد المحاولة.','Sign-in failed. Check your credentials and try again.'));try{await ownerAuth().auth.signOut({scope:'local'});}catch{/* fail closed */}}finally{setBusy(false);}};
 const signOut=async()=>{clearOwner();setPassword('');setNavOpen(false);try{await ownerAuth().auth.signOut({scope:'local'});}catch{/* private view already cleared */}};
 const groups=[
  {title:t('Pilotage','المتابعة','Overview'),items:[{id:'dashboard',label:t('Vue d’ensemble','لوحة المعلومات','Dashboard'),icon:BarChart3}]},
  {title:t('Catalogue','الكتالوج','Catalogue'),items:[{id:'catalogue',label:t('Produits du site','منتجات الموقع','Website products'),icon:Boxes},{id:'source',label:t('Produits Trackiha','منتجات Trackiha','Trackiha products'),icon:PackageSearch},{id:'categories',label:t('Catégories','الفئات','Categories'),icon:Layers3}]},
  {title:t('Opérations','العمليات','Operations'),items:[{id:'orders',label:t('Commandes','الطلبات','Orders'),icon:ShoppingBag},{id:'delivery',label:t('Livraisons','التوصيل','Delivery'),icon:Truck},{id:'returns',label:t('Retours','المرتجعات','Returns'),icon:Undo2},{id:'cancellations',label:t('Annulations','الإلغاءات','Cancellations'),icon:Ban},{id:'finance',label:t('Finances','المالية','Finance'),icon:Wallet}]},
  {title:t('Commercial','التجارة','Commercial'),items:[{id:'promotions',label:t('Promotions','العروض','Promotions'),icon:Tag},{id:'customers',label:t('Clients','العملاء','Customers'),icon:Users},{id:'marketing',label:t('Campagnes','الحملات','Campaigns'),icon:Mail}]},
 ].filter((_group,index)=>!hostedSiteTestReadOnly||index<2);
 const active=groups.flatMap(group=>group.items).find(item=>item.id===section);
 const title=active?.label??t('Page introuvable','الصفحة غير موجودة','Page not found');
 const preferences=<div className="owner-preferences"><label className="sr-only" htmlFor="admin-language">{t('Langue','اللغة','Language')}</label><select id="admin-language" value={locale} onChange={event=>setLocale(event.target.value as 'fr'|'ar'|'en')}><option value="fr">FR</option><option value="ar">AR</option><option value="en">EN</option></select><button type="button" className="owner-icon-button" role="switch" aria-checked={theme==='dark'} aria-label={t('Thème sombre','الوضع الداكن','Dark theme')} onClick={toggleTheme}>{theme==='dark'?<Moon size={19}/>:<Sun size={19}/>}</button></div>;
 const pilotLabel=clientDemoReadOnly?t("Démonstration privée — Lecture seule","عرض خاص — قراءة فقط","Private demonstration — Read only"):t('Site Test · Lecture seule','Site Test · قراءة فقط','Site Test · Read only');
 if(!ready)return <main className="admin-auth owner-auth"><div className="admin-auth-card" role="status"><ShieldCheck size={24}/><p>{t('Vérification de la session…','جارٍ التحقق من الجلسة…','Checking session…')}</p></div></main>;
 if(!owner)return <main className="admin-auth owner-auth" dir={locale==='ar'?'rtl':'ltr'}><div className="owner-login-layout"><div className="owner-login-brand"><Link to="/" className="owner-login-wordmark"><span>CASA · DJIJOU</span><small>{t('LINGE DE MAISON','منسوجات المنزل','HOME TEXTILES')}</small></Link><h1>{t('Administration','الإدارة','Administration')}</h1></div><form className="admin-auth-card owner-login-form" onSubmit={signIn}><div className="owner-login-top"><Link to="/" className="owner-back-link">{t('Boutique','المتجر','Store')}<ArrowUpRight size={15}/></Link>{preferences}</div>{readOnlyPilot&&<p role="status" className="owner-pilot-label">{pilotLabel}</p>}<h2>{t('Connexion propriétaire','تسجيل دخول المالك','Owner sign-in')}</h2><p>{t('Utilisez votre compte propriétaire Trackiha.','استخدم حساب مالك Trackiha.','Use your Trackiha owner account.')}</p>{!authConfigured?<div role="alert" className="state-box error">{t('Connexion administrateur momentanément indisponible.','تسجيل دخول الإدارة غير متاح حالياً.','Administrator sign-in temporarily unavailable.')}</div>:message?<div role="alert" className="state-box error">{message}</div>:null}<label>{t('Adresse e-mail','البريد الإلكتروني','Email address')}<input required type="email" autoComplete="username" value={email} onChange={event=>setEmail(event.target.value)} disabled={!authConfigured||busy}/></label><label>{t('Mot de passe','كلمة المرور','Password')}<input required type="password" autoComplete="current-password" value={password} onChange={event=>setPassword(event.target.value)} disabled={!authConfigured||busy}/></label><button type="submit" className="button primary" disabled={busy||!authConfigured}>{busy?t('Connexion…','جارٍ تسجيل الدخول…','Signing in…'):t('Se connecter','تسجيل الدخول','Sign in')}</button></form></div></main>;
 return <div className={`admin-shell owner-shell${navOpen?' owner-nav-open':''}`} dir={locale==='ar'?'rtl':'ltr'}>
  <aside className="admin-sidebar owner-sidebar" aria-label={t('Navigation administration','تنقل الإدارة','Administration navigation')}><div className="owner-sidebar-brand"><span className="owner-brand-mark">CD</span><div><b>Casa Djijou</b><small>{t('Administration','الإدارة','Administration')}</small></div><button ref={menuButton} className="owner-mobile-menu" type="button" aria-expanded={navOpen} aria-controls="owner-navigation" onClick={()=>setNavOpen(value=>!value)} aria-label={navOpen?t('Fermer le menu','إغلاق القائمة','Close menu'):t('Ouvrir le menu','فتح القائمة','Open menu')}>{navOpen?<X size={21}/>:<Menu size={21}/>}</button></div>
   <nav id="owner-navigation" className="owner-navigation">{groups.map(group=><div className="owner-nav-group" key={group.title}><p>{group.title}</p>{group.items.map(({id,label,icon:Icon})=><Link key={id} to={`/admin/${id}`} aria-current={section===id?'page':undefined} className={section===id?'active':''} onClick={()=>setNavOpen(false)}><Icon size={18}/><span>{label}</span></Link>)}</div>)}<div className="owner-nav-footer"><Link to="/" className="owner-view-store">{t('Voir la boutique','عرض المتجر','View storefront')}<ArrowUpRight size={17}/></Link><button type="button" onClick={()=>void signOut()}><LogOut size={17}/>{t('Déconnexion','تسجيل الخروج','Sign out')}</button></div></nav>
  </aside>
  <main className="admin-main" id="owner-main"><header className="admin-topbar owner-topbar"><div><h1>{title}</h1>{readOnlyPilot&&<p role="status" className="owner-pilot-label">{pilotLabel}</p>}</div><div className="owner-topbar-actions">{preferences}<div className="admin-owner"><span className="owner-avatar">{(owner.email?.[0]??'C').toUpperCase()}</span><span><b>{t('Propriétaire','المالك','Owner')}</b><small>{owner.email??'Trackiha'}</small></span></div></div></header>
   {siteTestRollback&&section==='dashboard'&&<SiteTestRollback getToken={getToken}/>}
   <Suspense fallback={<section className="admin-content"><div className="state-box" role="status">{t('Chargement…','جارٍ التحميل…','Loading…')}</div></section>}>
    {hostedSiteTestReadOnly&&(!active||section==='dashboard')?<section className="admin-content"><div className="state-box"><p>{pilotLabel}</p><p>{t('Catalogue en consultation uniquement.','كتالوج للعرض فقط.','Catalogue access only.')}</p><Link className="button primary" to="/admin/source">{t('Produits Trackiha','منتجات Trackiha','Trackiha products')}</Link></div></section>:section==='dashboard'?<DashboardOverview getToken={getToken}/>:section==='source'?<SourceManagement getToken={getToken}/>:section==='catalogue'||section==='categories'?<CatalogueManagement key={`${section}:${location.search}`} getToken={getToken} section={section==='catalogue'?'products':'categories'} initialProductId={params.get('product')??undefined} initialBarcode={params.get('barcode')??undefined}/>:section==='orders'||section==='delivery'||section==='returns'||section==='cancellations'||section==='finance'?<OrdersManagement key={section} getToken={getToken} section={section}/>:section==='promotions'||section==='customers'||section==='marketing'?<CommercialManagement key={section} getToken={getToken} section={section}/>:<section className="admin-content"><div className="state-box">{title}<button className="button secondary" onClick={()=>navigate('/admin/dashboard')}>{t('Retour au tableau de bord','العودة إلى لوحة المعلومات','Back to dashboard')}</button></div></section>}
   </Suspense>
  </main>
 </div>;
}


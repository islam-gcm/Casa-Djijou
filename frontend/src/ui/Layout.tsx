import {Suspense,useEffect,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,ChevronDown,Heart,Menu,Search,ShoppingBag,UserRound,X,MessageCircle,MapPin,Play,Pause} from 'lucide-react';
import {Link,Outlet,useLocation} from 'react-router-dom';
import {useLocale} from './preferences';
import {useShop} from './shop';
import {hostedPublicPreview} from '../features/admin/pilot-mode';
import {useResource} from '../api/client';
import type {Category,PublicPage} from '../api/types';
import {ProductCard} from '../features/catalog/ProductCard';
import {whatsappContact,whatsappNumber,socialProfile} from './brand';
import {SearchPanel} from './SearchPanel';
import {BagDrawer,MobileNavigation} from './StoreDrawers';

export function Wordmark({small=false}:{small?:boolean}){
  const {t}=useLocale();
  return <Link to="/" className={'wordmark'+(small?' small':'')} aria-label="Casa Djijou"><span>CASA <i>·</i> DJIJOU</span><small>{t('LINGE DE MAISON','منسوجات المنزل','HOME TEXTILES')}</small></Link>;
}
export function ThemeSwitch(){
  const {theme,t,toggleTheme}=useLocale();
  return <button type="button" role="switch" aria-checked={theme==='dark'} aria-label={t('Thème sombre','الوضع الداكن','Dark theme')} className={'theme-switch '+theme} onClick={toggleTheme}>
    <span className="theme-stars"><i/><i/><i/></span><span className="theme-landscape"/><span className="theme-orb"/>
  </button>;
}
export function LocalePicker(){
  const {locale,setLocale,t}=useLocale();
  return <div className="locale-picker"><select value={locale} onChange={e=>setLocale(e.target.value as 'fr'|'ar'|'en')} aria-label={t('Langue','اللغة','Language')}>
    <option value="fr">FR</option><option value="ar">AR</option><option value="en">EN</option>
  </select><ChevronDown size={12} aria-hidden="true"/></div>;
}
function SupportLink({className=''}:{className?:string}){
  const {t}=useLocale();
  return <a className={className} href={whatsappContact(import.meta.env.VITE_WHATSAPP_NUMBER)} target="_blank" rel="noopener noreferrer"><MessageCircle size={18}/>{t('Nous contacter sur WhatsApp','تواصل عبر واتساب','Contact us on WhatsApp')}</a>;
}
export function StoreLayout(){
  const {locale,t}=useLocale();const {cart,session,notice,clearNotice}=useShop();
  const [menu,setMenu]=useState(false),[search,setSearch]=useState(false),[bag,setBag]=useState(false);
  const [categoryOpen,setCategoryOpen]=useState<string|null>(null);
  const [privacyNotice,setPrivacyNotice]=useState(()=>{try{return localStorage.getItem('cdj.privacy-notice')!=='seen';}catch{return true;}});
  const categories=useResource<Category[]>('/catalog/categories?locale='+locale);
  const location=useLocation();
  const header=useRef<HTMLElement>(null);
  const menuBtn=useRef<HTMLButtonElement>(null),searchBtn=useRef<HTMLButtonElement>(null),bagBtn=useRef<HTMLButtonElement>(null);
  const categoryBtn=useRef<HTMLElement|null>(null);const lastCategory=useRef<string|null>(null);
  const closeCategory=()=>setCategoryOpen(null);
  const closeSearch=()=>{setSearch(false);searchBtn.current?.focus();};
  useEffect(()=>{setMenu(false);setSearch(false);setBag(false);setCategoryOpen(null);},[location.pathname,location.search]);
  useEffect(()=>{const handler=(e:KeyboardEvent)=>{if(e.key==='Escape'&&categoryOpen){setCategoryOpen(null);categoryBtn.current?.focus();}};window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);},[categoryOpen]);
  useEffect(()=>{const media=matchMedia('(max-width:900px)');const handler=()=>{setMenu(false);setCategoryOpen(null);};media.addEventListener('change',handler);return()=>media.removeEventListener('change',handler);},[]);
  const availableCategories=categories.data??[];
  const top=availableCategories.filter(c=>c.parentSlug===null).sort((a,b)=>a.sortOrder-b.sortOrder);
  const subcategories=(slug:string)=>availableCategories.filter(c=>c.parentSlug===slug).sort((a,b)=>a.sortOrder-b.sortOrder);
  const selectedCategory=top.find(c=>c.slug===(categoryOpen??lastCategory.current));
  const [menuProductSlug,setMenuProductSlug]=useState<string|null>(null);
  useEffect(()=>{if(!categoryOpen)return;setMenuProductSlug(null);if(!selectedCategory)return;const timer=setTimeout(()=>setMenuProductSlug(selectedCategory.slug),350);return()=>clearTimeout(timer);},[categoryOpen,selectedCategory?.slug]);
  const menuProducts=useResource<PublicPage>(menuProductSlug?'/catalog/products?locale='+locale+'&category='+encodeURIComponent(menuProductSlug)+'&limit=2':null);
  const links=[{to:'/shop',label:t('Boutique','المتجر','Shop')},{to:'/shop?sale=true',label:t('Promotions','عروض','Sale')},{to:'/about',label:t('À propos','عن كازا دجيجو','About')}];
  const count=cart.reduce((sum,line)=>sum+line.quantity,0);
  const instagram=socialProfile('instagram',import.meta.env.VITE_INSTAGRAM_URL),tiktok=socialProfile('tiktok',import.meta.env.VITE_TIKTOK_URL);
  const Arrow=locale==='ar'?ArrowLeft:ArrowRight;
  const openCategory=(slug:string,button:HTMLElement)=>{if(search||menu||bag)return;categoryBtn.current=button;lastCategory.current=slug;setCategoryOpen(slug);};
  const categoryKey=(event:React.KeyboardEvent<HTMLButtonElement>,slug:string)=>{if(event.key!=='ArrowDown')return;event.preventDefault();openCategory(slug,event.currentTarget);requestAnimationFrame(()=>header.current?.querySelector<HTMLAnchorElement>('.collection-mega a')?.focus());};
  return <>
    <a className="skip-link" href="#main">{t('Aller au contenu','انتقل إلى المحتوى','Skip to content')}</a>
    {import.meta.env.DEV&&import.meta.env.MODE==="client-demo"&&<div className="announcement" role="status">{t("Démonstration privée — Produits et prix fictifs, commandes désactivées","عرض خاص — منتجات وأسعار تجريبية، الطلبات معطلة","Private demo — Sample products and prices, checkout disabled")}</div>}
    <div className="announcement"><span>{hostedPublicPreview?t('Commandes bientôt disponibles','الطلبات متاحة قريبًا','Orders opening soon'):t('Paiement à la livraison','الدفع عند الاستلام','Cash on delivery')}</span><span className="announcement-dash"/><span>{t('À domicile ou en point relais','في المنزل أو نقطة الاستلام','Home or pickup delivery')}</span></div>
    <header ref={header} className="store-header" onMouseLeave={closeCategory} onBlur={e=>{if(e.relatedTarget instanceof Node&&!e.currentTarget.contains(e.relatedTarget))closeCategory();}}>
      <div className={'header-shade'+(categoryOpen?' is-open':'')} onPointerEnter={closeCategory} onClick={closeCategory} aria-hidden="true"/>
      <div className="header-row">
        <button ref={menuBtn} className="icon-button mobile-menu" aria-label={t('Menu','القائمة','Menu')} aria-expanded={menu} aria-haspopup="dialog" onClick={()=>{setSearch(false);setBag(false);closeCategory();setMenu(true);}}>{menu?<X/>:<Menu/>}</button>
        <div className="header-left"><LocalePicker/><ThemeSwitch/></div>
        <Wordmark/>
        <div className="header-actions">
          <button ref={searchBtn} className="icon-button" aria-label={t('Rechercher','بحث','Search')} aria-expanded={search} onClick={()=>{closeCategory();setMenu(false);setBag(false);setSearch(!search);}}>{search?<X/>:<Search/>}</button>
          <Link className="icon-button desktop-account" to={session?'/account':'/account/login'} aria-label={t('Mon compte','حسابي','My account')}><UserRound/></Link>
          <Link className="icon-button desktop-favorite" to="/wishlist" aria-label={t('Favoris','المفضلة','Wishlist')}><Heart/></Link>
          <button ref={bagBtn} className="icon-button bag-icon" aria-label={t('Panier','السلة','Bag')+' ('+count+')'} aria-haspopup="dialog" aria-expanded={bag} onClick={()=>{closeCategory();setSearch(false);setMenu(false);setBag(true);}}><ShoppingBag/>{count>0&&<span>{count}</span>}</button>
        </div>
      </div>
      <nav className="desktop-nav" aria-label={t('Navigation principale','التنقل الرئيسي','Main navigation')}>
        <Link to="/shop" onMouseEnter={closeCategory}>{links[0].label}</Link>
        {top.slice(0,5).map(c=>subcategories(c.slug).length?<button type="button" key={c.slug} className={'nav-toggle'+(categoryOpen===c.slug?' is-active':'')} aria-expanded={categoryOpen===c.slug} aria-controls="collection-mega-menu" onKeyDown={e=>categoryKey(e,c.slug)} onPointerEnter={e=>{if(e.pointerType==='mouse')openCategory(c.slug,e.currentTarget);}} onClick={e=>{if(categoryOpen===c.slug)closeCategory();else openCategory(c.slug,e.currentTarget);}}>{c.name}<ChevronDown size={12}/></button>:<Link key={c.slug} onMouseEnter={closeCategory} to={'/shop?category='+encodeURIComponent(c.slug)}>{c.name}</Link>)}
        {top.length>0&&<button type="button" className={'nav-toggle'+(categoryOpen==='*'?' is-active':'')} aria-expanded={categoryOpen==='*'} aria-controls="collection-mega-menu" onKeyDown={e=>categoryKey(e,'*')} onPointerEnter={e=>{if(e.pointerType==='mouse')openCategory('*',e.currentTarget);}} onClick={e=>{if(categoryOpen==='*')closeCategory();else openCategory('*',e.currentTarget);}}>{t('Collections','المجموعات','Collections')}<ChevronDown size={12}/></button>}
        {links.slice(1).map(l=><Link key={l.to} to={l.to} onMouseEnter={closeCategory} className={l.to.includes('sale')?'nav-sale':''}>{l.label}</Link>)}
      </nav>
      <div id="collection-mega-menu" className={'collection-mega'+(categoryOpen?' is-open':'')} inert={!categoryOpen} aria-hidden={!categoryOpen}>
        <div className="collection-mega-inner">
          {selectedCategory?<div className="mega-category-links" key={selectedCategory.slug}>
            <Link className="mega-title" to={'/shop?category='+encodeURIComponent(selectedCategory.slug)}>{selectedCategory.name}</Link>
            <Link className="mega-all" to={'/shop?category='+encodeURIComponent(selectedCategory.slug)}>{t('Tout découvrir','اكتشف الكل','Discover all')} <Arrow size={16}/></Link>
            {subcategories(selectedCategory.slug).map(c=><Link key={c.slug} to={'/shop?category='+encodeURIComponent(c.slug)}>{c.name}</Link>)}
          </div>:<div className="mega-all-collections">{top.map(c=><div key={c.slug}><Link className="mega-title" to={'/shop?category='+encodeURIComponent(c.slug)}>{c.name}</Link>{subcategories(c.slug).map(child=><Link key={child.slug} to={'/shop?category='+encodeURIComponent(child.slug)}>{child.name}</Link>)}</div>)}</div>}
          {selectedCategory&&menuProductSlug===selectedCategory.slug&&!!menuProducts.data?.items.some(p=>p.images.length>0)&&<div className="mega-edit">{menuProducts.data.items.filter(p=>p.images.length>0).map(p=><Link to={'/product/'+encodeURIComponent(p.slug)} key={p.id}><img src={[...p.images].sort((a,b)=>a.sort_order-b.sort_order)[0].url} alt="" loading="lazy"/><span>{p.name}<Arrow size={15}/></span></Link>)}</div>}
        </div>
      </div>
      <SearchPanel open={search} onClose={closeSearch} categories={availableCategories}/>
    </header>
    <MobileNavigation open={menu} onClose={()=>setMenu(false)} categories={availableCategories} preferences={<><LocalePicker/><ThemeSwitch/></>}/>
    <BagDrawer open={bag} onClose={()=>setBag(false)}/>
    <main id="main" tabIndex={-1}><Suspense fallback={<section className="section-wrap" role="status" aria-live="polite">{t("Chargement…","جارٍ التحميل…","Loading…")}</section>}><Outlet/></Suspense></main>
    <footer className="store-footer">
      <div className="footer-main">
        <div className="footer-brand"><Wordmark/><a className="footer-phone" href={whatsappContact(import.meta.env.VITE_WHATSAPP_NUMBER)} target="_blank" rel="noopener noreferrer" dir="ltr"><MessageCircle size={16}/>+{whatsappNumber(import.meta.env.VITE_WHATSAPP_NUMBER)}</a>{(instagram||tiktok)&&<div className="footer-socials">{instagram&&<a href={instagram} target="_blank" rel="noopener noreferrer">Instagram <span aria-hidden="true">↗</span></a>}{tiktok&&<a href={tiktok} target="_blank" rel="noopener noreferrer">TikTok <span aria-hidden="true">↗</span></a>}</div>}</div>
        <div><h3>{t('Boutique','المتجر','Shop')}</h3><Link to="/shop">{t('Tous les produits','كل المنتجات','All products')}</Link><Link to="/shop?sale=true">{links[1].label}</Link><Link to="/about">{links[2].label}</Link></div>
        <div><h3>{t('Service client','خدمة العملاء','Customer service')}</h3><Link to="/tracking">{t('Suivre ma commande','تتبع طلبي','Track my order')}</Link><Link to="/delivery">{t('Livraison et retours','التوصيل والإرجاع','Delivery & returns')}</Link><SupportLink/></div>
        <div><h3>{t('Mon compte','حسابي','Account')}</h3><Link to="/account">{t('Mes commandes','طلباتي','My orders')}</Link><Link to="/wishlist">{t('Favoris','المفضلة','Wishlist')}</Link><Link to="/privacy">{t('Confidentialité','الخصوصية','Privacy')}</Link></div>
      </div>
      <div className="footer-bottom"><span>© {new Date().getFullYear()} Casa Djijou</span><span>{t('Algérie · DA','الجزائر · دج','Algeria · DA')}</span></div>
    </footer>
    {notice&&<div className="toast" role="status">{notice}<button className="icon-button" onClick={clearNotice} aria-label={t('Fermer','إغلاق','Close')}><X size={17}/></button></div>}
    {privacyNotice&&<aside className="privacy-notice" aria-label={t('Informations de confidentialité','معلومات الخصوصية','Privacy information')}><div><strong>{t('Votre confidentialité','خصوصيتك','Your privacy')}</strong><p>{t('Nous enregistrons votre panier et vos préférences sur cet appareil.','نحفظ سلتك وتفضيلاتك على هذا الجهاز.','We store your bag and preferences on this device.')} <Link to="/privacy">{t('En savoir plus','المزيد','Learn more')}</Link></p></div><button className="button primary" onClick={()=>{try{localStorage.setItem('cdj.privacy-notice','seen');}catch{}setPrivacyNotice(false);}}>{t('Compris','فهمت','Got it')}</button></aside>}
  </>;
}
export function HomePage(){
  const {locale,t}=useLocale();
  const catalogue=useResource<PublicPage>('/catalog/products?locale='+locale+'&sort=newest&limit=4');
  const categories=useResource<Category[]>('/catalog/categories?locale='+locale);
  const collections=(categories.data??[]).filter(c=>c.parentSlug===null).sort((a,b)=>a.sortOrder-b.sortOrder).slice(0,6);
  const [videoFailed,setFailed]=useState(false),[paused,setPaused]=useState(false);
  const [reduce,setReduce]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(()=>{const media=matchMedia('(prefers-reduced-motion: reduce)');const handler=()=>setReduce(media.matches);media.addEventListener('change',handler);return()=>media.removeEventListener('change',handler);},[]);
  const video=useRef<HTMLVideoElement>(null);
  const videoUrl=import.meta.env.VITE_HERO_VIDEO_URL as string|undefined;
  const connection=(navigator as Navigator&{connection?:{saveData?:boolean}}).connection;
  const showVideo=Boolean(videoUrl&&!videoFailed&&!reduce&&!connection?.saveData);
  const Arrow=locale==='ar'?ArrowLeft:ArrowRight;
  return <>
    <section className="editorial-hero">
      {showVideo?<video ref={video} autoPlay muted loop playsInline poster="/hero-still-1600.jpg" onError={()=>setFailed(true)} className="hero-media" aria-hidden="true"><source src={videoUrl}/></video>:<img className="hero-media" src="/hero-still-1600.jpg" srcSet="/hero-still-800.jpg 800w, /hero-still-1600.jpg 1600w" sizes="100vw" width={1600} height={900} alt="" fetchPriority="high" decoding="async"/>}
      <div className="hero-overlay"/>
      <div className="hero-content">
        <h1>{t('Le plaisir','متعة','The joy')}<em>{t(' d’être chez soi.',' البقاء في بيتك.',' of being home.')}</em></h1>
        <Link to="/shop" className="hero-button">{t('Découvrir la collection','اكتشف المجموعة','Shop the collection')}<Arrow size={18}/></Link>
      </div>
      {showVideo&&<button className="video-toggle" onClick={()=>{if(paused)void video.current?.play().then(()=>setPaused(false)).catch(()=>setFailed(true));else{video.current?.pause();setPaused(true);}}} aria-label={paused?t('Lire la vidéo','تشغيل الفيديو','Play video'):t('Mettre en pause','إيقاف مؤقت','Pause video')}>{paused?<Play size={17}/>:<Pause size={17}/>}</button>}
    </section>
    {collections.length>0&&<nav className="collection-nav" aria-label={t('Collections','المجموعات','Collections')}>{collections.map(c=><Link key={c.slug} to={'/shop?category='+encodeURIComponent(c.slug)}>{c.name}<Arrow size={17}/></Link>)}</nav>}
    <section className="section-wrap editorial-catalog">
      <div className="section-heading"><h2>{t('Nouveautés','وصل حديثًا','New arrivals')}</h2><Link className="text-link" to="/shop">{t('Voir tout','عرض الكل','View all')}<Arrow size={17}/></Link></div>
      {catalogue.loading?<div className="home-products" aria-label={t('Chargement des produits','تحميل المنتجات','Loading products')}>{[0,1,2,3].map(i=><div key={i} className="product-skeleton"><div/><span/><span/></div>)}</div>:catalogue.error?<div className="collection-status" role="status"><p>{t('Boutique momentanément indisponible.','المتجر غير متاح حاليًا.','The shop is temporarily unavailable.')}</p><button className="text-link" onClick={catalogue.reload}>{t('Réessayer','إعادة المحاولة','Try again')}</button></div>:catalogue.data?.items.length?<div className="home-products">{catalogue.data.items.map(p=><ProductCard key={p.id} product={p}/>)}</div>:<div className="collection-status"><p>{t('Aucune nouveauté pour le moment.','لا توجد منتجات جديدة حاليًا.','No new arrivals yet.')}</p><Link className="text-link" to="/shop">{t('Voir la boutique','عرض المتجر','Browse the shop')}</Link></div>}
    </section>
    <div className="service-strip">
      <div><ShoppingBag size={22}/><span>{hostedPublicPreview?t('Commandes bientôt disponibles','الطلبات متاحة قريبًا','Orders opening soon'):t('Paiement à la livraison','الدفع عند الاستلام','Cash on delivery')}</span></div>
      <div><MapPin size={22}/><Link to="/delivery">{t('Livraison et retours','التوصيل والإرجاع','Delivery & returns')}</Link></div>
      <div><SupportLink/></div>
    </div>
  </>;
}
export function InfoPage({kind}:{kind:'about'|'delivery'|'privacy'|'contact'}){
  const {t}=useLocale();
  return <section className={'section-wrap info-page info-'+kind}>
    {kind==='about'?<>
      <h1>{t('À propos de Casa Djijou','عن كازا دجيجو','About Casa Djijou')}</h1>
      <p>{t('Casa Djijou est une marque algérienne de linge de maison : linge de lit, couettes, serviettes et peignoirs.','كازا دجيجو علامة جزائرية للمفروشات المنزلية: أغطية الأسرّة واللحف والمناشف وأرواب الحمام.','Casa Djijou is an Algerian home textile brand offering bedding, quilts, towels and bathrobes.')}</p>
      <Link className="button primary" to="/shop">{t('Voir la collection','عرض المجموعة','Shop the collection')}</Link>
    </>:kind==='delivery'?<>
      <h1>{t('Livraison et retours','التوصيل والإرجاع','Delivery & returns')}</h1>
      <div className="info-details">
        <section><h2>{t('Livraison','التوصيل','Delivery')}</h2><p>{t('Choisissez votre destination et le mode de livraison lors de la commande. Les frais y seront indiqués.','اختر وجهتك وطريقة التوصيل أثناء الطلب. ستظهر الرسوم في صفحة الطلب.','Choose your destination and delivery method at checkout to see the delivery fee.')}</p></section>
        <section><h2>{t('Paiement','الدفع','Payment')}</h2><p>{t('Paiement en espèces à la livraison.','الدفع نقدًا عند الاستلام.','Cash on delivery.')}</p></section>
        <section><h2>{t('Retours','الإرجاع','Returns')}</h2><p>{t('Pour une demande de retour, contactez notre service client.','لطلب إرجاع، تواصل مع خدمة العملاء.','For a return request, contact our customer service.')}</p><SupportLink className="button secondary"/></section>
      </div>
    </>:kind==='contact'?<>
      <h1>{t('Contact','اتصل بنا','Contact')}</h1>
      <p>{t('Une question sur un produit ou une commande ?','لديك سؤال عن منتج أو طلب؟','A question about a product or an order?')}</p>
      <SupportLink className="button primary"/>
      <a href={whatsappContact(import.meta.env.VITE_WHATSAPP_NUMBER)} target="_blank" rel="noopener noreferrer" dir="ltr">+{whatsappNumber(import.meta.env.VITE_WHATSAPP_NUMBER)}</a>
    </>:<>
      <h1>{t('Confidentialité','الخصوصية','Privacy')}</h1>
      <div className="info-details">
        <section><h2>{t('Préférences et panier','التفضيلات والسلة','Preferences and bag')}</h2><p>{t('Le panier, la langue et le thème sont enregistrés sur votre appareil pour les retrouver lors de votre prochaine visite.','يتم حفظ السلة واللغة والمظهر على جهازك لتجدها عند زيارتك التالية.','Your bag, language and theme are stored on your device for your next visit.')}</p></section>
        <section><h2>{t('Votre compte','حسابك','Your account')}</h2><p>{t('Les cookies de session permettent de rester connecté à votre compte et d’accéder à vos commandes privées.','تتيح ملفات تعريف الارتباط الخاصة بالجلسة البقاء متصلاً بحسابك والوصول إلى طلباتك الخاصة.','Session cookies keep you signed in and provide access to your private orders.')}</p></section>
        <section><h2>{t('Une question ?','هل لديك سؤال؟','Questions?')}</h2><SupportLink className="button secondary"/></section>
      </div>
    </>}
  </section>;
}









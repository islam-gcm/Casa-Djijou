import {StrictMode,lazy,Suspense,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route,useLocation,Link} from 'react-router-dom';
import {PreferenceProvider,useLocale} from './ui/preferences';
import {ShopProvider} from './ui/shop';
import {StoreLayout,HomePage,InfoPage,Wordmark,LocalePicker,ThemeSwitch} from './ui/Layout';
import {CataloguePage,ProductPage} from './features/catalog';
import {CartPage,CheckoutPage} from './features/checkout';
import {AccountPage,AuthPage,EmailChangeConfirmPage,OrderPage,TrackingPage,WishlistPage} from './features/account';
import {hostedClientCatalogue} from './features/admin/pilot-mode';
import '@fontsource/cormorant-garamond/latin-400.css';
import '@fontsource/cormorant-garamond/latin-400-italic.css';
import '@fontsource/cormorant-garamond/latin-500.css';
import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-500.css';
import '@fontsource/dm-sans/latin-600.css';
import './styles/global.css';
import './styles/storefront.css';
import './styles/button-motion.css';
const AdminApp=lazy(()=>import('./features/admin').then(m=>({default:m.AdminApp})));
function ScrollToTop(){const {pathname}=useLocation();useEffect(()=>{window.scrollTo(0,0);},[pathname]);return null;}
function CataloguePrelaunch(){const {t}=useLocale();return <main className="section-wrap">
  <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'1rem',flexWrap:'wrap'}}><Wordmark/><div style={{display:'flex',alignItems:'center',gap:'1rem'}}><LocalePicker/><ThemeSwitch/></div></div>
  <section className="state-box" style={{margin:'5rem auto',maxWidth:'42rem'}}><h1>{t('Notre boutique arrive bientôt','متجرنا قريباً','Our store is coming soon')}</h1><p>{t('Nous préparons notre collection.','نحن نجهز مجموعتنا.','We are preparing our collection.')}</p></section>
</main>;}
function PrelaunchApp(){const {t}=useLocale();return <><ScrollToTop/><Routes>
  <Route path="/admin/*" element={<Suspense fallback={<div className="section-wrap" role="status">{t('Chargement.','جار التحميل.','Loading.')}</div>}><AdminApp/></Suspense>}/>
  <Route path="*" element={<CataloguePrelaunch/>}/>
</Routes></>;}
function NotFound(){const {t}=useLocale();return <section className="section-wrap"><div className="state-box"><h1>404</h1><p>{t('Cette page est introuvable.','الصفحة غير موجودة.','This page could not be found.')}</p><Link className="button primary" to="/">{t('Retour à l’accueil','العودة للرئيسية','Back to home')}</Link></div></section>;}
function App(){const {t}=useLocale();return <><ScrollToTop/><Routes>
  <Route element={<StoreLayout/>}>
    <Route index element={<HomePage/>}/><Route path="/shop" element={<CataloguePage/>}/><Route path="/product/:slug" element={<ProductPage/>}/>
    <Route path="/cart" element={<CartPage/>}/><Route path="/checkout" element={<CheckoutPage/>}/><Route path="/wishlist" element={<WishlistPage/>}/>
    <Route path="/account" element={<AccountPage/>}/><Route path="/account/login" element={<AuthPage key="login" mode="login"/>}/><Route path="/account/signup" element={<AuthPage key="signup" mode="signup"/>}/><Route path="/account/forgot-password" element={<AuthPage key="forgot" mode="forgot"/>}/><Route path="/account/verify-email" element={<AuthPage key="verify" mode="verify"/>}/><Route path="/account/reset-password" element={<AuthPage key="reset" mode="reset"/>}/>
    <Route path="/account/email-change/confirm" element={<EmailChangeConfirmPage/>}/><Route path="/account/orders/:id" element={<OrderPage/>}/><Route path="/tracking" element={<TrackingPage/>}/><Route path="/orders/guest-access" element={<TrackingPage key="redeem" redeem/>}/><Route path="/orders/guest/:id" element={<OrderPage guest/>}/>
    <Route path="/about" element={<InfoPage kind="about"/>}/><Route path="/delivery" element={<InfoPage kind="delivery"/>}/><Route path="/privacy" element={<InfoPage kind="privacy"/>}/><Route path="/contact" element={<InfoPage kind="contact"/>}/>
    <Route path="*" element={<NotFound/>}/>
  </Route>
  <Route path="/admin/*" element={<Suspense fallback={<div className="section-wrap" role="status">{t('Chargement…','تحميل…','Loading…')}</div>}><AdminApp/></Suspense>}/>
</Routes></>;}
createRoot(document.getElementById('root')!).render(<StrictMode><BrowserRouter><PreferenceProvider>{hostedClientCatalogue?<PrelaunchApp/>:<ShopProvider><App/></ShopProvider>}</PreferenceProvider></BrowserRouter></StrictMode>);

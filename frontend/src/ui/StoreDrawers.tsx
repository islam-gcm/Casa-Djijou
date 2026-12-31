import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Link} from 'react-router-dom';
import {ArrowLeft,ArrowRight,ChevronDown,Heart,MapPin,Minus,Plus,ShoppingBag,UserRound,X} from 'lucide-react';
import type {Category} from '../api/types';
import {useLocale} from './preferences';
import {useShop} from './shop';
import {hostedPublicPreview} from '../features/admin/pilot-mode';
import {whatsappContact} from './brand';

function SidePanel({open,onClose,title,side,children}:{open:boolean;onClose:()=>void;title:string;side:'start'|'end';children:ReactNode}){
  const {t}=useLocale();
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current;if(!dialog)return;
    if(open&&!dialog.open)dialog.showModal();
    else if(!open&&dialog.open)dialog.close();
    if(!open)return;
    const prior=document.body.style.overflow;document.body.style.overflow='hidden';
    return()=>{document.body.style.overflow=prior;};
  },[open]);
  return <dialog ref={ref} className={'store-drawer store-drawer-'+side} aria-label={title} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div className="store-drawer-inner">
      <header className="drawer-heading"><h2>{title}</h2><button className="icon-button" type="button" aria-label={title+' — '+t('Fermer','إغلاق','Close')} onClick={onClose} autoFocus><X/></button></header>
      {children}
    </div>
  </dialog>;
}

export function MobileNavigation({open,onClose,categories,preferences}:{open:boolean;onClose:()=>void;categories:Category[];preferences:ReactNode}){
  const {locale,t}=useLocale();const {session}=useShop();
  const [expanded,setExpanded]=useState<string|null>(null);
  const top=categories.filter(c=>c.parentSlug===null).sort((a,b)=>a.sortOrder-b.sortOrder);
  const Arrow=locale==='ar'?ArrowLeft:ArrowRight;
  useEffect(()=>{if(!open)setExpanded(null);},[open]);
  return <SidePanel open={open} onClose={onClose} title={t('Menu','القائمة','Menu')} side="start">
    <nav className="drawer-navigation" aria-label={t('Navigation principale','التنقل الرئيسي','Main navigation')}>
      <Link to="/shop" onClick={onClose}>{t('Toute la collection','كل المجموعة','Shop all')}<Arrow size={17}/></Link>
      {top.map(c=>{const children=categories.filter(child=>child.parentSlug===c.slug).sort((a,b)=>a.sortOrder-b.sortOrder);return <div className="drawer-category" key={c.slug}>
        {children.length?<button type="button" onClick={()=>setExpanded(expanded===c.slug?null:c.slug)} aria-expanded={expanded===c.slug}>{c.name}<ChevronDown size={17}/></button>:<Link onClick={onClose} to={'/shop?category='+encodeURIComponent(c.slug)}>{c.name}<Arrow size={17}/></Link>}
        {!!children.length&&<div className={'drawer-subcategories'+(expanded===c.slug?' is-open':'')} inert={expanded!==c.slug}><div>
          <Link to={'/shop?category='+encodeURIComponent(c.slug)} onClick={onClose}>{t('Tout voir','عرض الكل','Shop all')}</Link>
          {children.map(child=><Link key={child.slug} to={'/shop?category='+encodeURIComponent(child.slug)} onClick={onClose}>{child.name}</Link>)}
        </div></div>}
      </div>;})}
      <Link className="drawer-sale" to="/shop?sale=true" onClick={onClose}>{t('Promotions','عروض','Sale')}<Arrow size={17}/></Link>
      <Link to="/about" onClick={onClose}>{t('À propos','عن كازا دجيجو','About')}<Arrow size={17}/></Link>
    </nav>
    <nav className="drawer-utilities" aria-label={t('Votre compte','حسابك','Your account')}>
      <Link to={session?'/account':'/account/login'} onClick={onClose}><UserRound size={19}/>{t('Mon compte','حسابي','My account')}</Link>
      <Link to="/wishlist" onClick={onClose}><Heart size={19}/>{t('Favoris','المفضلة','Wishlist')}</Link>
      <Link to="/tracking" onClick={onClose}><MapPin size={19}/>{t('Suivre ma commande','تتبع طلبي','Track my order')}</Link>
      <a href={whatsappContact(import.meta.env.VITE_WHATSAPP_NUMBER)} target="_blank" rel="noopener noreferrer">{t('Nous contacter sur WhatsApp','تواصل عبر واتساب','Contact us on WhatsApp')}</a>
    </nav>
    <div className="drawer-preferences">{preferences}</div>
  </SidePanel>;
}

export function BagDrawer({open,onClose}:{open:boolean;onClose:()=>void}){
  const {locale,t}=useLocale();const {cart,remove,setQuantity}=useShop();
  const count=cart.reduce((n,line)=>n+line.quantity,0);
  const money=(value:number)=>new Intl.NumberFormat(locale==='ar'?'ar-DZ':locale==='en'?'en-DZ':'fr-DZ',{maximumFractionDigits:2}).format(value)+' DA';
  const subtotal=cart.reduce((n,line)=>n+Math.round(Number(line.priceDzd)*100)*line.quantity,0)/100;
  return <SidePanel open={open} onClose={onClose} title={t('Panier','السلة','Bag')+' ('+count+')'} side="end">
    {cart.length?<><div className="drawer-cart-lines">{cart.map(line=><article className="drawer-cart-line" key={line.variantId}>
      <Link className="drawer-line-image" to={'/product/'+encodeURIComponent(line.slug)} onClick={onClose}>{line.image&&<img src={line.image} alt={line.name} loading="lazy"/>}</Link>
      <div className="drawer-line-info"><div><Link to={'/product/'+encodeURIComponent(line.slug)} onClick={onClose}>{line.name}</Link><p>{line.variantLabel}</p></div>
        <strong>{money(Number(line.priceDzd)*line.quantity)}</strong>
        <div className="drawer-line-actions"><div className="drawer-quantity"><button type="button" disabled={line.quantity<=1} onClick={()=>setQuantity(line.variantId,line.quantity-1)} aria-label={t('Diminuer la quantité','تقليل الكمية','Decrease quantity')+' — '+line.name}><Minus size={15}/></button><span>{line.quantity}</span><button type="button" disabled={line.quantity>=Math.floor(Number(line.stock))} onClick={()=>setQuantity(line.variantId,line.quantity+1)} aria-label={t('Augmenter la quantité','زيادة الكمية','Increase quantity')+' — '+line.name}><Plus size={15}/></button></div>
          <button className="drawer-remove" onClick={()=>remove(line.variantId)}>{t('Retirer','إزالة','Remove')}</button></div>
      </div>
    </article>)}</div>
    <div className="drawer-cart-footer"><div><span>{t('Sous-total estimé','المجموع التقديري','Estimated subtotal')}</span><strong>{money(subtotal)}</strong></div><p>{t('Les frais de livraison seront calculés à la commande.','تحسب رسوم التوصيل عند الطلب.','Delivery is calculated at checkout.')}</p>
      <Link className="button primary" to="/checkout" onClick={onClose}>{hostedPublicPreview?t('Calculer le total','حساب الإجمالي','Review total'):t('Commander','إتمام الطلب','Checkout')}</Link><Link className="button secondary" to="/cart" onClick={onClose}>{t('Voir mon panier','عرض السلة','View bag')}</Link></div></>:<div className="drawer-empty"><ShoppingBag size={33} strokeWidth={1}/><h3>{t('Votre panier est vide','سلتك فارغة','Your bag is empty')}</h3><Link className="button primary button-sweep" to="/shop" onClick={onClose}><span>{t('Découvrir la collection','اكتشف المجموعة','Explore the collection')}</span></Link></div>}
  </SidePanel>;
}


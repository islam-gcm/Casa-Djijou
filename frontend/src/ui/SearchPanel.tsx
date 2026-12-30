import {useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type FormEvent, type FocusEvent} from 'react';
import {ArrowLeft,ArrowRight,ArrowUpRight,LoaderCircle,Search as SearchIcon,X} from 'lucide-react';
import {Link,useNavigate} from 'react-router-dom';
import {useResource} from '../api/client';
import type {Category,PublicPage,PublicProduct} from '../api/types';
import {useLocale} from './preferences';
import './search-panel.css';

type Props={open:boolean;onClose:()=>void;categories:Category[]};
const copy=(locale:string,fr:string,ar:string,en:string)=>locale==='ar'?ar:locale==='en'?en:fr;
const fold=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase();
const price=(value:string,locale:string)=>{
  const number=Number(value);
  if(!Number.isFinite(number)||number<0)return null;
  return `${new Intl.NumberFormat(locale==='ar'?'ar-DZ':locale==='en'?'en-DZ':'fr-DZ',{maximumFractionDigits:2}).format(number)} DA`;
};

function SearchResult({product,onClose,locale}:{product:PublicProduct;onClose:()=>void;locale:string}){
  const image=product.images.slice().sort((a,b)=>a.sort_order-b.sort_order)[0];
  const prices=product.variants.map(item=>Number(item.sell_price_dzd)).filter(Number.isFinite);
  const lowest=prices.length?Math.min(...prices):null;
  const category=product.categories[0]?.name;
  const amount=lowest===null?null:price(String(lowest),locale);
  const hasRange=prices.some(item=>item!==prices[0]);
  return <Link className="cdj-search-result" to={`/product/${encodeURIComponent(product.slug)}`} onClick={onClose}>
    <span className="cdj-search-result-image">{image?<img src={image.url} alt={image.alt_text||product.name} loading="lazy"/>:null}</span>
    <span className="cdj-search-result-copy">{category&&<small>{category}</small>}<strong>{product.name}</strong></span>
    {amount&&<span className="cdj-search-result-price">{hasRange&&<small>{copy(locale,'À partir de','ابتداءً من','From')} </small>}{amount}</span>}
    <ArrowUpRight className="cdj-search-result-arrow" size={17} aria-hidden="true"/>
  </Link>;
}

export function SearchPanel({open,onClose,categories}:Props){
  const {locale,t}=useLocale();
  const navigate=useNavigate();
  const [query,setQuery]=useState('');
  const [settledQuery,setSettledQuery]=useState('');
  const [headerBottom,setHeaderBottom]=useState(0);
  const input=useRef<HTMLInputElement>(null);

  const normalized=query.trim();

  useEffect(()=>{
    if(!open){setQuery('');setSettledQuery('');return;}
    const timer=window.setTimeout(()=>setSettledQuery(normalized),350);
    return()=>window.clearTimeout(timer);
  },[open,normalized]);

  useLayoutEffect(()=>{
    if(!open)return;
    input.current?.focus({preventScroll:true});
    const frame=requestAnimationFrame(()=>{
      if(document.activeElement!==input.current)input.current?.focus({preventScroll:true});
    });
    return()=>cancelAnimationFrame(frame);
  },[open]);

  useLayoutEffect(()=>{
    if(!open)return;
    const header=input.current?.closest('.store-header');
    if(!header)return;
    setHeaderBottom(Math.max(0,Math.ceil(header.getBoundingClientRect().bottom)));
    let frame=0;
    const measure=()=>{
      window.cancelAnimationFrame(frame);
      frame=window.requestAnimationFrame(()=>setHeaderBottom(Math.max(0,Math.ceil(header.getBoundingClientRect().bottom))));
    };
    measure();
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);
    observer?.observe(header);
    window.addEventListener('scroll',measure,{passive:true});
    window.addEventListener('resize',measure,{passive:true});
    return()=>{
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('scroll',measure);
      window.removeEventListener('resize',measure);
    };
  },[open]);

  useEffect(()=>{
    if(!open)return;
    const onKeyDown=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();onClose();}};
    window.addEventListener('keydown',onKeyDown);
    return()=>window.removeEventListener('keydown',onKeyDown);
  },[open,onClose]);

  const path=settledQuery.length>=2?`/catalog/products?${new URLSearchParams({locale,q:settledQuery,sort:'newest',limit:'5',offset:'0'})}`:null;
  const result=useResource<PublicPage>(open&&settledQuery===normalized?path:null);
  const categoryMatches=useMemo(()=>{
    if(normalized.length<2)return [];
    const needle=fold(normalized);
    return categories.filter(category=>fold(category.name).includes(needle)).sort((a,b)=>a.sortOrder-b.sortOrder).slice(0,4);
  },[categories,normalized]);

  const submit=(event:FormEvent)=>{
    event.preventDefault();
    if(normalized.length<2){input.current?.focus();return;}
    onClose();
    navigate(`/shop?q=${encodeURIComponent(normalized)}`);
  };
  const onPanelBlur=(event:FocusEvent<HTMLElement>)=>{
    const next=event.relatedTarget;
    if(next instanceof HTMLElement&&next.closest('main')){
      onClose();
      window.requestAnimationFrame(()=>next.focus());
    }
  };

  const label=t('Rechercher','بحث','Search');
  const loading=normalized.length>=2&&(settledQuery!==normalized||result.loading);
  const hasProducts=Boolean(result.data?.items.length);
  const showEmpty=normalized.length>=2&&!loading&&!result.error&&!hasProducts&&!categoryMatches.length;
  const SearchArrow=locale==='ar'?ArrowLeft:ArrowRight;
  const layerStyle={'--cdj-search-top':`${headerBottom}px`} as CSSProperties;

  return <div className={`cdj-search-layer${open?' is-open':''}`} aria-hidden={!open} inert={!open} style={layerStyle}>
    <button className="cdj-search-backdrop" type="button" tabIndex={-1} aria-label={t('Fermer la recherche','إغلاق البحث','Close search')} onClick={onClose}/>
    <section className="cdj-search-panel" role="search" aria-label={label} onBlur={onPanelBlur}>
      <div className="cdj-search-inner">
        <form className="cdj-search-form" onSubmit={submit}>
          <SearchIcon size={23} strokeWidth={1.5} aria-hidden="true"/>
          <input ref={input} type="search" value={query} onChange={event=>setQuery(event.target.value)} maxLength={120} minLength={2}
            placeholder={t('Que recherchez-vous ?','ما الذي تبحث عنه؟','What are you looking for?')} aria-label={label}
            aria-controls="cdj-search-suggestions" autoComplete="off"/>
          {query&&<button className="cdj-search-clear" type="button" onClick={()=>{setQuery('');input.current?.focus();}} aria-label={t('Effacer la recherche','مسح البحث','Clear search')}><X size={17}/></button>}
          <button className="cdj-search-submit" type="submit">{t('Rechercher','بحث','Search')}<SearchArrow size={16} aria-hidden="true"/></button>
          <button className="cdj-search-close" type="button" onClick={onClose} aria-label={t('Fermer','إغلاق','Close')}><X size={22}/></button>
        </form>

        <div className="cdj-search-suggestions" id="cdj-search-suggestions" aria-live="polite">
          {normalized.length<2&&categories.length>0&&<div className="cdj-search-browse"><span>{t('Parcourir','تصفّح','Browse')}</span>{categories.filter(category=>category.parentSlug===null).sort((a,b)=>a.sortOrder-b.sortOrder).slice(0,5).map(category=><Link key={category.slug} to={`/shop?category=${encodeURIComponent(category.slug)}`} onClick={onClose}>{category.name}<ArrowUpRight size={14} aria-hidden="true"/></Link>)}</div>}

          {normalized.length>=2&&<>
            {categoryMatches.length>0&&<div className="cdj-search-category-list"><span>{t('Catégories','الفئات','Categories')}</span>{categoryMatches.map(category=><Link key={category.slug} to={`/shop?category=${encodeURIComponent(category.slug)}`} onClick={onClose}>{category.name}<ArrowUpRight size={14} aria-hidden="true"/></Link>)}</div>}
            {loading&&<div className="cdj-search-feedback" role="status"><LoaderCircle size={17} className="cdj-search-spinner"/>{t('Recherche…','جارٍ البحث…','Searching…')}</div>}
            {result.error&&!loading&&<div className="cdj-search-feedback cdj-search-error" role="status"><span>{result.error.status===404?t('Aucun article trouvé.','لم يتم العثور على منتجات.','No products found.'):t('Recherche indisponible.','البحث غير متاح.','Search is unavailable.')}</span><button type="button" onClick={result.reload}>{t('Réessayer','إعادة المحاولة','Try again')}</button></div>}
            {!loading&&!result.error&&hasProducts&&<div className="cdj-search-product-list"><span className="cdj-search-section-label">{t('Articles','المنتجات','Products')}</span>{result.data!.items.map(product=><SearchResult key={product.id} product={product} locale={locale} onClose={onClose}/>)}</div>}
            {showEmpty&&<p className="cdj-search-feedback">{t('Aucun résultat. Essayez une autre recherche.','لا توجد نتائج. جرّب بحثًا آخر.','No results. Try another search.')}</p>}
            {!loading&&!result.error&&(hasProducts||categoryMatches.length>0)&&<Link className="cdj-search-all" to={`/shop?q=${encodeURIComponent(normalized)}`} onClick={onClose}>{t('Voir tous les résultats','عرض كل النتائج','View all results')}<SearchArrow size={16} aria-hidden="true"/></Link>}
          </>}
        </div>
      </div>
    </section>
  </div>;
}


import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams, useParams } from 'react-router-dom';
import { Heart, Share2, ShoppingBag, ArrowLeft, ArrowRight, SlidersHorizontal, Search, X, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocale } from '../../ui/preferences';
import { useResource, ApiError } from '../../api/client';
import { useShop } from '../../ui/shop';
import { hostedPublicPreview } from '../admin/pilot-mode';
import type { PublicProduct, Category, PublicPage } from '../../api/types';
import { collectOptionGroups, galleryIndex, nextOptionFilters, parseOptionFilters, startingVariant, normalizePriceFilter } from './discovery';
import './catalog.css';

const copy = (t: (fr: string, ar: string, en: string) => string, fr: string, ar: string, en: string) => t(fr, ar, en);
const money = (value: string, locale: string) => `${new Intl.NumberFormat(locale === 'ar' ? 'ar-DZ' : locale === 'en' ? 'en-DZ' : 'fr-DZ', { maximumFractionDigits: 2 }).format(Number(value))} DA`;
const errorText = (error: ApiError | null, t: (fr: string, ar: string, en: string) => string) => error?.status === 404
  ? copy(t, 'Ce produit est introuvable.', 'هذا المنتج غير موجود.', 'This product could not be found.')
  : copy(t, 'Le catalogue est momentanément indisponible.', 'الكتالوج غير متاح حالياً.', 'The catalogue is temporarily unavailable.');

export function ProductCard({ product }: { product: PublicProduct }) {
  const { locale, t } = useLocale();
  const { saved, toggleFavorite, sessionLoading } = useShop();
  const prices = product.variants.map(v => Number(v.sell_price_dzd)).filter(Number.isFinite);
  const fromPrice = prices.length ? Math.min(...prices) : null;
  const sale = product.variants.some(v => v.on_sale);
  const available = product.variants.some(v => v.availability.in_stock);
  const images = [...product.images].sort((a, b) => a.sort_order - b.sort_order);
  const image = images[0];
  const secondImage = images[1];
  const favorite = saved.includes(product.id);
  const initialVariant=startingVariant(product.variants);
  const productLink=`/product/${encodeURIComponent(product.slug)}${initialVariant?`?variant=${encodeURIComponent(initialVariant.id)}`:''}`;
  return <article className="catalog-card" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
    <Link className={`catalog-card-photo${secondImage?' has-secondary':''}`} to={productLink} aria-label={product.name}>
      {image ? <img className="catalog-card-image primary-image" src={image.url} alt={image.alt_text || product.name} loading="lazy" /> : <span className="catalog-photo-empty" aria-hidden="true" />}
      {secondImage && <img className="catalog-card-image secondary-image" src={secondImage.url} alt={secondImage.alt_text || product.name} loading="lazy" aria-hidden="true" />}
      {sale && <span className="catalog-sale">{t('Promotion','عرض','Sale')}</span>}
      <span className="catalog-card-quick">{t('Voir le produit','عرض المنتج','View product')} <ArrowRight size={14}/></span>
    </Link>
    {<button disabled={sessionLoading} className={`catalog-favorite${favorite ? ' is-saved' : ''}`} aria-pressed={favorite} aria-label={favorite ? copy(t, 'Retirer des favoris', 'إزالة من المفضلة', 'Remove from favorites') : copy(t, 'Ajouter aux favoris', 'أضف إلى المفضلة', 'Add to favorites')} onClick={() => void toggleFavorite(product.id)}><Heart size={18} fill={favorite ? 'currentColor' : 'none'} /></button>}
    <div className="catalog-card-copy">
      <p className="catalog-card-category">{product.categories[0]?.name ?? ''}</p>
      <Link to={productLink} className="catalog-card-name">{product.name}</Link>
      <div className="catalog-card-price"><strong>{prices.some(price=>price!==prices[0])&&<small>{t("À partir de","ابتداءً من","From")} </small>}{fromPrice===null?"—":money(String(fromPrice),locale)}</strong></div>
      {!available && <span className="catalog-stock-muted">{t("Épuisé","غير متوفر","Out of stock")}</span>}
    </div>
  </article>;
}

function CategoryBranch({category,categories,active,onChoose}:{category:Category;categories:Category[];active:string|null;onChoose:(slug:string)=>void}) {
  const children=categories.filter(item=>item.parentSlug===category.slug).sort((a,b)=>a.sortOrder-b.sortOrder||a.name.localeCompare(b.name));
  return <div className="catalog-category-branch"><button type="button" className={`catalog-category${active===category.slug?' active':''}`} aria-pressed={active===category.slug} onClick={()=>onChoose(category.slug)}>{category.name}</button>{children.length>0&&<div className="catalog-category-children">{children.map(child=><CategoryBranch key={child.slug} category={child} categories={categories} active={active} onChoose={onChoose}/>)}</div>}</div>;
}

export function CataloguePage() {
  const {locale,t}=useLocale();
  const [params,setParams]=useSearchParams();
  const [draft,setDraft]=useState(params.get('q')??'');
  const [minPrice,setMinPrice]=useState(params.get('minPrice')??'');
  const [maxPrice,setMaxPrice]=useState(params.get('maxPrice')??'');
  const [filterOpen,setFilterOpen]=useState(false);
  const filterPanel=useRef<HTMLDialogElement>(null);
  const filterButton=useRef<HTMLButtonElement>(null);
  const previousFocus=useRef<HTMLElement|null>(null);
  const limit=24;
  const rawOffset=Number(params.get('offset')??0);
  const offset=Number.isInteger(rawOffset)?Math.min(10000,Math.max(0,rawOffset)):0;
  const requestedSort=params.get('sort')??'newest';
  const sort=(['name','price_asc','price_desc','newest'].includes(requestedSort)?requestedSort:'newest') as 'name'|'price_asc'|'price_desc'|'newest';
  const query=new URLSearchParams({locale,limit:String(limit),offset:String(offset),sort});
  for(const key of ['q','category','sale','available','minPrice','maxPrice','options']){const value=params.get(key);if(value!==null)query.set(key,value);}
  const {data,loading,error,reload}=useResource<PublicPage>(`/catalog/products?${query.toString()}`);
  const rawOptions=params.get('options');
  const parsedOptions=parseOptionFilters(rawOptions);
  const selectedOptions=parsedOptions??[];
  const optionGroups=collectOptionGroups(data?.items??[],selectedOptions);
  const {data:categories,loading:categoryLoading,error:categoryError}=useResource<Category[]>(`/catalog/categories?locale=${locale}`);
  const categoryRows=categories??[];
  const roots=categoryRows.filter(category=>!category.parentSlug||!categoryRows.some(parent=>parent.slug===category.parentSlug)).sort((a,b)=>a.sortOrder-b.sortOrder||a.name.localeCompare(b.name));
  const activeCategory=params.get('category');
  const activeCategoryName=categoryRows.find(c=>c.slug===activeCategory)?.name;
  const normalizedMin=normalizePriceFilter(minPrice),normalizedMax=normalizePriceFilter(maxPrice);
  const priceInvalid=normalizedMin===null||normalizedMax===null||Boolean(normalizedMin&&normalizedMax&&Number(normalizedMin)>Number(normalizedMax));
  const update=(key:string,value:string|null)=>{const next=new URLSearchParams(params);if(value)next.set(key,value);else next.delete(key);if(key!=='offset')next.delete('offset');setParams(next);};
  const updateOption=(type:string,code:string|null)=>{const next=nextOptionFilters(selectedOptions,type,code);if(next!==null)update('options',next==='[]'?null:next);};
  const applySearch=(event:FormEvent)=>{event.preventDefault();update('q',draft.trim()||null);};
  const applyPrice=(event:FormEvent)=>{event.preventDefault();if(priceInvalid)return;const next=new URLSearchParams(params);if(normalizedMin)next.set('minPrice',normalizedMin);else next.delete('minPrice');if(normalizedMax)next.set('maxPrice',normalizedMax);else next.delete('maxPrice');next.delete('offset');setParams(next);setFilterOpen(false);};
  const clearFilters=()=>{setDraft('');setMinPrice('');setMaxPrice('');setParams(new URLSearchParams());setFilterOpen(false);};
  const closeFilters=()=>{setFilterOpen(false);requestAnimationFrame(()=>filterButton.current?.focus());};
  useEffect(()=>{setDraft(params.get('q')??'');setMinPrice(params.get('minPrice')??'');setMaxPrice(params.get('maxPrice')??'');},[params]);
  useEffect(()=>{if(!filterOpen)return;previousFocus.current=document.activeElement instanceof HTMLElement?document.activeElement:null;const oldOverflow=document.body.style.overflow;document.body.style.overflow='hidden';if(filterPanel.current&&!filterPanel.current.open)filterPanel.current.showModal();return()=>{if(filterPanel.current?.open)filterPanel.current.close();document.body.style.overflow=oldOverflow;previousFocus.current?.focus();};},[filterOpen]);
  const chipItems:[string,string][]=[];
  if(params.get('q'))chipItems.push(['q',`“${params.get('q')}”`]);
  if(activeCategory)chipItems.push(['category',activeCategoryName??activeCategory]);
  if(params.get('available'))chipItems.push(['available',params.get('available')==='true'?t('En stock','متوفر','In stock'):t('Épuisé','غير متوفر','Out of stock')]);
  if(params.get('sale'))chipItems.push(['sale',params.get('sale')==='true'?t('Promotions','تخفيضات','Sale'):t('Hors promotion','دون تخفيض','Not on sale')]);
  if(parsedOptions===null)chipItems.push(['options',t('Filtres invalides','مرشحات غير صالحة','Invalid filters')]);
  if(params.get('minPrice')||params.get('maxPrice'))chipItems.push(['price',params.get('minPrice')&&params.get('maxPrice')?`${params.get('minPrice')}–${params.get('maxPrice')} DA`:params.get('minPrice')?`≥ ${params.get('minPrice')} DA`:`≤ ${params.get('maxPrice')} DA`]);
  for(const option of selectedOptions)chipItems.push([`option:${option.type}`,optionGroups.find(group=>group.type===option.type)?.values.find(value=>value.code===option.code)?.label??option.code]);
  const removeChip=(key:string)=>{if(key.startsWith('option:')){updateOption(key.slice(7),null);return;}if(key==='price'){const next=new URLSearchParams(params);next.delete('minPrice');next.delete('maxPrice');next.delete('offset');setParams(next);return;}update(key,null);};
  return <section className="catalog-page" dir={locale==='ar'?'rtl':'ltr'}>
    <header className="catalog-hero section-wrap"><h1>{activeCategoryName??t("La collection","المجموعة","The collection")}</h1></header>
    <section className="catalog-results section-wrap">
      <div className="catalog-toolbar">
        <form className="catalog-search" onSubmit={applySearch}><label className="sr-only" htmlFor="catalog-query">{t('Rechercher','بحث','Search')}</label><input id="catalog-query" value={draft} onChange={event=>setDraft(event.target.value)} maxLength={120} placeholder={t('Rechercher un article','ابحث عن منتج','Search products')}/><button type="submit" aria-label={t('Rechercher','بحث','Search')}><Search size={17}/></button></form>
        <div className="catalog-toolbar-actions"><span className="catalog-count">{loading?t('Chargement…','جار التحميل…','Loading…'):data?`${data.page.total} ${t('articles','منتجات','items')}`:''}</span><button ref={filterButton} type="button" className="catalog-filter-trigger" aria-haspopup="dialog" aria-expanded={filterOpen} onClick={()=>setFilterOpen(true)}><SlidersHorizontal size={16}/>{t('Filtrer','تصفية','Filter')}{chipItems.length>0&&<span className="catalog-filter-number">{chipItems.length}</span>}</button><label className="catalog-sort">{t('Trier','ترتيب','Sort')}<select value={sort} onChange={event=>update('sort',event.target.value)}><option value="newest">{t('Nouveautés','الأحدث','Newest')}</option><option value="name">{t('Nom','الاسم','Name')}</option><option value="price_asc">{t('Prix croissant','السعر تصاعدياً','Price: low to high')}</option><option value="price_desc">{t('Prix décroissant','السعر تنازلياً','Price: high to low')}</option></select><ChevronDown size={14}/></label></div>
      </div>
      {chipItems.length>0&&<div className="catalog-chips" aria-label={t('Filtres actifs','الفلاتر النشطة','Active filters')}>{chipItems.map(([key,label])=><button key={key} type="button" className="catalog-chip" onClick={()=>removeChip(key)}>{label}<X size={13}/></button>)}<button type="button" className="catalog-clear" onClick={clearFilters}>{t('Tout effacer','مسح الكل','Clear all')}</button></div>}
      {loading&&<div className="catalog-grid catalog-loading-grid" aria-label={t('Chargement','جار التحميل','Loading')}>{Array.from({length:8},(_,i)=><div key={i} className="catalog-skeleton"/>)}</div>}
      {error&&<div className="state-box catalog-state"><p>{errorText(error,t)}</p><button className="button secondary" onClick={reload}>{t('Réessayer','حاول مجدداً','Try again')}</button></div>}
      {!loading&&!error&&data?.items.length===0&&<div className="state-box catalog-state"><h2>{t('Aucun article trouvé','لم يتم العثور على منتجات','No products found')}</h2>{data.page.total>0&&offset>0?<button className="button secondary" onClick={()=>update('offset',null)}>{t('Revenir à la première page','العودة إلى الصفحة الأولى','Back to first page')}</button>:<><p>{t('Essayez une autre recherche ou retirez quelques filtres.','جرّب بحثاً آخر أو أزل بعض الفلاتر.','Try another search or clear a few filters.')}</p><button className="button secondary" onClick={clearFilters}>{t('Voir toute la collection','عرض المجموعة كاملة','View all products')}</button></>}</div>}
      {!!data?.items.length&&<><div className="catalog-grid">{data.items.map(product=><ProductCard key={product.id} product={product}/>)}</div><nav className="catalog-pagination" aria-label={t('Pagination','التنقل بين الصفحات','Pagination')}><button className="button secondary" disabled={!offset} onClick={()=>update('offset',String(Math.max(0,offset-limit)))}>{locale==='ar'?<ArrowRight size={16}/>:<ArrowLeft size={16}/>} {t('Précédent','السابق','Previous')}</button><span>{offset+1}–{Math.min(offset+limit,data.page.total)} / {data.page.total}</span><button className="button secondary" disabled={!data.page.hasMore||data.page.nextOffset===null} onClick={()=>{if(data.page.nextOffset!==null)update('offset',String(data.page.nextOffset));}}>{t('Suivant','التالي','Next')} {locale==='ar'?<ArrowLeft size={16}/>:<ArrowRight size={16}/>}</button></nav></>}
    </section>
    <dialog ref={filterPanel} aria-labelledby="catalog-filter-title" className="store-drawer store-drawer-end catalog-filter-drawer" onCancel={event=>{event.preventDefault();closeFilters();}} onClick={event=>{if(event.target===event.currentTarget)closeFilters();}}><div className="store-drawer-inner"><div className="catalog-drawer-head"><h2 id="catalog-filter-title">{t('Filtres','عوامل التصفية','Filters')}</h2><button type="button" className="catalog-drawer-close" onClick={closeFilters} aria-label={t('Fermer','إغلاق','Close')}><X size={19}/></button></div>
      <div className="catalog-drawer-scroll"><section className="catalog-drawer-section"><h3>{t('Catégories','الفئات','Categories')}</h3>{categoryLoading?<p className="catalog-small-muted">{t('Chargement des catégories…','جار تحميل الفئات…','Loading categories…')}</p>:categoryError?<p className="catalog-small-muted">{t('Catégories momentanément indisponibles.','الفئات غير متاحة حالياً.','Categories are temporarily unavailable.')}</p>:<><button type="button" className={`catalog-category${!activeCategory?' active':''}`} aria-pressed={!activeCategory} onClick={()=>{update('category',null);closeFilters();}}>{t('Toutes les catégories','كل الفئات','All categories')}</button>{roots.map(category=><CategoryBranch key={category.slug} category={category} categories={categoryRows} active={activeCategory} onChoose={slug=>{update('category',slug);closeFilters();}}/>)}</>}</section>
        <section className="catalog-drawer-section"><h3>{t('Disponibilité','التوفر','Availability')}</h3><div className="catalog-choice-group">{[[null,t('Tous','الكل','All')],['true',t('En stock','متوفر','In stock')],['false',t('Épuisé','غير متوفر','Out of stock')]].map(([value,label])=><button key={value??'all'} type="button" aria-pressed={params.get('available')===value} onClick={()=>update('available',value)}>{label}</button>)}</div></section>
        <section className="catalog-drawer-section"><h3>{t('Offres','العروض','Offers')}</h3><div className="catalog-choice-group">{[[null,t('Tous','الكل','All')],['true',t('En promotion','تخفيضات','On sale')],['false',t('Hors promotion','دون تخفيض','Not on sale')]].map(([value,label])=><button key={value??'all'} type="button" aria-pressed={params.get('sale')===value} onClick={()=>update('sale',value)}>{label}</button>)}</div></section>
        {optionGroups.length>0&&<section className="catalog-drawer-section"><h3>{t('Options de cette page','خيارات هذه الصفحة','Options on this page')}</h3>{optionGroups.map(group=><fieldset className="catalog-facet" key={group.type}><legend>{group.type}</legend><div className="catalog-choice-group"><button type="button" aria-pressed={!selectedOptions.some(option=>option.type===group.type)} onClick={()=>updateOption(group.type,null)}>{t('Tous','الكل','All')}</button>{group.values.map(option=><button type="button" key={option.code} aria-pressed={selectedOptions.some(value=>value.type===group.type&&value.code===option.code)} disabled={nextOptionFilters(selectedOptions,group.type,option.code)===null} onClick={()=>updateOption(group.type,option.code)}>{option.label}</button>)}</div></fieldset>)}</section>}
        <form className="catalog-drawer-section catalog-price-filter" onSubmit={applyPrice}><h3>{t('Prix (DA)','السعر (دج)','Price (DA)')}</h3><div><label>{t('De','من','From')}<input type="number" min="0" max="999999999.99" step="0.01" value={minPrice} onChange={event=>setMinPrice(event.target.value)}/></label><label>{t('À','إلى','To')}<input type="number" min="0" max="999999999.99" step="0.01" value={maxPrice} onChange={event=>setMaxPrice(event.target.value)}/></label></div>{priceInvalid&&<p className="catalog-small-muted" role="alert">{t('Vérifiez la plage de prix.','تحقق من نطاق السعر.','Check the price range.')}</p>}<button type="submit" className="button secondary" disabled={priceInvalid}>{t('Appliquer le prix','تطبيق السعر','Apply price')}</button></form>
      </div><div className="catalog-drawer-footer"><button type="button" className="button secondary" onClick={clearFilters}>{t('Tout effacer','مسح الكل','Clear all')}</button><button type="button" className="button primary" onClick={closeFilters}>{t('Afficher','عرض','Show')} {data?`(${data.page.total})`:''}</button></div>
    </div></dialog>
  </section>;
}

export function ProductPage() {
  const { slug = '' } = useParams();
  const [productParams,setProductParams]=useSearchParams();
  const { locale, t } = useLocale();
  const { saved, toggleFavorite, add, buy, sessionLoading } = useShop();
  const { data, loading, error, reload } = useResource<PublicPage>(slug ? `/catalog/products/${encodeURIComponent(slug)}?locale=${locale}` : null);
  const product = data?.items[0];
  const selectedId=productParams.get('variant');
  const requestedVariantMissing=Boolean(product&&selectedId&&!product.variants.some(v=>v.id===selectedId));
  const [selectedImage, setSelectedImage] = useState(0);
  const variant = product?.variants.find(v => v.id === selectedId) ?? product?.variants[0];
  const sortedImages = useMemo(() => [...(product?.images ?? [])].sort((a, b) => a.sort_order - b.sort_order), [product]);
  const activeImage = galleryIndex(selectedImage,0,sortedImages.length);
  const currentImage = sortedImages[activeImage];
  const stepImage = (delta:number) => setSelectedImage(index=>galleryIndex(index,delta,sortedImages.length));
  const optionTypes = useMemo(() => [...new Set(product?.variants.flatMap(v => v.options.map(o => o.type)) ?? [])], [product]);
  const resolvedVariant=variant;
  const [quantity,setQuantity]=useState(1);
  useEffect(()=>{setSelectedImage(0);},[slug]);
  useEffect(()=>{setQuantity(1);},[slug,selectedId]);
  const chooseOption=(type:string,code:string)=>{
    const candidates=product?.variants.filter(v=>v.options.some(o=>o.type===type&&o.code===code))??[];
    const compatible=candidates.find(v=>variant?.options.filter(o=>o.type!==type).every(o=>v.options.some(n=>n.type===o.type&&n.code===o.code)));
    const selected=compatible??candidates.find(v=>v.availability.in_stock)??candidates[0];
    if(selected){const next=new URLSearchParams(productParams);next.set('variant',selected.id);setProductParams(next,{replace:true});setQuantity(1);}
  };
  const maximum=Math.floor(Number(resolvedVariant?.availability.total_quantity??0));
  const selectedQuantity=Math.min(quantity,Math.max(1,maximum));
  const line=resolvedVariant&&product&&maximum>=1&&!requestedVariantMissing?{productId:product.id,variantId:resolvedVariant.id,slug:product.slug,name:product.name,variantLabel:resolvedVariant.options.map(o=>o.label).join(' · ')||t('Standard','قياسي','Standard'),image:currentImage?.url,priceDzd:resolvedVariant.sell_price_dzd,quantity:selectedQuantity,stock:resolvedVariant.availability.total_quantity}:null;
  const share = async () => { const url = window.location.href; try { if (navigator.share) await navigator.share({ title: product?.name, url }); else await navigator.clipboard.writeText(url); } catch { /* A dismissed native share sheet is not an error state. */ } };
  if (loading) return <section className="section-wrap catalog-product-loading" dir={locale === 'ar' ? 'rtl' : 'ltr'}><div className="catalog-skeleton product-skeleton"/><div className="catalog-skeleton product-skeleton-copy"/></section>;
  if (error || !product || !resolvedVariant) return <section className="section-wrap catalog-state" dir={locale === 'ar' ? 'rtl' : 'ltr'}><div className="state-box"><h1>{errorText(error, t)}</h1><button className="button secondary" onClick={reload}>{copy(t, 'Réessayer', 'حاول مجدداً', 'Try again')}</button><Link className="button" to="/shop">{copy(t, 'Retour à la collection', 'العودة إلى المجموعة', 'Back to the collection')}</Link></div></section>;
  const favorite = saved.includes(product.id);
  return <section className="catalog-product section-wrap" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
    <Link to="/shop" className="catalog-back">{locale === 'ar' ? <ArrowRight size={16}/> : <ArrowLeft size={16}/>} {copy(t, 'Boutique', 'المتجر', 'Shop')}</Link>
    <div className="catalog-product-layout">
      <div className="catalog-gallery"><div className="catalog-main-photo">{currentImage ? <img key={`${currentImage.url}-${activeImage}`} src={currentImage.url} alt={currentImage.alt_text || product.name}/> : <span className="catalog-photo-empty"/>}{resolvedVariant.on_sale && <span className="catalog-sale">{copy(t, 'Promotion', 'تخفيض', 'Sale')}</span>}{sortedImages.length>1&&<><button type="button" className="catalog-gallery-control previous" aria-label={t('Image précédente','الصورة السابقة','Previous image')} onClick={()=>stepImage(-1)}>{locale==='ar'?<ChevronRight size={20}/>:<ChevronLeft size={20}/>}</button><button type="button" className="catalog-gallery-control next" aria-label={t('Image suivante','الصورة التالية','Next image')} onClick={()=>stepImage(1)}>{locale==='ar'?<ChevronLeft size={20}/>:<ChevronRight size={20}/>}</button><span className="catalog-gallery-count" aria-live="polite">{activeImage+1} / {sortedImages.length}</span></>}</div>
        {sortedImages.length > 1 && <div className="catalog-thumbs">{sortedImages.map((image, i) => <button key={`${image.url}-${i}`} type="button" aria-label={`${product.name} ${i + 1}`} aria-pressed={i===activeImage} className={i === activeImage ? 'active' : ''} onClick={() => setSelectedImage(i)}><img src={image.url} alt="" loading="lazy"/></button>)}</div>}</div>
      <div className="catalog-product-info"><p className="eyebrow">{product.categories.map(c => c.name).join(' · ')}</p><h1>{product.name}</h1><div className="catalog-detail-price"><strong>{money(resolvedVariant.sell_price_dzd, locale)}</strong>{resolvedVariant.on_sale && <del>{money(resolvedVariant.base_sell_price_dzd, locale)}</del>}</div>
        {product.description && <p className="catalog-description">{product.description}</p>}
        {requestedVariantMissing&&<div className="catalog-missing-variant"><p className="catalog-small-muted" role="status">{t('La variante recherchée n’est plus disponible.','الخيار المطلوب لم يعد متاحاً.','The requested variant is no longer available.')}</p><button type="button" className="button secondary" onClick={()=>{const next=new URLSearchParams(productParams);next.set('variant',resolvedVariant.id);setProductParams(next,{replace:true});}}>{t('Choisir cette variante','اختر هذا الخيار','Choose this variant')}</button></div>}
        {optionTypes.map(type => { const options = [...new Map(product.variants.flatMap(v => v.options.filter(o => o.type === type).map(o => [o.code, o] as const))).values()]; return <fieldset className="catalog-options" key={type}><legend>{type}</legend><div>{options.map(option => {const active=resolvedVariant.options.some(o => o.type === type && o.code === option.code);return <button key={option.code} type="button" aria-pressed={active} className={`catalog-option${active ? ' selected' : ''}`} onClick={() => chooseOption(type, option.code)}>{option.label}</button>;})}</div></fieldset>; })}
        {optionTypes.length>0&&<span className="sr-only" aria-live="polite">{resolvedVariant.options.map(option=>option.label).join(' · ')}</span>}
        <p className={`catalog-stock ${resolvedVariant.availability.in_stock ? 'available' : 'unavailable'}`}>{resolvedVariant.availability.in_stock ? `${copy(t, 'En stock', 'متوفر', 'In stock')} · ${resolvedVariant.availability.total_quantity}` : copy(t, 'Indisponible', 'غير متوفر', 'Unavailable')}</p>
        <label className="catalog-qty">{t('Quantité','الكمية','Quantity')}<input type="number" min="1" max={Math.max(1,maximum)} value={selectedQuantity} disabled={maximum<1} onChange={e=>{const n=Number(e.target.value);if(Number.isSafeInteger(n)&&n>=1)setQuantity(Math.min(n,Math.max(1,maximum)));}}/></label><div className="catalog-actions"><button className="button primary" disabled={!resolvedVariant.availability.in_stock||!line} onClick={() => line && add(line)}><ShoppingBag size={17}/>{copy(t, 'Ajouter au panier', 'أضف إلى السلة', 'Add to cart')}</button><button className="button secondary" disabled={!resolvedVariant.availability.in_stock||!line} onClick={() => { if (line) buy(line); }}>{hostedPublicPreview?t('Calculer le total','حساب الإجمالي','Review total'):copy(t,'Acheter maintenant','شراء الآن','Buy now')}</button></div>
        <div className="catalog-product-tools">{<button disabled={sessionLoading} onClick={() => void toggleFavorite(product.id)}><Heart size={17} fill={favorite ? 'currentColor' : 'none'}/>{favorite ? copy(t, 'Enregistré', 'تم الحفظ', 'Saved') : copy(t, 'Ajouter aux favoris', 'أضف إلى المفضلة', 'Save to favorites')}</button>}<a href={'https://wa.me/?text='+encodeURIComponent(product.name+' '+window.location.origin+'/product/'+encodeURIComponent(product.slug))} target="_blank" rel="noopener noreferrer"><Share2 size={17}/>{t('Partager sur WhatsApp','مشاركة عبر واتساب','Share on WhatsApp')}</a><button onClick={() => void share()}><Share2 size={17}/>{copy(t, 'Partager le produit', 'مشاركة المنتج', 'Share product')}</button></div>
      </div>
    </div>
  </section>;
}



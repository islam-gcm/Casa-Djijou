import {Link} from 'react-router-dom';
import {Heart,ArrowRight} from 'lucide-react';
import {useLocale} from '../../ui/preferences';
import {useShop} from '../../ui/shop';
import type {PublicProduct} from '../../api/types';
import {startingVariant} from './discovery';
import './catalog.css';
const copy = (t: (fr: string, ar: string, en: string) => string, fr: string, ar: string, en: string) => t(fr, ar, en);
const money = (value: string, locale: string) => `${new Intl.NumberFormat(locale === 'ar' ? 'ar-DZ' : locale === 'en' ? 'en-DZ' : 'fr-DZ', { maximumFractionDigits: 2 }).format(Number(value))} DA`;

export function ProductCard({ product }: { product: PublicProduct }) {
  const { locale, t } = useLocale();
  const { saved, toggleFavorite, sessionLoading } = useShop();
  const prices = product.variants.map(v => Number(v.sell_price_dzd)).filter(Number.isFinite);
  const fromPrice = prices.length ? Math.min(...prices) : null;
  const sale = product.variants.some(v => v.on_sale && Number(v.sale_discount_dzd)>0);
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

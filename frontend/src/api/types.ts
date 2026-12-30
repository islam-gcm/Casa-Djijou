export type Locale='fr'|'ar'|'en';
export type Category={slug:string;name:string;parentSlug:string|null;sortOrder:number};
export type PublicVariant={
  id:string;options:{type:string;label:string;code:string}[];
  sell_price_dzd:string;base_sell_price_dzd:string;sale_discount_dzd:string;on_sale:boolean;
  availability:{in_stock:boolean;total_quantity:string};observed_at:string;
};
export type PublicProduct={
  id:string;slug:string;locale:Locale;name:string;description:string|null;
  categories:{slug:string;name:string}[];
  images:{url:string;alt_text:string|null;sort_order:number}[];
  variants:PublicVariant[];
};
export type Page={limit:number;offset:number;total:number;hasMore:boolean;nextOffset:number|null};
export type PublicPage={items:PublicProduct[];page:Page};
export type CartLine={
  productId:string;variantId:string;slug:string;name:string;variantLabel:string;
  image?:string;priceDzd:string;quantity:number;stock:string;
};
export type WishlistItem={productId:string;slug:string|null;listed:boolean;addedAt:string};
export type CustomerSession={id:string;email:string};

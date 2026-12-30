export type CatalogLocale = "fr" | "ar" | "en";

export type PublishedCatalogMetadata = {
  id: string;
  store_id: string;
  slug: string;
  locale: CatalogLocale;
  name: string;
  description: string | null;
  categories: Array<{ slug: string; name: string }>;
  images: Array<{ url: string; alt_text: string | null; sort_order: number }>;
  variants: Array<{
    id: string;
    source_store_id: string;
    source_product_id: string;
    source_barcode: string;
    active: boolean;
    options: Array<{ type: string; label: string; code: string }>;
  }>;
};

export type CatalogItem = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  categories: Array<{ slug: string; name: string }>;
  images: Array<{ url: string; alt_text: string | null; sort_order: number }>;
  variants: Array<{
    id: string;
    source_product_id: string;
    barcode: string;
    sell_price_dzd: string;
    base_sell_price_dzd?:string;
    sale_discount_dzd?:string;
    on_sale?:boolean;
    availability: { in_stock: boolean; total_quantity: string; observed_at: string };
    options: Array<{ type: string; label: string; code: string }>;
  }>;
};

export type CatalogRepository = {
  readPublishedCatalog(storeId: string, locale: CatalogLocale): Promise<
    | { status: "available"; items: PublishedCatalogMetadata[] }
    | { status: "unavailable" }
  >;
};

export type CatalogReadResult =
  | { status: "available"; observed_at: string; items: CatalogItem[] }
  | {
      status: "unavailable";
      code: "CATALOG_UNAVAILABLE" | "SOURCE_NOT_CONFIGURED" | "SOURCE_UNAVAILABLE" | "SOURCE_MAPPING_MISSING";
    };

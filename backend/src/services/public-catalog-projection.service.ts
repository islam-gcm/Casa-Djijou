import type { CatalogReadResult } from "../models/catalog/catalog.model.js";

type AvailableCatalog = Extract<CatalogReadResult, { status: "available" }>;

/** Public storefront DTO. Internal source identity is necessary for barcode
 * resolution, but must not be included in a public response. Explicitly project
 * nested fields as well so adding operational metadata to the reader cannot
 * accidentally turn it into public API data. */
export const projectPublicCatalog = (catalog: AvailableCatalog) => ({
  status: catalog.status,
  observed_at: catalog.observed_at,
  items: catalog.items.map((product) => ({
    id: product.id,
    slug: product.slug,
    name: product.name,
    description: product.description,
    categories: product.categories.map(({ slug, name }) => ({ slug, name })),
    images: product.images.map(({ url, alt_text, sort_order }) => ({ url, alt_text, sort_order })),
    variants: product.variants.map((variant) => ({
      id: variant.id,
      sell_price_dzd: variant.sell_price_dzd,
      ...(variant.base_sell_price_dzd === undefined ? {} : { base_sell_price_dzd: variant.base_sell_price_dzd }),
      ...(variant.sale_discount_dzd === undefined ? {} : { sale_discount_dzd: variant.sale_discount_dzd }),
      ...(variant.on_sale === undefined ? {} : { on_sale: variant.on_sale }),
      availability: {
        in_stock: variant.availability.in_stock,
        total_quantity: variant.availability.total_quantity,
        observed_at: variant.availability.observed_at,
      },
      options: variant.options.map(({ type, label, code }) => ({ type, label, code })),
    })),
  })),
});

export type PublicCatalog = ReturnType<typeof projectPublicCatalog>;

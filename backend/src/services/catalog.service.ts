import type { CatalogLocale, CatalogReadResult, CatalogRepository, CatalogItem } from "../models/catalog/catalog.model.js";
import type { CatalogSourceResult, TrackihaVariant } from "../models/catalog/trackiha-source.model.js";

/**
 * Combines published commerce metadata with authoritative source variant reads.
 * This is a read-only contract with no mutation operations. It is not registered
 * as a public route until source connectivity, content rules, and the catalog
 * publication workflow are ready. Option writes must remain disabled until a
 * transaction synchronizes product_variants.option_signature.
 */
export const readPublishedCatalog = async (
  repository: CatalogRepository,
  source: CatalogSourceResult,
  storeId: string,
  locale: CatalogLocale,
): Promise<CatalogReadResult> => {
  if (source.status === "unavailable") return source;

  let metadata: Awaited<ReturnType<CatalogRepository["readPublishedCatalog"]>>;
  try {
    metadata = await repository.readPublishedCatalog(storeId, locale);
  } catch {
    return { status: "unavailable", code: "CATALOG_UNAVAILABLE" };
  }
  if (metadata.status === "unavailable") return { status: "unavailable", code: "CATALOG_UNAVAILABLE" };

  const sourceByBarcode = new Map<string, TrackihaVariant>();
  for (const variant of source.items) {
    if (variant.source.store_id.toLowerCase() !== storeId.toLowerCase()) {
      return { status: "unavailable", code: "SOURCE_UNAVAILABLE" };
    }
    if (!variant.barcode.trim() || sourceByBarcode.has(variant.barcode)) {
      return { status: "unavailable", code: "SOURCE_UNAVAILABLE" };
    }
    sourceByBarcode.set(variant.barcode, variant);
  }

  const items: CatalogItem[] = [];
  for (const product of metadata.items) {
    if (product.store_id.toLowerCase() !== storeId.toLowerCase()) {
      return { status: "unavailable", code: "CATALOG_UNAVAILABLE" };
    }
    // The repository must select exactly the requested locale. No fallback is
    // applied; absent/invalid localized content fails closed.
    if (product.locale !== locale || !product.name.trim()) {
      return { status: "unavailable", code: "CATALOG_UNAVAILABLE" };
    }

    const variants: CatalogItem["variants"] = [];
    for (const variant of product.variants) {
      if (!variant.active) continue;
      if (variant.source_store_id.toLowerCase() !== storeId.toLowerCase()) {
        return { status: "unavailable", code: "SOURCE_MAPPING_MISSING" };
      }
      // Match the permanent barcode, then verify the stored product ID.
      // Never let a mismatched barcode silently switch stock or price.
      const sourceVariant = sourceByBarcode.get(variant.source_barcode);
      if (!sourceVariant || sourceVariant.source.product_id.toLowerCase() !== variant.source_product_id.toLowerCase()) {
        return { status: "unavailable", code: "SOURCE_MAPPING_MISSING" };
      }
      variants.push({
        id: variant.id,
        source_product_id: sourceVariant.source.product_id,
        barcode: sourceVariant.barcode,
        sell_price_dzd: sourceVariant.sell_price_dzd,
        ...(sourceVariant.base_sell_price_dzd!==undefined?{base_sell_price_dzd:sourceVariant.base_sell_price_dzd}:{}),
        ...(sourceVariant.sale_discount_dzd!==undefined?{sale_discount_dzd:sourceVariant.sale_discount_dzd}:{}),
        ...(sourceVariant.on_sale!==undefined?{on_sale:sourceVariant.on_sale}:{}),
        availability: sourceVariant.availability,
        options: variant.options.map((option) => ({
          type: option.type,
          label: option.label,
          code: option.code,
        })),
      });
    }

    if (variants.length === 0) continue;
    items.push({
      id: product.id,
      slug: product.slug,
      name: product.name,
      description: product.description,
      categories: product.categories.map((category) => ({ slug: category.slug, name: category.name })),
      images: product.images
        .map((image) => ({ url: image.url, alt_text: image.alt_text, sort_order: image.sort_order }))
        .sort((a, b) => a.sort_order - b.sort_order),
      variants,
    });
  }

  return { status: "available", observed_at: source.observed_at, items };
};


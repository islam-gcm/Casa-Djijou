import type { PublicProduct, PublicVariant } from '../../api/types';

export type OptionFilter = { type: string; code: string };
type OptionValue = OptionFilter & { label: string };

// Match the server's strict option contract: one value per type, at most
// eight distinct types, with a 600-character JSON payload limit.
export function parseOptionFilters(raw: string | null): OptionFilter[] | null {
  if (raw === null) return [];
  if (raw.length > 600) return null;
  try {
    const values: unknown = JSON.parse(raw);
    if (!Array.isArray(values) || values.length > 8) return null;
    const result: OptionFilter[] = [];
    for (const value of values) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 2) return null;
      if (typeof value.type !== 'string' || typeof value.code !== 'string') return null;
      const type = value.type.trim(), code = value.code.trim();
      if (!type || type.length > 120 || !code || code.length > 120 || result.some(v => v.type === type)) return null;
      result.push({ type, code });
    }
    return result;
  } catch { return null; }
}

export function nextOptionFilters(filters: OptionFilter[], type: string, code: string | null): string | null {
  const next = filters.filter(v => v.type !== type);
  if (code !== null) next.push({ type, code });
  const json = JSON.stringify(next);
  return parseOptionFilters(json) === null ? null : json;
}

// The API does not expose catalogue-wide facets. These values come solely
// from the actual page of products, with selected values retained even when
// the filtered page has no matches. Never imply exhaustive facet counts.
export function collectOptionGroups(products: PublicProduct[], selected: OptionFilter[]) {
  const groups = new Map<string, Map<string, OptionValue>>();
  for (const product of products) for (const variant of product.variants) for (const option of variant.options) {
    if (nextOptionFilters([], option.type, option.code) === null) continue;
    if (!groups.has(option.type)) groups.set(option.type, new Map());
    groups.get(option.type)!.set(option.code, option);
  }
  for (const option of selected) {
    if (!groups.has(option.type)) groups.set(option.type, new Map());
    const group = groups.get(option.type)!;
    if (!group.has(option.code)) group.set(option.code, { ...option, label: option.code });
  }
  return [...groups].map(([type, values]) => ({ type, values: [...values.values()] }));
}

export function galleryIndex(index: number, delta: number, length: number) {
  return length > 0 ? ((index + delta) % length + length) % length : 0;
}

// A filtered browse response contains eligible variants only; open the
// exact variant represented by the displayed starting price, rather than
// silently resetting to an unrelated option on the detail page.
export function startingVariant(variants: PublicVariant[]): PublicVariant | undefined {
  return variants.reduce<PublicVariant | undefined>((best, variant) => {
    const price = Number(variant.sell_price_dzd);
    if (!Number.isFinite(price)) return best;
    if (!best || price < Number(best.sell_price_dzd) || (price === Number(best.sell_price_dzd) && variant.availability.in_stock && !best.availability.in_stock)) return variant;
    return best;
  }, undefined);
}

export function normalizePriceFilter(raw: string): string | null {
  if (!raw) return '';
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(raw);
  if (!match) return null;
  const whole = match[1].replace(/^0+(?=\d)/,'');
  if (whole.length > 9) return null;
  return match[2] ? `${whole}.${match[2]}` : whole;
}

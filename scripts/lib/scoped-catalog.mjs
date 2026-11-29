import { hostOf, normalize, optionSignature, parseGrams, pathOf } from './identity.mjs';
import { availabilityToBool } from './jsonld.mjs';

// This retailer carries multiple brands. Both the listing card and the
// structured product on the linked page must belong to the requested brand.
const clean = value => String(value ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
const attr = (tag, name) => tag.match(new RegExp(`\\b${name}=["']([^"']*)["']`, 'i'))?.[1]?.replace(/&amp;/g, '&');

export function brandGridLinks(html, catalogUrl) {
  const brand = new URL(catalogUrl);
  const grid = html.match(/id=["']showcase-container["'][\s\S]*?(?:<\/section>|<\/main>|$)/i)?.[0];
  if (!grid) throw new Error('Marka ürün listesi bulunamadı');
  const links = new Set();
  for (const card of grid.split(/<div\s+class=["']showcase["']\s*>/i).slice(1)) {
    const brandLink = card.match(/class=["']showcase-brand["'][^>]*>\s*(<a\b[^>]*>)/i)?.[1];
    const itemLink = card.match(/class=["']showcase-title["'][^>]*>\s*(<a\b[^>]*>)/i)?.[1];
    if (!brandLink || !itemLink) continue;
    const owner = new URL(attr(brandLink, 'href'), brand);
    const item = new URL(attr(itemLink, 'href'), brand);
    if (owner.origin === brand.origin && owner.pathname === brand.pathname &&
        item.origin === brand.origin && item.pathname.startsWith('/urun/')) links.add(item.href);
  }
  return [...links];
}

export function brandOffer(html, url, baseUrl, expectedBrand) {
  const schema = html.match(/<div\b[^>]*itemtype=["']https?:\/\/schema.org\/Product["'][^>]*>([\s\S]*?)(?:<\/section>|<footer|$)/i)?.[1] || '';
  const brandTag = schema.match(/itemprop=["']brand["'][^>]*>\s*(<meta[^>]*itemprop=["']name["'][^>]*>)/i)?.[1];
  if (normalize(attr(brandTag || '', 'content')) !== normalize(expectedBrand)) return null;
  const field = key => {
    const tag = schema.match(new RegExp(`<(?:span|meta|link)\\b[^>]*itemprop=["']${key}["'][^>]*>`, 'i'))?.[0];
    if (!tag) return '';
    return attr(tag, 'content') || attr(tag, 'href') || clean(schema.slice(schema.indexOf(tag) + tag.length).split('<')[0]);
  };
  const name = field('name'), price = Number(field('price')), currency = field('priceCurrency');
  if (!name || !field('sku') || !(price > 0) || currency !== 'TRY') return null;
  const selected = [];
  for (const m of html.matchAll(/class=["']variant-group-title["'][^>]*>([^<]*)<\/div>\s*<select\b[^>]*>([\s\S]*?)<\/select>/gi)) {
    const value = clean(m[2].match(/<option\b[^>]*\sselected(?:\s|=|>)[^>]*>([^<]*)<\/option>/i)?.[1]);
    if (!value) return null; // Base-page price cannot be assigned to an unselected option.
    selected.push([normalize(m[1]), value]);
  }
  const weight = selected.find(([key]) => /gramaj|agirlik/.test(key));
  const grams = parseGrams(weight ? weight[1] : name);
  if (!grams) return null;
  const label = selected.map(([, v]) => v).join(' / ');
  return {
    platform: 'ideasoft-brand', host: hostOf(url), platformProductId: pathOf(baseUrl),
    platformVariantId: field('sku'), productName: name.replace(/\s+\d+[.,]?\d*\s*(?:kg|gr|g)\b.*$/i, '').trim() || name,
    catalogBrand: expectedBrand, productType: field('category'), urlPath: pathOf(baseUrl), url,
    variantTitle: label, optionSignature: optionSignature(label), grams, gramsVerified: true,
    price, currency, listPrice: null, inStock: availabilityToBool(field('availability'))
  };
}

async function readPage(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'CekirdekBulBot/1.0' } });
  if (!response.ok || new URL(response.url).origin !== new URL(url).origin) throw new Error(`Katalog erişimi HTTP ${response.status}`);
  return response.text();
}

export async function collectBrandCatalog({ catalogUrl, catalogBrand, knownProductUrls = [] }, read = readPage) {
  const records = [];
  const diagnostics = { attemptedPages: 0, failedPages: 0, truncated: false, errors: [] };
  const grid = await read(catalogUrl);
  const bases = brandGridLinks(grid, catalogUrl);
  if (!bases.length) throw new Error('Doğrulanmış marka kartı bulunamadı');
  // On a newly paginated catalog, report incomplete coverage until further
  // listing pages have been verified for the same brand.
  diagnostics.truncated = /rel=["']next["']/i.test(grid);
  for (const base of bases) {
    // Older catalog records provide variant links, never prices or weights.
    const variants = knownProductUrls.filter(url => url.startsWith(base + '-'));
    for (const url of new Set(variants.length ? variants : [base])) {
      diagnostics.attemptedPages++;
      try {
        const record = brandOffer(await read(url), url, base, catalogBrand);
        if (!record) throw new Error('Marka, seçili paket veya teklif doğrulanamadı');
        records.push(record);
      } catch (error) {
        diagnostics.failedPages++;
        diagnostics.errors.push({ url, error: error.message });
      }
    }
  }
  return { platform: 'ideasoft-brand', records, diagnostics, partial: diagnostics.failedPages > 0 || diagnostics.truncated,
    error: records.length ? null : 'Marka kataloğunda fiyatı doğrulanabilen paket bulunamadı' };
}

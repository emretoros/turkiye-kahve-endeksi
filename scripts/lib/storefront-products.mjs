import { hostOf, normalize, packageWeight, pathOf } from './identity.mjs';
import { extractJsonLdNodes, productNodesFrom } from './jsonld.mjs';

// Public product pages only. Do not infer an offer from a category, recommendation,
// shipping threshold, aggregate low price or an unrelated seller's copy.
const paths = new Map([
  ['keobs.com.tr', /^\/urun\/[a-z0-9-]+$/],
  ['kahvedunyasi.com', /^\/urun\/[a-z0-9-]*(?:espresso|kahve)[a-z0-9-]*-\d+-?(?:kg|gr|g)(?:cekirdek|kagit-filtre)?-p-\d+$/],
  ['chocoffeeroastery.com', /^\/tr\/[a-z0-9]+-[a-z0-9-]+$/]
]);

export function productStore(url) {
  const host = hostOf(url);
  return paths.has(host) && (url === 'https://' + host || url === 'https://www.' + host) ? host : null;
}

export function isStoreProduct(host, url) {
  if (!paths.has(host) || hostOf(url) !== host) return false;
  const { origin, pathname } = new URL(url);
  return productStore(origin) === host && url === origin + pathname && paths.get(host).test(pathname);
}

// Parse only literal JSON for the first product component. Never execute page scripts.
function productProps(html) {
  const found = [];
  for (const m of html.matchAll(/<script>self\.__next_f\.push\((\[1,"[^\n]*?"\])\)<\/script>/g)) {
    try {
      const line = JSON.parse(m[1])[1];
      if (!/^[a-f\d]+:\[{1,2}"\$","\$L[a-f\d]+",null,\{"(?:product|productData)":/.test(line)) continue;
      const row = JSON.parse(line.slice(line.indexOf('[')));
      found.push((Array.isArray(row[0]) ? row[0] : row)[3]);
    } catch { /* incomplete JSON is not an offer */ }
  }
  return found.length === 1 ? found[0] : null;
}

function tlCents(text) {
  const m = /^(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d\d))?$/.exec(text);
  return m ? Number(m[1].replaceAll('.', '') + (m[2] || '00')) : null;
}

function record(url, id, productName, productType, variantId, variantTitle, grams, cents, inStock, packCount = 1) {
  return {
    platform: 'storefront-products', host: hostOf(url), url, urlPath: pathOf(url),
    platformProductId: String(id), platformVariantId: String(variantId),
    productName, productType, variantTitle, optionSignature: '', descriptionText: '',
    grams, gramsVerified: true, ...(packCount > 1 ? { unitGrams: grams / packCount, packCount } : {}),
    price: cents / 100, listPrice: null, inStock, currency: 'TRY'
  };
}

function keobs(html, url) {
  const p = productProps(html)?.product;
  const nodes = productNodesFrom(extractJsonLdNodes(html));
  const ld = nodes[0], offers = ld?.offers;
  if (!p || nodes.length !== 1 || ld.url !== url || ld.sku !== p.id || ld.name !== p.name?.tr
      || typeof p.id !== 'string' || !/^[a-z0-9-]+$/.test(p.id) || '/urun/' + p.slug !== pathOf(url)
      || p.active !== true || !['espresso', 'filter', 'specialty'].includes(p.category)
      || ld.category !== p.category || ld.brand?.name !== 'Keobs Coffee Roastery'
      || !Array.isArray(p.variants) || !p.variants.length || offers?.['@type'] !== 'AggregateOffer'
      || offers.priceCurrency !== 'TRY' || offers.offerCount !== p.variants.length) return [];
  const prices = p.variants.map(v => v?.price);
  if (prices.some(n => !Number.isFinite(n) || n <= 0 || Math.round(n * 100) / 100 !== n)
      || Math.min(...prices) !== Number(offers.lowPrice) || Math.max(...prices) !== Number(offers.highPrice)) return [];

  const labels = [...html.matchAll(/<span[^>]*>([\dx.]+(?:kg|g))<\/span><span[^>]*>₺([\d.,]+)<\/span><\/button>/g)];
  const seen = new Set(), records = [];
  for (const v of p.variants) {
    const m = /^(?:(\d{1,2})x)?[1-9]\d*(?:kg|g)$/.exec(v.weight);
    const { grams } = packageWeight(v.weight);
    if (!m || !grams) continue; // includes wholesale 10 kg / 15 kg
    const packCount = Number(m[1] || 1);
    const label = labels.filter(x => x[1] === v.weight);
    if (seen.has(v.weight) || label.length !== 1 || tlCents(label[0][2]) !== Math.round(v.price * 100)) return [];
    seen.add(v.weight);
    // An aggregate InStock cannot establish availability of individual sizes.
    const inStock = p.trackStock === true && Number.isInteger(v.stock) && v.stock >= 0 ? v.stock > 0 : null;
    records.push(record(url, p.id, ld.name, p.category, v.weight, v.weight, grams, Math.round(v.price * 100), inStock, packCount));
  }
  return records;
}

function kahveDunyasi(html, url) {
  const payload = productProps(html)?.productData;
  const p = payload?.data, price = p?.price;
  const category = normalize(p?.categoryName);
  if (payload?.success !== true || !Number.isSafeInteger(p?.id) || p.id <= 0
      || p.slug !== pathOf(url) || !p.slug.endsWith('-p-' + p.id) || !/^GM\d+$/.test(p.productCode)
      || !['turk kahvesi', 'espresso', 'filtre kahve'].includes(category)
      || p.breadcrumbs?.[1]?.href !== '/kahve-c-40' || p.isCustomizable !== false
      || !Array.isArray(p.variants) || !Number.isInteger(p.stock) || p.stock < 0
      || price?.currencyCode !== 'TRY' || !Number.isSafeInteger(price.original) || price.original <= 0
      || price.original !== price.discountedPrice || price.discountAmount !== 0) return [];
  const name = html.match(/<h1>([^<]+)<\/h1>/)?.[1].replaceAll('&#x27;', "'").trim();
  if (!name || typeof p.productName !== 'string' || name !== p.productName.trim()
      || /[+&]|\b(?:set\w*|paket\w*|kapsul\w*|hediye\w*|adet)\b/.test(normalize(name))) return [];
  // Each grind has its own URL, id, price and inventory. Read only the selected one.
  const grind = p.slug.match(/(?:kg|gr|g)(cekirdek|kagit-filtre)-p-\d+$/)?.[1];
  let packageName = name;
  if (grind) {
    const selected = p.variants.filter(v => v?.id === p.id || v?.slug === p.slug || v?.productCode === p.productCode);
    const v = selected[0], label = v?.variationOption?.name;
    if (selected.length !== 1 || v.id !== p.id || v.slug !== p.slug || v.productCode !== p.productCode
        || v.productName !== p.productName || v.variationType !== 'GrindingType'
        || v.stock !== p.stock || v.price?.original !== price.original || v.price.currencyCode !== 'TRY'
        || v.price.discountedPrice !== price.discountedPrice || v.price.discountAmount !== 0
        || normalize(label).replaceAll(' ', '-') !== grind || !name.endsWith('-' + label)) return [];
    packageName = name.slice(0, -label.length - 1);
  } else if (p.variants.length) return [];
  const m = /^(?:(12'li|4'lü) )?[^\d]+ (\d+\s*(?:g|gr|kg))\.?$/i.exec(packageName);
  const prefix = p.slug.match(/^\/urun\/(\d+l[iu])-/)?.[1];
  if (!m || prefix !== (m[1] ? normalize(m[1]).replace("'", '') : undefined)) return [];
  const packCount = m[1] ? Number.parseInt(m[1], 10) : 1;
  const { grams } = packageWeight(packCount + 'x' + m[2]);
  const slugWeight = p.slug.match(/-(\d+-?(?:kg|gr|g))(?:cekirdek|kagit-filtre)?-p-\d+$/)?.[1].replace('-', '');
  if (packageWeight(slugWeight).grams * packCount !== grams) return [];
  const visible = html.match(/<div class="[^"]*_price_container"><span class="[^"]*_normal_price">([\d.,]+) TL<\/span><\/div>/);
  if (!grams || !visible || tlCents(visible[1]) !== price.original || price.originalStr !== visible[1] + ' TL') return [];
  return [record(url, p.id, name, p.categoryName, p.productCode, '', grams, price.original, p.stock > 0, packCount)];
}

// CHO's Product microdata supplies the base price. Only the GRAMAJ selector
// establishes weight and extra charges. Ignore grinding method and related cards.
function cho(html, url) {
  const main = html.match(/<form method=post id=product-details-form action=([^>]+)>([\s\S]*?)<\/form>/);
  if (!main || main[1] !== pathOf(url)) return [];
  const form = main[2];
  const name = form.match(/<meta itemprop=name content="([^"]+)">/)?.[1].replaceAll('\u200b', '').trim();
  const id = form.match(/<div data-productid=(\d+)><div class=product-essential>/)?.[1];
  const offer = form.match(/<div itemprop=offers itemscope itemtype=http:\/\/schema.org\/Offer>(.*?)<\/div>/)?.[1];
  if (!id || !name || !offer || !/<meta itemprop=sku content=CHO\d+>/.test(form)
      || !offer.includes('<meta itemprop=url content=' + url + '>') || !offer.includes('<meta itemprop=priceCurrency content=TRY>')) return [];
  const visible = form.match(/<span id=price-value-(\d+) [^>]*>\s*₺([\d.,]+)\s*<\/span>/);
  const cents = tlCents(visible?.[2]);
  if (visible?.[1] !== id || !cents || !offer.includes('<meta itemprop=price content=' + (cents / 100).toFixed(2) + '>')) return [];
  const select = form.match(/<label class=text-prompt>\s*GRAMAJ\s*<\/label>[^]*?<select [^>]*>(.*?)<\/select>/)?.[1];
  if (!select || !select.startsWith('<option value=0>')) return [];
  const options = select.split('<option ').slice(2);
  const records = [];
  for (const [index, option] of options.entries()) {
    const match = /^data-attr-value=(\d+) value=\1>(\d+ Gr)(?: \[&#x2B;&#x20BA;([\d.,]+)\])?$/.exec(option.trim());
    if (!match || Boolean(index) !== Boolean(match[3])) return [];
    const { grams } = packageWeight(match[2]);
    const extra = match[3] ? tlCents(match[3]) : 0;
    if (!grams || extra == null || records.some(r => r.grams === grams || r.platformVariantId === match[1])) return [];
    const inStock = options.length !== 1 ? null
      : offer.includes('/InStock>') ? true : offer.includes('/OutOfStock>') ? false : null;
    records.push(record(url, id, name, 'Kahve', match[1], match[2], grams, cents + extra, inStock));
  }
  return records;
}

export function storeProductRecords(html, url) {
  const host = hostOf(url);
  if (!isStoreProduct(host, url)) return [];
  if (host === 'keobs.com.tr') return keobs(html, url);
  if (host === 'kahvedunyasi.com') return kahveDunyasi(html, url);
  return cho(html, url);
}

import { hostOf, normalize, packageWeight, pathOf } from './identity.mjs';

const brands = new Map([
  ['kahve.com', 'Moliendo'],
  ['espressoperfetto.com', 'Grizzly Coffee Roasters']
]);
const single = matches => matches.length === 1 ? matches[0] : null;
const field = (text, re) => single([...text.matchAll(re)])?.[1];
const samePrice = (source, price) => Number.isFinite(price) && price > 0
  && Math.round(Number(source) * 100) === Math.round(price * 100);

// This storefront emits literal fields inside a JS object. Never evaluate
// scripts or read quantities from recommendation cards (context="showcase").
function productFields(html) {
  const block = field(html, /\bpageParams\s*=\s*\{\s*product:\s*\{([^{}<>]+)\}\s*\};/g);
  if (!block) return null;
  const values = Object.create(null);
  for (const [, key, value] of block.matchAll(/(?:^|,)\s*(\w+):\s*("(?:[^"\\]|\\.)*"|\d+(?:\.\d+)?|null)\s*(?=,|$)/g)) {
    if (Object.hasOwn(values, key)) return null;
    try { values[key] = JSON.parse(value); } catch { return null; }
  }
  return values;
}

function validDetails(html, inStock, price) {
  // Mobile and desktop can repeat the same selected offer.
  const inputs = html.match(/<input\b[^>]*\bdata-context=["']detail["'][^>]*>/gi) ?? [];
  if (!inputs.length) return !inStock;
  return inputs.every(input => {
    const count = field(input, /\sdata-stockamount=["'](\d+)["']/gi);
    const amount = field(input, /\sdata-item-solo-price=["']([\d.]+)["']/gi);
    return /\sdata-selector=["']qty["']/i.test(input)
      && count !== undefined && (Number(count) > 0) === inStock
      && (!input.includes('data-item-solo-price') || samePrice(amount, price));
  });
}

// Preserve the original path, option signature and price. Only promote the
// selected pack when its public offer, tax-inclusive sale price and stock agree.
export function retailStockRecords(html, pageUrl, record) {
  const host = hostOf(pageUrl), brand = brands.get(host);
  if (!brand || typeof html !== 'string' || record?.host !== host || record.url !== pageUrl
      || record.currency !== 'TRY' || !/^https:\/\/(?:www\.)?[a-z.]+\/urun\/[a-z0-9-]+\/?$/.test(pageUrl)) return [];
  const p = productFields(html);
  if (p?.brandName !== brand || p.currency !== 'TRY' || p.fullName !== record.productName
      || !samePrice(p.salePrice, record.price) || !p.sku) return [];
  const name = normalize(p.fullName);
  if (!/\bkahve\w*\b/.test(normalize(p.categoryName))
      || !/\b(?:kahve\w*|espresso|filtre|filter|blend)\b/.test(name)
      || /\b(?:toplu|toptan|wholesale|b2b|kabi|makine\w*|ogutucu|temizle\w*|kagit\w*|kapsul\w*|ekipman\w*|surup\w*|hindiba|cozunebilir|kolajenli)\b/.test(name)) return [];
  const grams = packageWeight(p.fullName).grams;
  if (!grams || grams !== record.grams) return [];
  if (p.parentId !== '0') {
    const selected = field(html, /<span\b[^>]*\bdata-option-title="([^"]+)"[^>]*\bvariant-selected\b[^>]*>/gi);
    if (!/^[1-9]\d*$/.test(p.parentId) || packageWeight(p.variantName).grams !== grams
        || packageWeight(selected).grams !== grams) return [];
  } else if (p.variantName || /<div\b[^>]*class="[^"]*\bvariant-list-group\b/.test(html)) return [];

  const section = single(html.split(/itemtype=["']https:\/\/schema\.org\/Product["']/i).slice(1));
  if (!section || field(section, /<span itemprop="name">([^<]+)<\/span>/g) !== p.fullName
      || field(section, /<span itemprop="sku">([^<]+)<\/span>/g) !== p.sku
      || field(section, /<div itemprop="brand"[^>]*>\s*<meta itemprop="name" content="([^"]+)"/g) !== brand) return [];
  // The strike-through price can be nested in priceSpecification. Only the
  // top-level Offer's first price is the current tax-inclusive sale price.
  const offer = field(section, /<div itemprop=["']offers["'] itemscope itemtype=["']https:\/\/schema\.org\/Offer["']>([\s\S]*?<span itemprop="url">[^<]+<\/span>)\s*<\/div>/gi);
  if (!offer || !/^\s*<meta itemprop=["']priceCurrency["'] content="TRY"[^>]*>/i.test(offer)
      || field(offer, /<span itemprop="url">([^<]+)<\/span>/g) !== pageUrl
      || !samePrice(offer.match(/^\s*<meta[^>]*>\s*<meta itemprop=["']price["'] content="([\d.]+)"/i)?.[1], record.price)) return [];
  const availability = field(offer, /itemprop=["']availability["'] href=["']https:\/\/schema\.org\/(InStock|OutOfStock)["']/g);
  const inStock = availability === 'InStock';
  if (!availability || p.quantity !== Number(inStock)
      || (typeof record.inStock === 'boolean' && record.inStock !== inStock)
      || !validDetails(html, inStock, record.price)) return [];
  return [{ ...record, inStock }];
}

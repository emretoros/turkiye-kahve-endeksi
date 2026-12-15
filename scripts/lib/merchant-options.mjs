import { normalize, packageWeight, pathOf } from './identity.mjs';
import { offersOf, toNumber } from './jsonld.mjs';

const unknown = { grams: null, gramsVerified: true };
const explicitGrams = value => /^\d+$/.test(String(value)) ? packageWeight(value + ' g') : unknown;
const saleQuantity = value => Number.isSafeInteger(value) && value >= 0 ? value > 0 : null;

// The Shopify option name supplies the unit. "250" in any other option or a
// shipping weight is not package evidence. The order differs across products.
export function homesteadWeight(product, variant) {
  if (!variant || !Array.isArray(product.options)) return unknown;
  const axes = product.options.flatMap((option, i) => {
    const name = typeof option === 'string' ? option : option?.name;
    return normalize(name) === 'grams' ? [option.position ?? i + 1] : [];
  });
  if (axes.length !== 1 || ![1, 2, 3].includes(axes[0])) return unknown;
  const value = String(variant['option' + axes[0]] ?? '').trim();
  return explicitGrams(value);
}

// Only the explicit net-package sentence in the product's own description.
// Quantities in brew instructions or in the page's recommendations never qualify.
export function mocWeight(description) {
  const text = normalize(description);
  const declared = [...text.matchAll(/\burun\s+(\d+(?:[.,]\d+)?\s*(?:gr|g|gram|kg))\s+olarak\s+gelir\b/g)];
  if (declared.length !== 1) return unknown;
  const weight = packageWeight(declared[0][1]);
  return packageWeight(text).grams === weight.grams ? weight : unknown;
}

export function ikasSalePrice(variant) {
  const prices = variant.prices;
  if (!Array.isArray(prices) || prices.length !== 1) return { price: null, listPrice: null };
  const { sellPrice, discountPrice, currencyCode, currency } = prices[0] ?? {};
  const listPrice = toNumber(sellPrice);
  if ((currencyCode ?? currency) !== 'TRY' || !listPrice) return { price: null, listPrice: null };
  if (discountPrice == null) return { price: listPrice, listPrice: null };
  const price = toNumber(discountPrice);
  return price && price <= listPrice ? { price, listPrice } : { price: null, listPrice: null };
}

// Read the JSON data from the Next.js page, never execute storefront scripts.
// Do not search arbitrary objects for "grams" (e.g. a carousel of other coffees).
function pageField(html, key) {
  const found = [];
  for (const script of html.matchAll(/<script\b[^>]*>\s*self\.__next_f\.push\(([^<]+)\);?\s*<\/script>/g)) {
    if (!script[1].includes(key)) continue;
    let packet;
    try { packet = JSON.parse(script[1]); } catch { continue; }
    if (packet?.[0] !== 1 || typeof packet[1] !== 'string') continue;
    for (const line of packet[1].split('\n')) {
      if (!line.includes(key) || !/^[\da-f]+:\[/.test(line)) continue;
      try {
        JSON.parse(line.slice(line.indexOf(':') + 1), (name, value) => {
          if (name === key && value && typeof value === 'object') found.push(value);
          return value;
        });
      } catch { /* incomplete row */ }
    }
  }
  return found.length === 1 ? found[0] : null;
}

export function fugaOptions(html, record) {
  const product = pageField(html, 'product');
  const fallback = [{ ...record, inStock: null }];
  if (!product?.slug || product.slug !== record.urlPath.split('/').pop()
    || !Array.isArray(product.grams) || record.platformProductId || record.currency !== 'TRY') return fallback;
  const bySize = new Map();
  for (const option of product.grams) {
    const net = packageWeight(option?.gram);
    const price = toNumber(option?.price);
    if (!net.grams || !price || bySize.has(net.grams)) return fallback;
    bySize.set(net.grams, {
      ...record, ...net, price, variantTitle: option.gram,
      inStock: product.inStock === false ? false : saleQuantity(option.stock)
    });
  }
  // Confirm that the selected price and size still identify the original offer.
  if (bySize.get(record.grams)?.price !== record.price) return fallback;
  const current = bySize.get(record.grams);
  bySize.delete(record.grams);
  return [current, ...bySize.values()];
}

// Nuxt uses references into one table. Bind to the current slug first, then
// reconcile the exact SKU and price with the public JSON-LD offer.
function coffeeCodePackages(html, pageUrl, offers) {
  const data = html.match(/<script\b[^>]*\bid=["']__NUXT_DATA__["'][^>]*>([^<]+)<\/script>/i);
  let table;
  try { table = JSON.parse(data?.[1]); } catch { return null; }
  if (!Array.isArray(table)) return null;
  const slug = pathOf(pageUrl).split('/').pop();
  const items = table.filter(item => table[item?.slug] === slug && Array.isArray(table[item?.variants]));
  if (!slug || items.length !== 1) return null;
  const variants = table[items[0].variants].map(ref => table[ref]);
  return offers.map(offer => {
    const matches = variants.filter(item => item && offer.sku && table[item.sku] === offer.sku);
    if (matches.length !== 1 || table[matches[0].priceCents] / 100 !== toNumber(offer.price)) return unknown;
    // A capsule count (KP-10) is not confirmation of its net coffee weight.
    const code = /-CK-(\d+)(K)?$/i.exec(offer.sku);
    const pack = explicitGrams(table[matches[0].weight]);
    return code && Number(code[1]) * (code[2] ? 1000 : 1) === pack.grams ? pack : unknown;
  });
}

function parsaPackage(html, product) {
  const coffee = pageField(html, 'kahveBaslangic');
  if (coffee?.aktif !== true || !product.sku || String(coffee.kod) !== String(product.sku) || !Array.isArray(coffee.varyasyonlar)) return unknown;
  // The single published price refers to the selected size, not to all sizes.
  const selected = [...html.matchAll(/<button\b[^>]*class="chip on"[^>]*>\s*(\d+\s*(?:kg|gr|g))\s*<\/button>/gi)];
  if (selected.length !== 1) return unknown;
  const measured = packageWeight(selected[0][1]);
  const matches = coffee.varyasyonlar.filter(v => measured.grams && packageWeight(v?.gramaj).grams === measured.grams);
  if (matches.length !== 1) return unknown;
  const option = matches[0];
  if (option.aktif !== true || option.kahve_id !== coffee.id || !/^0(?:\.0+)?$/.test(String(option.ek_fiyat_tl))
    || saleQuantity(option.stok) !== true) return unknown;
  return measured;
}

function roasterlabPackage(offer) {
  const spec = offer.priceSpecification;
  const q = spec?.referenceQuantity;
  if (spec?.['@type'] !== 'UnitPriceSpecification' || spec.priceCurrency !== 'TRY'
    || !toNumber(offer.price) || toNumber(spec.price) !== toNumber(offer.price)
    || q?.['@type'] !== 'QuantitativeValue' || !/^\d+(?:\.\d+)?$/.test(String(q.value))) return unknown;
  if (q.unitCode === 'GRM') return explicitGrams(q.value);
  return q.unitCode === 'KGM' ? packageWeight(q.value + ' kg') : unknown;
}

export function offerPackages(host, html, pageUrl, product) {
  const offers = offersOf(product);
  if (host === 'coffeecode.com.tr') return coffeeCodePackages(html, pageUrl, offers) ?? offers.map(() => unknown);
  if (offers.length !== 1) return null;
  if (host === 'parsacoffeeroasters.com') return [parsaPackage(html, product)];
  if (host === 'roasterlab.com.tr') return [roasterlabPackage(offers[0])];
  return null;
}

// Probador writes both data-stock="14" and a static data-stock="STOKTA YOK"
// on the same element. Only the first attribute is used by the browser.
export function probadorStock(attributes) {
  const fields = [...attributes.matchAll(/\bdata-stock=["']([^"']*)["']/gi)].map(match => match[1]);
  if (!/^\d+$/.test(fields[0]) || fields.slice(1).some(v => v !== 'STOKTA YOK' && v !== fields[0])) return null;
  return saleQuantity(Number(fields[0]));
}

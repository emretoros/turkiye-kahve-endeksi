import { normalize, optionSignature, packageWeight, pathOf } from './identity.mjs';
import { storefrontRequest } from './storefront-request.mjs';

// Other Shopier links are tracking references, not authority to read a
// marketplace-wide catalog. Even a numeric product ID must belong to the shop.
const site = 'https://www.shopier.com';
const sellers = new Map(['Coffeeizim', 'fuacoffee'].map(name => [site + '/' + name, name]));
export const isShopierCoffeeCatalog = url => sellers.has(url);

// Direct product links from the public continuation of Coffeeizim's store
// on 2026-12-15. The first page is the only listing accessible by GET.
// A saved link is only a discovery hint. It cannot establish today's seller,
// product, price, or stock, or certify completeness of a changing catalog.
const coffeeizimMore = [
  '51202556', '50594750', '49652109', '49651919', '42172720', '42112091',
  '42110473', '42026073', '42025404', '41369781', '41363087', '40951348',
  '40769231', '37278523', '31058588', '30974277', '29679388'
];

function singleJson(html, pattern) {
  const entries = [...html.matchAll(pattern)];
  if (entries.length !== 1) return null;
  try { return JSON.parse(entries[0][1]); } catch { return null; }
}

function pageData(html) {
  return singleJson(html, /\bshop\s*:\s*\$shop\s*\}\s*=\s*(\{[^\r\n]*\});[ \t]*$/gm);
}

function priceAndStock(html, item, sku) {
  const meta = new Map();
  for (const [, key, value] of html.matchAll(/<meta\s+property="([^"]+)"\s+content="([^"]*)"\s*\/?>/gi)) {
    if (meta.has(key)) return null;
    meta.set(key, value);
  }
  const amount = meta.get('product:price:amount');
  const available = item.stock > 0;
  if (meta.get('og:type') !== 'product' || meta.get('sku') !== sku
      || meta.get('og:url') !== item.absolute_link || item.absolute_link !== site + '/' + sku
      || meta.get('og:title')?.trim() !== item.name.trim()
      || meta.get('product:price:currency') !== 'TRY' || item.price?.price_code !== 'TL'
      || !/^\d+(?:\.\d{1,2})?$/.test(amount) || !Number.isSafeInteger(item.price.masterpass_amount)
      || item.price.masterpass_amount <= 0 || Math.round(Number(amount) * 100) !== item.price.masterpass_amount
      || !Number.isSafeInteger(item.stock) || item.stock < 0
      || item.labels?.out_of_stock?.enabled !== !available
      || item.labels.digital_product?.enabled !== false
      || item.labels.automatic_discount?.enabled !== false
      || meta.get('og:availability') !== (available ? 'instock' : 'outofstock')) return null;
  return { price: item.price.masterpass_amount / 100, available };
}

const coffee = /\b(?:kahve(?:si)?|espresso|blend|colombia|kolombiya|honduras|ethiopia|etiyopya|guatemala|kenya|brazil|brezilya|rwanda|costa rica|peru|el salvador)\b/;
const excluded = /\b(?:dijital|egitim\w*|kurs\w*|hediye\w*|set\w*|kit|ekipman\w*|kasig\w*|kupa\w*|fincan\w*|chocolate|cikolata\w*|surup\w*|yesil|green|kapsul\w*|abonelik\w*|adet)\b/;

function productRecords(html, url, seller, sku) {
  const data = pageData(html);
  const item = data?.product;
  if (data?.page !== 'product' || data.shop?.username !== seller
      || data.language?.shop_in_vacation_message !== null || typeof item?.name !== 'string'
      || !Array.isArray(item.variation_details) || item.variation_details.length) return [];
  const name = normalize(item.name);
  const { grams } = packageWeight(name);
  if (!coffee.test(name) || excluded.test(name) || !grams) return [];
  const offer = priceAndStock(html, item, sku);
  if (!offer) return [];

  const base = {
    platform: 'shopier', host: 'shopier.com', platformProductId: seller + ':' + sku,
    url, urlPath: pathOf(url), productName: item.name.trim(),
    grams, gramsVerified: true, price: offer.price, listPrice: null,
    currency: 'TRY', productType: 'Kahve', descriptionText: ''
  };
  if (item.variations === null) {
    return [{ ...base, platformVariantId: null, variantTitle: '', optionSignature: '', inStock: offer.available }];
  }

  // A grind choice can have its own inventory, but does not imply the same
  // price across size, bundle or add-on options. Reject those other axes.
  const options = item.variations;
  if (!options || Object.keys(options).length !== 2 || normalize(options.variation_1_name) !== 'ogutulme turu'
      || !Array.isArray(options.variation_1)) return [];
  const records = [];
  const ids = new Set();
  for (const option of options.variation_1) {
    if (!Number.isSafeInteger(option?.id) || option.id <= 0 || ids.has(option.id)
        || typeof option.name !== 'string' || !option.name.trim() || packageWeight(option.name).gramsVerified
        || !Number.isSafeInteger(option.stock) || option.stock < 0
        || Object.keys(option).some(k => !['name', 'stock', 'id', 'order'].includes(k))) return [];
    ids.add(option.id);
    records.push({ ...base, platformVariantId: String(option.id), variantTitle: option.name,
      optionSignature: optionSignature(option.name), inStock: offer.available && option.stock > 0 });
  }
  return records;
}

const requestHtml = url => storefrontRequest(url, { type: 'html' });

export async function collectShopierCoffee(origin, { loadHtml = requestHtml, diagnostics = {} } = {}) {
  const seller = sellers.get(origin);
  if (!seller) return [];
  const html = await loadHtml(origin);
  const page = pageData(html);
  const shop = singleJson(html, /\$shop\s*=\s*Object\.assign\(\{\},\$shop,(\{[^\r\n]*\})\);?[ \t]*$/gm);
  if (page?.page !== 'store' || page.shop?.username !== seller || shop?.username !== seller
      || shop.is_shop_in_vacation !== false || shop.is_shop_visible !== 1 || shop.show_basket !== true) return [];

  const products = new Map();
  for (const [, url, id] of html.matchAll(/<a\s+href="([^"]+)"[^>]*\sdata-back-id="([1-9]\d*)"[^>]*>/gi)) {
    if (url === origin + '/' + id) products.set(id, url);
  }
  if (seller === 'Coffeeizim' && shop.show_load_more === true
      && products.size > 0 && products.size === shop.default_product_count) {
    for (const id of coffeeizimMore) products.set(id, origin + '/' + id);
  }
  if (shop.show_load_more || products.size > 50) diagnostics.truncated = true;
  const records = [];
  let failed = 0;
  for (const [sku, url] of [...products].slice(0, 50)) {
    diagnostics.attemptedPages = (diagnostics.attemptedPages ?? 0) + 1;
    try {
      records.push(...productRecords(await loadHtml(url), url, seller, sku));
      failed = 0;
    } catch (error) {
      if (error.terminal || [401, 403, 429].includes(error.status) || ++failed >= 3) throw error;
      diagnostics.failedPages = (diagnostics.failedPages ?? 0) + 1;
      diagnostics.errors ??= [];
      if (diagnostics.errors.length < 5) diagnostics.errors.push({ url, error: error.message, status: error.status });
    }
  }
  return records;
}

import {hostOf, normalize, optionSignature, packageWeight, pathOf, variantKey} from './identity.mjs';
import {availabilityToBool, extractJsonLdNodes, offersOf, productNodesFrom, toNumber} from './jsonld.mjs';

const one = items => items.length === 1 ? items[0] : null;
const parse = value => {
  try { return JSON.parse(value); } catch { return null; }
};
const decode = value => value?.replace(/&quot;|&#34;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&amp;/gi, '&');
const attr = (tag, name) => decode(tag?.match(new RegExp('\\s' + name + '\\s*=\\s*(["\\x27])(.*?)\\1', 'i'))?.[2]);
const stock = n => /^\d+$/.test(String(n)) ? Number(n) > 0 : null;
const samePage = (a, b) => hostOf(a) === hostOf(b) && pathOf(a) === pathOf(b);
const money = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const priceInTL = value => {
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{2})?$/.test(value)) return null;
  return toNumber(value.replaceAll('.', '').replace(',', '.'));
};

// A label and a product title may both specify the package. Never choose
// between contradictory weights or infer a net weight from a shipping field.
function record(url, platform, productId, variantId, name, label, price, inStock, listPrice = null) {
  const weight = packageWeight(label);
  const title = packageWeight(name);
  const grams = weight.gramsVerified ? weight.grams : title.grams;
  if (!grams || (title.gramsVerified && title.grams !== grams) || !money(price)
      || typeof inStock !== 'boolean' || typeof name !== 'string' || !name.trim()) return null;
  return {
    platform, host: hostOf(url), urlPath: pathOf(url), url,
    platformProductId: productId, platformVariantId: variantId,
    productName: name.trim(), variantTitle: label, grams, gramsVerified: true,
    optionSignature: optionSignature(label), price,
    listPrice: money(listPrice) && listPrice > price ? listPrice : null,
    inStock, currency: 'TRY', productType: null, descriptionText: ''
  };
}

function wooPage(html, url, product) {
  const form = one(html.match(/<form\b[^>]*\sdata-product_variations\s*=[^>]*>/gi) || []);
  const productId = attr(form, 'data-product_id');
  const variants = parse(attr(form, 'data-product_variations'));
  if (!/^[1-9]\d*$/.test(productId) || !Array.isArray(variants)
      || !samePage(attr(form, 'action'), url)) return [];
  return variants.map(v => {
    if (!v || !Number.isSafeInteger(v.variation_id) || v.variation_id <= 0
        || v.variation_is_active !== true || v.variation_is_visible !== true || v.backorders_allowed !== false
        || typeof v.is_in_stock !== 'boolean' || (v.is_in_stock && v.is_purchasable !== true)) return null;
    const attrs = Object.entries(v.attributes || {});
    if (!attrs.length || attrs.some(([k, a]) => !/^attribute_pa_(?:gramaj|ogutulme-sekli|ogutme-derecesi)$/.test(k)
        || typeof a !== 'string' || !a.trim())) return null;
    const selected = new URL(url);
    for (const [key, slug] of attrs) selected.searchParams.set(key, slug);
    // Sezy encodes '4 x 250gr' as '4-x-250gr'. Castor gives the
    // weight in the title and exposes grind-specific stock in the form.
    const label = attrs.map(([, slug]) => slug.replaceAll('-', ' ')).join(' / ');
    return record(selected.href, 'woocommerce', productId, String(v.variation_id),
      product.name, label, v.display_price, v.is_in_stock, v.display_regular_price);
  });
}

function factoryPage(html, url, product, offer) {
  // The barcode in the schema belongs only to the selected size.
  const page = one([...html.matchAll(/\bconst\s+PRODUCT_PAGE_DATA\s*=\s*\{[^{}]*?\bvariants:\s*(\{[^\r\n]*\})[ \t]*,?[ \t]*(?=\r?\n\s*\})/g)]);
  const options = parse(page?.[1]);
  if (options?.count !== 1 || !options.summary || typeof product.sku !== 'string' || !product.sku || !product.gtin) return [];
  const entries = Object.entries(options.summary);
  const selected = one(entries.filter(([, v]) => v?.barcode === product.gtin))?.[1];
  if (!selected || toNumber(offer.price) !== toNumber(selected.price_list?.fiyat_format_0)
      || availabilityToBool(offer.availability) !== selected.in_stock) return [];
  return entries.map(([label, v]) => {
    const list = v?.price_list;
    if (!/^\d{8,14}$/.test(v?.barcode) || list?.ID !== label || stock(v.quantity) !== v.in_stock
        || typeof list.fiyat !== 'string' || !list.fiyat.endsWith(' TL') || priceInTL(list.fiyat.slice(0, -3)) !== toNumber(list.fiyat_format_0)) return null;
    return record(url, 'jsonld', product.sku, v.barcode, product.name, label,
      toNumber(list.fiyat_format_0), v.in_stock, toNumber(list.fiyat_bilgileri?.piyasa_fiyati));
  });
}

function fabriekPage(html, url, product, offer) {
  // Only the product purchase panel contains per-size prices and stock.
  // Its aggregate offer can start at a different size from the selected one.
  const chunks = [...html.matchAll(/<script\b[^>]*>\s*self\.__next_f\.push\((\[.*?\])\)\s*;?\s*<\/script>/gs)]
    .map(m => parse(m[1])).filter(v => v?.[0] === 1 && typeof v[1] === 'string').map(v => v[1]).join('');
  const panels = chunks.split('\n').filter(line => line.includes('"weight_g"'))
    .map(line => parse(line.slice(line.indexOf(':') + 1))?.[3])
    .filter(p => p?.className === 'pdp-buy-col' && Array.isArray(p.children));
  const panel = one(panels);
  const variants = one((panel?.children || []).map(child => child?.[3]?.variants).filter(Array.isArray));
  const group = String(product.sku).match(/^SHP-(\d+)-\d+$/)?.[1];
  if (!group || !variants?.some(v => v?.sku === product.sku)
      || Number(offer.offerCount) !== variants.length) return [];
  return variants.map(v => {
    const ids = String(v?.sku).match(/^SHP-(\d+)-(\d+)$/);
    if (ids?.[1] !== group || v.is_active !== true || !Number.isInteger(v.available)
        || !Number.isSafeInteger(v.unit_price_minor) || !Number.isInteger(v.weight_g)
        || v.weight_g <= 0 || typeof v.grind !== 'string' || !v.grind) return null;
    const price = v.unit_price_minor / 100;
    if (!toNumber(offer.lowPrice) || !toNumber(offer.highPrice)
        || price < Number(offer.lowPrice) || price > Number(offer.highPrice)) return null;
    const grind = v.grind === 'whole' ? 'Çekirdek' : v.grind.replaceAll('_', ' ');
    // SHP embeds the original Shopify product and variant IDs.
    return record(url, 'shopify', group, ids[2], product.name, grind + ' / ' + v.weight_g + ' g',
      price, stock(v.available));
  });
}

function milestonesPage(html, url) {
  const name = one([...html.matchAll(/<h1\b[^>]*class=["']product-title["'][^>]*>([^<]+)<\/h1>/gi)])?.[1];
  const sizes = [...html.matchAll(/(<a\b[^>]*\sdata-secenek-id=[^>]*>)([^<]+)<\/a>/gi)];
  const productId = one([...html.matchAll(/<button\b[^>]*\sdata-sepete-ekle=["'](\d+)["']/gi)])?.[1];
  const amount = one([...html.matchAll(/<ins\b[^>]*\sdata-guncel-fiyat=["']([\d.,]+)["'][^>]*>\s*([\d.,]+)\s*TL\s*<\/ins>/gi)]);
  const status = normalize(html.match(/Stok Durumu:\s*<span\b[^>]*>([^<]+)<\/span>/i)?.[1]);
  if (!name || !productId || !amount || amount[1] !== amount[2] || !sizes.length
      || !['mevcut', 'tukendi', 'stokta yok'].includes(status)
      || sizes.some(([, tag]) => stock(attr(tag, 'data-stok')) === null)
      || sizes.some(([, tag]) => stock(attr(tag, 'data-stok'))) !== (status === 'mevcut')) return [];
  // The base price is valid for at most one blank-price selection.
  const base = one(sizes.filter(([, tag]) => attr(tag, 'data-fiyat') === ''));
  return sizes.map(option => {
    const [, tag, label] = option;
    const variantId = attr(tag, 'data-secenek-id');
    const price = priceInTL(option === base ? amount[1] : attr(tag, 'data-fiyat'));
    if (!/^[1-9]\d*$/.test(variantId) || (sizes.length === 1 && price !== priceInTL(amount[1]))) return null;
    return record(url, 'html-meta', productId, variantId, decode(name), label.trim(), price, stock(attr(tag, 'data-stok')));
  });
}

function sanalPage(html, url) {
  // Sanal Baharat's og:title is 'Ürünlerimiz'. Use the named Product and
  // its own tax-inclusive Offer, never category cards or a shared description.
  const section = one(html.split(/itemtype=["']https:\/\/schema\.org\/Product["']/i).slice(1));
  if (!section) return [];
  const name = section.match(/<span\s+itemprop=["']name["']>([^<]+)<\/span>/i)?.[1];
  const offer = one([...section.matchAll(/<div\b[^>]*itemtype=["']https:\/\/schema\.org\/Offer["'][^>]*>([\s\S]*?)<\/div>/gi)])?.[1];
  const quantity = one([...html.matchAll(/\sdata-stockamount=["'](\d+)["']/g)])?.[1];
  if (!offer || !name || !/\bkahve\b/.test(normalize(name))
      || !samePage(decode(offer.match(/itemprop=["']url["']>([^<]+)</i)?.[1]), url)
      || !/itemprop=["']priceCurrency["']\s+content=["']TRY["']/i.test(offer)) return [];
  const price = one([...offer.matchAll(/itemprop=["']price["']\s+content=["']([\d.]+)["']/gi)])?.[1];
  const availability = availabilityToBool(offer.match(/itemprop=["']availability["']\s+href=["']([^"']+)/i)?.[1]);
  if (stock(quantity) !== availability) return [];
  return [record(url, 'html-meta', null, null, decode(name), '', toNumber(price), availability)];
}

function extract(html, url) {
  const host = hostOf(url);
  if (host === 'milestonescoffee.com') return milestonesPage(html, url);
  if (host === 'sanalbaharat.com') return sanalPage(html, url);
  const product = one(productNodesFrom(extractJsonLdNodes(html)));
  if (typeof product?.name !== 'string') return [];
  const offer = one(offersOf(product));
  if (offer?.priceCurrency !== 'TRY' || !samePage(offer.url, url)) return [];
  let rows = [];
  if (host === 'sezycoffee.com' || host === 'magaza.castorcoffee.com.tr') rows = wooPage(html, url, product);
  if (host === 'kahvefabrikasi.com') return factoryPage(html, url, product, offer);
  if (host === 'fabriekcoffee.com') rows = fabriekPage(html, url, product, offer);
  // An aggregate "in stock" never proves that all variants are available.
  // A product explicitly sold out cannot have a confirmed available variant.
  if (availabilityToBool(offer.availability) === false && rows.some(row => row?.inStock)) return [];
  return rows;
}

export function retailPageRecords(html, pageUrl) {
  if (!/^https?:\/\//i.test(pageUrl) || !hostOf(pageUrl) || typeof html !== 'string') return [];
  const records = extract(html, pageUrl).filter(Boolean);
  return new Set(records.map(r => variantKey(r).key)).size === records.length ? records : [];
}

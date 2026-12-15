import { hostOf, normalize, optionSignature, packageWeight, pathOf } from './identity.mjs';

const unknown = { grams: null, gramsVerified: true };
const plain = html => normalize(String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' '));
const single = xs => xs.length === 1 ? xs[0] : null;

// Never fill in a missing package from a Shopify shipping weight. For these
// two stores the net quantity is on the selected item or its package label.
export function shopifyNetWeight(host, product, variant, measured) {
  if (host !== 'zumrutkaraca.com' && host !== 'shop.arabicacoffee.com.tr') return null;
  if (!variant || !Array.isArray(product.options) || !product.options.length) return unknown;
  const axes = product.options.map(o => normalize(typeof o === 'string' ? o : o?.name));
  const title = plain(product.title);
  if (axes.some(axis => !/^(?:ogutum|ogutme|ogutulme turu|ogutum turu|ogutme turu|title|gramaj)$/.test(axis))
      || /\b(?:set|seti|paketleri|paket|adet|ikili|uclu|hediye|abonelik|kapsul|ekipman)\b|\d+\s*['’]?(?:li|lu)\b|\+/.test(title)) return unknown;
  if (measured.gramsVerified && !measured.grams) return unknown;
  const chosen = packageWeight(variant.title);
  const named = packageWeight(title);
  if ((chosen.gramsVerified && !chosen.grams) || (named.gramsVerified && !named.grams)
      || (chosen.grams && named.grams && chosen.grams !== named.grams)) return unknown;
  if (host === 'shop.arabicacoffee.com.tr') {
    // Multiple-order discounts are not independent single-package prices.
    return /\bkahve/.test(title) && named.grams ? named : unknown;
  }
  if (measured.gramsVerified) return measured;
  if (axes.some(axis => !/^(ogutum|ogutme|ogutum turu|ogutme turu)$/.test(axis))) return unknown;
  // Zümrüt's fermentation notes include day counts and brewing doses.
  // Require exactly one standalone package declaration in the owner's text.
  const body = String(product.body_html ?? '').replace(/<(?:br|\/p|\/div|\/li)\b[^>]*>/gi, '\n');
  const fields = body.split(/\r?\n/).map(plain).filter(line => /^gramaj\s*:/.test(line));
  const declaration = single(fields)?.match(/^gramaj\s*:\s*(\d+(?:[.,]\d+)?\s*(?:g|gr|gram|kg))\.?$/);
  if (!declaration) return unknown;
  const weight = packageWeight(declaration[1]);
  return weight.grams && packageWeight(plain(body)).grams === weight.grams ? weight : unknown;
}

// The store renders the package label outside body_html. It applies to all
// grinds only if the selected offer matches the same product in both feeds.
export function zumrutPageWeight(html, product, variant) {
  if (typeof html !== 'string' || !Number.isSafeInteger(product?.id) || product.id <= 0
      || !Number.isSafeInteger(variant?.id) || variant.id <= 0 || variant.product_id !== product.id
      || !product.title || !/^[a-z0-9-]+$/.test(product.handle || '') || typeof variant.available !== 'boolean'
      || !Array.isArray(product.options) || !Array.isArray(product.variants)) return null;
  const axis = single(product.options);
  const choices = axis?.values;
  const grind = /^(?:cekirdek|mokapot|filtre \/ v60|chemex \/ frenchpress|mokapot ogutum|filtre makina ogutum|frenchpress ogutum)$/;
  if (normalize(axis?.name) !== 'ogutum' || !Array.isArray(choices) || !choices.includes(variant.title)
      || !choices.every(label => grind.test(normalize(label))) || variant.option1 !== variant.title
      || variant.option2 != null || variant.option3 != null || choices.length !== product.variants.length
      || new Set(choices).size !== choices.length) return null;
  const selected = single(product.variants.filter(v => v?.id === variant.id));
  if (!selected || selected.title !== variant.title || selected.price !== variant.price
      || selected.available !== variant.available || !/^\d+(?:\.\d{1,2})?$/.test(variant.price)
      || !(Number(variant.price) > 0)) return null;

  const path = `/products/${product.handle}`;
  const url = `https://www.zumrutkaraca.com${path}`;
  const canonical = single([...html.matchAll(/<link\b[^>]*\srel="canonical"[^>]*\shref="([^"]+)"/gi)]);
  const main = single([...html.matchAll(/<product-info\b([^>]*)>([\s\S]*?)<\/product-info>/gi)]);
  if (canonical?.[1] !== url || !main || !main[1].includes(`data-product-id="${product.id}"`)
      || !main[1].includes(`data-url="${path}"`)) return null;
  const structured = single([...main[2].matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)]);
  if (!structured) return null;
  let group;
  try { group = JSON.parse(structured[1]); } catch { return null; }
  if (group?.['@type'] !== 'ProductGroup' || group.productGroupID !== String(product.id)
      || group.url !== url || group.name !== product.title || !Array.isArray(group.hasVariant)
      || group.hasVariant.length !== choices.length) return null;
  const suffix = `?variant=${variant.id}`;
  const item = single(group.hasVariant.filter(v => v?.['@id'] === path + suffix + '#variant'));
  const offer = item?.offers;
  const stock = variant.available ? 'InStock' : 'OutOfStock';
  if (item?.['@type'] !== 'Product' || item.name !== `${product.title} - ${variant.title}`
      || offer?.['@type'] !== 'Offer' || offer['@id'] !== path + suffix + '#offer'
      || offer.url !== url + suffix || offer.priceCurrency !== 'TRY' || offer.price !== variant.price
      || ![`https://schema.org/${stock}`, `http://schema.org/${stock}`].includes(offer.availability)) return null;

  const content = main[2].replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  const selector = single([...content.matchAll(/<select\b[^>]*name="options\[([^"]+)\]"[^>]*>([\s\S]*?)<\/select>/gi)]);
  if (selector?.[1] !== axis.name) return null;
  const labels = [...selector[2].matchAll(/<option\b[^>]*\svalue="([^"]*)"/gi)].map(m => m[1]);
  if (labels.length !== choices.length || !choices.every(label => labels.includes(label))) return null;
  const field = single([...content.matchAll(/<p\b[^>]*class="product__text\b[^"]*"[^>]*>([^<]*)<\/p>/gi)]
    .map(m => plain(m[1])).filter(text => /^gramaj\s*:/.test(text)));
  if (!/^gramaj\s*:\s*250\s*g$/.test(field || '')
      || packageWeight(plain([product.title, group.description, content].join(' '))).grams !== 250) return null;
  const declared = shopifyNetWeight('zumrutkaraca.com',
    { ...product, body_html: `${product.body_html || ''}\n${field}` }, variant, { gramsVerified: false });
  return declared.grams === 250 ? declared : null;
}

// Woo's unitless selector is only corroboration. Do not generalize "1000"
// to other coffees or to other stores. Match the existing seller/product/option
// and a unit-bearing package declaration on the current response.
export function oldJavaWeight(product, v, variationId) {
  const url = v?.permalink;
  if (String(product?.id) !== '668' || String(variationId) !== '671' || String(v?.id) !== '671'
      || plain(product.name) !== 'espresso barista collection / kolombiya'
      || plain(v.name) !== plain(product.name)
      || hostOf(product.permalink) !== 'oldjavacoffee.com' || hostOf(url) !== 'oldjavacoffee.com'
      || pathOf(product.permalink) !== '/urun/kolombiya-espresso-2' || pathOf(url) !== pathOf(product.permalink)) return unknown;
  const selector = single(new URL(url).searchParams.getAll('attribute_pa_agirlik'));
  const label = plain(v.variation).match(/^agirlik\s*:\s*(\d+)$/);
  if (!label || label[1] !== selector) return unknown;
  const text = plain([product.short_description, product.description].join(' '));
  const explicit = text.match(/(?:^|\s)(\d+(?:[.,]\d+)?\s*(?:kg|gr|gram|g))\s*[-–—]\s*yuksek hacim\b/);
  if (!explicit) return unknown;
  const weight = packageWeight(explicit[1]);
  return weight.grams === Number(selector) && packageWeight(text).grams === weight.grams ? weight : unknown;
}

const whirlUrl = /^https:\/\/shop\.thewhirl\.com\.tr\/alisveris\/urun\/[a-z0-9-]+\/?$/;
export function whirlProductUrls(html) {
  const links = [...String(html).matchAll(/<a\b[^>]*\shref=["']([^"']+)["']/gi)].map(m => m[1]);
  return [...new Set(links.filter(url => whirlUrl.test(url)))];
}

// The Whirl exposes a detail-page price and item ID, but no inventory.
// The order button alone says nothing about stock.
export function whirlPageRecords(html, url) {
  if (typeof html !== 'string' || !whirlUrl.test(url)) return [];
  const event = single([...html.matchAll(/window\.dataLayer\.push\((\{"event":"view_item",[^<\r\n]+?\})\);/g)]);
  if (!event) return [];
  let cart;
  try { cart = JSON.parse(event[1]).ecommerce; } catch { return []; }
  const item = Array.isArray(cart?.items) && single(cart.items);
  if (!item || item.item_list_id !== 'product_detail' || item.item_brand !== 'THEWHIRL'
      || cart.currency !== 'TRY' || cart.value !== item.price || !Number.isFinite(item.price) || item.price <= 0
      || item.quantity !== 1 || !/^[1-9]\d*$/.test(item.item_id) || typeof item.item_name !== 'string') return [];
  const title = html.match(/<title>([^<]+)\s+\| The Whirl Online Shop<\/title>/i)?.[1];
  const name = item.item_name.trim();
  if (title?.trim() !== name || !/\bkahve\b/.test(normalize(name))
      || /\b(?:kapsul|ekipman|surup|fincan|kupa|hediye|sos)\b/.test(normalize(name))) return [];
  const form = single([...html.matchAll(/<form\b[^>]*\sid=["']single["'][^>]*>([\s\S]*?)<\/form>/gi)])?.[1];
  if (!form || /<select\b/i.test(form)
      || single([...form.matchAll(/<input\b[^>]*\bname="id"[^>]*\bvalue="(\d+)"/g)])?.[1] !== String(item.item_id)
      || !/<input\b[^>]*\bname="adet"[^>]*\bvalue="1"/.test(form)) return [];
  const amount = single([...html.matchAll(/<div\b[^>]*class="[^"]*\bprice\b[^"]*"[^>]*>\s*((?:\d+|\d{1,3}(?:\.\d{3})+),\d{2})\s*₺\s*<\/div>/gi)])?.[1];
  if (!amount || Number(amount.replaceAll('.', '').replace(',', '.')) !== item.price) return [];
  const weight = packageWeight(name);
  const description = html.match(/<meta name="description" content="([^"]*)"/i)?.[1];
  if (!weight.grams || weight.grams !== packageWeight(description).grams) return [];
  return [{
    platform: 'html-meta', host: hostOf(url), platformProductId: String(item.item_id), platformVariantId: null,
    urlPath: pathOf(url), url, productName: name, variantTitle: '', ...weight, optionSignature: optionSignature(name),
    price: item.price, listPrice: null, inStock: null, currency: 'TRY', productType: null, descriptionText: ''
  }];
}

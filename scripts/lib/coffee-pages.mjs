import { hostOf, normalize, optionSignature, packageWeight, pathOf } from './identity.mjs';
import { availabilityToBool, extractJsonLdNodes, productNodesFrom } from './jsonld.mjs';
import { storeProductRecords } from './storefront-products.mjs';

// Single-SKU Ticimax pages place the selected item in product, not products[].
// Never apply the parent stock or main price to selectable variants.
function singleTicimax(html, url, { extractTicimaxModel, ticimaxRecordsFromModel }) {
  const model = extractTicimaxModel(html);
  const v = model?.product;
  if (!v || model.products != null || model.productVariantData != null || model.productActive !== true
      || model.productCurrency !== 'TRY' || model.fiyatGoster !== true || v.aktif !== true
      || !Number.isSafeInteger(v.id) || v.id <= 0 || v.id !== model.mainVariantId
      || !Number.isSafeInteger(model.productId) || model.productId <= 0 || model.productId !== v.urunKartiId
      || !Number.isInteger(v.stokAdedi) || v.stokAdedi < 0 || v.stokAdedi !== model.totalStockAmount
      || !/kahve/.test(normalize(model.productName)) || !packageWeight(model.productName).grams) return [];
  const [r] = ticimaxRecordsFromModel({ ...model, products: [v] }, url);
  if (!r || !Number.isFinite(model.productPriceKDVIncluded)
      || Math.round(model.productPriceKDVIncluded * 100) !== Math.round(r.price * 100)) return [];
  if (r.host === 'online.mehmetefendi.com') return [r];

  // Artukbey's prior single-package history uses the JSON-LD SKU.
  const items = productNodesFrom(extractJsonLdNodes(html));
  const p = items[0], offer = p?.offers;
  if (items.length !== 1 || !p.sku || p.sku !== v.stokKodu || p.sku !== model.stockCode
      || normalize(p.name) !== normalize(r.productName) || offer?.['@type'] !== 'Offer'
      || offer.url !== url || offer.priceCurrency !== 'TRY' || Number(offer.price) !== r.price
      || availabilityToBool(offer.availability) !== r.inStock) return [];
  return [{ ...r, platform: 'jsonld', platformProductId: p.sku, platformVariantId: null,
    optionSignature: optionSignature(r.productName) }];
}

function configurableProduct(html) {
  const configs = [];
  for (const m of html.matchAll(/<script type="text\/x-magento-init">([\s\S]*?)<\/script>/gi)) {
    try {
      const config = JSON.parse(m[1])?.['#product_addtocart_form']?.configurable?.spConfig;
      if (config) configs.push(config);
    } catch { /* unrelated or incomplete page component */ }
  }
  return configs.length === 1 ? configs[0] : null;
}

function manifesto(html, url) {
  const cfg = configurableProduct(html);
  const title = html.match(/<meta property="og:title"\s+content="([^"]+)"/i)?.[1];
  if (!cfg || !title || !/^[1-9]\d*$/.test(cfg.productId) || cfg.original_product_id !== cfg.productId
      || !html.includes('name="product" value="' + cfg.productId + '"')
      || !/<meta property="product:price:currency"\s+content="TRY"/i.test(html)) return [];
  const status = html.match(/<div class="product-info-stock-sku">\s*<div class="stock (available|unavailable)"/)?.[1];
  if (!status) return [];
  const productName = title.replace(/&#x([\da-f]{1,4});/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  const { grams } = packageWeight(productName);
  const heading = html.match(/<h1\b[^>]*>([\s\S]+?)<\/h1>/i)?.[1];
  if (!grams || packageWeight(heading?.replace(/<[^>]+>/g, ' ')).grams !== grams) return [];

  // The storefront advertises a starting price. Use only explicitly mapped
  // grind options and their own final prices and sale status.
  const attrs = Object.values(cfg.attributes ?? {});
  const grind = attrs[0];
  if (attrs.length !== 1 || grind?.code !== 'cm_ogutme' || !Array.isArray(grind.options)) return [];
  const rows = [];
  for (const opt of grind.options) {
    const id = opt?.products?.[0];
    const price = cfg.optionPrices?.[id]?.finalPrice?.amount;
    const sale = cfg.salable?.[grind.id]?.[opt?.id];
    if (!Array.isArray(opt?.products) || opt.products.length !== 1 || !/^[1-9]\d*$/.test(id)
        || typeof opt.label !== 'string' || !opt.label.trim() || !opt.id || !cfg.sku?.[id]
        || cfg.index?.[id]?.[grind.id] !== opt.id
        || !Number.isFinite(price) || price <= 0 || !Array.isArray(sale)
        || sale.some(s => s !== id) || rows.some(r => r.platformVariantId === id)) return [];
    rows.push({
      platform: 'magento', host: hostOf(url), platformProductId: cfg.productId, platformVariantId: id,
      url, urlPath: pathOf(url), productName, variantTitle: opt.label, optionSignature: optionSignature(opt.label),
      grams, gramsVerified: true, price, listPrice: null, currency: 'TRY', inStock: sale.includes(id),
      productType: 'Kahve', descriptionText: ''
    });
  }
  return rows.some(r => r.inStock) === (status === 'available') ? rows : [];
}

export function coffeePageRecords(html, pageUrl, ticimax) {
  const host = hostOf(pageUrl);
  if (!['artukbey.com', 'online.mehmetefendi.com', 'coffeemanifesto.com'].includes(host)) {
    return storeProductRecords(html, pageUrl);
  }
  const canonical = html.match(/<link\s+rel="canonical"\s+href="([^"]+)"/i)?.[1];
  const productUrl = /^https:\/\/[a-z0-9.-]+\/[a-z0-9/-]+$/;
  if (!productUrl.test(pageUrl) || !productUrl.test(canonical) || hostOf(canonical) !== host) return [];
  const path = pathOf(pageUrl);
  if (pathOf(canonical) !== path
      && !(host === 'coffeemanifesto.com' && path === '/cekirdeklerimiz' + pathOf(canonical))) return [];
  return host === 'coffeemanifesto.com' ? manifesto(html, canonical) : singleTicimax(html, canonical, ticimax);
}

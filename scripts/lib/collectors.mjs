/**
 * Platform toplayıcıları — kalıcı kimlik yakalayan sürüm.
 *
 * Eski scraper'lardan üç farkı var:
 *   1. platformProductId / platformVariantId saklanıyor (kimliğin tek dayanağı).
 *   2. SAYFALAMA yapılıyor. Eski kod Shopify'da yalnızca ilk 250 ürünü alıyordu;
 *      17 Ağustos denetiminde Montag'ın 33 → 254 ürüne sıçramasının sebebi bu.
 *   3. Stokta olmayan varyantlar ATILMIYOR, `inStock:false` olarak kaydediliyor.
 *      Stok çıkışı fiyat geçmişinin bir parçasıdır; satırı silmek geçmişi bozar.
 */
import { gzipSync, gunzipSync } from 'node:zlib';
import { hostOf, pathOf, normalize, firstPackageWeight, packageWeight, optionSignature, gramsFromWeightAttribute } from './identity.mjs';
import { extractJsonLdNodes, productNodesFrom, productLocaleAlternates, offersOf, toNumber, availabilityToBool, NON_PRODUCT_PATH, NON_PAGE_EXT } from './jsonld.mjs';
import { collectKahhveBrand } from './kahhve.mjs';
import { storefrontRequest as request } from './storefront-request.mjs';
import { countedPackage } from './package-count.mjs';
import { bundleWeight } from './bundle-weight.mjs';
import { kaaveCapsuleWeight, petraSetWeight } from './net-weight.mjs';
import { productStore, isStoreProduct, storeProductRecords } from './storefront-products.mjs';
import { coffeePageRecords } from './coffee-pages.mjs';
import { retailPageRecords } from './retail-pages.mjs';
import { retailStockRecords } from './retail-stock.mjs';
import { shopifyNetWeight, zumrutPageWeight, oldJavaWeight, whirlProductUrls, whirlPageRecords } from './merchant-weight.mjs';
import { collectShopierCoffee, isShopierCoffeeCatalog } from './shopier-coffee.mjs';
import { collectOctagon } from './octagon.mjs';
import { homesteadWeight, mocWeight, ikasSalePrice, offerPackages, fugaOptions, probadorStock } from './merchant-options.mjs';

function withBundleWeight(record) {
  const bundle = bundleWeight(record);
  return bundle ? { ...record, ...bundle } : record;
}

const clean = (value) => String(value || '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&(?:nbsp|amp|quot|#\d+);/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const stockBoolean = (value) => typeof value === 'boolean' ? value : null;
const stockQuantity = (value) => value != null && value !== '' && Number.isFinite(Number(value))
  ? Number(value) > 0 : null;

function collectDiagnostics() {
  return {
    attemptedPages: 0, failedPages: 0, truncated: false, errors: [],
    supersededJsonLdPaths: [], supersededJsonLdProductIds: []
  };
}

function notePageFailure(diagnostics, url, error, detail) {
  diagnostics.failedPages += 1;
  if (diagnostics.errors.length < 5) {
    diagnostics.errors.push({
      url, error: String(error?.message || error).slice(0, 200),
      ...(Number.isInteger(error?.status) ? { status: error.status } : {}),
      ...(error?.terminal ? { terminal: true } : {}),
      ...(error?.retryAt ? { retryAt: error.retryAt } : {}),
      ...detail
    });
  }
}

async function enumeratedPage(diagnostics, url, load) {
  diagnostics.attemptedPages += 1;
  try {
    return await load(url);
  } catch (error) {
    notePageFailure(diagnostics, url, error);
    return null;
  }
}

const num = (value) => {
  const parsed = Number(String(value ?? '').replace(/[^\d.,-]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.'));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

function variantUrl(productUrl, param, id) {
  if (id == null) return productUrl;
  const url = new URL(productUrl);
  url.searchParams.set(param, String(id));
  return url.href;
}

const COFFEE_TYPE = /^(?:coffee|kahve|(?:filtre|cekirdek|ogutulmus|turk|nitelikli|kavrulmus) kahve|kahve cekirdegi|roasted coffee|coffee beans?)$/;
const NON_COFFEE_TYPE = /\b(?:fincan\w*|kupa\w*|kavanoz\w*|tepsi\w*|lokumluk\w*|bardak\w*|ekipman|aksesuar|equipment|accessory|baklava|termos|machine|makine(?:si)?)\b/;

function shopifyPackWeight(product, variant, variantTitle, host, description) {
  const context = normalize(clean(product.title) + ' ' + clean(product.product_type));
  const measured = NON_COFFEE_TYPE.test(context)
    ? { grams: null, gramsVerified: true }
    : firstPackageWeight(variantTitle, clean(product.title));
  if (host === 'petracoffee.com') {
    const net = petraSetWeight(product, description, measured);
    if (net) return net;
  }
  const declared = shopifyNetWeight(host, product, variant, measured);
  if (declared) return declared;
  if (measured.gramsVerified) {
    if (host !== 'shazel.com.tr' || !measured.grams || (variantTitle && !/^\d+$/.test(variantTitle))) return measured;
    if (variantTitle && variant.option1 != null && variant.option1 !== variantTitle) {
      return { ...measured, packCount: null };
    }
    return countedPackage({
      host, platform: 'shopify', name: clean(product.title), label: variantTitle, grams: measured.grams,
      hasSingle: product.variants?.some(v => v.title === '1'), options: product.options
    }) ?? { ...measured, packCount: null };
  }
  if (host === 'homestead.coffee') return homesteadWeight(product, variant);
  const shippingWeight = Number(variant?.grams);
  // Shipping weight is an estimate for clearly categorized coffee. It cannot
  // replace an already known net weight.
  if (COFFEE_TYPE.test(normalize(product.product_type)) && shippingWeight >= 50 && shippingWeight <= 6000) {
    return { grams: Math.round(shippingWeight), gramsVerified: false };
  }
  if (shippingWeight > 0) return { grams: null, gramsVerified: true };
  return measured;
}

const sitemapLocs = (xml) => [...String(xml || '').matchAll(/<loc>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/loc>/gi)]
  .map((match) => match[1].replace(/&amp;/g, '&').trim())
  .filter(Boolean);

const PRODUCT_SITEMAP = /products?|urun(?:ler)?|catalog(?:ue)?/i;
const OTHER_SITEMAP = /image|video|post_tag|category|brand|blog|static|product[_-](?:tag|cat)|collection/i;
const PRODUCT_PAGE = /\/(?:products?|urun(?:ler)?|magaza|shop|kahve(?:ler)?|coffee)(?:\/|[-_])/i;
const COFFEE_PAGE = /kahve|coffee|espresso|filtre|filter|ethiopia|etiyopya|colombia|kolombiya|kenya|brazil|brezilya/i;
const EQUIPMENT_PAGE = /ekipman|equipment|bardak|kupa|mug|dripper|tarti|scale|kettle|server|aksesuar|accessor/i;

/** Ürün olma ihtimali yüksek URL'leri sitemap sırasından önce değerlendirir. */
export function rankCatalogUrls(urls) {
  return [...new Set(urls)]
    .filter((url) => !NON_PRODUCT_PATH.test(url) && !NON_PAGE_EXT.test(url))
    .map((url, index) => {
      try {
        const pathname = new URL(url).pathname;
        const score = (PRODUCT_PAGE.test(pathname) ? 2 : 0)
          + (COFFEE_PAGE.test(pathname) ? 2 : 0)
          - (EQUIPMENT_PAGE.test(pathname) ? 2 : 0);
        return { url, index, score };
      }
      catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ url }) => url);
}

async function discoverCatalogUrls(origin, {
  maxSitemaps = 12, diagnostics = collectDiagnostics(), loadHtml = requestHtml
} = {}) {
  const discovered = [];
  for (const sitemapPath of ['/sitemap.xml', '/sitemap_index.xml', '/wp-sitemap.xml']) {
    try {
      const xml = await loadHtml(`${origin}${sitemapPath}`, { retry: true });
      const locs = sitemapLocs(xml).filter(url => hostOf(url) === hostOf(origin));
      if (!/<sitemapindex/i.test(xml)) {
        discovered.push(...locs);
        if (locs.length) break;
        continue;
      }

      // Match the sitemap filename, not the store's name or a tracking query.
      const catalogs = locs.filter(url => !OTHER_SITEMAP.test(new URL(url).pathname.split('/').pop()));
      const likely = catalogs.filter(url => PRODUCT_SITEMAP.test(new URL(url).pathname.split('/').pop()));
      const candidates = likely.length ? likely : catalogs;
      const children = candidates.slice(0, maxSitemaps);
      diagnostics.truncated ||= candidates.length > maxSitemaps;
      const urls = [];
      for (const child of children) {
        const childXml = await enumeratedPage(diagnostics, child, (url) => loadHtml(url, { retry: true }));
        if (childXml) urls.push(...sitemapLocs(childXml).filter(url => hostOf(url) === hostOf(origin)));
      }
      if (urls.length) {
        if (likely.length) return rankCatalogUrls(urls);
        discovered.push(...urls);
        break;
      }
    } catch (error) {
      if (error.terminal || error.status === 429) throw error;
      // Bu sitemap yolu yok, sıradakini dene.
    }
  }

  // Bazı özel mağazalar ürün sitemap'i yayınlamıyor ama ana sayfada ürün
  // kartlarının gerçek bağlantıları bulunuyor. Yalnızca aynı host içindeki
  // bağlantılar eklenir; dış reklam/sosyal medya URL'leri taranmaz.
  try {
    const homepage = await loadHtml(origin);
    const host = hostOf(origin);
    for (const match of homepage.matchAll(/href=["']([^"'#]+)["']/gi)) {
      try {
        const url = new URL(match[1].replace(/&amp;/g, '&'), origin).href;
        if (hostOf(url) === host) discovered.push(url);
      } catch { /* geçersiz href */ }
    }
  } catch (error) {
    if (deniesAccess(error) || error.terminal || error.status === 429) throw error;
    // Sitemap çalışıyorsa geçici ana sayfa hatası kritik değil.
  }

  return rankCatalogUrls(discovered);
}

const metaContent = (html, key) => {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const first = new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${escaped}["'][^>]+content=["']([^"']+)["']`, 'i');
  const reversed = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name|itemprop)=["']${escaped}["']`, 'i');
  return clean(html.match(first)?.[1] || html.match(reversed)?.[1] || '');
};

/**
 * JSON-LD sunmayan mağazalarda schema.org mikroveri / OpenGraph ürün
 * meta alanlarını okur. Fiyat yalnızca açıkça ürün fiyatı olarak etiketli
 * alandan alınır; HTML gövdesindeki rastgele TL sayıları asla kullanılmaz.
 */
export function productFromHtmlMeta(html, pageUrl) {
  return htmlMetaRecordsFromPage(html, pageUrl)[0] ?? null;
}

export function htmlMetaRecordsFromPage(html, pageUrl) {
  const price = toNumber(metaContent(html, 'product:price:amount') || metaContent(html, 'price'));
  if (price === null) return [];
  const name = metaContent(html, 'og:title')
    || clean(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]);
  if (!name) return [];
  const description = metaContent(html, 'og:description') || metaContent(html, 'description');
  const attributeWeights = [...String(html).matchAll(/(?:value|data-value|aria-label)=["']([^"']*(?:\d{2,4}\s*(?:g|gr|gram)|\d+(?:[.,]\d+)?\s*kg)[^"']*)["']/gi)]
    .map((match) => match[1]).join(' ');
  // Next/React mağazaları varyantı HTML özniteliği yerine sayfaya gömülü
  // JSON içinde tutabiliyor. Yalnızca mevcut URL slug'ına ait ürün nesnesinin
  // yakınındaki gram alanı okunur; global öneri listesindeki ağırlıklar alınmaz.
  const slug = pathOf(pageUrl).split('/').filter(Boolean).pop() || '';
  const escapedSlug = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const embeddedWeight = String(html).match(new RegExp(
    `\\\\?"slug(?:Tr|En)?\\\\?":\\\\?"${escapedSlug}\\\\?"[\\s\\S]{0,8000}?\\\\?"gram\\\\?":\\\\?"([^"\\\\]+)`, 'i'
  ))?.[1] || '';
  const weightOptions = `${attributeWeights} ${embeddedWeight}`;
  const record = {
    platform: 'html-meta', host: hostOf(pageUrl),
    platformProductId: metaContent(html, 'product:retailer_item_id') || null,
    platformVariantId: null, urlPath: pathOf(pageUrl), url: pageUrl,
    productName: name, variantTitle: '',
    ...firstPackageWeight(name, embeddedWeight, description, attributeWeights),
    optionSignature: optionSignature(`${name} ${weightOptions}`),
    price, listPrice: null,
    inStock: availabilityToBool(metaContent(html, 'product:availability')),
    currency: metaContent(html, 'product:price:currency') || 'TRY',
    productType: null, descriptionText: description.slice(0, 400)
  };
  return record.host === 'fugacoffee.co' ? fugaOptions(html, record) : [record];
}

/* ------------------------------------------------------------------ Ticimax */

/** Sayfadaki `var productDetailModel = {...}` nesnesini güvenle ayırır. */
export function extractTicimaxModel(html) {
  const source = String(html || '');
  const marker = 'var productDetailModel = ';
  const start = source.indexOf(marker);
  if (start < 0) return null;
  const jsonStart = start + marker.length;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let i = jsonStart; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === '{') depth += 1;
    else if (char === '}' && --depth === 0) {
      try { return JSON.parse(source.slice(jsonStart, i + 1)); } catch { return null; }
    }
  }
  return null;
}

export function ticimaxRecordsFromModel(model, pageUrl) {
  if (!model?.productId || !model?.productName || !Array.isArray(model.products)) return [];
  const attributesByVariant = new Map();
  for (const attribute of model.productVariantData || []) {
    if (!attribute?.urunID) continue;
    if (!attributesByVariant.has(attribute.urunID)) attributesByVariant.set(attribute.urunID, []);
    attributesByVariant.get(attribute.urunID).push(attribute);
  }

  const candidates = model.products
    .filter((variant) => variant?.aktif !== false)
    .map((variant) => {
      const attributes = attributesByVariant.get(variant.id) || [];
      const weight = attributes.find((item) => /gramaj|miktar|weight|a[gğ]ırlık/i.test(item.ekSecenekTipiTanim || ''));
      const grind = attributes.find((item) => /öğüt|ogut|grind/i.test(item.ekSecenekTipiTanim || ''));
      const packageInfo = firstPackageWeight(weight?.tanim, model.productName, variant.stokKodu);
      const price = num(variant.urunSepetFiyatiStr || variant.urunFiyatiOrjinalStr)
        || (num(variant.urunSepetFiyati) && Math.round(num(variant.urunSepetFiyati) * (1 + Number(variant.kdvOrani || 0) / 100) * 100) / 100);
      const listPrice = num(variant.satisFiyatiStr);
      const grindLabel = clean(grind?.tanim || '');
      return {
        platform: 'ticimax', host: hostOf(pageUrl),
        platformProductId: String(model.productId), platformVariantId: String(variant.id),
        urlPath: pathOf(pageUrl), url: pageUrl,
        productName: clean(model.productName),
        variantTitle: clean([weight?.tanim, grindLabel].filter(Boolean).join(' — ')),
        ...packageInfo, optionSignature: optionSignature(grindLabel),
        price, listPrice: listPrice && price && listPrice > price ? listPrice : null,
        inStock: stockQuantity(variant.stokAdedi),
        currency: variant.paraBirimiKodu || variant.paraBirimi || 'TRY',
        productType: model.productType || null,
        descriptionText: clean(model.productShortDescription).slice(0, 400),
        representativeScore: /çekirdek|cekirdek|whole bean/i.test(grindLabel) ? 1 : 0
      };
    })
    .filter((record) => record.price !== null);

  // Öğütme fiyatı değiştirmiyorsa aynı gramaj/fiyat için onlarca eş kayıt
  // üretme. Varsa çekirdek varyantı, yoksa ilk aktif varyant temsilci olur.
  const byOffer = new Map();
  for (const record of candidates) {
    const key = `${record.grams ?? ''}|${record.price}`;
    const previous = byOffer.get(key);
    if (!previous || record.representativeScore > previous.representativeScore) byOffer.set(key, record);
  }
  return [...byOffer.values()].map(({ representativeScore, ...record }) => record);
}

export async function collectTicimax(origin, {
  maxPages = 250, concurrency = 6, diagnostics = collectDiagnostics(),
  loadHtml = requestHtml, discover = discoverCatalogUrls
} = {}) {
  const homepage = await loadHtml(origin);
  if (!/ticimax/i.test(homepage)) throw new Error('Ticimax imzası bulunamadı');
  const candidates = await discover(origin, { diagnostics, loadHtml });
  const urls = candidates.slice(0, maxPages);
  diagnostics.truncated ||= candidates.length > maxPages;
  const records = [];
  let cursor = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (cursor < urls.length) {
      const pageUrl = urls[cursor++];
      const html = await enumeratedPage(diagnostics, pageUrl, (url) => loadHtml(url, { retry: true }));
      if (!html) continue;
      const model = extractTicimaxModel(html);
      if (hostOf(pageUrl) === 'artukbey.com' && model?.product && !model.products) {
        records.push(...coffeePageRecords(html, pageUrl, { extractTicimaxModel, ticimaxRecordsFromModel }));
      } else {
        records.push(...ticimaxRecordsFromModel(model, pageUrl));
      }
    }
  }));
  return records;
}

/* ------------------------------------------------------------------ Shopify */

export async function collectShopify(origin, {
  maxPages = 20, diagnostics = collectDiagnostics(), retryFirstPage = false
} = {}) {
  const host = hostOf(origin);
  const records = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const url = `${origin}/products.json?limit=250&page=${page}`;
    const load = async (url) => {
      const payload = await request(url, { retry: page > 1 || retryFirstPage });
      if (!Array.isArray(payload?.products)) throw new Error('Shopify ürün listesi geçersiz');
      return payload.products;
    };
    const products = page === 1 ? await load(url) : await enumeratedPage(diagnostics, url, load);
    if (page === 1) diagnostics.attemptedPages += 1;
    if (!products?.length) break;

    for (const product of products) {
      const urlPath = `/products/${product.handle}`;
      const url = `${origin}${urlPath}`;
      const context = `${product.title} ${product.product_type || ''} ${(product.tags || []).join(' ')}`;
      const description = clean(product.body_html);
      const variants = product.variants?.length ? product.variants : [null];
      let detail;
      let missingWeight = false;

      for (const variant of variants) {
        const variantTitle = variant?.title && variant.title !== 'Default Title' ? variant.title : '';
        let weight = shopifyPackWeight(product, variant, variantTitle, host, description);
        if (host === 'zumrutkaraca.com' && !weight.grams && variant
            && /^[a-z0-9-]+$/.test(product.handle) && product.options?.length === 1
            && normalize(product.options[0]?.name) === 'ogutum') {
          // The label is outside the catalog description. Fetch once per product,
          // and never write an observation against an unverified package.
          const pageUrl = 'https://www.zumrutkaraca.com' + urlPath;
          if (detail === undefined) {
            diagnostics.attemptedPages++;
            try {
              detail = await requestHtml(pageUrl);
            } catch (error) {
              if (deniesAccess(error) || deferRequests(error)) throw error;
              notePageFailure(diagnostics, pageUrl, error);
              break;
            }
          }
          weight = zumrutPageWeight(detail, product, variant);
          if (!weight) {
            if (!missingWeight) notePageFailure(diagnostics, pageUrl, new Error('Seçili kahvenin gramajı doğrulanamadı'));
            missingWeight = true;
            continue;
          }
        }
        records.push(withBundleWeight({
          platform: 'shopify',
          host,
          platformProductId: String(product.id),
          platformVariantId: variant ? String(variant.id) : null,
          urlPath,
          url: variantUrl(url, 'variant', variant?.id),
          productName: clean(product.title),
          variantTitle: clean(variantTitle),
          ...weight,
          optionSignature: optionSignature(`${variantTitle} ${context}`),
          price: variant ? toNumber(variant.price) : null,
          listPrice: variant ? toNumber(variant.compare_at_price) : null,
          inStock: stockBoolean(variant?.available),
          currency: 'TRY',
          productType: product.product_type || null,
          descriptionText: description.slice(0, 400)
        }));
      }
    }
    if (products.length < 250) break;
    if (page === maxPages) diagnostics.truncated = true;
  }
  return records;
}

/* -------------------------------------------------------------- WooCommerce */

const wooPrice = (prices, value) => {
  const minor = Number(prices?.currency_minor_unit ?? 2);
  if (!Number.isInteger(minor) || minor < 0 || minor > 4 || !/^\d+$/.test(String(value ?? ''))) return null;
  const amount = Number(value) / (10 ** minor);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
};

// The public Store API supports products?type=variation&include=id,id.
// Count each requested variant in coverage, including omissions in a successful batch.
async function wooVariations(origin, tasks, diagnostics, concurrency) {
  const result = new Map();
  const api = origin + '/wp-json/wc/store/v1/products';
  let individual = tasks.length < 6;
  let stopped;
  const record = (task, variation) => {
    if (String(variation?.id) !== String(task.variationId) ||
        (variation.parent != null && String(variation.parent) !== String(task.product.id))) {
      throw new Error('WooCommerce varyant veya ana ürün kimliği beklenenle eşleşmiyor');
    }
    result.set(task.variationId, variation);
  };
  // Punta rejects the long variation query with HTTP 414.
  const batchSize = hostOf(origin) === 'puntacoffee.com' ? 5 : 50;
  for (let offset = 0; offset < tasks.length; offset += batchSize) {
    const group = tasks.slice(offset, offset + batchSize);
    if (!individual && !stopped) {
      const url = new URL(api);
      url.searchParams.set('type', 'variation');
      url.searchParams.set('per_page', String(group.length));
      url.searchParams.set('include', group.map(task => task.variationId).join(','));
      let batch;
      try {
        batch = await request(url.href, { retry: true });
        if (!Array.isArray(batch)) throw new Error('WooCommerce varyant listesi geçersiz');
      } catch (error) {
        if ([400, 404].includes(error.status)) individual = true;
        else stopped = error;
      }
      if (Array.isArray(batch)) {
        const byId = new Map(batch.map(v => [String(v.id), v]));
        for (const task of group) {
          diagnostics.attemptedPages++;
          try { record(task, byId.get(String(task.variationId))); }
          catch (error) { notePageFailure(diagnostics, api + '/' + task.variationId, error); }
        }
        continue;
      }
    }
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(concurrency, group.length) }, async () => {
      while (cursor < group.length) {
        const task = group[cursor++];
        const url = api + '/' + task.variationId;
        diagnostics.attemptedPages++;
        try {
          if (stopped) throw stopped;
          record(task, await request(url, { retry: true }));
        } catch (error) {
          if (error.status === 403 || error.status === 429 || error.terminal) stopped = error;
          notePageFailure(diagnostics, url, error);
        }
      }
    }));
  }
  return result;
}

export async function collectWoo(origin, {
  maxPages = 20, variationConcurrency = 2, diagnostics = collectDiagnostics(), retryFirstPage = false
} = {}) {
  const host = hostOf(origin);
  const records = [];

  for (let page = 1; page <= maxPages; page += 1) {
    const listingUrl = `${origin}/wp-json/wc/store/v1/products?per_page=100&page=${page}`;
    const load = async (url) => {
      const payload = await request(url, { retry: page > 1 || retryFirstPage });
      if (!Array.isArray(payload)) throw new Error('WooCommerce ürün listesi geçersiz');
      return payload;
    };
    const payload = page === 1 ? await load(listingUrl) : await enumeratedPage(diagnostics, listingUrl, load);
    if (page === 1) diagnostics.attemptedPages += 1;
    if (!payload?.length) break;

    // Değişken (variable) ürünlerde gramaj/öğütme gibi seçenekler WooCommerce
    // "attribute" sisteminde tutulur, ürün ADINDA DEĞİL — ana listedeki kayıt
    // bu yüzden grams'ı hiç içermeyebilir. Gerçek vaka: bir kavurucunun 14
    // gerçek kahve ürününün TAMAMI "Miktar: 250 Gr / 1000 Gr" seçeneğiyle
    // satılıyordu ama parseGrams(product.name) hep null dönüyor, ürünler o
    // yüzden sitede hiç görünmüyordu (bkz. GRAMS_MIN/MAX — ana listede grams
    // yoksa varyant sessizce dışarıda kalıyordu). Değişken ürünün HER
    // varyasyonunu kendi fiyatı + gramaj etiketiyle ayrı ayrı çekiyoruz;
    // Store API varyasyonları da normal bir "product" kaynağı gibi sunuyor
    // (GET /products/{varyasyonId}), o yüzden ekstra bir uç nokta gerekmiyor.
    const variableProducts = payload.filter((p) => p.type === 'variable' && Array.isArray(p.variations) && p.variations.length);
    const otherProducts = payload.filter((p) => !variableProducts.includes(p));

    for (const product of otherProducts) {
      const context = `${product.name} ${(product.categories || []).map((c) => c.name).join(' ')}`;
      records.push(withBundleWeight({
        platform: 'woocommerce',
        host,
        platformProductId: String(product.id),
        platformVariantId: null,
        urlPath: pathOf(product.permalink),
        url: product.permalink,
        productName: clean(product.name),
        variantTitle: '',
        ...packageWeight(product.name),
        optionSignature: optionSignature(context),
        price: wooPrice(product.prices, product.prices?.price),
        listPrice: wooPrice(product.prices, product.prices?.regular_price),
        inStock: stockBoolean(product.is_in_stock),
        currency: product.prices?.currency_code || 'TRY',
        productType: (product.categories || []).map((c) => c.name).join(' / ') || null,
        descriptionText: clean(product.short_description || product.description).slice(0, 400)
      }));
    }

    // Her varyasyonun ham `attributes` dizisi (ör. [{name:'Gramaj', value:'500'}])
    // ana ürünün listesindeki `variations[]` girdisinde geliyor — tekil
    // varyasyon uç noktası (`/products/{id}`) bunu boş döndürüyor, o yüzden
    // burada, listeden, yanımıza alıyoruz.
    const variationTasks = variableProducts.flatMap((product) => product.variations.map((v) => ({ product, variationId: v.id, rawAttributes: v.attributes })));
    const offers = await wooVariations(origin, variationTasks, diagnostics, variationConcurrency);
    for (const { product, variationId, rawAttributes } of variationTasks) {
      const v = offers.get(variationId);
      if (!v) continue;
      const label = v.variation || ''; // ör. "Miktar: 250 Gr" — WooCommerce'in hazır insan-okunur özeti
      const context = `${label} ${product.name} ${(product.categories || []).map((c) => c.name).join(' ')}`;
      // Bazı mağazalar gramajı birimsiz saklıyor (ör. "Gramaj: 1000") —
      // parseGrams birim arayan bir regex kullandığı için bunu kaçırır;
      // bu durumda ham özniteliğe (ör. [{name:'Gramaj', value:'1000'}])
      // düşüyoruz (bkz. gramsFromWeightAttribute).
      const labelWeight = packageWeight(label);
      const attributeWeight = gramsFromWeightAttribute(rawAttributes);
      let packageInfo = labelWeight.gramsVerified
        ? labelWeight
        : attributeWeight
          ? { grams: attributeWeight, gramsVerified: true }
          : packageWeight(product.name);
      if (host === 'oldjavacoffee.com' && !packageInfo.gramsVerified && !packageInfo.grams) {
        packageInfo = oldJavaWeight(product, v, variationId);
      }
      if (host === 'coffeemamma.com.tr' && /^adet\s*:/i.test(label.trim())) {
        const pack = !labelWeight.gramsVerified && !attributeWeight && countedPackage({
          host, platform: 'woocommerce', name: product.name, label, grams: packageInfo.grams, options: rawAttributes
        });
        packageInfo = pack || { ...packageInfo, packCount: null };
      }
      records.push(withBundleWeight({
        platform: 'woocommerce',
        host,
        platformProductId: String(product.id),
        platformVariantId: String(variationId),
        urlPath: pathOf(product.permalink),
        url: v.permalink || product.permalink,
        productName: clean(product.name),
        variantTitle: clean(label),
        ...packageInfo,
        optionSignature: optionSignature(context),
        price: wooPrice(v.prices, v.prices?.price),
        listPrice: wooPrice(v.prices, v.prices?.regular_price),
        inStock: stockBoolean(v.is_in_stock),
        currency: v.prices?.currency_code || 'TRY',
        productType: (product.categories || []).map((c) => c.name).join(' / ') || null,
        descriptionText: clean(product.short_description || product.description).slice(0, 400)
      }));
    }

    if (payload.length < 100) break;
    if (page === maxPages) diagnostics.truncated = true;
  }
  return records;
}

/* --------------------------------------------------------------------- ikas */

/** ikas Next.js gömülü verisinden ürünü çıkarır. */
function nextData(html) {
  const match = html.match(/<script[^>]+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!match) return null;
  try { return JSON.parse(match[1]); } catch { return null; }
}

const isProductShape = (node) => !!(node && typeof node === 'object' && node.id && node.name && Array.isArray(node.variants));

// Bir ürün sayfasının Next.js veri ağacında sayfanın kendi ürününün YANINDA
// "önerilen ürün / birlikte alınır" gibi site-geneli widget'lar da bulunabilir.
// Bu widget'lar her sayfada aynı ürünü taşıdığı için, isim tabanlı arama onları
// sayfanın kendi ürünüyle karıştırıp tüm siteyi tek kimliğe düşürebilir
// (theflavour.com.tr'de 125 sayfa → 1 kimlik olarak yaşandı). Bu yüzden:
//   1) tekil "product" alanına öncelik veriyoruz,
//   2) birden fazla "ürün gibi" öğe taşıyan dizileri (= liste widget'ı) hiç
//      taramıyoruz.
const WIDGET_KEY = /^(related|recommended|suggested|crossSell|upSell|upsell|bundle|similar|alternative)/i;

function findProduct(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 12) return null;

  if (Array.isArray(node)) {
    if (node.filter(isProductShape).length > 1) return null; // liste widget'ı, atla
    for (const item of node) {
      const found = findProduct(item, depth + 1);
      if (found) return found;
    }
    return null;
  }

  if (isProductShape(node.product)) return node.product;
  if (isProductShape(node)) return node;

  for (const [key, value] of Object.entries(node)) {
    if (WIDGET_KEY.test(key)) continue;
    const found = findProduct(value, depth + 1);
    if (found) return found;
  }
  return null;
}

export async function collectIkasProduct(pageUrl, { retry = false } = {}) {
  const html = await request(pageUrl, { type: 'html', retry });
  return ikasRecordsFromHtml(html, pageUrl);
}

export function ikasRecordsFromHtml(html, pageUrl) {
  const product = findProduct(nextData(html)?.props);
  if (!product) return [];

  const host = hostOf(pageUrl);
  const urlPath = pathOf(pageUrl);
  const fallback = host === 'moc.com.tr' ? mocWeight(clean(product.description)) : null;
  return (product.variants || []).map((variant) => {
    const values = (variant.variantValues || []).map((value) => value.name).join(' ');
    const measured = firstPackageWeight(values, product.name);
    const acrossStores = Array.isArray(variant.stocks) && variant.stocks.length
      && variant.stocks.every((item) => stockQuantity(item.stockCount) !== null)
      ? variant.stocks.reduce((sum, item) => sum + Number(item.stockCount), 0) : null;
    return {
      platform: 'ikas',
      host,
      platformProductId: String(product.id),
      platformVariantId: String(variant.id),
      urlPath,
      url: variantUrl(pageUrl, 'vid', variant.id),
      productName: clean(product.name),
      variantTitle: clean(values),
      ...(fallback && !measured.gramsVerified ? fallback : measured),
      optionSignature: optionSignature(`${values} ${product.name}`),
      price: num(variant.prices?.[0]?.sellPrice ?? variant.price),
      listPrice: num(variant.prices?.[0]?.buyPrice ?? null),
      ...(['twentysixcoffeeworks.com', 'wholebeancoffee.co'].includes(host) ? ikasSalePrice(variant) : {}),
      inStock: variant.isActive === false ? false : stockQuantity(variant.stock ?? acrossStores),
      currency: 'TRY',
      productType: (product.categories || []).map((c) => c.name).join(' / ') || null,
      descriptionText: clean(product.description).slice(0, 400)
    };
  });
}

export async function collectIkas(origin, { maxProducts = 400, diagnostics = collectDiagnostics() } = {}) {
  const xml = await request(`${origin}/products.xml`, { type: 'html' });
  const host = hostOf(origin);
  const candidates = sitemapLocs(xml).filter(url =>
    !['twentysixcoffeeworks.com', 'wholebeancoffee.co'].includes(host) || sameShop(host, url));
  const urls = candidates.slice(0, maxProducts);
  diagnostics.truncated ||= candidates.length > maxProducts;

  const records = [];
  let cursor = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (cursor < urls.length) {
      const index = cursor;
      cursor += 1;
      const found = await enumeratedPage(diagnostics, urls[index], async (url) => {
        const variants = await collectIkasProduct(url, { retry: true });
        if (!variants.length) throw new Error('Ürün sayfasında ikas varyantları bulunamadı');
        return variants;
      });
      if (found) records.push(...found);
    }
  }));
  return records;
}

/* ------------------------------------------------------------ JSON-LD (fallback) */

/**
 * Shopify/Woo/ikas API'si olmayan siteler için son çare: sitemap'i gez,
 * her sayfadaki schema.org Product/Offer JSON-LD'sini oku.
 *
 * BİLEREK yapılmayan şey: HTML gövdesinde "₺"/"TL" geçen sayıları regex ile
 * avlamak. Bu yöntem eski scraper'da sahte fiyatların %79'unun kaynağıydı
 * (bkz. price-rules.mjs üstündeki not). Sadece yapısal Offer.price alanına
 * güveniliyor; JSON-LD yoksa o sayfadan hiç fiyat üretilmiyor — "yanlış
 * fiyat"tan "fiyat yok" her zaman daha iyidir.
 */
export async function collectJsonLdSite(origin, {
  maxPages = 150, concurrency = 5, diagnostics = collectDiagnostics(), knownJsonLdProductIds = [],
  loadHtml = requestHtml, discover = discoverCatalogUrls
} = {}) {
  const host = hostOf(origin);
  const discovered = (await discover(origin, { diagnostics, loadHtml })).filter((url) => hostOf(url) === host);
  const paths = new Set(discovered.map(pathOf));
  const localeAlternates = new Set(discovered.filter((url) => {
    const localized = pathOf(url).match(/^\/(?:en|id|de|fr|ar|ru)(\/.+)$/);
    return localized && (paths.has(localized[1]) || paths.has('/tr' + localized[1]));
  }));
  const candidates = [...discovered.filter((url) => !localeAlternates.has(url)), ...localeAlternates];
  const urls = candidates.slice(0, maxPages);
  diagnostics.truncated ||= candidates.length > maxPages;
  const pages = [];
  let cursor = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (cursor < urls.length) {
      const index = cursor;
      cursor += 1;
      const pageUrl = urls[index];
      const html = await enumeratedPage(diagnostics, pageUrl, (url) => loadHtml(url, { retry: true }));
      if (!html) continue;
      // The first Product is the main item. Later blocks may describe widgets.
      const [product] = productNodesFrom(extractJsonLdNodes(html));
      if (product && clean(product.name)) pages[index] = {
        url: pageUrl, path: pathOf(pageUrl), product, alternateUrls: productLocaleAlternates(html, pageUrl),
        packages: offerPackages(host, html, pageUrl, product),
        retail: host === 'fabriekcoffee.com' && /^\/tr\/products\//.test(pathOf(pageUrl))
          ? retailPageRecords(html, pageUrl) : []
      };
    }
  }));

  const observedPaths = new Set(pages.filter(Boolean).map((page) => page.path));
  const confirmedAlternates = new Set();
  for (const page of pages.filter(Boolean)) {
    const preferred = page.alternateUrls.get('tr') || page.alternateUrls.get('tr-tr') || page.alternateUrls.get('x-default');
    const preferredPath = pathOf(preferred);
    if (!observedPaths.has(preferredPath)) continue;
    if (page.path !== preferredPath) confirmedAlternates.add(page.path);
    for (const alternate of page.alternateUrls.values()) {
      const aliasPath = pathOf(alternate);
      if (aliasPath !== preferredPath) confirmedAlternates.add(aliasPath);
    }
  }
  const primaryPages = pages.filter((page) => page && !confirmedAlternates.has(page.path));
  const productIds = new Map();
  for (const page of primaryPages) {
    const id = jsonLdProductId(page.product);
    if (!id) continue;
    if (!productIds.has(id)) productIds.set(id, new Set());
    productIds.get(id).add(page.path);
  }

  const records = [];
  const supersededPaths = new Set();
  const knownCollisions = new Set(knownJsonLdProductIds);
  const resolvedPathsByProductId = new Map();
  for (const page of primaryPages) {
    if (page.retail.length) {
      records.push(...page.retail);
      continue;
    }
    const productId = jsonLdProductId(page.product);
    const reusedProductId = knownCollisions.has(productId) || productIds.get(productId)?.size > 1;
    const offers = offersOf(page.product);
    const name = clean(page.product.name);
    const description = clean(page.product.description);
    const skus = offers.map((offer) => clean(offer.sku));
    const byOffer = new Map();
    const conflicts = new Set();
    const samples = [];
    let missingPrices = 0;
    for (const [index, offer] of offers.entries()) {
      const price = toNumber(offer.price);
      const offerName = clean(offer.name);
      const label = offerName.startsWith(name) ? offerName.slice(name.length).trim() : offerName;
      const primary = firstPackageWeight(label, name);
      const measured = primary.gramsVerified ? primary : page.packages?.[index] ?? packageWeight(description);
      const packageInfo = host === 'kaave.com.tr' && offers.length === 1
        ? kaaveCapsuleWeight(productId, name, measured) : measured;
      const sku = skus[index];
      const uniqueSku = sku && skus.indexOf(sku) === skus.lastIndexOf(sku);
      const platformVariantId = uniqueSku ? sku : offers.length > 1 && packageInfo.grams
        ? 'net-' + packageInfo.grams : null;
      const offerIdentity = platformVariantId || '';
      if (samples.length < 5) samples.push({
        key: offerIdentity.slice(0, 60) || null,
        price: typeof offer.price === 'number' || typeof offer.price === 'string'
          ? String(offer.price).slice(0, 30) : null,
        grams: packageInfo.grams, sku: sku.slice(0, 60) || null
      });
      if (price === null) {
        missingPrices += 1;
        continue;
      }
      if (offers.length > 1 && !platformVariantId) {
        conflicts.add('missing-offer-identity');
        continue;
      }
      const record = {
        platform: 'jsonld', host,
        platformProductId: reusedProductId ? null : productId,
        platformVariantId,
        offerIdentity: offers.length > 1 && uniqueSku ? sku : '',
        urlPath: page.path,
        url: jsonLdOfferUrl(offer.url, page.url),
        productName: name, variantTitle: offers.length > 1 ? label : '',
        ...packageInfo, optionSignature: optionSignature(label) || optionSignature(name),
        price, listPrice: null,
        inStock: availabilityToBool(offer.availability),
        currency: offer.priceCurrency || page.product.offers?.priceCurrency || 'TRY',
        productType: typeof page.product.category === 'string' ? page.product.category : null,
        descriptionText: description.slice(0, 400)
      };
      const prior = byOffer.get(offerIdentity);
      if (prior && (prior.price !== record.price || prior.currency !== record.currency || prior.inStock !== record.inStock)) {
        conflicts.add(offerIdentity);
      }
      byOffer.set(offerIdentity, offers.length === 1 ? withBundleWeight(record) : record);
    }
    if (conflicts.size || missingPrices) {
      notePageFailure(diagnostics, page.url, 'JSON-LD tekliflerinde geçerli fiyat veya ayırt edici varyant eksik',
        { offerSamples: samples, conflicts: [...conflicts].slice(0, 5), missingPrices });
    }
    const pageRecords = [...byOffer].filter(([key]) => !conflicts.has(key)).map(([, record]) => record);
    records.push(...pageRecords);
    if (!pageRecords.length || conflicts.size || missingPrices) continue;
    if (offers.length > 1 || reusedProductId) supersededPaths.add(page.path);
    const preferred = page.alternateUrls.get('tr') || page.alternateUrls.get('tr-tr') || page.alternateUrls.get('x-default');
    for (const [locale, alias] of page.alternateUrls) {
      const aliasPath = pathOf(alias);
      if (pathOf(preferred) === page.path && !/^tr(?:-|$)/.test(locale) && locale !== 'x-default'
        && aliasPath !== page.path && aliasPath !== '/') {
        supersededPaths.add(aliasPath);
      }
    }
    if (reusedProductId) {
      if (!resolvedPathsByProductId.has(productId)) resolvedPathsByProductId.set(productId, new Set());
      resolvedPathsByProductId.get(productId).add(page.path);
    }
  }
  diagnostics.supersededJsonLdPaths = [...supersededPaths];
  diagnostics.supersededJsonLdProductIds = [...resolvedPathsByProductId]
    .filter(([id, paths]) => paths.size > 1 && paths.size === productIds.get(id)?.size)
    .map(([id]) => id);
  return records;
}

function jsonLdProductId(product) {
  const id = product.sku || product.productID || product.mpn;
  return typeof id === 'number' || typeof id === 'string' ? String(id).trim() || null : null;
}

function jsonLdOfferUrl(offerUrl, pageUrl) {
  if (typeof offerUrl !== 'string' || !offerUrl) return pageUrl;
  try {
    const url = new URL(offerUrl, pageUrl);
    if (hostOf(url) === hostOf(pageUrl) && pathOf(url) === pathOf(pageUrl)) return url.href;
  } catch { /* Keep the confirmed product link. */ }
  return pageUrl;
}

export async function collectHtmlMetaSite(origin, {
  maxPages = 150, concurrency = 5, diagnostics = collectDiagnostics(),
  loadHtml = requestHtml, discover = discoverCatalogUrls
} = {}) {
  const discovered = await discover(origin, { diagnostics, loadHtml });
  // The sitemap lists only the parent. The shop also publishes this specific
  // selection with its own stock, SKU, weight and price.
  const parent = '/urun/kuru-kahve-ogutulmus-arabica-turk-kahvesi';
  const site = hostOf(origin);
  const prefix = [];
  if (site === 'sanalbaharat.com' && discovered.some(u => pathOf(u) === parent)) {
    prefix.push('https://www.sanalbaharat.com' + parent + '-cekirdek-koyu-kavrum-250-gr');
  }
  if (site === 'espressoperfetto.com' && discovered.some(u => pathOf(u) === '/urun/rocky-mountains-blend')) {
    prefix.push('https://www.espressoperfetto.com/urun/rocky-mountains-blend-250-gr');
  }
  if (site === 'kahve.com') {
    prefix.push(...discovered.filter(u => pathOf(u).startsWith('/urun/moliendo-')));
  }
  const candidates = prefix.length ? [...new Set([...prefix, ...discovered])] : discovered;
  const urls = candidates.slice(0, maxPages);
  diagnostics.truncated ||= candidates.length > maxPages;
  const records = [];
  let cursor = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (cursor < urls.length) {
      const pageUrl = urls[cursor++];
      const html = await enumeratedPage(diagnostics, pageUrl, (url) => loadHtml(url, { retry: true }));
      if (!html) continue;
      const host = hostOf(pageUrl);
      if (host === 'kahve.com' || host === 'espressoperfetto.com') {
        const base = htmlMetaRecordsFromPage(html, pageUrl);
        const verified = retailStockRecords(html, pageUrl, base[0]);
        records.push(...(verified.length ? verified : base.map(record => ({ ...record, inStock: null }))));
        continue;
      }
      const selected = host === 'coffeemanifesto.com' ? coffeePageRecords(html, pageUrl)
        : host === 'sanalbaharat.com' ? retailPageRecords(html, pageUrl) : [];
      records.push(...(selected.length ? selected : htmlMetaRecordsFromPage(html, pageUrl)));
    }
  }));
  return records;
}

/* ------------------------------------------------------------------- Wix */

/** Wix'in SSR sırasında sayfaya koyduğu mağaza ürünlerini bulur. */
export function extractWixProducts(html) {
  const match = String(html || '').match(/<script[^>]*id=["']wix-warmup-data["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!match) return [];
  try {
    const root = JSON.parse(match[1]);
    const stack = [root];
    const visited = new Set();
    const products = [];
    while (stack.length) {
      const value = stack.pop();
      if (!value || typeof value !== 'object' || visited.has(value)) continue;
      visited.add(value);
      if (value.id && value.name && Array.isArray(value.options)
        && Array.isArray(value.productItems) && Number.isFinite(Number(value.price))) {
        products.push(value);
      }
      stack.push(...Object.values(value));
    }
    return products;
  } catch {
    return [];
  }
}

function wixFixedPackageGrams(product) {
  const weights = new Set();
  for (const section of Array.isArray(product.additionalInfo) ? product.additionalInfo : []) {
    let richText;
    try { richText = JSON.parse(section.description); } catch { continue; }
    for (const paragraph of Array.isArray(richText?.nodes) ? richText.nodes : []) {
      if (paragraph?.type !== 'PARAGRAPH' || !Array.isArray(paragraph.nodes)) continue;
      const text = paragraph.nodes.map((node) => node?.textData?.text || '').join('');
      const field = normalize(text).match(/^(?:net agirlik|net agirligi|paket(?: agirligi| gramaji)?|gramaj)\s*:\s*(.+)$/);
      if (!field) continue;
      const { grams } = packageWeight(field[1]);
      if (!grams) return null;
      weights.add(grams);
    }
  }
  return weights.size === 1 ? [...weights][0] : null;
}

export function wixRecordsFromProducts(products, origin) {
  const host = hostOf(origin);
  const byAmount = host === 'lagetomcoffee.com' || host === 'oldschooltr.com';
  const records = [];
  for (const product of products) {
    const name = clean(product.name);
    if (!name) continue;
    const weightOption = product.options.find((option) => byAmount
      ? normalize(option.title) === 'miktar' && normalize(option.key) === 'miktar'
      : /ağırlık|agirlik|gramaj|paket|size|weight/i.test(`${option.title || ''} ${option.key || ''}`));
    if (byAmount && (!weightOption || !Array.isArray(weightOption.selections)
        || product.isVisible !== true || product.currency !== 'TRY')) continue;
    if (byAmount) {
      const ids = weightOption.selections.map(s => String(s?.id));
      // Miktar can also mean piece count. Every size must carry its own unit,
      // and the option IDs must not collide with a grind selector.
      if (new Set(ids).size !== ids.length
          || product.options.some(o => o !== weightOption && o.selections?.some(s => ids.includes(String(s?.id))))
          || weightOption.selections.some(s => {
            const g = packageWeight(s?.value).grams;
            return !g || s.id == null || [s.description, s.key].some(t => {
              const other = packageWeight(t);
              return other.gramsVerified && other.grams !== g;
            });
          })) continue;
    }
    const weightBySelection = new Map((weightOption?.selections || [])
      .map((selection) => [String(selection.id), firstPackageWeight(selection.value, selection.description, selection.key).grams])
      .filter(([, grams]) => grams));
    const fixedGrams = weightOption ? null : wixFixedPackageGrams(product);
    const urlPart = clean(product.urlPart || product.slug || '');
    const url = urlPart ? new URL(`/product-page/${urlPart}`, origin).href : origin;
    const base = {
      platform: 'wix', host,
      platformProductId: String(product.id),
      urlPath: pathOf(url), url,
      productName: name,
      productType: product.productType || null,
      descriptionText: clean(product.description).slice(0, 400),
      currency: product.currency || 'TRY'
    };

    // Wix her öğütüm biçimi için ayrı varyant üretir. Aynı gramaj/fiyattan
    // yalnızca bir kayıt tutup mümkünse çekirdek seçeneğini tercih ediyoruz.
    const grouped = new Map();
    for (const item of product.productItems) {
      if (item.isVisible === false) continue;
      const selections = (item.optionsSelections || []).map(String);
      if (byAmount && (item.isVisible !== true || !item.id || selections.filter(id => weightBySelection.has(id)).length !== 1)) continue;
      const weightId = selections.find((id) => weightBySelection.has(id));
      const grams = weightBySelection.get(weightId) ?? fixedGrams;
      const price = num(item.price);
      if (!grams || !price) continue;
      const optionValues = product.options.flatMap((option) => (option.selections || [])
        .filter((selection) => selections.includes(String(selection.id)))
        .map((selection) => clean(selection.value || selection.description || selection.key)));
      const variantTitle = optionValues.join(' / ');
      const inStock = item.inventory?.status === 'in_stock' ? true
        : item.inventory?.status === 'out_of_stock' ? false : null;
      const score = (inStock === true ? 4 : inStock === null ? 2 : 0) + Number(/çekirdek|cekirdek|whole bean/i.test(variantTitle));
      const key = `${grams}|${price}`;
      if (!grouped.has(key) || grouped.get(key).score < score) {
        grouped.set(key, { score, record: {
          ...base,
          platformVariantId: String(item.id),
          variantTitle,
          grams, gramsVerified: true,
          optionSignature: optionSignature(variantTitle),
          price,
          listPrice: num(item.comparePrice) > price ? num(item.comparePrice) : null,
          inStock
        } });
      }
    }
    records.push(...[...grouped.values()].map(({ record }) => record));

    // Wix kategori modelinde seçili/varsayılan varyant bazen productItems'tan
    // çıkarılıp yalnızca ana product.price olarak veriliyor. Bu, MeetLab'de
    // 250 g varsayılanı listeden kaybederken 1 kg varyantını bırakıyordu.
    // Ana fiyatı yalnızca ilk gramaj seçimi henüz üretilmediyse ekliyoruz.
    const firstWeight = [...weightBySelection.entries()][0];
    const representedGrams = new Set([...grouped.values()].map(({ record }) => record.grams));
    if (!byAmount && firstWeight && !representedGrams.has(firstWeight[1])) {
      const [selectionId, grams] = firstWeight;
      const price = num(product.price);
      if (grams && price) records.push({
        ...base, platformVariantId: `base-${selectionId}`, variantTitle: '', grams, gramsVerified: true,
        optionSignature: optionSignature(name), price,
        listPrice: num(product.comparePrice) > price ? num(product.comparePrice) : null,
        inStock: stockBoolean(product.isInStock)
      });
    }
  }
  return records;
}

export async function collectWix(origin, { diagnostics = collectDiagnostics(), loadHtml = requestHtml } = {}) {
  const homepage = await loadHtml(origin);
  const candidates = new Set([origin]);
  for (const match of homepage.matchAll(/href=["']([^"'#]+)["']/gi)) {
    try {
      const url = new URL(match[1].replace(/&amp;/g, '&'), origin);
      if (hostOf(url.href) === hostOf(origin)
        && /kahve|coffee|shop|store|magaza|mağaza|products?|urun|ürün/i.test(url.pathname)) candidates.add(url.href);
    } catch { /* geçersiz bağlantı */ }
  }

  const ranked = [...candidates].sort((a, b) => {
    const pathA = pathOf(a), pathB = pathOf(b);
    const score = (path) => (/product-page/i.test(path) ? -2 : 0)
      + (/kahveler|coffees?|shop|store|magaza|mağaza|products?|urunler|ürünler/i.test(path) ? 2 : 0);
    return score(pathB) - score(pathA);
  });
  const byId = new Map();
  const candidatesToRead = ranked.slice(0, 30);
  diagnostics.truncated ||= ranked.length > candidatesToRead.length;
  for (const [index, url] of candidatesToRead.entries()) {
    const html = url === origin ? homepage : await enumeratedPage(diagnostics, url, (url) => loadHtml(url, { retry: true }));
    if (!html) continue;
    const found = extractWixProducts(html);
    for (const product of found) {
      byId.set(String(product.id), product);
    }
    // A category warmup payload may omit other categories and pagination.
    if (found.length > 1) {
      diagnostics.truncated ||= index < candidatesToRead.length - 1;
      break;
    }
  }
  return wixRecordsFromProducts([...byId.values()], origin);
}

/* -------------------------------------------------------------- Enjekte */

/** Enjekte mağaza kategori HTML'indeki ürün/varyant kartlarını ayrıştırır. */
export function enjekteRecordsFromHtml(html, pageUrl) {
  const host = hostOf(pageUrl);
  const chunks = String(html || '').split(/<div class=["']products-lists["']>/i).slice(1);
  const records = [];

  for (const chunk of chunks) {
    const productId = chunk.match(/class=["']variantprices\s+variantprices(\d+)["']/i)?.[1];
    const href = chunk.match(/<a[^>]+class=["']image["'][^>]+href=["']([^"']+)["']/i)?.[1];
    const name = clean(chunk.match(/<div class=["']name["']>([\s\S]*?)<\/div>/i)?.[1]);
    if (!productId || !href || !name) continue;

    const url = new URL(href.replace(/&amp;/g, '&'), pageUrl).href;
    const priceByVariant = new Map();
    const stockByVariant = new Map();
    // Missing price markup must not borrow the next variant's price and combine
    // it with this variant's stock. Probador places both on the same card.
    const cards = host === 'probadorcolectiva.com'
      ? /<div class=["']variantprice(?:\s+active)?["'][^>]*id=["']variantprice(\d+)["'][^>]*>\s*<div class=["']price["']>\s*(?:<small>₺<\/small>\s*)?<span>([^<]+)<\/span>\s*<samp>([^<]+)<\/samp>/gi
      : /<div class=["']variantprice(?:\s+active)?["'][^>]*id=["']variantprice(\d+)["'][^>]*>[\s\S]*?<div class=["']price["']>[\s\S]*?<span>([^<]+)<\/span>[\s\S]*?<samp>([^<]+)<\/samp>/gi;
    for (const match of chunk.matchAll(cards)) {
      if (host === 'probadorcolectiva.com') {
        stockByVariant.set(match[1], stockByVariant.has(match[1]) ? null : probadorStock(match[0]));
      }
      const major = num(match[2]);
      const cents = Number(clean(match[3]));
      const price = major && Number.isFinite(cents) ? major + cents / 100 : major;
      if (price > 0) priceByVariant.set(match[1], price);
    }

    const options = [...chunk.matchAll(/<option[^>]+value=["']?(\d+)["']?[^>]*>([\s\S]*?)<\/option>/gi)]
      .map((match) => ({ id: match[1], label: clean(match[2]) }));
    for (const option of options) {
      const price = priceByVariant.get(option.id);
      const { grams } = packageWeight(option.label);
      if (!price || !grams) continue;
      records.push({
        platform: 'enjekte', host,
        platformProductId: productId, platformVariantId: option.id,
        urlPath: pathOf(url), url, productName: name, variantTitle: option.label,
        grams, gramsVerified: true, optionSignature: optionSignature(option.label), price, listPrice: null,
        inStock: stockByVariant.get(option.id) ?? null, currency: 'TRY', productType: null, descriptionText: ''
      });
    }
  }
  return records;
}

export async function collectEnjekte(origin, { loadHtml = requestHtml } = {}) {
  for (const url of [`${origin}/kahve`, origin]) {
    const html = await loadHtml(url);
    if (!/products-lists|variantprices\d+/i.test(html)) continue;
    const records = enjekteRecordsFromHtml(html, url);
    if (records.length) return records;
  }
  return [];
}

/* ------------------------------------------------------------- otomatik seçim */

const storefrontCollectors = new Map([
  ['shopify', collectShopify],
  ['woocommerce', collectWoo],
  ['ikas', collectIkas],
  ['ticimax', collectTicimax],
  ['wix', collectWix],
  ['enjekte', collectEnjekte],
  ['jsonld', collectJsonLdSite],
  ['html-meta', collectHtmlMetaSite]
]);
const missingPlatformSignatures = new Set([
  'Shopify ürün listesi geçersiz', 'WooCommerce ürün listesi geçersiz', 'Ticimax imzası bulunamadı'
]);
const requestHtml = (url, options = {}) => request(url, { ...options, type: 'html' });
const deniesAccess = (error) => error?.status === 401 || error?.status === 403;
const deferRequests = (error) => error?.terminal || error?.status === 429;
const isMissingEndpoint = (error) => [404, 410].includes(error?.status) || missingPlatformSignatures.has(error?.message);

function catalogUrlKey(value) {
  try {
    const url = new URL(value);
    url.hash = '';
    url.pathname = url.pathname.replace(/\/+$/, '');
    return url.href;
  } catch { return null; }
}

// Reports arrive newest first. A successful probe is evidence for that
// specific business and collection URL, including any catalog path/query.
export function lastSuccessfulCollectorHints(reports) {
  const byBusiness = new Map();
  for (const report of reports) {
    for (const row of Array.isArray(report?.results) ? report.results : []) {
      const url = catalogUrlKey(row?.collectionUrl || row?.website);
      if (!url || !row.business || row.error || !(row.rows > 0) || row.acceptedRows === 0
        || !storefrontCollectors.has(row.platform)) continue;
      if (!byBusiness.has(row.business)) byBusiness.set(row.business, new Map());
      const byUrl = byBusiness.get(row.business);
      if (!byUrl.has(url)) byUrl.set(url, row.platform);
    }
  }
  return (business, url, remembered, verified) => {
    const key = catalogUrlKey(url);
    if (!key) return null;
    const sameCatalog = (hint) => storefrontCollectors.has(hint?.platform)
      && catalogUrlKey(hint.collectionUrl) === key;
    return byBusiness.get(business)?.get(key)
      || (sameCatalog(remembered) ? remembered.platform : null)
      || (sameCatalog(verified) ? verified.platform : null);
  };
}

function sharedStorefrontPages(origin, byteLimit) {
  const pages = new Map();
  let retainedBytes = 0;
  let discovery;
  let denied = false;
  async function loadHtml(url, options) {
    // All adapters in this collection use the same storefront session.
    // Failed and oversized URLs are remembered without a second crawl.
    const key = new URL(url).href;
    const cached = pages.get(key);
    if (cached?.pending) return cached.pending;
    if (cached?.body) return gunzipSync(cached.body).toString('utf8');
    if (cached?.error) throw cached.error;

    const entry = {};
    const pending = requestHtml(url, options);
    entry.pending = pending;
    pages.set(key, entry);
    try {
      const html = await pending;
      const body = retainedBytes < byteLimit ? gzipSync(html, { level: 1 }) : null;
      if (body && retainedBytes + body.length <= byteLimit) {
        entry.body = body;
        retainedBytes += body.length;
      } else {
        entry.error = new Error('Önceden okunan sayfa bellek sınırında tutulmadı');
      }
      return html;
    } catch (error) {
      entry.error = error;
      if (key === new URL(origin).href && deniesAccess(error)) denied = true;
      throw error;
    } finally {
      delete entry.pending;
    }
  }
  async function discover(url, { diagnostics }) {
    if (!discovery) {
      const discovered = collectDiagnostics();
      discovery = discoverCatalogUrls(url, { diagnostics: discovered, loadHtml })
        .then((urls) => ({ urls, discovered }));
    }
    const { urls, discovered } = await discovery;
    diagnostics.attemptedPages += discovered.attemptedPages;
    diagnostics.failedPages += discovered.failedPages;
    diagnostics.truncated ||= discovered.truncated;
    diagnostics.errors.push(...discovered.errors);
    return urls;
  }
  return { loadHtml, discover, accessDenied: () => denied };
}

// These stores publish per-option data in the product page itself. Read the
// declared product sitemap, never a second storefront after an access refusal.
const productPageCatalogs = new Map([
  ['lagetomcoffee.com', { child: /^\/store-products-sitemap\.xml$/, path: /^\/product-page\/[^/]+$/ }],
  ['oldschooltr.com', { child: /^\/store-products-sitemap\.xml$/, path: /^\/product-page\/[^/]+$/ }],
  ['online.mehmetefendi.com', { child: /^\/sitemap\/products\/\d+\.xml$/, path: /^\/[^/]+$/ }],
  ['kahvefabrikasi.com', { child: /^\/sitemap\/products\/\d+\.xml$/, path: /^\/[^/]/ }],
  ['sezycoffee.com', { child: /^\/product-sitemap\d*\.xml$/, path: /^\/urun\/[^/]+$/ }],
  ['magaza.castorcoffee.com.tr', { child: /^\/wp-sitemap-posts-product-\d+\.xml$/, path: /^\/urun\/[^/]+$/ }],
  ['milestonescoffee.com', { path: /^\/urun\/[^/]+$/ }]
]);

function sameShop(host, url) {
  return (url.startsWith('https://' + host + '/') || url.startsWith('https://www.' + host + '/'))
    && !/[?#\\]/.test(url) && hostOf(url) === host;
}

function productPageOffers(host, html, url) {
  if (host === 'oldschooltr.com' || host === 'lagetomcoffee.com') {
    const products = extractWixProducts(html).filter(product =>
      typeof product.urlPart === 'string' && pathOf(url) === '/product-page/' + product.urlPart.toLowerCase());
    return products.length === 1 ? wixRecordsFromProducts(products, url) : [];
  }
  if (host === 'online.mehmetefendi.com') {
    return coffeePageRecords(html, url, { extractTicimaxModel, ticimaxRecordsFromModel });
  }
  return retailPageRecords(html, url);
}

async function collectStoreProducts(origin, host, catalog) {
  const platform = 'storefront-products';
  const records = [];
  const diagnostics = collectDiagnostics();
  const sitemap = host === 'kahvedunyasi.com' ? '/sitemaps/products.xml' : '/sitemap.xml';
  let current = origin;
  try {
    await requestHtml(origin);
    current = origin + sitemap;
    const xml = await requestHtml(current);
    let links = sitemapLocs(xml);
    if (catalog?.child) {
      const children = [...new Set(links.filter(url => sameShop(host, url) && catalog.child.test(pathOf(url))))];
      if (!children.length) throw new Error('Doğrulanmış ürün haritası bulunamadı');
      diagnostics.truncated = children.length > 12;
      links = [];
      for (current of children.slice(0, 12)) {
        links.push(...sitemapLocs(await requestHtml(current)));
      }
    }
    const urls = rankCatalogUrls(links.filter(url => catalog
      ? sameShop(host, url) && catalog.path.test(pathOf(url)) : isStoreProduct(host, url)));
    const limit = catalog ? 400 : 100;
    diagnostics.truncated ||= urls.length > limit;
    let consecutiveFailures = 0;
    for (current of urls.slice(0, limit)) {
      diagnostics.attemptedPages++;
      try {
        const html = await requestHtml(current);
        records.push(...(catalog ? productPageOffers(host, html, current) : storeProductRecords(html, current)));
        consecutiveFailures = 0;
      } catch (error) {
        if (deniesAccess(error) || deferRequests(error) || ++consecutiveFailures >= 3) throw error;
        notePageFailure(diagnostics, current, error);
      }
    }
  } catch (error) {
    notePageFailure(diagnostics, current, error);
    diagnostics.accessDenied = deniesAccess(error);
    diagnostics.truncated = true;
  }
  const error = records.length ? null : diagnostics.errors[0]?.error || 'Ürün bilgileri doğrulanamadı';
  return { platform, records, error, errors: error ? [error] : [],
    partial: diagnostics.failedPages > 0 || diagnostics.truncated, diagnostics };
}

// One seller's listing is not a platform-wide storefront. Stay on the
// verified catalog, including when that seller is closed or access is denied.
async function collectSellerListing(origin, platform, collect) {
  const diagnostics = collectDiagnostics();
  try {
    const records = await collect(origin, { diagnostics, loadHtml: requestHtml });
    const error = records.length ? null : 'Satıcıya ait paketli ürün doğrulanamadı';
    return { platform, records, diagnostics, error, errors: error ? [error] : [],
      partial: diagnostics.failedPages > 0 || diagnostics.truncated };
  } catch (err) {
    notePageFailure(diagnostics, origin, err);
    diagnostics.accessDenied = deniesAccess(err);
    return { platform, records: [], diagnostics, error: err.message, errors: [err.message], partial: true };
  }
}

async function collectWhirl(origin, { loadHtml, diagnostics }) {
  const links = whirlProductUrls(await loadHtml(origin));
  diagnostics.truncated = links.length > 100;
  const records = [];
  for (const url of links.slice(0, 100)) {
    diagnostics.attemptedPages++;
    try {
      records.push(...whirlPageRecords(await loadHtml(url), url));
    } catch (err) {
      if (deniesAccess(err) || deferRequests(err)) throw err;
      notePageFailure(diagnostics, url, err);
      if (diagnostics.failedPages >= 3) break;
    }
  }
  return records;
}

/** Siteyi yoklar, hangi platformda olduğunu tespit eder ve uygun toplayıcıyı çalıştırır. */
export async function collectSite(origin, {
  knownJsonLdProductIds = [], preferredPlatform = null, htmlCacheByteLimit = 12 * 1024 * 1024
} = {}) {
  const host = productStore(origin);
  if (host) return collectStoreProducts(origin, host);
  if (isShopierCoffeeCatalog(origin)) return collectSellerListing(origin, 'shopier', collectShopierCoffee);
  if (origin === 'https://octagonroastery.com') return collectSellerListing(origin, 'octagon', collectOctagon);
  if (origin === 'https://shop.thewhirl.com.tr/alisveris') {
    return collectSellerListing(origin, 'html-meta', collectWhirl);
  }
  const shop = hostOf(origin);
  const catalog = productPageCatalogs.get(shop);
  if (catalog && sameShop(shop, origin + '/') && new URL(origin).pathname === '/') {
    return collectStoreProducts(origin.replace(/\/$/, ''), shop, catalog);
  }
  if (hostOf(origin) === 'kahhve.com') {
    const diagnostics = collectDiagnostics();
    try {
      return {platform: 'kahhve', records: await collectKahhveBrand(origin), error: null, errors: [], partial: false, diagnostics};
    } catch (error) {
      return {platform: 'kahhve', records: [], error: error.message, errors: [error.message], partial: false, diagnostics};
    }
  }
  const pages = sharedStorefrontPages(origin, htmlCacheByteLimit);
  const known = storefrontCollectors.has(preferredPlatform) ? preferredPlatform : null;
  const htmlAlternate = known === 'jsonld' ? 'html-meta' : known === 'html-meta' ? 'jsonld' : null;
  const attempts = new Set([known, htmlAlternate, ...storefrontCollectors.keys()]);
  const errors = [];
  const probes = [];
  let failedDiagnostics = collectDiagnostics();
  let lastPlatform = null;
  let accessDenied = false;
  for (const platform of attempts) {
    if (!platform) continue;
    const diagnostics = collectDiagnostics();
    const probe = { platform, rows: 0 };
    probes.push(probe);
    try {
      if (platform === known && htmlAlternate) {
        // When the known catalog itself is inaccessible, sitemap URLs must
        // not become a way around that storefront refusal.
        await pages.loadHtml(origin, { retry: true }).catch((error) => {
          if (deniesAccess(error) || deferRequests(error)) throw error;
        });
      }
      const run = storefrontCollectors.get(platform);
      // Only a confirmed catalog gets a transient retry on its first listing request.
      const records = await run(origin, {
        diagnostics, knownJsonLdProductIds, ...pages, retryFirstPage: platform === known
      });
      probe.rows = records.length;
      probe.attemptedPages = diagnostics.attemptedPages;
      probe.failedPages = diagnostics.failedPages;
      const partial = diagnostics.failedPages > 0 || diagnostics.truncated;
      if (records.length) return {
        platform, records, error: null, errors, partial,
        diagnostics: { ...diagnostics, preferredPlatform: known, probes }
      };
      if (diagnostics.failedPages > failedDiagnostics.failedPages || diagnostics.truncated) {
        failedDiagnostics = diagnostics;
      }
      const denied = diagnostics.errors.find((issue) => deferRequests(issue) || (platform === known && deniesAccess(issue)));
      const validEmptyListing = (platform === 'shopify' || platform === 'woocommerce') && diagnostics.attemptedPages > 0;
      if (denied || (platform === known && (diagnostics.failedPages || validEmptyListing))) {
        lastPlatform = platform;
        accessDenied = deniesAccess(denied);
        probe.error = denied?.error || (diagnostics.failedPages ? 'Katalog doğrulanamadı' : 'Katalog boş');
        if (denied?.status) probe.status = denied.status;
        errors.push(`${platform}: ${probe.error}`);
        break;
      }
    } catch (error) {
      probe.error = error.message;
      if (error.status) probe.status = error.status;
      if (error.retryAt) probe.retryAt = error.retryAt;
      errors.push(`${platform}: ${error.message}`);
      accessDenied = pages.accessDenied() || (platform === known && deniesAccess(error));
      if (deferRequests(error) || pages.accessDenied() || (platform === known && !isMissingEndpoint(error))) {
        lastPlatform = platform === known ? known : null;
        break;
      }
    }
  }
  return {
    platform: lastPlatform, records: [], error: errors.join(' | ') || 'desteklenen platform bulunamadı', errors,
    partial: failedDiagnostics.failedPages > 0 || failedDiagnostics.truncated,
    diagnostics: { ...failedDiagnostics, preferredPlatform: known, accessDenied, probes }
  };
}

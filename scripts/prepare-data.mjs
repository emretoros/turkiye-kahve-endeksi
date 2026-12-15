/**
 * data/ deposundan (roasters.json + products.json + variants.json +
 * price_observations.ndjson) public/data/products.json ve metadata.json
 * üretir. site build zincirinin bir parçası ("npm run data").
 *
 *   - Kaynak kimlikler sabit kalır. Doğrulanmış eski teklif yalnızca
 *     gösterimde güncel teklife bağlanabilir.
 *   - Günlük fiyat karşılaştırması ardışık iki günün doğrulanmış
 *     fiyatlarını aynı gramajdaki varyant için karşılaştırır.
 *   - Tarama başarısız olduğunda yakın tarihli katalog korunur ve
 *     satırlarda fiyat ile stok doğrulama tarihleri ayrı tutulur.
 *   - Kahve dışı ürünler (ekipman, çay, çikolata vb.) ve menşe/ürün tipi
 *     tahmini scripts/lib/catalog.mjs'e taşındı.
 *
 * app.js fiyat geçmişini public/data/price_history.json'dan variantId ile
 * eşleştirir. Yayınlanan fiyat ve stok, kendi doğrulama tarihlerini taşır.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { scopeDecision } from './lib/catalog-scope.mjs';
import { optionGroups } from './lib/catalog-options.mjs';
import { linkRiominas, riominasPair } from './lib/riominas.mjs';
import { assertCatalogIntegrity } from './lib/catalog-integrity.mjs';
import { isRateLimit } from './lib/source-status.mjs';
import { storedWeights } from './lib/package-count.mjs';
import { sameNetWeight } from './lib/net-weight.mjs';
import { roundedPricePerKg } from './lib/price-per-kg.mjs';
import { priceWindows } from './lib/price-windows.mjs';
import { isStoredCoffeeNutzAddon } from './lib/historical-offers.mjs';
import {
  catalogExclusion, chooseRepresentativeVariant, coffeeVariantChoiceKey,
  guessOrigin, guessProductType, isWeightOnlyLabel
} from './lib/catalog.mjs';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = path.join(root, 'data');
// Önizleme, kabul edilen yayının dosyalarını ve kontrol noktasını değiştirmez.
const preview = process.argv.includes('--preview');
const publicData = preview ? path.join(root, '.astro', 'catalog-preview') : path.join(root, 'public', 'data');
await fs.mkdir(publicData, { recursive: true });

async function readJson(name, fallback) {
  try {
    return JSON.parse(await fs.readFile(path.join(dataDir, `${name}.json`), 'utf8'));
  } catch {
    return fallback;
  }
}

const roasters = await readJson('roasters', []);
const products = await readJson('products', []);
const variants = await readJson('variants', []);
const { storedSaleGrams, historyOnly } = storedWeights(products, variants);
const scrapeRuns = await readJson('scrape_runs', []);
const checkpoint = await readJson('collection_checkpoint', null);
// Eski bir kabul kaydını aynı içerikle yeniden derle. Yalnızca yeni bir
// doğrulanmış veri kümesi katalog sürümünü ilerletebilir.
const revised = preview || checkpoint?.catalogVersion === 2;
const riominas = revised ? riominasPair(products, variants, roasters) : null;
const archived = new Set(riominas ? [riominas.former.id] : []);

if (!roasters.length) {
  console.error('data/roasters.json boş ya da bulunamadı — önce scripts/collect-identity.mjs çalıştırılmalı.');
  process.exitCode = 1;
}

/* --------------------------------------------------------- gözlem geçmişi */

// Varyant başına değişim kaydı. Günlük fiyat kıyası bu seyrek geçmişten türetilmez.
let observationsRaw = '';
try {
  observationsRaw = await fs.readFile(path.join(dataDir, 'price_observations.ndjson'), 'utf8');
} catch { /* henüz hiç koşu yapılmamış olabilir */ }

const historyByVariant = new Map();
for (const line of observationsRaw.split('\n')) {
  if (!line.trim()) continue;
  let obs;
  try { obs = JSON.parse(line); } catch { continue; }
  if (!historyByVariant.has(obs.variantId)) historyByVariant.set(obs.variantId, []);
  historyByVariant.get(obs.variantId).push(obs);
}

/* ------------------------------------------------------------------ tarih */

const dayFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit'
});
const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const publishedCheckpoint = isDay(checkpoint?.date) && typeof checkpoint.runId === 'string'
  ? checkpoint : null;
const latestRun = scrapeRuns.at(-1);
const runDate = publishedCheckpoint?.date
  || (isDay(latestRun?.runDate) ? latestRun.runDate : dayFormat.format(new Date(latestRun?.finishedAt || Date.now())));
const publishedRunId = publishedCheckpoint?.runId || latestRun?.runId || null;
function dayBefore(date) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}
const previousDate = dayBefore(runDate);

// Bir varyant en son koşudan çok önce görüldüyse (site değişmiş/ürün
// kaldırılmış olabilir) listede eski fiyatla "canlıymış gibi" görünmesin.
// Haftalık koşu ritmine göre bir kaçırılan koşuya tolerans + pay: 21 gün.
const STALE_DAYS = 21;
const staleCutoff = new Date(`${runDate}T00:00:00Z`);
staleCutoff.setUTCDate(staleCutoff.getUTCDate() - STALE_DAYS);
const oldestDate = staleCutoff.toISOString().slice(0, 10);
const isRecent = (value) => isDay(value) && oldestDate <= value && value <= runDate;
const positivePrice = (value) => Number.isFinite(value) && value > 0;

const trustedHistoryByVariant = new Map();
function trustedPriceHistory(variant) {
  if (trustedHistoryByVariant.has(variant.id)) return trustedHistoryByVariant.get(variant.id);
  const historySince = variant.priceHistorySince;
  const observations = (historyByVariant.get(variant.id) || []).filter((obs) =>
    !obs.quarantined && positivePrice(obs.price) && isDay(obs.observedAt) && obs.observedAt <= runDate);
  // A second price in one run can be an identity collision. Separate runs
  // may legitimately observe a price change on the same calendar day.
  const firstPriceByRun = new Map();
  const conflictedRuns = new Set();
  for (const { runId, price } of observations) {
    if (!runId) continue;
    if (!firstPriceByRun.has(runId)) firstPriceByRun.set(runId, price);
    else if (firstPriceByRun.get(runId) !== price) conflictedRuns.add(runId);
  }
  const conflictedDays = new Set(observations
    .filter((obs) => conflictedRuns.has(obs.runId)).map((obs) => obs.observedAt));
  const prices = new Map(observations
    .filter((obs) => !conflictedRuns.has(obs.runId)
      && (obs.packCount == null || obs.packCount === variant.packCount)
      && (historySince
        ? obs.observedAt >= historySince && sameNetWeight(variant, obs, obs.observedAt)
        : obs.grams == null || sameNetWeight(variant, obs, obs.observedAt)))
    .map((obs) => [obs.observedAt, obs.price]));
  const trusted = { prices, conflictedDays };
  trustedHistoryByVariant.set(variant.id, trusted);
  return trusted;
}

function verificationDate(variant, field, verifiedValue) {
  if (!verifiedValue) return null;
  const value = Object.hasOwn(variant, field) ? variant[field] : variant.lastSeen;
  return isDay(value) && value <= runDate ? value : null;
}

function priceVerificationDate(variant) {
  const date = verificationDate(variant, 'lastPriceVerifiedAt', positivePrice(variant.lastPrice));
  return date && (!variant.priceHistorySince || date >= variant.priceHistorySince)
    && !trustedPriceHistory(variant).conflictedDays.has(date) ? date : null;
}

function trustedPreviousPrice(variant, date) {
  const baseline = variant.previousDailyPrice;
  return baseline?.date === date
    && (!variant.priceHistorySince || date >= variant.priceHistorySince)
    && !trustedPriceHistory(variant).conflictedDays.has(date)
    && (baseline.packCount == null || baseline.packCount === variant.packCount)
    && positivePrice(baseline.price) && sameNetWeight(variant, baseline, date) ? baseline.price : null;
}

function stockVerificationDate(variant) {
  return verificationDate(variant, 'lastStockVerifiedAt', typeof variant.lastInStock === 'boolean');
}

function publishedVariantUrl(productUrl, product, variant) {
  const sourceUrl = variant.url || productUrl;
  if (product.platform === 'shopify' && sourceUrl && /^\d+$/.test(variant.platformVariantId || '')) {
    try {
      const url = new URL(sourceUrl);
      url.searchParams.set('variant', variant.platformVariantId);
      return url.toString();
    } catch { /* bozuk kaynak adresinde ürün URL'sine dön */ }
  }
  if (typeof variant.url === 'string' && variant.url.trim()) return variant.url;

  // Eski data/variants.json kayıtlarında URL alanı yok. İkas varyant kimliği
  // mevcutsa ilk yeni taramayı beklemeden seçili varyant bağlantısını üret.
  if (product?.platform === 'ikas' && productUrl && variant?.platformVariantId) {
    try {
      const url = new URL(productUrl);
      url.searchParams.set('vid', variant.platformVariantId);
      return url.toString();
    } catch { /* bozuk kaynak adresinde güvenli biçimde ürün URL'sine dön */ }
  }

  return productUrl;
}

/* ------------------------------------------------------------------ indeks */

const productsByRoaster = new Map();
for (const product of products) {
  if (!productsByRoaster.has(product.roasterId)) productsByRoaster.set(product.roasterId, []);
  productsByRoaster.get(product.roasterId).push(product);
}
const variantsByProduct = new Map();
for (const variant of variants) {
  if (!variantsByProduct.has(variant.productId)) variantsByProduct.set(variant.productId, []);
  variantsByProduct.get(variant.productId).push(variant);
}

const SOURCE_LABEL = {
  kahhve: 'KahhveCom marka kataloğu — perakende satış',
  'ideasoft-brand': 'IdeaSoft marka kataloğu',
  shopify: 'Shopify ürün akışı', woocommerce: 'WooCommerce Store API',
  ikas: 'ikas canlı ürün varyantı', ticimax: 'Ticimax ürün modeli', wix: 'Wix canlı ürün modeli',
  enjekte: 'Enjekte mağaza ürün kartı',
  jsonld: 'JSON-LD (schema.org)',
  'html-meta': 'HTML ürün mikroverisi (schema.org/OpenGraph)'
};
// jsonld sayfa-taramasıyla geldiği için Shopify/Woo/ikas API'sine göre bir
// tık daha az güvenilir sayılıyor (widget/related-ürün karışması riski
// koddan giderildi ama yapısal API kadar sağlam değil).
const CONFIDENCE_BY_PLATFORM = {
  kahhve: 'Yüksek', 'ideasoft-brand': 'Orta',
  shopify: 'Yüksek', woocommerce: 'Yüksek', ikas: 'Yüksek', ticimax: 'Yüksek', wix: 'Yüksek',
  enjekte: 'Yüksek',
  jsonld: 'Orta', 'html-meta': 'Orta'
};

const DATA_STATUS_NOTE = {
  no_website: 'Kayıtlı web sitesi yok — sadece Instagram/takip kaydı.',
  tracking_only: 'Takip bağlantısı var. Doğrulanmış bir ürün akışı bulunmuyor.',
  rate_limited: 'Mağaza istekleri geçici olarak sınırladı (HTTP 429). Bu taramada güncel fiyat alınamadı.',
  no_structured_data: 'Sitede yapılandırılmış ürün verisi bulunamadı (Shopify/WooCommerce/ikas API\'si ya da JSON-LD yok).',
  blocked: 'Site bot korumasıyla erişimi engelliyor.',
  unreachable: 'Web sitesine ulaşılamadı (domain hatalı ya da geçici olarak kapalı olabilir).'
};

/* -------------------------------------------------------------------- satırlar */

function originalGroups(activeVariants) {
  const variantGroups = new Map();
  for (const variant of activeVariants) {
    const total = storedSaleGrams(variant);
    const gramsKey = Number.isFinite(total) ? total : 'unknown';
    const key = `${gramsKey}::${coffeeVariantChoiceKey(variant.label)}`;
    if (!variantGroups.has(key)) variantGroups.set(key, []);
    variantGroups.get(key).push(variant);
  }
  return Array.from(variantGroups.values(), variants => ({ variants }));
}

function representative(group, sourceAvailable) {
  if (!sourceAvailable) return chooseRepresentativeVariant(group);
  const priced = group.filter(v => priceVerificationDate(v) === runDate);
  const current = priced.filter(v => stockVerificationDate(v) === runDate);
  return chooseRepresentativeVariant(current.length ? current : priced.length ? priced : group);
}

const mixedSets = [];
const excluded = [];
const rows = [];
const placeholderSeen = new Set();

function pushPlaceholder(roaster, note) {
  if (placeholderSeen.has(roaster.id)) return;
  placeholderSeen.add(roaster.id);
  rows.push({
    business: roaster.name, city: roaster.city || null, businessStatus: roaster.status,
    product: 'Ürün kataloğu — ayrıntılı ürün verisine erişilemedi',
    origin: 'Erişilemedi', grams: null, price: null, previousPrice: null, pricePerKg: null,
    stock: 'Erişilemedi', productType: 'Katalog/takip kaydı', variantId: null,
    url: roaster.website || null,
    sourceMethod: 'Otomatik tarama',
    confidence: 'Takip gerekli', catalogStatus: 'Katalog takip kaydı',
    note, aliases: [], instagram: roaster.instagram || null, discoveryChannels: [],
    checkedAt: null, priceVerifiedAt: null, stockVerifiedAt: null, priceStale: false, stockStale: false
  });
}

for (const roaster of roasters) {
  const dataStatus = roaster.dataStatus === 'no_structured_data' && isRateLimit(roaster.dataStatusNote)
    ? 'rate_limited' : roaster.dataStatus;
  if (roaster.dataStatus === 'no_website' || roaster.dataStatus === 'tracking_only') {
    pushPlaceholder(roaster, DATA_STATUS_NOTE[roaster.dataStatus] || roaster.dataStatusNote || null);
    continue;
  }

  const rowsBefore = rows.length;
  const sourceAvailable = !roaster.dataStatus || ['active', 'partial'].includes(roaster.dataStatus);
  const roasterProducts = productsByRoaster.get(roaster.id) || [];
  for (const product of roasterProducts) {
    const productUrl = product.url
      || (roaster.website && product.urlPath ? `${roaster.website}${product.urlPath}` : (roaster.website || null));
    const reason = catalogExclusion(product, roaster, productUrl);
    const activeVariants = [];
    const sets = [];
    for (const variant of variantsByProduct.get(product.id) || []) {
      const decision = revised ? scopeDecision(product, variant, roaster) : null;
      const separate = decision === 'mixed' || decision === 'exclude';
      if (separate) archived.add(variant.id);
      if (!variant.isActive || !isRecent(variant.lastSeen) || historyOnly.has(variant.id)) continue;
      if (reason && decision !== 'coffee') continue;
      if (separate) {
        if (decision === 'mixed') sets.push(variant);
        excluded.push({ business: roaster.name, product: product.name,
          exclusionReason: decision === 'mixed' ? 'Karma set' : 'Kahve dışı seçenek' });
      } else {
        activeVariants.push(variant);
      }
    }
    if (reason && !activeVariants.length) {
      excluded.push({ business: roaster.name, product: product.name, exclusionReason: reason });
      continue;
    }

    // Set bedeli diğer kalemleri de kapsar. Kilogram karşılaştırmasına katma.
    for (const group of originalGroups(sets)) {
      const v = representative(group.variants, sourceAvailable);
      const date = priceVerificationDate(v);
      mixedSets.push({ business: roaster.name, product: product.name, variantId: v.id,
        variantIds: group.variants.map(item => item.id), label: v.label, url: publishedVariantUrl(productUrl, product, v),
        price: isRecent(date) ? v.lastPrice : null, priceVerifiedAt: date,
        priceStale: !sourceAvailable || date !== runDate });
    }
    if (!activeVariants.length) continue;
    const groups = revised
      ? optionGroups(product, roaster, activeVariants, storedSaleGrams, runDate)
      : originalGroups(activeVariants);

    const origin = guessOrigin(product.name);
    const productType = guessProductType(product.name, origin);

    for (const group of groups) {
      const variant = representative(group.variants, sourceAvailable);
      const total = storedSaleGrams(variant);
      const grams = Number.isFinite(total) && total > 0 ? total : null;
      const url = publishedVariantUrl(productUrl, product, variant);

      // Site "sadece çekirdek/öğütülmüş kahve fiyatı" göstermeyi hedefliyor:
      // paket gramajı bilinmeyen bir varyantın fiyatı hiçbir şekilde
      // karşılaştırılabilir değildir. Pratikte bu satırların ezici
      // çoğunluğu zaten kahve değil — ekipman (değirmen, makine), ev eşyası
      // (fincan/tepsi/lokumluk), toptan koli/palet, eğitim/danışmanlık ya da
      // kafe menü kalemi. Az sayıda gerçek numune paketi (ör. "5x50 g deneme
      // seti") da bu filtreyle düşer; bilinçli bir tercih — yanlış/karşılaş-
      // tırılamaz fiyat göstermektense hiç göstermemek bu projenin baştan
      // beri izlediği ilke (bkz. price-rules.mjs).
      if (grams === null) {
        excluded.push({ business: roaster.name, product: product.name, exclusionReason: 'Gramaj bilgisi yok (paket fiyatı karşılaştırılamıyor)' });
        continue;
      }

      const choiceKey = coffeeVariantChoiceKey(variant.label);
      const suffix = group.label ?? (choiceKey && variant.label && !isWeightOnlyLabel(variant.label)
        ? variant.label : '');
      const label = suffix ? `${product.name} — ${suffix}` : product.name;
      // Güncel fiyatı olmayan satırların da geçmişini hazırla.
      const { conflictedDays } = trustedPriceHistory(variant);
      const priceVerifiedAt = priceVerificationDate(variant);
      const stockVerifiedAt = stockVerificationDate(variant);
      const price = isRecent(priceVerifiedAt) ? variant.lastPrice : null;
      const priceStale = price !== null && (!sourceAvailable || priceVerifiedAt !== runDate);
      const stockStale = stockVerifiedAt !== null && (!sourceAvailable || stockVerifiedAt !== runDate);
      const stock = stockVerifiedAt && !stockStale
        ? variant.lastInStock === true ? 'Stokta' : 'Tükendi' : 'Belirsiz';
      const previousPrice = price !== null && !priceStale ? trustedPreviousPrice(variant, previousDate) : null;
      // Geçmişi seyrek değişim kaydından doldurma. Önceki günlerin
      // istatistiklerini yalnız güncel fiyatı olan satırlara ekle.
      const windows = revised && price !== null && !priceStale
        ? priceWindows(variant, runDate, conflictedDays) : null;

      rows.push({
        business: roaster.name, city: roaster.city || null, businessStatus: roaster.status,
        product: label, origin, grams, price, previousPrice,
        ...(windows ? { priceWindows: windows } : {}),
        pricePerKg: roundedPricePerKg(price, grams),
        stock, priceVerifiedAt, stockVerifiedAt, priceStale, stockStale,
        productType, variantId: variant.id, url,
        sourceMethod: SOURCE_LABEL[product.platform] || product.platform || 'Bilinmiyor',
        confidence: CONFIDENCE_BY_PLATFORM[product.platform] || 'Orta',
        catalogStatus: 'Ürün kaydı', note: null,
        aliases: [], instagram: roaster.instagram || null, discoveryChannels: [], checkedAt: variant.lastSeen
      });
    }
  }

  // Site aktif olarak tarandı ama gramaj/kahve filtrelerinden geçen HİÇBİR
  // ürün kalmadıysa (ör. yalnızca kafe menüsü, ekipman ya da toptan koli
  // satıyor) işletme sessizce kaybolmasın — dürüstçe takip kaydına düşsün.
  if (rows.length === rowsBefore) {
    pushPlaceholder(roaster, sourceAvailable
      ? 'Sitede paket gramajıyla karşılaştırılabilir bir çekirdek/öğütülmüş kahve ürünü bulunamadı.'
      : DATA_STATUS_NOTE[dataStatus] || roaster.dataStatusNote || null);
  }
}

// Kaynak bağlantısı olmayan kayıtları yayına hiç alma. Bu satırlar tabloda
// "Kaynak: Erişilemedi" olarak görünmek yerine bütünüyle gizlenir; sıra
// numaraları ve özet sayaçları yalnızca gerçekten yayımlanan satırlardan oluşur.
const linkedRows = rows.filter(row => typeof row.url === 'string' && row.url.trim());

/* ------------------------------------------------------------ fiyat geçmişi */

// Yayımdan ayrılan eski ölçümlerin doğrulanmış tarihçesi kendi kimliğinde
// kalır. Son doğrulama günü her zaman ayrı bir fiyat gözlemi üretmez.
const priceHistory = {};
for (const variant of variants) {
  // Kısmi yanıtta tek seçenek doğrulanabilir. Her iki seçeneğin geçmişi
  // saklanır, yalnız teyit edilen seçenek görünümden ayrılır.
  const addon = isStoredCoffeeNutzAddon(variant);
  if (!addon && !archived.has(variant.id) && !historyOnly.has(variant.id)) continue;
  const prices = trustedPriceHistory(variant).prices;
  const date = priceVerificationDate(variant);
  if ((addon || archived.has(variant.id)) && date) {
    const priorDate = dayBefore(date);
    const priorPrice = trustedPreviousPrice(variant, priorDate);
    if (priorPrice !== null) prices.set(priorDate, priorPrice);
  }
  if (date) prices.set(date, variant.lastPrice);
  if (prices.size) priceHistory[variant.id] = [...prices].sort(([a], [b]) => a.localeCompare(b));
}
for (const row of linkedRows) {
  if (row.variantId == null) continue;
  const priceByDate = trustedHistoryByVariant.get(row.variantId)?.prices || new Map();
  if (row.previousPrice !== null) priceByDate.set(previousDate, row.previousPrice);
  if (row.price !== null && row.priceVerifiedAt !== null) priceByDate.set(row.priceVerifiedAt, row.price);
  const points = [...priceByDate].sort(([a], [b]) => a.localeCompare(b));
  if (points.length) priceHistory[row.variantId] = points;
}

const duplicateRowsRemoved = linkRiominas(riominas, linkedRows, priceHistory);
const cleaned = linkedRows.map((row, index) => ({ id: index + 1, ...row }));

/* ------------------------------------------------------------------ metadata */

const businesses = [...new Set(cleaned.map((row) => row.business))].sort((a, b) => a.localeCompare(b, 'tr'));
const priceCompared = cleaned.filter((row) => row.previousPrice !== null && row.price !== null);
const priceChanges = priceCompared.reduce((counts, row) => {
  const status = row.price > row.previousPrice ? 'up' : row.price < row.previousPrice ? 'down' : 'same';
  counts[status] += 1;
  return counts;
}, { up: 0, same: 0, down: 0 });

const metadata = {
  checkedAt: runDate,
  publishedRunId,
  priceComparisonFrom: priceCompared.length ? previousDate : null,
  priceComparisonCheckedAt: priceCompared.length ? runDate : null,
  priceComparedRows: priceCompared.length,
  priceComparedBusinesses: new Set(priceCompared.map((row) => row.business)).size,
  priceChanges,
  duplicateRowsRemoved,
  ...(revised ? { catalogVersion: 2, mixedSets: mixedSets.length } : {}),
  totalRows: cleaned.length,
  excludedRows: excluded.length,
  exclusions: excluded.reduce((counts, row) => {
    counts[row.exclusionReason] = (counts[row.exclusionReason] || 0) + 1;
    return counts;
  }, {}),
  businesses: businesses.length,
  freshPriceBusinesses: new Set(cleaned.filter((row) => row.price !== null && !row.priceStale).map((row) => row.business)).size,
  namedProducts: cleaned.filter((row) => row.catalogStatus === 'Ürün kaydı').length,
  trackingRecords: cleaned.filter((row) => row.catalogStatus === 'Katalog takip kaydı').length,
  origins: new Set(cleaned.map((row) => row.origin)).size
};

if (revised) {
  assertCatalogIntegrity({ rows: cleaned, metadata, history: priceHistory, mixedSets, products, variants,
    roasters, observations: observationsRaw });
  await fs.writeFile(path.join(publicData, 'mixed_sets.json'), JSON.stringify(mixedSets));
}
await fs.writeFile(path.join(publicData, 'products.json'), JSON.stringify(cleaned));
await fs.writeFile(path.join(publicData, 'metadata.json'), JSON.stringify(metadata, null, 2));
await fs.writeFile(path.join(publicData, 'price_history.json'), JSON.stringify(priceHistory));

console.log(JSON.stringify(metadata, null, 2));
console.log(`Fiyat geçmişi: ${Object.keys(priceHistory).length} varyant için kayıt var.`);

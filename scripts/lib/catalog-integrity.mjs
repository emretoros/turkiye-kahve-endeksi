import { isDeepStrictEqual } from 'node:util';
import { storedWeights } from './package-count.mjs';
import { priceWindows } from './price-windows.mjs';
import { sameNetWeight } from './net-weight.mjs';
import { isStoredCoffeeNutzAddon } from './historical-offers.mjs';
import { scopeDecision } from './catalog-scope.mjs';
import { riominasPair } from './riominas.mjs';

const positive = x => Number.isFinite(x) && x > 0;
const isDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
  && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
const precedingDay = date => new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10);

function check(ok, message, key) {
  if (!ok) throw new Error(`Katalog denetimi · ${message} (${key})`);
}

function indexById(records, type, parent, parentKey) {
  const ids = new Map();
  const keys = new Set();
  for (const record of records) {
    check(Number.isSafeInteger(record.id) && record.id > 0 && !ids.has(record.id), type + ' kimliği geçersiz veya tekrarlı', record.id);
    if (parent) {
      check(parent.has(record[parentKey]), type + ' üst kaydı yok', record.id);
      check(record.identityKey && !keys.has(record.identityKey), type + ' anahtarı eksik veya tekrarlı', record.id);
      keys.add(record.identityKey);
    }
    ids.set(record.id, record);
  }
  return ids;
}

// Kilogram fiyatını yeniden yuvarlamadan doğrula. Kaynaktaki fiyat ve gramajın
// tam ondalık oranı basılan kuruşun [-0,5, +0,5) aralığında olmalı.
function matchesKg(price, grams, printed) {
  if (!positive(price) || !positive(grams) || !positive(printed)) return false;
  const decimal = value => {
    const [base, e = '0'] = String(value).split('e');
    const [integer, fraction = ''] = base.split('.');
    return [BigInt(integer + fraction), Number(e) - fraction.length];
  };
  const [p, pe] = decimal(price);
  const [g, ge] = decimal(grams);
  const [k, ke] = decimal(printed);
  if (ke < -2) return false;
  const cents = k * 10n ** BigInt(ke + 2);
  const exponent = pe - ge + 5;
  const twice = 2n * p * 10n ** BigInt(Math.max(0, exponent));
  const unit = g * 10n ** BigInt(Math.max(0, -exponent));
  return (2n * cents - 1n) * unit <= twice && twice < (2n * cents + 1n) * unit;
}

function seriesById(history, sources, today) {
  const result = new Map();
  for (const [key, points] of Object.entries(history)) {
    const id = Number(key);
    check(String(id) === key && sources.has(id), 'Geçmişin varyantı bulunamadı', key);
    check(Array.isArray(points) && points.length, 'Boş fiyat serisi', key);
    const series = new Map();
    let last = '';
    for (const pair of points) {
      check(Array.isArray(pair) && pair.length === 2 && positive(pair[1]), 'Geçersiz fiyat noktası', id);
      const [day, price] = pair;
      check(isDate(day) && day > last && day <= today, 'Geçersiz, sırasız veya yinelenen tarih', id);
      series.set(day, price);
      last = day;
    }
    result.set(id, series);
  }
  return result;
}

const sampleMatches = (v, sample, day) => (!v.priceHistorySince || day >= v.priceHistorySince)
  && (sample.packCount == null || sample.packCount === v.packCount) && sameNetWeight(v, sample, day);

// Aynı koşudaki çelişkili fiyatlar arşiv ve dönem hesabında kanıt sayılmaz.
function auditSamples(records, today) {
  const samples = records.filter(x => !x.quarantined && positive(x.price)
    && isDate(x.observedAt) && x.observedAt <= today);
  const byRun = new Map();
  const conflicts = new Set();
  for (const sample of samples) {
    if (!sample.runId) continue;
    if (byRun.has(sample.runId) && byRun.get(sample.runId) !== sample.price) conflicts.add(sample.runId);
    byRun.set(sample.runId, sample.price);
  }
  const conflictedDays = new Set(samples.filter(x => conflicts.has(x.runId)).map(x => x.observedAt));
  return { samples, conflicts, conflictedDays };
}

// Arşive ayrılan tekliflerde de ilk gözlem, doğrulanmış son fiyat ve uygun
// tekliflerin önceki gün fiyatı kalmalı.
function checkArchived(v, records, today, series, keepPrior) {
  const { samples, conflicts, conflictedDays } = auditSamples(records, today);
  const expected = new Map();
  for (const x of samples) {
    if (conflicts.has(x.runId)) continue;
    if (sampleMatches(v, x, x.observedAt)
      || (!v.priceHistorySince && x.grams == null && (x.packCount == null || x.packCount === v.packCount))) {
      expected.set(x.observedAt, x.price);
    }
  }
  const verified = Object.hasOwn(v, 'lastPriceVerifiedAt') ? v.lastPriceVerifiedAt : v.lastSeen;
  if (positive(v.lastPrice) && isDate(verified) && verified <= today && !conflictedDays.has(verified)
      && (!v.priceHistorySince || verified >= v.priceHistorySince)) {
    expected.set(verified, v.lastPrice);
    const prior = v.previousDailyPrice;
    if (keepPrior && prior?.date === precedingDay(verified) && positive(prior.price)
      && !conflictedDays.has(prior.date) && sampleMatches(v, prior, prior.date)) {
      expected.set(prior.date, prior.price);
    }
  }
  for (const [day, price] of expected) {
    check(series?.get(day) === price, 'Arşiv fiyatı eksik veya değişmiş', v.id + ' · ' + day);
  }
}

// baselineHistory yalnız aynı kaynak verisinden üretilen iki katalog kıyaslanırken
// verilir. Gün değiştiğinde günlük karşılaştırma penceresi de değişir.
export function assertCatalogIntegrity({ rows, metadata, history, products, variants, roasters,
  observations, mixedSets, baselineHistory }) {
  const today = metadata.checkedAt;
  check(isDate(today), 'Geçersiz yayın günü', today);
  const yesterday = precedingDay(today);
  const sellers = indexById(roasters, 'İşletme');
  const items = indexById(products, 'Ürün', sellers, 'roasterId');
  const sources = indexById(variants, 'Varyant', items, 'productId');
  const { storedSaleGrams, historyOnly } = storedWeights(products, variants);
  const series = seriesById(history, sources, today);
  const hidden = new Set(historyOnly.keys());
  const mixed = new Set();
  let pair;
  const keepPrior = new Set(variants.filter(isStoredCoffeeNutzAddon).map(v => v.id));
  if (metadata.catalogVersion === 2) {
    for (const v of variants) {
      const item = items.get(v.productId);
      const scope = scopeDecision(item, v, sellers.get(item.roasterId));
      if (scope === 'mixed') mixed.add(v.id);
      if (scope === 'exclude' || scope === 'mixed') {
        hidden.add(v.id);
        keepPrior.add(v.id);
      }
    }
    // Eski satır, iki teklifte bir çelişki varsa görünmeye devam edebilir.
    pair = riominasPair(products, variants, roasters);
    if (pair) keepPrior.add(pair.former.id);
  }
  const archived = new Map([...hidden, ...keepPrior].map(id => [id, []]));
  const measured = new Map(rows.filter(row => sources.get(row.variantId)?.dailyObservations?.length)
    .map(row => [row.variantId, []]));
  for (const [i, line] of observations.split('\n').entries()) {
    if (!line.trim()) continue;
    const obs = JSON.parse(line);
    check(sources.has(obs.variantId), 'Ham gözlemin varyantı bulunamadı', i + 1);
    archived.get(obs.variantId)?.push(obs);
    measured.get(obs.variantId)?.push(obs);
  }
  for (const [id, records] of archived) {
    checkArchived(sources.get(id), records, today, series.get(id), keepPrior.has(id));
  }

  if (metadata.mixedSets !== undefined || mixedSets !== undefined) {
    check(Array.isArray(mixedSets) && mixedSets.length === metadata.mixedSets, 'Karma set sayısı uyuşmuyor', today);
    const members = new Set();
    for (const row of mixedSets) {
      const id = row.variantId;
      check(!Object.hasOwn(row, 'priceWindows'), 'Karma sette dönem fiyatı', id);
      const v = sources.get(id);
      const product = items.get(v?.productId);
      check(product && sellers.get(product.roasterId).name === row.business && row.product === product.name
        && row.pricePerKg == null && Array.isArray(row.variantIds) && row.variantIds.includes(id),
      'Karma set kaynağı uyuşmuyor', id);
      for (const key of row.variantIds) {
        const option = sources.get(key);
        check(mixed.has(key) && !members.has(key) && option.isActive && option.productId === v.productId
          && storedSaleGrams(option) === storedSaleGrams(v), 'Karma set seçeneği geçersiz', key);
        members.add(key);
      }
      if (row.price !== null) {
        check(row.price === v.lastPrice && series.get(id)?.get(row.priceVerifiedAt) === row.price,
          'Karma set fiyatı uyuşmuyor', id);
      }
    }
  }

  const visible = new Set();
  for (const row of rows) {
    const id = row.variantId;
    check(URL.canParse(row.url) && ['http:', 'https:'].includes(new URL(row.url).protocol), 'Geçersiz kaynak adresi', id ?? row.business);
    if (id === null) {
      check(!Object.hasOwn(row, 'priceWindows'), 'Takip kaydında dönem fiyatı', row.business);
      check([row.price, row.previousPrice, row.pricePerKg, row.grams].every(x => x === null),
        'Takip kaydında fiyat veya gramaj', row.business);
      continue;
    }
    check(!visible.has(id), 'Tekrarlı varyant', id);
    visible.add(id);
    if (row.historyVariantIds !== undefined) {
      check(pair && pair.current.id === id && Array.isArray(row.historyVariantIds)
        && row.historyVariantIds.length === 2 && row.historyVariantIds[0] === pair.former.id
        && row.historyVariantIds[1] === id && !rows.some(r => r.variantId === pair.former.id)
        && series.has(pair.former.id) && series.has(id), 'Geçmiş bağlantısı uyuşmuyor', id);
      for (const [day, price] of series.get(pair.former.id)) {
        check(!series.get(id).has(day) || series.get(id).get(day) === price, 'Ortak geçmişte çelişki', id);
      }
    }
    const v = sources.get(id);
    check(v?.isActive && !hidden.has(id), 'Görünür varyant kaynağı geçersiz', id);
    const seller = sellers.get(items.get(v.productId).roasterId);
    check(row.business === seller.name, 'Varyantın işletmesi uyuşmuyor', id);
    check(positive(row.grams) && row.grams === storedSaleGrams(v), 'Satış gramajı uyuşmuyor', id);
    const available = !seller.dataStatus || ['active', 'partial'].includes(seller.dataStatus);
    // Yayın dosyasındaki sayıları, günlük ölçümler ve ham fiyatlardaki
    // çelişkilerle tekrar doğrula. Eksik istatistik de hata sayılır.
    const expected = metadata.catalogVersion === 2 && available && row.price !== null
      && row.priceVerifiedAt === today && measured.has(id)
      ? priceWindows(v, today, auditSamples(measured.get(id), today).conflictedDays) : null;
    check(expected ? isDeepStrictEqual(row.priceWindows, expected) : !Object.hasOwn(row, 'priceWindows'),
      'Dönem fiyatı veya indirim uyuşmuyor', id);
    if (expected?.discount) {
      check(row.stock === 'Stokta' && row.checkedAt === today && row.stockVerifiedAt === today,
        'İndirimin doğrulanmış güncel stoku yok', id);
    }
    if (row.stock !== 'Belirsiz') {
      const date = Object.hasOwn(v, 'lastStockVerifiedAt') ? v.lastStockVerifiedAt : v.lastSeen;
      check(available && date === today && row.stockVerifiedAt === today && row.stockStale === false
        && typeof v.lastInStock === 'boolean' && row.stock === (v.lastInStock ? 'Stokta' : 'Tükendi'),
      'Stok güncel değil veya kaynakla uyuşmuyor', id);
    }
    if (row.price === null) {
      check(row.pricePerKg === null && row.previousPrice === null, 'Fiyatsız varyantta kg veya önceki fiyat', id);
      continue;
    }
    check(matchesKg(row.price, row.grams, row.pricePerKg), 'Kilogram fiyatı uyuşmuyor', id);
    const date = Object.hasOwn(v, 'lastPriceVerifiedAt') ? v.lastPriceVerifiedAt : v.lastSeen;
    check(row.price === v.lastPrice && row.priceVerifiedAt === date && row.priceStale === (!available || date !== today)
      && series.get(id)?.get(date) === row.price, 'Satış fiyatı kaynak veya geçmişle uyuşmuyor', id);
    if (row.previousPrice !== null) {
      const prior = v.previousDailyPrice;
      check(!row.priceStale && metadata.priceComparisonFrom === yesterday && prior?.date === yesterday
        && sampleMatches(v, prior, yesterday) && row.previousPrice === prior.price
        && series.get(id)?.get(yesterday) === row.previousPrice, 'Önceki gün fiyatı uyuşmuyor', id);
    }
  }
  if (baselineHistory !== undefined) {
    for (const [id, points] of seriesById(baselineHistory, sources, today)) {
      for (const [day, price] of points) {
        check(series.get(id)?.get(day) === price, 'Önceki katalogdan fiyat kaybı veya değişiklik', id + ' · ' + day);
      }
    }
  }
}

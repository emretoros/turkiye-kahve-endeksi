import { readFileSync } from 'node:fs';
import { assertPublishable } from './collection-health.mjs';
import { dailyObservations } from './daily-observations.mjs';
import { legacyPackCounts, storedWeights } from './package-count.mjs';
import { catalogExclusion } from './catalog.mjs';
import { scopeDecision } from './catalog-scope.mjs';
import { riominasPair } from './riominas.mjs';

// Katalogdaki günlük erişim durumu, endeksin onaylı satıcı evrenini değiştirmez.
const sellers = JSON.parse(readFileSync(new URL('../index/sellers.json', import.meta.url), 'utf8'));
const outside = new Set([
  6, 14, 29, 51, 53, 64, 65, 66, 68, 69, 71, 76, 79, 91, 96, 101,
  108, 117, 135, 159, 160, 163, 167, 171, 185, 187, 200, 201, 206, 212, 216, 232
]);
const positive = value => Number.isFinite(value) && value > 0;
const id = value => Number.isSafeInteger(value) && value > 0;
const nonempty = value => typeof value === 'string' && value.trim() !== '';
const validDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

function check(ok, reason) {
  if (!ok) throw new Error(`Endeks verisi doğrulanamadı. ${reason}`);
}

function indexed(rows, field, kind) {
  const byId = new Map();
  const keys = new Set();
  for (const row of rows) {
    check(id(row?.id) && !byId.has(row.id) && nonempty(row[field]) && !keys.has(row[field]),
      `${kind} kimliği eksik veya yinelenmiş (${row?.id}).`);
    byId.set(row.id, row);
    keys.add(row[field]);
  }
  return byId;
}

function validateRoster(roasters) {
  const tracked = Object.entries(sellers);
  check(tracked.length === 173 && roasters.size === tracked.length + outside.size
    && [...outside].every(k => roasters.has(k)), 'Kayıtlı satıcı kapsamı değişti.');
  for (const m of roasters.values()) {
    check(nonempty(m.dataStatus), `Satıcının tarama durumu eksik (${m.id}).`);
  }
  for (const [key, name] of tracked) {
    // 104 numaralı mağazanın katalogdaki tarihsel ismi korunuyor.
    const expected = key === '104' ? 'Punctum Coffee' : name;
    check(!outside.has(+key) && roasters.get(+key)?.name === expected,
      `Takipteki satıcı kimliği değişti (${key}, ${name}).`);
  }
}

// Güncel stok ile son bilinen stok birbirinden ayrı. Bir günün eksik ölçümünü
// başka bir günün değerleriyle tamamlama ve fiyatı ham değişim günlüğünden türetme.
function checkReading(v, day) {
  check(typeof v.isActive === 'boolean' && validDay(v.lastSeen) && v.lastSeen <= day
    && [v.priceHistorySince, v.lastPriceVerifiedAt, v.lastStockVerifiedAt]
      .every(d => d == null || (validDay(d) && d <= v.lastSeen)),
    `Seçenek doğrulama tarihi geçersiz (${v.id}).`);
  const [reading] = dailyObservations(v, { from: day, through: day });
  const price = v.lastPriceVerifiedAt === day;
  const stock = v.lastStockVerifiedAt === day;
  check((v.dailyObservations?.at(-1)?.through ?? day) <= day
    && (!price || (v.isActive && positive(v.lastPrice)))
    && (!stock || typeof v.lastInStock === 'boolean')
    && (v.grams == null || positive(v.grams)) && (v.packCount == null || id(v.packCount))
    && (reading?.price ?? null) === (price ? v.lastPrice : null)
    && (reading?.listPrice ?? null) === (price && positive(v.lastListPrice) ? v.lastListPrice : null)
    && (reading?.inStock ?? null) === (stock ? v.lastInStock : null)
    && (!reading || (reading.grams === (v.grams ?? null) && reading.packCount === (v.packCount ?? null))),
    `Günlük seçenek kaydı fiyat, stok veya paket bilgisiyle uyuşmuyor (${v.id}).`);
}

// Satıcı takibi, stok ve rapora özgü ayrımlar hesaplama sırasında uygulanır.
// Buradaki tüm satırlar, kapsam dışında kalanlar dahil, sayımda ayrıca tutulur.
export function buildSnapshot({ roasters, products, variants, report, checkpoint }) {
  assertPublishable({ checkpoint, report });
  const { date: d, runId: run } = checkpoint;
  const { summary, results } = report;
  const sample = checkpoint.history?.at(-1);
  check(validDay(d) && nonempty(run) && sample?.date === d && checkpoint.catalogVersion === 2
    && Array.isArray(results) && results.length === summary.taranan
    && new Set(results.map(r => r.business)).size === results.length,
    'Koşu tarihi, katalog sürümü veya satıcı raporu tutarsız.');
  for (const [key, rows] of Object.entries({ roasters, products, variants })) {
    check(Array.isArray(rows) && rows.length > 0 && rows.length === summary.depo?.[key],
      `Koşu raporundaki kayıt sayısı değişti (${key}).`);
  }
  const stores = indexed(roasters, 'name', 'Satıcı');
  validateRoster(stores);
  const items = indexed(products, 'identityKey', 'Ürün');
  indexed(variants, 'identityKey', 'Seçenek');
  for (const p of products) {
    check(stores.has(p.roasterId) && nonempty(p.name), `Ürün adı veya satıcısı eksik (${p.id}).`);
  }

  const { storedSaleGrams, historyOnly } = storedWeights(products, variants);
  const legacy = legacyPackCounts(products, variants);
  const former = riominasPair(products, variants, roasters)?.former.id;
  const counts = {}, data = [], reset = {}, urls = {};
  const accepted = new Map();
  for (const v of variants) {
    const p = items.get(v.productId);
    check(p, `Seçeneğin ürünü bulunamadı (${v.id}).`);
    const m = stores.get(p.roasterId);
    checkReading(v, d);
    if (v.priceHistorySince) reset[v.id] = v.priceHistorySince;
    urls[v.id] = v.url ?? null;
    if (v.lastPriceVerifiedAt === d) accepted.set(m.name, (accepted.get(m.name) || 0) + 1);

    const size = storedSaleGrams(v);
    let status = 'ok';
    if (!v.isActive || v.lastSeen !== d) status = 'unseen';
    else if (v.lastPriceVerifiedAt !== d) status = 'price';
    else if (!positive(size)) status = 'weight';
    else if (historyOnly.has(v.id) || v.id === former) status = 'old';
    else if (!['active', 'partial'].includes(m.dataStatus)) status = 'source';
    else {
      const scope = scopeDecision(p, v, m);
      const url = p.url || (m.website && p.urlPath ? m.website + p.urlPath : m.website);
      if (scope === 'mixed' || scope === 'exclude'
        || (scope !== 'coffee' && catalogExclusion(p, m, url))) status = 'scope';
    }
    counts[status] = (counts[status] || 0) + 1;
    if (status !== 'ok') continue;
    const pack = (Object.hasOwn(v, 'packCount') ? v.packCount : legacy.get(v.id)) ?? 1;
    const stock = v.lastStockVerifiedAt === d ? Number(v.lastInStock) : null;
    check(id(pack) && typeof v.label === 'string', `Paket veya seçenek bilgisi geçersiz (${v.id}).`);
    data.push([v.id, p.id, m.id, size, pack, v.lastPrice, v.lastListPrice ?? null, stock,
      p.name, v.label, v.grams ?? null, v.priceHistorySince || '']);
  }
  const prices = [...accepted.values()].reduce((a, b) => a + b, 0);
  check(prices === sample.acceptedRows && prices === summary.dogrulananFiyat
    && results.filter(row => row.acceptedRows > 0 && !row.error).length === sample.priceSources
    && results.every(row => nonempty(row.business) && row.acceptedRows === (accepted.get(row.business) || 0))
    && results.reduce((sum, row) => sum + row.acceptedRows, 0) === prices,
    'İşletme bazında doğrulanan fiyat sayıları raporla uyuşmuyor.');
  check(data.length > 0 && data.length === counts.ok, 'Uygun seçenek bulunamadı.');
  const kismi = roasters.filter(m => Object.hasOwn(sellers, m.id) && m.dataStatus === 'partial').length;
  return { d, run, total: variants.length, counts, data, idx: { ...sellers }, reset, urls, kayitli: roasters.length, kismi };
}

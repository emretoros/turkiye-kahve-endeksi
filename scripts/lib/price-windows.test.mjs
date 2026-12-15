import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { priceWindows } from './price-windows.mjs';
import { assertCatalogIntegrity } from './catalog-integrity.mjs';

const asOf = '2028-03-01';
const day = n => new Date(Date.parse(asOf) - n * 86_400_000).toISOString().slice(0, 10);
const span = (start, end, price, overrides) => ({
  from: day(start), through: day(end), price, listPrice: null, inStock: true,
  grams: 250, packCount: 2, ...overrides
});
const current = span(0, 0, 400, { listPrice: 650 });
const variant = (...dailyObservations) => ({
  id: 7, isActive: true, lastSeen: asOf, grams: 250, packCount: 2, dailyObservations, lastPrice: 400, lastInStock: true,
  lastPriceVerifiedAt: asOf, lastStockVerifiedAt: asOf
});

test('30/90 gün bugünden önceki takvim günleridir, aynı fiyatın tekrarları gün başına bir kere sayılır', () => {
  const v = variant(span(91, 91, 150), span(90, 31, 490), span(30, 2, 500),
    span(1, 1, 450), current, span(-1, -1, 200));
  assert.deepEqual(priceWindows(v, asOf), {
    30: { days: 30, min: 450, median: 500 },
    90: { days: 90, min: 450, median: 490 },
    discount: true
  });
  assert.equal(priceWindows(v, asOf, new Set([day(1)])).discount, false);
  assert.equal(priceWindows(v, asOf, new Set([asOf])).discount, false);
});

test('fiyat değişimleri, önceki gün alanı, liste fiyatı veya yalnız bugünkü fiyat geçmiş sayılmaz', () => {
  const legacy = { ...variant(), previousDailyPrice: { price: 500, date: day(1) } };
  delete legacy.dailyObservations;
  assert.equal(priceWindows(legacy, asOf), null);
  assert.equal(priceWindows(variant(current), asOf), null);
  assert.equal(priceWindows(variant(span(30, 1, null), current), asOf), null);
  assert.equal(priceWindows(variant(span(95, 91, 500), current), asOf), null);
  assert.equal(priceWindows(variant(span(30, 1, 400), current), asOf).discount, false);
  assert.equal(priceWindows(variant(span(30, 30, 399), span(29, 1, 600), current), asOf).discount, false);
});

test('eksik gün taşınmaz ve sınırlı pencerenin gözlem sayısı açıktır', () => {
  const first = span(30, 17, 500.01);
  const last = span(15, 1, 500.02);
  const sparse = variant(first, last, current);
  const month = { days: 29, min: 500.01, median: 500.02 };
  assert.deepEqual(priceWindows(sparse, asOf), { 30: month, 90: month, discount: false });
  assert.deepEqual(priceWindows(variant(span(90, 90, 500), current), asOf), {
    30: null, 90: { days: 1, min: 500, median: 500 }, discount: false
  });
  const even = variant(span(2, 2, 500), span(1, 1, 500.01), current);
  assert.equal(priceWindows(even, asOf)[30].median, 500.01);
});

test('her gün satış fiyatı olsa bile stok teyidi eksikse indirim çıkmaz', () => {
  const past = span(30, 1, 500);
  for (const inStock of [false, null]) {
    const before = variant(span(30, 2, 500), span(1, 1, 450, { inStock }), current);
    assert.equal(priceWindows(before, asOf)[30].days, 30);
    assert.equal(priceWindows(before, asOf).discount, false);
    assert.equal(priceWindows(variant(past, { ...current, inStock }), asOf).discount, false);
  }
  assert.equal(priceWindows(variant(past), asOf).discount, false);
  for (const patch of [{ isActive: false }, { lastSeen: day(1) }, { lastInStock: false }, { lastStockVerifiedAt: day(1) },
    { previousDailyPrice: { date: day(1), price: 390, grams: 250, packCount: 2 } },
    { previousDailyPrice: { date: day(2), price: 500, grams: 250, packCount: 2 } },
    { lastPriceVerifiedAt: day(1) }, { lastPrice: 350 }]) {
    assert.equal(priceWindows({ ...variant(past, current), ...patch }, asOf).discount, false);
  }
});

test('farklı gramaj, adet, seri, karışık kimlik veya geçersiz tarih pencereye karışmaz', () => {
  const v = variant(span(90, 61, 900, { grams: 500 }), span(60, 31, 100, { packCount: null }),
    span(30, 21, 120, { packCount: 1 }), span(20, 1, 550), current);
  const window = { days: 20, min: 550, median: 550 };
  assert.deepEqual(priceWindows(v, asOf), { 30: window, 90: window, discount: false });
  const newer = priceWindows({ ...v, priceHistorySince: day(5) }, asOf, new Set([day(3)]));
  assert.equal(newer[30].days, 4);
  assert.equal(priceWindows(v, '2028-02-30'), null);
  assert.equal(priceWindows({ ...v, grams: null }, asOf), null);
  assert.equal(priceWindows({ ...v, priceHistorySince: '2028-02-32' }, asOf), null);
  assert.throws(() => priceWindows(variant(span(30, 1, 500), span(1, 1, 500)), asOf), /Geçersiz günlük/);
});

test('önizleme ve kabul denetimi günlük özetleri kaynakla eşler, eski fiyat dizisi değişmez', t => {
  const root = mkdtempSync(join(tmpdir(), 'kahve-windows-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('../', import.meta.url), join(root, 'scripts'), { recursive: true });
  mkdirSync(join(root, 'data'));
  const roasters = ['active', 'blocked'].map((dataStatus, i) => ({
    id: i + 1, name: 'Kavurucu ' + i, dataStatus, website: 'https://example.org/' + i
  }));
  const variants = [
    {}, { dailyObservations: undefined }, { lastStockVerifiedAt: day(1) },
    { lastPriceVerifiedAt: day(1) }, {}, {}, { dailyObservations: [current] }
  ].map((changes, i) => ({
    ...variant(span(30, 1, 500), current), id: i + 1, productId: i + 1, identityKey: 'v' + i,
    previousDailyPrice: { date: day(1), price: 500, grams: 250, packCount: 2 }, ...changes
  }));
  const products = variants.map(({ id }) => ({
    id, roasterId: id === 5 ? 2 : 1, identityKey: 'p' + id, platform: 'shopify',
    name: 'Etiyopya Filtre Kahve ' + id, url: 'https://example.org/coffee/' + id
  }));
  const observations = [480, 490].map(price => JSON.stringify({
    variantId: 6, observedAt: day(10), runId: 'conflict', price, grams: 250, packCount: 2
  })).join('\n');
  for (const [name, data] of Object.entries({
    roasters, products, variants, collection_checkpoint: { date: asOf, runId: 'test', catalogVersion: 2 }
  })) writeFileSync(join(root, 'data', name + '.json'), JSON.stringify(data));
  writeFileSync(join(root, 'data', 'price_observations.ndjson'), observations);
  execFileSync(process.execPath, ['scripts/prepare-data.mjs', '--preview'], { cwd: root });
  const read = name => JSON.parse(readFileSync(join(root, '.astro/catalog-preview', name + '.json'), 'utf8'));
  const rows = read('products');
  const history = read('price_history');
  const row = id => rows.find(r => r.variantId === id);
  assert.deepEqual(history[1], [[day(1), 500], [asOf, 400]]);
  assert.equal(row(1).priceWindows.discount, true);
  assert.equal(row(3).priceWindows.discount, false);
  assert.equal(row(6).priceWindows[30].days, 29);
  assert.equal(row(6).priceWindows.discount, false);
  for (const id of [2, 4, 5, 7]) assert.equal(Object.hasOwn(row(id), 'priceWindows'), false);
  const sample = { rows, metadata: read('metadata'), history, mixedSets: read('mixed_sets'),
    products, variants, roasters, observations };
  assertCatalogIntegrity(sample);
  for (const alter of [
    r => delete r[0].priceWindows,
    r => { r[0].priceWindows[30].median += 0.01; },
    r => { r[0].priceWindows[90].days++; },
    r => { r[0].stock = 'Belirsiz'; },
    r => { r[0].checkedAt = day(1); },
    r => { r[1].priceWindows = null; },
    r => { r[2].priceWindows.discount = true; },
    r => { r.find(x => x.variantId === 6).priceWindows.discount = true; }
  ]) {
    const copy = structuredClone(rows);
    alter(copy);
    assert.throws(() => assertCatalogIntegrity({ ...sample, rows: copy }), /Dönem fiyatı|İndirimin/);
  }
});

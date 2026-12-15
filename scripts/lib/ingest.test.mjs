import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ingestOffers } from './ingest.mjs';
import { openStore } from './store.mjs';
import { countedPackage } from './package-count.mjs';
import { bundleWeight } from './bundle-weight.mjs';
import { legacyNetGrams, sameNetWeight } from './net-weight.mjs';
import { dailyObservations } from './daily-observations.mjs';

const offer = { platform: 'shopify', host: 'coffee.example', platformProductId: '1', platformVariantId: '2',
  productName: 'Filtre kahve', url: 'https://coffee.example/p/1', price: 500, grams: 250, inStock: true, currency: 'TRY' };

function setup(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kahve-observations-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function collect(date, records) {
    const store = openStore(dir, { date });
    const roaster = store.upsertRoaster({ business: 'Test' });
    const report = ingestOffers(store, roaster, records, date, 'shopify');
    store.save();
    return { variant: store.variants[0], ...report };
  }
  return { dir, collect };
}

const petraOffer = {
  ...offer, host: 'petracoffee.com', platformProductId: '9092128735372', platformVariantId: '47119914500236',
  url: 'https://petracoffee.com/products/3lu-kenya-tadim-paketi?variant=47119914500236',
  productName: "3'lü Kenya Tadım Paketi", variantTitle: 'Çekirdek Kahve', price: 880, grams: 300
};

test('sabit fiyat ve stok yalnız aralıksız doğrulama günlerinde kalıcı olur', t => {
  const { dir, collect } = setup(t);
  const raw = () => readFileSync(path.join(dir, 'price_observations.ndjson'), 'utf8');
  const first = collect('2028-02-28', [offer, offer]);
  const original = raw();
  assert.equal(first.changed, 1);
  assert.equal(collect('2028-02-28T21:00:00Z', [offer]).changed, 0); // İstanbul'da 29 Şubat
  assert.equal(collect('2028-02-29', [offer, offer]).changed, 0);
  collect('2028-03-01', []);
  assert.equal(collect('2028-03-02', [{ ...offer, price: 1 }]).quarantined, 1);
  assert.equal(collect('2028-03-03', [offer, { ...offer, inStock: false }]).quarantined, 2);
  const { variant } = collect('2028-03-04', [offer]);
  assert.equal(variant.dailyObservations.length, 2);
  assert.equal(raw(), original);
  const persisted = openStore(dir).variants[0];
  const expected = ['2028-02-28', '2028-02-29', '2028-03-04'].map(observedAt => ({
    variantId: persisted.id, observedAt, price: 500, listPrice: null, inStock: true, grams: 250, packCount: null
  }));
  assert.deepEqual(dailyObservations(persisted), expected);
  assert.deepEqual(dailyObservations(persisted, { from: '2028-02-29', through: '2028-03-03' }), [expected[1]]);
  assert.deepEqual(dailyObservations(persisted, { through: '2028-02-26' }), []);
});

test('stok ve fiyat bağımsızdır, teyit edilmeyen alanlar önceki günden taşınmaz', t => {
  const { collect } = setup(t);
  collect('2026-12-28', [offer]);
  collect('2026-12-29', [{ ...offer, inStock: null, listPrice: 620 }]);
  const stock = collect('2026-12-30', [{ ...offer, price: null, inStock: false }]);
  assert.equal(stock.acceptedRows, 0);
  collect('2026-12-31', [{ ...offer, price: null, inStock: null }]);
  collect('2027-01-01', [{ ...offer, price: '500', inStock: undefined }]);
  const unknown = collect('2027-01-02', [{ ...offer, inStock: 'false' }]);
  assert.deepEqual(dailyObservations(unknown.variant).map(r => [r.observedAt, r.price, r.listPrice, r.inStock]), [
    ['2026-12-28', 500, null, true],
    ['2026-12-29', 500, 620, null],
    ['2026-12-30', null, null, false],
    ['2027-01-02', 500, null, null]
  ]);
});

test('aynı gün tekrarlanan taramalar son geçerli alanları tek güne birleştirir', t => {
  const { collect } = setup(t);
  const date = '2026-12-19';
  collect('2026-12-18', [offer]);
  collect(date, [offer]);
  collect(date, [{ ...offer, price: 550, inStock: null, listPrice: 625 }]);
  const stock = collect(date, [{ ...offer, price: null, inStock: false }]);
  assert.deepEqual(dailyObservations(stock.variant).map(r => [r.observedAt, r.price, r.listPrice, r.inStock]), [
    ['2026-12-18', 500, null, true],
    [date, 550, 625, false]
  ]);
  const same = collect(date, [offer]);
  assert.equal(same.variant.dailyObservations.length, 1);
  assert.deepEqual(dailyObservations(same.variant).map(r => r.price), [500, 500]);
  const resized = collect(date, [{ ...offer, grams: 750, unitGrams: 250, packCount: 3, gramsVerified: true, price: null }]);
  assert.deepEqual(dailyObservations(resized.variant).map(r => [r.grams, r.packCount, r.price]), [
    [250, null, 500], [250, 3, null]
  ]);
});

test('günlük kayıt öncesi tarihçe aynen kalır, geçmiş gün uydurulmaz', t => {
  const { collect, dir } = setup(t);
  const { variant } = collect('2026-12-15', [offer]);
  delete variant.dailyObservations;
  writeFileSync(path.join(dir, 'variants.json'), JSON.stringify([variant]));
  const raw = () => readFileSync(path.join(dir, 'price_observations.ndjson'), 'utf8');
  const initial = raw();
  assert.deepEqual(dailyObservations(variant), []);
  const verified = collect('2026-12-16', [{ ...offer, inStock: null }]);
  assert.equal(verified.changed, 0);
  assert.equal(raw(), initial);
  const rows = dailyObservations(verified.variant);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].observedAt, '2026-12-16');
  assert.equal(rows[0].inStock, null);
  assert.throws(() => collect('2026-12-14', [offer]), /tarih sırası/);
  assert.deepEqual(dailyObservations(openStore(dir).variants[0]), rows);
  const span = verified.variant.dailyObservations[0];
  for (const invalid of [[span, span], [{ ...span, from: '2026-02-31' }], [{ ...span, price: null }]]) {
    assert.throws(() => dailyObservations({ ...variant, dailyObservations: invalid }), /Geçersiz günlük/);
  }
});

test('kargo ölçümü düzeltilirken seri sürer, gerçek 300 g paket gelince yeni seri açılır', t => {
  const { dir, collect } = setup(t);
  const first = collect('2026-12-12', [{ ...petraOffer, gramsVerified: false }]);
  const history = () => readFileSync(path.join(dir, 'price_observations.ndjson'), 'utf8');
  const original = history();
  const net = { ...petraOffer, grams: 180, gramsVerified: true };
  const corrected = collect('2026-12-13', [net]);
  assert.equal(corrected.changed, 0);
  assert.equal(corrected.variant.id, first.variant.id);
  assert.equal(corrected.variant.grams, 180);
  assert.equal(corrected.variant.priceHistorySince, undefined);
  const previous = corrected.variant.previousDailyPrice;
  assert.equal(sameNetWeight(corrected.variant, previous, previous.date), true);
  assert.equal(sameNetWeight(corrected.variant, previous, '2026-12-14'), false);
  assert.equal(collect('2026-12-13', [net]).changed, 0);
  const conflict = collect('2026-12-14', [{ ...net, grams: null, price: 1000, bundleConflict: true }]);
  assert.equal(conflict.quarantined, 1);
  assert.deepEqual(conflict.variant, corrected.variant);
  assert.equal(history(), original);
  const changed = collect('2026-12-15', [{ ...petraOffer, gramsVerified: true }]);
  assert.equal(changed.changed, 1);
  assert.equal(changed.variant.priceHistorySince, '2026-12-15');
  assert.equal(changed.variant.weightCorrection, null);
  assert.equal(JSON.parse(history().trim().split('\n').at(-1)).grams, 300);
  const reopened = openStore(dir);
  assert.equal(reopened.storedSaleGrams(reopened.variants[0]), 300);
});

test('yeni ve açıkça doğrulanmış 300 g paket ile bilinmeyen Petra seçeneği eski ölçüm sayılmaz', t => {
  const { dir, collect } = setup(t);
  collect('2026-12-13', [{ ...petraOffer, gramsVerified: true }]);
  const store = openStore(dir);
  assert.equal(store.storedSaleGrams(store.variants[0]), 300);
  const { weightCorrection, ...legacy } = store.variants[0];
  const product = store.products[0];
  assert.equal(legacyNetGrams(product, legacy), 180);
  assert.equal(legacyNetGrams(product, { ...legacy, label: 'Başka seçenek' }), null);
  assert.equal(legacyNetGrams(product, { ...legacy, platformVariantId: '9999',
    url: petraOffer.url.replace('47119914500236', '9999') }), null);
});

test('Kaave kapsüllerinin düzeltilmesi fiyat kontrolünü ve önceki tarihçe sınırını korur', t => {
  const { dir, collect } = setup(t);
  const old = {
    platform: 'jsonld', host: 'kaave.com.tr', platformProductId: '36000011', platformVariantId: null,
    url: 'https://kaave.com.tr/crema-gusto-kapsul-kahve', productName: 'KV-KAPSÜL CREMA GUSTO 5,5g x 10',
    price: 209, grams: 60, currency: 'TRY', inStock: true
  };
  const { variant } = collect('2026-12-12', [old]);
  variant.priceHistorySince = '2026-11-30';
  writeFileSync(path.join(dir, 'variants.json'), JSON.stringify([variant]));
  const net = { ...old, grams: 55, gramsVerified: true };
  const corrected = collect('2026-12-13', [net]);
  assert.equal(corrected.changed, 0);
  assert.equal(corrected.variant.priceHistorySince, '2026-11-30');
  assert.equal(sameNetWeight(corrected.variant, { grams: 60 }, '2026-12-12'), true);
  assert.equal(sameNetWeight(corrected.variant, { grams: 300 }, '2026-12-12'), false);
  const changed = collect('2026-12-14', [{ ...net, productName: 'KV-KAPSÜL CREMA GUSTO 6 g x 10', grams: 60 }]);
  assert.equal(changed.variant.priceHistorySince, '2026-12-14');
  assert.equal(changed.changed, 1);
  const store = openStore(dir);
  assert.equal(store.storedSaleGrams(store.variants[0]), 60);
});

test('conflicting and quarantined offers keep the previous verified price, dates and history', t => {
  const { collect, dir } = setup(t);
  collect('2026-11-27', [offer]);
  const conflict = collect('2026-11-28', [offer, { ...offer, price: 800 }]);
  assert.equal(conflict.variant.lastSeen, '2026-11-27');
  assert.equal(conflict.quarantined, 2);
  assert.equal(conflict.acceptedRows, 0);
  assert.deepEqual(conflict.issues.map(i => i.price), [500, 800]);
  assert.ok(conflict.issues.every(i => i.flags.some(f => f.rule === 'CONFLICTING_OFFERS')));
  const bad = collect('2026-11-29', [{ ...offer, price: 10 }]);
  assert.equal(bad.variant.lastPrice, 500);
  assert.equal(bad.variant.lastStockVerifiedAt, '2026-11-27');
  assert.equal(readFileSync(path.join(dir, 'price_observations.ndjson'), 'utf8').trim().split('\n').length, 1);
});

test('legacy snapshot captures actual dates on first touch and holds yesterday across same-day repeats', t => {
  const { collect, dir } = setup(t);
  const { variant } = collect('2026-11-28', [offer]);
  for (const key of ['lastPriceVerifiedAt', 'lastStockVerifiedAt', 'previousDailyPrice']) delete variant[key];
  writeFileSync(path.join(dir, 'variants.json'), JSON.stringify([variant]));
  const current = collect('2026-11-28T21:20:00Z', [{ ...offer, price: 900, inStock: null }]);
  assert.equal(current.variant.lastPriceVerifiedAt, '2026-11-29');
  assert.equal(current.variant.lastStockVerifiedAt, '2026-11-28');
  assert.ok(current.issues.some(i => i.flags.some(f => f.rule === 'PRICE_JUMP')));
  const later = collect('2026-11-29', [{ ...offer, price: 920, grams: 400, gramsVerified: true }]);
  assert.deepEqual(later.variant.previousDailyPrice, { date: '2026-11-28', price: 500, grams: 250 });
  assert.equal(later.variant.grams, 400);
  assert.equal(later.variant.id, variant.id);
  const stock = collect('2026-11-30', [{ ...offer, price: null, grams: 400, inStock: false }]);
  assert.equal(stock.variant.lastPriceVerifiedAt, '2026-11-29');
  assert.equal(stock.variant.lastStockVerifiedAt, '2026-11-30');
});

test('same offer twice counts as a single verified measurement', t => {
  const { collect } = setup(t);
  const first = collect('2026-11-29', [offer, offer]);
  assert.equal(first.acceptedRows, 1);
  assert.equal(first.changed, 1);
  const repeat = collect('2026-11-30', [offer]);
  assert.equal(repeat.changed, 0);
  assert.equal(repeat.variant.previousDailyPrice.price, 500);
  assert.equal(repeat.variant.lastPriceVerifiedAt, '2026-11-30');
});

test('a corrected package starts a new durable history at the unchanged package price', t => {
  const { collect, dir } = setup(t);
  collect('2026-11-28', [offer]);
  const corrected = { ...offer, grams: 400, gramsVerified: true };
  const result = collect('2026-11-29', [corrected]);
  assert.equal(result.variant.priceHistorySince, '2026-11-29');
  assert.equal(result.changed, 1);
  assert.equal(collect('2026-11-29', [corrected]).changed, 0);
  const history = readFileSync(path.join(dir, 'price_observations.ndjson'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(history.map(x => [x.observedAt, x.grams, x.price]), [
    ['2026-11-28', 250, 500], ['2026-11-29', 400, 500]
  ]);
});

test('URL anahtarlı sette eski fiyat serisi sürer ve çelişkili içerik son kaydı değiştirmez', t => {
  const { collect, dir } = setup(t);
  const urlPath = '/product-page/tani%c5%9fma-seti-special-blend';
  const old = {
    platform: 'jsonld', host: 'caftcoffee.com', urlPath, url: 'https://www.caftcoffee.com' + urlPath,
    productName: 'TANIŞMA SETİ SPECIAL BLEND', variantTitle: '', grams: 200, gramsVerified: true,
    price: 855, currency: 'TRY', inStock: true
  };
  const first = collect('2026-12-12', [old]);
  const history = () => readFileSync(path.join(dir, 'price_observations.ndjson'), 'utf8');
  const original = history();
  const descriptionText = 'PAKET İÇERİĞİ: 1 ADET 200 GR ESPRESSO BLEND (ÇEKİRDEK), 1 ADET 200 GR BREAKFAST BLEND NO 2 (ÇEKİRDEK), 1 ADET 200 GR TÜRK KAHVESİ (TÜRK KAHVESİNE GÖRE ÖĞÜTÜLMÜŞ)';
  const current = { ...old, ...bundleWeight({ ...old, descriptionText }) };
  const verified = collect('2026-12-13', [current]);
  assert.equal(verified.changed, 0);
  assert.equal(verified.variant.id, first.variant.id);
  assert.equal(verified.variant.grams, 200);
  assert.equal(verified.variant.packCount, 3);
  assert.equal(verified.variant.priceHistorySince, undefined);
  assert.equal(verified.variant.previousDailyPrice.price, 855);
  assert.equal(collect('2026-12-13', [current]).changed, 0);
  const incomplete = { ...old, price: 950, ...bundleWeight({ ...old, descriptionText: '1 adet 200 gr' }) };
  const rejected = collect('2026-12-14', [incomplete]);
  assert.equal(rejected.quarantined, 1);
  assert.ok(rejected.issues[0].flags.some(f => f.rule === 'CONFLICTING_BUNDLE'));
  assert.deepEqual(rejected.variant, verified.variant);
  assert.equal(history(), original);
  const store = openStore(dir);
  assert.equal(store.variants.length, 1);
  assert.equal(store.storedSaleGrams(store.variants[0]), 600);
});

test('aynı adet seçeneğinin neti düzeltildiğinde geçmiş korunur, adet değişirse yeni seri başlar', t => {
  const { collect, dir } = setup(t);
  const pack = {
    ...offer, host: 'shazel.com.tr', url: 'https://shazel.com.tr/products/kahve?variant=2',
    productName: 'Shazel Filtre Kahve 500 gr.', variantTitle: '3', grams: 500, price: 1549, gramsVerified: true
  };
  const single = { ...pack, platformVariantId: '1', variantTitle: '1', price: 597.55 };
  const selected = (label) => ({
    ...pack, variantTitle: label, ...countedPackage({
      ...pack, name: pack.productName, label, hasSingle: true, options: [{ name: 'Adet' }]
    })
  });
  const first = collect('2026-12-12', [pack, single]);
  const history = () => readFileSync(path.join(dir, 'price_observations.ndjson'), 'utf8');
  const original = history();
  const corrected = collect('2026-12-13', [selected('3')]);
  assert.equal(corrected.variant.id, first.variant.id);
  assert.equal(corrected.variant.priceHistorySince, undefined);
  assert.equal(corrected.variant.previousDailyPrice.price, 1549);
  assert.equal(corrected.changed, 0);
  assert.equal(history(), original);
  const reopened = openStore(dir);
  assert.equal(reopened.storedSaleGrams(reopened.variants[0]), 1500);
  const changed = collect('2026-12-14', [selected('6')]);
  assert.equal(changed.variant.priceHistorySince, '2026-12-14');
  assert.equal(changed.variant.previousDailyPrice.packCount, 3);
  assert.equal(changed.changed, 1);
  assert.ok(history().startsWith(original));
  assert.equal(JSON.parse(history().trim().split('\n').at(-1)).packCount, 6);
  assert.equal(collect('2026-12-14', [selected('6')]).changed, 0);
  const noPrice = collect('2026-12-15', [{ ...selected('3'), price: null }]);
  assert.equal(noPrice.variant.lastPrice, null);
});

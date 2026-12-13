import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathOf, productKey, variantKey } from './identity.mjs';
import { isHistoricalOffer } from './historical-offers.mjs';
import { ingestOffers } from './ingest.mjs';
import { openStore } from './store.mjs';

const tasting = {
  platform: 'jsonld', host: 'recoltecoffee.com', productName: 'Tadım Paketi 3 x 250g',
  url: 'https://www.recoltecoffee.com/product-page/tadım-paketi', grams: 2250, price: 1550
};
const coffee = {
  platform: 'woocommerce', host: 'coffeetropic.com', platformProductId: '16631', platformVariantId: '33969',
  productName: 'Terra Single Origin Burundi Rwegura Kayanza',
  url: 'https://coffeetropic.com/urun/terra-single-origin-burundi-rwegura-kayanza/?attribute_pa_package=4x250gr&attribute_pa_grinding=beans',
  variantTitle: 'Gramaj: 4 x 250 Gr, Öğütme: Çekirdek', grams: 250, price: 950, currency: 'TRY'
};
const valid = { ...coffee, grams: 1000, gramsVerified: true, inStock: false };
const product = (id, r) => ({
  id, roasterId: id, identityKey: productKey(r).key, name: r.productName, platform: r.platform,
  platformProductId: r.platformProductId, urlPath: pathOf(r.url), status: 'active'
});
const variant = (id, productId, r, date) => ({
  id, productId, identityKey: variantKey(r).key, platformVariantId: r.platformVariantId,
  url: r.url, label: r.variantTitle || '', isActive: true, grams: r.grams,
  firstSeen: date, lastSeen: date, lastPrice: r.price, lastInStock: true
});
const old = variant(1, 1, tasting, '2026-11-29');
const current = variant(2, 1, {
  ...tasting, url: encodeURI(tasting.url), grams: 750, price: 1700
}, '2026-12-13');
const pack = variant(3, 2, coffee, '2026-11-27');
const single = variant(4, 2, {
  ...coffee, platformVariantId: '16637', url: coffee.url.replace('4x250gr', '1kg'),
  variantTitle: 'Gramaj: 1 Kg, Öğütme: Çekirdek', grams: 1000, price: 850
}, '2026-11-27');

test('Récolte için aynı yolda doğru gramajlı daha yeni teklif gerekir', () => {
  const p = product(1, tasting);
  assert.equal(isHistoricalOffer(p, old, [current]), true);
  assert.equal(isHistoricalOffer({ ...p, name: 'Tadım Paketi' }, old, [current]), true);
  assert.equal(isHistoricalOffer(p, current, [old]), false);
  assert.equal(isHistoricalOffer(p, old, []), false);
  for (const change of [{ productId: 5 }, { url: coffee.url }, { label: 'Başka kahve' },
    { lastSeen: old.lastSeen }, { grams: 450 }, { lastPrice: null }]) {
    assert.equal(isHistoricalOffer(p, old, [{ ...current, ...change }]), false);
  }
});

test('Coffee Tropic tekli paket, farklı seçim veya daha yeni ölçüm bu kapsama girmez', () => {
  const p = product(2, coffee);
  assert.equal(isHistoricalOffer(p, pack, []), true);
  assert.equal(isHistoricalOffer(p, single, []), false);
  for (const change of [{ url: single.url }, { platformVariantId: '999' }, { label: single.label },
    { lastSeen: '2026-12-13' }, { grams: 1000 }, { lastPriceVerifiedAt: '2026-12-13' }]) {
    assert.equal(isHistoricalOffer(p, { ...pack, ...change }, []), false);
  }
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'coffee-history-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const data = join(root, 'data');
  mkdirSync(data);
  cpSync(new URL('../', import.meta.url), join(root, 'scripts'), { recursive: true });
  const write = (name, value) => writeFileSync(join(data, name + '.json'), JSON.stringify(value));
  write('roasters', [{ id: 1, name: 'Récolte', dataStatus: 'active' }, { id: 2, name: 'Coffee Tropic', dataStatus: 'blocked' }]);
  write('products', [product(1, tasting), product(2, coffee)]);
  write('variants', [old, current, pack, single]);
  const observations = [
    { variantId: 1, price: 1550, observedAt: '2026-08-20' },
    { variantId: 1, price: 999, observedAt: '2026-10-27', quarantined: true },
    { variantId: 3, price: 950, observedAt: '2026-11-27' }
  ];
  writeFileSync(join(data, 'price_observations.ndjson'), observations.map(o => JSON.stringify(o)).join('\n') + '\n');
  function build(date) {
    write('collection_checkpoint', { date, runId: 'fixture' });
    execFileSync(process.execPath, [join(root, 'scripts', 'prepare-data.mjs')]);
    const read = name => JSON.parse(readFileSync(join(root, 'public', 'data', name + '.json'), 'utf8'));
    return { rows: read('products'), history: read('price_history'), metadata: read('metadata') };
  }
  function collect(r, date = '2026-12-13') {
    const store = openStore(data, { date });
    const roaster = store.roasters.find(s => s.id === (r.platform === 'jsonld' ? 1 : 2));
    const report = ingestOffers(store, roaster, [r], date, r.platform);
    store.save();
    return report;
  }
  return { data, build, collect };
}

test('eski tekliflerin geçmişi 21 gün sonrasında da korunur, komşu teklif olağan sürede düşer', t => {
  const { build } = fixture(t);
  const first = build('2026-12-13');
  assert.deepEqual(first, build('2026-12-13'));
  for (const day of [13, 18, 19, 20, 21]) {
    const { rows, history, metadata } = day === 13 ? first : build('2026-12-' + day);
    assert.deepEqual(rows.map(r => r.variantId).filter(Boolean), day <= 18 ? [2, 4] : [2]);
    assert.equal(metadata.namedProducts, day <= 18 ? 2 : 1);
    assert.deepEqual(history[1], [['2026-08-20', 1550], ['2026-11-29', 1550]]);
    assert.deepEqual(history[2], [['2026-12-13', 1700]]);
    assert.deepEqual(history[3], [['2026-11-27', 950]]);
  }
});

test('eski ölçüm tekrarlanmaz, doğrulanmış dört paket kendi kimliğiyle ve geçmişiyle döner', t => {
  const { data, build, collect } = fixture(t);
  for (const bad of [tasting, coffee, { ...valid, price: null }, { ...valid, gramsVerified: false },
    { ...valid, unitGrams: 250 }, { ...valid, variantTitle: single.label }, { ...valid, url: single.url }]) {
    assert.equal(collect(bad).quarantined, 1);
  }
  assert.deepEqual(openStore(data).variants, JSON.parse(JSON.stringify([old, current, pack, single])));
  assert.equal(collect(valid).acceptedRows, 1);
  assert.equal(collect(valid).changed, 0);
  assert.equal(collect({ ...valid, grams: 250 }, '2026-12-14').quarantined, 1);
  const { rows, history } = build('2026-12-14');
  const row = rows.find(x => x.variantId === pack.id);
  assert.equal(row.grams, 1000);
  assert.equal(row.pricePerKg, 950);
  assert.equal(row.priceVerifiedAt, '2026-12-13');
  assert.deepEqual(history[3], [['2026-11-27', 950], ['2026-12-13', 950]]);
  assert.ok(rows.some(x => x.variantId === single.id && x.price === 850));
});

test('düzeltmeden sonra doğrulanan gerçek paket boyu değişikliği yeni fiyat serisi başlatır', t => {
  const { data, build, collect } = fixture(t);
  assert.equal(collect(valid).acceptedRows, 1);
  const next = {
    ...valid, grams: 1200, variantTitle: valid.variantTitle.replace('4 x 250', '4 x 300'),
    url: valid.url.replace('4x250gr', '4x300gr')
  };
  const day = '2026-12-14';
  for (const bad of [{ ...next, url: valid.url }, { ...next, grams: 300 }, { ...next, price: null },
    { ...valid, url: single.url, variantTitle: single.label }]) {
    assert.equal(collect(bad, day).quarantined, 1);
  }
  const path = join(data, 'price_observations.ndjson');
  const observations = readFileSync(path, 'utf8');
  assert.equal(collect(next, day).acceptedRows, 1);
  const updated = openStore(data).variants.find(v => v.id === pack.id);
  assert.equal(updated.weightCorrection, null);
  assert.equal(updated.priceHistorySince, day);
  assert.ok(readFileSync(path, 'utf8').startsWith(observations));
  const { rows, history } = build(day);
  assert.equal(rows.find(x => x.variantId === pack.id).grams, 1200);
  assert.deepEqual(history[pack.id], [[day, 950]]);
});

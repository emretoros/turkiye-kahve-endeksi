import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { collectShopify } from './collectors.mjs';
import { ingestOffers } from './ingest.mjs';
import { openStore } from './store.mjs';

const variants = [
  [44389817418032, '250G Kenya Peaberry + 500G Min-Nut Kavrulmuş Nitelikli Fındık', '454.00'],
  [44389888426288, '250G Kenya AA + 500G Min-Nut Kavrulmuş Nitelikli Fındık', '459.00'],
  [44390238912816, '+ 300G Min-Nut Fındık Ezmesi %20 Şekerli', '79.90'],
  [44390258606384, '+ 300G Min-Nut Fındık Ezmesi Şekersiz', '79.90']
];

async function fixture(t) {
  const product = {
    id: 8111843901744, title: 'Kenya + Fındık Kampanyası', handle: 'group-buy-groupid-cb_w3incm-shopid-coffeenutz',
    product_type: 'Taze Kavrulmuş Kahve',
    variants: variants.map(([id, label, price]) => ({
      id, title: '17.02.23 Gönderimi / ' + label, price, grams: 250, available: true
    }))
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ products: [product] }));
  const offers = await collectShopify('https://coffeenutz.net');
  assert.deepEqual(offers.map(r => r.grams), [null, null, 300, 300]);
  const root = mkdtempSync(join(tmpdir(), 'coffee-addons-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const data = join(root, 'data');
  mkdirSync(data);
  cpSync(new URL('../', import.meta.url), join(root, 'scripts'), { recursive: true });
  const open = date => openStore(data, { date });
  function collect(records, date = '2026-12-14') {
    const store = open(date);
    const result = ingestOffers(store, store.roasters[0], records, 'test-' + date, 'shopify');
    store.save();
    return result;
  }
  function build(date = '2026-12-13') {
    writeFileSync(join(data, 'collection_checkpoint.json'), JSON.stringify({ date, runId: 'test-' + date }));
    execFileSync(process.execPath, [join(root, 'scripts', 'prepare-data.mjs')]);
    const read = name => JSON.parse(readFileSync(join(root, 'public', 'data', name + '.json'), 'utf8'));
    return { rows: read('products').filter(r => r.variantId != null), history: read('price_history'), meta: read('metadata') };
  }
  // Önceki sürümdeki tek ham gözlem ve iki günlük doğrulamayı yeniden kur.
  for (const date of ['2026-08-19', '2026-12-12', '2026-12-13']) {
    const store = open(date);
    const roaster = store.upsertRoaster({ business: 'CoffeeNutz', website: 'https://coffeenutz.net' });
    for (const r of offers) {
      const v = store.upsertVariant(store.upsertProduct(roaster, r), r);
      store.recordObservation(v, r, date, 'shopify');
    }
    store.save();
  }
  return { data, offers, open, collect, build };
}

test('CoffeeNutz teyidinden önce kapsam değişmez, ek ürünler tek tek ve kalıcı olarak ayrılır', async t => {
  const { data, offers, open, collect, build } = await fixture(t);
  const [,, sweet, plain] = offers;
  const before = build();
  assert.deepEqual(before.rows.map(r => r.variantId), [3, 4]);
  const points = [['2026-08-19', 79.9], ['2026-12-12', 79.9], ['2026-12-13', 79.9]];
  assert.deepEqual(before.history, { 3: points, 4: points });
  const observations = () => readFileSync(join(data, 'price_observations.ndjson'), 'utf8');
  const raw = observations();
  const initial = open().variants;
  collect([]);
  assert.deepEqual(build(), before);
  const response = { ...sweet, variantTitle: sweet.variantTitle.replace('+ 300G', '+300 g').toLocaleUpperCase('tr-TR') };
  assert.equal(collect([response, response]).acceptedRows, 0);
  const one = build('2026-12-14');
  assert.deepEqual(one.rows.map(r => r.variantId), [4]);
  assert.equal(one.rows[0].previousPrice, null);
  assert.deepEqual(one.history, before.history);
  const expired = build('2027-01-04');
  assert.deepEqual(expired.rows, []);
  assert.deepEqual(expired.history, before.history);
  assert.equal(collect([{ ...plain, price: 99, inStock: false }]).changed, 0);
  const archived = open();
  assert.deepEqual(archived.variants, initial.map(v => v.id < 3 ? v : { ...v, excludedAsAddon: true }));
  assert.ok(archived.isHistoryOnly(archived.existingVariant(plain)));
  const repeat = collect([plain, sweet], '2026-12-15');
  assert.deepEqual(repeat, { acceptedRows: 0, changed: 0, quarantined: 0, issues: [] });
  assert.equal(observations(), raw);
  collect([], '2027-01-04');
  for (const date of ['2026-12-14', '2027-01-04']) {
    const result = build(date);
    assert.deepEqual(result.rows, []);
    assert.deepEqual(result.history, before.history);
    assert.equal(result.meta.priceComparedRows, 0);
  }
});

test('etiket, bağlantı veya fiyat çelişkisinde seri birleştirilmez ve güvenlik kontrolleri çalışır', async t => {
  const { offers: [,, sweet, plain], open, collect } = await fixture(t);
  const coffee = { ...sweet, variantTitle: '300G Kenya Çekirdek Kahve' };
  const original = open().variants;
  for (const records of [[sweet, coffee], [coffee], [{ ...sweet, variantTitle: plain.variantTitle }],
    [{ ...sweet, gramsVerified: false }], [{ ...sweet, url: plain.url }], [{ ...sweet, grams: 250 }],
    [{ ...sweet, currency: 'EUR' }], [sweet, { ...sweet, price: 109 }], [{ ...sweet, price: 1 }]]) {
    assert.equal(collect(records).quarantined, records.length);
  }
  assert.deepEqual(open().variants, original);
  collect([sweet]);
  const frozen = open().variants;
  assert.equal(collect([coffee]).quarantined, 1);
  assert.deepEqual(open().variants, frozen);
});

test('aynı etiket başka mağazada, başka üründe veya başka seçenekte kapsam dışı bırakılmaz', async t => {
  const { offers, collect, open } = await fixture(t);
  const sweet = offers[2];
  const unrelated = [
    { ...sweet, host: 'other.example', url: sweet.url.replace('coffeenutz.net', 'other.example') },
    { ...sweet, platformProductId: '9' },
    { ...sweet, platformVariantId: '123', url: sweet.url.replace(sweet.platformVariantId, '123') }
  ];
  assert.equal(collect([...offers, ...unrelated]).acceptedRows, 5);
  assert.deepEqual(open().variants.filter(v => v.excludedAsAddon).map(v => v.id), [3, 4]);
});

test('arşivde farklı gramajlı veya çelişkili önceki fiyat kabul edilmez', async t => {
  const { data, offers, open, collect, build } = await fixture(t);
  const store = open();
  store.existingVariant(offers[2]).previousDailyPrice.grams = 250;
  store.save();
  const file = join(data, 'price_observations.ndjson');
  for (const price of [50, 60]) {
    writeFileSync(file, JSON.stringify({ variantId: 4, runId: 'bad', observedAt: '2026-12-12', price }) + '\n', { flag: 'a' });
  }
  collect(offers.slice(2));
  const { history } = build('2026-12-14');
  assert.deepEqual(history[3], [['2026-08-19', 79.9], ['2026-12-13', 79.9]]);
  assert.deepEqual(history[4], history[3]);
});

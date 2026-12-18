import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildSnapshot } from './index-snapshot.mjs';

const day = '2026-12-18', prior = '2026-12-17';
const runId = 'run-2026-12-18T07-30-26-747Z';
const roster = JSON.parse(readFileSync(new URL('../../data/roasters.json', import.meta.url), 'utf8'));

function sample() {
  const roasters = roster.map(({ id, name }) => ({
    id, name, website: 'https://example.org', dataStatus: [4, 6].includes(id) ? 'partial' : 'blocked'
  }));
  const products = [
    { id: 1, identityKey: 'p1', roasterId: 4, name: 'Filtre Kahve' },
    { id: 2, identityKey: 'p2', roasterId: 4, name: 'French Press Ekipmanı' }
  ];
  const variants = [
    { packCount: 2, priceHistorySince: day },
    { lastStockVerifiedAt: prior }, // Teyitsiz stok eskiden satıştaydı.
    { lastInStock: false },
    { lastPriceVerifiedAt: prior }, // Stok güncel olsa bile eski fiyat taşınmaz.
    { lastSeen: prior, lastPriceVerifiedAt: prior, lastStockVerifiedAt: prior },
    { grams: null },
    { productId: 2 }
  ].map((overrides, i) => {
    const v = {
      id: i + 1, identityKey: 'v' + i, productId: 1, label: 'Çekirdek', url: 'https://example.org/u/' + i,
      isActive: true, lastSeen: day, grams: 250, lastPrice: 400, lastListPrice: 420, lastInStock: true,
      lastPriceVerifiedAt: day, lastStockVerifiedAt: day, ...overrides
    };
    v.dailyObservations = [{
      from: v.lastSeen, through: v.lastSeen, grams: v.grams, packCount: v.packCount ?? null,
      price: v.lastPriceVerifiedAt === v.lastSeen ? v.lastPrice : null,
      listPrice: v.lastPriceVerifiedAt === v.lastSeen ? v.lastListPrice : null,
      inStock: v.lastStockVerifiedAt === v.lastSeen ? v.lastInStock : null
    }];
    return v;
  });
  const checkpoint = { version: 1, catalogVersion: 2, date: day, runId,
    history: [{ date: day, acceptedRows: 5, priceSources: 1 }] };
  const report = {
    summary: { runId, taranan: 1, dogrulananFiyat: 5, depo: { roasters: roasters.length, products: 2, variants: 7 } },
    results: [{ business: 'A Roasting Lab', acceptedRows: 5 }]
  };
  return { checkpoint, roasters, products, variants, report };
}

test('endeks yalnız o gün doğrulanan fiyatı alır, stok ve adet bilgisini ayrı korur', () => {
  const input = sample();
  const before = structuredClone(input);
  const result = buildSnapshot(input);
  assert.deepEqual(input, before);
  assert.equal(result.d, day);
  assert.equal(result.run, runId);
  assert.equal(result.total, 7);
  assert.deepEqual(result.counts, { ok: 3, price: 1, unseen: 1, weight: 1, scope: 1 });
  assert.deepEqual(result.data[0], [1, 1, 4, 500, 2, 400, 420, 1, 'Filtre Kahve', 'Çekirdek', 250, day]);
  assert.deepEqual(result.data.map(row => row[7]), [1, null, 0]);
  assert.deepEqual(result.reset, { 1: day });
  assert.equal(result.urls[5], input.variants[4].url);
  assert.equal(result.kayitli, 205);
  assert.equal(Object.keys(result.idx).length, 173);
  assert.equal(result.idx[104], 'Punta Coffee (Punctum)');
  assert.equal(result.idx[6], undefined);
  assert.equal(result.kismi, 1);
});

test('koşu, tarih, kaynak ve satıcı doğrulamaları eksik veya değişmiş girdiyi reddeder', () => {
  for (const [change, expected] of [
    [s => { s.report.summary.runId = 'başka'; }, /toplama kaydı/],
    [s => { s.checkpoint.date = prior; }, /Koşu tarihi/],
    [s => { s.variants.pop(); }, /kayıt sayısı/],
    [s => { s.report.results[0].acceptedRows--; }, /doğrulanan fiyat sayıları/],
    [s => { s.roasters.find(r => r.id === 4).name = 'Başka işletme'; }, /satıcı kimliği/],
    [s => { delete s.roasters.find(r => r.id === 4).dataStatus; }, /tarama durumu/],
    [s => { s.roasters.find(r => r.id === 6).id = 9999; }, /kapsamı değişti/],
    [s => { s.variants[1].id = 1; }, /Seçenek kimliği/],
    [s => { s.products[1].identityKey = 'p1'; }, /Ürün kimliği/],
    [s => { s.products[1].roasterId = 9999; }, /satıcısı eksik/],
    [s => { s.variants[0].productId = 9999; }, /ürünü bulunamadı/],
    [s => { s.variants[0].lastPrice = 500; }, /Günlük seçenek/],
    [s => { s.variants[0].grams = 500; }, /Günlük seçenek/],
    [s => { s.variants[0].packCount = s.variants[0].dailyObservations[0].packCount = 0; }, /Günlük seçenek/],
    [s => { s.variants[0].lastInStock = false; }, /Günlük seçenek/],
    [s => { s.variants[0].priceHistorySince = '2026-12-19'; }, /doğrulama tarihi/]
  ]) {
    const input = sample();
    change(input);
    assert.throws(() => buildSnapshot(input), expected);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
await import('../../public/recommender.js');

const verifiedOn = '2026-11-29';
const rows = Array.from({ length: 12 }, (_, index) => ({
  id: index + 1,
  business: `Kavurucu ${index + 1}`,
  product: index % 2 ? `Etiyopya Filtre ${index + 1}` : `Etiyopya ${index + 1}`,
  productType: 'Tek köken', origin: 'Etiyopya', grams: 250,
  price: 300 + index * 100, stock: 'Stokta', url: `https://example.com/${index + 1}`,
  priceVerifiedAt: '2026-11-29', stockVerifiedAt: '2026-11-29'
}));

test('öneriler en ucuz ve en pahalı eşleşmeyi içerir', () => {
  const result = globalThis.CoffeeRecommender.recommend(rows, {
    verifiedOn, brew: 'v60', origin: 'Etiyopya', grams: 250, budget: 'any'
  });
  assert.equal(result.recommendations.length, 5);
  assert.equal(result.recommendations[0].price, 300);
  assert.equal(result.recommendations[4].price, 1400);
  assert.equal(new Set(result.recommendations.map((row) => row.url)).size, 5);
});

test('menşe, bütçe ve gramaj kesin filtrelenir', () => {
  const mixed = rows.concat([
    { ...rows[0], id: 90, origin: 'Kenya', url: 'https://example.com/kenya' },
    { ...rows[0], id: 91, grams: 1000, url: 'https://example.com/kg' },
    { ...rows[0], id: 92, price: 2000, url: 'https://example.com/expensive' }
  ]);
  const matches = globalThis.CoffeeRecommender.matchingProducts(mixed, {
    verifiedOn, brew: 'any', origin: 'Etiyopya', grams: 250, budget: 800
  });
  assert.ok(matches.length > 0);
  assert.ok(matches.every((row) => row.origin === 'Etiyopya' && row.grams === 250 && row.price <= 800));
});

test('Türk kahvesi ekipmanı diğer ürün tiplerini dışarıda bırakır', () => {
  const mixed = rows.concat([{ ...rows[0], id: 99, product: 'Geleneksel Türk Kahvesi', productType: 'Türk kahvesi', url: 'https://example.com/turk' }]);
  const matches = globalThis.CoffeeRecommender.matchingProducts(mixed, {
    verifiedOn, brew: 'turkish', origin: 'any', grams: 250, budget: 'any'
  });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].productType, 'Türk kahvesi');
});

test('yalnızca stokta olduğu doğrulanan ürünler önerilir', () => {
  const mixed = rows.concat([
    { ...rows[0], id: 97, stock: 'Tükendi', price: 100, url: 'https://example.com/out' },
    { ...rows[0], id: 98, stock: 'Belirsiz', price: 200, url: 'https://example.com/unknown' }
  ]);
  const matches = globalThis.CoffeeRecommender.matchingProducts(mixed, {
    verifiedOn, brew: 'any', origin: 'Etiyopya', grams: 250, budget: 'any'
  });
  assert.ok(matches.length > 0);
  assert.ok(matches.every((row) => row.stock === 'Stokta'));
  assert.equal(matches[0].price, 300);
});

test('önceki tarihli veya doğrulanmamış stok ve fiyat öneriye girmez', () => {
  const mixed = [rows[0],
    { ...rows[1], stockVerifiedAt: '2026-11-28' },
    { ...rows[2], stockStale: true },
    { ...rows[3], priceVerifiedAt: '2026-11-28' },
    { ...rows[4], priceVerifiedAt: null },
  ];
  assert.deepEqual(globalThis.CoffeeRecommender.matchingProducts(mixed, { verifiedOn: '2026-11-29' }), [rows[0]]);
});

const advisor = globalThis.CoffeeRecommender;
const options = (titles, base = rows[0]) => titles.map((product, i) => ({
  ...base, id: i + 50, product, url: 'https://example.com/item-' + i
}));

test('varsayılan doğrulama günü İstanbul gece yarısında değişir', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-29T20:59:59Z') });
  assert.deepEqual(advisor.matchingProducts([rows[0]]), [rows[0]]);
  t.mock.timers.tick(1000);
  assert.deepEqual(advisor.matchingProducts([rows[0]]), []);
  const today = { ...rows[0], priceVerifiedAt: '2026-11-30', stockVerifiedAt: '2026-11-30' };
  assert.deepEqual(advisor.matchingProducts([rows[0], today]), [today]);
});

test('az eşleşmede dahi yanlış demlemeye veya çelişkili öğütüme geri dönmez', () => {
  const candidates = options([
    'TÜRK KAHVESİ', 'Kahve — FİLTRE PROFİLİ', 'Kahve — Espresso profili',
    'Kahve — AeroPress', 'Kahve — French Press', 'Kahve — Moka Pot',
    'Kahve — Filtre profili · Espresso öğütüm'
  ]);
  for (const [i, brew] of ['turkish', 'v60', 'espresso', 'aeropress', 'french', 'moka'].entries()) {
    const result = advisor.recommend(candidates, { brew, verifiedOn });
    assert.deepEqual(result.recommendations, [candidates[i]], brew);
    assert.ok(advisor.explain(candidates[i], { brew }).length > 0);
    assert.deepEqual(advisor.recommend(candidates.filter((_, j) => j !== i), { brew, verifiedOn }).matches, []);
  }
});

test('Türkçe ve ASCII yazım aynı menşeyi ve yöntemi tanır', () => {
  const candidates = options(['TURK KAHVESI', 'TÜRK KAHVESİ', 'FILTRE KAHVE', 'FİLTRE KAHVE']);
  const prefs = { origin: 'ETIYOPYA', verifiedOn };
  assert.deepEqual(advisor.matchingProducts(candidates, { ...prefs, brew: 'turkish' }), [candidates[0]]);
  assert.deepEqual(advisor.matchingProducts(candidates, { ...prefs, brew: 'v60' }), [candidates[2]]);
});

test('etikette tek köken yazsa bile özel öğütüm ters yöntemle seçilmez', () => {
  const candidates = options(['Kenya — Öğütüm: Espresso', 'Honduras — V60', 'Peru — Chemex',
    'Brezilya — Filtre Kahve Makinesi', 'Kolombiya — Cezve', 'Burundi — Öğütüm: French Press']);
  assert.deepEqual(advisor.matchingProducts(candidates, { verifiedOn, brew: 'aeropress' }), []);
  assert.deepEqual(advisor.matchingProducts(candidates, { verifiedOn, brew: 'french' }), [candidates[5]]);
  assert.deepEqual(advisor.matchingProducts(candidates, { verifiedOn, brew: 'turkish' }), [candidates[4]]);
});

test('kapsül, karma set, deneme paketi ve kahve dışı ürünler hiçbir ekipmana önerilmez', () => {
  const candidates = options(['KAPSÜL ESPRESSO', 'Nespresso', 'CAPSULE COFFEE', 'DOLCE GUSTO',
    'Karma set', 'TADIM SETİ', 'DENEME PAKETI', 'Yılbaşı hediye paketi', 'Mixed Fruit Box',
    'Türk kahveli pralin', 'Sıcak çikolata', 'Hazır Türk Kahvesi', 'Menengiç', 'Kahve kreması',
    'Cascara', 'Kakao çekirdeği', 'Moka Pot + Kupa', 'Sütlü Kırma', 'Moka Pot Express 2 Cup',
    'Pulycaff Powder', 'Kahve + Fincan', 'Filtre kağıdı', 'Kahve — Cappuccino', 'Dünya Turu Paketi']);
  candidates.push({ ...rows[0], productType: 'Kapsül kahve' }, { ...rows[1], productType: 'Karma set' });
  assert.deepEqual(advisor.recommend(candidates, { brew: 'any', verifiedOn }).matches, []);
});

test('aynı kahvenin gramajları bütçeden ve gramaj seçiminden sonra birleştirilir', () => {
  const small = { ...rows[0], product: 'KENYA TİPİ 250 g', grams: 250, price: 300 };
  const large = { ...small, id: 9, product: 'Kenya Tipi 1kg — V60', grams: 1000, price: 900,
    url: 'https://example.com/large' };
  const same = { ...small, id: 10, product: 'Kenya Tipi — Çekirdek', url: 'https://example.com/1?variant=2' };
  const list = [small, large, same];
  assert.deepEqual(advisor.matchingProducts(list, { verifiedOn }), [large]);
  assert.deepEqual(advisor.matchingProducts(list, { verifiedOn, budget: '500' }), [small]);
  assert.deepEqual(advisor.matchingProducts(list, { verifiedOn, grams: '250' }), [small]);
  assert.deepEqual(advisor.matchingProducts(list, { verifiedOn, budget: 0 }), []);
  assert.deepEqual(advisor.matchingProducts(list, { verifiedOn, grams: '1000', budget: 500 }), []);
  assert.deepEqual(list, [small, large, same]);
});

test('varyant URL parametreleri aynı ürünün ikinci kez seçilmesine yol açmaz', () => {
  const list = [rows[0], { ...rows[1], url: rows[0].url + '?variant=3' }, { ...rows[2], url: rows[0].url + '?vid=5' }];
  assert.deepEqual(advisor.matchingProducts(list, { verifiedOn }), [rows[0]]);
});

test('tarih, bağlantı, birim fiyat veya stok doğrulanamıyorsa önerilmez', () => {
  const invalid = [
    { url: 'javascript:void(0)' }, { url: 'bozuk' }, { grams: 0 }, { grams: NaN }, { price: Infinity },
    { stockVerifiedAt: null }, { priceStale: true }, { stockStale: true }, { stock: 'Belirsiz' }
  ].map(change => ({ ...rows[0], ...change }));
  assert.deepEqual(advisor.matchingProducts(invalid, { verifiedOn }), []);
  assert.deepEqual(advisor.matchingProducts(rows, { verifiedOn: null }), []);
  assert.deepEqual(advisor.matchingProducts(rows, { verifiedOn: '2026-11-30' }), []);
  assert.deepEqual(advisor.matchingProducts([{ ...rows[0], stockVerifiedAt: '2026-11-28' }]), []);
});

test('birim fiyat doğrudan paket fiyatıyla kuruşa yuvarlanır', () => {
  assert.equal(advisor.pricePer100g({ price: 201, grams: 20000 }), 1.01);
  assert.equal(advisor.pricePer100g({ price: 100.05, grams: 1000, pricePerKg: 100 }), 10.01);
  assert.equal(advisor.pricePer100g({ price: 60, grams: 12.5 }), 480);
  assert.equal(advisor.pricePer100g({ price: 50, grams: 0 }), null);
});

test('ara kartlar farklı satıcıları ve uygun 100 g tutarını gözetir', () => {
  const list = rows.slice(0, 8).map((row, i) => ({
    ...row, business: i < 3 ? 'İLK' : row.business, grams: i === 6 ? 1000 : 250
  }));
  const picked = advisor.recommend(list, { verifiedOn }).recommendations;
  assert.equal(new Set(picked.map(row => row.business)).size, 5);
  assert.ok(picked.includes(list[6]));
  assert.equal(picked[0], list[0]);
  assert.equal(picked.at(-1), list.at(-1));
});

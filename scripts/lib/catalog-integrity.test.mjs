import assert from 'node:assert/strict';
import test from 'node:test';
import { assertCatalogIntegrity } from './catalog-integrity.mjs';

const day = '2026-02-01';
const previous = '2026-01-31';

function sample() {
  const addon = {
    id: 23, productId: 9, isActive: true, excludedAsAddon: true, grams: 300,
    identityKey: 'p1:shopify:coffeenutz.net:8111843901744:44390238912816',
    label: '+ 300G Min-Nut Fındık Ezmesi %20 Şekerli',
    lastSeen: '2025-12-04', lastPriceVerifiedAt: '2025-12-04', lastPrice: 79.90,
    previousDailyPrice: { date: '2025-12-03', price: 79.90, grams: 300 }
  };
  return {
    metadata: { checkedAt: day, priceComparisonFrom: previous },
    roasters: [{ id: 2, name: 'Deneme' }, { id: 3, name: 'CoffeeNutz' }],
    products: [
      { id: 8, identityKey: 'kahve', roasterId: 2 },
      { id: 9, identityKey: 'ek-ürün', roasterId: 3 }
    ],
    variants: [
      {
        id: 15, identityKey: 'kahve-6', productId: 8, isActive: true, grams: 1000, packCount: 6,
        lastSeen: day, lastPrice: 1804.05, lastInStock: true, lastStockVerifiedAt: day,
        previousDailyPrice: { date: previous, price: 1790, grams: 1000, packCount: 6 }
      },
      addon
    ],
    rows: [{
      business: 'Deneme', variantId: 15, url: 'https://example.org/kahve', grams: 6000,
      price: 1804.05, pricePerKg: 300.68, previousPrice: 1790, priceVerifiedAt: day, priceStale: false,
      stock: 'Stokta', stockVerifiedAt: day, stockStale: false
    }],
    history: {
      15: [[previous, 1790], [day, 1804.05]],
      23: [['2025-09-01', 74.90], ['2025-12-03', 79.90], ['2025-12-04', 79.90]]
    },
    observations: [
      { variantId: 23, observedAt: '2025-09-01', price: 74.90 },
      { variantId: 23, observedAt: '2025-09-02', price: 66, quarantined: true },
      { variantId: 23, observedAt: '2025-09-03', price: 88, runId: 'conflict' },
      { variantId: 23, observedAt: '2025-09-03', price: 97, runId: 'conflict' }
    ].map(value => JSON.stringify(value)).join('\n')
  };
}

test('geçerli fiyat, altılı paket ve arşiv değişmeden geçer', () => {
  const fixture = sample();
  const original = structuredClone(fixture);
  assertCatalogIntegrity(fixture);
  assert.deepEqual(fixture, original);
});

for (const [description, change, reason] of [
  ['aynı kimlikte iki satır', d => d.rows.push({ ...d.rows[0] }), /Tekrarlı varyant/],
  ['kaynak bağlantısı eksik', d => { d.rows[0].url = ''; }, /kaynak adresi/],
  ['kilogram fiyatı bir kuruş düşük', d => { d.rows[0].pricePerKg = 300.67; }, /Kilogram fiyatı/],
  ['fiyatla tutarlı yanlış tekli gramaj', d => Object.assign(d.rows[0], { grams: 1000, pricePerKg: 1804.05 }), /gramajı/],
  ['eski stok güncel görünüyor', d => { d.rows[0].stockVerifiedAt = previous; }, /Stok/],
  ['son fiyat geçmişten kayıp', d => d.history[15].pop(), /Satış fiyatı/],
  ['dünkü fiyat farklı', d => { d.rows[0].previousPrice = 1789; }, /Önceki gün/],
  ['ek ürünün ilk gözlemi silinmiş', d => d.history[23].shift(), /Arşiv fiyatı/],
  ['aynı günün fiyatı iki defa yazılmış', d => d.history[15].push([day, 1804.05]), /yinelenen tarih/],
  ['ek ürünün son kaydı eksik', d => d.history[23].pop(), /Arşiv fiyatı/],
  ['ek ürünün eski günlük karşılaştırması kayıp', d => d.history[23].splice(1, 1), /Arşiv fiyatı/],
  ['yanlış işletme', d => { d.rows[0].business = 'Başka'; }, /işletmesi/],
  ['ham gözlemin kimliği bilinmiyor', d => { d.observations += '\n{"variantId":99}'; }, /Ham gözlemin/],
  ['aynı tutarlı farklı paketle kıyas', d => { d.variants[0].previousDailyPrice.packCount = 3; }, /Önceki gün/],
  ['geçersiz takvim günü', d => d.history[23].unshift(['2025-02-30', 66]), /Geçersiz/],
]) {
  test('katalog denetimi reddeder · ' + description, () => {
    const data = sample();
    change(data);
    assert.throws(() => assertCatalogIntegrity(data), reason);
  });
}

test('sabit kaynakla katalog değişince gizlenen varyantın eski serisi kendi kimliğinde kalır', () => {
  const data = sample();
  data.baselineHistory = structuredClone(data.history);
  data.rows = [];
  assertCatalogIntegrity(data);
  data.history[23].push(...data.history[15]);
  delete data.history[15];
  assert.throws(() => assertCatalogIntegrity(data), /Önceki katalogdan fiyat kaybı/);
});

test('ondalıklı gramaj, güncel olmayan fiyat ve bilinmeyen stok birlikte doğrulanabilir', () => {
  const data = sample();
  Object.assign(data.variants[0], { packCount: 1, grams: 226.8, lastPrice: 249.99, lastPriceVerifiedAt: previous });
  Object.assign(data.rows[0], { price: 249.99, pricePerKg: 1102.25, grams: 226.8,
    priceVerifiedAt: previous, priceStale: true, previousPrice: null,
    stockVerifiedAt: null, stock: 'Belirsiz', stockStale: false });
  data.history[15] = [[previous, 249.99]];
  assertCatalogIntegrity(data);
  data.rows[0].pricePerKg = 1102.24;
  assert.throws(() => assertCatalogIntegrity(data), /Kilogram fiyatı/);
});

// Satıcı anahtarı ve seçeneği sabitken yerel kimlikler değişebilir.
for (const [name, host, productId, variantId, label, grams, count] of [
  ['Shazel Kahve Kreması - 1000 g Flat Bottom', 'shazel.com.tr', '7900774400061', '43279665266749', '6', 1000, 6],
  ['Ağırsağlam Kupa Seti', 'taftcoffee.com', '1794963439658', '31681304854581', '250gr / Çekirdek', 250, 1]
]) {
  test('sürüm 2 görünümden ayırıp fiyat serisini korur · ' + name, () => {
    const data = sample();
    const website = 'https://' + host;
    const key = 'p1:shopify:' + host + ':' + productId;
    data.roasters[0].website = website;
    Object.assign(data.products[0], {
      name, identityKey: key, platform: 'shopify', platformProductId: productId
    });
    Object.assign(data.variants[0], {
      identityKey: key + ':' + variantId, platformVariantId: variantId, label,
      url: website + '/products/test?variant=' + variantId, grams, packCount: count,
      previousDailyPrice: { date: previous, price: 1790, grams, packCount: count }
    });
    Object.assign(data.rows[0], { grams: grams * count, pricePerKg: count === 6 ? 300.68 : 7216.20 });
    assertCatalogIntegrity(data);
    data.metadata.catalogVersion = 2;
    assert.throws(() => assertCatalogIntegrity(data), /Görünür varyant/);
    data.rows = [];
    data.observations += '\n{"variantId":15,"observedAt":"2025-12-01","price":1800}';
    data.history[15].unshift(['2025-12-01', 1800]);
    assertCatalogIntegrity(data);
    for (const i of [0, 1, 2]) {
      const broken = structuredClone(data);
      broken.history[15].splice(i, 1);
      assert.throws(() => assertCatalogIntegrity(broken), /Arşiv fiyatı/);
    }
  });
}

test('HAD ortak görünümünde eski kimliğin tarihçesi zorunludur', () => {
  const data = sample();
  const urlPath = '/product-page/riominas-hafif-kavrum-t%c3%bcrk-kahvesi-250gr';
  data.metadata.catalogVersion = 2;
  data.roasters[0] = { id: 2, name: 'HAD Coffee Roaster', website: 'https://hadcoffee.net' };
  for (const [id, host] of [[8, 'hadcoffee.net'], [17, 'hadcoffeeroaster.com']]) {
    const key = 'p2:' + host + urlPath;
    const url = 'https://hadcoffee.net' + urlPath;
    const product = { id, roasterId: 2, name: 'Riominas Hafif Kavrum Türk Kahvesi 250gr.', identityKey: key, urlPath };
    const variant = { id: id === 8 ? 15 : 55, productId: id, isActive: true, grams: 250, optionSignature: 'turk',
      identityKey: key + '#250/turk', label: '', url, lastSeen: day, lastPrice: 1804.05, lastInStock: true,
      previousDailyPrice: { date: previous, price: 1790, grams: 250 } };
    if (id === 8) {
      data.products[0] = product;
      data.variants[0] = variant;
      Object.assign(data.rows[0], { business: 'HAD Coffee Roaster', url, grams: 250, pricePerKg: 7216.20 });
    } else {
      data.products.push(product);
      data.variants.push(variant);
      data.history[55] = structuredClone(data.history[15]);
    }
  }
  assertCatalogIntegrity(data);
  data.history[55].shift();
  assert.throws(() => assertCatalogIntegrity(data), /Arşiv fiyatı/);
});

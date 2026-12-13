import test from 'node:test';
import assert from 'node:assert/strict';
import { collectJsonLdSite, collectShopify } from './collectors.mjs';
import { variantKey } from './identity.mjs';

test('Kaave kapsüllerinde 5,5 g × 10 satış ağırlığı 55 g olur ve üç SKU korunur', async () => {
  const origin = 'https://kaave.com.tr';
  for (const [sku, slug, blend, price] of [
    ['36000011', 'crema-gusto-kapsul-kahve', 'CREMA GUSTO', 209],
    ['36000013', 'guatemala-kapsul-kahve', 'GUATEMALA', 249],
    ['36000012', 'kaave-grande-gusto-kapsul-kahve', 'GRANDE GUSTO', 229]
  ]) {
    const product = {
      '@type': 'Product', sku, name: 'KV-KAPSÜL ' + blend + ' 5,5g x 10',
      offers: { '@type': 'Offer', price, priceCurrency: 'TRY' }
    };
    const [row] = await collectJsonLdSite(origin, {
      discover: async () => [origin + '/' + slug],
      loadHtml: async () => '<script type="application/ld+json">' + JSON.stringify(product) + '</script>'
    });
    assert.equal(row.grams, 55, blend);
    assert.equal(row.gramsVerified, true);
    assert.equal(row.price, price);
    assert.equal(variantKey(row).key, 'p1:jsonld:kaave.com.tr:' + sku + ':default');
  }
});

test('Kaave kapsüllerinde ayrı bir toplam veya teklif etiketi çelişirse fiyatı ayırır', async () => {
  const origin = 'https://kaave.com.tr';
  const name = 'KV-KAPSÜL CREMA GUSTO 5,5g x 10';
  for (const [title, label] of [[name + ' / 60 g', ''], [name, '60 g']]) {
    const product = { '@type': 'Product', sku: '36000011', name: title, offers: { '@type': 'Offer', name: label, price: 209 } };
    const [row] = await collectJsonLdSite(origin, {
      discover: async () => [origin + '/crema-gusto-kapsul-kahve'],
      loadHtml: async () => '<script type="application/ld+json">' + JSON.stringify(product) + '</script>'
    });
    assert.equal(row.bundleConflict, true);
    assert.equal(row.grams, null);
  }
});

function variant(id, title, price = '880.00', grams = 300) {
  return { id, title, option1: title, price, grams, available: true };
}

function kenya() {
  return {
    id: 9092128735372, title: "3'lü Kenya Tadım Paketi", handle: '3lu-kenya-tadim-paketi',
    product_type: 'Kahve', body_html: '<p>Kenya AB Mugaya, Kenya AB Barichu, Kenya Ruera Estate (3x60g)</p>',
    variants: [variant(47119914500236, 'Çekirdek Kahve'), variant(47119914533004, 'KAĞIT FİLTRE')]
  };
}

function mockProducts(t, ...products) {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ products }));
}

const petra = 'https://petracoffee.com';

test('Petra iki setin tüm seçeneklerinde tam açıklamadan 180 g ölçer', async t => {
  const sets = [kenya(), {
    id: 10682798768268, title: 'Petra ile Tanışma Paketi', handle: 'petra-ile-tanisma-paketi',
    product_type: 'Kahve', body_html: '<p>' + 'Petra seçkisi. '.repeat(70) + '</p><p>(3x60g)</p>',
    variants: [variant(62182242418828, 'Çekirdek Kahve', '700.00'), variant(62182242451596, 'KAĞIT FİLTRE', '700.00')]
  }];
  mockProducts(t, ...sets);
  const rows = await collectShopify(petra);
  assert.equal(rows.length, 4);
  for (const product of sets) {
    for (const v of product.variants) {
      const key = 'p1:shopify:petracoffee.com:' + product.id + ':' + v.id;
      const row = rows.find(r => variantKey(r).key === key);
      assert.equal(row.grams, 180, key);
      assert.equal(row.gramsVerified, true);
      assert.ok(!row.bundleConflict);
      assert.equal(row.price, Number(v.price));
      assert.equal(row.variantTitle, v.title);
    }
  }
});

test('açık varyant neti açıklamadaki toplamla uyumluysa yeniden çarpılmaz', async t => {
  mockProducts(t, { ...kenya(), variants: [variant(47119914500236, 'Çekirdek Kahve / 180 g')] });
  const [row] = await collectShopify(petra);
  assert.equal(row.grams, 180);
  assert.equal(row.gramsVerified, true);
  assert.ok(!row.bundleConflict);
});

test('Petra setinde açıklama kaybı veya demleme dozu 300 g kargoya dönüşe yol açmaz', async t => {
  const set = kenya();
  mockProducts(t, set);
  for (const description of [
    '', 'Demleme için 15 g kahve kullanın.', 'Üç demleme için (3x20g)',
    'Kargo ağırlığı (3x100g)', 'Filtre kâğıdı (3x90g)', 'Demleme önerisi (3x90g)', 'Hediye (3x100g)'
  ]) {
    set.body_html = description;
    const [row] = await collectShopify(petra);
    assert.equal(row.bundleConflict, true);
    assert.notEqual(row.grams, 300);
  }
});

test('Petra setinde çelişen net miktarlar incelemeye ayrılır', async t => {
  const set = kenya();
  mockProducts(t, set);
  set.body_html += '<p>Toplam 250 g</p>';
  assert.equal((await collectShopify(petra))[0].bundleConflict, true);
  set.body_html = kenya().body_html;
  set.variants = [variant(47119914500236, 'Çekirdek Kahve / 250 g')];
  assert.equal((await collectShopify(petra))[0].bundleConflict, true);
  set.variants = kenya().variants;
  set.product_type = 'Aksesuar';
  assert.equal((await collectShopify(petra))[0].bundleConflict, true);
});

test('Petra kapsülü, cold brew, farklı ürün kimliği ve başka mağazalar kapsam dışında kalır', async t => {
  mockProducts(t, {
    id: 8179545538700, title: "Petra Kapsül Tanışma Paketi (3'lü)", handle: 'petra-nitelikli-kapsuller-3lu-paket',
    product_type: 'Kahve', variants: [variant(44167946043532, 'Default Title', '1177.00', 250)]
  }, {
    id: 1931711283254, title: 'Aşırı Kolay Cold Brew', handle: 'ready-to-brew-cold-brew-coffee',
    product_type: 'Kahve', variants: [variant(19150462418998, 'Default Title', '150.00', 100)]
  }, { ...kenya(), id: 1 }, kenya());
  const rows = await collectShopify(petra);
  assert.deepEqual(rows.slice(0, 4).map(row => [row.grams, row.gramsVerified]), [
    [250, false], [100, false], [300, false], [300, false]
  ]);
  const foreign = await collectShopify('https://example.com');
  assert.equal(foreign.at(-1).grams, 300);
  assert.equal(foreign.at(-1).gramsVerified, false);
});

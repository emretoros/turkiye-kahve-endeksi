import test from 'node:test';
import assert from 'node:assert/strict';
import { collectShopify, collectWoo, collectJsonLdSite } from './collectors.mjs';
import { variantKey } from './identity.mjs';
import { legacyPackCounts, saleGrams } from './package-count.mjs';

function assertBundle(record, unitGrams, packCount) {
  assert.equal(record.grams, unitGrams * packCount, record.productName);
  assert.equal(record.unitGrams, unitGrams);
  assert.equal(record.packCount, packCount);
  assert.equal(record.gramsVerified, true);
}

test('CoffeeNutz yalnızca yayımlanan 90 + 90 g seçeneğini toplar ve stok bilgisini korur', async (t) => {
  const product = {
    id: 8069182423344, title: 'Tadım Seti (14.10.24 tarihine kadar...)', handle: 'tadim-setleri',
    variants: [
      { id: 44257324630320, title: '40G Hambela + 40G La Loma + 40G Ijen Lestari', price: '600.00', available: false },
      { id: 45733497405744, title: '90G Hambela (Espresso) + 90G Pink Bourbon (Espresso)', price: '690.00', available: false }
    ]
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ products: [product] }));
  const [trio, duo] = await collectShopify('https://coffeenutz.net');
  assert.equal(trio.grams, null);
  assertBundle(duo, 90, 2);
  assert.equal(duo.price, 690);
  assert.equal(duo.inStock, false);
  assert.equal(duo.url, 'https://coffeenutz.net/products/tadim-setleri?variant=45733497405744');
  assert.equal((await collectShopify('https://example.com'))[1].grams, 90);
});

test('Harput eşit paketleri sayar, farklı gramajlı seti ve açık toplamı korur', async (t) => {
  const origin = 'https://www.harputdibek.com';
  const product = (id, name, slug, price) => ({
    id, name, permalink: origin + '/urun/' + slug + '/', prices: { price, currency_minor_unit: 2 }, is_in_stock: true
  });
  const products = [
    product(70108, 'İkili Set 1 kg Teneke Dibek Kahvesi + 1 kg Espresso Çekirdek',
      'ikili-set-1-kg-teneke-dibek-kahvesi-1-kg-espresso-cekirdek', '201400'),
    product(70149, '3&#8217;lü Doypack Ambalaj 200 Gr Dibek Kahvesi (Avantajlı Seçim)',
      '3lu-doypack-ambalaj-200-gr-dibek-kahvesi-avantajli-secim', '67900'),
    product(70128, 'İkili Set 500 gr Teneke Dibek Kahvesi + 1 kg Espresso Çekirdek',
      'ikili-set-500-gr-teneke-dibek-kahvesi-1-kg-espresso-cekirdek', '177600'),
    product(70244, 'Alâ Türk Kahvesi 3 lü Paket (3x100g) Ekonomik Paket',
      'ala-turk-kahvesi-3lu-paket-3x100g-ekonomik-paket', '34900')
  ];
  t.mock.method(globalThis, 'fetch', async () => Response.json(products));
  const [duo, trio, mixed, explicit] = await collectWoo(origin);
  assertBundle(duo, 1000, 2);
  assertBundle(trio, 200, 3);
  assert.equal(mixed.grams, null);
  assert.equal(explicit.grams, 300);
});

test('Buegros ham ürün açıklamasındaki dört kahveyi seçili öğütmenin gramajıyla doğrular', async (t) => {
  const parent = {
    id: 958, name: 'TADIM PAKETİ 4&#8217;lü', type: 'variable', permalink: 'https://buegros.com/urun/tanisma-paketi/',
    description: 'Colombia Supremo Felice Medellin Guatemala SHB Huehuetenango Ethiopia Sidama Gr.2 Honduras SHB EP Kahvelerinden 150&#8217;şer gr içermektedir.',
    variations: [{ id: 4693, attributes: [{ name: 'Miktar', value: '150g' }] }]
  };
  const offer = {
    id: 4693, parent: 958, variation: 'Kavurma: Filtre, Öğütme: Çekirdek, Miktar: 150g',
    prices: { price: '103500', currency_minor_unit: 2 }, is_in_stock: true
  };
  t.mock.method(globalThis, 'fetch', async url => Response.json(new URL(url).pathname.endsWith('/4693') ? offer : [parent]));
  const [record] = await collectWoo('https://buegros.com');
  assertBundle(record, 150, 4);
  assert.equal(variantKey(record).key, 'p1:woocommerce:buegros.com:958:4693');
  assert.equal(record.price, 1035);

  // Satıcı seçenekte toplam gramajı belirtirse bir daha çarpılmamalı.
  offer.variation = 'Kavurma: Filtre, Öğütme: Çekirdek, Miktar: 600g';
  parent.variations[0].attributes[0].value = '600g';
  assert.equal((await collectWoo('https://buegros.com'))[0].grams, 600);
});

async function jsonLdOffer(url, product, price, offer = {}) {
  const data = { '@type': 'Product', ...product, offers: { '@type': 'Offer', price, ...offer } };
  const records = await collectJsonLdSite(new URL(url).origin, {
    discover: async () => [url],
    loadHtml: async () => '<script type="application/ld+json">' + JSON.stringify(data) + '</script>'
  });
  assert.equal(records.length, 1);
  return records[0];
}

test('Noite filtre kâğıdını toplamın dışında tutar ve p2 anahtarını korur', async () => {
  const noite = await jsonLdOffer('https://www.noitecoffee.com/products/y%C4%B1lba%C5%9F%C4%B1-hediye-paketi-1', {
    name: 'Yılbaşı Filtre Seti',
    description: 'Filtre kahve sevene. İçinde: Seasons Brew 250 g, Honduras La Valentina Red Honey 250 g, Ethiopia Bochesa Washed 250 g ve CAFEC filtre kâğıdı. Üç kahve de seçtiğin öğütme ile hazırlanır.'
  }, 1700);
  assertBundle(noite, 250, 3);
  assert.equal(variantKey(noite).key, 'p2:noitecoffee.com/products/y%c4%b1lba%c5%9f%c4%b1-hediye-paketi-1#250/filtre');
});

test('CAFT üç ayrı 200 g paketi toplar ve p2 anahtarını korur', async () => {
  const caft = await jsonLdOffer('https://www.caftcoffee.com/product-page/tani%C5%9Fma-seti-special-blend', {
    name: 'TANIŞMA SETİ SPECIAL BLEND',
    description: 'PAKET İÇERİĞİ: 1 ADET 200 GR ESPRESSO BLEND (ÇEKİRDEK), 1 ADET 200 GR BREAKFAST BLEND NO 2 (ÇEKİRDEK), 1 ADET 200 GR TÜRK KAHVESİ (TÜRK KAHVESİNE GÖRE ÖĞÜTÜLMÜŞ)'
  }, 855);
  assertBundle(caft, 200, 3);
  assert.equal(variantKey(caft).key, 'p2:caftcoffee.com/product-page/tani%c5%9fma-seti-special-blend#200/');
});

test('Kaave ikişer paket kahveyi toplar ve dörtlü seti yeniden çarpmaz', async () => {
  const kaave = await jsonLdOffer('https://kaave.com.tr/colombia-guatemala-single-origin-kahve-tanisma-paketi-250-gr-4-adet', {
    sku: '71000666', name: "Colombia Peaks Çekirdek 250 Gr (2 Adet) + Guatemala Peaks Çekirdek 250 Gr (2 Adet) 4'lü Tanışma Paketi"
  }, 1449.95);
  assertBundle(kaave, 250, 4);
});

test('Tahmis tekrarlanan adedi yalnızca bir kez kullanır', async () => {
  const tahmis = await jsonLdOffer('https://tahmis.com.tr/dibek-kahvesi-100-gr-10lu-paket', {
    sku: 'TK-10DBK100', name: "10'lu Sade Dibek Türk Kahvesi 100 Gr 10'lu Paket Seti"
  }, 950);
  assertBundle(tahmis, 100, 10);
});

test('tek teklife SKU eklenmesi seti bozmaz, içerik değişikliği inceleme gerektirir', async () => {
  const url = 'https://www.noitecoffee.com/products/y%C4%B1lba%C5%9F%C4%B1-hediye-paketi-2';
  const name = 'Yılbaşı Espresso Seti';
  const description = 'Espresso sevene. İçinde: Signature Cup 250 g, Honduras El Jardin Anaerobic Natural 250 g ve Costa Rica Jaguar Honey 250 g. Üç kahve de seçtiğin öğütme ile hazırlanır.';
  const record = await jsonLdOffer(url, { name, description }, 1300, { sku: 'TEST', name: 'Espresso' });
  assertBundle(record, 250, 3);
  for (const changed of [
    '', description.replaceAll('250 g', '200 g'), description.replace('250 g', '200 g'),
    description.replace('Signature Cup 250 g, ', ''), description.replace('Signature Cup', 'Kupa')
  ]) {
    const next = await jsonLdOffer(url, { name, description: changed }, 1300);
    assert.equal(next.bundleConflict, true);
    assert.equal(next.packCount, undefined);
  }
  assert.equal((await jsonLdOffer(url + '-baska', { name, description }, 1300)).grams, 250);
});

test('toplam, hediye, tekli ve zaten çarpılmış miktarlar yeniden çarpılmaz', async () => {
  for (const name of ["10'lu Türk Kahvesi Toplam 100 Gr", "10'lu Türk Kahvesi Hediyeli 100 Gr", 'Tek Paket Türk Kahvesi 100 Gr']) {
    const row = await jsonLdOffer('https://tahmis.com.tr/kahve', { name }, 950);
    assert.equal(row.grams, 100);
    assert.equal(row.packCount, undefined);
  }
  const kaave = await jsonLdOffer('https://kaave.com.tr/kahve', { name: "Colombia Peaks Çekirdek 250 Gr*2'li Tanışma Paketi" }, 799);
  assert.equal(kaave.grams, 500);
  assert.equal(kaave.packCount, undefined);
});

test('başlık ve bileşen adetleri çeliştiğinde toplam atanmaz', async () => {
  const kaave = await jsonLdOffer('https://kaave.com.tr/kahve', {
    name: "Colombia Peaks Çekirdek 250 Gr (2 Adet) + Guatemala Peaks Çekirdek 250 Gr 4'lü Tanışma Paketi"
  }, 1449.95);
  const tahmis = await jsonLdOffer('https://tahmis.com.tr/kahve', {
    name: "10'lu Sade Dibek Türk Kahvesi 100 Gr 5'li Paket Seti"
  }, 950);
  for (const row of [kaave, tahmis]) {
    assert.equal(row.bundleConflict, true);
    assert.equal(row.packCount, undefined);
  }
});

test('eski içerik eşleşmesi yalnız doğru kaynak, ürün, seçenek ve birim için geçerlidir', () => {
  const urlPath = '/product-page/tani%c5%9fma-seti-single-origin';
  const product = { platform: 'jsonld', platformProductId: 'CAFTTS002', name: 'TANIŞMA SETİ SINGLE ORIGIN', urlPath, id: 1 };
  const variant = { productId: 1, id: 10, label: '', url: 'https://www.caftcoffee.com' + urlPath, grams: 200, isActive: true };
  const calc = (fields, attributes) => {
    const v = { ...variant, ...attributes };
    return saleGrams(v, legacyPackCounts([{ ...product, ...fields }], [v]));
  };
  assert.equal(calc(), 800);
  for (const fields of [{ name: 'TANIŞMA SETİ SPECIAL BLEND' }, { urlPath: '/diger' }, { platform: 'shopify' }]) {
    assert.equal(calc(fields), 200);
  }
  for (const attributes of [{ label: 'Tekli' }, { url: 'https://example.org' + urlPath }, { isActive: false }, { packCount: null }]) {
    assert.equal(calc({}, attributes), 200);
  }
  assert.equal(calc({}, { grams: 150 }), 150);
  assert.equal(calc({}, { packCount: 3 }), 600);
});

test('CAFT aynı URL ile iki kez kaydedilmişse yalnız güncel URL kimliği eşleşir', () => {
  const urlPath = '/product-page/tani%c5%9fma-seti-special-blend';
  const product = { platform: 'jsonld', name: 'TANIŞMA SETİ SPECIAL BLEND', urlPath };
  const variant = { label: '', url: 'https://www.caftcoffee.com' + urlPath, grams: 200, isActive: true };
  const counts = legacyPackCounts([
    { ...product, id: 1, platformProductId: 'CAFTTS001' },
    { ...product, id: 2, platformProductId: null }
  ], [
    { ...variant, productId: 1, id: 10 },
    { ...variant, productId: 2, id: 11 }
  ]);
  assert.deepEqual([...counts], [[11, 3]]);
});

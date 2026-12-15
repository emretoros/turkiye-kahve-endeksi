import test from 'node:test';
import assert from 'node:assert/strict';
import { collectSite } from './collectors.mjs';
import { variantKey } from './identity.mjs';
import { storeProductRecords, isStoreProduct, productStore } from './storefront-products.mjs';

const keobsUrl = 'https://keobs.com.tr/urun/sfenks-espresso-blend';
const choUrl = 'https://chocoffeeroastery.com/tr/vice-city-sunset-colombia';
const kdUrl = 'https://www.kahvedunyasi.com/urun/12li-cok-kavrulmus-turk-kahvesi-100g-p-91';

function component(props) {
  const row = '13:' + JSON.stringify(['$', '$L36', null, props]) + '\n';
  return '<script>self.__next_f.push(' + JSON.stringify([1, row]) + ')</script>';
}

function keobs(overrides = {}) {
  const variants = [
    { weight: '250g', price: 350, stock: null }, { weight: '2x200g', price: 550, stock: null },
    { weight: '1kg', price: 1260, stock: null }, { weight: '10kg', price: 11900, stock: null }
  ];
  const product = { name: { tr: 'Sfenks Espresso Blend' }, category: 'espresso', active: true, trackStock: false,
    id: 'sfenks-blend', slug: 'sfenks-espresso-blend', variants, ...overrides };
  const ld = { '@type': 'Product', brand: { name: 'Keobs Coffee Roastery' }, sku: 'sfenks-blend',
    url: keobsUrl, name: 'Sfenks Espresso Blend', category: 'espresso',
    offers: { '@type': 'AggregateOffer', priceCurrency: 'TRY', lowPrice: '350.00', highPrice: '11900.00',
      offerCount: 4, availability: 'https://schema.org/InStock' } };
  const buttons = variants.map(v => '<button><span>' + v.weight + '</span><span>₺'
    + v.price.toLocaleString('tr-TR') + '</span></button>').join('');
  return '<script type="application/ld+json">' + JSON.stringify(ld) + '</script>' + buttons + component({ product });
}

function kd(overrides = {}) {
  const data = { id: 91, productName: "12'li Çok Kavrulmuş Türk Kahvesi 100g", categoryName: 'TÜRK KAHVESİ',
    slug: new URL(kdUrl).pathname, productCode: 'GM0041000139', stock: 1001, isCustomizable: false, variants: [],
    price: { original: 120000, originalStr: '1.200,00 TL', currencyCode: 'TRY', discountedPrice: 120000, discountAmount: 0 },
    breadcrumbs: [{ href: '/' }, { href: '/kahve-c-40' }], ...overrides };
  return '<h1>' + data.productName.replace("'", '&#x27;') + '</h1>'
    + '<div class="abc_price_container"><span class="abc_normal_price">1.200,00 TL</span></div>'
    + component({ productData: { success: true, data }, complimentaryProducts: { price: 300 } });
}

const cho = '<form method=post id=product-details-form action=/tr/vice-city-sunset-colombia>'
  + '<meta itemprop=name content="VICE CITY SUNSET COLOMBIA "><meta itemprop=sku content=CHO032>'
  + '<div itemprop=offers itemscope itemtype=http://schema.org/Offer><meta itemprop=url content=' + choUrl + '>'
  + '<meta itemprop=price content=500.00><meta itemprop=priceCurrency content=TRY>'
  + '<meta itemprop=availability content=http://schema.org/InStock></div>'
  + '<div data-productid=83><div class=product-essential><label class=text-prompt> GRAMAJ </label>'
  + '<select data-attr=118><option value=0>Lütfen seçiniz<option data-attr-value=722 value=722>100 Gr'
  + '<option data-attr-value=723 value=723>250 Gr [&#x2B;&#x20BA;750,00]</select>'
  + '<span id=price-value-83 class=price-value-83> ₺500,00 </span></form>';

test('Keobs matches specific size buttons to independent structured data and omits wholesale packs', () => {
  const rows = storeProductRecords(keobs(), keobsUrl);
  assert.deepEqual(rows.map(r => [r.grams, r.price, r.inStock]), [[250, 350, null], [400, 550, null], [1000, 1260, null]]);
  assert.deepEqual([rows[1].unitGrams, rows[1].packCount], [200, 2]);
  assert.equal(new Set(rows.map(r => variantKey(r).key)).size, 3);
});

test('Keobs refuses conflicts in aggregate limits, brand, currency, visible label, category and primary product', () => {
  for (const page of [keobs({ category: 'syrup' }), keobs({ id: 'other' }), keobs({ active: false }),
    keobs().replace('Keobs Coffee Roastery', 'Other'), keobs().replace('11900.00', '11000.00'),
    keobs().replace('₺1.260', '₺1.200'), keobs().replace('TRY', 'USD'), keobs() + keobs()]) {
    assert.deepEqual(storeProductRecords(page, keobsUrl), []);
  }
});

test('Kahve Dünyası checks the title, stock, amount in cents, URL, pack count and unit weight', () => {
  const [r] = storeProductRecords(kd(), kdUrl);
  assert.deepEqual([r.grams, r.unitGrams, r.packCount, r.price, r.inStock], [1200, 100, 12, 1200, true]);
  const short = kdUrl.replace('12li-', '4lu-');
  const [x] = storeProductRecords(kd({ productName: "4'lü Türk Kahvesi 100g ", slug: new URL(short).pathname, stock: 0 }), short);
  assert.deepEqual([x.grams, x.inStock], [400, false]);
});

test('Kahve Dünyası ignores unrelated products, invalid price units and unverifiable offers', () => {
  for (const page of [kd({ id: 90 }), kd({ productName: 'Türk Kahvesi 100g' }), kd({ productName: "12'li Türk Kahvesi 200g" }),
    kd({ variants: [{}] }), kd({ breadcrumbs: [] }), kd({ categoryName: 'ÇİKOLATA' }), kd({ productCode: null }),
    kd().replace('1.200,00 TL', '12,00 TL'), kd().replace('TRY', 'EUR'), kd().replace('120000', '1200')]) {
    assert.deepEqual(storeProductRecords(page, kdUrl), []);
  }
});

test('Kahve Dünyası uses only the matching grinding variant on its own URL', () => {
  const url = 'https://www.kahvedunyasi.com/urun/antigua-yoresel-filtre-kahve-200gcekirdek-p-59';
  const selected = { id: 59, slug: new URL(url).pathname, productName: 'Antigua Yöresel Filtre Kahve 200g-Çekirdek',
    productCode: 'GM0041000297', stock: 1000, variationType: 'GrindingType', variationOption: { name: 'Çekirdek' },
    price: { original: 29000, originalStr: '290,00 TL', currencyCode: 'TRY', discountedPrice: 29000, discountAmount: 0 } };
  const other = { id: 297, slug: '/urun/antigua-yoresel-filtre-kahve-200gkagit-filtre-p-297',
    productCode: 'GM0041000295', stock: 0, price: { original: 30000 } };
  const page = variants => kd({ ...selected, categoryName: 'FİLTRE KAHVE', variants }).replace('1.200,00 TL', '290,00 TL');
  const [r] = storeProductRecords(page([other, selected]), url);
  assert.deepEqual([r.platformVariantId, r.grams, r.price, r.inStock], ['GM0041000297', 200, 290, true]);
  for (const variants of [[], [other], [selected, selected], [{ ...selected, price: other.price }],
    [{ ...selected, stock: 0 }], [{ ...selected, variationOption: { name: 'Kağıt Filtre' } }]]) {
    assert.deepEqual(storeProductRecords(page(variants), url), []);
  }
});

test('Cho reads each explicit size surcharge, preserving identity and leaving shared stock unknown', () => {
  const rows = storeProductRecords(cho, choUrl);
  assert.deepEqual(rows.map(r => [r.platformVariantId, r.grams, r.price, r.inStock]),
    [['722', 100, 500, null], ['723', 250, 1250, null]]);
  const single = cho.replace(/<option data-attr-value=723[^<]+/, '');
  assert.equal(storeProductRecords(single, choUrl)[0].inStock, true);
  assert.equal(storeProductRecords(single.replace('InStock', 'OutOfStock'), choUrl)[0].inStock, false);
});

test('Cho rejects ambiguous size options, a mismatch between metadata and visible price or the wrong page', () => {
  for (const page of [cho.replace('&#x2B;', '-'), cho.replace('250 Gr', '100 Gr'), cho.replace('₺500,00', '₺250,00'),
    cho.replace('TRY', 'USD'), cho.replace('value=723>', 'value=123>'), cho.replace('price-value-83', 'price-value-99'),
    cho.replace('CHO032', 'PAPER'), cho.replace(choUrl, 'https://example.com/')]) {
    assert.deepEqual(storeProductRecords(page, choUrl), []);
  }
});

test('store pages cannot be reassigned to other hosts or unverified endpoints', () => {
  assert.equal(productStore('https://keobs.com.tr'), 'keobs.com.tr');
  assert.equal(productStore('https://keobs.com.tr/catalog'), null);
  for (const bad of [keobsUrl + '?q=1', keobsUrl.replace('https:', 'http:'), keobsUrl.replace('tr/', 'tr:123/'),
    keobsUrl.replace('keobs', 'test.keobs'), keobsUrl.replace('keobs', 'foo@keobs'), choUrl]) {
    assert.equal(isStoreProduct('keobs.com.tr', bad), false);
  }
  assert.deepEqual(storeProductRecords(keobs(), keobsUrl.replace('keobs.com.tr', 'shop.example')), []);
});

function mockSite(t, responses) {
  const calls = [];
  const initial = globalThis.fetch;
  globalThis.fetch = async url => {
    calls.push(url);
    const body = responses[url] ?? 404;
    return typeof body === 'number' ? new Response(null, { status: body, statusText: 'Forbidden' }) : new Response(body);
  };
  t.after(() => { globalThis.fetch = initial; });
  return calls;
}

test('verified store routing uses only its own published product URLs, with no blind platform probes', async t => {
  const origin = 'https://kahvedunyasi.com';
  const map = origin + '/sitemaps/products.xml';
  const calls = mockSite(t, { [origin]: 'home', [map]: '<loc>https://elsewhere.test/urun/espresso-1-kg-p-123</loc>'
    + '<loc>' + kdUrl + '</loc><loc>' + kdUrl + '</loc>', [kdUrl]: kd() });
  const result = await collectSite(origin);
  assert.deepEqual(calls, [origin, map, kdUrl]);
  assert.equal(result.records.length, 1);
  assert.equal(result.partial, false);
  assert.equal(result.error, null);
});

test('a denied storefront never triggers another request or fallback', async t => {
  const origin = 'https://keobs.com.tr';
  const calls = mockSite(t, { [origin]: 403 });
  const result = await collectSite(origin);
  assert.deepEqual(calls, [origin]);
  assert.equal(result.diagnostics.accessDenied, true);
  assert.equal(result.records.length, 0);
});

test('a refused product ends the scan, retaining only confirmed offers and the partial status', async t => {
  const origin = 'https://keobs.com.tr';
  const map = origin + '/sitemap.xml';
  const denied = origin + '/urun/espresso-2';
  const calls = mockSite(t, { [origin]: 'home', [keobsUrl]: keobs(), [denied]: 403,
    [map]: [keobsUrl, denied, origin + '/urun/espresso-3'].map(url => '<loc>' + url + '</loc>').join('') });
  const result = await collectSite(origin);
  assert.deepEqual(calls, [origin, map, keobsUrl, denied]);
  assert.equal(result.partial, true);
  assert.equal(result.diagnostics.accessDenied, true);
  assert.equal(result.records.length, 3);
});

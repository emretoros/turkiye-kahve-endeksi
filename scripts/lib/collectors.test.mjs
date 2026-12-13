import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectJsonLdSite, collectShopify, collectSite, collectWoo, extractTicimaxModel, extractWixProducts, productFromHtmlMeta,
  rankCatalogUrls, ticimaxRecordsFromModel, wixRecordsFromProducts, enjekteRecordsFromHtml
} from './collectors.mjs';
import { variantKey } from './identity.mjs';

test('Shopify multiplies explicit tasting packs, excludes shipping weight for accessories and retains the selected variant', async (t) => {
  const originalFetch = global.fetch;
  global.fetch = fakeFetch({ '/products.json?limit=250&page=1': { products: [
    { id: 1, title: 'Kahve Tadım Seti | 4 × 100 g Nitelikli Kahve', handle: 'tadim',
      product_type: 'Kahve', variants: [{ id: 101, title: 'Pour Over', grams: 500, price: '1150.00' }] },
    { id: 2, title: 'Türk Kahvesi Fincanları', handle: 'fincan',
      product_type: 'Ekipman', variants: [{ id: 201, grams: 1900, price: '18150.00' }] },
    { id: 3, title: 'Hazır Türk Kahvesi - Ofis Seti 10 ADET* 1 KUTU', handle: 'ofis',
      product_type: 'Kahve', variants: [{ id: 301, title: '1', grams: 2000, price: '170.99' }] },
    { id: 4, title: 'Öğütülmüş Filtre Kahve', handle: 'drip',
      product_type: 'Kahve', variants: [{ id: 401, title: '(8gr * 12 adet) X 12', grams: 6000, price: '1500.00' }] }
  ] } });
  t.after(() => { global.fetch = originalFetch; });

  const records = await collectShopify('https://example.com');
  assert.deepEqual(records.map(({ grams, gramsVerified }) => [grams, gramsVerified]), [[400, true], [null, true], [null, true], [1152, true]]);
  assert.equal(records[0].url, 'https://example.com/products/tadim?variant=101');
});

test('Shazel tek paketin net gramajını seçilen adetle bir kez çarpar', async (t) => {
  const product = (id, title, labels, option = 'Adet') => ({
    id, title, handle: 'kahve-' + id, options: [{ name: option }],
    variants: labels.map((label, i) => ({
      id: id * 100 + i, title: label, price: '1549.00', available: true, grams: 4500, inventory_quantity: 40
    }))
  });
  const products = [
    product(1, 'Shazel Filtre Kahve Çekirdek - Flat Bottom 500 gr.- Adet', ['1', '3', '6']),
    product(2, 'Shazel Hazır Sütlü Türk Kahvesi - 11gr x 12 ADET', ['1', '3', '12']),
    product(3, 'Vending | Türk Kahvesi | Sade | 1000 gr | 6 Adet', ['Default Title']),
    product(4, 'Shazel Espresso Kahve 1000 gr', ['1', '6', '12']),
    product(5, 'Shazel Filtre Kahve 250 gr', ['1', '3'], 'Renk'),
    product(6, 'Shazel Kahve 3 x 250 g', ['1', '3']),
    product(7, 'Shazel Kahve 250 g', ['1', '750 g', '16 (1 Kutu)']),
    product(8, 'Shazel Kahve 250 g', ['3']),
    product(9, 'Shazel Kahve - Ofis Seti 10 ADET*1 KUTU', ['1', '3']),
    product(10, 'Shazel Kahve Toplam 500 g', ['1', '2']),
    { ...product(11, 'Shazel Kahve 500 g', ['1', '3']), options: [] },
    { ...product(12, 'Shazel Kahve 500 g', ['1', '3']), options: [null] },
    { ...product(13, 'Shazel Kahve', ['1', '3']), product_type: 'Kahve' },
  ];
  t.mock.method(globalThis, 'fetch', fakeFetch({ '/products.json?': { products } }));
  const offers = await collectShopify('https://www.shazel.com.tr');
  assert.deepEqual(offers.map(o => o.grams), [
    500, 1500, 3000, 132, 396, 1584, 6000, 1000, 6000, null,
    250, 250, 750, 750, 250, 750, null, 250, null, null, 500, 500,
    500, 500, 500, 500, 4500, 4500
  ]);
  assert.equal(offers[1].price, 1549);
  assert.equal(offers[1].gramsVerified, true);
  assert.equal(offers[1].unitGrams, 500);
  assert.equal(offers[1].packCount, 3);
  assert.equal(offers.at(-1).gramsVerified, false);
  assert.equal(offers[1].url, 'https://www.shazel.com.tr/products/kahve-1?variant=101');
  const other = await collectShopify('https://example.com');
  assert.equal(other[1].grams, 500);
  assert.equal(other[6].grams, 1000);
});

test('Coffeemamma yalnızca açık ve tutarlı Adet seçeneklerinde ürün gramajını çarpar', async (t) => {
  const values = ['5', '10', '20', '2', '3'];
  const parent = {
    id: 1554, name: 'Kahvem Geleneksel Türk Kahvesi 100g', type: 'variable',
    permalink: 'https://coffeemamma.com.tr/kahvem/',
    variations: values.map((value, i) => ({
      id: i + 1, attributes: [{ name: 'Adet', value: i === 3 ? '5' : value }]
    }))
  };
  const routes = { '/products?per_page=100': [parent] };
  for (const { id } of parent.variations) {
    routes['/products/' + id] = {
      id, parent: parent.id, variation: id === 5 ? 'Ağırlık: 300 g' : 'Adet: ' + values[id - 1],
      prices: { price: '451', currency_minor_unit: 0 }, is_in_stock: true
    };
  }
  t.mock.method(globalThis, 'fetch', fakeFetch(routes));
  const offers = await collectWoo('https://coffeemamma.com.tr');
  assert.deepEqual(offers.map(o => o.grams), [500, 1000, 2000, 100, 300]);
  assert.equal(offers[0].price, 451);
  assert.equal(offers[0].platformVariantId, '1');
  assert.equal(offers[0].gramsVerified, true);
  assert.equal(offers[3].packCount, null);
  assert.equal(offers[4].packCount, undefined);
  assert.equal((await collectWoo('https://example.com'))[0].grams, 100);
});

test('Ticimax does not multiply an explicit total variant weight by the count in the parent title', () => {
  const records = ticimaxRecordsFromModel({
    productId: 1, productName: 'All Day Blend Filtre Kahve 4 x 250 g',
    productVariantData: [{ urunID: 2, ekSecenekTipiTanim: 'Miktar', tanim: '1000 G' }],
    products: [{ id: 2, stokAdedi: 1, urunSepetFiyatiStr: '₺1.625,99' }]
  }, 'https://example.com/urunlerimiz/all-day');
  assert.equal(records[0].grams, 1000);
  assert.equal(records[0].gramsVerified, true);
});

test('JSON-LD uses per-offer weight, prefers the main language URL and isolates generic SKU reuse', async (t) => {
  const host = 'https://example.com';
  const daily = `${host}/kahveler/dailycoffeeset`;
  const english = `${host}/en/kahveler/dailycoffeeset`;
  const indonesian = `${host}/id/kahveler/dailycoffeeset`;
  const productHtml = (product) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', ...product })}</script>`;
  const fixtures = new Map([
    [`${host}/sitemap.xml`, `<urlset>${[daily, english, indonesian, `${host}/urun/a`, `${host}/urun/b`].map((u) => `<url><loc>${u}</loc></url>`).join('')}</urlset>`],
    [daily, `${productHtml({ name: 'Daily Coffee Set (3 x 100/250 gr)', offers: [
      { name: 'Daily Coffee Set (3 x 100/250 gr) 3 × 100 g', price: 500 },
      { name: 'Daily Coffee Set (3 x 100/250 gr) 3 × 250 g', price: 1000 }
    ] })}<link rel="alternate" hreflang="en" href="${english}"><link rel="alternate" hreflang="id" href="${indonesian}">`],
    [`${host}/urun/a`, productHtml({ name: 'Etiyopya 250 g', sku: 'GENERIC', offers: { price: 400 } })],
    [`${host}/urun/b`, productHtml({ name: 'Ruanda 250 g', sku: 'GENERIC', offers: { price: 600 } })]
  ]);
  const localized = fixtures.get(daily) + '<link rel="alternate" hreflang="tr" href="' + daily + '">';
  for (const url of [daily, english, indonesian]) fixtures.set(url, localized);
  const originalFetch = global.fetch;
  global.fetch = fakeTextFetch(fixtures);
  t.after(() => { global.fetch = originalFetch; });

  const result = await collectSite(host);
  const { records } = result;
  assert.deepEqual(records.filter((record) => record.url === daily).map(({ grams, price }) => [grams, price]), [[300, 500], [750, 1000]]);
  assert.equal(records.length, 4);
  assert.equal(new Set(records.map((record) => variantKey(record).key)).size, 4);
  assert.deepEqual(result.diagnostics.supersededJsonLdProductIds, ['GENERIC']);
  assert.ok(result.diagnostics.supersededJsonLdPaths.includes('/en/kahveler/dailycoffeeset'));

  fixtures.set(host + '/sitemap.xml', '<urlset><url><loc>https://example.com/urun/a</loc></url></urlset>');
  const narrowed = await collectJsonLdSite(host, { knownJsonLdProductIds: ['GENERIC'] });
  assert.equal(variantKey(narrowed[0]).key, variantKey(records.find((record) => record.urlPath === '/urun/a')).key);
});

test('JSON-LD keeps an independent offer but withholds conflicting and missing-price offers from migration', async (t) => {
  const host = 'https://example.com';
  const productUrl = host + '/urun/sample';
  const product = {
    '@type': 'Product', name: 'Tadım Seti',
    offers: [{ name: '3 × 100 g', price: 500 }, { name: '3 × 100 g', price: 700 },
      { name: '3 × 250 g', price: 1000 }, { name: '3 × 500 g', price: 'sorunuz' }]
  };
  const originalFetch = global.fetch;
  global.fetch = fakeTextFetch(new Map([
    [host + '/sitemap.xml', '<urlset><url><loc>' + productUrl + '</loc></url></urlset>'],
    [productUrl, '<script type="application/ld+json">' + JSON.stringify(product) + '</script>']
  ]));
  t.after(() => { global.fetch = originalFetch; });

  const result = await collectSite(host);
  assert.deepEqual(result.records.map(({ grams, price }) => [grams, price]), [[750, 1000]]);
  assert.equal(result.partial, true);
  assert.deepEqual(result.diagnostics.supersededJsonLdPaths, []);
  assert.deepEqual(result.diagnostics.errors[0].conflicts, ['net-300']);
  assert.equal(result.diagnostics.errors[0].missingPrices, 1);
  assert.deepEqual(result.diagnostics.errors[0].offerSamples.slice(0, 2).map((offer) => offer.price), ['500', '700']);
});

test('collection keeps successful WooCommerce variants and records a failed enumerated variant', async (t) => {
  const originalFetch = global.fetch;
  global.fetch = fakeFetch({
    '/products?per_page=100&page=1': [{ ...PARENT_LIST[0], variations: [{ id: 111 }, { id: 14807 }] }],
    '/products/14807': VARIATION_14807
  });
  t.after(() => { global.fetch = originalFetch; });

  const result = await collectSite('https://example.com');
  assert.equal(result.platform, 'woocommerce');
  assert.equal(result.records.length, 1);
  assert.equal(result.partial, true);
  assert.equal(result.diagnostics.failedPages, 1);
  assert.equal(new URL(result.diagnostics.errors[0].url).pathname, '/wp-json/wc/store/v1/products/111');
});

const fakeTextFetch = (routes) => async (url) => routes.has(String(url))
  ? { ok: true, status: 200, text: async () => routes.get(String(url)) }
  : { ok: false, status: 404, statusText: 'Not Found', text: async () => 'not found' };

test('a shop name containing kahve does not make its blog, media, or category sitemaps product catalogs', async t => {
  const { collectHtmlMetaSite } = await import('./collectors.mjs');
  const origin = 'https://kahve.example';
  const mapPath = '/xml/sitemap_product_1.xml';
  const paths = [];
  const pages = {
    '/sitemap.xml': '<sitemapindex>' + ['/xml/sitemap_blogPost_1.xml', '/xml/sitemap_image_1.xml',
      '/xml/sitemap_category_1.xml', mapPath].map(p => '<sitemap><loc>' + origin + p + '</loc></sitemap>').join('') + '</sitemapindex>',
    [mapPath]: '<urlset><url><loc>' + origin + '/urun/a</loc></url></urlset>',
    '/urun/a': '<h1>Filtre kahve 250 g</h1><meta property="product:price:amount" content="450">'
  };
  t.mock.method(globalThis, 'fetch', async url => {
    const pathname = new URL(url).pathname;
    paths.push(pathname);
    return new Response(pages[pathname] || '', { status: pages[pathname] ? 200 : 404 });
  });
  const records = await collectHtmlMetaSite(origin);
  assert.equal(records[0].price, 450);
  assert.deepEqual(paths, ['/sitemap.xml', mapPath, '/urun/a']);
});

test('sitemap URL sıralaması ürün sayfalarını ilk sıraya taşır', () => {
  const urls = [
    'https://example.com/',
    'https://example.com/hakkimizda',
    'https://example.com/urun/etiyopya-250g',
    'https://example.com/products/kenya'
  ];
  assert.deepEqual(rankCatalogUrls(urls).slice(0, 2), [urls[2], urls[3]]);
});

test('HTML meta ürün çıkarımı yalnızca etiketlenmiş fiyatı kabul eder', () => {
  const html = `
    <meta property="og:title" content="Etiyopya Halo Beriti 250 g">
    <meta property="product:price:amount" content="725.00">
    <meta property="product:price:currency" content="TRY">
    <meta property="product:availability" content="in stock">
    <div>Kargo 1500 TL üzeri ücretsiz</div>`;
  const record = productFromHtmlMeta(html, 'https://example.com/urun/halo-beriti');
  assert.equal(record.productName, 'Etiyopya Halo Beriti 250 g');
  assert.equal(record.price, 725);
  assert.equal(record.grams, 250);
  assert.equal(record.inStock, true);
});

test('etiketlenmiş ürün fiyatı yoksa HTML gövdesindeki tutar kullanılmaz', () => {
  const html = '<h1>Kenya 250 g</h1><div>Fiyat 650 TL — Kargo 1500 TL üzeri ücretsiz</div>';
  assert.equal(productFromHtmlMeta(html, 'https://example.com/urun/kenya'), null);
});

test('Next gömülü ürün kaydındaki gramaj mevcut sayfanın slugından okunur', () => {
  const html = `
    <meta property="og:title" content="Brezilya Mogiana">
    <meta property="product:price:amount" content="470">
    <script>self.__next_f.push([1,"\\\"slugTr\\\":\\\"brezilya-mogiana\\\",\\\"gram\\\":\\\"250g\\\""])</script>`;
  const record = productFromHtmlMeta(html, 'https://example.com/tr/urun/brezilya-mogiana');
  assert.equal(record.grams, 250);
});

test('5+1 gibi kahve paketlerinde toplam gramaj hesaplanır', () => {
  const html = `
    <meta property="og:title" content="5+1 Filtre Kahve Sepeti 1000 g">
    <meta property="product:price:amount" content="4199">`;
  const record = productFromHtmlMeta(html, 'https://example.com/product-page/5-1-filtre-kahve-sepeti');
  assert.equal(record.grams, 6000);
});

test('4 adet 100 gr gibi tadım setlerinde toplam gramaj hesaplanır', () => {
  const html = `
    <meta property="og:title" content="Kahve Tadım Seti">
    <meta property="og:description" content="4 adet 100 gr kahve">
    <meta property="product:price:amount" content="1691.70">`;
  const record = productFromHtmlMeta(html, 'https://example.com/urun/tadim-seti');
  assert.equal(record.grams, 400);
});

test('Ticimax gömülü modeli dengeli JSON olarak ayrıştırılır', () => {
  const html = '<script>var productDetailModel = {"productId":3,"productName":"El Salvador {La Majada}","products":[]}; var next = true;</script>';
  const model = extractTicimaxModel(html);
  assert.equal(model.productId, 3);
  assert.equal(model.productName, 'El Salvador {La Majada}');
});

test('Ticimax varyantları gramaj/fiyata göre tekilleştirilir ve çekirdek tercih edilir', () => {
  const model = {
    productId: 3, productName: 'El Salvador, La Majada', productType: 'Kahve',
    productShortDescription: 'Yıkanmış kahve',
    productVariantData: [
      { urunID: 30, ekSecenekTipiTanim: 'Miktar', tanim: '250 gr' },
      { urunID: 30, ekSecenekTipiTanim: 'Öğütülme Tipi', tanim: 'Çekirdek' },
      { urunID: 31, ekSecenekTipiTanim: 'Miktar', tanim: '250 gr' },
      { urunID: 31, ekSecenekTipiTanim: 'Öğütülme Tipi', tanim: 'V60' },
      { urunID: 40, ekSecenekTipiTanim: 'Miktar', tanim: '1 KG' },
      { urunID: 40, ekSecenekTipiTanim: 'Öğütülme Tipi', tanim: 'Çekirdek' }
    ],
    products: [
      { id: 31, aktif: true, stokKodu: 'lamajada-250gr-v60', stokAdedi: 5, urunSepetFiyatiStr: '₺802,59', satisFiyatiStr: '₺802,59', paraBirimiKodu: 'TRY' },
      { id: 30, aktif: true, stokKodu: 'lamajada-250gr-cekirdek', stokAdedi: 8, urunSepetFiyatiStr: '₺802,59', satisFiyatiStr: '₺802,59', paraBirimiKodu: 'TRY' },
      { id: 40, aktif: true, stokKodu: 'lamajada-1000gr-cekirdek', stokAdedi: 3, urunSepetFiyatiStr: '₺2.887,50', satisFiyatiStr: '₺3.208,70', paraBirimiKodu: 'TRY' }
    ]
  };
  const records = ticimaxRecordsFromModel(model, 'https://example.com/urunlerimiz/la-majada');
  assert.equal(records.length, 2);
  assert.deepEqual(records.map((r) => r.grams).sort((a, b) => a - b), [250, 1000]);
  assert.equal(records.find((r) => r.grams === 250).platformVariantId, '30');
  assert.equal(records.find((r) => r.grams === 1000).price, 2887.5);
  assert.equal(records.find((r) => r.grams === 1000).listPrice, 3208.7);
});

test('Wix warmup verisindeki gramaj varyantları ayrıştırılır ve öğütümler tekilleştirilir', () => {
  const product = {
    id: 'p1', name: 'Colombia Pink Bourbon', urlPart: 'colombia-pink-bourbon',
    price: 1150, comparePrice: 0, currency: 'TRY', isInStock: true,
    options: [
      { title: 'Size', selections: [{ id: 1, value: '250GR' }, { id: 29, value: '1000GR' }] },
      { title: 'ÖĞÜTME SEÇENEĞİ', selections: [{ id: 5, value: 'Çekirdek' }, { id: 16, value: 'V60' }] }
    ],
    productItems: [
      { id: 'v60-250', price: 1150, comparePrice: 0, isVisible: true, inventory: { status: 'in_stock' }, optionsSelections: [1, 16] },
      { id: 'bean-250', price: 1150, comparePrice: 0, isVisible: true, inventory: { status: 'in_stock' }, optionsSelections: [1, 5] },
      { id: 'bean-1000', price: 3750, comparePrice: 4000, isVisible: true, inventory: { status: 'in_stock' }, optionsSelections: [29, 5] }
    ]
  };
  const html = `<script id="wix-warmup-data" type="application/json">${JSON.stringify({ nested: { product } })}</script>`;
  const extracted = extractWixProducts(html);
  assert.equal(extracted.length, 1);
  const records = wixRecordsFromProducts(extracted, 'https://example.com');
  assert.equal(records.length, 2);
  assert.equal(records.find((r) => r.grams === 250).platformVariantId, 'bean-250');
  assert.equal(records.find((r) => r.grams === 1000).price, 3750);
  assert.equal(records.find((r) => r.grams === 1000).listPrice, 4000);
});

test('Enjekte kartında varyant kimliği gramaj ve doğru fiyatla eşleşir', () => {
  const html = `<div class="products-lists"><div class="list">
    <a class="image" href="/etiyopya"><div class="name">Etiyopya Doğal</div></a>
    <div class="variantprices variantprices2445">
      <div class="variantprice active" id="variantprice652"><div class="price"><small>₺</small><span>745.</span><samp>00</samp></div></div>
      <div class="variantprice" id="variantprice653"><div class="price"><small>₺</small><span>2850.</span><samp>50</samp></div></div>
    </div><select><option value="652">250gr Öğütülmemiş</option><option value="653">1kg Öğütülmemiş</option></select>
  </div></div>`;
  const records = enjekteRecordsFromHtml(html, 'https://example.com/kahve');
  assert.deepEqual(records.map(({ platformProductId, platformVariantId, grams, price }) =>
    ({ platformProductId, platformVariantId, grams, price })), [
    { platformProductId: '2445', platformVariantId: '652', grams: 250, price: 745 },
    { platformProductId: '2445', platformVariantId: '653', grams: 1000, price: 2850.5 }
  ]);
});

test('Wix uses a labelled fixed package when the only option is grind', () => {
  const paragraph = (...parts) => ({ type: 'PARAGRAPH', nodes: parts.map(text => ({ textData: { text } })) });
  const product = {
    id: 'coffee-kenya', name: 'Kenya Bomu La Matunda Tatu', urlPart: 'kenya-bomu', price: 750,
    currency: 'TRY', weight: 0, description: 'Demlemek için 250 g su kullanın.',
    options: [{ title: 'Öğütüm Biçimi', selections: [{ id: 1, value: 'Çekirdek' }] }],
    productItems: [{ id: 'bean', price: 750, inventory: { status: 'in_stock' }, optionsSelections: [1] }],
    additionalInfo: [{ title: 'Kahve Bilgileri', description: JSON.stringify({
      nodes: [paragraph('Yükseklik', ': 1700 m'), paragraph('Paket', ': 250 g')]
    }) }]
  };
  const origin = 'https://example.com';
  const records = wixRecordsFromProducts([product], origin);
  assert.deepEqual(records.map(({ grams, gramsVerified, price, inStock }) =>
    [grams, gramsVerified, price, inStock]), [[250, true, 750, true]]);
  assert.deepEqual(wixRecordsFromProducts([{ ...product, additionalInfo: [] }], origin), []);
});

test('Shopify gramajı başlıkta yoksa standart variant.grams alanından okunur', async (t) => {
  const originalFetch = global.fetch;
  global.fetch = fakeFetch({
    '/products.json?limit=250&page=1': { products: [{
      id: 9186682470626, title: 'Ruanda - Baho Anaerobic', handle: 'ruanda-baho',
      product_type: 'Kahve', tags: [], body_html: '',
      variants: [{ id: 47760128082146, title: 'Çekirdek', grams: 250, price: '925.00', available: true }]
    }] }
  });
  t.after(() => { global.fetch = originalFetch; });

  const records = await collectShopify('https://example.com');
  assert.equal(records.length, 1);
  assert.equal(records[0].grams, 250);
});

// Bu sabitler baristocrat.com'un gerçek WooCommerce Store API yanıtından
// birebir alındı (20 Ağustos 2026, WebFetch ile doğrulandı) — "değişken
// ürün" (variable product) vakasını gerçek veriyle test etmek için.
const PARENT_LIST = [{
  id: 14806, name: 'Rwanda – Gisanga', type: 'variable', parent: 0,
  permalink: 'https://www.baristocrat.com/urun/rwanda-gisanga/',
  short_description: '', description: 'Ruanda kahvesi.',
  prices: { price: '90000', regular_price: '90000', currency_minor_unit: 2, currency_code: 'TRY' },
  categories: [{ id: 64, name: 'Kahve' }],
  attributes: [
    { id: 7, name: 'Miktar', taxonomy: 'pa_miktar', terms: [{ name: '250 Gr' }, { name: '1000 Gr' }] },
    { id: 6, name: 'Öğütme Seçeneği', taxonomy: 'pa_ogutme-secenegi', terms: [] }
  ],
  variations: [{ id: 14807, attributes: [{ name: 'Miktar', value: '250-gr' }, { name: 'Öğütme Seçeneği', value: null }] }],
  is_in_stock: true
}];

const VARIATION_14807 = {
  id: 14807, name: 'Rwanda – Gisanga', parent: 14806, type: 'variation',
  variation: 'Miktar: 250 Gr',
  permalink: 'https://www.baristocrat.com/urun/rwanda-gisanga/?attribute_pa_miktar=250-gr',
  prices: { price: '90000', regular_price: '90000', currency_minor_unit: 2, currency_code: 'TRY' },
  is_in_stock: true
};

function fakeFetch(routes) {
  return async (url) => {
    const key = Object.keys(routes).find((k) => String(url).includes(k));
    if (!key) return { ok: false, status: 404, statusText: 'Not Found', text: async () => 'not found' };
    return { ok: true, status: 200, text: async () => JSON.stringify(routes[key]) };
  };
}

test('değişken (variable) ürünlerin gramajı varyasyon kaydından çıkarılır', async (t) => {
  const originalFetch = global.fetch;
  global.fetch = fakeFetch({
    '/products?per_page=100&page=1': PARENT_LIST,
    '/products?per_page=100&page=2': [],
    '/products/14807': VARIATION_14807
  });
  t.after(() => { global.fetch = originalFetch; });

  const records = await collectWoo('https://www.baristocrat.com');

  assert.equal(records.length, 1, 'ana listedeki değişken ürün kendi başına kayıt üretmemeli, yalnızca varyasyonu üretmeli');
  const record = records[0];
  assert.equal(record.grams, 250, '"Miktar: 250 Gr" ifadesinden 250 gram çıkarılmalı');
  assert.equal(record.price, 900, 'kuruş cinsinden 90000 -> 900 TL');
  assert.equal(record.platformProductId, '14806', 'ana ürün kimliği parent id olmalı');
  assert.equal(record.platformVariantId, '14807', 'varyant kimliği varyasyon id olmalı');
  assert.equal(record.productName, 'Rwanda – Gisanga');
});

test('sabit (simple) ürünler eskisi gibi ada göre gramaj çıkarır', async (t) => {
  const originalFetch = global.fetch;
  global.fetch = fakeFetch({
    '/products?per_page=100&page=1': [{
      id: 500, name: 'Filtre Kahve 250g', type: 'simple', permalink: 'https://example.com/urun/filtre-kahve-250g',
      short_description: '', description: '',
      prices: { price: '60000', regular_price: '60000', currency_minor_unit: 2, currency_code: 'TRY' },
      categories: [], variations: [], is_in_stock: true
    }],
    '/products?per_page=100&page=2': []
  });
  t.after(() => { global.fetch = originalFetch; });

  const records = await collectWoo('https://example.com');
  assert.equal(records.length, 1);
  assert.equal(records[0].grams, 250);
  assert.equal(records[0].platformVariantId, null);
});

// filcoffee.com'un gerçek Store API yanıtından birebir alındı (20 Ağustos
// 2026, WebFetch ile doğrulandı) — "Gramaj" özniteliği BİRİMSİZ bir sayı
// ("1000"), WooCommerce'in hazır "variation" etiketi de aynı şekilde
// birimsiz ("Gramaj: 1000") — parseGrams(label) bunu kaçırıyordu, ürün
// sitede "gramaj bilgisi yok" diye elenip kayboluyordu.
const FIL_PARENT_LIST = [{
  id: 11773, name: 'HİNDİSTAN', type: 'variable', parent: 0,
  permalink: 'https://filcoffee.com/dukkan/hindistan/',
  short_description: '', description: '',
  prices: { price: '50000', regular_price: '50000', currency_minor_unit: 2, currency_code: 'TRY' },
  categories: [{ id: 12, name: 'Tek Köken' }],
  attributes: [{ id: 3, name: 'Gramaj', taxonomy: 'pa_gramaj', terms: [{ id: 72, name: '1000', slug: '1000' }, { id: 74, name: '500', slug: '500' }] }],
  variations: [
    { id: 11775, attributes: [{ name: 'Gramaj', value: '500' }] },
    { id: 11776, attributes: [{ name: 'Gramaj', value: '1000' }] }
  ],
  is_in_stock: true
}];

const FIL_VARIATION_11775 = {
  id: 11775, name: 'HİNDİSTAN', parent: 11773, type: 'variation',
  variation: 'Gramaj: 500', // birim yok
  permalink: 'https://filcoffee.com/dukkan/hindistan/?attribute_pa_gramaj=500',
  attributes: [], // Store API tekil varyasyon uç noktası özniteliği tekrar etmiyor
  prices: { price: '50000', regular_price: '50000', currency_minor_unit: 2, currency_code: 'TRY' },
  is_in_stock: true
};

const FIL_VARIATION_11776 = {
  id: 11776, name: 'HİNDİSTAN', parent: 11773, type: 'variation',
  variation: 'Gramaj: 1000',
  permalink: 'https://filcoffee.com/dukkan/hindistan/?attribute_pa_gramaj=1000',
  attributes: [],
  prices: { price: '90000', regular_price: '90000', currency_minor_unit: 2, currency_code: 'TRY' },
  is_in_stock: true
};

test('birimsiz "Gramaj" özniteliği taşıyan varyasyonlar (filcoffee.com, gerçek vaka)', async (t) => {
  const originalFetch = global.fetch;
  global.fetch = fakeFetch({
    '/products?per_page=100&page=1': FIL_PARENT_LIST,
    '/products?per_page=100&page=2': [],
    '/products/11775': FIL_VARIATION_11775,
    '/products/11776': FIL_VARIATION_11776
  });
  t.after(() => { global.fetch = originalFetch; });

  const records = await collectWoo('https://filcoffee.com');

  assert.equal(records.length, 2);
  const byGrams = Object.fromEntries(records.map((r) => [r.platformVariantId, r.grams]));
  assert.equal(byGrams['11775'], 500, 'birimsiz "Gramaj: 500" -> 500 gram olarak okunmalı');
  assert.equal(byGrams['11776'], 1000, 'birimsiz "Gramaj: 1000" -> 1000 gram olarak okunmalı');
});

test('çekilemeyen bir varyasyon diğerlerini bozmadan atlanır', async (t) => {
  const originalFetch = global.fetch;
  global.fetch = fakeFetch({
    '/products?per_page=100&page=1': [{
      ...PARENT_LIST[0], id: 999,
      variations: [{ id: 111, attributes: [] }, { id: 14807, attributes: [] }]
    }],
    '/products?per_page=100&page=2': [],
    '/products/14807': { ...VARIATION_14807, parent: 999 }
    // 111 kasıtlı olarak yok — 404 dönecek
  });
  t.after(() => { global.fetch = originalFetch; });

  const records = await collectWoo('https://www.baristocrat.com');
  assert.equal(records.length, 1, 'başarısız varyasyon atlanmalı, diğeri kaydedilmeli');
  assert.equal(records[0].platformVariantId, '14807');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {variantKey} from './identity.mjs';
import {retailPageRecords} from './retail-pages.mjs';

const schema = (url, name, offer = {}, product = {}) =>
  '<script type="application/ld+json">' + JSON.stringify({
    '@type': 'Product', name, ...product,
    offers: {'@type': 'Offer', priceCurrency: 'TRY', url, ...offer}
  }) + '</script>';

const woo = (url, name, variations) => schema(url, name, {availability: 'InStock'}) +
  '<form action="' + url + '" data-product_id="432" data-product_variations="' +
  JSON.stringify(variations).replaceAll('"', '&quot;') + '"></form>';
const variant = {
  variation_id: 436, variation_is_active: true, variation_is_visible: true, backorders_allowed: false,
  is_purchasable: true, is_in_stock: false, display_price: 650, display_regular_price: 700,
  attributes: {'attribute_pa_ogutme-derecesi': 'cekirdek'}
};

test('Castor separates sold-out beans from available ground coffee at the same price', () => {
  const url = 'https://magaza.castorcoffee.com.tr/urun/buesaco/';
  const filter = {...variant, variation_id: 437, is_in_stock: true,
    attributes: {'attribute_pa_ogutme-derecesi': 'filtre-makine-ogutme'}};
  const rows = retailPageRecords(woo(url, 'Kolombiya 250 g', [variant, filter]), url);
  assert.deepEqual(rows.map(r => [r.grams, r.inStock, r.price, r.listPrice]),
    [[250, false, 650, 700], [250, true, 650, 700]]);
  assert.equal(variantKey(rows[1]).key, 'p1:woocommerce:magaza.castorcoffee.com.tr:432:437');
  assert.equal(new URL(rows[1].url).searchParams.get('attribute_pa_ogutme-derecesi'), 'filtre-makine-ogutme');
  assert.deepEqual(retailPageRecords(woo(url, 'Coffee', [filter]), url), []);
  assert.deepEqual(retailPageRecords(woo(url, 'Coffee 250 g', [filter]).replace('InStock', 'OutOfStock'), url), []);
  assert.deepEqual(retailPageRecords(woo(url, 'Coffee 250 g', [filter, filter]), url), []);
});

test('Sezy derives package totals from the chosen weight and excludes ambiguous stock or price', () => {
  const url = 'https://sezycoffee.com/urun/lalesa/';
  const v = {...variant, is_in_stock: true, attributes: {attribute_pa_gramaj: '4-x-250gr'}};
  const rows = retailPageRecords(woo(url, 'Lalesa', [v]), url);
  assert.equal(rows[0].grams, 1000);
  for (const change of [{is_in_stock: null}, {backorders_allowed: true}, {variation_is_active: false},
    {display_price: 0}, {is_purchasable: false}, {attributes: {attribute_pa_gramaj: ''}}]) {
    assert.deepEqual(retailPageRecords(woo(url, 'Lalesa', [{...v, ...change}]), url), []);
  }
  assert.deepEqual(retailPageRecords(woo(url, 'Lalesa 250 g', [v]), url), []);
});

test('Milestones uses a base price once, with independent stock and explicit prices per size', () => {
  const url = 'https://milestonescoffee.com/urun/cafundo/';
  const html = '<h1 class="product-title">Cafundo</h1>Stok Durumu: <span>Mevcut</span>' +
    '<ins data-guncel-fiyat="460,00">460,00 TL</ins><button data-sepete-ekle="119">' +
    '<a data-stok="12" data-fiyat="" data-secenek-id="3423">250g</a>' +
    '<a data-stok="0" data-fiyat="1.380,00" data-secenek-id="3424">1kg</a>';
  assert.deepEqual(retailPageRecords(html, url).map(r => [r.grams, r.price, r.inStock]),
    [[250, 460, true], [1000, 1380, false]]);
  for (const changed of [html.replace('1.380,00', ''), html.replace('Mevcut', 'Tükendi'),
    html.replace(' TL', ' USD'), html.replace('data-stok="12"', '')]) {
    assert.deepEqual(retailPageRecords(changed, url), []);
  }
});

test('Sanal Baharat uses only its own tax-inclusive coffee price and explicitly named package', () => {
  const url = 'https://www.sanalbaharat.com/urun/koyu-kavrum';
  const html = '<input data-stockamount="6"><div itemtype="https://schema.org/Product">' +
    '<span itemprop="name">Türk Kahvesi - Kuru Kahve 250 Gr</span><span itemprop="description">1 kg</span>' +
    '<div itemtype="https://schema.org/Offer"><meta itemprop="priceCurrency" content="TRY">' +
    '<meta itemprop="price" content="160.00"><link itemprop="availability" href="https://schema.org/InStock">' +
    '<span itemprop="url">' + url + '</span></div></div>';
  assert.deepEqual(retailPageRecords(html, url).map(r => [r.grams, r.price, r.inStock]), [[250, 160, true]]);
  for (const changed of [html.replace('250 Gr', ''), html.replace('TRY', 'EUR'), html.replace(url, url + '-other'),
    html.replace('InStock', 'OutOfStock'), html.replace('Türk Kahvesi - Kuru Kahve', 'Kekik')]) {
    assert.deepEqual(retailPageRecords(changed, url), []);
  }
});

test('Kahve Fabrikası matches the selected barcode and keeps the other size separate', () => {
  const url = 'https://www.kahvefabrikasi.com/koke';
  const option = (barcode, ID, price, quantity) => ({in_stock: !!quantity, quantity, barcode,
    price_list: {ID, fiyat_format_0: String(price), fiyat: price + ',00 TL'}});
  const summary = {'250 Gr': option('8683723567122', '250 Gr', 500, 2),
    '1000 Gr': option('8683723567139', '1000 Gr', 1650, 0)};
  const html = schema(url, 'Koke', {price: '500.00', availability: 'InStock'},
    {sku: 'S000029', gtin: '8683723567122'}) +
    '<script>const PRODUCT_PAGE_DATA = {variants: ' + JSON.stringify({count: 1, summary}) + '\n}</script>';
  assert.deepEqual(retailPageRecords(html, url).map(r => [r.platformVariantId, r.grams, r.price, r.inStock]),
    [['8683723567122', 250, 500, true], ['8683723567139', 1000, 1650, false]]);
  assert.deepEqual(retailPageRecords(html.replace('500.00', '501.00'), url), []);
  assert.deepEqual(retailPageRecords(html.replace('8683723567122', 'bad'), url), []);
});

test('Fabriek uses the matching purchase panel, retaining Shopify identities and per-variant prices', () => {
  const url = 'https://fabriekcoffee.com/tr/products/santiago';
  const option = {sku: 'SHP-180-123', weight_g: 250, grind: 'espresso',
    unit_price_minor: 55000, available: 21, is_active: true};
  const variants = [option, {...option, sku: 'SHP-180-124', weight_g: 1000, unit_price_minor: 210000, available: 0}];
  const line = '25:' + JSON.stringify(['$', 'div', null,
    {className: 'pdp-buy-col', children: [null, ['$', '$L29', null, {variants}]]}]);
  const html = schema(url, 'Santiago', {'@type': 'AggregateOffer', lowPrice: '550.00',
    highPrice: '2100.00', offerCount: 2}, {sku: option.sku}) +
    '<script>self.__next_f.push(' + JSON.stringify([1, line]) + ')</script>';
  assert.deepEqual(retailPageRecords(html, url).map(r => [variantKey(r).key, r.grams, r.price, r.inStock]), [
    ['p1:shopify:fabriekcoffee.com:180:123', 250, 550, true],
    ['p1:shopify:fabriekcoffee.com:180:124', 1000, 2100, false]
  ]);
  assert.deepEqual(retailPageRecords(html.replace('SHP-180-123', 'SHP-180-999'), url), []);
  assert.deepEqual(retailPageRecords(html.replace('pdp-buy-col', 'recommended'), url), []);
  assert.deepEqual(retailPageRecords(html.replace('TRY', 'USD'), url), []);
  assert.deepEqual(retailPageRecords(html, url + '-other'), []);
});

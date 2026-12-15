import assert from 'node:assert/strict';
import test from 'node:test';
import { collectHtmlMetaSite, htmlMetaRecordsFromPage } from './collectors.mjs';
import { variantKey } from './identity.mjs';
import { retailStockRecords } from './retail-stock.mjs';

const moliendo = 'https://www.kahve.com/urun/moliendo-sumatra';
const grizzly = 'https://www.espressoperfetto.com/urun/rocky-mountains-blend-250-gr';
function page(url, { soldOut = false, brand, title } = {}) {
  const selected = url === grizzly;
  brand ??= selected ? 'Grizzly Coffee Roasters' : 'Moliendo';
  title ??= selected ? 'Rocky Mountains Blend - Espresso 250 gr.' : 'Moliendo Sumatra (Çekirdek) Kahve 250 g';
  return [
    '<meta property="og:title" content="' + title + '">',
    '<script>pageParams = {product: {sku: "BEAN",fullName: "' + title + '",currency: "TRY",',
    'categoryName: "Filtre Kahve",brandName: "' + brand + '",priceWithCurrency: 668.32,',
    selected ? 'parentId: "2350",variantName: "250 gr.",' : 'parentId: "0",variantName: "",',
    'quantity: ' + Number(!soldOut) + ',salePrice: 540.00256,tax: 1}};</script>',
    selected ? '<span data-option-title="250 gr." class="variant-text variant-selected"></span>' : '',
    '<div itemscope itemtype="https://schema.org/Product">',
    '<span itemprop="name">' + title + '</span><span itemprop="sku">BEAN</span>',
    '<div itemprop="brand" itemscope><meta itemprop="name" content="' + brand + '"></div>',
    '<div itemprop="offers" itemscope itemtype="https://schema.org/Offer">',
    '<meta itemprop="priceCurrency" content="TRY"><meta itemprop="price" content="540.00">',
    '<div itemprop="priceSpecification"><meta itemprop="price" content="675.00"></div>',
    '<link itemprop="availability" href="https://schema.org/' + (soldOut ? 'OutOfStock' : 'InStock') + '">',
    '<span itemprop="url">' + url + '</span></div></div>',
    soldOut ? '' : '<input data-selector="qty" data-context="detail" data-stockamount="13" data-item-solo-price="540.00256">',
    '<input data-selector="qty" data-context="showcase" data-stockamount="1989">'
  ].join('');
}
const base = (url, html) => htmlMetaRecordsFromPage(html, url)[0];
const inspect = (url, html) => retailStockRecords(html, url, base(url, html));

test('the selected retail packs are read within the page limit, without inferring other stock', async () => {
  for (const url of [moliendo, grizzly]) {
    const origin = new URL(url).origin;
    const discover = async () => [origin + '/urun/other', url.replace('-250-gr', '')];
    const calls = [];
    const loadHtml = async u => { calls.push(u); return page(u); };
    const offers = await collectHtmlMetaSite(origin, {maxPages: 1, loadHtml, discover});
    assert.deepEqual(calls, [url]);
    assert.equal(offers[0].inStock, true);
    const unknown = await collectHtmlMetaSite(origin, {
      maxPages: 1, discover, loadHtml: async u => page(u, {brand: 'Other'})
    });
    assert.equal(unknown[0].inStock, null);
  }
});

test('Moliendo uses the tax-inclusive sale price, ignores the crossed-out price and preserves identity', () => {
  const html = page(moliendo);
  const [offer] = inspect(moliendo, html);
  assert.deepEqual([offer.price, offer.grams, offer.inStock], [540, 250, true]);
  assert.equal(variantKey(offer).key, variantKey(base(moliendo, html)).key);
  assert.equal(inspect(moliendo, page(moliendo, { soldOut: true }))[0].inStock, false);
});

test('missing, mismatched or duplicated evidence never verifies a package from other shop cards', () => {
  const html = page(moliendo);
  for (const rejected of [
    html.replace('data-context="detail"', 'data-context="showcase"'),
    html.replace('stockamount="13"', 'stockamount="0"'),
    html.replace('quantity: 1', 'quantity: 0'),
    html.replace('salePrice: 540.00256', 'salePrice: 437.50'),
    html.replace('content="540.00"', 'content="437.50"'),
    html.replace('content="TRY"', 'content="USD"'),
    html.replace('>BEAN<', '>OTHER<'),
    html.replace(moliendo, moliendo + '-other'),
    html.replace('InStock', 'OutOfStock'),
    html + html,
    page(moliendo, { brand: 'Another brand' }),
    page(moliendo, { title: 'Moliendo Kahve Öğütücü Temizleyicisi 250 g' })
  ]) assert.deepEqual(inspect(moliendo, rejected), []);
});

test('Grizzly requires the selected variant to agree with the product title and brand', () => {
  const html = page(grizzly);
  assert.deepEqual(inspect(grizzly, html).map(r => [r.grams, r.inStock]), [[250, true]]);
  for (const rejected of [
    html.replace('variant-selected', ''),
    html.replace('parentId: "2350",variantName: "250 gr."', 'parentId: "0",variantName: ""') +
      '<div class="variant-list-group"><span data-option-title="250 gr."></span></div>',
    page(grizzly, { title: 'Rocky Mountains Blend - Espresso' }),
    html.replace('data-option-title="250 gr."', 'data-option-title="500 gr."'),
    html.replace('variantName: "250 gr."', 'variantName: "500 gr."'),
    page(grizzly, { brand: 'Espresso Perfetto' }),
    page(grizzly, { title: 'Espresso Toplu Alım 250 g' }),
    page(grizzly, { title: 'Espresso Kahve Kabı 250 g' })
  ]) assert.deepEqual(inspect(grizzly, rejected), []);
});

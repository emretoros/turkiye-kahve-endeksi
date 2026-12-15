import test from 'node:test';
import assert from 'node:assert/strict';
import { extractTicimaxModel, ticimaxRecordsFromModel } from './collectors.mjs';
import { variantKey } from './identity.mjs';
import { coffeePageRecords } from './coffee-pages.mjs';

const artukbey = 'https://www.artukbey.com/ethiopia-filtre-kahve-cekirdegi-250-gr-1241';
const mehmet = 'https://online.mehmetefendi.com/colombia-cekirdek-kahve-250g';
const manifesto = 'https://coffeemanifesto.com/daily-dose-espresso-250-gr';
const parse = (html, url) => coffeePageRecords(html, url, { extractTicimaxModel, ticimaxRecordsFromModel });
const canonical = url => '<link rel="canonical" href="' + url + '">';

function single(url, overrides = {}) {
  const productName = url === artukbey ? 'Ethiopia (Filtre Kahve Çekirdeği) 250 Gr' : 'Colombia Çekirdek Kahve 250 g';
  const product = { id: 36, urunKartiId: 35, aktif: true, stokKodu: 'ART00103025007', stokAdedi: 2, urunSepetFiyatiStr: '₺315,00' };
  const model = { product, products: null, productVariantData: null, productName, totalStockAmount: 2,
    productId: 35, mainVariantId: 36, productActive: true, fiyatGoster: true, stockCode: product.stokKodu,
    productPriceKDVIncluded: 315.000011, productCurrency: 'TRY', ...overrides };
  const ld = { '@type': 'Product', name: productName, sku: product.stokKodu,
    offers: { '@type': 'Offer', url, priceCurrency: 'TRY', price: '315.00', availability: 'https://schema.org/InStock' } };
  return canonical(url) + '<script>var productDetailModel = ' + JSON.stringify(model) + ';</script>'
    + (url === artukbey ? '<script type="application/ld+json">' + JSON.stringify(ld) + '</script>' : '');
}

test('Mehmet Efendi uses the single sellable SKU with tax included and preserves zero stock', () => {
  const [r] = parse(single(mehmet), mehmet);
  assert.deepEqual([variantKey(r).key, r.price, r.grams, r.inStock],
    ['p1:ticimax:online.mehmetefendi.com:35:36', 315, 250, true]);
  const zero = single(mehmet, { totalStockAmount: 0 }).replace('"stokAdedi":2', '"stokAdedi":0');
  assert.equal(parse(zero, mehmet)[0].inStock, false);
});

test('Ticimax refuses a mismatched price, stock, product, currency or ambiguous package', () => {
  for (const overrides of [{ totalStockAmount: 0 }, { productPriceKDVIncluded: 350 }, { productCurrency: 'USD' },
    { mainVariantId: 99 }, { productId: 90 }, { productName: 'Kahve 100 g / 250 g' }, { productName: 'Kahve' },
    { productActive: false }, { productVariantData: [{}] }, { products: [{}] }, { fiyatGoster: false }]) {
    assert.deepEqual(parse(single(mehmet, overrides), mehmet), []);
  }
  assert.deepEqual(parse(single(mehmet), mehmet + '-another'), []);
  assert.deepEqual(parse(single(mehmet), mehmet.replace('online.', '')), []);
});

test('Artukbey matches the historical single-SKU identity only on independent offer agreement', () => {
  const html = single(artukbey);
  const [r] = parse(html, artukbey);
  assert.equal(variantKey(r).key, 'p1:jsonld:artukbey.com:ART00103025007:default');
  for (const bad of [html.replace('InStock', 'OutOfStock'), html.replace('"315.00"', '"410.00"'),
    html.replace('"sku":"ART', '"sku":"XX'), html.replace('"priceCurrency":"TRY"', '"priceCurrency":"EUR"'),
    html.replace('application/ld+json', 'text/plain')]) assert.deepEqual(parse(bad, artukbey), []);
});

function magento() {
  const options = [
    { id: '129', label: 'Çekirdek (Öğütülmemiş)', products: ['319'] },
    { id: '130', label: 'Filtre', products: ['320'] }
  ];
  const spConfig = {
    productId: '327', original_product_id: '327', attributes: { 175: { id: '175', code: 'cm_ogutme', options } },
    index: { 319: { 175: '129' }, 320: { 175: '130' } }, salable: { 175: { 129: ['319'], 130: [] } },
    optionPrices: { 319: { finalPrice: { amount: 460 } }, 320: { finalPrice: { amount: 440 } } },
    sku: { 319: 'PR-CEKIRDEK', 320: 'PR-FILTRE' }
  };
  const data = { '#product_addtocart_form': { configurable: { spConfig } } };
  return canonical(manifesto) + '<meta property="og:title" content="Daily&#x20;Dose&#x20;Espresso&#x20;250&#x20;gr.">'
    + '<meta property="product:price:amount" content="440"><meta property="product:price:currency" content="TRY">'
    + '<div class="product-info-stock-sku"><div class="stock available"></div></div>'
    + '<h1><span>Daily Dose <span>250 gr.</span></span> Espresso</h1><input name="product" value="327">'
    + '<script type="text/x-magento-init">' + JSON.stringify(data) + '</script>';
}

test('Coffee Manifesto reads the actual sale price and stock per grind instead of the starting price', () => {
  const rows = parse(magento(), manifesto);
  assert.deepEqual(rows.map(r => [r.platformVariantId, r.price, r.grams, r.inStock, r.optionSignature]),
    [['319', 460, 250, true, 'cekirdek'], ['320', 440, 250, false, 'filtre']]);
  assert.deepEqual(parse(magento(), manifesto.replace('.com/', '.com/cekirdeklerimiz/')), rows);
});

test('Coffee Manifesto rejects missing, ambiguous or contradictory option evidence', () => {
  const page = magento();
  for (const bad of [page.replace('cm_ogutme', 'size'), page.replace('"175":"129"', '"175":"130"'),
    page.replace('"salable"', '"other"'), page.replace('TRY', 'EUR'), page.replace('250 gr.', '1 kg'),
    page.replace('stock available', 'stock unavailable'),
    page.replace('name="product" value="327"', 'name="product" value="321"'), page + page]) {
    assert.deepEqual(parse(bad, manifesto), []);
  }
});

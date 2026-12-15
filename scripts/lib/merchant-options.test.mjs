import test from 'node:test';
import assert from 'node:assert/strict';
import { collectJsonLdSite, collectShopify, enjekteRecordsFromHtml, htmlMetaRecordsFromPage, ikasRecordsFromHtml } from './collectors.mjs';
import { variantKey } from './identity.mjs';

const flight = value => '<script>self.__next_f.push(' + JSON.stringify([1, 'a:' + JSON.stringify([value]) + '\n']) + ')</script>';
const offer = { '@type': 'Offer', price: 450, priceCurrency: 'TRY', availability: 'https://schema.org/InStock' };
const collect = async (url, offers, html = '') => {
  const product = { '@type': 'Product', sku: '101', name: 'Kahve', offers };
  return collectJsonLdSite(new URL(url).origin, {
    discover: async () => [url],
    loadHtml: async () => html + '<script type="application/ld+json">' + JSON.stringify(product) + '</script>'
  });
};
const values = rows => rows.map(v => [v.grams, v.price, v.inStock]);

test('Coffee Code binds the current slug, SKU and price, independent of the Nuxt variant order', async () => {
  const table = [
    { slug: 1, variants: 2 }, 'gera', [3, 7],
    { sku: 4, weight: 5, priceCents: 6 }, 'EGF-CK-1K', 1000, 189000,
    { sku: 8, weight: 9, priceCents: 10 }, 'EGF-CK-250', 250, 58000
  ];
  const run = (slug = 'gera') => collect('https://coffeecode.com.tr/kahveler/' + slug,
    [{ ...offer, sku: table[8], price: 580 }, { ...offer, sku: table[4], price: 1890 }],
    '<script id="__NUXT_DATA__">' + JSON.stringify(table) + '</script>');
  assert.deepEqual(values(await run()), [[250, 580, true], [1000, 1890, true]]);
  assert.deepEqual((await run('other')).map(row => row.grams), [null, null]);
  table[8] = 'EGF-KP-10';
  table[6] = 112000;
  assert.deepEqual((await run()).map(row => row.grams), [null, null]);
});

test('Parsa uses the selected base package only, without inferring another price from a discount', async () => {
  const coffee = { id: 66, kod: '101', aktif: true, varyasyonlar: [
    { kahve_id: 66, gramaj: '250g', aktif: true, stok: 19, ek_fiyat_tl: '0.00' },
    { kahve_id: 66, gramaj: '1000g', aktif: true, stok: 0, ek_fiyat_tl: '1200.00' }
  ] };
  const run = selected => collect('https://parsacoffeeroasters.com/tr/kahve/101', offer,
    '<button class="chip on">' + selected + '</button>' + flight({ kahveBaslangic: coffee }));
  const rows = await run('250g');
  assert.deepEqual(values(rows), [[250, 450, true]]);
  assert.equal(variantKey(rows[0]).key, 'p1:jsonld:parsacoffeeroasters.com:101:default');
  assert.equal((await run('1000g'))[0].grams, null);
  coffee.varyasyonlar[0].stok = 0;
  assert.equal((await run('250g'))[0].grams, null);
  coffee.kod = '102';
  coffee.varyasyonlar[0].stok = 1;
  assert.equal((await run('250g'))[0].grams, null);
});

test('Roasterlab uses the offered quantity, never the 1 kg price reference', async () => {
  const spec = { '@type': 'UnitPriceSpecification', price: '450.00', priceCurrency: 'TRY',
    referenceQuantity: { '@type': 'QuantitativeValue', value: 250, unitCode: 'GRM', valueReference: { value: 1, unitCode: 'KGM' } } };
  const run = () => collect('https://roasterlab.com.tr/urun/turk-kahvesi', { ...offer, priceSpecification: spec });
  assert.equal((await run())[0].grams, 250);
  spec.price = 1800;
  assert.equal((await run())[0].grams, null);
  spec.price = 450;
  spec.referenceQuantity.unitCode = 'MLT';
  assert.equal((await run())[0].grams, null);
});

test('Homestead reads the named grams axis in either position, never a shipping estimate', async t => {
  const products = [['Grams', 'Grind size'], ['Grind size', 'Grams'], ['Count', 'Grind size']].map((options, index) => {
    const [option1, option2] = index === 1 ? ['V60', '500'] : ['250', 'V60'];
    return { id: index + 1, title: 'Blend', handle: 'blend-' + index, product_type: 'coffee',
      options: options.map((name, i) => ({ name, position: i + 1 })),
      variants: [{ id: 10 + index, title: option1 + ' / ' + option2, option1, option2, grams: 790, price: 550, available: true }] };
  });
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ products })));
  assert.deepEqual((await collectShopify('https://homestead.coffee')).map(row => row.grams), [250, 500, null]);
  assert.deepEqual((await collectShopify('https://example.org')).map(row => row.grams), [790, 790, 790]);
});

const ikasPage = (description, variant) => {
  const product = { id: 'p1', name: 'Colombia', description, variants: [{ id: 'v1', ...variant }] };
  return '<script id="__NEXT_DATA__">' + JSON.stringify({ props: { product } }) + '</script>';
};

test('MOC requires one explicit net weight on the main product and preserves per-grind stock', () => {
  const run = description => ikasRecordsFromHtml(ikasPage(description, {
    variantValues: [{ name: 'Aeropress' }], stocks: [{ stockCount: 0 }], prices: [{ sellPrice: 750 }]
  }), 'https://moc.com.tr/colombia');
  assert.deepEqual(values(run('<p>Ürün&nbsp;250 gr olarak gelir.</p>')), [[250, 750, false]]);
  assert.equal(run('Demleme için 70 g kahve.')[0].grams, null);
  assert.equal(run('Ürün 250 gr olarak gelir. Ürün 1 kg olarak gelir.')[0].grams, null);
});

test('Twentysix checks the discount and list price of the exact variant', () => {
  const price = { sellPrice: 600, discountPrice: 550, currencyCode: 'TRY' };
  const run = (host = 'twentysixcoffeeworks.com') => ikasRecordsFromHtml(ikasPage('', {
    variantValues: [{ name: '200 Gr' }], stocks: [{ stockCount: 10 }], prices: [price]
  }), 'https://' + host + '/guatemala-huehuetenango');
  assert.deepEqual(values(run()), [[200, 550, true]]);
  assert.equal(run()[0].listPrice, 600);
  assert.equal(run('example.org')[0].price, 600);
  price.discountPrice = 700;
  assert.equal(run()[0].price, null);
  price.discountPrice = null;
  assert.equal(run()[0].price, 600);
  price.currencyCode = 'USD';
  assert.equal(run()[0].price, null);
});

test('Fuga preserves the existing key and binds each price to its own quantity and stock', () => {
  const product = { slug: 'mogiana', grams: [{ gram: '250g', price: 470, stock: 8 }, { gram: '1kg', price: 1880, stock: 0 }] };
  const meta = '<meta property="og:title" content="Çekirdek Kahve"><meta property="product:price:amount" content="470">';
  const run = () => htmlMetaRecordsFromPage(meta + flight({ product }), 'https://fugacoffee.co/tr/urun/mogiana');
  assert.deepEqual(values(run()), [[250, 470, true], [1000, 1880, false]]);
  assert.equal(variantKey(run()[0]).key, 'p2:fugacoffee.co/tr/urun/mogiana#250/cekirdek');
  product.grams[0].stock = null;
  assert.equal(run()[0].inStock, null);
  product.grams[0].price = 360;
  assert.deepEqual(values(run()), [[250, 470, null]]);
  product.slug = 'recommendation';
  assert.equal(run()[0].inStock, null);
});

test('Probador reads numeric stock from each price card and ignores the static hidden warning', () => {
  const run = (tag, incomplete = false) => enjekteRecordsFromHtml('<div class="products-lists"><a class="image" href="/sample"><div class="name">Kahve</div></a>'
    + '<div class="variantprices variantprices22"><div class="variantprice active" id="variantprice10" ' + tag + '>'
    + (incomplete ? '</div>' : '<div class="price"><span>745.</span><samp>00</samp></div></div>')
    + '<div class="variantprice" id="variantprice11" data-stock="0"><div class="price"><span>2850.</span><samp>00</samp></div></div>'
    + '<option value="11">1kg Öğütülmemiş</option><option value="10">250gr Öğütülmemiş</option>', 'https://probadorcolectiva.com/kahve');
  assert.deepEqual(values(run('data-stock="9" data-stock="STOKTA YOK"')), [[1000, 2850, false], [250, 745, true]]);
  assert.equal(run('data-stock="9" data-stock="0"')[1].inStock, null);
  assert.equal(run('')[1].inStock, null);
  assert.deepEqual(values(run('data-stock="9"', true)), [[1000, 2850, false]]);
});

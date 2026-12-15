import assert from 'node:assert/strict';
import test from 'node:test';
import { collectShopierCoffee, isShopierCoffeeCatalog } from './shopier-coffee.mjs';
import { variantKey } from './identity.mjs';

const site = 'https://www.shopier.com';
const itemUrl = seller => site + '/' + seller + '/1234567';
const script = data => '<script>let {shop: $shop} = ' + JSON.stringify(data) + ';\n</script>';
const card = (url, id = '1234567') => '<a href="' + url + '" data-back-id="' + id + '"></a>';
function home(seller, extra = {}) {
  const shop = { username: seller, is_shop_in_vacation: false, is_shop_visible: 1, show_basket: true, ...extra };
  return script({ page: 'store', shop: { username: seller } })
    + '<script>$shop = Object.assign({},$shop,' + JSON.stringify(shop) + ')\n</script>'
    + card(itemUrl(seller));
}
function product(seller, extra = {}) {
  const p = {
    absolute_link: site + '/1234567', name: 'Colombia El Rincon 250 gr', stock: 30,
    price: { price_code: 'TL', masterpass_amount: 50000 }, variations: null, variation_details: [],
    labels: { digital_product: {enabled: false}, out_of_stock: {enabled: false}, automatic_discount: {enabled: false} },
    ...extra
  };
  const meta = {
    'og:type': 'product', 'og:title': p.name, 'og:url': p.absolute_link, sku: '1234567',
    'og:availability': 'instock', 'product:price:amount': '500', 'product:price:currency': 'TRY'
  };
  return Object.entries(meta).map(([k,v]) => '<meta property="' + k + '" content="' + v + '"/>').join('')
    + script({ page: 'product', shop: {username: seller}, language: {shop_in_vacation_message: null}, product: p });
}

async function run(seller, html, store = home(seller)) {
  const origin = site + '/' + seller;
  return collectShopierCoffee(origin, { loadHtml: async url => url === origin ? store : html });
}

test('FUA verifies the actual seller, fixed pack and price against product metadata', async () => {
  const seller = 'fuacoffee';
  const [row] = await run(seller, product(seller));
  assert.deepEqual([row.url, row.grams, row.price, row.inStock], [itemUrl(seller), 250, 500, true]);
  assert.equal(variantKey(row).key, 'p1:shopier:shopier.com:fuacoffee:1234567:default');
  for (const wrong of [
    product('Coffeeizim'), product(seller, {stock: 0}), product(seller, {absolute_link: site + '/7'}),
    product(seller, {name: 'Colombia 250 g / 1 kg'}), product(seller, {name: 'Kahve Eğitimi 250 g'}),
    product(seller, {name: 'Espresso Fincanı 250 g'}), product(seller, {name: 'Colombia'}),
    product(seller).replace('TRY', 'USD'), product(seller).replace('50000', '55000'),
    product(seller).replace('instock', 'outofstock'), product(seller).replace('vacation_message":null', 'vacation_message":"Kapalı"')
  ]) assert.deepEqual(await run(seller, wrong), []);
});

test('Coffeeizim verifies each grind independently and rejects an unpriced second dimension', async () => {
  const seller = 'Coffeeizim';
  const choices = {
    variation_1_name: 'Öğütülme Türü',
    variation_1: [{ id: 7, name: 'Çekirdek Kahve', stock: 3 }, { id: 8, name: 'Metal Filtre', stock: 0 }]
  };
  const read = variations => run(seller, product(seller, {name: 'HONDURAS | Comfort {250 GR.}', variations}));
  const rows = await read(choices);
  assert.deepEqual(rows.map(r => [r.platformVariantId, r.grams, r.inStock]), [['7',250,true],['8',250,false]]);
  assert.deepEqual(await read({ ...choices, variation_2: [] }), []);
  assert.deepEqual(await read({ ...choices, variation_1_name: 'Gramaj' }), []);
  choices.variation_1[1].id = 7;
  assert.deepEqual(await read(choices), []);
});

test('only active authorized shops and their exact product cards are read', async () => {
  const seller = 'Coffeeizim', origin = site + '/' + seller;
  for (const url of [site + '/44250182', site + '/Other', origin + '?x=1', origin + '/test']) {
    assert.equal(isShopierCoffeeCatalog(url), false);
    assert.deepEqual(await collectShopierCoffee(url, {loadHtml: () => assert.fail('unexpected request')}), []);
  }
  for (const store of [home('fuacoffee'), home(seller, { is_shop_in_vacation: true }), home(seller, {show_basket: false})]) {
    assert.deepEqual(await run(seller, product(seller), store), []);
  }
  const store = home(seller, {show_load_more: true}) + card(itemUrl(seller)) + card(itemUrl('fuacoffee'))
    + card('https://elsewhere.example/Coffeeizim/1234567') + card(origin + '/1234567?redirect=1');
  const calls = [], diagnostics = {};
  await collectShopierCoffee(origin, { diagnostics, loadHtml: async url => {
    calls.push(url);
    return url === origin ? store : product(seller);
  }});
  assert.deepEqual(calls, [origin, itemUrl(seller)]);
  assert.equal(diagnostics.truncated, true);
});

test('additional public links are deduplicated, rechecked by seller and never imply a complete listing', async () => {
  const seller = 'Coffeeizim', origin = site + '/' + seller;
  const store = home(seller, {show_load_more: true, default_product_count: 2})
    + card(origin + '/49652109', '49652109');
  const calls = [], diagnostics = {};
  const records = await collectShopierCoffee(origin, { diagnostics, loadHtml: async url => {
    calls.push(url);
    if (url === origin) return store;
    const id = url.split('/').at(-1);
    return product(id === '49651919' ? seller : 'fuacoffee').replaceAll('1234567', id);
  }});
  assert.equal(calls.length, new Set(calls).size);
  assert.deepEqual(records.map(r => r.platformProductId), ['Coffeeizim:49651919']);
  assert.equal(diagnostics.truncated, true);
});

test('access denied stops the scoped product scan', async () => {
  const seller = 'fuacoffee', origin = site + '/' + seller;
  const store = home(seller) + card(origin + '/9999999', '9999999');
  const calls = [];
  await assert.rejects(collectShopierCoffee(origin, { loadHtml: async url => {
    calls.push(url);
    if (url === origin) return store;
    throw Object.assign(new Error('denied'), {status: 403});
  }}), /denied/);
  assert.deepEqual(calls, [origin, itemUrl(seller)]);
});

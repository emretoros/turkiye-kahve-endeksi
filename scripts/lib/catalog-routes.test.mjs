import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildBusinessList } from './roster.mjs';
import { collectSite, wixRecordsFromProducts } from './collectors.mjs';

const origin = 'https://www.lagetomcoffee.com';
const locations = urls => urls.map(url => '<loc>' + url + '</loc>').join('');
const selection = (id, value) => ({ id, value, description: value, key: value });
function product(title = 'Miktar') {
  return {
    id: 'lagom', urlPart: 'lagom', name: 'Lagom Filter Blend', isVisible: true,
    currency: 'TRY', price: 450, isInStock: true,
    options: [{ title, key: title, selections: [selection(11, '200 gr'), selection(12, '1 kg')] }],
    productItems: [
      { id: 'a', isVisible: true, price: 450, optionsSelections: [11], inventory: { status: 'out_of_stock' } },
      { id: 'b', isVisible: true, price: 1460, optionsSelections: [12], inventory: { status: 'in_stock' } }
    ]
  };
}
const wix = p => '<script id="wix-warmup-data">' + JSON.stringify({ p }) + '</script>';

function offline(t, pages) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    const body = pages[url];
    return typeof body === 'string' ? new Response(body) : new Response('', { status: body ?? 404 });
  });
  return calls;
}

test('Wix amount selectors bind only to explicit visible package IDs and their own inventory', () => {
  for (const [site, title] of [[origin, 'Miktar'], ['https://www.oldschooltr.com', 'MİKTAR']]) {
    const p = product(title);
    const rows = () => wixRecordsFromProducts([p], site);
    assert.deepEqual(rows().map(r => [r.platformVariantId, r.grams, r.price, r.inStock]),
      [['a', 200, 450, false], ['b', 1000, 1460, true]]);
    p.productItems[0].isVisible = false;
    assert.deepEqual(rows().map(r => r.grams), [1000]);
    p.productItems[1].inventory = {};
    assert.equal(rows()[0].inStock, null);
    p.productItems[1].optionsSelections = [11, 12];
    assert.deepEqual(rows(), []);
  }
  assert.deepEqual(wixRecordsFromProducts([product()], 'https://unrelated.example'), []);
});

test('Wix never converts counts, contradictory weights or repeated option IDs into new prices', () => {
  for (const change of [
    p => { p.options[0].selections[1] = selection(12, '2 adet'); },
    p => { p.options[0].selections[0].description = '500 g'; },
    p => { p.options[0].selections[0].id = 12; },
    p => p.options.push({ title: 'Öğütüm', selections: [selection(11, 'Filtre')] }),
    p => { p.currency = 'USD'; },
    p => { p.isVisible = false; },
    p => { p.productItems = []; }
  ]) {
    const p = product();
    change(p);
    assert.deepEqual(wixRecordsFromProducts([p], origin), []);
  }
});

test('published Wix sitemap takes precedence over the previous one-price JSON-LD source', async t => {
  const index = origin + '/sitemap.xml';
  const child = origin + '/store-products-sitemap.xml';
  const url = origin + '/product-page/lagom';
  const other = origin + '/product-page/other';
  const calls = offline(t, {
    [origin]: 'home',
    [index]: locations([child, origin + '/pages-sitemap.xml', 'https://other.example/store-products-sitemap.xml']),
    [child]: locations([url, url, other, url + '?ref=1', 'https://other.example/product-page/lagom']),
    [url]: wix(product()), [other]: wix(product())
  });
  const result = await collectSite(origin, { preferredPlatform: 'jsonld' });
  assert.deepEqual(calls, [origin, index, child, url, other]);
  assert.equal(result.error, null);
  assert.deepEqual(result.records.map(r => r.grams), [200, 1000]);
});

test('a refused product map stops the new retail route without probing other platforms', async t => {
  const site = 'https://sezycoffee.com';
  const map = site + '/sitemap.xml', child = site + '/product-sitemap.xml';
  const calls = offline(t, { [site]: 'home', [map]: locations([child]), [child]: 403 });
  const result = await collectSite(site, { preferredPlatform: 'woocommerce' });
  assert.deepEqual(calls, [site, map, child]);
  assert.equal(result.diagnostics.accessDenied, true);
  assert.equal(result.partial, true);
  assert.equal(result.records.length, 0);
});

test('new storefronts attach to the original sellers and only the known Roasterlab alias is merged', () => {
  const manual = JSON.parse(readFileSync(new URL('../../data/manual_roasters.json', import.meta.url), 'utf8'));
  const shops = new Map([
    ['Old School Roastery', 'https://www.oldschooltr.com'], ['ROR Cafe & Roastery', 'https://www.rorcafe.com.tr'],
    ['Twentysix Coffee', 'https://twentysixcoffeeworks.com'], ['Whole Bean Coffee', 'https://wholebeancoffee.co']
  ]);
  const rows = [...shops.keys()].map(business => ({business, city: 'Original'}));
  const address = 'https://roasterlab.com.tr/';
  rows.push({ business: 'Roasterlab', url: address }, { business: 'RoasterLab', url: address });
  const businesses = buildBusinessList(rows, manual.filter(b => shops.has(b.business)));
  assert.equal(businesses.length, 5);
  for (const [name, url] of shops) {
    const b = businesses.find(r => r.business === name);
    assert.equal(b.city, 'Original');
    assert.equal(b.website, url);
  }
  assert.equal(buildBusinessList([{ business: 'RoasterLab', url: 'https://unrelated.example' }])[0].business, 'RoasterLab');
});

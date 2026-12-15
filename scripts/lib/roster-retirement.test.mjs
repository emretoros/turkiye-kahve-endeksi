import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildBusinessList } from './roster.mjs';
import { openStore } from './store.mjs';
import { collectSite } from './collectors.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-test-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const write = (name, obj) => fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(obj));
  const reserved = Array.from({length: 9}, (_, i) => ({id: i+1, name: 'Shop ' + i, slug: 'shop-' + i}));
  const roasters = reserved.map(r => ({...r, dataStatus: 'no_website'}));
  roasters[0].website = 'https://example.org';
  roasters[1].instagram = 'example';
  roasters[2].platform = 'shopify';
  roasters[3].dataStatus = 'partial';
  roasters[4].name = 'New shop';
  roasters[5].slug = 'new-slug';
  roasters[6].id = 10;
  write('retired_roasters', reserved);
  write('roasters', roasters);
  write('products', [{id: 1, roasterId: 8, identityKey: 'product'}]);
  write('variants', [{id: 1, productId: 1, identityKey: 'variant', lastPrice: 200}]);
  return dir;
}

test('only an exact, addressless, product-free placeholder leaves the active store', t => {
  const dir = fixture(t);
  const log = path.join(dir, 'price_observations.ndjson');
  const line = '{"variantId":1,"price":200}\n';
  fs.writeFileSync(log, line);
  const store = openStore(dir);
  assert.deepEqual(store.roasters.map(r=>r.id), [1,2,3,4,5,6,10,8]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'roasters.json'))).length, 9);
  store.save();
  const reopened = openStore(dir);
  assert.deepEqual(reopened.stats(), {roasters: 8, products: 1, variants: 1});
  assert.equal(reopened.variants[0].lastPrice, 200);
  assert.equal(fs.readFileSync(log,'utf8'), line);
});

test('an unrelated business cannot take a retired ID, the original shop can return with its address', t => {
  const dir = fixture(t);
  fs.writeFileSync(path.join(dir,'roasters.json'), '[]');
  const store = openStore(dir);
  assert.equal(store.upsertRoaster({business:'Other shop'}).id, 10);
  const entry = {business:'Shop 8', website:'https://example.org'};
  assert.equal(store.upsertRoaster(entry).id, 9);
  store.save();
  assert.equal(openStore(dir).upsertRoaster(entry).id, 9);
});

test('only approved matching merchant and shop links enable Shopier collection', () => {
  const coffee = 'https://www.shopier.com/Coffeeizim';
  const fua = 'https://www.shopier.com/fuacoffee';
  function tracked(business, website, catalogUrl) {
    return Boolean(buildBusinessList([], [{business, website, catalogUrl}])[0].trackingOnly);
  }
  assert.equal(tracked('FUA Coffee', fua, fua), false);
  assert.equal(tracked('Coffeeizim Coffee Roastery', coffee, coffee), false);
  assert.equal(tracked('FUA Coffee', coffee, coffee), true);
  assert.equal(tracked('Unknown', 'https://example.org', coffee), true);
  assert.equal(tracked('FUA Coffee', fua), true);
  assert.equal(tracked('Backfield Roasting Co.', 'https://www.shopier.com/BackfieldRoastingCo'), true);
});

test('seller-specific collectors stop on access denial without trying another catalog', async t => {
  const urls = ['https://www.shopier.com/fuacoffee','https://octagonroastery.com',
    'https://shop.thewhirl.com.tr/alisveris'];
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(String(url));
    return new Response('', {status: 403});
  });
  for (const url of urls) {
    const result = await collectSite(url);
    assert.deepEqual(result.records, []);
    assert.equal(result.diagnostics.accessDenied, true);
    assert.equal(result.partial, true);
  }
  assert.deepEqual(calls, [urls[0], urls[1]+'/api/stocks.php?per_page=40&page=1', urls[2]]);
});

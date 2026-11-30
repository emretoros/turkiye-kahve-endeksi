import assert from 'node:assert/strict';
import test from 'node:test';
import { collectWoo } from './collectors.mjs';

async function fixture(t, batchResponse, count = 8) {
  const ids = Array.from({ length: count }, (_, i) => i + 101);
  const product = { id: 20, type: 'variable', name: 'Filtre Kahve', permalink: 'https://example.org/filtre',
    variations: ids.map(id => ({ id, attributes: [{ name: 'Gramaj', value: '250' }] })) };
  const offers = ids.map(id => ({ id, parent: 20, variation: '250 g', prices: { price: String(id * 100), currency_minor_unit: 2 } }));
  const calls = [];
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    calls.push(url);
    if (url.searchParams.has('page')) return Response.json([product]);
    if (url.searchParams.has('include')) return batchResponse(offers, url);
    return Response.json(offers.find(v => String(v.id) === url.pathname.split('/').pop()));
  });
  const diagnostics = { attemptedPages: 0, failedPages: 0, errors: [] };
  const rows = await collectWoo('https://example.org', { diagnostics });
  return { rows, diagnostics, calls };
}

test('bulk variations match parent and ID regardless of response order; omissions count against coverage', async t => {
  const { rows, diagnostics, calls } = await fixture(t, (offers, url) => {
    assert.equal(url.searchParams.get('type'), 'variation');
    assert.equal(url.searchParams.get('include'), offers.map(v => v.id).join(','));
    return Response.json([{ ...offers[1], parent: 50 }, ...offers.slice(2).reverse()]);
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(rows.map(v => [v.platformVariantId, v.price, v.grams]), [103,104,105,106,107,108].map(id => [String(id), id, 250]));
  assert.equal(diagnostics.attemptedPages, 9);
  assert.equal(diagnostics.failedPages, 2);
});

test('unsupported batch query uses published single variation endpoint', async t => {
  const { rows, diagnostics, calls } = await fixture(t, () => new Response(null, { status: 400 }));
  assert.equal(calls.length, 10);
  assert.equal(rows.length, 8);
  assert.equal(diagnostics.failedPages, 0);
});

test('a denied batch stops requests and records all missing variations', async t => {
  const { rows, diagnostics, calls } = await fixture(t, () => new Response(null, { status: 403 }), 60);
  assert.equal(calls.length, 2);
  assert.equal(rows.length, 0);
  assert.equal(diagnostics.failedPages, 60);
  assert.equal(diagnostics.errors[0].status, 403);
});

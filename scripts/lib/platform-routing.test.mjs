import assert from 'node:assert/strict';
import test from 'node:test';
import { collectSite, lastSuccessfulCollectorHints } from './collectors.mjs';

const wooPath = '/wp-json/wc/store/v1/products?per_page=100&page=1';
const shopifyPath = '/products.json?limit=250&page=1';
const coffeeUrl = '/products/filtre-kahve';

function stubStore(t, origin, routes) {
  const calls = [];
  const actualFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, origin);
    const endpoint = parsed.pathname + parsed.search;
    calls.push(endpoint);
    const route = routes[endpoint];
    const value = typeof route === 'function' ? route() : route;
    if (typeof value === 'number') return new Response(null, { status: value, statusText: value === 403 ? 'Forbidden' : '' });
    if (value === undefined) return new Response(null, { status: 404 });
    if (typeof value === 'string') return new Response(value);
    return Response.json(value);
  };
  t.after(() => { globalThis.fetch = actualFetch; });
  return calls;
}

function wooCoffee(origin) {
  return { id: 1, name: 'Filtre Kahve 250 g', type: 'simple', permalink: origin + coffeeUrl,
    prices: { price: '45000', currency_minor_unit: 2, currency_code: 'TRY' }, is_in_stock: true };
}

test('the latest successful report supplies a hint only for the same business and exact collection URL', () => {
  const site = 'https://route-hints.example';
  const result = (platform, fields = {}) => ({ business: 'A', website: site, platform, rows: 10, ...fields });
  const preferred = lastSuccessfulCollectorHints([
    { results: [result('woocommerce', { rows: 0, error: '403 Forbidden' }),
      result('shopify', { collectionUrl: site + '/separate-catalog', acceptedRows: 0 })] },
    { results: [result('woocommerce', { acceptedRows: 8 })] },
    { results: [result('jsonld')] },
  ]);
  assert.equal(preferred('A', site + '/'), 'woocommerce');
  assert.equal(preferred('A', site + '/separate-catalog'), null);
  assert.equal(preferred('B', site), null);
  assert.equal(preferred('A', site + '/?changed=1'), null);
  assert.equal(preferred('B', site, { collectionUrl: site, platform: 'shopify' }), 'shopify');
});

test('a verified catalog route supplies a fallback only for its exact URL', () => {
  const origin = 'https://verified-store.example';
  const current = 'https://www.verified-store.example/coffee?brand=beans';
  const verified = { collectionUrl: current, platform: 'wix' };
  const preferred = lastSuccessfulCollectorHints([
    { results: [{ business: 'A', collectionUrl: current, platform: 'jsonld', rows: 10 },
      { business: 'B', collectionUrl: origin + '/coffee?brand=beans', platform: 'html-meta', rows: 10 }] }
  ]);
  assert.equal(preferred('A', current, null, verified), 'jsonld');
  assert.equal(preferred('B', current, null, verified), 'wix');
  assert.equal(preferred('B', current, { collectionUrl: current, platform: 'woocommerce' }, verified), 'woocommerce');
  assert.equal(preferred('B', current), null);
  assert.equal(preferred('B', current + '&other=true', null, verified), null);
  assert.equal(preferred('B', current.replace('/coffee', '/other'), null, verified), null);
  assert.equal(preferred('B', current.replace('www.verified', 'catalog.verified'), null, verified), null);
});

test('known WooCommerce requests the public Store API directly', async (t) => {
  const site = 'https://known-woo.example';
  const calls = stubStore(t, site, { [wooPath]: [wooCoffee(site)] });
  const result = await collectSite(site, { preferredPlatform: 'woocommerce' });
  assert.equal(result.platform, 'woocommerce');
  assert.equal(result.records[0].price, 450);
  assert.deepEqual(calls, [wooPath]);
});

test('a known Store API retries a first-page connection timeout and counts the catalog once', async (t) => {
  const site = 'https://interrupted-woo.example';
  let first = true;
  const calls = stubStore(t, site, {
    [wooPath]: () => {
      if (!first) return [wooCoffee(site)];
      first = false;
      throw new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });
    }
  });
  const result = await collectSite(site, { preferredPlatform: 'woocommerce' });
  assert.deepEqual(calls, [wooPath, wooPath]);
  assert.deepEqual(result.records.map(r => [r.grams, r.price]), [[250, 450]]);
  assert.equal(result.diagnostics.attemptedPages, 1);
  assert.equal(result.partial, false);
  assert.equal(result.error, null);
});

test('a known Shopify listing stops after one retry during a persistent outage', async (t) => {
  const site = 'https://interrupted-shopify.example';
  const calls = stubStore(t, site, { [shopifyPath]: 503 });
  const result = await collectSite(site, { preferredPlatform: 'shopify' });
  assert.deepEqual(calls, [shopifyPath, shopifyPath]);
  assert.match(result.error, /503/);
  assert.deepEqual(result.records, []);
});

test('unconfirmed platform probes do not retry a transient failure', async (t) => {
  const site = 'https://probe-woo.example';
  const calls = stubStore(t, site, { [shopifyPath]: 503, [wooPath]: [wooCoffee(site)] });
  const result = await collectSite(site);
  assert.deepEqual(calls, [shopifyPath, wooPath]);
  assert.equal(result.platform, 'woocommerce');
});

test('403 from the known Store API ends the collection without other adapter probes', async (t) => {
  const site = 'https://denied-woo.example';
  const calls = stubStore(t, site, { [wooPath]: 403 });
  const result = await collectSite(site, { preferredPlatform: 'woocommerce' });
  assert.deepEqual(calls, [wooPath]);
  assert.equal(result.platform, 'woocommerce');
  assert.equal(result.diagnostics.accessDenied, true);
  assert.deepEqual(result.diagnostics.probes.map(({ platform, status }) => [platform, status]), [['woocommerce', 403]]);
  assert.equal(result.records.length, 0);
});

test('404 from a former platform allows detection without trying that endpoint again', async (t) => {
  const site = 'https://migrated-store.example';
  const calls = stubStore(t, site, {
    [wooPath]: 404,
    [shopifyPath]: { products: [{ id: 1, title: 'Filtre Kahve 250 g', handle: 'filtre-kahve',
      variants: [{ id: 2, price: '450.00', available: true }] }] }
  });
  const result = await collectSite(site, { preferredPlatform: 'woocommerce' });
  assert.equal(result.platform, 'shopify');
  assert.deepEqual(calls, [wooPath, shopifyPath]);
});

test('a denied unrelated probe is not evidence that an unknown platform Store API is inaccessible', async (t) => {
  const site = 'https://unknown-woo.example';
  const calls = stubStore(t, site, { [shopifyPath]: 403, [wooPath]: [wooCoffee(site)] });
  const result = await collectSite(site);
  assert.deepEqual(calls, [shopifyPath, wooPath]);
  assert.equal(result.platform, 'woocommerce');
  assert.equal(result.records.length, 1);
});

test('HTML metadata may be read from the already fetched JSON-LD pages', async (t) => {
  const site = 'https://shared-html.example';
  const calls = stubStore(t, site, {
    '/': '<html></html>', '/sitemap.xml': `<urlset><url><loc>${site}${coffeeUrl}</loc></url></urlset>`,
    [coffeeUrl]: '<html><meta property="og:title" content="Filtre Kahve 250 g"><meta property="product:price:amount" content="450"></html>'
  });
  const result = await collectSite(site, { preferredPlatform: 'jsonld' });
  assert.equal(result.platform, 'html-meta');
  assert.equal(result.records[0].price, 450);
  assert.deepEqual(calls, ['/', '/sitemap.xml', coffeeUrl]);
  assert.deepEqual(result.diagnostics.probes.map(({ platform }) => platform), ['jsonld', 'html-meta']);
});

test('a denied known storefront does not crawl sitemap URLs', async (t) => {
  const site = 'https://denied-html.example';
  const calls = stubStore(t, site, { '/': 403 });
  const result = await collectSite(site, { preferredPlatform: 'jsonld' });
  assert.equal(result.diagnostics.accessDenied, true);
  assert.deepEqual(calls, ['/']);
});

test('an expired certificate ends HTML collection with an explicit error and no other probes', async t => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async url => {
    calls.push(url);
    throw new TypeError('fetch failed', { cause: { code: 'CERT_HAS_EXPIRED' } });
  };
  t.after(() => { globalThis.fetch = original; });
  const site = 'https://expired-store.example';
  const result = await collectSite(site, { preferredPlatform: 'html-meta' });
  assert.deepEqual(calls, [site]);
  assert.match(result.error, /CERT_HAS_EXPIRED/);
  assert.equal(result.diagnostics.accessDenied, false);
  assert.deepEqual(result.records, []);
});

test('an HTML cache budget omits old bodies without requesting their URLs again', async (t) => {
  const site = 'https://bounded-html.example';
  const calls = stubStore(t, site, {
    '/': '<html></html>', '/sitemap.xml': `<urlset><url><loc>${site}${coffeeUrl}</loc></url></urlset>`,
    [coffeeUrl]: '<html><meta property="og:title" content="Filtre Kahve 250 g"><meta property="product:price:amount" content="450"></html>'
  });
  const result = await collectSite(site, { preferredPlatform: 'jsonld', htmlCacheByteLimit: 64 });
  assert.equal(result.records.length, 0);
  assert.equal(result.partial, true);
  assert.equal(calls.filter((url) => url === coffeeUrl).length, 1);
  assert.equal(calls.filter((url) => url === '/sitemap.xml').length, 1);
  assert.ok(result.diagnostics.errors.some((issue) => issue.error.includes('bellek sınırında tutulmadı')));
});

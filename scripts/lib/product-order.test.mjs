import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../../public/app.js', import.meta.url), 'utf8');
const recommender = await readFile(new URL('../../public/recommender.js', import.meta.url), 'utf8');
const row = (id, business, prices, extra = {}) => ({
  id, variantId: id, business, product: `Coffee ${id}`, origin: 'Kenya', grams: 250,
  price: prices.at(-1), previousPrice: prices.at(-2) ?? null,
  priceVerifiedAt: '2026-10-03', priceStale: false,
  stock: 'Stokta', stockVerifiedAt: '2026-10-03', stockStale: false, productType: 'Tek köken',
  url: `https://example.com/${id}`, catalogStatus: 'Ürün kaydı', prices, ...extra
});

async function application(products, extraHistory = {}, seed = 123, now = '2026-10-03T12:00:00Z') {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value: id === 'sort' ? 'business' : id === 'availability' ? 'current' : '', innerHTML: '', textContent: '', handlers: {},
      addEventListener(type, handler) { this.handlers[type] = handler; },
      insertAdjacentHTML() {},
    });
    return elements.get(id);
  }
  const history = Object.fromEntries(products.map(product => [product.variantId,
    product.prices.map((price, i) => [`2026-09-${String(i + 1).padStart(2, '0')}`, price])
  ]));
  const data = {
    '/data/products.json': products,
    '/data/metadata.json': {
      checkedAt: '2026-10-03', businesses: 3, namedProducts: products.length, origins: 1,
      priceComparisonFrom: '2026-10-02', priceComparisonCheckedAt: '2026-10-03',
      priceComparedRows: products.length, priceComparedBusinesses: 3,
    },
    '/data/price_history.json': { ...history, ...extraHistory },
    '/origin-guides.json': {},
  };
  const randomMath = Object.create(Math);
  randomMath.random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const context = vm.createContext({
    Math: randomMath,
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } },
    document: { body: { dataset: { base: '/' } }, getElementById: element, addEventListener() {} },
    fetch: async url => ({ json: async () => data[url] }),
  });
  vm.runInContext(recommender, context);
  vm.runInContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(!element('product-rows').innerHTML.includes('Veri yüklenemedi'));
  return {
    element,
    change(id, value) { element(id).value = value; element(id).handlers[id === 'search' || id.startsWith('max-') ? 'input' : 'change'](); },
    evaluate(expression) { return vm.runInContext(expression, context); },
    ids() { return Array.from(vm.runInContext('filtered.map(row => row.id)', context)); },
  };
}

test('varsayılan görünüm bugün stokta ve fiyatı doğrulanmış satırlardan oluşur', async () => {
  const app = await application([
    row(1, 'A', [5]), row(2, 'B', [3], { stock: 'Tükendi' }),
    row(3, 'C', [5], { stockStale: true }), row(4, 'D', [5], { stockVerifiedAt: '2026-10-02' }),
    row(5, 'E', [null]), row(6, 'F', [3], { stock: 'Belirsiz' }),
    row(7, 'G', [4], { priceStale: true }),
  ]);
  assert.deepEqual(app.ids(), [1]);
  app.change('availability', 'priced');
  assert.deepEqual(app.ids(), [1, 2, 3, 4, 6]);
  app.change('availability', 'unknown');
  assert.deepEqual(app.ids(), [3, 4, 6]);
  app.change('availability', 'sold');
  assert.deepEqual(app.ids(), [2]);
  app.change('availability', 'all');
  assert.equal(app.ids().length, 7);
  app.element('clear').handlers.click();
  assert.deepEqual(app.ids(), [1]);
});

test('100 g başına sıralama ile iki üst sınır paket fiyatını karıştırmaz', async () => {
  const app = await application([
    row(1, 'A', [300], { grams: 250 }), row(2, 'B', [400], { grams: 500 }),
    row(3, 'C', [700], { grams: 1000 }), row(4, 'D', [50], { grams: null }),
  ]);
  app.change('sort', 'unit-asc');
  assert.deepEqual(app.ids(), [3, 2, 1, 4]);
  app.change('sort', 'unit-desc');
  assert.deepEqual(app.ids(), [1, 2, 3, 4]);
  app.change('max-unit', '80');
  app.change('max-price', '400');
  app.change('weight-range', 'eq500');
  assert.deepEqual(app.ids(), [2]);
  app.change('max-price', '399.99');
  assert.deepEqual(app.ids(), []);
});

test('arama Türkçe etiketleri ve ayrı sözcükleri ürün türüyle birlikte bulur', async () => {
  const app = await application([
    row(1, 'İÇİM', [10], { product: 'Çekirdek', productType: 'Harman' }),
    row(2, 'İçim', [12], { product: 'Çekirdek' })
  ]);
  app.change('search', 'cekirdek ICIM');
  assert.deepEqual(new Set(app.ids()), new Set([1, 2]));
  app.change('product-type', 'Harman');
  assert.deepEqual(app.ids(), [1]);
});

test('seyrek kayıtlar dönem medyanına veya doğrulanmış indirime dönüşmez', async () => {
  const windows = { 30: { min: 125, days: 30, median: 130 }, 90: { min: 99, days: 34, median: 128 }, discount: true };
  const app = await application([
    row(1, 'A', [120, 100]), row(2, 'B', [125, 100], { priceWindows: windows }),
    row(3, 'C', [125, 130], { priceWindows: windows }),
    row(4, 'D', [125, 99], { priceWindows: windows, stockStale: true }),
  ]);
  const sparse = app.evaluate("periodSummary(all[0], [['2026-09-28',120],['2026-10-03',100]])");
  assert.match(sparse, /1 kayıtlı gün/);
  assert.doesNotMatch(sparse, /Medyan|100,00/);
  assert.match(app.evaluate('periodSummary(all[1], [])'), /Medyan/);
  app.change('availability', 'all');
  app.change('price-change', 'discount');
  assert.deepEqual(app.ids(), [2]);
});

test('ortak fiyat grafiği iki özgün seriyi değiştirmeden altı günü sıralar', async () => {
  const old = [['2026-09-28', 275], ['2026-11-29', 275]];
  const recent = [['2026-11-24', 275], ['2026-12-01', 275], ['2026-12-14', 275], ['2026-12-15', 275]];
  const product = row(29782, 'HAD Coffee Roaster', [275], { historyVariantIds: [24356,29782] });
  const app = await application([product], { 24356: old, 29782: recent });
  const actual = JSON.parse(app.evaluate('JSON.stringify(historyFor(all[0]))'));
  assert.deepEqual(actual, [...old, ...recent].sort(([a],[b]) => a.localeCompare(b)));
  assert.deepEqual(JSON.parse(app.evaluate('JSON.stringify(history[24356])')), old);
  assert.deepEqual(JSON.parse(app.evaluate('JSON.stringify(history[29782])')), recent);
  app.evaluate("history[24356].push(['2026-12-14', 275])");
  assert.equal(app.evaluate('historyFor(all[0]).length'), 6);
  app.evaluate('history[24356][2][1] = 100');
  assert.deepEqual(JSON.parse(app.evaluate('JSON.stringify(historyFor(all[0]))')), recent);
});

test('counts increases and decreases, excluding the baseline and unchanged observations', async () => {
  const app = await application([
    row(1, 'A', [100, 100, 120, 90, 90, 100]), row(2, 'B', [100, 100]), row(3, 'C', [100])
  ]);
  assert.deepEqual(Array.from(app.evaluate('all.map(row => priceChangeCounts.get(row))')), [3, 0, 0]);
});

test('orders raw history and ignores invalid prices; missing history uses the known latest change', async () => {
  const app = await application([row(1, 'A', [100, 150]), row(2, 'B', [90, 100])], {
    1: [['2026-09-03', 150], ['2026-09-01', 100], ['2026-09-02', null], ['2026-09-02', -10]],
    2: [],
  });
  assert.deepEqual(Array.from(app.evaluate('all.map(row => priceChangeCounts.get(row))')), [1, 1]);
});

test('increase and decrease filters default to total change count ahead of business and amount', async () => {
  const app = await application([
    row(1, 'A', [100, 500]), row(2, 'Z', [100, 120, 90, 110]),
    row(3, 'B', [100, 50]), row(4, 'Y', [100, 120, 90, 110, 100]),
  ]);
  app.change('price-change', 'up');
  assert.equal(app.element('sort').value, 'changes-desc');
  assert.deepEqual(app.ids(), [2, 1]);
  app.change('price-change', 'down');
  assert.deepEqual(app.ids(), [4, 3]);
});

test('tarama sırasında doğrulanmamış fiyat ve uydurma günler günlük fiyat görünümüne girmez', async () => {
  const app = await application([
    row(1, 'A', [100, 125]),
    row(2, 'B', [100, 130], { priceVerifiedAt: '2026-10-02', priceStale: true }),
  ]);
  assert.deepEqual(app.ids(), [1]);
  app.change('availability', 'all');
  assert.match(app.element('product-rows').innerHTML, /Son doğrulanan fiyat · 02.10.2026/);
  app.change('price-change', 'up');
  assert.deepEqual(app.ids(), [1]);
  assert.equal(app.evaluate("observedHistory([['2026-10-01', 100], ['2026-10-03', 125]]).length"), 2);
});

test('İstanbul gece yarısından sonra eski yayın bugünün kıyasına dönüşmez', async () => {
  const app = await application([row(1, 'A', [100, 125])], {}, 123, '2026-10-03T21:00:00Z');
  app.change('price-change', 'up');
  assert.deepEqual(app.ids(), []);
  assert.equal(app.element('price-update-summary').textContent, 'Bugünün taraması henüz yayımlanmadı.');
});

test('interleaves businesses within each count tier, including across a page boundary', async () => {
  const products = Array.from({ length: 65 }, (_, i) => row(i, i < 33 ? 'A' : 'B', [100, 120, 90, 110]));
  const app = await application(products);
  app.change('price-change', 'up');
  const businesses = Array.from(app.evaluate('filtered.map(row => row.business)'));
  assert.ok(businesses.every((business, i) => i === 0 || business !== businesses[i - 1]));
  assert.equal(new Set(app.ids()).size, products.length);
  const firstPage = app.element('product-rows').innerHTML;
  const ids = app.ids();
  app.element('next').handlers.click();
  assert.equal(app.element('page-label').textContent, '2 / 3');
  app.element('prev').handlers.click();
  assert.equal(app.element('product-rows').innerHTML, firstPage);
  app.change('search', 'Coffee');
  assert.deepEqual(app.ids(), ids);
});

test('spreads a larger business through smaller businesses whenever a non-adjacent order exists', async () => {
  const app = await application([
    row(1, 'A', [100, 120]), row(2, 'A', [100, 120]), row(3, 'A', [100, 120]),
    row(4, 'B', [100, 120]), row(5, 'C', [100, 120])
  ]);
  app.change('price-change', 'up');
  const businesses = Array.from(app.evaluate('filtered.map(row => row.business)'));
  assert.ok(businesses.every((business, i) => i === 0 || business !== businesses[i - 1]));
});

test('count priority remains global across businesses, and explicit sorting and clearing still work', async () => {
  const app = await application([
    row(1, 'A', [100, 130]), row(2, 'Z', [100, 120, 90, 110]),
    row(3, 'A', [100, 120, 90, 130]), row(4, 'B', [100, 140])
  ]);
  app.change('price-change', 'up');
  const counts = Array.from(app.evaluate('filtered.map(row => priceChangeCounts.get(row))'));
  assert.deepEqual(counts, [3, 3, 1, 1]);
  app.change('sort', 'price-asc');
  assert.deepEqual(app.ids(), [2, 1, 3, 4]);
  app.change('business', 'A');
  assert.deepEqual(new Set(app.ids()), new Set([1, 3]));
  app.element('clear').handlers.click();
  assert.equal(app.element('sort').value, 'business');
  assert.equal(app.ids().length, 4);
});

test('separate visits randomize business order without grouping one business into a block', async () => {
  const products = ['A', 'B', 'C', 'D'].flatMap((business, i) => [row(i * 2, business, [100, 120]), row(i * 2 + 1, business, [100, 120])]);
  const orders = new Set();
  for (let i = 0; i < 12; i++) {
    const app = await application(products, {}, i + 1);
    app.change('price-change', 'up');
    orders.add(app.evaluate('filtered.slice(0, 4).map(row => row.business).join()'));
  }
  assert.ok(orders.size > 1);
});

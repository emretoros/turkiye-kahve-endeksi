import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const publishedDay = '2026-11-29';
const precedingDay = '2026-11-28';

test('yayın son doğrulanmış fiyatı ve stoku ayrı taşır, günlük kıyasın iki tarihini doğrular', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'coffee-publication-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceScripts = new URL('../', import.meta.url);
  await Promise.all([
    cp(sourceScripts, path.join(root, 'scripts'), { recursive: true }),
    mkdir(path.join(root, 'data')),
  ]);
  const roasters = ['Güncel', 'Erişim hatası', 'Son veri çok eski', 'Kısmi tarama'].map((name, idx) => ({
    id: idx + 1, name, website: `https://example.com/${idx + 1}`,
    dataStatus: ['active', 'blocked', 'unreachable', 'partial'][idx],
  }));
  const variants = [
    {},
    { lastSeen: precedingDay, lastPriceVerifiedAt: precedingDay, lastStockVerifiedAt: precedingDay },
    { lastStockVerifiedAt: precedingDay },
    { previousDailyPrice: { date: '2026-11-27', price: 250, grams: 250 } },
    { previousDailyPrice: { date: precedingDay, price: 250, grams: 500 } },
    { lastPriceVerifiedAt: null },
    { lastPriceVerifiedAt: '2026-10-29' },
    { lastPriceVerifiedAt: undefined, lastStockVerifiedAt: undefined, lastSeen: precedingDay, previousDailyPrice: undefined },
    { lastSeen: '2026-10-28', lastPriceVerifiedAt: '2026-10-28', lastStockVerifiedAt: '2026-10-28' },
    {},
    {},
    {},
    { priceHistorySince: publishedDay },
    { priceHistorySince: publishedDay, lastPriceVerifiedAt: null, lastPrice: null },
    { packCount: 3, previousDailyPrice: { date: precedingDay, price: 250, grams: 250, packCount: 6 } },
  ].map((override, idx) => ({
    id: idx + 1, productId: idx + 1, isActive: true, grams: 250,
    lastPrice: 300, lastInStock: true, lastSeen: publishedDay,
    lastPriceVerifiedAt: publishedDay, lastStockVerifiedAt: publishedDay,
    previousDailyPrice: { date: precedingDay, price: 250, grams: 250 },
    ...override,
  }));
  const roasterByVariant = new Map([[2, 2], [9, 3], [3, 4], [10, 4]]);
  const products = variants.map((variant) => ({
    id: variant.productId, roasterId: roasterByVariant.get(variant.id) || 1,
    platform: 'shopify', name: `Filtre Kahve ${variant.id}`,
    url: `https://example.com/products/coffee-${variant.id}`,
  }));
  const datasets = {
    roasters: [...roasters, { id: 5, name: 'İstek sınırı', website: 'https://example.com/5', dataStatus: 'no_structured_data',
      dataStatusNote: 'shopify: 429 Too Many Requests (mağaza bekleme veya deneme sınırı)' }],
    products, variants,
    scrape_runs: [{ runId: 'run-later', finishedAt: '2026-11-30T11:30:00Z' }],
    collection_checkpoint: { version: 1, date: publishedDay, runId: 'run-accepted' },
  };
  await Promise.all(Object.entries(datasets).map(([key, value]) =>
    writeFile(path.join(root, 'data', `${key}.json`), JSON.stringify(value))));
  await writeFile(path.join(root, 'data', 'price_observations.ndjson'), [
    { variantId: 1, observedAt: '2026-11-26', price: 240 },
    { variantId: 1, observedAt: precedingDay, price: 250 },
    { variantId: 1, observedAt: publishedDay, price: 900, quarantined: true },
    { variantId: 1, observedAt: '2026-11-30', price: 800 },
    { variantId: 11, observedAt: publishedDay, runId: 'run-bad', price: 282 },
    { variantId: 11, observedAt: publishedDay, runId: 'run-bad', price: 270 },
    { variantId: 11, observedAt: publishedDay, runId: 'run-independent', price: 295 },
    { variantId: 12, observedAt: precedingDay, runId: 'run-prior-bad', price: 255 },
    { variantId: 12, observedAt: precedingDay, runId: 'run-prior-bad', price: 245 },
    { variantId: 12, observedAt: publishedDay, runId: 'run-early', price: 290 },
    { variantId: 12, observedAt: publishedDay, runId: 'run-accepted', price: 300 },
    { variantId: 13, observedAt: precedingDay, runId: 'run-old-package', price: 250 },
    { variantId: 13, observedAt: publishedDay, runId: 'run-old-package-2', price: 260, grams: 500 },
    { variantId: 14, observedAt: publishedDay, runId: 'run-old-package-3', price: 260 },
    { variantId: 15, observedAt: '2026-11-26', price: 230, grams: 250, packCount: 6 },
    { variantId: 15, observedAt: precedingDay, price: 270, grams: 250, packCount: 3 },
  ].map((observation) => JSON.stringify(observation)).join('\n'));

  await run(process.execPath, [path.join(root, 'scripts', 'prepare-data.mjs')]);
  const json = async (name) => JSON.parse(await readFile(path.join(root, 'public', 'data', `${name}.json`), 'utf8'));
  const [rows, metadata, history] = await Promise.all(['products', 'metadata', 'price_history'].map(json));
  const row = (id) => rows.find((value) => value.variantId === id);
  assert.equal(metadata.publishedRunId, 'run-accepted');
  assert.equal(metadata.checkedAt, publishedDay);
  assert.equal(metadata.priceComparisonFrom, precedingDay);
  assert.deepEqual(metadata.priceChanges, { up: 3, down: 0, same: 0 });
  assert.deepEqual(history[1], [['2026-11-26', 240], [precedingDay, 250], [publishedDay, 300]]);
  assert.equal(row(1).previousPrice, 250);
  assert.equal(row(2).price, 300);
  assert.equal(row(2).checkedAt, precedingDay);
  assert.equal(row(2).priceVerifiedAt, precedingDay);
  assert.equal(row(2).priceStale, true);
  assert.equal(row(2).stock, 'Belirsiz');
  assert.equal(row(3).stockStale, true);
  assert.equal(row(3).priceStale, false);
  assert.equal(row(4).previousPrice, null);
  assert.equal(row(5).previousPrice, null);
  assert.equal(row(6).price, null);
  assert.equal(row(7).price, null);
  assert.equal(row(8).priceVerifiedAt, precedingDay);
  assert.equal(row(9), undefined);
  assert.equal(row(10).stock, 'Stokta');
  assert.equal(row(10).stockVerifiedAt, publishedDay);
  assert.equal(row(11).price, null);
  assert.deepEqual(history[11], [[publishedDay, 295]]);
  assert.equal(row(12).previousPrice, null);
  assert.deepEqual(history[12], [[publishedDay, 300]]);
  assert.equal(row(13).previousPrice, null);
  assert.deepEqual(history[13], [[publishedDay, 300]]);
  assert.equal(history[14], undefined);
  assert.equal(row(15).grams, 750);
  assert.equal(row(15).pricePerKg, 400);
  assert.equal(row(15).previousPrice, null);
  assert.deepEqual(history[15], [[precedingDay, 270], [publishedDay, 300]]);
  assert.equal(rows.find((value) => value.business === 'Son veri çok eski').catalogStatus, 'Katalog takip kaydı');
  const limited = rows.find((value) => value.business === 'İstek sınırı');
  assert.match(limited.note, /HTTP 429/);
  assert.equal(limited.priceVerifiedAt, null);
});

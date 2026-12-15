import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const date = '2026-12-15';

test('eski kabul aynı kalır, önizleme ve yeni sürümde karma setlerin fiyatları ayrı kalır', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'coffee-catalog-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(new URL('../', import.meta.url), path.join(root, 'scripts'), { recursive: true });
  await mkdir(path.join(root, 'data'));
  const checkpoint = { version: 1, date, runId: 'run-test' };
  const host = 'taftcoffee.com';
  const identityKey = 'p1:shopify:' + host + ':1794963439658';
  const product = { id: 1, roasterId: 1, identityKey, platform: 'shopify',
    platformProductId: '1794963439658', name: 'Ağırsağlam Kupa Seti' };
  const variant = {
    id: 2, productId: 1, identityKey: identityKey + ':31681304854581',
    platformVariantId: '31681304854581', grams: 250, label: '250gr / Çekirdek', isActive: true,
    url: 'https://taftcoffee.com/products/agirsaglam-kupa-seti?variant=31681304854581',
    lastSeen: date, lastPrice: 450, lastInStock: true, lastStockVerifiedAt: date, lastPriceVerifiedAt: date,
    previousDailyPrice: { price: 420, grams: 250, date: '2026-12-14' }
  };
  const write = (file, data) => writeFile(path.join(root, 'data', file + '.json'), JSON.stringify(data));
  await Promise.all([
    write('roasters', [{ id: 1, name: 'Taft Coffee', website: 'https://' + host, dataStatus: 'active' }]),
    write('products', [product]), write('variants', [variant]), write('collection_checkpoint', checkpoint),
    writeFile(path.join(root, 'data', 'price_observations.ndjson'),
      JSON.stringify({ variantId: 2, grams: 250, observedAt: '2026-09-01', price: 399 }))
  ]);
  const build = (...args) => run(process.execPath, ['scripts/prepare-data.mjs', ...args], { cwd: root });
  const read = async (file, dir = 'public/data') =>
    JSON.parse(await readFile(path.join(root, dir, file + '.json'), 'utf8'));
  await build();
  const baseline = await read('products');
  assert.equal(baseline[0].variantId, 2);
  assert.equal((await read('metadata')).catalogVersion, undefined);
  await build('--preview');
  const preview = '.astro/catalog-preview';
  assert.deepEqual(await read('products'), baseline);
  assert.deepEqual(await read('collection_checkpoint', 'data'), checkpoint);
  assert.equal((await read('products', preview))[0].variantId, null);
  const sets = await read('mixed_sets', preview);
  assert.equal(sets.length, 1);
  assert.equal(sets[0].price, 450);
  assert.equal(sets[0].pricePerKg, undefined);
  assert.deepEqual(sets[0].variantIds, [2]);
  const expected = [['2026-09-01', 399], ['2026-12-14', 420], ['2026-12-15', 450]];
  assert.deepEqual((await read('price_history', preview))[2], expected);
  await write('collection_checkpoint', { ...checkpoint, catalogVersion: 2 });
  await build();
  for (const file of ['products','price_history','metadata','mixed_sets']) {
    assert.deepEqual(await read(file), await read(file, preview));
  }
});

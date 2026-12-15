import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { recordDailyObservation } from './daily-observations.mjs';
import { verifyArchive } from './archive-integrity.mjs';

const date = '2026-12-15';
const prior = '2026-12-14';
const old = '{"price":500}\n';
const checkpoint = {
  runId: 'old', date: prior,
  digests: { 'data/price_observations.ndjson': createHash('sha256').update(old).digest('hex') }
};
const current = { runId: 'today', observedAt: date, price: 600 };
const run = { runId: current.runId, totalChanged: 1 };
const args = { checkpoint, date, run, variants: [], observations: Buffer.from(old + JSON.stringify(current) + '\n') };

test('günlük ekleme, geçmişin tek bir baytını dahi değiştiremez', () => {
  assert.doesNotThrow(() => verifyArchive(args));
  for (const prefix of ['', old.replace('500', '501'), old + old]) {
    assert.throws(() => verifyArchive({ ...args,
      observations: Buffer.from(prefix + JSON.stringify(current) + '\n') }), /geçmişi/);
  }
  assert.throws(() => verifyArchive({ ...args, run: { ...run, runId: 'x' } }), /koşuyla/);
  assert.throws(() => verifyArchive({ ...args, run: { ...run, totalChanged: 0 } }), /geçmişi/);
  assert.doesNotThrow(() => verifyArchive({ ...args, run: { ...run, totalChanged: 0 }, observations: Buffer.from(old) }));
});

test('aralık uzayabilir, önceki günün stoğu ve fiyatı kaybolamaz', () => {
  const v = { id: 23, identityKey: 'abc', grams: 250, lastPrice: 500, lastInStock: false,
    lastPriceVerifiedAt: prior, lastStockVerifiedAt: prior };
  const record = { price: 500, inStock: false };
  recordDailyObservation(v, prior, record);
  const before = verifyArchive({ date: prior, variants: [v], run, observations: Buffer.from(old) });
  const today = { ...args, checkpoint: { ...checkpoint, dailyDigest: before.digest }, variants: [v] };
  v.lastPriceVerifiedAt = date;
  v.lastStockVerifiedAt = date;
  assert.throws(() => verifyArchive(today), /Günlük/);
  recordDailyObservation(v, date, record);
  const audit = verifyArchive(today);
  assert.equal(audit.prices, 1);
  assert.equal(audit.stocks, 1);
  assert.throws(() => verifyArchive({ ...today, variants: [{ ...v, lastListPrice: 550 }] }), /Günlük/);
  assert.throws(() => verifyArchive({ ...today, variants: [] }), /geçmişi/);
  for (const change of [{ price: 501 }, { grams: 251 }, { inStock: true }, { from: date }]) {
    const copy = { ...today, variants: structuredClone(today.variants) };
    Object.assign(copy.variants[0].dailyObservations[0], change);
    assert.throws(() => verifyArchive(copy), /geçmişi/);
  }
});

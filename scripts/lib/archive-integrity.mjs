import { createHash } from 'node:crypto';
import { dailyObservations } from './daily-observations.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// Hash the previous day's view of each interval. Extending the final interval
// by one day must not change the hash of any previously accepted reading.
function dailyDigest(variants, through) {
  const digest = createHash('sha256');
  for (const v of variants) {
    for (const item of v.dailyObservations ?? []) {
      if (item.from > through) break;
      digest.update(JSON.stringify([v.id, v.identityKey, item.from, item.through > through ? through : item.through,
        item.price, item.listPrice, item.inStock, item.grams, item.packCount]) + '\n');
    }
  }
  return digest.digest('hex');
}

export function verifyArchive({ checkpoint, run, date, variants, observations }) {
  const same = checkpoint?.runId === run.runId;
  const previousHash = checkpoint?.digests?.['data/price_observations.ndjson'];
  if (previousHash) {
    // The store only appends one newline-terminated record per change.
    let boundary = observations.length;
    const changed = same ? 0 : run.totalChanged;
    if (!Number.isSafeInteger(changed) || changed < 0) throw new Error('Geçersiz değişim sayısı.');
    for (let i = 0; i < changed; i++) {
      if (!boundary || observations[boundary - 1] !== 10) throw new Error('Fiyat değişim günlüğü eksik.');
      const start = boundary === 1 ? 0 : observations.lastIndexOf(10, boundary - 2) + 1;
      const entry = JSON.parse(observations.subarray(start, boundary).toString('utf8'));
      if (entry.runId !== run.runId || entry.observedAt !== date) throw new Error('Değişim günlüğü koşuyla uyuşmuyor.');
      boundary = start;
    }
    if (hash(observations.subarray(0, boundary)) !== previousHash) {
      throw new Error('Kabul edilmiş fiyat geçmişi silinmiş veya değiştirilmiş.');
    }
  }
  if (checkpoint?.dailyDigest && dailyDigest(variants, checkpoint.date) !== checkpoint.dailyDigest) {
    throw new Error('Kabul edilmiş günlük fiyat veya stok geçmişi değişmiş.');
  }
  let prices = 0, stocks = 0;
  for (const variant of variants) {
    // Legacy snapshots have no daily archive. Do not infer missing readings.
    if (same && !checkpoint.dailyDigest && !variant.dailyObservations) continue;
    const [reading] = dailyObservations(variant, { from: date, through: date });
    const expectedPrice = variant.lastPriceVerifiedAt === date ? variant.lastPrice : null;
    const expectedList = expectedPrice !== null && Number.isFinite(variant.lastListPrice) && variant.lastListPrice > 0
      ? variant.lastListPrice : null;
    const expectedStock = variant.lastStockVerifiedAt === date ? variant.lastInStock : null;
    if (variant.dailyObservations?.at(-1)?.through > date ||
        (reading?.listPrice ?? null) !== expectedList ||
        (reading?.price ?? null) !== expectedPrice || (reading?.inStock ?? null) !== expectedStock ||
        (reading && (reading.grams !== (variant.grams ?? null) || reading.packCount !== (variant.packCount ?? null)))) {
      throw new Error(`Günlük doğrulama kaynakla uyuşmuyor (${variant.id}).`);
    }
    if (reading?.price != null) prices++;
    if (reading?.inStock != null) stocks++;
  }
  return { prices, stocks, digest: dailyDigest(variants, date) };
}

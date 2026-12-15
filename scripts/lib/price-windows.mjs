import { dailyObservations } from './daily-observations.mjs';

const DAY = 86_400_000;
const validDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
  && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().startsWith(d);

function summarize(samples) {
  const days = samples.length;
  if (!days) return null;
  const prices = samples.map(x => Math.round(x.price * 100)).sort((a, b) => a - b);
  // Ortadaki iki tutarın ortalamasını tam kuruşta, yarım kuruşu yukarı yuvarlayarak göster.
  const middle = Math.floor(days / 2);
  const median = Math.round((prices[middle] + prices[days - 1 - middle]) / 2);
  return { days, min: prices[0] / 100, median: median / 100 };
}

// asOf, yayına kabul edilen İstanbul günüdür. Önceki günlerin ilan fiyatı
// istatistikleri stoktan bağımsızdır. İndirim etiketi içinse her günün
// satın alınabilirliği de teyit edilmiş olmalıdır.
export function priceWindows(variant, asOf, conflictedDays = new Set()) {
  if (!variant.dailyObservations?.length || !validDay(asOf)
    || !Number.isFinite(variant.grams) || variant.grams <= 0
    || (variant.packCount != null && (!Number.isSafeInteger(variant.packCount) || variant.packCount < 1))
    || (variant.priceHistorySince != null && !validDay(variant.priceHistorySince))) return null;
  const before = n => new Date(Date.parse(asOf) - n * DAY).toISOString().slice(0, 10);
  const start30 = before(30);
  const samples = dailyObservations(variant, { from: before(90), through: asOf }).filter(x =>
    x.price !== null && x.price === Math.round(x.price * 100) / 100
    && x.grams === variant.grams && (x.packCount ?? null) === (variant.packCount ?? null)
    && (!variant.priceHistorySince || x.observedAt >= variant.priceHistorySince)
    && !conflictedDays.has(x.observedAt));
  const today = samples.at(-1)?.observedAt === asOf ? samples.pop() : null;
  if (!samples.length) return null;
  const recent = samples.filter(x => x.observedAt >= start30);
  const month = summarize(recent);
  const prior = variant.previousDailyPrice;
  const discount = month?.days === 30 && recent.every(x => x.inStock === true)
    && (!prior || (prior.date === recent.at(-1).observedAt && prior.price === recent.at(-1).price
      && prior.grams === variant.grams && (prior.packCount ?? null) === (variant.packCount ?? null)))
    && variant.isActive === true && variant.lastSeen === asOf && variant.lastPriceVerifiedAt === asOf
    && variant.lastStockVerifiedAt === asOf && variant.lastInStock === true
    && today?.inStock === true && today.price === variant.lastPrice && today.price < month.min;
  return { 30: month, 90: summarize(samples), discount };
}

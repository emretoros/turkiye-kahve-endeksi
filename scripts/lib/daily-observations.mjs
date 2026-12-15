// Aynı fiyat ve stok art arda doğrulandığında yalnızca son gün ilerler.
// Fiyat değişikliklerinin ham günlüğü (price_observations.ndjson) bağımsızdır.
const DAY = 86_400_000;
const positive = x => Number.isFinite(x) && x > 0;
const isoDay = ms => new Date(ms).toISOString().slice(0, 10);
const isDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
  && Number.isFinite(Date.parse(d)) && isoDay(Date.parse(d)) === d;
const samePackage = (a, b) => a.grams === b.grams && a.packCount === b.packCount;
const sameReading = (a, b) => samePackage(a, b) && a.price === b.price
  && a.listPrice === b.listPrice && a.inStock === b.inStock;

// Yalnız ingestOffers denetiminden geçen ölçümler. Son bilinen fiyat veya
// stok başka bir günden taşınmaz. Gramaj tek paket, adet ayrı alandadır.
export function recordDailyObservation(variant, day, record) {
  const price = positive(record.price) ? record.price : null;
  const inStock = typeof record.inStock === 'boolean' ? record.inStock : null;
  if (price === null && inStock === null) return;
  const sample = {
    from: day, through: day, price,
    listPrice: price !== null && positive(record.listPrice) ? record.listPrice : null,
    inStock, grams: variant.grams ?? null, packCount: variant.packCount ?? null
  };
  const ranges = variant.dailyObservations ??= [];
  const last = ranges.at(-1);
  if (!isDay(day) || (last && last.through > day)) {
    throw new Error(`Günlük gözlem tarih sırası geçersiz (${variant.id}, ${day})`);
  }
  if (last?.through === day) {
    // Aynı günün yeni teyidi sadece doğrulanan alanları değiştirir.
    if (samePackage(last, sample)) {
      if (price === null) {
        sample.price = last.price;
        sample.listPrice = last.listPrice;
      }
      if (inStock === null) sample.inStock = last.inStock;
    }
    if (sameReading(last, sample)) return;
    if (last.from === day) ranges.pop();
    else last.through = isoDay(Date.parse(day) - DAY);
  }
  const previous = ranges.at(-1);
  if (previous && sameReading(previous, sample) && Date.parse(day) - Date.parse(previous.through) === DAY) {
    previous.through = day;
  } else {
    ranges.push(sample);
  }
}

// Her iki sınır dahildir. Doğrulama yapılmayan günler ve günlük kaydı
// bulunmayan eski varyantlar için geçmişe dönük değer üretilmez.
export function dailyObservations(variant, { from, through } = {}) {
  const rows = [];
  let prior = '';
  for (const span of variant.dailyObservations ?? []) {
    if (!isDay(span.from) || !isDay(span.through) || span.from <= prior || span.through < span.from
      || (span.price !== null && !positive(span.price))
      || (span.listPrice !== null && (!positive(span.listPrice) || span.price === null))
      || (span.inStock !== null && typeof span.inStock !== 'boolean')
      || (span.price === null && span.inStock === null)) {
      throw new Error(`Geçersiz günlük gözlem (${variant.id})`);
    }
    prior = span.through;
    const start = from && from > span.from ? from : span.from;
    const end = through && through < span.through ? through : span.through;
    const { price, listPrice, inStock, grams, packCount } = span;
    for (let t = Date.parse(start), limit = Date.parse(end); t <= limit; t += DAY) {
      rows.push({ variantId: variant.id, observedAt: isoDay(t), price, listPrice, inStock, grams, packCount });
    }
  }
  return rows;
}

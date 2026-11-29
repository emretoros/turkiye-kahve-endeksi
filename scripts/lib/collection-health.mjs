const istanbulCalendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' });

export function istanbulDate(date = new Date()) {
  return istanbulCalendar.format(new Date(date));
}

const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const sampleCount = 7;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function recentDays(samples) {
  const byDay = new Map();
  for (const sample of samples) {
    const previous = byDay.get(sample.date);
    if (!previous || sample.responding > previous.responding) byDay.set(sample.date, sample);
  }
  return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function substantialPartial(item) {
  if (!item.partial) return false;
  const { attemptedPages, failedPages, truncated } = item.diagnostics || {};
  // Known catalog limits and isolated bad pages remain visible in the report.
  if (truncated && failedPages === 0) return false;
  if (!isCount(attemptedPages) || !attemptedPages || !isCount(failedPages)) return true;
  return failedPages >= attemptedPages * 0.20;
}

function respondingSources(results) {
  return results.filter((item) => item.rows > 0 && !item.error && !substantialPartial(item) && item.platform)
    .map(({ business, platform }) => [business, platform]);
}

export function referenceSamples(scrapeRuns, checkpoint, date, historicalReports = []) {
  if (checkpoint) return checkpoint.history.filter((item) => item.date < date);

  const reportByRun = new Map(historicalReports.map((report) => [report.summary.runId, report]));
  const history = recentDays(scrapeRuns
    .filter((run) => isCount(run.businesses) && isCount(run.errors) && run.errors <= run.businesses
      && isCount(run.totalRows) && run.totalRows > 0 && Number.isFinite(Date.parse(run.finishedAt)))
    .map((run) => ({
      date: isDay(run.runDate) ? run.runDate : istanbulDate(run.finishedAt),
      responding: run.businesses - run.errors,
      rows: run.totalRows,
      sources: respondingSources(reportByRun.get(run.runId)?.results || [])
    }))
    .filter((item) => item.date < date)).slice(-21);
  if (history.length < 3) return history;

  // Bootstrap from typical recent coverage. Earlier green Actions can include degraded runs.
  const typicalSites = median(history.map((item) => item.responding));
  const typicalRows = median(history.map((item) => item.rows));
  return history.filter((item) => item.responding >= typicalSites * 0.90
    && item.rows >= typicalRows * 0.85).slice(-sampleCount);
}

function platformLosses(reference, results) {
  const priorBusiness = new Map();
  for (const item of reference) {
    for (const [business, platform] of item.sources || []) {
      const platforms = priorBusiness.get(business) || new Map();
      platforms.set(platform, (platforms.get(platform) || 0) + 1);
      priorBusiness.set(business, platforms);
    }
  }
  const healthy = new Set(results.filter((item) => item.rows > 0 && !item.error && !substantialPartial(item))
    .map((item) => item.business));
  const coverage = new Map();
  for (const [business, platforms] of priorBusiness) {
    const [platform, days] = [...platforms].sort((a, b) => b[1] - a[1])[0];
    if (days < 3) continue;
    const group = coverage.get(platform) || { platform, expected: 0, missing: [] };
    group.expected += 1;
    if (!healthy.has(business)) group.missing.push(business);
    coverage.set(platform, group);
  }
  return [...coverage.values()].filter((item) => item.expected >= 5
    && item.missing.length / item.expected > 0.25);
}

export function assessCollection({ date, report, scrapeRuns, checkpoint, historicalReports }) {
  const problems = [];
  const run = scrapeRuns.at(-1);
  const runId = report?.summary?.runId;
  if (!isDay(date) || !runId || runId !== run?.runId || !Number.isFinite(Date.parse(run.finishedAt))) {
    return { accepted: false, problems: ['Güncel koşu raporu ile geçmiş kaydı eşleşmiyor.'] };
  }
  const runDate = isDay(run.runDate) ? run.runDate : istanbulDate(run.finishedAt);
  if (runDate !== date) return { accepted: false, problems: ['Koşu raporu beklenen İstanbul tarihine ait değil.'] };

  const results = report.results;
  if (!Array.isArray(results) || !results.length || results.length !== report.summary.taranan
    || results.length !== run.businesses
    || new Set(results.map((result) => result?.business)).size !== results.length
    || results.some((result) => !result?.business || !isCount(result.rows))) {
    return { accepted: false, problems: ['Taranan işletme listesi eksik, bozuk veya yinelenmiş.'] };
  }

  const responding = results.filter((item) => item.rows > 0 && !item.error).length;
  const rows = results.reduce((sum, item) => sum + item.rows, 0);
  const reference = referenceSamples(scrapeRuns, checkpoint, date, historicalReports);
  const businesses = results.length;
  const partial = results.filter((item) => item.partial && item.rows > 0 && !item.error).length;
  const severePartial = results.filter((item) => item.rows > 0 && !item.error && substantialPartial(item)).length;
  const hasAcceptedRows = results.some((item) => item.acceptedRows !== undefined);
  let acceptedRows, priceSources;
  if (hasAcceptedRows) {
    if (results.some((item) => !isCount(item.acceptedRows) || item.acceptedRows > item.rows)) {
      problems.push('Doğrulanan fiyat satırı sayısı eksik veya ham katalog kapsamıyla uyumsuz.');
    } else {
      acceptedRows = results.reduce((sum, item) => sum + item.acceptedRows, 0);
      if (acceptedRows === 0) problems.push('Doğrulanmış fiyat kaydı bulunamadı.');
      priceSources = results.filter((item) => item.acceptedRows > 0 && !item.error).length;
      if (acceptedRows > 0 && priceSources < responding * 0.70) {
        problems.push('Yanıt veren işletmelerin %70’inden azından doğrulanmış fiyat alındı.');
      }
    }
  }

  if (responding === 0 || rows === 0) problems.push('Hiçbir işletmeden kullanılabilir katalog verisi alınamadı.');
  if (rows !== run.totalRows || rows !== report.summary.toplamSatir) problems.push('Ham satır toplamı koşu kayıtlarıyla eşleşmiyor.');
  if (!reference.length && responding < businesses * 0.65) problems.push('Referans yok ve işletmelerin %65’inden azı yanıt verdi.');
  if (severePartial >= 3 && severePartial > responding * 0.15) problems.push('Yanıt veren işletmelerin %15’inden fazlasında katalog kapsamı belirgin biçimde eksik.');

  const pricedReference = reference.filter((item) => isCount(item.acceptedRows)).map((item) => item.acceptedRows);
  const expected = reference.length ? {
    responding: median(reference.map((item) => item.responding)),
    rows: median(reference.map((item) => item.rows)),
    acceptedRows: pricedReference.length >= 3 ? median(pricedReference) : null
  } : null;
  if (expected) {
    if (responding < expected.responding * 0.90) problems.push('Yanıt veren işletme sayısı olağan kapsamın %90’ının altına düştü.');
    if (rows < expected.rows * 0.85) problems.push('Ham katalog kapsamı olağan kapsamın %85’inin altına düştü.');
    if (expected.acceptedRows && (!isCount(acceptedRows) || acceptedRows < expected.acceptedRows * 0.85)) {
      problems.push('Doğrulanan fiyat kapsamı olağan kapsamın %85’inin altına düştü.');
    }
  }
  const platformRegressions = platformLosses(reference, results);
  for (const item of platformRegressions) {
    problems.push(`${item.platform}: ${item.expected} düzenli kaynağın ${item.missing.length} tanesi eksik veya kısmi.`);
  }

  const metrics = { date, responding, rows, partial, severePartial, sources: respondingSources(results),
    ...(isCount(acceptedRows) ? { acceptedRows, priceSources } : {}) };
  return { accepted: problems.length === 0, date, runId, metrics, businesses, expected,
    reference, problems, platformRegressions, checkpoint: { version: 1, date, runId,
      history: [...reference, metrics].slice(-sampleCount) } };
}

export function assessPublication(checkpoint, products, metadata) {
  const candidate = checkpoint.history.at(-1);
  if (!Array.isArray(products) || candidate?.date !== checkpoint.date) {
    throw new Error('Yayın kapsamı için ürün listesi veya koşu kaydı eksik.');
  }
  const fresh = products.filter((row) => row?.business && Number.isFinite(row.price) && row.price > 0
    && Number.isFinite(row.grams) && row.grams > 0 && row.priceStale === false
    && row.priceVerifiedAt === checkpoint.date);
  const visiblePriceRows = fresh.length;
  const visiblePriceBusinesses = new Set(fresh.map((row) => row.business)).size;
  const history = checkpoint.history.slice(0, -1).filter((sample) =>
    isCount(sample.visiblePriceRows) && isCount(sample.visiblePriceBusinesses));
  const previousRows = history.length ? median(history.map((sample) => sample.visiblePriceRows)) : null;
  const previousBusinesses = history.length ? median(history.map((sample) => sample.visiblePriceBusinesses)) : null;
  // Collected prices include non-coffee and unpackaged items, so bootstrapping
  // cannot require most raw offers to become visible. Published history is stricter.
  const minimumRows = Math.max(1, Math.ceil((candidate.acceptedRows ?? candidate.rows) *
    (candidate.acceptedRows === undefined ? 0.08 : 0.12)), Math.ceil((previousRows ?? 0) * 0.80));
  const minimumBusinesses = Math.max(1, Math.ceil((candidate.priceSources ?? candidate.responding) * 0.60),
    Math.ceil((previousBusinesses ?? 0) * 0.85));
  const problems = [];
  if (visiblePriceRows < minimumRows) problems.push('Yayımlanabilir güncel fiyat satırı sayısı alt sınırın altında.');
  if (visiblePriceBusinesses < minimumBusinesses) problems.push('Yayımlanabilir güncel fiyatı olan işletme sayısı alt sınırın altında.');
  if (metadata.freshPriceBusinesses !== visiblePriceBusinesses || metadata.totalRows !== products.length) {
    problems.push('Yayın özeti oluşturulan ürün listesiyle eşleşmiyor.');
  }
  return { accepted: problems.length === 0, visiblePriceRows, visiblePriceBusinesses, minimumRows, minimumBusinesses, problems };
}

export function publicationPlan({ date, checkpoint, live }) {
  if (checkpoint?.date !== date) return 'collect';
  const publishedBusinesses = checkpoint.history?.at(-1)?.visiblePriceBusinesses;
  const matches = live?.checkedAt === date && live.publishedRunId === checkpoint.runId
    && (publishedBusinesses === undefined || live.freshPriceBusinesses === publishedBusinesses);
  return matches ? 'skip' : 'publish';
}

export function assertPublishable({ checkpoint, report, metadata }) {
  if (checkpoint?.version !== 1 || !isDay(checkpoint.date) || !checkpoint.runId
    || report?.summary?.runId !== checkpoint.runId) {
    throw new Error('Veri dosyaları kabul edilen toplama kaydıyla eşleşmiyor.');
  }
  if (metadata && (metadata.checkedAt !== checkpoint.date || metadata.publishedRunId !== checkpoint.runId)) {
    throw new Error('Oluşturulan Pages verisinin tarihi veya koşu kimliği onaylı kayıtla eşleşmiyor.');
  }
  if (metadata?.freshPriceBusinesses === 0) throw new Error('Pages verisinde güncel fiyat kaydı bulunamadı.');
  const expectedBusinesses = checkpoint.history?.at(-1)?.visiblePriceBusinesses;
  if (metadata && expectedBusinesses !== undefined && metadata.freshPriceBusinesses !== expectedBusinesses) {
    throw new Error('Pages verisinin güncel fiyat kapsamı onaylı kayıtla eşleşmiyor.');
  }
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { assessCollection, assessPublication, assertPublishable, istanbulDate, publicationPlan, referenceSamples } from './collection-health.mjs';

// Totals from the published scrape_runs.json at 78a1441.
const novemberRuns = [
  [22, 20_828, 37], [23, 20_683, 39], [24, 20_696, 39], [25, 20_342, 46],
  [26, 20_482, 40], [27, 20_641, 39], [28, 20_552, 39], [29, 18_556, 62]
].map(([day, totalRows, errors]) => ({ runId: `run-${day}`, finishedAt: `2026-11-${day}T10:00:00Z`,
  businesses: 202, totalRows, errors }));

function reportFromRun(run) {
  const responding = run.businesses - run.errors;
  const typicalRows = Math.floor(run.totalRows / responding);
  return {
    summary: { runId: run.runId, taranan: run.businesses, toplamSatir: run.totalRows },
    results: Array.from({ length: run.businesses }, (_, index) => ({
      business: `Mağaza ${index + 1}`,
      platform: index < 16 ? 'woocommerce' : 'shopify',
      rows: index === 0 ? typicalRows + run.totalRows % responding : index < responding ? typicalRows : 0,
      error: index < responding ? null : 'HTTP 403'
    }))
  };
}

test('29 Kasım kapsam kaybını reddeder ve sonraki referansa dahil etmez', () => {
  const report = reportFromRun(novemberRuns.at(-1));
  const audit = assessCollection({ date: '2026-11-29', report, scrapeRuns: novemberRuns });
  assert.equal(audit.accepted, false);
  assert.equal(audit.metrics.responding, 140);
  assert.equal(audit.expected.responding, 163);
  assert.deepEqual(referenceSamples(novemberRuns, null, '2026-11-30').map((item) => item.date),
    novemberRuns.slice(0, -1).map((run) => run.finishedAt.slice(0, 10)));
});

test('tek platformdaki yaygın kısmi toplama hatası toplam site sayısı iyi olsa bile reddedilir', () => {
  const scrapeRuns = novemberRuns.slice(0, -1);
  const oldReports = scrapeRuns.slice(0, -1).map(reportFromRun);
  const report = reportFromRun(scrapeRuns.at(-1));
  for (const item of report.results.slice(0, 6)) item.partial = true;
  const audit = assessCollection({ date: '2026-11-28', report, scrapeRuns, historicalReports: oldReports });
  assert.equal(audit.accepted, false);
  assert.deepEqual(audit.platformRegressions, [{ platform: 'woocommerce', expected: 16,
    missing: report.results.slice(0, 6).map((item) => item.business) }]);
  for (const item of report.results.slice(0, 6)) item.partial = false;
  report.results[0].partial = true;
  assert.equal(assessCollection({ date: '2026-11-28', report, scrapeRuns, historicalReports: oldReports }).accepted, true);
  for (const item of report.results.slice(0, 6)) {
    item.partial = true;
    item.diagnostics = { attemptedPages: 150, failedPages: 0, truncated: true };
  }
  assert.equal(assessCollection({ date: '2026-11-28', report, scrapeRuns, historicalReports: oldReports }).accepted, true);
});

test('normal görünen ham satırlar doğrulanmış fiyat yoksa yayımlanmaz', () => {
  const scrapeRuns = novemberRuns.slice(0, -1);
  const report = reportFromRun(scrapeRuns.at(-1));
  for (const item of report.results) item.acceptedRows = 0;
  const audit = assessCollection({ date: '2026-11-28', report, scrapeRuns });
  assert.equal(audit.accepted, false);
  assert.equal(audit.metrics.acceptedRows, 0);
  assert.deepEqual(audit.problems, ['Doğrulanmış fiyat kaydı bulunamadı.']);
});

test('kabul edilmiş koşu canlıda doğrulanmadıysa yalnızca yayın planlanır', () => {
  const date = istanbulDate('2026-11-28T21:05:00Z');
  assert.equal(date, '2026-11-29');
  const checkpoint = { version: 1, date, runId: 'run-29' };
  const live = { checkedAt: date, publishedRunId: 'run-29' };
  assert.equal(publicationPlan({ date, event: 'schedule', checkpoint, live }), 'skip');
  assert.equal(publicationPlan({ date, event: 'push', checkpoint, live }), 'skip');
  assert.equal(publicationPlan({ date, event: 'push', checkpoint, live: null }), 'publish');
  assert.equal(publicationPlan({ date, event: 'workflow_dispatch', checkpoint, live: null }), 'publish');
  assert.equal(publicationPlan({ date, event: 'schedule', checkpoint, live: { checkedAt: date } }), 'publish');
  assert.equal(publicationPlan({ date, event: 'schedule', checkpoint: null, live }), 'collect');
  assert.throws(() => assertPublishable({ checkpoint, report: { summary: { runId: 'run-28' } }, metadata: live }));
  assert.throws(() => assertPublishable({ checkpoint, report: { summary: { runId: 'run-29' } }, metadata: { checkedAt: date } }));
  assert.doesNotThrow(() => assertPublishable({ checkpoint, report: { summary: { runId: 'run-29' } }, metadata: live }));
});

test('ham ve doğrulanan veri normal görünürken yayında yalnızca birkaç güncel fiyat kalması engellenir', () => {
  const date = '2026-11-29';
  const checkpoint = { date, history: [{ date, responding: 140, priceSources: 130, rows: 18_000, acceptedRows: 14_000 }] };
  const products = Array.from({ length: 8_000 }, (_, index) => ({ business: `Mağaza ${index % 125}`,
    price: 350, grams: 250, priceVerifiedAt: date, priceStale: index >= 200 }));
  const broken = assessPublication(checkpoint, products, { freshPriceBusinesses: 125, totalRows: 8_000 });
  assert.equal(broken.accepted, false);
  assert.equal(broken.visiblePriceRows, 200);
  assert.equal(broken.minimumRows, 1_680);
  for (const row of products) row.priceStale = false;
  assert.equal(assessPublication(checkpoint, products, { freshPriceBusinesses: 125, totalRows: 8_000 }).accepted, true);

  checkpoint.history.unshift({ date: '2026-11-28', visiblePriceRows: 7_500, visiblePriceBusinesses: 125 });
  const shrunk = assessPublication(checkpoint, products.slice(0, 4_000), { freshPriceBusinesses: 125, totalRows: 4_000 });
  assert.equal(shrunk.accepted, false);
  assert.equal(shrunk.minimumRows, 6_000);
});

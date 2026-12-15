import test from 'node:test';
import assert from 'node:assert/strict';
import { cadence, sourceLosses, scheduleStatus } from './continuity.mjs';

const date = n => '2026-12-' + String(n).padStart(2, '0');
test('yedek saatleri dosyadan okunur, kabul edilmiş güne yeni toplama önerilmez', () => {
  const source = "    - cron: '17 5,6,7 * * *' # UTC";
  const inspect = (hour, day) => scheduleStatus(source, { date: date(day) }, new Date(date(14) + 'T' + hour + 'Z'));
  assert.deepEqual(inspect('04:00', 13).times, ['08:17', '09:17', '10:17']);
  assert.equal(inspect('05:18', 13).nextSlot, '09:17');
  assert.equal(inspect('06:18', 13).nextSlot, '10:17');
  assert.equal(inspect('07:18', 13).pastLastSlotWithoutData, true);
  assert.equal(inspect('07:18', 14).pastLastSlotWithoutData, false);
  assert.equal(inspect('04:18', 14).nextSlot, null);
});
const runs = Array.from({ length: 14 }, (_, i) => ({
  runId: i + 1, runDate: date(i + 1), finishedAt: date(i + 1) + 'T06:00Z', startedAt: date(i + 1) + 'T05:30Z'
}));
const entries = (name, values) => values.flatMap((value, i) => value === null ? [] : [
  { runId: i + 1, roasterSlug: name, rows: value === 'none' ? 0 : 20,
    acceptedRows: value === 'none' ? 0 : value }
]);
const group = (name, latest) => entries(name, [...Array(11).fill(12), ...latest]);
const alerts = (items, history = runs) => sourceLosses(history, items, date(14)).alerts;

test('üç farklı gün süren kayıp ve daralma, ham satır ve fiyat bazında ayrılır', () => {
  assert.equal(alerts(group('A', [null, null, null]))[0].reason, 'missing_source');
  assert.equal(alerts(group('B', [0, 0, 0]))[0].reason, 'no_verified_prices');
  assert.equal(alerts(group('C', [5, 5, 6]))[0].reason, 'reduced_prices');
  const [lost] = alerts(entries('D', Array(14).fill('none')));
  assert.equal(lost.reason, 'no_rows');
  assert.equal(lost.noRows, 14);
  for (const sample of [undefined, 7, 12]) assert.deepEqual(alerts(group('E', [0, sample, 0])), []);
});

test('eksik koşu tek satıcıya mal edilmez, yeniden deneme ayrı gün sayılmaz', () => {
  const samples = group('A', [0, 0, 0]);
  assert.deepEqual(alerts(samples, runs.filter(r => r.runId !== 13)), []);
  const extra = { ...runs.at(-1), runId: 15 };
  const ok = { runId: 15, rows: 12, acceptedRows: 12, roasterSlug: 'A' };
  assert.deepEqual(alerts([ok, ...samples], [...runs, extra]), []);
  assert.deepEqual(alerts([...samples, ok], [...runs, extra]), []);
  assert.deepEqual(alerts([{ ...ok, acceptedRows: 0 }], [...runs, extra]), []);
});

test('İstanbul günü, gece yarısı, tekrarlı ve 24 saati aşan koşular ayrılır', () => {
  const midnight = { startedAt: date(11) + 'T22:00Z', finishedAt: date(11) + 'T22:10Z' };
  const result = cadence([midnight, runs.at(-1), runs.at(-1)], date(14), 3);
  assert.deepEqual(result.missing, [date(13)]);
  assert.deepEqual(result.repeated, [{ day: date(14), count: 2 }]);
  assert.equal(result.recorded, 2);
  assert.equal(result.longIntervals[0].minutes, 3330);
  assert.deepEqual(result.starts[0], { day: date(12), time: '01:00' });
  assert.deepEqual(cadence(runs, date(14), 14).longIntervals, []);
});

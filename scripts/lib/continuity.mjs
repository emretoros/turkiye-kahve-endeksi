import { istanbulDate } from './collection-health.mjs';

const oneDay = 86400000;
function daysThrough(date, length) {
  return Array.from({ length }, (_, i) =>
    new Date(Date.parse(date) - (length - i - 1) * oneDay).toISOString().slice(0, 10));
}

// Only completed, recorded runs count. Older runs predate the runDate field.
function byDate(runs, dates) {
  const grouped = new Map(dates.map(date => [date, []]));
  for (const run of runs) {
    if (!Number.isFinite(Date.parse(run.finishedAt))) continue;
    grouped.get(run.runDate || istanbulDate(run.finishedAt))?.push(run);
  }
  return grouped;
}

export function cadence(runs, date, length = 15) {
  const days = byDate(runs, daysThrough(date, length));
  const missing = [], repeated = [], longIntervals = [], starts = [];
  const clock = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  let previous;
  for (const [day, entries] of days) {
    if (!entries.length) missing.push(day);
    if (entries.length > 1) repeated.push({ day, count: entries.length });
    const times = entries.map(r => Date.parse(r.startedAt)).filter(Number.isFinite);
    if (!times.length) continue;
    const start = Math.min(...times);
    starts.push({ day, time: clock.format(start) });
    if (previous && start - previous.start > oneDay) {
      longIntervals.push({ from: previous.day, through: day, minutes: Math.floor((start - previous.start) / 60000) });
    }
    previous = { day, start };
  }
  return { through: date, days: length, recorded: length - missing.length, missing, repeated, longIntervals, starts };
}

function median(numbers) {
  const sorted = numbers.slice().sort((a, b) => a - b);
  const n = sorted.length;
  return (sorted[Math.floor(n / 2)] + sorted[Math.floor((n - 1) / 2)]) / 2;
}

// Track missing businesses as well as explicit zeroes. A missing *run* is
// reported under cadence, never as a failure by every business on that date.
export function sourceLosses(runs, health, date, length = 14) {
  const days = byDate(runs, daysThrough(date, length));
  const dates = [...days.keys()];
  const dateByRun = new Map();
  for (const [day, entries] of days) for (const run of entries) dateByRun.set(run.runId, day);
  const sources = new Map();
  for (const item of health) {
    const day = dateByRun.get(item.runId);
    if (!day || !item.roasterSlug) continue;
    if (!sources.has(item.roasterSlug)) sources.set(item.roasterSlug, new Map());
    const samples = sources.get(item.roasterSlug);
    // Never sum retries. Keep the best verified count and best raw count per day.
    const previous = samples.get(day);
    const verified = Number.isSafeInteger(item.acceptedRows) ? item.acceptedRows : null;
    samples.set(day, {
      rows: Math.max(previous?.rows ?? 0, item.rows),
      verified: verified === null ? previous?.verified ?? null : Math.max(previous?.verified ?? 0, verified)
    });
  }
  const alerts = [];
  for (const [business, samples] of sources) {
    const first = dates.findIndex(day => samples.has(day));
    const window = dates.slice(first).map(day => days.get(day).length
      ? samples.get(day) ?? { rows: 0, verified: 0, absent: true } : null);
    const streak = predicate => {
      let count = 0;
      for (let i = window.length - 1; i >= 0 && window[i] && predicate(window[i]); --i) count++;
      return count;
    };
    const absentDays = streak(s => s.absent);
    const noRows = streak(s => s.rows === 0);
    const noPrices = streak(s => s.verified === 0);
    const baseline = window.slice(-10, -3).map(s => s?.verified).filter(n => n > 0);
    const reference = baseline.length >= 3 ? median(baseline) : null;
    const collapse = reference !== null && streak(s => s.verified !== null && s.verified <= reference / 2) >= 3;
    const reason = absentDays >= 3 ? 'missing_source' : noRows >= 3 ? 'no_rows'
      : noPrices >= 3 ? 'no_verified_prices' : collapse ? 'reduced_prices' : null;
    if (reason) alerts.push({ business, reason, absentDays, noRows, noPrices, reference,
      latest: window.at(-1)?.verified ?? null });
  }
  return { through: date, days: length, businesses: sources.size,
    alerts: alerts.sort((a, b) => b.noRows - a.noRows || a.business.localeCompare(b.business, 'tr')) };
}

export function continuity(runs, health, date) {
  return { cadence: cadence(runs, date), sources: sourceLosses(runs, health, date) };
}

// This is a read-only view of the daily cron declared in update-prices.yml.
// It cannot dispatch a run. A timestamp alone never identifies its trigger.
export function scheduleStatus(workflow, checkpoint, now = new Date()) {
  const match = workflow.match(/^\s*- cron:\s*['"](\d+) (\d+(?:,\d+)*) \* \* \*['"]/m);
  const today = istanbulDate(now);
  const clock = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const times = match ? match[2].split(',').map(hour =>
    clock.format(new Date(today + 'T' + hour.padStart(2, '0') + ':' + match[1].padStart(2, '0') + ':00Z'))
  ).sort() : [];
  const time = clock.format(now);
  const accepted = checkpoint?.date === today;
  return { today, time, times, accepted, lastAccepted: checkpoint?.date ?? null,
    nextSlot: accepted ? null : times.find(slot => slot > time) ?? null,
    pastLastSlotWithoutData: Boolean(!accepted && times.length && time >= times.at(-1)) };
}

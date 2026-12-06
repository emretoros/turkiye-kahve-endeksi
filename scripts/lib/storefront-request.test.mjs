import test from 'node:test';
import assert from 'node:assert/strict';
import { createStorefrontRequest } from './storefront-request.mjs';

const EPOCH = Date.UTC(2026, 10, 30, 8);

function mockClock() {
  let elapsed = 0;
  return {
    now: () => EPOCH + elapsed,
    sleep: async (milliseconds) => { elapsed += milliseconds; },
    elapsed: () => elapsed
  };
}

const response = (status, retryAfter) => ({
  ok: status === 200,
  status,
  statusText: { 200: 'OK', 403: 'Forbidden', 429: 'Too Many Requests' }[status],
  headers: { get: (name) => name === 'retry-after' ? retryAfter : null },
  text: async () => '{"valid":true}'
});

test('a paced host shares one in-flight request and start spacing across www and bare URLs', async () => {
  const clock = mockClock();
  let finishBody;
  let signalBodyStarted;
  const bodyStarted = new Promise((resolve) => { signalBodyStarted = resolve; });
  const slowBody = new Promise((resolve) => { finishBody = resolve; });
  const starts = [];
  const request = createStorefrontRequest({ ...clock, fetchImpl: async () => {
    starts.push(clock.elapsed());
    if (starts.length === 1) {
      return { ...response(200), text: () => { signalBodyStarted(); return slowBody; } };
    }
    return response(200);
  } });
  const first = request('https://www.kahve.com/catalog');
  await bodyStarted;
  const second = request('https://kahve.com/catalog/page-2');
  await Promise.resolve();
  assert.deepEqual(starts, [0]);

  finishBody('{"valid":true}');
  assert.deepEqual(await Promise.all([first, second]), [{ valid: true }, { valid: true }]);
  assert.deepEqual(starts, [0, 1500]);
});

test('an unknown host respects Retry-After seconds and HTTP dates before repeating and pacing', async () => {
  const clock = mockClock();
  const starts = [];
  const firstParty = 'https://merchant.example/product';
  const choices = [response(429, '7'), response(429, new Date(EPOCH + 19_000).toUTCString()), response(200), response(200)];
  const request = createStorefrontRequest({ ...clock, fetchImpl: async () => {
    starts.push(clock.elapsed());
    return choices.shift();
  } });

  await request(firstParty);
  await request(firstParty);
  assert.deepEqual(starts, [0, 7000, 19_000, 20_500]);
});

test('repeated 429s without Retry-After back off and do not continue probing the same host', async () => {
  const clock = mockClock();
  const starts = [];
  const request = createStorefrontRequest({ ...clock, fetchImpl: async () => {
    starts.push(clock.elapsed());
    return response(429);
  } });
  const url = 'https://merchant.example/products';
  const stopped = (error) => error.status === 429 && error.terminal && error.retryAt === new Date(EPOCH + 35_000).toISOString();
  await assert.rejects(request(url), stopped);
  await assert.rejects(request(url + '/other-path'), stopped);
  assert.deepEqual(starts, [0, 5000, 15_000]);
});

test('a long Retry-After does not cause any additional requests or block other merchants', async () => {
  const clock = mockClock();
  const urls = [];
  const request = createStorefrontRequest({ ...clock, fetchImpl: async (url) => {
    urls.push(url);
    return url.includes('sanalbaharat.com') ? response(429, '120') : response(200);
  } });
  const first = 'https://sanalbaharat.com/collection';
  const second = 'https://other.example/product';
  await assert.rejects(request(first), (error) =>
    error.status === 429 && error.terminal && error.retryAt === new Date(EPOCH + 120_000).toISOString());
  await assert.rejects(request(first + '/more'), (error) => error.status === 429 && error.terminal);
  assert.deepEqual(await request(second), { valid: true });
  assert.deepEqual(urls, [first, second]);
  assert.equal(clock.elapsed(), 0);
});

test('a host budget does not permit a request scheduled after the deadline', async () => {
  const clock = mockClock();
  const starts = [];
  const request = createStorefrontRequest({ ...clock, pacedHostBudgetMs: 2100, fetchImpl: async () => {
    starts.push(clock.elapsed());
    return response(200);
  } });
  const url = 'https://ordinariuscoffee.com/product';
  await request(url);
  await request(url);
  await assert.rejects(request(url), (error) =>
    error.terminal && /bekleme süresi doldu/.test(error.message));
  assert.deepEqual(starts, [0, 1500]);
});

test('403 is returned without a retry even for an enumerated request', async () => {
  const clock = mockClock();
  let requests = 0;
  const request = createStorefrontRequest({ ...clock, fetchImpl: async () => {
    requests += 1;
    return response(403);
  } });
  await assert.rejects(request('https://espressoperfetto.com/product', { retry: true }), (error) =>
    error.status === 403 && error.message === '403 Forbidden');
  assert.equal(requests, 1);
  assert.equal(clock.elapsed(), 0);
});

test('a timed-out product body pauses the host and gets one fresh read', async () => {
  const clock = mockClock();
  const starts = [];
  const request = createStorefrontRequest({ ...clock, fetchImpl: async () => {
    starts.push(clock.elapsed());
    if (starts.length === 1) return { ...response(200), async text() {
      await clock.sleep(15000);
      throw new DOMException('slow body', 'TimeoutError');
    } };
    return response(200);
  } });
  const url = 'https://www.kahve.com/urun/coffee';
  assert.deepEqual(await request(url, { retry: true }), { valid: true });
  await request('https://kahve.com/next');
  assert.deepEqual(starts, [0, 20000, 21500]);
});

test('a body AbortError retries only for an expired timer, within the remaining host budget', async t => {
  const clock = mockClock();
  const timeouts = [];
  t.mock.method(AbortSignal, 'timeout', ms => {
    timeouts.push(ms);
    return timeouts.length === 1
      ? AbortSignal.abort(new DOMException('timer', 'TimeoutError'))
      : new AbortController().signal;
  });
  const request = createStorefrontRequest({ ...clock, pacedHostBudgetMs: 45000, fetchImpl: async () => {
    if (timeouts.length === 2) return response(200);
    return { ...response(200), async text() {
      await clock.sleep(15000);
      throw new DOMException('aborted', 'AbortError');
    } };
  } });
  const url = 'https://kahve.com/urun/a';
  await request(url, { retry: true });
  assert.deepEqual(timeouts, [15000, 25000]);
  await assert.rejects(request(url, { retry: true }), { name: 'AbortError' });
  assert.equal(timeouts.length, 3);
});

test('an invalid product certificate stops the affected origin without blocking valid sibling hosts', async () => {
  const clock = mockClock();
  const calls = [];
  const request = createStorefrontRequest({ ...clock, fetchImpl: async url => {
    calls.push(url);
    if (url.includes('www.')) throw new TypeError('fetch failed', { cause: { code: 'CERT_HAS_EXPIRED' } });
    return response(200);
  } });
  const base = 'https://www.sanalbaharat.com/urun/';
  const failed = await Promise.allSettled(['a', 'b', 'c'].map(p => request(base + p, { retry: true })));
  assert.ok(failed.every(({ reason }) => reason?.terminal && /CERT_HAS_EXPIRED/.test(reason.message)));
  assert.deepEqual(await request('https://sanalbaharat.com/'), { valid: true });
  assert.deepEqual(calls, [base + 'a', 'https://sanalbaharat.com/']);
});

test('a persistent outage gets one retry until a successful read resets the host', async () => {
  const clock = mockClock();
  const starts = [];
  const request = createStorefrontRequest({ ...clock, fetchImpl: async () => {
    starts.push(clock.elapsed());
    if ([4, 6].includes(starts.length)) return response(200);
    throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
  } });
  const get = path => request('https://www.ordinariuscoffee.com/urun/' + path, { retry: true });
  await assert.rejects(get('a'), /ECONNRESET/);
  await assert.rejects(get('b'), /ECONNRESET/);
  assert.deepEqual(await get('c'), { valid: true });
  assert.deepEqual(await get('d'), { valid: true });
  assert.deepEqual(starts, [0, 5000, 6500, 8000, 9500, 14500]);
});

test('a timeout cannot extend the host budget or trigger a late retry', async () => {
  const clock = mockClock();
  let calls = 0;
  const request = createStorefrontRequest({ ...clock, pacedHostBudgetMs: 18000, fetchImpl: async () => {
    calls++;
    await clock.sleep(15000);
    throw new DOMException('slow response', 'TimeoutError');
  } });
  await assert.rejects(request('https://sanalbaharat.com/urun/a', { retry: true }),
    err => err.terminal && err.status === null);
  assert.equal(calls, 1);
  assert.equal(clock.elapsed(), 15000);
});

test('an isolated network failure on a non-retryable probe is reported immediately', async () => {
  const clock = mockClock();
  let calls = 0;
  const request = createStorefrontRequest({ ...clock, fetchImpl: async () => {
    calls++;
    throw new TypeError('fetch failed', { cause: { code: 'UND_ERR_SOCKET' } });
  } });
  await assert.rejects(request('https://merchant.example/'), /UND_ERR_SOCKET/);
  assert.equal(calls, 1);
  assert.equal(clock.elapsed(), 0);
});

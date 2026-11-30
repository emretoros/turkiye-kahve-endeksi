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

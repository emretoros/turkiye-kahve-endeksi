import { setTimeout as sleepFor } from 'node:timers/promises';

const USER_AGENT = process.env.SCRAPER_UA
  || 'CekirdekBulBot/1.0 (+https://cekirdekbul.com/bot; fiyat endeksi)';

const RATE_LIMITED_STOREFRONTS = [
  'kahve.com', 'ordinariuscoffee.com', 'sanalbaharat.com', 'espressoperfetto.com',
  'hadcoffeeroaster.com', 'hadcoffee.net', 'crowcoffee.co', 'fahrenheitcoffeeroastery.com'
];
const TRANSIENT_STATUS = new Set([408, 500, 502, 503, 504]);
const ONE_MINUTE = 60_000;

export class StorefrontRequestError extends Error {
  constructor(status, message, { terminal = false, retryAt = null } = {}) {
    super(message);
    this.name = 'StorefrontRequestError';
    this.status = status;
    this.terminal = terminal;
    this.retryAt = retryAt == null ? null : new Date(retryAt).toISOString();
  }
}

function retryAfterMs(response, now) {
  const value = response.headers?.get('retry-after')?.trim();
  if (!value) return null;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  // HTTP dates are not local wall-clock times.
  if (!/GMT$/i.test(value)) return null;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

function statusMessage(response) {
  return [response.status, response.statusText].filter(Boolean).join(' ');
}

export function createStorefrontRequest({
  pacedHosts = RATE_LIMITED_STOREFRONTS,
  intervalMs = 1500,
  pacedHostBudgetMs = 10 * ONE_MINUTE,
  dynamicHostBudgetMs = 5 * ONE_MINUTE,
  maxCooldownMs = ONE_MINUTE,
  initialBackoffMs = 5000,
  now = Date.now,
  sleep = sleepFor,
  fetchImpl = (...args) => globalThis.fetch(...args)
} = {}) {
  const pacedSet = new Set(pacedHosts);
  const hosts = new Map();

  function hostState(url) {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    if (!hosts.has(host)) {
      const paced = pacedSet.has(host);
      hosts.set(host, {
        paced, budgetMs: paced ? pacedHostBudgetMs : dynamicHostBudgetMs,
        deadline: null, lastStart: -Infinity,
        active: 0, idle: null, endIdle: null, cooldownUntil: 0,
        consecutiveLimits: 0, stopped: null
      });
    }
    return hosts.get(host);
  }

  async function acquire(state) {
    for (;;) {
      if (state.stopped) throw state.stopped;
      const instant = now();
      if (state.paced) {
        state.deadline ??= instant + state.budgetMs;
        const nextStart = Math.max(instant, state.lastStart + intervalMs, state.cooldownUntil);
        if (nextStart >= state.deadline) {
          state.stopped = new StorefrontRequestError(state.consecutiveLimits ? 429 : null,
            'Mağaza taraması için ayrılan bekleme süresi doldu', { terminal: true });
          throw state.stopped;
        }
        if (state.active) {
          await state.idle;
          continue;
        }
        if (nextStart > instant) {
          await sleep(nextStart - instant);
          continue;
        }
      }
      if (state.active === 0) state.idle = new Promise((resolve) => { state.endIdle = resolve; });
      state.active += 1;
      state.lastStart = instant;
      return instant;
    }
  }

  function noteLimit(state, response) {
    const instant = now();
    state.paced = true;
    state.deadline ??= instant + state.budgetMs;
    state.consecutiveLimits += 1;
    const requestedDelay = retryAfterMs(response, instant);
    const backoff = initialBackoffMs * 2 ** Math.min(state.consecutiveLimits - 1, 6);
    const delay = Math.max(requestedDelay ?? 0, backoff);
    state.cooldownUntil = Math.max(state.cooldownUntil, instant + delay);

    if (delay > maxCooldownMs || state.cooldownUntil >= state.deadline || state.consecutiveLimits >= 3) {
      const serverDelay = requestedDelay != null && requestedDelay > maxCooldownMs;
      const message = serverDelay
        ? '429 Too Many Requests (Retry-After bu tarama için fazla uzun)'
        : '429 Too Many Requests (mağaza bekleme veya deneme sınırı)';
      const deadline = Math.min(state.cooldownUntil, 8.64e15);
      state.stopped = new StorefrontRequestError(429, message, { terminal: true, retryAt: deadline });
    }
  }

  return async function request(url, { type = 'json', timeout = 15000, retry = false } = {}) {
    const state = hostState(url);
    let transientRetried = false;
    let rateLimits = 0;
    for (;;) {
      const startedAt = await acquire(state);
      let transientDelay = null;
      try {
        const requestTimeout = state.deadline == null ? timeout : Math.min(timeout, state.deadline - startedAt);
        const response = await fetchImpl(url, {
          headers: { 'user-agent': USER_AGENT, accept: type === 'json' ? 'application/json' : 'text/html' },
          redirect: 'follow',
          signal: AbortSignal.timeout(Math.max(1, Math.floor(requestTimeout)))
        });
        if (response.ok) {
          const text = await response.text();
          if (!state.stopped && startedAt >= state.cooldownUntil) state.consecutiveLimits = 0;
          if (type !== 'json') return text;
          try {
            return JSON.parse(text);
          } catch {
            const looksLikeHtml = /^\s*<(!doctype|html)/i.test(text);
            throw new Error(looksLikeHtml
              ? 'JSON yerine HTML döndü (muhtemelen bot koruması/yönlendirme)'
              : 'JSON ayrıştırılamadı: ' + text.slice(0, 80).replace(/\s+/g, ' '));
          }
        }

        if (response.status === 429) {
          rateLimits += 1;
          noteLimit(state, response);
          if (response.body) await response.body.cancel().catch(() => {});
          if (state.stopped) throw state.stopped;
          if (rateLimits >= 3) {
            throw new StorefrontRequestError(429, statusMessage(response), { retryAt: state.cooldownUntil });
          }
          continue;
        }

        if (response.body) await response.body.cancel().catch(() => {});
        if (retry && !transientRetried && TRANSIENT_STATUS.has(response.status)) {
          const delay = retryAfterMs(response, now()) ?? 250;
          if (delay <= 1000) transientDelay = delay;
        }
        if (transientDelay == null) throw new StorefrontRequestError(response.status, statusMessage(response));
        transientRetried = true;
      } finally {
        state.active -= 1;
        if (state.active === 0) state.endIdle();
      }
      await sleep(transientDelay);
    }
  };
}

export const storefrontRequest = createStorefrontRequest();

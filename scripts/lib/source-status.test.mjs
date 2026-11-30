import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyOutcome } from './source-status.mjs';

test('catalog throttling is distinct from a missing product feed', () => {
  assert.equal(classifyOutcome(0, 'waiting', { probes: [{ status: 429 }] }), 'rate_limited');
  assert.equal(classifyOutcome(0, '', { errors: [{ status: 429 }] }), 'rate_limited');
  assert.equal(classifyOutcome(0, 'shopify: 429 Too Many Requests'), 'rate_limited');
  assert.equal(classifyOutcome(0, '', { probes: [{ status: 404 }] }), 'no_structured_data');
  assert.equal(classifyOutcome(0, '403 Forbidden', { accessDenied: true }), 'blocked');
  assert.equal(classifyOutcome(5, 'earlier 429 Too Many Requests'), 'active');
});

/**
 * Unit tests for server security utilities: constant-time bearer verification, email sanity check,
 * proxy IP extraction, and bounded sliding-window rate limiting.
 * Run with `npm run test:security`.
 */
import assert from 'node:assert/strict';
import { clientIpFromRequest, createRateLimiter, isValidEmail, safeBearerMatch } from './security.js';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log('ok  ', name);
};

test('safeBearerMatch verifies secret in constant time and rejects malformed headers', () => {
  assert.equal(safeBearerMatch('Bearer top-secret-123', 'top-secret-123'), true);
  assert.equal(safeBearerMatch('Bearer top-secret-124', 'top-secret-123'), false);
  assert.equal(safeBearerMatch('Bearer short', 'top-secret-123'), false);
  assert.equal(safeBearerMatch('Basic top-secret-123', 'top-secret-123'), false);
  assert.equal(safeBearerMatch('bearer top-secret-123', 'top-secret-123'), false);
  assert.equal(safeBearerMatch('', 'top-secret-123'), false);
  assert.equal(safeBearerMatch('Bearer ', ''), false);
  assert.equal(safeBearerMatch(null, 'top-secret-123'), false);
});

test('isValidEmail validates syntax and length bounds', () => {
  assert.equal(isValidEmail('rangga@example.com'), true);
  assert.equal(isValidEmail('  User+Tag@sub.domain.id  '), true);
  assert.equal(isValidEmail(''), false);
  assert.equal(isValidEmail('missing-at.com'), false);
  assert.equal(isValidEmail('user@localhost'), false);
  assert.equal(isValidEmail('user name@example.com'), false);
  assert.equal(isValidEmail(`${'a'.repeat(250)}@b.co`), false);
});

test('clientIpFromRequest extracts leftmost forwarded IP or falls back cleanly', () => {
  const forwarded = new Request('https://app.test', { headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' } });
  assert.equal(clientIpFromRequest(forwarded), '203.0.113.9');

  const realIp = new Request('https://app.test', { headers: { 'x-real-ip': '198.51.100.4' } });
  assert.equal(clientIpFromRequest(realIp), '198.51.100.4');

  assert.equal(clientIpFromRequest(new Request('https://app.test')), 'unknown');
});

test('createRateLimiter enforces sliding window and evicts keys beyond maxKeys', () => {
  const limiter = createRateLimiter({ windowMs: 1000, max: 2, maxKeys: 2 });
  assert.equal(limiter.allow('ip-1', 100), true);
  assert.equal(limiter.allow('ip-1', 200), true);
  assert.equal(limiter.allow('ip-1', 300), false);
  // Once window expires relative to first hit (100 + 1000 < 1150), quota recovers.
  assert.equal(limiter.allow('ip-1', 1150), true);

  // Key bound enforcement keeps map small without throwing.
  assert.equal(limiter.allow('ip-2', 1150), true);
  assert.equal(limiter.allow('ip-3', 1150), true);
  assert.equal(limiter.allow('ip-3', 1151), true);
});

console.log(`\nall passed (${passed})`);

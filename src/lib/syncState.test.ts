import test from 'node:test';
import assert from 'node:assert/strict';
import {
  apiErrorTitle,
  classifyClientSyncError,
  deriveSyncOutcome,
  formatSyncSummary,
  getSyncButtonState,
  type SyncLog,
} from './syncState';

const NOW = Date.parse('2026-11-30T15:00:00Z');

test('classifyClientSyncError distinguishes auth, rate limit, label, network, and generic API failures', () => {
  assert.equal(classifyClientSyncError(new Error('google_not_connected: Connect your Google account')).code, 'auth_error');
  assert.equal(classifyClientSyncError(new Error('Gmail API 401: Unauthorized')).stage, 'auth');
  assert.equal(classifyClientSyncError(new Error('429 Too Many Requests / quota exceeded')).code, 'rate_limit');
  assert.equal(classifyClientSyncError(new Error('Gmail label "Receipts" not found.')).code, 'label_missing');
  assert.equal(classifyClientSyncError(new Error('Failed to fetch: network timeout')).code, 'network_error');
  assert.equal(classifyClientSyncError(new Error('Gmail API 400: Bad Request')).code, 'api_error');
  assert.equal(apiErrorTitle('auth_error'), 'Google auth failed');
  assert.equal(apiErrorTitle('network_error'), 'API connection failed');
});

test('deriveSyncOutcome separates partial, parse_error, api_error, ok, and no_new_data', () => {
  assert.equal(deriveSyncOutcome({ imported: 0, parseErrors: 0, more: true }), 'partial');
  assert.equal(deriveSyncOutcome({ imported: 2, parseErrors: 1, more: false }), 'parse_error');
  assert.equal(deriveSyncOutcome({ imported: 0, parseErrors: 0, outcome: 'api_error' }), 'api_error');
  assert.equal(deriveSyncOutcome({ imported: 3, parseErrors: 0 }), 'ok');
  assert.equal(deriveSyncOutcome({ imported: 0, parseErrors: 0 }), 'no_new_data');
});

test('getSyncButtonState returns clear visual state for every sync outcome', () => {
  const disconnected = getSyncButtonState({ label_name: null, last_synced_at: null, last_sync_status: null }, { nowMs: NOW });
  assert.equal(disconnected.state, 'disconnected');
  assert.equal(disconnected.label, 'Connect Gmail');

  const syncing = getSyncButtonState(
    { label_name: '__auto__', last_synced_at: null, last_sync_status: 'api_error' },
    { syncing: true, nowMs: NOW },
  );
  assert.equal(syncing.state, 'syncing');
  assert.equal(syncing.label, 'Syncing…');

  const apiFailLog: SyncLog = {
    at: '2026-11-30T14:58:00Z',
    outcome: 'api_error',
    durationMs: 320,
    matched: 0,
    scanned: 0,
    imported: 0,
    skipped: 0,
    duplicates: 0,
    reversed: 0,
    parseErrors: 0,
    apiError: { code: 'network_error', stage: 'api', message: 'Gmail API 503: Service Unavailable' },
    errors: [{ stage: 'api', code: 'network_error', message: 'Gmail API 503: Service Unavailable' }],
  };
  const apiFail = getSyncButtonState(
    { label_name: '__auto__', last_synced_at: '2026-11-30T12:00:00Z', last_sync_status: 'api_error', last_sync_log: apiFailLog },
    { nowMs: NOW },
  );
  assert.equal(apiFail.state, 'api_error');
  assert.equal(apiFail.tone, 'red');
  assert.equal(apiFail.icon, 'alert');
  assert.equal(apiFail.label, 'Sync API error');
  assert.match(apiFail.detail, /API connection failed/);

  const authFail = getSyncButtonState(
    { label_name: '__auto__', last_synced_at: null, last_sync_status: 'ok' },
    { liveError: { code: 'auth_error', stage: 'auth', message: 'google_not_connected' }, nowMs: NOW },
  );
  assert.equal(authFail.state, 'api_error');
  assert.equal(authFail.label, 'Gmail auth error');

  const parseFailLog: SyncLog = {
    at: '2026-11-30T14:59:00Z',
    outcome: 'parse_error',
    durationMs: 410,
    matched: 10,
    scanned: 2,
    imported: 1,
    skipped: 1,
    duplicates: 0,
    reversed: 0,
    parseErrors: 1,
    apiError: null,
    errors: [{ id: 'm1', subject: 'Unknown bank email', from: 'Bank', stage: 'parse', code: 'no_amount', message: 'No transaction amount detected' }],
  };
  const parseFail = getSyncButtonState(
    { label_name: 'Finance Tracker', last_synced_at: '2026-11-30T14:59:00Z', last_sync_status: 'parse_error', last_sync_log: parseFailLog },
    { nowMs: NOW },
  );
  assert.equal(parseFail.state, 'parse_error');
  assert.equal(parseFail.tone, 'amber');
  assert.equal(parseFail.icon, 'alert');
  assert.equal(parseFail.label, '1 parse error');
  assert.match(parseFail.detail, /Unknown bank email/);

  const noNewLog: SyncLog = {
    at: '2026-11-30T14:59:30Z',
    outcome: 'no_new_data',
    durationMs: 120,
    matched: 12,
    scanned: 0,
    imported: 0,
    skipped: 0,
    duplicates: 0,
    reversed: 0,
    parseErrors: 0,
    apiError: null,
    errors: [],
  };
  const noNew = getSyncButtonState(
    { label_name: '__auto__', last_synced_at: '2026-11-30T14:59:30Z', last_sync_status: 'no_new_data', last_sync_log: noNewLog },
    { nowMs: NOW },
  );
  assert.equal(noNew.state, 'no_new_data');
  assert.equal(noNew.icon, 'check');
  assert.equal(noNew.label, 'Synced · No new data');

  const okFreshLog: SyncLog = { ...noNewLog, outcome: 'ok', scanned: 2, imported: 2 };
  const okFresh = getSyncButtonState(
    { label_name: '__auto__', last_synced_at: '2026-11-30T14:55:00Z', last_sync_status: 'ok', last_sync_log: okFreshLog },
    { nowMs: NOW },
  );
  assert.equal(okFresh.state, 'ok');
  assert.equal(okFresh.tone, 'good');
  assert.equal(okFresh.label, 'Synced · +2 new');
});

test('formatSyncSummary produces distinct headlines for parse_error, no_new_data, and ok', () => {
  const s1 = formatSyncSummary({ imported: 0, skipped: 0, scanned: 0, parseErrors: 0 }, true);
  assert.equal(s1.outcome, 'no_new_data');
  assert.match(s1.headline, /no new data/i);

  const s2 = formatSyncSummary({ imported: 1, skipped: 1, scanned: 2, parseErrors: 1 }, true);
  assert.equal(s2.outcome, 'parse_error');
  assert.match(s2.headline, /1 parsing error/i);

  const s3 = formatSyncSummary({ imported: 3, skipped: 0, scanned: 3, parseErrors: 0 }, true);
  assert.equal(s3.outcome, 'ok');
  assert.match(s3.headline, /Imported 3 new receipts/i);
});

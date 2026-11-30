import type { GmailConnection } from './backend';
import type { SyncResult } from './gmail';

export type SyncOutcome = 'ok' | 'no_new_data' | 'parse_error' | 'api_error' | 'partial';

export type SyncApiErrorCode = 'auth_error' | 'rate_limit' | 'label_missing' | 'network_error' | 'api_error';

export type SyncApiError = {
  code: SyncApiErrorCode | string;
  stage: 'auth' | 'api' | 'fetch';
  message: string;
};

export type SyncErrorItem = {
  id?: string;
  subject?: string;
  from?: string;
  stage: 'auth' | 'api' | 'fetch' | 'parse' | 'store';
  code?: string;
  message: string;
};

export type SyncLog = {
  at: string;
  outcome: SyncOutcome;
  durationMs: number;
  matched: number;
  scanned: number;
  imported: number;
  skipped: number;
  duplicates: number;
  reversed: number;
  parseErrors: number;
  apiError?: SyncApiError | null;
  errors: SyncErrorItem[];
};

export type SyncButtonState = 'disconnected' | 'syncing' | 'api_error' | 'parse_error' | 'no_new_data' | 'ok' | 'partial';

export type SyncButtonTone = 'neutral' | 'good' | 'amber' | 'red' | 'clay';

export type SyncButtonPresentation = {
  state: SyncButtonState;
  label: string;
  detail: string;
  tone: SyncButtonTone;
  icon: 'refresh' | 'check' | 'alert';
};

/** Classify an API / network / OAuth error thrown during sync into a structured category. */
export function classifyClientSyncError(err: unknown): SyncApiError {
  const msg = String(err instanceof Error ? err.message : err || 'Unknown sync error').slice(0, 240);
  if (/google_not_connected|invalid_grant|unauthorized|unauthenticated|signed_out|permission|401|403/i.test(msg)) {
    return { code: 'auth_error', stage: 'auth', message: msg };
  }
  if (/quota|rate ?limit|user-rate|too many requests|429/i.test(msg)) {
    return { code: 'rate_limit', stage: 'api', message: msg };
  }
  if (/label .*not found|choose a gmail label/i.test(msg)) {
    return { code: 'label_missing', stage: 'api', message: msg };
  }
  if (/failed to fetch|networkerror|load failed|timed? ?out|offline|econn|enotfound|socket|5\d\d/i.test(msg)) {
    return { code: 'network_error', stage: 'api', message: msg };
  }
  return { code: 'api_error', stage: 'api', message: msg };
}

/** Human-friendly label for an API failure sub-code. */
export function apiErrorTitle(code?: string | null): string {
  switch (code) {
    case 'auth_error':
      return 'Google auth failed';
    case 'rate_limit':
      return 'Gmail rate limit';
    case 'label_missing':
      return 'Gmail label missing';
    case 'network_error':
      return 'API connection failed';
    default:
      return 'Gmail API error';
  }
}

/** Derive canonical outcome from a SyncResult (handles batched multi-round results too). */
export function deriveSyncOutcome(r: Pick<SyncResult, 'outcome' | 'imported' | 'parseErrors' | 'more'>): SyncOutcome {
  if (r.more) return 'partial';
  if ((r.parseErrors ?? 0) > 0 || r.outcome === 'parse_error') return 'parse_error';
  if (r.outcome === 'api_error') return 'api_error';
  if (r.imported > 0) return 'ok';
  return 'no_new_data';
}

/** Short relative time helper usable in pure modules and unit tests. */
export function formatSyncedAgo(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return 'never';
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return 'never';
  const min = Math.max(0, Math.round((nowMs - ts) / 60e3));
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
}

/**
 * Compute the header Sync button's state, label, icon, tone, and tooltip detail
 * distinguishing API connection failures, parsing errors, new imports, and no-new-data syncs.
 */
export function getSyncButtonState(
  gmail: Pick<GmailConnection, 'label_name' | 'last_synced_at' | 'last_sync_status' | 'last_sync_log'>,
  opts?: { syncing?: boolean; liveError?: SyncApiError | null; nowMs?: number },
): SyncButtonPresentation {
  const nowMs = opts?.nowMs ?? Date.now();
  if (!gmail.label_name) {
    return {
      state: 'disconnected',
      label: 'Connect Gmail',
      detail: 'Connect Gmail to automatically import bank and app receipts.',
      tone: 'amber',
      icon: 'refresh',
    };
  }
  if (opts?.syncing) {
    return {
      state: 'syncing',
      label: 'Syncing…',
      detail: 'Checking Gmail for new receipts…',
      tone: 'clay',
      icon: 'refresh',
    };
  }

  const log = gmail.last_sync_log ?? null;
  const status = gmail.last_sync_status ?? null;
  const legacyErr = status && status.startsWith('error') ? status.replace(/^error:\s*/, '') : null;

  // 1. API / connection / auth failure (live client error or persisted server api_error)
  if (opts?.liveError || status === 'api_error' || legacyErr || log?.outcome === 'api_error') {
    const apiErr = opts?.liveError ?? log?.apiError ?? (legacyErr ? classifyClientSyncError(legacyErr) : null);
    const title = apiErrorTitle(apiErr?.code);
    const label = apiErr?.code === 'auth_error' ? 'Gmail auth error' : 'Sync API error';
    return {
      state: 'api_error',
      label,
      detail: `${title}: ${apiErr?.message || 'Unable to reach Gmail API.'}`,
      tone: 'red',
      icon: 'alert',
    };
  }

  // 2. Parsing error(s) encountered during last sync
  if (status === 'parse_error' || log?.outcome === 'parse_error' || (log && log.parseErrors > 0)) {
    const n = log?.parseErrors ?? 0;
    const first = log?.errors.find(e => e.stage === 'parse');
    const countLabel = n > 0 ? `${n} parse ${n === 1 ? 'error' : 'errors'}` : 'Parse error';
    const importedNote = log && log.imported > 0 ? `${log.imported} imported, ` : '';
    const detail = first
      ? `${importedNote}${countLabel} — e.g. “${first.subject || 'email'}”: ${first.message}`
      : `${importedNote}${countLabel} during last sync. Click to view sync log.`;
    return {
      state: 'parse_error',
      label: countLabel,
      detail,
      tone: 'amber',
      icon: 'alert',
    };
  }

  // 3. Partial / rate-limited continuation
  if (status === 'partial' || log?.outcome === 'partial') {
    return {
      state: 'partial',
      label: 'Sync partial',
      detail: log?.apiError
        ? `Paused (${apiErrorTitle(log.apiError.code)}): ${log.apiError.message}`
        : 'Import paused partway through and will continue on the next sync.',
      tone: 'amber',
      icon: 'refresh',
    };
  }

  // 4. Successful sync with no new data
  if (status === 'no_new_data' || log?.outcome === 'no_new_data') {
    const ago = formatSyncedAgo(gmail.last_synced_at ?? log?.at, nowMs);
    return {
      state: 'no_new_data',
      label: 'Synced · No new data',
      detail: `Synced ${ago} — connected cleanly with no new receipts found (${log?.matched ?? 0} checked).`,
      tone: 'neutral',
      icon: 'check',
    };
  }

  // 5. Successful sync with imported transactions
  const ago = formatSyncedAgo(gmail.last_synced_at ?? log?.at, nowMs);
  const imported = log?.imported ?? 0;
  const freshMs = gmail.last_synced_at ? nowMs - new Date(gmail.last_synced_at).getTime() : Infinity;
  const label = imported > 0 && freshMs < 60 * 60e3 ? `Synced · +${imported} new` : `Synced ${ago}`;
  const detail =
    imported > 0
      ? `Synced ${ago} — imported ${imported} new ${imported === 1 ? 'receipt' : 'receipts'}.`
      : `Last synced ${ago}. Click to sync or inspect sync logs.`;
  return {
    state: 'ok',
    label,
    detail,
    tone: imported > 0 && freshMs < 60 * 60e3 ? 'good' : 'neutral',
    icon: 'check',
  };
}

/** Format a human-readable summary for a completed sync run, distinguishing all outcomes. */
export function formatSyncSummary(
  r: SyncResult,
  onVercel: boolean,
): { outcome: SyncOutcome; headline: string; detail: string } {
  if (r.busy) {
    return {
      outcome: 'partial',
      headline: 'Sync already running',
      detail: 'Another sync is currently in progress. Check back in a moment.',
    };
  }
  const outcome = deriveSyncOutcome(r);
  const extras = [
    r.duplicates ? `${r.duplicates} ${r.duplicates === 1 ? 'duplicate' : 'duplicates'} merged` : '',
    r.reversed ? `${r.reversed} cancelled ${r.reversed === 1 ? 'charge' : 'charges'} removed` : '',
  ]
    .filter(Boolean)
    .join(', ');
  const moreNote = r.more
    ? ` ${r.remaining != null ? `${r.remaining} more` : 'More'} to read${r.paused ? ' (Gmail rate limit)' : ''}: ${
        onVercel ? 'press Sync now again or wait for the next auto-sync.' : 'continues automatically in ~2 minutes.'
      }`
    : '';

  if (outcome === 'parse_error') {
    const n = r.parseErrors ?? 1;
    const importedPart = r.imported > 0 ? `Imported ${r.imported} new, but ` : '';
    return {
      outcome,
      headline: `${n} parsing ${n === 1 ? 'error' : 'errors'}`,
      detail: `${importedPart}${n} ${n === 1 ? 'email' : 'emails'} could not be parsed out of ${r.scanned} read${extras ? ` (${extras})` : ''}.${moreNote}`,
    };
  }
  if (outcome === 'no_new_data') {
    return {
      outcome,
      headline: 'Synced — no new data',
      detail:
        r.scanned > 0
          ? `Checked ${r.scanned} ${r.scanned === 1 ? 'email' : 'emails'}; no new transactions to import${extras ? ` (${extras})` : ''}.`
          : 'Connected to Gmail cleanly — already up to date with no new emails.',
    };
  }
  if (outcome === 'partial') {
    return {
      outcome,
      headline: 'Partial sync',
      detail: `Read ${r.scanned}, imported ${r.imported} so far${extras ? ` (${extras})` : ''}.${moreNote}`,
    };
  }
  return {
    outcome: 'ok',
    headline: `Imported ${r.imported} new ${r.imported === 1 ? 'receipt' : 'receipts'}`,
    detail: `Read ${r.scanned} ${r.scanned === 1 ? 'email' : 'emails'}${extras ? `, ${extras}` : ''}.${moreNote}`,
  };
}

import { useEffect, useState } from 'react';
import s from '../styles/ui.module.css';
import { Modal } from './ui';
import { Select } from './Select';
import { Logo } from './Logo';
import { IC, Icon } from './Icon';
import { useData } from '../lib/data';
import { useSettings, type SyncIntervalMin } from '../lib/settings';
import {
  AUTO_LABEL,
  chooseLabel,
  disconnectGmail,
  googleConnectUrl,
  googleDisconnect,
  listLabels,
  previewGmail,
  reimportGmail,
  setGmailPaused,
  SMART_FILTER_QUERY,
  syncAllBatches,
  syncNow,
  syncRange,
  TRUSTED_RECEIPT_DOMAINS,
  type GmailPreview,
  type SyncResult,
} from '../lib/gmail';
import { onVercel } from '../lib/supabase';
import { C } from '../lib/tokens';
import {
  apiErrorTitle,
  classifyClientSyncError,
  formatSyncSummary,
  type SyncApiError,
  type SyncLog,
  type SyncOutcome,
} from '../lib/syncState';

export function syncedAgo(iso: string | null): string {
  if (!iso) return 'never';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60e3);
  if (min < 1) return 'just now';
  if (min < 60) return min + ' min ago';
  const h = Math.round(min / 60);
  if (h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago');
  const d = Math.round(h / 24);
  return d + (d === 1 ? ' day ago' : ' days ago');
}

function nextCheckIn(iso: string | null): string | null {
  if (!iso) return null;
  const diffMin = Math.max(1, Math.round((new Date(iso).getTime() - Date.now()) / 60e3));
  if (diffMin < 60) return `Next check in about ${diffMin} min`;
  const hrs = Math.floor(diffMin / 60);
  const rem = diffMin % 60;
  if (rem < 10) return `Next check in about ${hrs} ${hrs === 1 ? 'hour' : 'hours'}`;
  return `Next check in about ${hrs}h ${rem}m`;
}

const SYNC_INTERVALS: { value: SyncIntervalMin; label: string }[] = [
  { value: 30, label: '30m' },
  { value: 60, label: '1h' },
  { value: 120, label: '2h' },
  { value: 360, label: '6h' },
  { value: 0, label: 'Manual' },
];

export const resultText = (r: SyncResult) => {
  const summary = formatSyncSummary(r, onVercel);
  return `${summary.headline}. ${summary.detail}`;
};

/** What Google's return to the app (?google=…) means. */
const GOOGLE_NOTICE: Record<string, string> = {
  connected: 'Google connected — ready to scan your receipts.',
  cancelled: 'Google connection was cancelled.',
  expired: 'That took a little too long. Please connect Google again.',
  error: "Couldn't connect Google right now. Please try again.",
};

/** Pick the most likely existing receipts label (if any) when switching to Label mode. */
export const suggestLabel = (labels: string[]) =>
  labels.find(l => /receipt|struk|finance|bank|spend|transaksi|expense|keuangan|bayar/i.test(l)) ?? '';

/** Human-friendly outcome phrase for sync log disclosure headers. */
function outcomePhrase(outcome: SyncOutcome): string {
  switch (outcome) {
    case 'ok':
      return 'Synced';
    case 'no_new_data':
      return 'All caught up';
    case 'parse_error':
      return 'Some emails unread';
    case 'api_error':
      return 'Connection error';
    case 'partial':
      return 'Paused partway';
  }
}

export function GmailDialog({
  onClose,
  notice,
  onSyncBusy,
  onSyncError,
}: {
  onClose: () => void;
  notice?: string;
  onSyncBusy?: (busy: boolean) => void;
  onSyncError?: (err: SyncApiError | null) => void;
}) {
  const { gmail, refreshImports, nextAutoSyncAt } = useData();
  const { settings, update } = useSettings();
  const syncOnOpen = settings.syncOnOpen !== false;
  const syncIntervalMin: SyncIntervalMin = settings.syncIntervalMin ?? 120;
  const initialMode: 'auto' | 'label' = !gmail.label_name || gmail.label_name === AUTO_LABEL ? 'auto' : 'label';
  const [mode, setMode] = useState<'auto' | 'label'>(initialMode);
  const [labels, setLabels] = useState<string[] | null>(null);
  const [pick, setPick] = useState(gmail.label_name && gmail.label_name !== AUTO_LABEL ? gmail.label_name : '');
  const [preview, setPreview] = useState<GmailPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [confirmReimport, setConfirmReimport] = useState(false);
  const [progress, setProgress] = useState<SyncResult | null>(null);
  const [copiedFilter, setCopiedFilter] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<SyncApiError | null>(null);
  const [msg, setMsg] = useState<{ outcome: SyncOutcome; headline: string; detail: string } | null>(null);

  const target = mode === 'auto' ? AUTO_LABEL : pick;

  const run = async (what: string, fn: () => Promise<{ outcome: SyncOutcome; headline: string; detail: string } | string>) => {
    const syncOp = what === 'label' || what === 'sync' || what === 'range' || what === 'reimport';
    setBusy(what);
    if (syncOp) {
      onSyncBusy?.(true);
      onSyncError?.(null);
    }
    setErr(null);
    setMsg(null);
    setProgress(null);
    try {
      const out = await fn();
      if (typeof out === 'string') {
        if (out) setMsg({ outcome: 'ok', headline: out, detail: '' });
      } else if (out.headline) {
        setMsg(out);
      }
    } catch (e) {
      const classified = classifyClientSyncError(e);
      setErr(classified);
      if (syncOp) {
        onSyncError?.(classified);
        await refreshImports().catch(() => {});
      }
    } finally {
      setBusy(null);
      if (syncOp) onSyncBusy?.(false);
      setProgress(null);
    }
  };

  // Vercel: Gmail is read through your own Google connection, made once.
  const [needsGoogle, setNeedsGoogle] = useState(onVercel && gmail.google_connected === false && notice !== 'connected');
  useEffect(() => {
    if (needsGoogle) return;
    listLabels()
      .then(list => {
        setLabels(list);
        setPick(cur => cur || suggestLabel(list));
      })
      .catch(e => {
        const m = e instanceof Error ? e.message : String(e);
        if (/google_not_connected/.test(m)) setNeedsGoogle(true);
        else setErr(classifyClientSyncError(e));
      });
  }, [needsGoogle]);

  // Fast dry-run count of matching emails whenever the selected source changes.
  useEffect(() => {
    if (needsGoogle || !target) {
      setPreview(null);
      setSamplesOpen(false);
      return;
    }
    let alive = true;
    setPreviewing(true);
    previewGmail(target)
      .then(p => alive && setPreview(p))
      .catch(() => alive && setPreview(null))
      .finally(() => alive && setPreviewing(false));
    return () => {
      alive = false;
    };
  }, [needsGoogle, target]);

  const connectGoogle = () =>
    run('google', async () => {
      location.href = (await googleConnectUrl()).url;
      return '';
    });

  const copyFilter = () => {
    navigator.clipboard?.writeText(SMART_FILTER_QUERY).catch(() => {});
    setCopiedFilter(true);
    setTimeout(() => setCopiedFilter(false), 2000);
  };

  if (needsGoogle)
    return (
      <Modal title="Connect Gmail" onClose={onClose} width={460}>
        <div className={s.gmStack}>
          <div className={s.gmSection}>
            <div className={s.gmPreHead}>
              <Logo size={40} mood="calm" followCursor />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <strong style={{ fontSize: 16, fontFamily: 'var(--font-serif)', fontWeight: 500 }}>Automatic receipt sync</strong>
                <span style={{ fontSize: 13, color: C.textMuted }}>Works right away — no Gmail filters or labels needed.</span>
              </div>
            </div>
            {notice && notice !== 'connected' && (
              <span style={{ fontSize: 13, fontWeight: 600, color: C.amberInk }}>{GOOGLE_NOTICE[notice] ?? notice}</span>
            )}
          </div>

          <div className={s.gmSection}>
            <ul className={s.gmCleanList}>
              <li>
                <Icon d={IC.check} size={14} strokeWidth={2.4} color={C.good} style={{ marginTop: 3, flexShrink: 0 }} />
                <span>Read-only access to Gmail — Maxie can never send or delete mail.</span>
              </li>
              <li>
                <Icon d={IC.check} size={14} strokeWidth={2.4} color={C.good} style={{ marginTop: 3, flexShrink: 0 }} />
                <span>Only the date, merchant, and amount are saved; email bodies are discarded.</span>
              </li>
              <li>
                <Icon d={IC.check} size={14} strokeWidth={2.4} color={C.good} style={{ marginTop: 3, flexShrink: 0 }} />
                <span>Your connection is encrypted and can be revoked anytime.</span>
              </li>
            </ul>
          </div>

          <div className={s.gmSection}>
            <div className={s.gmTipBox}>
              <span style={{ fontWeight: 600, color: C.text }}>Quick heads-up on Google&apos;s screen</span>
              <span>
                Because this is your own personal app, Google may show an unverified-app notice. Tap{' '}
                <strong>Advanced</strong>, then <strong>Continue</strong> to come right back here.
              </span>
            </div>
            {err && <span className={s.error}>{err.message}</span>}
            <button type="button" className={`${s.btnPrimary} ${s.gmPrimaryBtn}`} disabled={!!busy} onClick={connectGoogle}>
              {busy === 'google' ? 'Opening Google…' : 'Connect Google account'}
            </button>
          </div>

          <div className={s.gmSection}>
            <details className={s.gmDisclosure}>
              <summary>
                <span>What Maxie can and cannot see</span>
                <span className={s.gmDisclosureChev} aria-hidden="true">
                  <Icon d={IC.chevDown} size={14} />
                </span>
              </summary>
              <div className={s.gmPrivacyBody}>
                <span>
                  <strong>Access requested:</strong> <code>gmail.readonly</code> only. No access to send mail or read Google Drive.
                </span>
                <span>
                  <strong>Recognized senders:</strong> {TRUSTED_RECEIPT_DOMAINS.slice(0, 12).join(', ')}, and Indonesian bank or e-receipt subjects.
                </span>
                <span>
                  <strong>Storage:</strong> Only date, merchant, and amount are kept. Raw email bodies are discarded right after reading.
                </span>
              </div>
            </details>
          </div>
        </div>
      </Modal>
    );

  const syncLog: SyncLog | null = gmail.last_sync_log ?? null;
  const legacyError = gmail.last_sync_status?.startsWith('error') ? gmail.last_sync_status.replace(/^error:\s*/, '') : null;
  const isApiError = !!(err || gmail.last_sync_status === 'api_error' || legacyError || syncLog?.outcome === 'api_error');
  const isParseError = !isApiError && (gmail.last_sync_status === 'parse_error' || syncLog?.outcome === 'parse_error' || (syncLog?.parseErrors ?? 0) > 0);
  const isNoNewData = !isApiError && !isParseError && (gmail.last_sync_status === 'no_new_data' || syncLog?.outcome === 'no_new_data');
  const partial = gmail.last_sync_status === 'partial' || syncLog?.outcome === 'partial';
  const apiErrInfo = err ?? syncLog?.apiError ?? (legacyError ? classifyClientSyncError(legacyError) : null);
  const changed = !!target && target !== gmail.label_name;
  const isBusySync = busy === 'label' || busy === 'sync' || busy === 'range' || busy === 'reimport';

  const privacySummary = onVercel && gmail.google_encrypted ? 'Read-only and encrypted' : 'Read-only access';
  const checkedText =
    gmail.last_sync_count != null && !isApiError
      ? `${gmail.last_sync_count} ${gmail.last_sync_count === 1 ? 'email' : 'emails'} checked`
      : null;

  const logCounts = syncLog
    ? [
        `${syncLog.matched} matched`,
        `${syncLog.scanned} read`,
        `${syncLog.imported} imported`,
        syncLog.skipped ? `${syncLog.skipped} skipped` : '',
        syncLog.parseErrors ? `${syncLog.parseErrors} unread` : '',
      ]
        .filter(Boolean)
        .join(', ')
    : '';

  const sampleCount = preview?.samples?.length ?? 0;

  return (
    <Modal title="Gmail sync" onClose={onClose} width={480}>
      <div className={s.gmStack}>
        {notice === 'connected' && !gmail.label_name && (
          <div className={s.gmSection}>
            <span role="status" className={s.gmBannerGood}>
              <Icon d={IC.check} size={14} strokeWidth={2.4} /> {GOOGLE_NOTICE.connected}
            </span>
          </div>
        )}

        {/* Section 1: Connected account & last sync status */}
        {gmail.label_name && (
          <div className={s.gmSection}>
            <div className={s.gmStatusLines}>
              <div className={s.gmStatusRow}>
                <span className={s.gmStatusEmail}>{gmail.google_email ?? 'Your Google account'}</span>
                <span className={s.gmStatusTime}>
                  {gmail.last_synced_at ? `Synced ${syncedAgo(gmail.last_synced_at)}` : 'Ready to sync'}
                </span>
              </div>
              <div className={s.gmStatusRow}>
                <span className={s.gmStatusSub}>{privacySummary}</span>
                {gmail.paused ? (
                  <span className={s.gmStatusPaused}>Auto-sync paused</span>
                ) : checkedText ? (
                  <span className={s.gmStatusMeta}>{checkedText}</span>
                ) : null}
              </div>
            </div>

            {isApiError && apiErrInfo && (
              <div className={s.gmBannerErr} role="alert">
                <Icon d={IC.alert} size={15} strokeWidth={2.2} style={{ marginTop: 2, flexShrink: 0 }} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <strong>{apiErrorTitle(apiErrInfo.code)}</strong>
                  <span>{apiErrInfo.message}</span>
                </div>
              </div>
            )}

            {isParseError && (
              <div className={s.gmBannerWarn} role="status">
                <Icon d={IC.alert} size={15} strokeWidth={2.2} style={{ marginTop: 2, flexShrink: 0 }} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <strong>
                    {syncLog?.parseErrors ?? 1} {(syncLog?.parseErrors ?? 1) === 1 ? 'email' : 'emails'} could not be read
                    {syncLog && syncLog.imported > 0 ? `, ${syncLog.imported} still imported` : ''}
                  </strong>
                  <span>Connected to Gmail cleanly, though a few receipts had an unexpected layout.</span>
                </div>
              </div>
            )}

            {isNoNewData && (
              <div className={s.gmBannerNeutral} role="status">
                <Icon d={IC.check} size={14} strokeWidth={2.4} style={{ flexShrink: 0 }} />
                <span>
                  <strong>All caught up</strong> — no new receipts found
                  {syncLog ? ` (${syncLog.matched} checked)` : ''}.
                </span>
              </div>
            )}

            {partial && (
              <div className={s.gmBannerWarn} role="status">
                <Icon d={IC.refresh} size={14} strokeWidth={2.2} style={{ marginTop: 2, flexShrink: 0 }} />
                <span>
                  Import paused partway through{syncLog?.apiError ? ` (${apiErrorTitle(syncLog.apiError.code)})` : ''}. Press Sync now to continue.
                </span>
              </div>
            )}

            {syncLog && (syncLog.errors.length > 0 || syncLog.scanned > 0) && (
              <details className={s.gmLogDetails} open={isParseError || isApiError}>
                <summary>
                  <span className={s.gmLogSummaryRow}>
                    <span>Last sync details</span>
                    <span className={s.gmLogMeta}>
                      {outcomePhrase(syncLog.outcome)}, {syncLog.durationMs}ms
                    </span>
                  </span>
                </summary>
                <div className={s.gmLogBody}>
                  <span className={s.caption}>{logCounts}</span>
                  {syncLog.errors.map((item, i) => (
                    <div key={item.id ?? i} className={s.gmLogRow}>
                      <span className={s.gmLogTag} data-stage={item.stage}>
                        {item.stage}
                      </span>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                        {item.subject && <strong className={s.gmLogSubj}>{item.subject}</strong>}
                        <span className={s.caption}>
                          {item.from ? `${item.from} — ` : ''}
                          {item.message}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        )}

        {/* Section 2: Receipt source selector & unified collapsible match preview */}
        <div className={s.gmSection}>
          <span className={s.gmSectionLabel}>How Maxie finds receipts</span>

          <div className={s.gmSeg} role="radiogroup" aria-label="How Maxie finds receipt emails">
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'auto'}
              className={s.gmSegBtn}
              data-active={mode === 'auto' || undefined}
              onClick={() => setMode('auto')}
            >
              Automatic scan
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'label'}
              className={s.gmSegBtn}
              data-active={mode === 'label' || undefined}
              onClick={() => setMode('label')}
            >
              One Gmail label
            </button>
          </div>

          <p className={s.gmHelperText}>
            {mode === 'auto'
              ? 'Finds receipts from your banks, e-wallets, Grab, and Tokopedia automatically — no Gmail filters needed.'
              : 'Only checks emails inside a single Gmail label you choose.'}
          </p>

          {mode === 'label' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label className={s.field}>
                Gmail label
                <Select
                  value={pick}
                  onChange={setPick}
                  ariaLabel="Gmail label"
                  disabled={!labels || !labels.length}
                  placeholder={!labels ? 'Loading labels…' : labels.length ? 'Choose a label' : 'No labels yet — create one in Gmail'}
                  options={(labels ?? []).map(l => ({ value: l, label: l }))}
                />
              </label>
              <div className={s.gmStatusRow}>
                <span className={s.caption}>Need a ready-made filter for your label?</span>
                <button type="button" className={s.textBtnSm} style={{ padding: 0 }} onClick={copyFilter}>
                  {copiedFilter ? 'Copied filter!' : 'Copy Gmail filter'}
                </button>
              </div>
            </div>
          )}

          {!isBusySync && target && (
            <div className={s.gmMatchCard}>
              <div className={s.gmMatchBar}>
                <span className={s.gmMatchCount}>
                  {previewing
                    ? 'Checking receipt emails from the last 62 days…'
                    : preview
                      ? preview.count > 0
                        ? `${preview.count} ${preview.count === 1 ? 'receipt' : 'receipts'} found in the last ${preview.days} days`
                        : `No matching receipts found in the last ${preview.days} days`
                      : 'Checks automatically every 2 hours (Jakarta time)'}
                </span>
                {!previewing && sampleCount > 0 && (
                  <button
                    type="button"
                    className={s.gmMatchToggle}
                    aria-expanded={samplesOpen}
                    onClick={() => setSamplesOpen(v => !v)}
                  >
                    {samplesOpen ? 'Hide samples' : 'See samples'}
                    <span className={s.gmMatchChev} data-open={samplesOpen || undefined} aria-hidden="true">
                      <Icon d={IC.chevDown} size={13} />
                    </span>
                  </button>
                )}
              </div>

              {samplesOpen && !previewing && preview?.samples && preview.samples.length > 0 && (
                <div className={s.gmSampleDrawer}>
                  <span className={s.caption}>
                    Only the date, merchant, and amount are saved. Personal emails are ignored.
                  </span>
                  {preview.samples.map((sm, idx) => (
                    <div key={idx} className={s.gmSampleRow}>
                      <span className={s.gmSampleFrom}>{sm.from}</span>
                      <span className={s.gmSampleSubj}>{sm.subject}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {isBusySync && (
            <div className={s.gmProgressBox} role="status" aria-live="polite">
              <div className={s.gmStatusRow} style={{ fontSize: 13 }}>
                <strong>{busy === 'reimport' ? 'Re-importing receipts…' : 'Reading receipt emails…'}</strong>
                <span style={{ color: C.textMuted, fontVariantNumeric: 'tabular-nums' }}>
                  {progress
                    ? `${progress.scanned} read, ${progress.imported} imported${progress.remaining ? `, ${progress.remaining} left` : ''}`
                    : 'Starting…'}
                </span>
              </div>
              <div className={s.gmProgressTrack}>
                <div
                  className={s.gmProgressFill}
                  data-indeterminate={!progress || undefined}
                  style={
                    progress
                      ? { width: `${Math.min(96, Math.max(12, Math.round((progress.scanned / Math.max(1, progress.scanned + (progress.remaining ?? 0))) * 100)))}%` }
                      : undefined
                  }
                />
              </div>
            </div>
          )}
        </div>

        {/* Section 3: Auto-sync switch + single primary Sync CTA */}
        <div className={s.gmSection}>
          {gmail.label_name && (
            <>
              <div className={s.gmToggleRow}>
                <div className={s.gmToggleCopy}>
                  <span className={s.gmToggleTitle}>Sync when opening app</span>
                  <span className={s.gmToggleSub}>
                    {gmail.paused
                      ? 'Paused while auto-sync is off'
                      : syncOnOpen
                        ? 'Checks for new receipts right on the loading screen'
                        : 'Only syncs on schedule or when you tap Sync now'}
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!gmail.paused && syncOnOpen}
                  aria-label="Sync when opening app"
                  className={s.gmSwitch}
                  disabled={!!busy || gmail.paused}
                  onClick={() => update({ syncOnOpen: !syncOnOpen })}
                >
                  <span className={s.gmSwitchThumb} aria-hidden="true" />
                </button>
              </div>

              <div className={s.gmToggleRow}>
                <div className={s.gmToggleCopy}>
                  <span className={s.gmToggleTitle}>Auto-sync schedule</span>
                  <span className={s.gmToggleSub}>
                    {gmail.paused
                      ? 'Paused — sync manually whenever you like'
                      : syncIntervalMin === 0
                        ? 'Manual schedule while the app is open'
                        : nextCheckIn(nextAutoSyncAt) ?? `Checks every ${syncIntervalMin < 60 ? `${syncIntervalMin} min` : `${syncIntervalMin / 60} hours`}`}
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!gmail.paused}
                  aria-label="Automatic email sync"
                  className={s.gmSwitch}
                  disabled={!!busy}
                  onClick={() =>
                    run('pause', async () => {
                      const nextPaused = !gmail.paused;
                      await setGmailPaused(nextPaused);
                      await refreshImports();
                      return nextPaused
                        ? 'Auto-sync paused — you can still sync manually anytime.'
                        : 'Auto-sync is back on.';
                    })
                  }
                >
                  <span className={s.gmSwitchThumb} aria-hidden="true" />
                </button>
              </div>

              {!gmail.paused && (
                <div className={s.gmSchedBlock}>
                  <div className={s.gmSeg} role="radiogroup" aria-label="Auto-sync frequency">
                    {SYNC_INTERVALS.map(opt => (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={syncIntervalMin === opt.value}
                        className={s.gmSegBtn}
                        data-active={syncIntervalMin === opt.value || undefined}
                        onClick={() => update({ syncIntervalMin: opt.value })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {changed || !gmail.label_name ? (
            <button
              type="button"
              className={`${s.btnPrimary} ${s.gmPrimaryBtn}`}
              disabled={!target || !!busy}
              onClick={() =>
                run('label', async () => {
                  const r = await syncAllBatches(() => chooseLabel(target), acc => setProgress(acc));
                  await refreshImports();
                  return formatSyncSummary(r, onVercel);
                })
              }
            >
              {busy === 'label' ? 'Importing…' : mode === 'auto' ? 'Turn on automatic scan' : 'Save label and import'}
            </button>
          ) : (
            <button
              type="button"
              className={`${s.btnPrimary} ${s.gmPrimaryBtn}`}
              disabled={!!busy}
              onClick={() =>
                run('sync', async () => {
                  const r = await syncAllBatches(() => syncNow(), acc => setProgress(acc));
                  await refreshImports();
                  return formatSyncSummary(r, onVercel);
                })
              }
            >
              {busy === 'sync' ? 'Syncing…' : isApiError ? 'Retry sync' : 'Sync now'}
            </button>
          )}

          {msg && (
            <div
              role="status"
              className={
                msg.outcome === 'parse_error' || msg.outcome === 'partial'
                  ? s.gmBannerWarn
                  : msg.outcome === 'no_new_data'
                    ? s.gmBannerNeutral
                    : s.gmBannerGood
              }
            >
              <Icon d={msg.outcome === 'parse_error' ? IC.alert : IC.check} size={14} strokeWidth={2.3} style={{ flexShrink: 0 }} />
              <span>
                <strong>{msg.headline}</strong>
                {msg.detail ? ` — ${msg.detail}` : ''}
              </span>
            </div>
          )}

          {err && !gmail.label_name && (
            <div className={s.gmBannerErr} role="alert">
              <Icon d={IC.alert} size={15} strokeWidth={2.2} style={{ flexShrink: 0 }} />
              <span>
                <strong>{apiErrorTitle(err.code)}</strong> — {err.message}
              </span>
            </div>
          )}
        </div>

        {/* Section 4: Clean collapsible disclosures for rare actions & privacy */}
        <div className={s.gmSection}>
          {(gmail.label_name || onVercel) && (
            <details className={s.gmDisclosure}>
              <summary>
                <span>More options</span>
                <span className={s.gmDisclosureChev} aria-hidden="true">
                  <Icon d={IC.chevDown} size={14} />
                </span>
              </summary>
              <div className={s.gmDisclosureBody}>
                {gmail.label_name && !changed && (
                  <div className={s.gmActionRow}>
                    <div className={s.gmActionCopy}>
                      <span className={s.gmActionTitle}>Sync last 2 months</span>
                      <span className={s.gmActionDesc}>Catch missed receipts and retry any previously unread emails.</span>
                    </div>
                    <button
                      type="button"
                      className={s.gmActionBtn}
                      disabled={!!busy}
                      onClick={() =>
                        run('range', async () => {
                          const r = await syncAllBatches(() => syncRange(), acc => setProgress(acc));
                          await refreshImports();
                          const summary = formatSyncSummary(r, onVercel);
                          return { ...summary, detail: `Checked the last 2 months. ${summary.detail}` };
                        })
                      }
                    >
                      {busy === 'range' ? 'Syncing…' : 'Run'}
                    </button>
                  </div>
                )}

                {gmail.label_name && !changed && (
                  <div className={s.gmActionRow}>
                    <div className={s.gmActionCopy}>
                      <span className={s.gmActionTitle}>Re-import all</span>
                      <span className={s.gmActionDesc}>
                        {confirmReimport
                          ? 'Clears imported receipts and reads again with the latest rules. Your categories stay.'
                          : 'Re-read receipts using the latest rules while keeping your categories.'}
                      </span>
                    </div>
                    {confirmReimport ? (
                      <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                        <button
                          type="button"
                          className={s.gmActionBtn}
                          disabled={!!busy}
                          onClick={() => setConfirmReimport(false)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className={`${s.gmActionBtn} ${s.gmActionBtnDanger}`}
                          disabled={!!busy}
                          onClick={() => {
                            setConfirmReimport(false);
                            run('reimport', async () => {
                              const r = await syncAllBatches(() => reimportGmail(), acc => setProgress(acc));
                              await refreshImports();
                              const summary = formatSyncSummary(r, onVercel);
                              return { ...summary, detail: `Re-imported. ${summary.detail}` };
                            });
                          }}
                        >
                          {busy === 'reimport' ? 'Working…' : 'Confirm'}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className={s.gmActionBtn}
                        disabled={!!busy}
                        onClick={() => setConfirmReimport(true)}
                      >
                        {busy === 'reimport' ? 'Working…' : 'Re-import'}
                      </button>
                    )}
                  </div>
                )}

                <div className={s.gmActionRow}>
                  <div className={s.gmActionCopy}>
                    <span className={s.gmActionTitle}>Disconnect Gmail</span>
                    <span className={s.gmActionDesc}>
                      {onVercel
                        ? 'Stops syncing and revokes access at Google. Imported transactions stay safe.'
                        : 'Stops syncing from Gmail. Imported transactions stay safe.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={`${s.gmActionBtn} ${s.gmActionBtnDanger}`}
                    disabled={!!busy}
                    onClick={() =>
                      run('unlink', async () => {
                        await disconnectGmail();
                        setPick('');
                        if (onVercel) {
                          await googleDisconnect();
                          await refreshImports();
                          setNeedsGoogle(true);
                          return 'Google access disconnected and removed from Maxie.';
                        }
                        await refreshImports();
                        return 'Gmail sync disconnected. Your imported transactions are kept.';
                      })
                    }
                  >
                    {busy === 'unlink' ? 'Disconnecting…' : 'Disconnect'}
                  </button>
                </div>
              </div>
            </details>
          )}

          <details className={s.gmDisclosure}>
            <summary>
              <span>Privacy and access</span>
              <span className={s.gmDisclosureChev} aria-hidden="true">
                <Icon d={IC.chevDown} size={14} />
              </span>
            </summary>
            <div className={s.gmPrivacyBody}>
              <span>
                <strong>Current access:</strong> Read-only Gmail ({gmail.google_has_drive ? 'plus Drive for uploaded receipts' : 'no Google Drive access'}). Maxie can never send or delete emails.
              </span>
              <span>
                <strong>Recognized senders:</strong> {TRUSTED_RECEIPT_DOMAINS.slice(0, 12).join(', ')}, and Indonesian bank or e-receipt subjects.
              </span>
              <span>
                <strong>Manage at Google:</strong>{' '}
                <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">
                  myaccount.google.com/permissions
                </a>
              </span>
            </div>
          </details>
        </div>
      </div>
    </Modal>
  );
}

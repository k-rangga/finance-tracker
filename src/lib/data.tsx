import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Backend, UserData } from './backend';
import type { Settings } from './settings';
import type { Prices, Snap, Trade, TradeUpdate } from '../screens/invest/model';
import { merchantKey, type InstallmentPlan } from '../data/transactions';
import type { Subscription } from './subscriptions';
import { startOfToday } from './format';
import { syncNow } from './gmail';
import { useIsPhone } from './media';
import { parseJournalHash } from '../screens/invest/journalRoute';

/** Load transactions from the start of the previous pay cycle (needed for last-cycle comparisons). */
/**
 * Imports from the 1st of the month four months back: settings (and so your payday) arrive with this same load, so
 * the window has to cover up to three full previous pay cycles whatever day you're paid.
 */
const importsSince = () => {
  const t = startOfToday();
  return new Date(t.getFullYear(), t.getMonth() - 4, 1);
};

export type BootSyncState = {
  phase: 'idle' | 'syncing' | 'done' | 'skipped' | 'error';
  imported?: number;
  scanned?: number;
  detail?: string;
};

export type BootDestination = 'summary' | 'chat' | 'buffer';

export type DataBootState = {
  visible: boolean;
  ready: boolean;
  preloadDone: boolean;
  bootSync: BootSyncState;
  beginEnter: () => void;
  enterNow: (dest?: BootDestination) => void;
  skipSync: (dest?: BootDestination) => void;
};

type Ctx = UserData & {
  /** Re-read imported transactions and Gmail status. */
  refreshImports: () => Promise<void>;
  /** ISO timestamp of the next scheduled in-app email sync, or null when manual/paused/disconnected. */
  nextAutoSyncAt: string | null;
  /** Optional shortcut target selected on the loading screen (e.g., Ask Maxie or Buffer). */
  bootDestination: BootDestination | null;
  clearBootDestination: () => void;
  /** Last write that failed, shown as a banner until dismissed. */
  saveError: string | null;
  dismissError: () => void;
  saveSettings: (s: Settings) => void;
  setOverride: (txId: string, orig: string, cat: string) => void;
  /** Link an income to the expense it pays back; `null` unlinks. */
  setLink: (incomeId: string, expenseId: string | null) => void;
  /** Your share of an expense as a fraction (0–1); `null` counts the full amount. */
  setShare: (txId: string, ratio: number | null) => void;
  /** Your remark on a transaction; empty removes it. */
  setNote: (txId: string, note: string) => void;
  /** Hide a transaction everywhere (`true`) or bring it back. */
  setRemoved: (txId: string, removed: boolean) => void;
  /** Pay a purchase in installments; `null` makes it one purchase again. */
  setInstallment: (txId: string, plan: InstallmentPlan | null) => void;
  /** Add or change a subscription; `null` deletes it. */
  setSubscription: (id: string, sub: Subscription | null) => void;
  /** Set merchant rules ({ merchant: category }); `null` drops one. Kept in the category_rules tab. */
  setRules: (rules: Record<string, string | null>, subs?: Record<string, string | null>) => void;
  /** Your sub-category for a transaction; `null` clears it. */
  setSub: (txId: string, sub: string | null) => void;
  /** Upload a receipt for a transaction; resolves when it's saved (rejects with the reason if it isn't). */
  attachReceipt: (txId: string, file: { name: string; mime: string; data: string }) => Promise<void>;
  removeReceipt: (txId: string) => void;
  saveTrade: (t: Trade) => void;
  saveUpdate: (u: TradeUpdate) => void;
  deleteUpdate: (id: string) => void;
  savePrices: (p: Prices) => void;
  saveSnapshot: (s: Snap) => void;
};

const DataCtx = createContext<Ctx | null>(null);
const BootCtx = createContext<boolean>(false);

/** True while the initial loading screen overlay is still visible above the pre-rendered app. */
export function useIsBooting(): boolean {
  return useContext(BootCtx);
}

/** Loads the signed-in user's data and writes changes through to the backend (optimistic). */
export function DataProvider({
  backend,
  children,
  loading,
  onBootState,
  failed,
  minLoadMs = 0,
  bootAt,
  preload,
  maxPreloadMs = 4200,
  maxSyncMs = 6000,
}: {
  backend: Backend;
  children: ReactNode;
  loading?:
    | ReactNode
    | ((state: {
        ready: boolean;
        preloadDone: boolean;
        bootSync: BootSyncState;
        beginEnter: () => void;
        enterNow: (dest?: BootDestination) => void;
        skipSync: (dest?: BootDestination) => void;
      }) => ReactNode);
  onBootState?: (state: DataBootState) => void;
  failed: (msg: string, retry: () => void) => ReactNode;
  /** Optional minimum display time (ms) from `bootAt` so the initial loading quote stays readable. */
  minLoadMs?: number;
  bootAt?: number;
  /** Optional async warm-up work (e.g. 3D Cycle Story preload) completed during the boot screen. */
  preload?: () => Promise<unknown>;
  /** Upper bound (ms from `bootAt`) to wait for `preload` so slow/no-WebGL devices never stall. */
  maxPreloadMs?: number;
  /** Upper bound (ms) to wait for boot-time Gmail sync before letting the user enter while sync finishes quietly. */
  maxSyncMs?: number;
}) {
  const [data, setData] = useState<UserData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [preloadDone, setPreloadDone] = useState(() => !preload);
  const [bootSync, setBootSync] = useState<BootSyncState>({ phase: 'idle' });
  const [entered, setEntered] = useState(false);
  const [entering, setEntering] = useState(false);
  const [bootDestination, setBootDestination] = useState<BootDestination | null>(null);
  const clearBootDestination = useCallback(() => setBootDestination(null), []);
  const [startedAt] = useState(() => bootAt ?? Date.now());
  const bootSyncStarted = useRef(false);
  const bgSyncInFlight = useRef(false);

  useEffect(() => {
    if (!preload) return;
    let live = true;
    const rem = Math.max(0, maxPreloadMs - (Date.now() - startedAt));
    const cap = setTimeout(() => {
      if (live) setPreloadDone(true);
    }, rem);
    Promise.resolve(preload())
      .catch(() => {})
      .finally(() => {
        clearTimeout(cap);
        if (live) setPreloadDone(true);
      });
    return () => {
      live = false;
      clearTimeout(cap);
    };
  }, [preload, maxPreloadMs, startedAt]);

  useEffect(() => {
    void minLoadMs;
  }, [minLoadMs]);

  useEffect(() => {
    let live = true;
    setLoadError(null);
    backend
      .load(importsSince())
      .then(d => {
        if (!live) return;
        setData(d);
        // Trigger a fresh Gmail sync right on the loading screen when connected, active, and syncOnOpen is enabled.
        const syncOnOpen = (d.settings as Partial<Settings> | null)?.syncOnOpen !== false;
        const canSync = Boolean(d.gmail.label_name) && !d.gmail.paused && d.gmail.google_connected !== false;
        const lastMs = d.gmail.last_synced_at ? new Date(d.gmail.last_synced_at).getTime() : 0;
        const recentlySynced = lastMs > 0 && Date.now() - lastMs < 90_000;

        if (!canSync || !syncOnOpen || bootSyncStarted.current) {
          setBootSync({ phase: 'skipped' });
          return;
        }
        if (recentlySynced) {
          setBootSync({ phase: 'done', imported: 0, scanned: 0 });
          return;
        }

        const isJournalLink = typeof window !== 'undefined' && parseJournalHash(window.location.hash).isJournal;
        let repeatSession = false;
        try {
          repeatSession = typeof sessionStorage !== 'undefined' && sessionStorage.getItem('maxie.bootedOnce') === '1';
        } catch {
          /* ignore */
        }
        if (isJournalLink || repeatSession) {
          bootSyncStarted.current = true;
          setBootSync({ phase: 'skipped' });
          syncNow()
            .then(async () => {
              if (!live) return;
              try {
                const imports = await backend.loadImports(importsSince());
                if (live) setData(prev => (prev ? { ...prev, ...imports } : prev));
              } catch {
                /* keep current data if import refresh fails */
              }
            })
            .catch(() => {
              /* retry quietly on next scheduled tick */
            });
          return;
        }

        bootSyncStarted.current = true;
        setBootSync({ phase: 'syncing' });
        const cap = setTimeout(() => {
          if (live) {
            setBootSync(cur => (cur.phase === 'syncing' ? { phase: 'done', imported: 0, scanned: 0 } : cur));
          }
        }, maxSyncMs);

        syncNow()
          .then(async res => {
            if (!live) return;
            try {
              const imports = await backend.loadImports(importsSince());
              if (live) setData(prev => (prev ? { ...prev, ...imports } : prev));
            } catch {
              /* keep current data if import refresh fails */
            }
            if (live) {
              setBootSync({
                phase: 'done',
                imported: res.imported ?? 0,
                scanned: res.scanned ?? 0,
              });
            }
          })
          .catch(() => {
            if (live) setBootSync({ phase: 'error' });
          })
          .finally(() => {
            clearTimeout(cap);
          });
      })
      .catch(e => live && setLoadError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [backend, attempt, maxSyncMs]);

  // Configurable in-app email sync scheduler (default every 2 hours; supports 30m, 1h, 2h, 6h, or Manual).
  // Runs cleanly while the tab is open and catches up when you return to a backgrounded tab.
  const loaded = data !== null;
  const gmailLabel = data?.gmail.label_name ?? null;
  const gmailPaused = !!data?.gmail.paused;
  const googleConnected = data?.gmail.google_connected !== false;
  const lastSyncedIso = data?.gmail.last_synced_at ?? null;
  const syncIntervalMin = (data?.settings as Partial<Settings> | null)?.syncIntervalMin ?? 120;

  const nextAutoSyncAt = useMemo(() => {
    if (!gmailLabel || gmailPaused || !googleConnected || syncIntervalMin <= 0) return null;
    const baseMs = lastSyncedIso ? new Date(lastSyncedIso).getTime() : Date.now();
    const targetMs = Math.max(Date.now() + 60_000, baseMs + syncIntervalMin * 60_000);
    return new Date(targetMs).toISOString();
  }, [gmailLabel, gmailPaused, googleConnected, lastSyncedIso, syncIntervalMin]);

  useEffect(() => {
    if (!loaded || !gmailLabel || gmailPaused || !googleConnected || syncIntervalMin <= 0) return;
    const intervalMs = syncIntervalMin * 60_000;

    const maybeSync = async () => {
      if (document.visibilityState !== 'visible' || bgSyncInFlight.current) return;
      const lastMs = lastSyncedIso ? new Date(lastSyncedIso).getTime() : 0;
      if (lastMs > 0 && Date.now() - lastMs < intervalMs - 30_000) return;
      bgSyncInFlight.current = true;
      try {
        await syncNow();
        const imports = await backend.loadImports(importsSince());
        setData(d => (d ? { ...d, ...imports } : d));
      } catch {
        /* retry quietly on next scheduled tick */
      } finally {
        bgSyncInFlight.current = false;
      }
    };

    const timer = setInterval(() => {
      void maybeSync();
    }, Math.min(intervalMs, 5 * 60_000));
    const onVis = () => {
      void maybeSync();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [backend, loaded, gmailLabel, gmailPaused, googleConnected, lastSyncedIso, syncIntervalMin]);

  const write = useCallback((p: Promise<void>) => {
    p.catch(e => setSaveError("Couldn't save your last change: " + (e instanceof Error ? e.message : String(e))));
  }, []);

  const value = useMemo<Ctx | null>(() => {
    if (!data) return null;
    return {
      ...data,
      nextAutoSyncAt,
      bootDestination,
      clearBootDestination,
      refreshImports: async () => {
        const imports = await backend.loadImports(importsSince());
        setData(d => d && { ...d, ...imports });
      },
      saveError,
      dismissError: () => setSaveError(null),
      saveSettings: s => {
        setData(d => d && { ...d, settings: s });
        write(backend.saveSettings(s));
      },
      setOverride: (txId, orig, cat) => {
        const next = cat === orig ? null : cat;
        setData(d => {
          if (!d) return d;
          const recat = { ...d.recat };
          if (next == null) delete recat[txId];
          else recat[txId] = next;
          return { ...d, recat };
        });
        write(backend.setOverride(txId, next));
      },
      setLink: (incomeId, expenseId) => {
        setData(d => {
          if (!d) return d;
          const links = { ...d.links };
          if (expenseId == null) delete links[incomeId];
          else links[incomeId] = expenseId;
          return { ...d, links };
        });
        write(backend.setLink(incomeId, expenseId));
      },
      setShare: (txId, ratio) => {
        setData(d => {
          if (!d) return d;
          const shares = { ...d.shares };
          if (ratio == null) delete shares[txId];
          else shares[txId] = ratio;
          return { ...d, shares };
        });
        write(backend.setShare(txId, ratio));
      },
      setNote: (txId, note) => {
        const text = note.trim();
        setData(d => {
          if (!d) return d;
          const notes = { ...d.notes };
          if (text) notes[txId] = text;
          else delete notes[txId];
          return { ...d, notes };
        });
        write(backend.setNote(txId, text));
      },
      setRemoved: (txId, removed) => {
        setData(d => d && { ...d, removed: removed ? [...d.removed.filter(id => id !== txId), txId] : d.removed.filter(id => id !== txId) });
        write(backend.setRemoved(txId, removed));
      },
      setInstallment: (txId, plan) => {
        setData(d => {
          if (!d) return d;
          const installments = { ...d.installments };
          if (plan) installments[txId] = plan;
          else delete installments[txId];
          return { ...d, installments };
        });
        write(backend.setInstallment(txId, plan));
      },
      setSubscription: (id, sub) => {
        setData(d => {
          if (!d) return d;
          const subscriptions = { ...d.subscriptions };
          if (sub) subscriptions[id] = sub;
          else delete subscriptions[id];
          return { ...d, subscriptions };
        });
        write(backend.setSubscription(id, sub));
      },
      setRules: (patch, subPatch = {}) => {
        // A rule typed another way in the sheet ("Hero Kota Wisata") is the same merchant: replace it.
        const changed = new Set(Object.keys(patch).map(merchantKey));
        setData(d => {
          if (!d) return d;
          const rules = Object.fromEntries(Object.entries(d.rules).filter(([m]) => !changed.has(merchantKey(m))));
          const kept = Object.entries(d.ruleSubs).filter(([m]) => changed.has(merchantKey(m)));
          const ruleSubs = Object.fromEntries(Object.entries(d.ruleSubs).filter(([m]) => !changed.has(merchantKey(m))));
          for (const [m, cat] of Object.entries(patch)) {
            if (!cat) continue;
            rules[m] = cat;
            // The rule keeps its sub-category unless this change names one.
            const sub = m in subPatch ? subPatch[m] : kept.find(([k]) => merchantKey(k) === merchantKey(m))?.[1];
            if (sub) ruleSubs[m] = sub;
          }
          return { ...d, rules, ruleSubs };
        });
        write(backend.setRules(patch, subPatch));
      },
      attachReceipt: async (txId, file) => {
        const r = await backend.attachReceipt(txId, file);
        setData(d => d && { ...d, receipts: { ...d.receipts, [txId]: r } });
      },
      removeReceipt: txId => {
        setData(d => {
          if (!d) return d;
          const receipts = { ...d.receipts };
          delete receipts[txId];
          return { ...d, receipts };
        });
        write(backend.removeReceipt(txId));
      },
      setSub: (txId, sub) => {
        setData(d => {
          if (!d) return d;
          const subs = { ...d.subs };
          if (sub) subs[txId] = sub;
          else delete subs[txId];
          return { ...d, subs };
        });
        write(backend.setSub(txId, sub));
      },
      saveTrade: t => {
        setData(d => d && { ...d, journal: d.journal.some(x => x.id === t.id) ? d.journal.map(x => (x.id === t.id ? t : x)) : [t, ...d.journal] });
        write(backend.saveTrade(t));
      },
      saveUpdate: x => {
        setData(d => d && { ...d, updates: [...d.updates.filter(y => y.id !== x.id), x] });
        write(backend.saveUpdate(x));
      },
      deleteUpdate: id => {
        setData(d => d && { ...d, updates: d.updates.filter(y => y.id !== id) });
        write(backend.deleteUpdate(id));
      },
      savePrices: p => {
        setData(d => d && { ...d, prices: p });
        write(backend.savePrices(p));
      },
      saveSnapshot: s => {
        setData(d => d && { ...d, snaps: [...d.snaps.filter(x => x.d !== s.d), s].sort((a, b) => a.d.localeCompare(b.d)) });
        write(backend.saveSnapshot(s));
      },
    };
  }, [data, backend, nextAutoSyncAt, bootDestination, clearBootDestination, saveError, write]);

  const phone = useIsPhone();
  const booting = !entered;
  const ready = Boolean(value);
  const beginEnter = useCallback(() => setEntering(true), []);
  const finishEnter = useCallback((dest?: BootDestination) => {
    if (dest && dest !== 'summary') setBootDestination(dest);
    setEntered(true);
  }, []);

  useEffect(() => {
    onBootState?.({
      visible: booting && !loadError,
      ready,
      preloadDone,
      bootSync,
      beginEnter,
      enterNow: finishEnter,
      skipSync: finishEnter,
    });
  }, [onBootState, booting, loadError, ready, preloadDone, bootSync, beginEnter, finishEnter]);

  if (loadError) return <>{failed(loadError, () => setAttempt(a => a + 1))}</>;
  const renderLoading = (isReady: boolean) =>
    typeof loading === 'function'
      ? loading({
          ready: isReady,
          preloadDone,
          bootSync,
          beginEnter,
          enterNow: finishEnter,
          skipSync: finishEnter,
        })
      : loading;

  const appWrapStyle = booting
    ? entering
      ? phone
        ? { pointerEvents: 'none' as const, userSelect: 'none' as const }
        : {
            pointerEvents: 'none' as const,
            userSelect: 'none' as const,
            transform: 'scale(1)',
            transition: 'transform 680ms cubic-bezier(0.22, 1, 0.36, 1)',
          }
      : phone
        ? { visibility: 'hidden' as const, pointerEvents: 'none' as const, userSelect: 'none' as const }
        : { pointerEvents: 'none' as const, userSelect: 'none' as const, transform: 'scale(1.03)' }
    : undefined;

  return (
    <>
      {value && (
        <BootCtx.Provider value={booting}>
          <DataCtx.Provider value={value}>
            <div aria-hidden={booting || undefined} style={appWrapStyle}>
              {children}
            </div>
          </DataCtx.Provider>
        </BootCtx.Provider>
      )}
      {!onBootState && booting && renderLoading(ready)}
    </>
  );
}

export function useData(): Ctx {
  const c = useContext(DataCtx);
  if (!c) throw new Error('useData outside DataProvider');
  return c;
}

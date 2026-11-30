import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Backend, UserData } from './backend';
import type { Settings } from './settings';
import type { Prices, Snap, Trade, TradeUpdate } from '../screens/invest/model';
import { merchantKey, type InstallmentPlan } from '../data/transactions';
import type { Subscription } from './subscriptions';
import { startOfToday } from './format';

/** Load transactions from the start of the previous pay cycle (needed for last-cycle comparisons). */
/**
 * Imports from the 1st of the month four months back: settings (and so your payday) arrive with this same load, so
 * the window has to cover up to three full previous pay cycles whatever day you're paid.
 */
const importsSince = () => {
  const t = startOfToday();
  return new Date(t.getFullYear(), t.getMonth() - 4, 1);
};

type Ctx = UserData & {
  /** Re-read imported transactions and Gmail status. */
  refreshImports: () => Promise<void>;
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
  failed,
  minLoadMs = 0,
  bootAt,
  preload,
  maxPreloadMs = 4200,
}: {
  backend: Backend;
  children: ReactNode;
  loading: ReactNode | ((state: { ready: boolean; preloadDone: boolean; enterNow: () => void }) => ReactNode);
  failed: (msg: string, retry: () => void) => ReactNode;
  /** Optional minimum display time (ms) from `bootAt` so the initial loading quote stays readable. */
  minLoadMs?: number;
  bootAt?: number;
  /** Optional async warm-up work (e.g. 3D Cycle Story preload) completed during the boot screen. */
  preload?: () => Promise<unknown>;
  /** Upper bound (ms from `bootAt`) to wait for `preload` so slow/no-WebGL devices never stall. */
  maxPreloadMs?: number;
}) {
  const [data, setData] = useState<UserData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [minElapsed, setMinElapsed] = useState(() => minLoadMs <= 0);
  const [preloadDone, setPreloadDone] = useState(() => !preload);
  const [startedAt] = useState(() => bootAt ?? Date.now());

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
    if (minLoadMs <= 0) return;
    const rem = Math.max(0, minLoadMs - (Date.now() - startedAt));
    if (rem === 0) {
      setMinElapsed(true);
      return;
    }
    const t = setTimeout(() => setMinElapsed(true), rem);
    return () => clearTimeout(t);
  }, [minLoadMs, startedAt]);

  useEffect(() => {
    let live = true;
    setLoadError(null);
    backend
      .load(importsSince())
      .then(d => live && setData(d))
      .catch(e => live && setLoadError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [backend, attempt]);

  // While the app is open, pick up new imports every hour (the server syncs Gmail every 2 hours, Jakarta time),
  // and when you come back to a tab that's been in the background for an hour or more.
  const loaded = data !== null;
  useEffect(() => {
    if (!loaded) return;
    const HOUR = 60 * 60 * 1000;
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < HOUR - 60_000) return;
      last = Date.now();
      backend
        .loadImports(importsSince())
        .then(imports => setData(d => d && { ...d, ...imports }))
        .catch(() => {
          /* the next hour tries again */
        });
    };
    const timer = setInterval(refresh, HOUR);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [backend, loaded]);

  const write = useCallback((p: Promise<void>) => {
    p.catch(e => setSaveError("Couldn't save your last change: " + (e instanceof Error ? e.message : String(e))));
  }, []);

  const value = useMemo<Ctx | null>(() => {
    if (!data) return null;
    return {
      ...data,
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
  }, [data, backend, saveError, write]);

  if (loadError) return <>{failed(loadError, () => setAttempt(a => a + 1))}</>;
  const renderLoading = (ready: boolean) =>
    typeof loading === 'function'
      ? loading({ ready, preloadDone, enterNow: () => setMinElapsed(true) })
      : loading;

  if (!value) {
    return <>{renderLoading(false)}</>;
  }

  const booting = !minElapsed || !preloadDone;
  return (
    <BootCtx.Provider value={booting}>
      <DataCtx.Provider value={value}>
        <div
          aria-hidden={booting || undefined}
          style={booting ? { pointerEvents: 'none', userSelect: 'none' } : undefined}
        >
          {children}
        </div>
        {booting && renderLoading(true)}
      </DataCtx.Provider>
    </BootCtx.Provider>
  );
}

export function useData(): Ctx {
  const c = useContext(DataCtx);
  if (!c) throw new Error('useData outside DataProvider');
  return c;
}

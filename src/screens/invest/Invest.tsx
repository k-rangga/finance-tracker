import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import s from '../../styles/ui.module.css';
import { IC, Icon } from '../../components/Icon';
import { useData } from '../../lib/data';
import { fmtFull, fmtShort, toISO } from '../../lib/format';
import { useSwipeDown } from '../../lib/gestures';
import { useIsPhone } from '../../lib/media';
import { useSettings } from '../../lib/settings';
import type { Cycle } from '../../lib/cycle';
import type { Budget } from '../../lib/budget';
import type { ImpulseSummary, WealthSnapshot } from '../../lib/wealth';
import { fetchQuotes } from '../../lib/backend';
import {
  attachTradesToBody,
  deleteJournalEntry,
  getCachedJournalEntries,
  hasDraftBackup,
  isPreTradeEntry,
  listJournalEntries,
  primeJournalEntriesCache,
  saveJournalEntry,
  type JournalEntry,
} from '../../lib/journal';
import { computePortfolio, effectiveTrade, type Trade } from './model';
import { buildDailyHistory } from './history';
import { CurrentPortfolioCard, DailyHistoryCard } from './CurrentPortfolio';
import { Portfolio, priceNote } from './Portfolio';
import { Progress } from './Progress';
import { Journal } from './Journal';
import { Review } from './Review';
import { PriceModal } from './PriceModal';
import { EntryModal } from './EntryModal';
import { ConnectWallet, usePerps } from './Perps';
import { allTrades, needsReview, type AnyTrade, type Source } from './trades';
import { buildRecapRows, exportRecapCsv, summarizeRecap, type ManualTradeMeta } from './recap';
import { RecapHeaderCard, TradingLedger } from './TradingRecap';
import { buildEntriesByTradeKey, summarizeLinkedTrades } from './tradeJournal';
import { AttachToJournalModal } from './TradeLinkPicker';
import { QuickReview } from './QuickReview';
import { JournalFeed, preloadJournalEditor, type JournalHeaderAction } from './JournalFeed';
import { clearJournalHash, parseJournalHash, pushJournalHash } from './journalRoute';
import { Select } from '../../components/Select';
import { usd } from '../../lib/perps';
import { C, plInk } from '../../lib/tokens';
import { storage } from '../../lib/storage';

/** Portfolio & daily history first, plus trades, editorial journal, and deep insights. */
type View = 'portfolio' | 'trades' | 'journal' | 'insights';
type Status = 'all' | 'open' | 'closed';
type Period = 'all' | 'year' | '30' | '7';
type InsightsScope = 'all' | Source;
const WORLD_KEY = 'moneyTracker.investWorld';
const TRADE_VIEW_KEY = 'moneyTracker.tradeView';
const WORLDS: [Source, string][] = [
  ['manual', 'Stocks & crypto'],
  ['perp', 'Perps'],
];
const STATUS_LABELS: Record<Status, string> = { all: 'All', open: 'Open', closed: 'Closed' };
const PERIOD_LABELS: Record<Period, string> = { all: 'All time', year: 'This year', '30': 'Last 30 days', '7': 'Last 7 days' };

/** Google Finance prices are refreshed on open when older than this. */
const QUOTE_MAX_AGE_MS = 30 * 60 * 1000;

/** Money formatters for rupiah amounts, shown in the display currency. */
export function useInvestFmt() {
  const { settings } = useSettings();
  return useMemo(() => {
    const conv = (idr: number) => (settings.currency === 'USD' ? idr / settings.fxRate : idr);
    return {
      dF: (idr: number, signed = false) => fmtFull(conv(idr), settings.currency, signed),
      dS: (idr: number, signed = false) => fmtShort(conv(idr), settings.currency, signed),
    };
  }, [settings.currency, settings.fxRate]);
}

export function Invest({
  cycle,
  wealth,
  budget,
  impulse,
}: {
  cycle: Cycle;
  wealth?: WealthSnapshot;
  budget?: Budget;
  impulse?: ImpulseSummary;
}) {
  const { settings, update } = useSettings();
  const todayISO = toISO(cycle.today);
  const { journal: stored, updates, prices, snaps, saveTrade, saveUpdate, deleteUpdate, savePrices, saveSnapshot } = useData();
  // Positions with their avg ups/downs folded in; the stored entries stay as first bought.
  const journal = useMemo(() => stored.map(t => effectiveTrade(t, updates)), [stored, updates]);
  const [editing, setEditing] = useState<Trade | null>(null);
  const [world, setWorldState] = useState<Source>(() => (storage.getRaw(WORLD_KEY) === 'perp' ? 'perp' : 'manual'));
  const [tradeView, setTradeViewState] = useState<'list' | 'ledger'>(() => (storage.getRaw(TRADE_VIEW_KEY) === 'ledger' ? 'ledger' : 'list'));
  const setTradeView = (next: 'list' | 'ledger') => {
    storage.setRaw(TRADE_VIEW_KEY, next);
    setTradeViewState(next);
  };
  const [insightsScope, setInsightsScope] = useState<InsightsScope>('all');
  const [jTemplatesOpen, setJTemplatesOpen] = useState(false);
  const jTemplatesRef = useRef<HTMLDivElement>(null);
  const [journalAction, setJournalAction] = useState<{ kind: JournalHeaderAction; seq: number } | null>(null);
  const triggerJournalAction = useCallback((kind: JournalHeaderAction) => {
    setJTemplatesOpen(false);
    setJournalAction(prev => ({ kind, seq: (prev?.seq ?? 0) + 1 }));
  }, []);
  useEffect(() => {
    if (!jTemplatesOpen) return;
    const onDown = (e: MouseEvent) => {
      if (jTemplatesRef.current && !jTemplatesRef.current.contains(e.target as Node)) {
        setJTemplatesOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setJTemplatesOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [jTemplatesOpen]);
  const setWorld = (w: Source) => {
    storage.setRaw(WORLD_KEY, w);
    setWorldState(w);
  };
  const [view, setViewState] = useState<View>(() =>
    typeof location !== 'undefined' && parseJournalHash(location.hash).isJournal ? 'journal' : 'portfolio',
  );
  const setView = useCallback((next: View) => {
    setViewState(next);
    if (next === 'journal') {
      if (!parseJournalHash(window.location.hash).isJournal) pushJournalHash('#journal');
    } else {
      clearJournalHash();
    }
  }, []);
  useEffect(() => {
    const onNav = () => {
      if (parseJournalHash(window.location.hash).isJournal) setViewState('journal');
    };
    window.addEventListener('popstate', onNav);
    window.addEventListener('hashchange', onNav);
    return () => {
      window.removeEventListener('popstate', onNav);
      window.removeEventListener('hashchange', onNav);
    };
  }, []);
  const phone = useIsPhone();
  const [status, setStatus] = useState<Status>('all');
  const [period, setPeriod] = useState<Period>('all');
  const [q, setQ] = useState('');
  const [tradeSearchOpen, setTradeSearchOpen] = useState(false);
  const [tradeFilterOpen, setTradeFilterOpen] = useState(false);
  const tradeSearchRef = useRef<HTMLInputElement>(null);
  const tradeFilterSwipe = useSwipeDown(() => setTradeFilterOpen(false));
  useEffect(() => {
    if (phone && tradeSearchOpen) tradeSearchRef.current?.focus();
  }, [phone, tradeSearchOpen]);
  useEffect(() => {
    if (!tradeFilterOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setTradeFilterOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [tradeFilterOpen]);
  const mobileTradeSearchVisible = phone && (tradeSearchOpen || q.length > 0);
  /** The quick review's queue, fixed when it opens so reviewed trades don't shift it. */
  const [reviewing, setReviewing] = useState<AnyTrade[] | null>(null);
  const { dF, dS } = useInvestFmt();
  const [jOpen, setJOpen] = useState<string | null>(null);
  const [pxOpen, setPxOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  const P = useMemo(() => computePortfolio(journal, prices, settings.fxRate, cycle.today.getFullYear()), [journal, prices, settings.fxRate, cycle.today]);
  // Hyperliquid, synced once for every tab; its trades join the typed-in ones in one list, in rupiah.
  const hl = usePerps();
  const items = useMemo(
    () => allTrades(P, journal, hl.trades, hl.notes, settings.fxRate, settings.manualTradeMeta),
    [P, journal, hl.trades, hl.notes, settings.fxRate, settings.manualTradeMeta],
  );

  // Lift Journal entries into Invest with session cache so tab switching never re-flashes loading.
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>(() => getCachedJournalEntries() ?? []);
  const [journalLoading, setJournalLoading] = useState(() => getCachedJournalEntries() === null);
  const [journalErr, setJournalErr] = useState('');

  const handleJournalSaved = useCallback((saved: JournalEntry) => {
    setJournalEntries(prev => {
      const idx = prev.findIndex(x => x.id === saved.id);
      const next =
        idx >= 0
          ? prev.map((x, i) => (i === idx ? { ...saved, commentCount: x.commentCount ?? saved.commentCount ?? 0 } : x))
          : [saved, ...prev];
      primeJournalEntriesCache(next);
      return next;
    });
  }, []);

  useEffect(() => {
    let alive = true;
    if (getCachedJournalEntries() === null) setJournalLoading(true);
    setJournalErr('');
    listJournalEntries()
      .then(list => {
        if (!alive) return;
        setJournalEntries(list);
        for (const entry of list) {
          if (hasDraftBackup(entry.id)) {
            void saveJournalEntry(entry)
              .then(saved => {
                if (alive) handleJournalSaved(saved);
              })
              .catch(() => {
                // Keep local backup until a subsequent save succeeds.
              });
          }
        }
      })
      .catch(e => {
        if (alive) setJournalErr(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (alive) setJournalLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [handleJournalSaved]);

  const handleJournalDeleted = useCallback(async (id: string) => {
    await deleteJournalEntry(id);
    setJournalEntries(prev => {
      const next = prev.filter(x => x.id !== id);
      primeJournalEntriesCache(next);
      return next;
    });
  }, []);

  const handleJournalCommentCount = useCallback((entryId: string, count: number) => {
    setJournalEntries(prev => {
      const next = prev.map(x => (x.id === entryId ? { ...x, commentCount: count } : x));
      primeJournalEntriesCache(next);
      return next;
    });
  }, []);

  const entriesByTradeKey = useMemo(() => buildEntriesByTradeKey(journalEntries), [journalEntries]);

  // Multi-trade selection (persists across Stocks & Hyperliquid switches for cross-account session journals).
  const [selectedTradeKeys, setSelectedTradeKeys] = useState<Set<string>>(() => new Set());
  const [selectMode, setSelectMode] = useState(false);
  const [unjournaledOnly, setUnjournaledOnly] = useState(false);
  const [attachModalTrades, setAttachModalTrades] = useState<AnyTrade[] | null>(null);
  const [journalDraftTrades, setJournalDraftTrades] = useState<AnyTrade[] | null>(null);
  const [openJournalTarget, setOpenJournalTarget] = useState<{ id: string; mode: 'read' | 'edit' } | null>(null);

  const toggleSelectTrade = useCallback((key: string) => {
    setSelectedTradeKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const clearTradeSelection = useCallback(() => {
    setSelectedTradeKeys(new Set());
    setSelectMode(false);
  }, []);

  const selectedTrades = useMemo(
    () => items.filter(t => selectedTradeKeys.has(t.key)),
    [items, selectedTradeKeys],
  );
  const selectedSummary = useMemo(() => summarizeLinkedTrades(selectedTrades), [selectedTrades]);

  const attachTradesToExistingEntry = useCallback(
    async (entry: JournalEntry, tradesToAttach: AnyTrade[]) => {
      const nextBody = attachTradesToBody(
        entry.body,
        tradesToAttach.map(t => t.key),
        { appendExecutionHeading: isPreTradeEntry(entry) },
      );
      const saved = await saveJournalEntry({ ...entry, body: nextBody });
      handleJournalSaved(saved);
      setAttachModalTrades(null);
      setSelectedTradeKeys(new Set());
      setSelectMode(false);
      setOpenJournalTarget({ id: saved.id, mode: 'edit' });
      setView('journal');
    },
    [handleJournalSaved],
  );

  // Prices from Google Finance (GOOGLEFINANCE via the data spreadsheet). Symbols it can't price keep the typed price.
  const [quoting, setQuoting] = useState(false);
  const [quoteMsg, setQuoteMsg] = useState('');
  const refreshPrices = useCallback(
    async (quiet = false) => {
      const items = P.openTks.map(t => ({ tk: t.tk, mk: t.mk }));
      if (!items.length) return;
      setQuoting(true);
      try {
        const got = await fetchQuotes(items);
        const map = { ...prices.map };
        const auto = { ...(prices.auto ?? {}) };
        Object.entries(got).forEach(([tk, x]) => {
          map[tk] = x.price;
          auto[tk] = x.at;
        });
        const n = Object.keys(got).length;
        savePrices({ map, auto, at: n ? todayISO : prices.at, quotedAt: new Date().toISOString() });
        const manual = items.filter(i => !got[i.tk]).map(i => i.tk);
        setQuoteMsg(
          `${n} of ${items.length} updated from Google Finance (can be up to 20 min delayed)` + (manual.length ? `, kept your price for ${manual.join(', ')}` : ''),
        );
      } catch (e) {
        if (!quiet) setQuoteMsg("Couldn't get prices from Google Finance: " + (e instanceof Error ? e.message : String(e)));
      } finally {
        setQuoting(false);
      }
    },
    [P.openTks, prices, savePrices, todayISO],
  );
  // Once per visit, when the last Google Finance check is over 30 minutes old.
  const autoQuoted = useRef(false);
  useEffect(() => {
    if (autoQuoted.current || !P.openTks.length) return;
    autoQuoted.current = true;
    if (!prices.quotedAt || Date.now() - new Date(prices.quotedAt).getTime() > QUOTE_MAX_AGE_MS) void refreshPrices(true);
  }, [P.openTks.length, prices.quotedAt, refreshPrices]);

  // Record one value + true cost-basis snapshot per day so day-to-day history reflects real daily growth.
  const lastSnap = snaps.find(s => s.d === todayISO) ?? snaps[snaps.length - 1];
  const liveCost = P.cost > 0 ? P.cost : P.tot;
  useEffect(() => {
    if (!(P.tot > 0)) return;
    if (lastSnap && lastSnap.d === todayISO && Math.abs(lastSnap.v - P.tot) <= 1 && Math.abs(lastSnap.c - liveCost) <= 1) return;
    saveSnapshot({ d: todayISO, v: P.tot, c: liveCost });
  }, [P.tot, liveCost, todayISO, lastSnap, saveSnapshot]);

  const dailyHistory = useMemo(
    () => buildDailyHistory({ snaps, trades: journal, updates, liveValue: P.tot, liveCost: P.cost, todayISO }),
    [snaps, journal, updates, P.tot, P.cost, todayISO],
  );
  const latestHistoryRow = dailyHistory[dailyHistory.length - 1];

  const goJournal = useCallback((id: string) => {
    setWorldState('manual');
    setView('trades');
    setStatus('all');
    setQ('');
    setJOpen('m:' + id);
  }, []);

  // One account at a time: its trades, then the filters (period applies to Insights too).
  const year = cycle.today.getFullYear();
  const from = period === 'all' ? 0 : period === 'year' ? new Date(year, 0, 1).getTime() : cycle.today.getTime() - Number(period) * 864e5;
  const mine = items.filter(t => t.source === world);
  const unjournaledCount = mine.filter(t => !(entriesByTradeKey.get(t.key)?.length)).length;
  const toReview = mine.filter(t => needsReview(t) && t.closed!.getTime() >= from);
  const needle = q.trim().toLowerCase();
  const shown = mine.filter(
    t =>
      (status === 'all' || (status === 'open') === !t.closed) &&
      (!t.closed || t.closed.getTime() >= from) &&
      (!unjournaledOnly || !(entriesByTradeKey.get(t.key)?.length)) &&
      (!needle || t.name.toLowerCase().includes(needle) || (t.manual?.nm ?? '').toLowerCase().includes(needle)),
  );
  const perps = world === 'perp';
  const accountScope: 'all' | Source = view === 'insights' ? insightsScope : world;
  const activePerpOnly = accountScope === 'perp';

  // Consistent 3-metric top strip across All accounts, Stocks & crypto, and Perps.
  const perpRealizedYear = items.filter(t => t.source === 'perp' && t.closed && t.closed.getFullYear() === year).reduce((a, t) => a + t.pnl, 0);
  const hlOpen = (hl.state?.positions ?? []).reduce((a, p) => a + p.unrealized, 0);
  const allAccounts = P.tot + (hl.state?.equity ?? 0) * settings.fxRate;
  const allOpenTotal = P.upl + hlOpen * settings.fxRate;
  const allRealizedYear = P.realized + perpRealizedYear;
  const activeStrip: { label: string; value: string; ink?: string }[] =
    accountScope === 'all'
      ? [
          { label: 'Value', value: dS(allAccounts) },
          { label: 'Open', value: dS(allOpenTotal, true), ink: plInk(allOpenTotal) },
          { label: `Realised ${year}`, value: dS(allRealizedYear, true), ink: plInk(allRealizedYear) },
        ]
      : accountScope === 'perp'
        ? [
            { label: 'Value', value: hl.state?.equity != null ? usd(hl.state.equity) : '—' },
            { label: 'Open', value: usd(hlOpen, true), ink: plInk(hlOpen) },
            { label: `Realised ${year}`, value: usd(perpRealizedYear / settings.fxRate, true), ink: plInk(perpRealizedYear) },
          ]
        : [
            { label: 'Value', value: dS(P.tot) },
            { label: 'Open', value: dS(P.upl, true), ink: plInk(P.upl) },
            { label: `Realised ${year}`, value: dS(P.realized, true), ink: plInk(P.realized) },
          ];
  const px = priceNote(prices, cycle.today);
  const status_ = activePerpOnly
    ? hl.error || (hl.state?.syncedAt ? `Synced ${new Date(hl.state.syncedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Connect wallet to sync')
    : quoteMsg || px.text;
  const refreshing = accountScope === 'all' ? quoting || hl.syncing : activePerpOnly ? hl.syncing : quoting;
  const refresh = () => {
    if (accountScope === 'all') {
      void refreshPrices();
      void hl.sync();
    } else if (activePerpOnly) {
      void hl.sync();
    } else {
      void refreshPrices();
    }
  };
  const insightItems = insightsScope === 'all' ? items : items.filter(t => t.source === insightsScope);
  const insightMoney = (idr: number, signed = false) =>
    insightsScope === 'perp' ? usd(idr / settings.fxRate, signed) : dS(idr, signed);
  const curMonthLabel = new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

  const recapBundle = useMemo(() => {
    const isPerp = world === 'perp';
    const toDisp = (idr: number) => (settings.currency === 'USD' ? idr / settings.fxRate : idr);
    const perpEquity = hl.state?.equity ?? 0;
    const perpClosedUsd = items.filter(t => t.source === 'perp' && t.closed).reduce((a, t) => a + t.perp!.pnl, 0);
    const perpAutoBase =
      hl.state?.netDeposits != null && hl.state.netDeposits > 0
        ? hl.state.netDeposits
        : Math.max(0, perpEquity - perpClosedUsd - hlOpen);
    const manualAutoBase = toDisp(P.cost > 0 ? P.cost : Math.max(0, P.tot - P.realized - P.upl));
    const autoBaseline = isPerp ? perpAutoBase : manualAutoBase;
    const initialCapital = isPerp
      ? settings.perpInitialCapital && settings.perpInitialCapital > 0
        ? settings.perpInitialCapital
        : autoBaseline
      : autoBaseline;
    const currentValue = isPerp ? (perpEquity > 0 ? perpEquity : initialCapital + perpClosedUsd + hlOpen) : toDisp(P.tot);
    const defaultRiskPct = isPerp ? (settings.perpDefaultRiskPct ?? 0.5) : (settings.manualDefaultRiskPct ?? 1);

    const allRows = buildRecapRows({
      items,
      source: world,
      initialCapital,
      currentValue,
      flows: isPerp ? (hl.state?.flows ?? []) : [],
      coinLeverage: isPerp ? (hl.state?.coinLeverage ?? {}) : {},
      fxRate: settings.fxRate,
      currency: settings.currency,
      perpNotes: hl.notes,
      openPositions: hl.state?.positions ?? [],
      openTriggers: hl.state?.openTriggers ?? {},
      manualMeta: settings.manualTradeMeta ?? {},
      entriesByTradeKey,
    });
    const shownKeys = new Set(shown.map(t => t.key));
    const filteredRows = allRows.filter(r => shownKeys.has(r.trade.key));
    const summary = summarizeRecap(filteredRows, { initialCapital, currentValue, defaultRiskPct });
    return { rows: filteredRows, summary, autoBaseline };
  }, [
    world,
    settings.currency,
    settings.fxRate,
    settings.perpInitialCapital,
    settings.perpDefaultRiskPct,
    settings.manualDefaultRiskPct,
    settings.manualTradeMeta,
    hl.state?.equity,
    hl.state?.netDeposits,
    hl.state?.flows,
    hl.state?.coinLeverage,
    hl.state?.positions,
    hl.state?.openTriggers,
    hl.notes,
    hlOpen,
    items,
    P.cost,
    P.tot,
    P.realized,
    P.upl,
    entriesByTradeKey,
    shown,
  ]);

  const saveManualMeta = useCallback(
    (tradeId: string, patch: ManualTradeMeta) => {
      const cur = settings.manualTradeMeta?.[tradeId] ?? {};
      const next = { ...cur, ...patch };
      update({ manualTradeMeta: { ...(settings.manualTradeMeta ?? {}), [tradeId]: next } });
    },
    [settings.manualTradeMeta, update],
  );

  const saveManualLevels = useCallback(
    (tradeId: string, levels: { sl?: number; tg?: number }) => {
      const t = stored.find(x => x.id === tradeId);
      if (!t) return;
      const { sl: _oldSl, tg: _oldTg, ...rest } = t;
      void _oldSl;
      void _oldTg;
      saveTrade({
        ...rest,
        ...(levels.sl != null && levels.sl > 0 ? { sl: levels.sl } : {}),
        ...(levels.tg != null && levels.tg > 0 ? { tg: levels.tg } : {}),
      });
    },
    [stored, saveTrade],
  );

  const activeTradeFilterCount = (status !== 'all' ? 1 : 0) + (period !== 'all' ? 1 : 0) + (unjournaledOnly ? 1 : 0);
  const clearTradeFilters = () => {
    setStatus('all');
    setPeriod('all');
    setUnjournaledOnly(false);
    setQ('');
    setTradeSearchOpen(false);
  };
  const downloadRecapCsv = () => {
    if (recapBundle.rows.length === 0) return;
    const csv = exportRecapCsv(recapBundle.rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `maxie-${world}-recap-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className={s.fadeReveal} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Current portfolio & daily history, account trades, editorial journal, and insights. */}
      <div className={s.invHead}>
        <div className={s.subTabList} role="tablist" aria-label="View">
          {(['portfolio', 'trades', 'journal', 'insights'] as const).map(k => (
            <button key={k} type="button" role="tab" aria-selected={view === k} className={view === k ? s.subTabActive : s.subTab} onClick={() => setView(k)}>
              {k === 'portfolio' ? 'Portfolio' : k === 'trades' ? 'Trades' : k === 'journal' ? 'Journal' : 'Insights'}
            </button>
          ))}
        </div>
        {view === 'journal' ? (
          <span className={s.invHeadActions}>
            <div ref={jTemplatesRef} className={s.subTemplateWrap}>
              <button
                type="button"
                className={s.btnOutlineSm}
                aria-expanded={jTemplatesOpen}
                onMouseEnter={preloadJournalEditor}
                onFocus={preloadJournalEditor}
                onClick={() => setJTemplatesOpen(v => !v)}
              >
                <span>Templates</span>
                <Icon d={IC.chevDown} size={13} style={{ transform: jTemplatesOpen ? 'rotate(180deg)' : 'none' }} />
              </button>
              {jTemplatesOpen && (
                <div className={s.subTemplateMenu} role="menu" aria-label="Journal templates">
                  <button type="button" role="menuitem" className={s.subTemplateItem} onClick={() => triggerJournalAction('pretrade')}>
                    <span className={s.subTemplateTitle}>Pre-trade plan</span>
                    <span className={s.subTemplateDesc}>Setup, invalidation &amp; sizing before entry</span>
                  </button>
                  <button type="button" role="menuitem" className={s.subTemplateItem} onClick={() => triggerJournalAction('monthly')}>
                    <span className={s.subTemplateTitle}>{curMonthLabel} review</span>
                    <span className={s.subTemplateDesc}>Monthly trade recap &amp; reflection</span>
                  </button>
                  <button type="button" role="menuitem" className={s.subTemplateItem} onClick={() => triggerJournalAction('loss')}>
                    <span className={s.subTemplateTitle}>Loss → Lesson</span>
                    <span className={s.subTemplateDesc}>Turn a losing trade into a repeatable rule</span>
                  </button>
                  <button type="button" role="menuitem" className={s.subTemplateItem} onClick={() => triggerJournalAction('cashflow')}>
                    <span className={s.subTemplateTitle}>Cash-Flow Letter</span>
                    <span className={s.subTemplateDesc}>Monthly runway, assets &amp; savings check-in</span>
                  </button>
                  <button type="button" role="menuitem" className={s.subTemplateItem} onClick={() => triggerJournalAction('scripts')}>
                    <span className={s.subTemplateTitle}>Money Scripts</span>
                    <span className={s.subTemplateDesc}>Reflect on inherited habits &amp; beliefs</span>
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              className={s.btnPrimarySm}
              onMouseEnter={preloadJournalEditor}
              onFocus={preloadJournalEditor}
              onClick={() => triggerJournalAction('new')}
            >
              <Icon d={IC.plus} size={14} /> New entry
            </button>
          </span>
        ) : (
          <span className={s.invHeadActions}>
            <button
              type="button"
              className={s.iconBtn}
              onClick={view === 'portfolio' ? () => void refreshPrices() : refresh}
              disabled={view === 'portfolio' ? quoting : refreshing}
              aria-label={activePerpOnly && view !== 'portfolio' ? 'Sync Hyperliquid' : 'Refresh prices'}
              title={activePerpOnly && view !== 'portfolio' ? 'Sync Hyperliquid' : 'Refresh prices'}
            >
              <Icon d={IC.refresh} size={15} style={(view === 'portfolio' ? quoting : refreshing) ? { animation: 'spin 1s linear infinite' } : undefined} />
            </button>
            {(view === 'portfolio' || !activePerpOnly) && (
              <button type="button" className={s.btnPrimarySm} onClick={() => setFormOpen(true)} aria-label="New trade">
                <Icon d={IC.plus} size={14} />
                <span>
                  <span className={s.invNewLong}>New </span>trade
                </span>
              </button>
            )}
          </span>
        )}
      </div>

      <div key={view} className={s.fadeReveal} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {view === 'portfolio' ? (
        <>
          <div className={s.invPortStatus}>
            <span style={{ color: px.stale ? C.amberInk : undefined }}>{quoteMsg || px.text}</span>
            <button type="button" className={s.linkBtn} style={{ fontSize: 12.5 }} onClick={() => setPxOpen(true)}>
              Enter prices
            </button>
          </div>
          <CurrentPortfolioCard
            P={P}
            hl={hl}
            fxRate={settings.fxRate}
            todayRow={latestHistoryRow}
            dS={dS}
            onOpenTrade={id => goJournal(id)}
            onNewTrade={() => setFormOpen(true)}
          />
          <DailyHistoryCard rows={dailyHistory} todayISO={todayISO} dS={dS} dF={dF} />
        </>
      ) : view === 'journal' ? (
        <JournalFeed
          account="all"
          items={items}
          dS={dS}
          entries={journalEntries}
          loading={journalLoading}
          err={journalErr}
          hideHeader
          headerAction={journalAction}
          onConsumedHeaderAction={() => setJournalAction(null)}
          onEntrySaved={handleJournalSaved}
          onEntryDeleted={handleJournalDeleted}
          onCommentCountChange={handleJournalCommentCount}
          wealth={wealth}
          budget={budget}
          impulse={impulse}
          portfolioBar={{
            total: allAccounts,
            upl: P.upl + hlOpen * settings.fxRate,
            dayDelta: latestHistoryRow?.dayDelta ?? null,
            dayDeltaPct: latestHistoryRow?.dayDeltaPct ?? null,
            openCount: P.pos.length,
            onOpenPortfolio: () => setView('portfolio'),
          }}
          onReview={toReview.length ? () => setReviewing(toReview) : undefined}
          draftFromTrades={journalDraftTrades}
          onConsumedDraftTrades={() => setJournalDraftTrades(null)}
          openTarget={openJournalTarget}
          onConsumedOpenTarget={() => setOpenJournalTarget(null)}
        />
      ) : (
        <>
          {view === 'insights' ? (
            <div className={s.invStrip}>
              {activeStrip.map(x => (
                <span key={x.label} className={s.invStat}>
                  <span className={s.invStatLabel}>{x.label}</span>
                  <span className={s.invStatValue} style={{ color: x.ink }}>
                    {x.value}
                  </span>
                </span>
              ))}
              <span className={s.invStatus}>
                <span style={{ color: hl.error && activePerpOnly ? C.redInk : px.stale && !activePerpOnly ? C.amberInk : undefined }}>
                  {status_}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  {accountScope !== 'all' && <span>All accounts {dS(allAccounts)}</span>}
                </span>
              </span>
            </div>
          ) : (
            <>
              {(!phone || (hl.error && activePerpOnly) || (!activePerpOnly && px.stale)) && (
                <div className={s.invPortStatus}>
                  <span style={{ color: hl.error && activePerpOnly ? C.redInk : px.stale && !activePerpOnly ? C.amberInk : undefined }}>
                    {status_}
                  </span>
                  {!activePerpOnly && (
                    <button type="button" className={s.linkBtn} style={{ fontSize: 12.5 }} onClick={() => setPxOpen(true)}>
                      Enter prices
                    </button>
                  )}
                </div>
              )}
              {!(activePerpOnly && hl.state && !hl.state.address) && (
                <RecapHeaderCard
                  source={world}
                  summary={recapBundle.summary}
                  autoBaseline={recapBundle.autoBaseline}
                  onSetInitialCapital={activePerpOnly ? v => update({ perpInitialCapital: v }) : undefined}
                  onChangeRiskPct={pct => update(activePerpOnly ? { perpDefaultRiskPct: pct } : { manualDefaultRiskPct: pct })}
                  fmtMoney={activePerpOnly ? usd : dS}
                  reviewCount={toReview.length}
                  onOpenReview={toReview.length > 0 ? () => setReviewing(toReview) : undefined}
                />
              )}
            </>
          )}

          {/* One filter bar: compact single-row mobile toolbar + bottom sheet, full inline bar on desktop. */}
          {view === 'trades' && phone ? (
            <div className={s.invMobToolbar} data-own-gestures>
              <div className={s.invMobToolbarRow}>
                <div className={s.sxMiniSeg} role="group" aria-label="Account">
                  {WORLDS.map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={world === k}
                      onClick={() => {
                        setWorld(k);
                        setQ('');
                      }}
                    >
                      {k === 'manual' ? 'Stocks' : label}
                    </button>
                  ))}
                </div>
                <div className={s.mxViewSeg} role="tablist" aria-label="Trades display">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tradeView === 'list'}
                    aria-pressed={tradeView === 'list'}
                    aria-label="List view"
                    title="List view"
                    onClick={() => setTradeView('list')}
                  >
                    <Icon d={IC.list} size={15} />
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tradeView === 'ledger'}
                    aria-pressed={tradeView === 'ledger'}
                    aria-label="Ledger view"
                    title="Ledger view"
                    onClick={() => setTradeView('ledger')}
                  >
                    <Icon d={IC.summary} size={15} />
                  </button>
                </div>
                <div className={s.mxRightIcons}>
                  <button
                    type="button"
                    className={`${s.mxTbtn} ${s.mxTbtnIcon}`}
                    data-active={mobileTradeSearchVisible || undefined}
                    aria-label={mobileTradeSearchVisible ? 'Close search' : 'Search trades'}
                    aria-expanded={mobileTradeSearchVisible}
                    title="Search trades"
                    onClick={() => {
                      if (mobileTradeSearchVisible) {
                        setTradeSearchOpen(false);
                        if (q) setQ('');
                      } else {
                        setTradeFilterOpen(false);
                        setTradeSearchOpen(true);
                      }
                    }}
                  >
                    <Icon d={IC.search} size={15} />
                  </button>
                  <button
                    type="button"
                    className={`${s.mxTbtn} ${activeTradeFilterCount > 0 ? s.mxTbtnCompact : s.mxTbtnIcon}`}
                    data-open={tradeFilterOpen || undefined}
                    data-active={activeTradeFilterCount > 0 || undefined}
                    aria-haspopup="dialog"
                    aria-expanded={tradeFilterOpen}
                    aria-label={activeTradeFilterCount > 0 ? `Filter trades (${activeTradeFilterCount} active)` : 'Filter trades'}
                    title="Filter trades"
                    onClick={() => setTradeFilterOpen(v => !v)}
                  >
                    <Icon d={IC.filter} size={15} />
                    {activeTradeFilterCount > 0 && <span className={s.mxCount}>{activeTradeFilterCount}</span>}
                  </button>
                </div>
              </div>
              {mobileTradeSearchVisible && (
                <label className={s.mxSearch} style={{ width: '100%', maxWidth: 'none' }}>
                  <Icon d={IC.search} size={15} />
                  <input
                    ref={tradeSearchRef}
                    type="search"
                    value={q}
                    onChange={e => setQ(e.target.value)}
                    placeholder={perps ? 'Search BTC, HYPE…' : 'Search BBCA, NVDA…'}
                    aria-label="Search trades"
                  />
                  <button
                    type="button"
                    className={s.mxSearchClear}
                    aria-label={q ? 'Clear search' : 'Close search'}
                    onClick={() => {
                      if (q) {
                        setQ('');
                        tradeSearchRef.current?.focus();
                      } else {
                        setTradeSearchOpen(false);
                      }
                    }}
                  >
                    <Icon d={IC.close} size={14} />
                  </button>
                </label>
              )}
              {(activeTradeFilterCount > 0 || selectMode) && (
                <div className={s.txActiveBar} role="region" aria-label="Active trade filters">
                  {status !== 'all' && (
                    <span className={s.txActiveTag}>
                      <button type="button" className={s.txActiveTagBtn} onClick={() => setTradeFilterOpen(true)}>
                        {STATUS_LABELS[status]}
                      </button>
                      <button type="button" className={s.txActiveTagX} aria-label="Reset status filter" onClick={() => setStatus('all')}>
                        <Icon d={IC.close} size={12} />
                      </button>
                    </span>
                  )}
                  {period !== 'all' && (
                    <span className={s.txActiveTag}>
                      <button type="button" className={s.txActiveTagBtn} onClick={() => setTradeFilterOpen(true)}>
                        {PERIOD_LABELS[period]}
                      </button>
                      <button type="button" className={s.txActiveTagX} aria-label="Reset period filter" onClick={() => setPeriod('all')}>
                        <Icon d={IC.close} size={12} />
                      </button>
                    </span>
                  )}
                  {unjournaledOnly && (
                    <span className={s.txActiveTag}>
                      <button type="button" className={s.txActiveTagBtn} onClick={() => setTradeFilterOpen(true)}>
                        Unjournaled
                      </button>
                      <button type="button" className={s.txActiveTagX} aria-label="Remove unjournaled filter" onClick={() => setUnjournaledOnly(false)}>
                        <Icon d={IC.close} size={12} />
                      </button>
                    </span>
                  )}
                  {selectMode && (
                    <span className={s.txActiveTag}>
                      <button type="button" className={s.txActiveTagBtn} onClick={clearTradeSelection}>
                        Select mode
                      </button>
                      <button type="button" className={s.txActiveTagX} aria-label="Exit select mode" onClick={clearTradeSelection}>
                        <Icon d={IC.close} size={12} />
                      </button>
                    </span>
                  )}
                  <button type="button" className={s.mxLinkBtn} onClick={() => { clearTradeFilters(); clearTradeSelection(); }}>
                    Clear all
                  </button>
                </div>
              )}
              {tradeFilterOpen &&
                typeof document !== 'undefined' &&
                createPortal(
                  <>
                    <div className={s.sheetBackdrop} onClick={() => setTradeFilterOpen(false)} aria-hidden="true" />
                    <div
                      className={`${s.mxPop} ${s.mxPopFilter}`}
                      role="dialog"
                      aria-label="Filter trades"
                      style={tradeFilterSwipe.style}
                      {...tradeFilterSwipe.handlers}
                    >
                      <div className={s.sheetGrab} aria-hidden="true" />
                      <div className={s.mxPopHead}>
                        <span className={s.mxPopTitle}>Filters</span>
                        <button type="button" className={`${s.iconBtnSm} ${s.mobileOnly}`} aria-label="Close filters" onClick={() => setTradeFilterOpen(false)}>
                          <Icon d={IC.close} size={16} />
                        </button>
                      </div>
                      <div className={s.txFilterBody}>
                        <div className={s.txFilterField}>
                          <span className={s.txFilterLabel}>Status</span>
                          <div className={s.txTypeSeg3} role="group" aria-label="Open or closed">
                            {(['all', 'open', 'closed'] as Status[]).map(k => (
                              <button
                                key={k}
                                type="button"
                                className={s.txTypeBtn}
                                aria-pressed={status === k}
                                onClick={() => setStatus(k)}
                              >
                                {STATUS_LABELS[k]}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className={s.txFilterField}>
                          <span className={s.txFilterLabel}>Period</span>
                          <div className={s.txChipGrid} role="group" aria-label="Period">
                            {(['all', 'year', '30', '7'] as Period[]).map(k => (
                              <button
                                key={k}
                                type="button"
                                className={s.txChipBtn}
                                aria-pressed={period === k}
                                onClick={() => setPeriod(k)}
                              >
                                {PERIOD_LABELS[k]}
                              </button>
                            ))}
                          </div>
                        </div>
                        {(unjournaledCount > 0 || shown.length > 0) && (
                          <div className={s.txFilterField}>
                            <span className={s.txFilterLabel}>Quick options</span>
                            <div className={s.txQuickRow}>
                              {unjournaledCount > 0 && (
                                <button
                                  type="button"
                                  className={s.txChipBtn}
                                  aria-pressed={unjournaledOnly}
                                  onClick={() => setUnjournaledOnly(v => !v)}
                                >
                                  <span>Unjournaled</span>
                                  <span className={s.txChipCount}>{unjournaledCount}</span>
                                </button>
                              )}
                              {shown.length > 0 && (
                                <button
                                  type="button"
                                  className={s.txChipBtn}
                                  aria-pressed={selectMode || selectedTradeKeys.size > 0}
                                  onClick={() => {
                                    if (selectMode || selectedTradeKeys.size > 0) clearTradeSelection();
                                    else setSelectMode(true);
                                    setTradeFilterOpen(false);
                                  }}
                                >
                                  <span>{selectMode || selectedTradeKeys.size > 0 ? 'Done selecting' : 'Select to journal'}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                        {(toReview.length > 0 || !activePerpOnly || recapBundle.rows.length > 0) && (
                          <div className={s.txFilterDivider} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {toReview.length > 0 && (
                              <button
                                type="button"
                                className={s.txSheetAction}
                                onClick={() => {
                                  setTradeFilterOpen(false);
                                  setReviewing(toReview);
                                }}
                              >
                                <span className={s.badgeDot} style={{ background: C.amber }} aria-hidden="true" />
                                <span>Review {toReview.length} {toReview.length === 1 ? 'trade' : 'trades'}</span>
                              </button>
                            )}
                            {!activePerpOnly && (
                              <button
                                type="button"
                                className={s.txSheetAction}
                                onClick={() => {
                                  setTradeFilterOpen(false);
                                  setPxOpen(true);
                                }}
                              >
                                <Icon d={IC.edit} size={15} />
                                <span>Enter manual prices</span>
                              </button>
                            )}
                            {recapBundle.rows.length > 0 && (
                              <button
                                type="button"
                                className={s.txSheetAction}
                                onClick={() => {
                                  downloadRecapCsv();
                                  setTradeFilterOpen(false);
                                }}
                              >
                                <Icon d={IC.download} size={15} />
                                <span>Export {recapBundle.rows.length} {recapBundle.rows.length === 1 ? 'trade' : 'trades'} to CSV</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      <div className={s.txFilterFoot}>
                        {activeTradeFilterCount > 0 && (
                          <button type="button" className={s.btnOutlineSm} onClick={clearTradeFilters}>
                            Reset
                          </button>
                        )}
                        <button type="button" className={`${s.btnPrimary} ${s.txFilterApply}`} onClick={() => setTradeFilterOpen(false)}>
                          Show {shown.length} {shown.length === 1 ? 'trade' : 'trades'}
                        </button>
                      </div>
                    </div>
                  </>,
                  document.body,
                )}
            </div>
          ) : (
            <div className={s.invFilters} data-own-gestures>
            {view === 'insights' && (
              <div className={s.sxMiniSeg} role="group" aria-label="Account scope">
                <button type="button" aria-pressed={insightsScope === 'all'} onClick={() => setInsightsScope('all')}>
                  All accounts
                </button>
                {WORLDS.map(([k, label]) => (
                  <button key={k} type="button" aria-pressed={insightsScope === k} onClick={() => setInsightsScope(k)}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            {view === 'trades' && (
              <div className={s.sxMiniSeg} role="group" aria-label="Account">
                {WORLDS.map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={world === k}
                    onClick={() => {
                      setWorld(k);
                      setQ('');
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {view === 'trades' && (
              <div className={s.sxMiniSeg} role="tablist" aria-label="Trades display">
                {(['list', 'ledger'] as const).map(k => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={tradeView === k}
                    aria-pressed={tradeView === k}
                    onClick={() => setTradeView(k)}
                  >
                    {k === 'list' ? 'List' : 'Ledger'}
                  </button>
                ))}
              </div>
            )}
            {view === 'trades' && (
              <Select
                size="sm"
                ariaLabel="Open or closed"
                value={status}
                onChange={setStatus}
                options={[
                  { value: 'all' as const, label: 'Open & closed' },
                  { value: 'open' as const, label: 'Open' },
                  { value: 'closed' as const, label: 'Closed' },
                ]}
              />
            )}
            <Select
              size="sm"
              ariaLabel="Period"
              value={period}
              onChange={setPeriod}
              options={[
                { value: 'all' as const, label: 'All time' },
                { value: 'year' as const, label: 'This year' },
                { value: '30' as const, label: 'Last 30 days' },
                { value: '7' as const, label: 'Last 7 days' },
              ]}
            />
            {view === 'trades' && (
              <>
                <label className={s.invSearch}>
                  <Icon d={IC.search} size={14} color={C.textMuted} />
                  <input value={q} onChange={e => setQ(e.target.value)} placeholder={perps ? 'Search BTC, HYPE…' : 'Search BBCA, NVDA…'} aria-label="Search trades" />
                </label>
                {(status !== 'all' || period !== 'all' || unjournaledOnly || needle) && (
                  <button
                    type="button"
                    className={s.textBtnSm}
                    onClick={() => {
                      setStatus('all');
                      setPeriod('all');
                      setUnjournaledOnly(false);
                      setQ('');
                    }}
                  >
                    Clear
                  </button>
                )}
                {unjournaledCount > 0 && (
                  <button
                    type="button"
                    className={unjournaledOnly ? s.invFilterBtnOn : s.invFilterBtn}
                    aria-pressed={unjournaledOnly}
                    onClick={() => setUnjournaledOnly(v => !v)}
                    title="Show only trades without a linked journal entry"
                  >
                    Unjournaled ({unjournaledCount})
                  </button>
                )}
                {shown.length > 0 && (
                  <button
                    type="button"
                    className={selectMode || selectedTradeKeys.size > 0 ? s.invFilterBtnOn : s.invFilterBtn}
                    aria-pressed={selectMode || selectedTradeKeys.size > 0}
                    onClick={() => {
                      if (selectMode || selectedTradeKeys.size > 0) clearTradeSelection();
                      else setSelectMode(true);
                    }}
                    title="Select one or multiple trades to journal together"
                  >
                    {selectedTradeKeys.size > 0 ? `Selected (${selectedTradeKeys.size})` : selectMode ? 'Done' : 'Select'}
                  </button>
                )}
                {toReview.length > 0 && (
                  <button type="button" className={s.invFilterBtn} onClick={() => setReviewing(toReview)}>
                    <span className={s.badgeDot} style={{ background: C.amber }} aria-hidden="true" />
                    Review {toReview.length}
                  </button>
                )}
              </>
            )}
            </div>
          )}

          {activePerpOnly && hl.state && !hl.state.address ? (
            <ConnectWallet hl={hl} />
          ) : view === 'trades' ? (
            <>
              {tradeView === 'ledger' ? (
                <TradingLedger
                  rows={recapBundle.rows}
                  source={world}
                  hl={hl}
                  fmtMoney={activePerpOnly ? usd : dS}
                  entriesByTradeKey={entriesByTradeKey}
                  manualMeta={settings.manualTradeMeta ?? {}}
                  onSaveManualMeta={saveManualMeta}
                  onSaveManualLevels={saveManualLevels}
                  onEditManual={setEditing}
                  onOpenJournalEntry={entryId => {
                    setOpenJournalTarget({ id: entryId, mode: 'read' });
                    setView('journal');
                  }}
                  onJournalTrade={item => {
                    setJournalDraftTrades([item]);
                    setView('journal');
                  }}
                  onLinkTradeToExisting={item => setAttachModalTrades([item])}
                />
              ) : (
                <Journal
                  today={cycle.today}
                  todayISO={todayISO}
                  P={P}
                  items={shown}
                  hl={hl}
                  openId={jOpen}
                  setOpenId={setJOpen}
                  onClose={(id, ex) => {
                    const t = stored.find(x => x.id === id);
                    if (t) saveTrade({ ...t, ex });
                  }}
                  stored={stored}
                  updates={updates}
                  onEdit={setEditing}
                  onSaveUpdate={saveUpdate}
                  onDeleteUpdate={deleteUpdate}
                  manualMeta={settings.manualTradeMeta ?? {}}
                  onSaveManualMeta={saveManualMeta}
                  selectedKeys={selectedTradeKeys}
                  selectMode={selectMode}
                  onToggleSelect={toggleSelectTrade}
                  entriesByTradeKey={entriesByTradeKey}
                  onOpenJournalEntry={entryId => {
                    setOpenJournalTarget({ id: entryId, mode: 'read' });
                    setView('journal');
                  }}
                  onJournalTrade={item => {
                    setJournalDraftTrades([item]);
                    setView('journal');
                  }}
                  onLinkTradeToExisting={item => setAttachModalTrades([item])}
                />
              )}
              {selectedTrades.length > 0 && (
                <div className={s.invBulkBar} role="region" aria-label="Selected trades actions">
                  <div className={s.invBulkInfo}>
                    <strong>
                      {selectedTrades.length} {selectedTrades.length === 1 ? 'trade' : 'trades'} selected
                    </strong>
                    <span className={s.caption}>
                      {selectedSummary.sourceLabel} ·{' '}
                      <strong style={{ color: plInk(selectedSummary.netPnl) }}>{dS(selectedSummary.netPnl, true)}</strong>
                    </span>
                  </div>
                  <div className={s.invBulkActions}>
                    <button type="button" className={s.textBtnSm} onClick={clearTradeSelection}>
                      Clear
                    </button>
                    <button
                      type="button"
                      className={s.btnOutlineSm}
                      onClick={() => setAttachModalTrades(selectedTrades)}
                    >
                      <Icon d={IC.link} size={13} /> Link to existing
                    </button>
                    <button
                      type="button"
                      className={s.btnPrimarySm}
                      onClick={() => {
                        setJournalDraftTrades(selectedTrades);
                        setSelectedTradeKeys(new Set());
                        setSelectMode(false);
                        setView('journal');
                      }}
                    >
                      <Icon d={IC.edit} size={13} /> New journal ({selectedTrades.length})
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <Review today={cycle.today} items={insightItems} from={from} dS={insightMoney} entriesByTradeKey={entriesByTradeKey} />
              {insightsScope !== 'perp' && (
                <>
                  <Portfolio cycle={cycle} P={P} />
                  <Progress today={cycle.today} snaps={snaps} />
                </>
              )}
            </>
          )}
        </>
      )}
      </div>

      {reviewing && (
        <QuickReview
          queue={reviewing}
          hl={hl}
          onSaveManual={(id, ex) => {
            const t = stored.find(x => x.id === id);
            if (t) saveTrade({ ...t, ex });
          }}
          onClose={() => setReviewing(null)}
        />
      )}
      {pxOpen && (
        <PriceModal
          P={P}
          onClose={() => setPxOpen(false)}
          onSave={map => {
            // Typed prices are manual: they stop counting as Google Finance quotes.
            const auto = Object.fromEntries(Object.entries(prices.auto ?? {}).filter(([tk]) => !(tk in map)));
            savePrices({ ...prices, map: { ...prices.map, ...map }, auto, at: todayISO });
            setPxOpen(false);
          }}
        />
      )}
      {editing && (
        <EntryModal
          todayISO={todayISO}
          portfolioValue={P.tot}
          editing={editing}
          onClose={() => setEditing(null)}
          onSave={t => {
            saveTrade(t);
            setEditing(null);
          }}
        />
      )}
      {formOpen && (
        <EntryModal
          todayISO={todayISO}
          portfolioValue={P.tot}
          onClose={() => setFormOpen(false)}
          onSave={t => {
            saveTrade(t);
            setFormOpen(false);
            goJournal(t.id);
          }}
        />
      )}
      {attachModalTrades && (
        <AttachToJournalModal
          trades={attachModalTrades}
          entries={journalEntries}
          dS={dS}
          onAttach={entry => attachTradesToExistingEntry(entry, attachModalTrades)}
          onCreateNew={() => {
            setJournalDraftTrades(attachModalTrades);
            setAttachModalTrades(null);
            setSelectedTradeKeys(new Set());
            setSelectMode(false);
            setView('journal');
          }}
          onClose={() => setAttachModalTrades(null)}
        />
      )}
    </div>
  );
}

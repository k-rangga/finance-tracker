import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import s from '../../styles/ui.module.css';
import { IC, Icon } from '../../components/Icon';
import { useData } from '../../lib/data';
import { fmtFull, fmtShort, toISO } from '../../lib/format';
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
import { HL_COLOR, Journal } from './Journal';
import { Review } from './Review';
import { PriceModal } from './PriceModal';
import { EntryModal } from './EntryModal';
import { ConnectWallet, usePerps } from './Perps';
import { allTrades, needsReview, type AnyTrade, type Source } from './trades';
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
const WORLDS: [Source, string, string][] = [
  ['manual', 'Stocks & crypto', 'var(--category-1)'],
  ['perp', 'Perps', HL_COLOR],
];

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

export function Invest({ cycle, wealth, budget, impulse }: { cycle: Cycle; wealth?: WealthSnapshot; budget?: Budget; impulse?: ImpulseSummary }) {
  const { settings } = useSettings();
  const todayISO = toISO(cycle.today);
  const { journal: stored, updates, prices, snaps, saveTrade, saveUpdate, deleteUpdate, savePrices, saveSnapshot } = useData();
  // Positions with their avg ups/downs folded in; the stored entries stay as first bought.
  const journal = useMemo(() => stored.map(t => effectiveTrade(t, updates)), [stored, updates]);
  const [editing, setEditing] = useState<Trade | null>(null);
  const [world, setWorldState] = useState<Source>(() => (storage.getRaw(WORLD_KEY) === 'perp' ? 'perp' : 'manual'));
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
  const [status, setStatus] = useState<Status>('all');
  const [period, setPeriod] = useState<Period>('all');
  const [q, setQ] = useState('');
  /** The quick review's queue, fixed when it opens so reviewed trades don't shift it. */
  const [reviewing, setReviewing] = useState<AnyTrade[] | null>(null);
  const { dF, dS } = useInvestFmt();
  const [jOpen, setJOpen] = useState<string | null>(null);
  const [pxOpen, setPxOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  const P = useMemo(() => computePortfolio(journal, prices, settings.fxRate, cycle.today.getFullYear()), [journal, prices, settings.fxRate, cycle.today]);
  // Hyperliquid, synced once for every tab; its trades join the typed-in ones in one list, in rupiah.
  const hl = usePerps();
  const items = useMemo(() => allTrades(P, journal, hl.trades, hl.notes, settings.fxRate), [P, journal, hl.trades, hl.notes, settings.fxRate]);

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
  /** Money in this account's own currency: rupiah for stocks (or your display currency), dollars for perps. */
  const money = (idr: number, signed = false) => (perps ? usd(idr / settings.fxRate, signed) : dS(idr, signed));

  // The three numbers on top: what's in the account, what's open, what's realised this year.
  const realizedYear = mine.filter(t => t.closed && t.closed.getFullYear() === year).reduce((a, t) => a + t.pnl, 0);
  const hlOpen = (hl.state?.positions ?? []).reduce((a, p) => a + p.unrealized, 0);
  const strip: { label: string; value: string; ink?: string }[] = perps
    ? [
        { label: 'Account', value: hl.state?.equity != null ? usd(hl.state.equity) : '—' },
        { label: 'Open', value: usd(hlOpen, true), ink: plInk(hlOpen) },
        { label: `Realised ${year}`, value: money(realizedYear, true), ink: plInk(realizedYear) },
      ]
    : [
        { label: 'Value', value: dS(P.tot) },
        { label: 'Open', value: dS(P.upl, true), ink: plInk(P.upl) },
        { label: `Realised ${year}`, value: dS(P.realized, true), ink: plInk(P.realized) },
      ];
  const allAccounts = P.tot + (hl.state?.equity ?? 0) * settings.fxRate;
  const px = priceNote(prices, cycle.today);
  const status_ = perps
    ? hl.error || (hl.state?.syncedAt ? `Synced ${new Date(hl.state.syncedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : '')
    : quoteMsg || px.text;
  const refreshing = view === 'insights' && insightsScope === 'all' ? quoting || hl.syncing : perps ? hl.syncing : quoting;
  const refresh = () => {
    if (view === 'insights' && insightsScope === 'all') {
      void refreshPrices();
      void hl.sync();
    } else if (perps) {
      void hl.sync();
    } else {
      void refreshPrices();
    }
  };
  const insightItems = insightsScope === 'all' ? items : items.filter(t => t.source === insightsScope);
  const insightMoney = (idr: number, signed = false) =>
    insightsScope === 'perp' ? usd(idr / settings.fxRate, signed) : dS(idr, signed);
  const activePerpOnly = view === 'insights' ? insightsScope === 'perp' : perps;
  const insightRealizedYear = insightItems
    .filter(t => t.closed && t.closed.getFullYear() === year)
    .reduce((a, t) => a + t.pnl, 0);
  const allOpenTotal = P.upl + hlOpen * settings.fxRate;
  const activeStrip =
    view === 'insights' && insightsScope === 'all'
      ? [
          { label: 'All accounts', value: dS(allAccounts) },
          { label: 'Open', value: dS(allOpenTotal, true), ink: plInk(allOpenTotal) },
          { label: `Realised ${year}`, value: dS(insightRealizedYear, true), ink: plInk(insightRealizedYear) },
        ]
      : strip;
  const curMonthLabel = new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

  return (
    <div className={s.fadeReveal} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Current portfolio & daily history, account trades, editorial journal, and insights. */}
      <div className={s.invHead}>
        {view === 'trades' && (
          <div className={s.pills} role="group" aria-label="Account">
            {WORLDS.map(([k, label, ink]) => (
              <button
                key={k}
                type="button"
                aria-pressed={world === k}
                className={world === k ? s.optOn : s.opt}
                onClick={() => {
                  setWorld(k);
                  setQ('');
                }}
              >
                <span
                  className={s.badgeDot}
                  style={{ background: world === k ? 'rgba(255, 250, 242, 0.92)' : ink, display: 'inline-block', marginRight: 7, verticalAlign: 'middle' }}
                  aria-hidden="true"
                />
                {label}
              </button>
            ))}
          </div>
        )}
        {view === 'insights' && (
          <div className={s.pills} role="group" aria-label="Account scope">
            <button
              type="button"
              aria-pressed={insightsScope === 'all'}
              className={insightsScope === 'all' ? s.optOn : s.opt}
              onClick={() => setInsightsScope('all')}
            >
              All accounts
            </button>
            {WORLDS.map(([k, label, ink]) => (
              <button
                key={k}
                type="button"
                aria-pressed={insightsScope === k}
                className={insightsScope === k ? s.optOn : s.opt}
                onClick={() => setInsightsScope(k)}
              >
                <span
                  className={s.badgeDot}
                  style={{ background: insightsScope === k ? 'rgba(255, 250, 242, 0.92)' : ink, display: 'inline-block', marginRight: 7, verticalAlign: 'middle' }}
                  aria-hidden="true"
                />
                {label}
              </button>
            ))}
          </div>
        )}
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
      ) : activePerpOnly && hl.state && !hl.state.address ? (
        <ConnectWallet hl={hl} />
      ) : (
        <>
          {/* What's in the account now, in its own currency. */}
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
                {view === 'insights' && insightsScope === 'all' ? px.text : status_}
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                {!(view === 'insights' && insightsScope === 'all') && <span>All accounts {dS(allAccounts)}</span>}
                {!activePerpOnly && (
                  <button type="button" className={s.linkBtn} style={{ fontSize: 12.5 }} onClick={() => setPxOpen(true)}>
                    Enter prices
                  </button>
                )}
              </span>
            </span>
          </div>

          {/* One filter bar: open or closed, when, which name, and what still needs a review. */}
          <div className={s.invFilters} data-own-gestures>
            {view === 'trades' && (
              <Select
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
                  <Icon d={IC.search} size={15} color={C.textMuted} />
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
                    Clear filters
                  </button>
                )}
                {unjournaledCount > 0 && (
                  <button
                    type="button"
                    className={unjournaledOnly ? s.optOn : s.opt}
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
                    className={selectMode || selectedTradeKeys.size > 0 ? s.optOn : s.opt}
                    aria-pressed={selectMode || selectedTradeKeys.size > 0}
                    onClick={() => {
                      if (selectMode || selectedTradeKeys.size > 0) clearTradeSelection();
                      else setSelectMode(true);
                    }}
                    title="Select one or multiple trades to journal together"
                  >
                    {selectedTradeKeys.size > 0 ? `Selected (${selectedTradeKeys.size})` : selectMode ? 'Done selecting' : 'Select'}
                  </button>
                )}
                {toReview.length > 0 && (
                  <button type="button" className={s.opt} onClick={() => setReviewing(toReview)}>
                    <span className={s.badgeDot} style={{ background: C.amber, display: 'inline-block', marginRight: 7, verticalAlign: 'middle' }} aria-hidden="true" />
                    Review {toReview.length}
                  </button>
                )}
              </>
            )}
          </div>

          {view === 'trades' ? (
            <>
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

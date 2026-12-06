import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import s from '../../styles/ui.module.css';
import { IC, Icon } from '../../components/Icon';
import { JournalEditorSkeleton, JournalFeedSkeleton } from '../../components/LoadingPrimitives';
import { Logo } from '../../components/Logo';
import {
  deleteJournalEntry,
  excerptOf,
  extractLinkedTradeIds,
  getCachedJournalEntries,
  hasDraftBackup,
  isPreTradeEntry,
  leadImageOf,
  listJournalEntries,
  newJournalId,
  readingTimeMinutes,
  saveJournalEntry,
  syncTradesInBody,
  type JournalEntry,
} from '../../lib/journal';
import { C, plInk } from '../../lib/tokens';
import { usd } from '../../lib/perps';
import type { Budget } from '../../lib/budget';
import { useSettings } from '../../lib/settings';
import { storage } from '../../lib/storage';
import type { ImpulseSummary, WealthSnapshot } from '../../lib/wealth';
import { JournalImage, JournalReader } from './JournalArticle';
import { JournalHabitCard } from './JournalHabitCard';
import { buildJournalHabitGrid, togglePaperDate } from './journalHabit';
import { journalHashOf, parseJournalHash, pushJournalHash } from './journalRoute';
import { localIsoDate } from './tradeFilter';
import { buildEntriesByTradeKey, buildPreTradeDraft, buildTradeJournalDraft, summarizeLinkedTrades } from './tradeJournal';
import { TradeLinkPicker } from './TradeLinkPicker';
import { reviewStats, SOURCE_NAME, type AnyTrade, type Source } from './trades';

const loadEditor = () => import('./JournalEditor');
const JournalEditor = lazy(() => loadEditor().then(m => ({ default: m.JournalEditor })));
export const preloadJournalEditor = () => {
  void loadEditor();
};
const preloadEditor = preloadJournalEditor;

export type JournalHeaderAction = 'new' | 'pretrade' | 'monthly' | 'loss' | 'cashflow' | 'scripts';

type Props = {
  account: 'all' | Source;
  /** All trades across accounts (used for live trade embeds, monthly recap, and Maxie drafting). */
  items: AnyTrade[];
  /** Money from rupiah, in the account's own currency. */
  dS: (idr: number, signed?: boolean) => string;
  /** Optional lifted journal state from Invest.tsx so Trades & Journal share live backlinks. */
  entries?: JournalEntry[];
  loading?: boolean;
  err?: string;
  onEntrySaved?: (saved: JournalEntry) => void;
  onEntryDeleted?: (id: string) => Promise<void> | void;
  onCommentCountChange?: (entryId: string, count: number) => void;
  /** Optional cycle & wealth context for guided Rich Dad / Jakarta reflection templates. */
  wealth?: WealthSnapshot;
  budget?: Budget;
  impulse?: ImpulseSummary;
  /** Optional summary strip for quick access to current portfolio & daily history from inside Journal. */
  portfolioBar?: {
    total: number;
    upl: number;
    dayDelta: number | null;
    dayDeltaPct: number | null;
    openCount: number;
    onOpenPortfolio: () => void;
  };
  /** Opens the quick review, when trades are waiting. */
  onReview?: () => void;
  /** Optional 1 or multiple trades to immediately start a new journal entry from. */
  draftFromTrades?: AnyTrade[] | null;
  onConsumedDraftTrades?: () => void;
  /** Optional target entry ID to open directly from a Trade backlink or attachment action. */
  openTarget?: { id: string; mode: 'read' | 'edit' } | null;
  onConsumedOpenTarget?: () => void;
  /** Hide internal publication header when parent Invest screen places Templates + New entry in its top bar. */
  hideHeader?: boolean;
  /** Optional action triggered from the parent Invest header (Templates or New entry). */
  headerAction?: { kind: JournalHeaderAction; seq: number } | null;
  onConsumedHeaderAction?: () => void;
};

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

const monthOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/**
 * Substack-style Journal Publication:
 * - Clean editorial feed of your entries (with cover/inline thumbnails, reading time, tags, and comment counts)
 * - Click any entry for the Reader view (with inline images, embedded trade cards, and bottom Reflections/Comments)
 * - Distraction-free Editor with autosave, paste/drop image upload, live trade embeds, and Maxie drafting
 */
export function JournalFeed({
  account,
  items,
  dS,
  entries: controlledEntries,
  loading: controlledLoading,
  err: controlledErr,
  onEntrySaved,
  onEntryDeleted,
  onCommentCountChange: onExternalCommentCount,
  wealth,
  budget,
  impulse,
  draftFromTrades,
  onConsumedDraftTrades,
  openTarget,
  onConsumedOpenTarget,
  hideHeader = false,
  headerAction,
  onConsumedHeaderAction,
}: Props) {
  const { settings, update, short } = useSettings();
  const [localEntries, setLocalEntries] = useState<JournalEntry[]>(() =>
    controlledEntries === undefined ? getCachedJournalEntries() ?? [] : [],
  );
  const [localLoading, setLocalLoading] = useState(
    () => controlledEntries === undefined && getCachedJournalEntries() === null,
  );
  const [localErr, setLocalErr] = useState('');
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const templatesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!templatesOpen) return;
    const onDown = (e: MouseEvent) => {
      if (templatesRef.current && !templatesRef.current.contains(e.target as Node)) {
        setTemplatesOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTemplatesOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [templatesOpen]);

  const isControlled = controlledEntries !== undefined;
  const entries = controlledEntries ?? localEntries;
  const loading = controlledLoading ?? localLoading;
  const err = controlledErr ?? localErr;

  const initialRoute = useMemo(
    () => (typeof location !== 'undefined' ? parseJournalHash(location.hash) : { isJournal: false, entryId: null, mode: 'feed' as const }),
    [],
  );
  const [mode, setMode] = useState<'feed' | 'read' | 'edit'>(() => (initialRoute.entryId ? initialRoute.mode : 'feed'));
  const [activeId, setActiveId] = useState<string | null>(() => initialRoute.entryId);
  const [draftEntry, setDraftEntry] = useState<JournalEntry | null>(null);
  const pushedInSessionRef = useRef(false);
  const [linkingEntry, setLinkingEntry] = useState<JournalEntry | null>(null);
  const [savingLinks, setSavingLinks] = useState(false);

  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft'>('all');
  const [tagFilter, setTagFilter] = useState('');
  const [dateFilter, setDateFilter] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'created' | 'updated'>('created');
  const [habitWeeks, setHabitWeeks] = useState<20 | 34>(() =>
    storage.getRaw('maxie.journalHabitWeeks') === '34' ? 34 : 20,
  );
  const [query, setQuery] = useState('');

  const tradesById = useMemo(() => new Map(items.map(t => [t.key, t])), [items]);

  // Sync browser Back / Forward navigation within #journal, #journal/<id>, and #journal/<id>/edit.
  useEffect(() => {
    const onHashNav = () => {
      const r = parseJournalHash(window.location.hash);
      if (!r.isJournal) return;
      setActiveId(r.entryId);
      setMode(r.entryId ? r.mode : 'feed');
      if (!r.entryId) setDraftEntry(null);
    };
    window.addEventListener('popstate', onHashNav);
    window.addEventListener('hashchange', onHashNav);
    return () => {
      window.removeEventListener('popstate', onHashNav);
      window.removeEventListener('hashchange', onHashNav);
    };
  }, []);

  const openReader = useCallback((id: string) => {
    pushedInSessionRef.current = true;
    setActiveId(id);
    setMode('read');
    pushJournalHash(journalHashOf(id, 'read'));
  }, []);

  const openEditorForEntry = useCallback((entry: JournalEntry) => {
    preloadEditor();
    pushedInSessionRef.current = true;
    setActiveId(entry.id);
    setDraftEntry(entry);
    setMode('edit');
    pushJournalHash(journalHashOf(entry.id, 'edit'));
  }, []);

  const openFeed = useCallback(() => {
    if (pushedInSessionRef.current && typeof window !== 'undefined' && parseJournalHash(window.location.hash).entryId) {
      pushedInSessionRef.current = false;
      window.history.back();
      return;
    }
    setMode('feed');
    setActiveId(null);
    setDraftEntry(null);
    pushJournalHash('#journal', true);
  }, []);

  // Load entries independently only if not already lifted in parent Invest screen.
  useEffect(() => {
    if (isControlled) return;
    let alive = true;
    if (getCachedJournalEntries() === null) setLocalLoading(true);
    setLocalErr('');
    listJournalEntries()
      .then(list => {
        if (!alive) return;
        setLocalEntries(list);
        for (const entry of list) {
          if (hasDraftBackup(entry.id)) {
            void saveJournalEntry(entry)
              .then(saved => {
                if (!alive) return;
                setLocalEntries(prev =>
                  prev.map(x =>
                    x.id === saved.id ? { ...saved, commentCount: x.commentCount ?? saved.commentCount ?? 0 } : x,
                  ),
                );
              })
              .catch(() => {
                // Keep local backup until a subsequent save succeeds.
              });
          }
        }
      })
      .catch(e => {
        if (alive) setLocalErr(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (alive) setLocalLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [isControlled]);

  // Start a pre-filled entry when jumping from 1 or multiple selected trades.
  useEffect(() => {
    if (!draftFromTrades || draftFromTrades.length === 0) return;
    preloadEditor();
    const now = new Date().toISOString();
    const draft = buildTradeJournalDraft(draftFromTrades, dS);
    const id = newJournalId('je');
    pushedInSessionRef.current = true;
    setDraftEntry({
      id,
      account: draft.account,
      title: draft.title,
      subtitle: draft.subtitle,
      body: draft.body,
      coverPath: null,
      tags: draft.tags,
      status: 'draft',
      createdAt: now,
      updatedAt: now,
      commentCount: 0,
    });
    setActiveId(null);
    setMode('edit');
    pushJournalHash(journalHashOf(id, 'edit'));
    onConsumedDraftTrades?.();
  }, [draftFromTrades, dS, onConsumedDraftTrades]);

  // Jump straight to a target entry in Read or Edit mode (e.g. from a Trade backlink or Attach flow).
  useEffect(() => {
    if (!openTarget) return;
    const found = entries.find(e => e.id === openTarget.id);
    if (found) {
      pushedInSessionRef.current = true;
      setActiveId(found.id);
      setDraftEntry(found);
      setMode(openTarget.mode);
      pushJournalHash(journalHashOf(found.id, openTarget.mode));
    }
    onConsumedOpenTarget?.();
  }, [openTarget, entries, onConsumedOpenTarget]);

  const startNewEntry = (template?: { title?: string; subtitle?: string; body?: string; tags?: string[]; account?: 'all' | Source }) => {
    preloadEditor();
    const now = new Date().toISOString();
    const id = newJournalId('je');
    pushedInSessionRef.current = true;
    setDraftEntry({
      id,
      account: template?.account ?? account,
      title: template?.title ?? '',
      subtitle: template?.subtitle ?? '',
      body: template?.body ?? '',
      coverPath: null,
      tags: template?.tags ?? [],
      status: 'draft',
      createdAt: now,
      updatedAt: now,
      commentCount: 0,
    });
    setActiveId(null);
    setMode('edit');
    pushJournalHash(journalHashOf(id, 'edit'));
  };

  const handleSaved = (saved: JournalEntry) => {
    if (onEntrySaved) {
      onEntrySaved(saved);
    } else {
      setLocalEntries(prev => {
        const idx = prev.findIndex(x => x.id === saved.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...saved, commentCount: prev[idx].commentCount ?? saved.commentCount ?? 0 };
          return next;
        }
        return [saved, ...prev];
      });
    }
    setActiveId(saved.id);
    setDraftEntry(saved);
    if (typeof window !== 'undefined' && mode === 'edit') {
      pushJournalHash(journalHashOf(saved.id, 'edit'), true);
    }
  };

  const handleDelete = async (id: string) => {
    if (onEntryDeleted) {
      await onEntryDeleted(id);
    } else {
      await deleteJournalEntry(id);
      setLocalEntries(prev => prev.filter(x => x.id !== id));
    }
    pushedInSessionRef.current = false;
    setActiveId(null);
    setDraftEntry(null);
    setMode('feed');
    pushJournalHash('#journal', true);
  };

  const handleCommentCountChange = (entryId: string, count: number) => {
    if (onExternalCommentCount) {
      onExternalCommentCount(entryId, count);
    } else {
      setLocalEntries(prev => prev.map(x => (x.id === entryId ? { ...x, commentCount: count } : x)));
    }
  };

  const activeEntry = useMemo(
    () => (activeId ? entries.find(x => x.id === activeId) ?? draftEntry : draftEntry),
    [activeId, entries, draftEntry],
  );

  // Current month's trade recap for a gentle editorial starter.
  const curMonth = monthOf(new Date());
  const curMonthName = new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const monthTrades = useMemo(() => items.filter(t => t.closed && monthOf(t.closed) === curMonth), [items, curMonth]);
  const monthStats = useMemo(() => reviewStats(monthTrades), [monthTrades]);

  const startMonthlyReview = () => {
    const topTrades = [...monthTrades].sort((a, b) => Math.abs(b.pnl) - Math.abs(a.pnl)).slice(0, 3);
    const embeds = topTrades.map(t => `[[trade:${t.key}]]`).join('\n\n');
    const summaryLine = monthStats.count
      ? `${monthStats.count} closed trades · ${Math.round(monthStats.winRate ?? 0)}% wins · ${dS(monthStats.pnl, true)}`
      : account === 'all'
        ? 'Trading & investing reflection'
        : `${SOURCE_NAME[account]} reflection`;
    startNewEntry({
      title: `${curMonthName} — Trading Journal`,
      subtitle: summaryLine,
      tags: ['Monthly review'],
      body: [
        '## What worked this month',
        '',
        '- ',
        '',
        '## What to refine next month',
        '',
        '- ',
        ...(embeds ? ['', '## Key trades', '', embeds] : []),
        '',
        '> Main rule to carry forward: ',
      ].join('\n'),
    });
  };

  /** Guided reflection 1 (Jakarta study: parental & cultural money scripts). */
  const startMoneyScripts = () => {
    startNewEntry({
      title: 'My Money Scripts — What I Keep vs. Rewrite',
      subtitle: 'Understanding the saving & spending beliefs I grew up with',
      tags: ['Money scripts', 'Mindset'],
      body: [
        '## 1. Habits I inherited from home',
        'What did my parents or family teach me about saving, debt, and investing?',
        '',
        '- ',
        '',
        '## 2. Which beliefs still serve me',
        '',
        '- ',
        '',
        '## 3. Which scripts I am rewriting now',
        '(e.g., shifting from "I can\'t afford it" to "How can I afford it?", or building an asset column before upgrading lifestyle)',
        '',
        '- ',
        '',
        '> One calm money habit I am practicing this cycle: ',
      ].join('\n'),
    });
  };

  /** Guided reflection 2 (Rich Dad: Full Personal Cash-Flow Statement letter). */
  const startCashflowLetter = () => {
    const snapshotLines = wealth
      ? [
          `- **Survival Runway:** ${wealth.runwayMonths.toFixed(1)} months (${wealth.runwayDays} days forward)`,
          `- **Freedom Ratio:** ${wealth.freedomPct.toFixed(1)}% (${short(wealth.passiveMonthly)}/mo passive vs. ${short(wealth.monthlyExpenses)}/mo expenses · ${wealth.freedomStage})`,
          `- **Balance Sheet:** ${short(wealth.assetsTotal)} productive assets vs. ${short(wealth.liabilitiesTotal)} liabilities (net ${short(wealth.netProductiveWealth)})`,
          ...(budget ? [`- **Savings Rate this cycle:** ${Math.round(budget.savedPct)}% (${short(budget.saved)} saved, ${short(budget.invested)} invested)`] : []),
          ...(impulse && impulse.skipCount > 0
            ? [`- **Impulse Leaks Tagged:** ${impulse.skipCount}× (${short(impulse.skipTotal)})${impulse.topTrigger ? ` · #1 trigger: ${impulse.topTrigger.label}` : ''}`]
            : []),
        ]
      : ['- **Survival Runway:** ', '- **Freedom Ratio:** ', '- **Assets vs. Liabilities:** '];
    startNewEntry({
      title: `${curMonthName} — Personal Cash-Flow Letter`,
      subtitle: wealth ? `Runway ${wealth.runwayMonths.toFixed(1)} mo · Freedom ${wealth.freedomPct.toFixed(1)}%` : 'Monthly wealth & cash-flow check-in',
      tags: ['Cash-flow letter', 'Wealth'],
      body: [
        '## Snapshot',
        ...snapshotLines,
        '',
        '## Assets I added or strengthened',
        '',
        '- ',
        '',
        '## Liabilities or impulse leaks I cut',
        '',
        '- ',
        '',
        '## Next cycle focus ("How can I grow my asset column?")',
        '',
        '> ',
      ].join('\n'),
    });
  };

  /** Guided reflection 3 (Rich Dad: Loss -> Lesson post-mortem). */
  const startLossToLesson = () => {
    const lastLoss = items.find(t => t.closed && t.pnl < 0);
    startNewEntry({
      title: lastLoss ? `Lesson from ${lastLoss.name} (${curMonthName})` : `Loss → Lesson Post-Mortem (${curMonthName})`,
      subtitle: 'Winners are inspired by losses — turning tuition into a repeatable rule',
      tags: ['Loss to lesson', 'Process'],
      body: [
        ...(lastLoss ? [`[[trade:${lastLoss.key}]]`, ''] : []),
        '## What actually happened (facts only)',
        '',
        '- ',
        '',
        '## Was it my thesis, sizing, timing, or outside noise?',
        '',
        '- ',
        '',
        '## The exact rule I am adding to my checklist',
        '',
        '> ',
      ].join('\n'),
    });
  };

  // All tags across entries (sorted by frequency).
  const allTags = useMemo(() => {
    const freq = new Map<string, number>();
    for (const e of entries) for (const t of e.tags) freq.set(t, (freq.get(t) ?? 0) + 1);
    return [...freq.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([t]) => t)
      .slice(0, 10);
  }, [entries]);

  const draftCount = useMemo(() => entries.filter(e => e.status === 'draft').length, [entries]);
  const publishedCount = useMemo(() => entries.filter(e => e.status === 'published').length, [entries]);
  const latestDraft = useMemo(() => {
    let best: JournalEntry | null = null;
    for (const e of entries) {
      if (e.status !== 'draft') continue;
      const t = e.updatedAt || e.createdAt;
      if (!best || t > (best.updatedAt || best.createdAt)) best = e;
    }
    return best;
  }, [entries]);
  const effectiveStatus = statusFilter === 'draft' && draftCount === 0 ? 'all' : statusFilter;

  const entriesByTrade = useMemo(() => buildEntriesByTradeKey(entries), [entries]);
  const todayIso = useMemo(() => localIsoDate(new Date()), []);
  const todayUnjournaled = useMemo(
    () => items.filter(t => localIsoDate(t.closed ?? t.opened) === todayIso && !entriesByTrade.has(t.key)),
    [items, todayIso, entriesByTrade],
  );
  const todaySummary = useMemo(
    () => (todayUnjournaled.length > 0 ? summarizeLinkedTrades(todayUnjournaled) : null),
    [todayUnjournaled],
  );
  const todayTickers = useMemo(() => {
    const names = Array.from(new Set(todayUnjournaled.map(t => t.name)));
    if (names.length <= 2) return names.join(', ');
    return `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
  }, [todayUnjournaled]);
  const todayAllOpen = todayUnjournaled.length > 0 && todayUnjournaled.every(t => !t.closed);
  const todayPnlText = useMemo(
    () =>
      todayAllOpen
        ? 'Open'
        : todaySummary
          ? todaySummary.hasPerp && !todaySummary.hasManual
            ? usd(todaySummary.netPnlUsd, true)
            : dS(todaySummary.netPnl, true)
          : '',
    [todayAllOpen, todaySummary, dS],
  );

  const paperDates = settings.paperJournalDates ?? [];
  const habit = useMemo(() => buildJournalHabitGrid(entries, paperDates, { weeks: habitWeeks }), [entries, paperDates, habitWeeks]);
  const handleRangeWeeksChange = useCallback((weeks: 20 | 34) => {
    storage.setRaw('maxie.journalHabitWeeks', String(weeks));
    setHabitWeeks(weeks);
  }, []);
  const paperDatesRef = useRef(paperDates);
  paperDatesRef.current = paperDates;
  const togglePaperDay = useCallback(
    (iso: string) => {
      update({ paperJournalDates: togglePaperDate(paperDatesRef.current, iso) });
    },
    [update],
  );

  const handleJournalToday = useCallback(() => {
    startNewEntry(buildTradeJournalDraft(todayUnjournaled, dS));
  }, [todayUnjournaled, dS]);

  // Precompute excerpt, reading time, lead image, linked trade summary, and search hay once per entry/trades update.
  const entryMetaById = useMemo(() => {
    const map = new Map<
      string,
      {
        lead: ReturnType<typeof leadImageOf>;
        excerpt: string;
        mins: number;
        linkedIds: string[];
        linkedTrades: AnyTrade[];
        linkedSummary: ReturnType<typeof summarizeLinkedTrades> | null;
        awaitingTrade: boolean;
        pillPnl: string;
        dateLabel: string;
        searchHay: string;
        hasLocalBackup: boolean;
      }
    >();
    for (const entry of entries) {
      const lead = leadImageOf(entry);
      const excerpt = entry.subtitle || excerptOf(entry.body, 155);
      const mins = readingTimeMinutes(entry.body);
      const linkedIds = extractLinkedTradeIds(entry.body);
      const linkedTrades = linkedIds.map(id => tradesById.get(id)).filter((t): t is AnyTrade => !!t);
      const linkedSummary = linkedTrades.length > 0 ? summarizeLinkedTrades(linkedTrades) : null;
      const awaitingTrade = isPreTradeEntry(entry) && linkedIds.length === 0;
      const purePerp = !!linkedSummary && linkedSummary.hasPerp && !linkedSummary.hasManual;
      const pillPnl = linkedSummary
        ? purePerp
          ? usd(linkedSummary.netPnlUsd, true)
          : dS(linkedSummary.netPnl, true)
        : '';
      const dateLabel = fmtDate(entry.createdAt);
      const searchHay = `${entry.title} ${entry.subtitle} ${entry.body} ${entry.tags.join(' ')}`.toLowerCase();
      map.set(entry.id, {
        lead,
        excerpt,
        mins,
        linkedIds,
        linkedTrades,
        linkedSummary,
        awaitingTrade,
        pillPnl,
        dateLabel,
        searchHay,
        hasLocalBackup: hasDraftBackup(entry.id),
      });
    }
    return map;
  }, [entries, tradesById, dS]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = entries.filter(e => {
      if (effectiveStatus !== 'all' && e.status !== effectiveStatus) return false;
      if (tagFilter && !e.tags.includes(tagFilter)) return false;
      if (dateFilter && localIsoDate(new Date(e.createdAt)) !== dateFilter) return false;
      if (q) {
        const hay = entryMetaById.get(e.id)?.searchHay ?? '';
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (sortBy === 'updated') {
      return [...list].sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
    }
    return list;
  }, [entries, entryMetaById, effectiveStatus, tagFilter, dateFilter, query, sortBy]);

  useEffect(() => {
    if (!headerAction) return;
    switch (headerAction.kind) {
      case 'new':
        startNewEntry();
        break;
      case 'pretrade':
        startNewEntry(buildPreTradeDraft(account));
        break;
      case 'monthly':
        startMonthlyReview();
        break;
      case 'loss':
        startLossToLesson();
        break;
      case 'cashflow':
        startCashflowLetter();
        break;
      case 'scripts':
        startMoneyScripts();
        break;
    }
    onConsumedHeaderAction?.();
  }, [headerAction]);

  // ---- Reader View ----
  if (mode === 'read' && activeEntry) {
    return (
      <JournalReader
        entry={activeEntry}
        allTrades={items}
        tradesById={tradesById}
        dS={dS}
        onBack={openFeed}
        onEdit={() => openEditorForEntry(activeEntry)}
        onDelete={() => handleDelete(activeEntry.id)}
        onUpdateEntry={handleSaved}
        onCommentCountChange={handleCommentCountChange}
      />
    );
  }

  // ---- Editor View ----
  const editTarget = draftEntry ?? activeEntry;
  if (mode === 'edit' && editTarget) {
    return (
      <Suspense fallback={<JournalEditorSkeleton />}>
        <JournalEditor
          key={editTarget.id}
          initial={editTarget}
          isNew={!entries.some(x => x.id === editTarget.id)}
          trades={items}
          tradesById={tradesById}
          dS={dS}
          onSaved={handleSaved}
          onClose={(latest, persisted) => {
            if (persisted) {
              setActiveId(latest.id);
              setDraftEntry(latest);
              setMode('read');
              pushJournalHash(journalHashOf(latest.id, 'read'), true);
            } else {
              openFeed();
            }
          }}
        />
      </Suspense>
    );
  }

  // ---- Publication Feed View ----
  const lowerErr = err.toLowerCase();
  const isMissingTable =
    lowerErr.includes('permission denied') ||
    (lowerErr.includes('journal_entries') && (lowerErr.includes('does not exist') || lowerErr.includes('could not find')));

  return (
    <div className={s.subWrap}>
      {/* Optional Substack Header (hidden when Invest.tsx mounts Templates + New entry in its aligned top bar) */}
      {!hideHeader && (
        <header className={s.subPubHead}>
          <div className={s.subPubInfo}>
            <h2 className={s.subPubTitle}>Journal</h2>
            <span className={s.subPubCount}>
              {entries.length === 0
                ? 'Private essays, trade notes & hindsight'
                : [
                    publishedCount > 0 ? `${publishedCount} published` : '',
                    draftCount > 0 ? `${draftCount} ${draftCount === 1 ? 'draft' : 'drafts'}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
            </span>
          </div>
          <div className={s.subPubActions}>
            <div ref={templatesRef} className={s.subTemplateWrap}>
              <button
                type="button"
                className={s.btnOutlineSm}
                aria-expanded={templatesOpen}
                onClick={() => setTemplatesOpen(v => !v)}
              >
                <span>Templates</span>
                <Icon d={IC.chevDown} size={13} style={{ transform: templatesOpen ? 'rotate(180deg)' : 'none' }} />
              </button>
              {templatesOpen && (
                <div className={s.subTemplateMenu} role="menu" aria-label="Journal templates">
                  <button
                    type="button"
                    role="menuitem"
                    className={s.subTemplateItem}
                    onClick={() => {
                      setTemplatesOpen(false);
                      startNewEntry(buildPreTradeDraft(account));
                    }}
                  >
                    <span className={s.subTemplateTitle}>Pre-trade plan</span>
                    <span className={s.subTemplateDesc}>Setup, invalidation &amp; sizing before entry</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={s.subTemplateItem}
                    onClick={() => {
                      setTemplatesOpen(false);
                      startMonthlyReview();
                    }}
                  >
                    <span className={s.subTemplateTitle}>{curMonthName} review</span>
                    <span className={s.subTemplateDesc}>
                      {monthStats.count > 0
                        ? `${monthStats.count} closed · ${Math.round(monthStats.winRate ?? 0)}% wins · ${dS(monthStats.pnl, true)}`
                        : 'Monthly trade recap & reflection'}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={s.subTemplateItem}
                    onClick={() => {
                      setTemplatesOpen(false);
                      startLossToLesson();
                    }}
                  >
                    <span className={s.subTemplateTitle}>Loss → Lesson</span>
                    <span className={s.subTemplateDesc}>Turn a losing trade into a repeatable rule</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={s.subTemplateItem}
                    onClick={() => {
                      setTemplatesOpen(false);
                      startCashflowLetter();
                    }}
                  >
                    <span className={s.subTemplateTitle}>Cash-Flow Letter</span>
                    <span className={s.subTemplateDesc}>Monthly runway, assets &amp; savings check-in</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={s.subTemplateItem}
                    onClick={() => {
                      setTemplatesOpen(false);
                      startMoneyScripts();
                    }}
                  >
                    <span className={s.subTemplateTitle}>Money Scripts</span>
                    <span className={s.subTemplateDesc}>Reflect on inherited habits &amp; beliefs</span>
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              className={s.btnPrimarySm}
              onMouseEnter={preloadEditor}
              onFocus={preloadEditor}
              onClick={() => startNewEntry()}
            >
              <Icon d={IC.plus} size={14} /> New entry
            </button>
          </div>
        </header>
      )}

      <JournalHabitCard
        habit={habit}
        todayUnjournaledCount={todayUnjournaled.length}
        todayTickers={todayTickers}
        todayPnlText={todayPnlText}
        todayPnlValue={todaySummary?.netPnl ?? 0}
        todayPnlNeutral={todayAllOpen}
        rangeWeeks={habitWeeks}
        onRangeWeeksChange={handleRangeWeeksChange}
        selectedDate={dateFilter}
        onSelectDate={setDateFilter}
        onTogglePaper={togglePaperDay}
        onJournalToday={handleJournalToday}
        onPreloadEditor={preloadEditor}
      />

      {latestDraft &&
        !dateFilter &&
        !query &&
        effectiveStatus !== 'published' &&
        !filtered.slice(0, 3).some(e => e.id === latestDraft.id) && (
          <div className={s.subResumeBar}>
            <div className={s.subResumeMeta}>
              <span className={s.subDraftBadge}>Continue draft</span>
              <span className={s.subResumeTitle}>{latestDraft.title || 'Untitled draft'}</span>
              <span className={s.caption}>· Updated {fmtDate(latestDraft.updatedAt || latestDraft.createdAt)}</span>
            </div>
            <button
              type="button"
              className={s.btnOutlineSm}
              onMouseEnter={preloadEditor}
              onFocus={preloadEditor}
              onClick={() => openEditorForEntry(latestDraft)}
            >
              Resume
            </button>
          </div>
        )}

      {/* Substack-style Hairline Underline Tabs + Aligned Sort/Search */}
      {entries.length > 0 && (
        <div className={s.subFeedBar}>
          <div className={s.subUnderlineTabs} role="group" aria-label="Entry status">
            <button
              type="button"
              className={s.subUnderlineTab}
              aria-pressed={effectiveStatus === 'all'}
              onClick={() => setStatusFilter('all')}
            >
              All ({entries.length})
            </button>
            {publishedCount > 0 && (
              <button
                type="button"
                className={s.subUnderlineTab}
                aria-pressed={effectiveStatus === 'published'}
                onClick={() => setStatusFilter('published')}
              >
                Published ({publishedCount})
              </button>
            )}
            {draftCount > 0 && (
              <button
                type="button"
                className={s.subUnderlineTab}
                aria-pressed={effectiveStatus === 'draft'}
                onClick={() => setStatusFilter('draft')}
              >
                Drafts ({draftCount})
              </button>
            )}
          </div>
          <div className={s.subFeedBarRight}>
            {entries.length >= 3 && (
              <button
                type="button"
                className={s.subSortBtn}
                onClick={() => setSortBy(cur => (cur === 'created' ? 'updated' : 'created'))}
                title={sortBy === 'created' ? 'Sorted by date created — click for recently edited' : 'Sorted by recently edited — click for newest'}
              >
                {sortBy === 'created' ? 'Newest ▾' : 'Edited ▾'}
              </button>
            )}
            <label className={s.subPickerSearch} style={{ flex: '1 1 168px', maxWidth: 210 }}>
              <Icon d={IC.search} size={13} color={C.textMuted} />
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search…"
                aria-label="Search journal entries"
              />
              {query && (
                <button type="button" className={s.subPickerSearchClear} aria-label="Clear search" onClick={() => setQuery('')}>
                  <Icon d={IC.close} size={11} />
                </button>
              )}
            </label>
          </div>
        </div>
      )}

      {dateFilter && (
        <div className={s.subActiveDateRow}>
          <button
            type="button"
            className={s.subActiveDateChip}
            onClick={() => setDateFilter(null)}
            aria-label={`Clear date filter ${fmtDate(`${dateFilter}T12:00:00`)}`}
          >
            <span>Date: {fmtDate(`${dateFilter}T12:00:00`)}</span>
            <Icon d={IC.close} size={11} />
          </button>
        </div>
      )}

      {allTags.length >= 2 && (
        <div className={s.subTagFilterRow}>
          <button
            type="button"
            className={s.subTagChip}
            data-on={!tagFilter || undefined}
            onClick={() => setTagFilter('')}
          >
            All topics
          </button>
          {allTags.map(t => (
            <button
              key={t}
              type="button"
              className={s.subTagChip}
              data-on={tagFilter === t || undefined}
              onClick={() => setTagFilter(tagFilter === t ? '' : t)}
            >
              {t}
            </button>
          ))}
        </div>
      )}

      {err && (
        <div className={s.subErrBanner} role="alert">
          {isMissingTable ? (
            <>
              Run <code>supabase/journal.sql</code> once in your Supabase SQL Editor to create the{' '}
              <code>journal_entries</code>, <code>journal_comments</code> tables and <code>journal-images</code> bucket.
            </>
          ) : (
            err
          )}
        </div>
      )}

      {/* Feed List */}
      {loading ? (
        <JournalFeedSkeleton />
      ) : filtered.length === 0 ? (
        <div className={s.subEmpty}>
          <Logo size={42} mood="happy" />
          <h3 className={s.subEmptyTitle}>
            {entries.length === 0 ? 'Your quiet space to think clearly' : 'No matching entries'}
          </h3>
          <p className={s.subEmptyDesc}>
            {entries.length === 0
              ? 'Write thesis notes, paste chart screenshots, embed trades, and leave dated reflections for your future self.'
              : 'Try clearing your search or tag filter.'}
          </p>
          {entries.length === 0 ? (
            <div className={s.subEmptyActions}>
              <button type="button" className={s.btnPrimarySm} onClick={() => startNewEntry()}>
                <Icon d={IC.plus} size={14} /> Write first entry
              </button>
              <button type="button" className={s.btnOutlineSm} onClick={startMonthlyReview}>
                <Icon d={IC.sparkle} size={14} /> Start {curMonthName} review
              </button>
            </div>
          ) : (
            <div className={s.subEmptyActions}>
              <button
                type="button"
                className={s.btnOutlineSm}
                onClick={() => {
                  setStatusFilter('all');
                  setTagFilter('');
                  setDateFilter(null);
                  setQuery('');
                }}
              >
                Clear filters
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className={`${s.subFeedList} ${s.fadeReveal}`}>
          {filtered.map(entry => {
            const meta = entryMetaById.get(entry.id);
            if (!meta) return null;
            const { lead, excerpt, mins, linkedIds, linkedTrades, linkedSummary, awaitingTrade, pillPnl, dateLabel, hasLocalBackup } = meta;
            return (
              <article key={entry.id} className={s.subFeedCard}>
                <div className={s.subFeedMain}>
                  <h3 className={s.subFeedTitle}>
                    <a
                      href={journalHashOf(entry.id, 'read')}
                      className={s.subFeedTitleLink}
                      onClick={e => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                        e.preventDefault();
                        openReader(entry.id);
                      }}
                    >
                      {entry.title || 'Untitled entry'}
                    </a>
                  </h3>
                  {excerpt && <p className={s.subFeedExcerpt}>{excerpt}</p>}
                  <div className={s.subFeedMetaLine}>
                    {entry.status === 'draft' && <span className={s.subDraftTag}>Draft</span>}
                    {hasLocalBackup && <span className={s.subDraftTag}>Saved locally</span>}
                    {awaitingTrade && <span className={s.subAwaitingTag}>Awaiting trade</span>}
                    <span>{dateLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>{mins} min read</span>
                    {linkedTrades.length > 0 && linkedSummary && (
                      <button
                        type="button"
                        className={s.subTradeMetaBtn}
                        onClick={() => setLinkingEntry(entry)}
                        title="Manage linked trades"
                      >
                        <Icon d={IC.link} size={11} />
                        <span>
                          {linkedTrades.length === 1
                            ? `${linkedTrades[0].name} ${linkedTrades[0].side}`
                            : `${linkedTrades.length} trades`}
                          {' · '}
                          <strong style={{ color: plInk(linkedSummary.netPnl), fontVariantNumeric: 'tabular-nums' }}>
                            {pillPnl}
                          </strong>
                        </span>
                      </button>
                    )}
                    {entry.tags.slice(0, 2).map(t => (
                      <span key={t} className={s.subMetaTagText}>
                        {t}
                      </span>
                    ))}
                    {(entry.commentCount ?? 0) > 0 && (
                      <span className={s.subFeedStat}>
                        <Icon d={IC.message} size={12} color={C.textMuted} />
                        {entry.commentCount}
                      </span>
                    )}
                    <span className={s.subFeedHoverActions}>
                      {items.length > 0 && linkedIds.length === 0 && (
                        <button
                          type="button"
                          className={s.textBtnSm}
                          onClick={() => setLinkingEntry(entry)}
                        >
                          Link
                        </button>
                      )}
                      <button
                        type="button"
                        className={s.textBtnSm}
                        onMouseEnter={preloadEditor}
                        onFocus={preloadEditor}
                        onClick={() => openEditorForEntry(entry)}
                      >
                        Edit
                      </button>
                    </span>
                  </div>
                </div>
                {lead && (
                  <div className={s.subFeedThumb}>
                    <JournalImage src={lead.src} storagePath={lead.storagePath} alt="" className={s.subFeedThumbImg} />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
      {linkingEntry && (
        <TradeLinkPicker
          modal
          trades={items}
          linkedIds={extractLinkedTradeIds(linkingEntry.body)}
          dS={dS}
          saving={savingLinks}
          onApply={async nextIds => {
            setSavingLinks(true);
            try {
              const nextBody = syncTradesInBody(linkingEntry.body, nextIds);
              const saved = await saveJournalEntry({ ...linkingEntry, body: nextBody });
              handleSaved(saved);
              setLinkingEntry(null);
            } finally {
              setSavingLinks(false);
            }
          }}
          onClose={() => setLinkingEntry(null)}
        />
      )}
    </div>
  );
}

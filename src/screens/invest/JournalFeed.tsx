import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import s from '../../styles/ui.module.css';
import { IC, Icon } from '../../components/Icon';
import { Logo } from '../../components/Logo';
import {
  deleteJournalEntry,
  excerptOf,
  extractLinkedTradeIds,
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
import type { ImpulseSummary, WealthSnapshot } from '../../lib/wealth';
import { JournalImage, JournalReader } from './JournalArticle';
import { buildJournalHabitGrid, togglePaperDate, type HabitDay } from './journalHabit';
import { localIsoDate } from './tradeFilter';
import { buildEntriesByTradeKey, buildPreTradeDraft, buildTradeJournalDraft, summarizeLinkedTrades } from './tradeJournal';
import { TradeLinkPicker } from './TradeLinkPicker';
import { reviewStats, SOURCE_NAME, type AnyTrade, type Source } from './trades';

const JournalEditor = lazy(() => import('./JournalEditor').then(m => ({ default: m.JournalEditor })));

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
}: Props) {
  const { settings, update, short } = useSettings();
  const [localEntries, setLocalEntries] = useState<JournalEntry[]>([]);
  const [localLoading, setLocalLoading] = useState(() => controlledEntries === undefined);
  const [localErr, setLocalErr] = useState('');
  const [hoveredDay, setHoveredDay] = useState<HabitDay | null>(null);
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

  const [mode, setMode] = useState<'feed' | 'read' | 'edit'>('feed');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draftEntry, setDraftEntry] = useState<JournalEntry | null>(null);
  const [linkingEntry, setLinkingEntry] = useState<JournalEntry | null>(null);
  const [savingLinks, setSavingLinks] = useState(false);

  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft'>('all');
  const [tagFilter, setTagFilter] = useState('');
  const [query, setQuery] = useState('');

  const tradesById = useMemo(() => new Map(items.map(t => [t.key, t])), [items]);

  // Load entries independently only if not already lifted in parent Invest screen.
  useEffect(() => {
    if (isControlled) return;
    let alive = true;
    setLocalLoading(true);
    setLocalErr('');
    listJournalEntries()
      .then(list => {
        if (alive) setLocalEntries(list);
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
    const now = new Date().toISOString();
    const draft = buildTradeJournalDraft(draftFromTrades, dS);
    setDraftEntry({
      id: newJournalId('je'),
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
    onConsumedDraftTrades?.();
  }, [draftFromTrades, dS, onConsumedDraftTrades]);

  // Jump straight to a target entry in Read or Edit mode (e.g. from a Trade backlink or Attach flow).
  useEffect(() => {
    if (!openTarget) return;
    const found = entries.find(e => e.id === openTarget.id);
    if (found) {
      setActiveId(found.id);
      setDraftEntry(found);
      setMode(openTarget.mode);
    }
    onConsumedOpenTarget?.();
  }, [openTarget, entries, onConsumedOpenTarget]);

  const startNewEntry = (template?: { title?: string; subtitle?: string; body?: string; tags?: string[]; account?: 'all' | Source }) => {
    const now = new Date().toISOString();
    setDraftEntry({
      id: newJournalId('je'),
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
  };

  const handleDelete = async (id: string) => {
    if (onEntryDeleted) {
      await onEntryDeleted(id);
    } else {
      await deleteJournalEntry(id);
      setLocalEntries(prev => prev.filter(x => x.id !== id));
    }
    setActiveId(null);
    setDraftEntry(null);
    setMode('feed');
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
  const effectiveStatus = statusFilter === 'draft' && draftCount === 0 ? 'all' : statusFilter;

  const entriesByTrade = useMemo(() => buildEntriesByTradeKey(entries), [entries]);
  const todayIso = localIsoDate(new Date());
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

  const paperDates = settings.paperJournalDates ?? [];
  const habit = useMemo(() => buildJournalHabitGrid(entries, paperDates), [entries, paperDates]);
  const togglePaperDay = (iso: string) => {
    update({ paperJournalDates: togglePaperDate(paperDates, iso) });
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter(e => {
      if (effectiveStatus !== 'all' && e.status !== effectiveStatus) return false;
      if (tagFilter && !e.tags.includes(tagFilter)) return false;
      if (q) {
        const hay = `${e.title} ${e.subtitle} ${e.body} ${e.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [entries, effectiveStatus, tagFilter, query]);

  // ---- Reader View ----
  if (mode === 'read' && activeEntry) {
    return (
      <JournalReader
        entry={activeEntry}
        allTrades={items}
        tradesById={tradesById}
        dS={dS}
        onBack={() => setMode('feed')}
        onEdit={() => {
          setDraftEntry(activeEntry);
          setMode('edit');
        }}
        onDelete={() => handleDelete(activeEntry.id)}
        onUpdateEntry={handleSaved}
        onCommentCountChange={handleCommentCountChange}
      />
    );
  }

  // ---- Editor View ----
  if (mode === 'edit' && draftEntry) {
    return (
      <Suspense fallback={<div style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13.5 }}>Loading editor…</div>}>
        <JournalEditor
          initial={draftEntry}
          trades={items}
          tradesById={tradesById}
          dS={dS}
          onSaved={handleSaved}
          onClose={latest => {
            const exists = entries.some(x => x.id === latest.id);
            if (exists) {
              setActiveId(latest.id);
              setMode('read');
            } else {
              setMode('feed');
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
      {/* Substack Publication Header */}
      <header className={s.subPubHead}>
        <div className={s.subPubInfo}>
          <h2 className={s.subPubTitle}>Journal</h2>
          <p className={s.subPubDesc}>
            Essays, trade reflections, charts, and hindsight notes — private to you.
          </p>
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
          <button type="button" className={s.btnPrimarySm} onClick={() => startNewEntry()}>
            <Icon d={IC.plus} size={14} /> New entry
          </button>
        </div>
      </header>

      {/* Unified Habit Grid + Today's Unjournaled Trades Nudge */}
      <section className={s.subHabitCard} aria-label="Daily investing journal habit">
        <div className={s.subHabitHead}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13.5 }}>Daily journal habit</strong>
            <span className={s.caption} style={{ fontVariantNumeric: 'tabular-nums' }}>
              {habit.currentStreak > 0 ? `${habit.currentStreak}d streak · ` : ''}
              {habit.totalActiveDays} {habit.totalActiveDays === 1 ? 'day' : 'days'} logged
            </span>
          </div>
          <button
            type="button"
            className={s.subPaperBtn}
            data-on={habit.todayLoggedPaper || undefined}
            aria-pressed={habit.todayLoggedPaper}
            onClick={() => togglePaperDay(habit.todayIso)}
          >
            {habit.todayLoggedPaper && <Icon d={IC.check} size={12} strokeWidth={2.3} />}
            <span>{habit.todayLoggedPaper ? 'Paper logged today' : 'Logged on paper'}</span>
          </button>
        </div>

        <div className={s.subHabitScroll}>
          <div className={s.subHabitInner}>
            <div className={s.subHabitMonths} style={{ gridTemplateColumns: `repeat(${habit.weeks.length}, minmax(11px, 1fr))` }}>
              {habit.months.map(m => (
                <span key={`${m.label}-${m.col}`} className={s.subHabitMonthLbl} style={{ gridColumnStart: m.col + 1 }}>
                  {m.label}
                </span>
              ))}
            </div>
            <div
              className={s.subHabitGrid}
              style={{ gridTemplateColumns: `repeat(${habit.weeks.length}, minmax(11px, 1fr))` }}
              role="grid"
              aria-label="Journal activity heatmap"
            >
              {habit.weeks.map((week, wi) => (
                <div key={wi} className={s.subHabitCol}>
                  {week.map(day => {
                    const summaryText = day.future
                      ? `${day.label} (upcoming)`
                      : day.digitalCount > 0 && day.paper
                        ? `${day.label}: ${day.digitalCount} ${day.digitalCount === 1 ? 'entry' : 'entries'} + paper`
                        : day.digitalCount > 0
                          ? `${day.label}: ${day.digitalCount} ${day.digitalCount === 1 ? 'entry' : 'entries'}`
                          : day.paper
                            ? `${day.label}: Logged on paper`
                            : `${day.label}: No log`;
                    return (
                      <button
                        key={day.iso}
                        type="button"
                        disabled={day.future}
                        aria-label={summaryText}
                        title={day.future ? undefined : `${summaryText} (click to toggle paper)`}
                        className={s.subHabitCell}
                        data-level={day.level}
                        data-today={day.iso === habit.todayIso || undefined}
                        onMouseEnter={() => setHoveredDay(day)}
                        onMouseLeave={() => setHoveredDay(cur => (cur?.iso === day.iso ? null : cur))}
                        onFocus={() => setHoveredDay(day)}
                        onBlur={() => setHoveredDay(cur => (cur?.iso === day.iso ? null : cur))}
                        onClick={() => togglePaperDay(day.iso)}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className={s.subHabitFoot}>
          {hoveredDay && !hoveredDay.future ? (
            <span>
              <strong style={{ color: C.text }}>{hoveredDay.label}</strong>
              {' · '}
              {hoveredDay.digitalCount > 0 && hoveredDay.paper
                ? `${hoveredDay.digitalCount} ${hoveredDay.digitalCount === 1 ? 'entry' : 'entries'} + paper`
                : hoveredDay.digitalCount > 0
                  ? `${hoveredDay.digitalCount} ${hoveredDay.digitalCount === 1 ? 'entry' : 'entries'}`
                  : hoveredDay.paper
                    ? 'Logged on paper'
                    : 'No log — click to mark paper'}
            </span>
          ) : (
            <>
              <span className={s.subHabitLegend}>
                <span>Less</span>
                <span className={s.subHabitLegendSq} data-level={0} />
                <span className={s.subHabitLegendSq} data-level={1} />
                <span className={s.subHabitLegendSq} data-level={2} />
                <span className={s.subHabitLegendSq} data-level={3} />
                <span>More</span>
              </span>
              <span>Click any square for paper check-in</span>
            </>
          )}
        </div>

        {todayUnjournaled.length > 0 && todaySummary && (
          <div className={s.subHabitTodayRow}>
            <span className={s.subTodayMeta}>
              <strong>
                {todayUnjournaled.length} unjournaled {todayUnjournaled.length === 1 ? 'trade' : 'trades'} today
              </strong>
              <span className={s.caption}>
                {todayTickers}
                {' · '}
                <strong style={{ color: plInk(todaySummary.netPnl), fontVariantNumeric: 'tabular-nums' }}>
                  {todaySummary.hasPerp && !todaySummary.hasManual ? usd(todaySummary.netPnlUsd, true) : dS(todaySummary.netPnl, true)}
                </strong>
              </span>
            </span>
            <button
              type="button"
              className={s.btnPrimarySm}
              onClick={() => startNewEntry(buildTradeJournalDraft(todayUnjournaled, dS))}
            >
              <Icon d={IC.edit} size={13} /> Journal today
            </button>
          </div>
        )}
      </section>

      {/* Search & Filter Bar */}
      {entries.length > 0 && (
        <div className={s.subFilterRow}>
          <div className={s.sxMiniSeg} role="group" aria-label="Entry status">
            <button type="button" aria-pressed={effectiveStatus === 'all'} onClick={() => setStatusFilter('all')}>
              All ({entries.length})
            </button>
            <button type="button" aria-pressed={effectiveStatus === 'published'} onClick={() => setStatusFilter('published')}>
              Published
            </button>
            {draftCount > 0 && (
              <button type="button" aria-pressed={effectiveStatus === 'draft'} onClick={() => setStatusFilter('draft')}>
                Drafts ({draftCount})
              </button>
            )}
          </div>
          <label className={s.subPickerSearch} style={{ flex: '0 1 230px' }}>
            <Icon d={IC.search} size={13} color={C.textMuted} />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search entries…"
              aria-label="Search journal entries"
            />
            {query && (
              <button type="button" className={s.subPickerSearchClear} aria-label="Clear search" onClick={() => setQuery('')}>
                <Icon d={IC.close} size={11} />
              </button>
            )}
          </label>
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
        <p className={s.caption} style={{ padding: '24px 0', textAlign: 'center' }}>
          Loading your journal…
        </p>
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
                  setQuery('');
                }}
              >
                Clear filters
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className={s.subFeedList}>
          {filtered.map(entry => {
            const lead = leadImageOf(entry);
            const excerpt = entry.subtitle || excerptOf(entry.body, 155);
            const mins = readingTimeMinutes(entry.body);
            const linkedIds = extractLinkedTradeIds(entry.body);
            const linkedTrades = linkedIds.map(id => tradesById.get(id)).filter((t): t is AnyTrade => !!t);
            const linkedSummary = linkedTrades.length > 0 ? summarizeLinkedTrades(linkedTrades) : null;
            const awaitingTrade = isPreTradeEntry(entry) && linkedIds.length === 0;
            const accent = awaitingTrade ? 'pre' : linkedSummary ? (linkedSummary.netPnl >= 0 ? 'good' : 'bad') : undefined;
            const purePerp = !!linkedSummary && linkedSummary.hasPerp && !linkedSummary.hasManual;
            const pillPnl = linkedSummary
              ? purePerp
                ? usd(linkedSummary.netPnlUsd, true)
                : dS(linkedSummary.netPnl, true)
              : '';
            return (
              <article
                key={entry.id}
                className={s.subFeedCard}
                data-accent={accent}
                onClick={() => {
                  setActiveId(entry.id);
                  setMode('read');
                }}
              >
                <div className={s.subFeedMain}>
                  <div className={s.subFeedTopMeta}>
                    {entry.status === 'draft' && <span className={s.subDraftBadge}>Draft</span>}
                    {awaitingTrade && <span className={s.subAwaitingBadge}>Awaiting trade</span>}
                    {linkedTrades.length > 0 && linkedSummary && (
                      <span className={s.tradeJournalPill}>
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
                      </span>
                    )}
                    <span>{fmtDate(entry.createdAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{mins} min read</span>
                    {entry.tags.slice(0, 3).map(t => (
                      <span key={t} className={s.subTag}>
                        {t}
                      </span>
                    ))}
                  </div>
                  <h3 className={s.subFeedTitle}>{entry.title || 'Untitled entry'}</h3>
                  {excerpt && <p className={s.subFeedExcerpt}>{excerpt}</p>}
                  <div className={s.subFeedFoot}>
                    <span className={s.subFeedStat}>
                      <Icon d={IC.message} size={13} color={C.textMuted} />
                      {entry.commentCount ?? 0} {(entry.commentCount ?? 0) === 1 ? 'reflection' : 'reflections'}
                    </span>
                    {items.length > 0 && (
                      <button
                        type="button"
                        className={s.textBtnSm}
                        onClick={e => {
                          e.stopPropagation();
                          setLinkingEntry(entry);
                        }}
                      >
                        {awaitingTrade || linkedIds.length === 0 ? 'Link trades' : `Linked (${linkedIds.length})`}
                      </button>
                    )}
                    <button
                      type="button"
                      className={s.textBtnSm}
                      onClick={e => {
                        e.stopPropagation();
                        setActiveId(entry.id);
                        setDraftEntry(entry);
                        setMode('edit');
                      }}
                    >
                      Edit
                    </button>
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

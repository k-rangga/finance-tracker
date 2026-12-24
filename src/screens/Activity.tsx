import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import s from '../styles/ui.module.css';
import { Checkbox, IconChip, Modal, Toast } from '../components/ui';
import { Logo } from '../components/Logo';
import { IC, Icon } from '../components/Icon';
import { CategoryDialog } from '../components/CategoryDialog';
import { DateRangePicker } from '../components/DateRangePicker';
import { Select, type SelectOption } from '../components/Select';
import { InstallmentDialog } from '../components/InstallmentDialog';
import { planOf, planSummary, usePlans } from '../components/Plans';
import { leftAfter, type PlanView } from '../lib/installments';
import { billDraftFromTx, newBillId, type FixedBill, type FixedBillCycleState, type FixedBillStatus } from '../lib/fixedBills';
import { FixedBillForm } from './FixedBills';
import { useData } from '../lib/data';
import { dayAmount, dayTotalLabel, iconChip, inDayTotal, type Budget, type TxView } from '../lib/budget';
import type { Cycle } from '../lib/cycle';
import { dayLabel, dayMonth, parseISO, sum, tidyName, toISO } from '../lib/format';
import { useSettings } from '../lib/settings';
import { useIsPhone } from '../lib/media';
import { useSwipeDown } from '../lib/gestures';
import { readReceipt, receiptName, receiptTxId } from '../lib/receipt';
import { ReceiptPreview } from '../components/ReceiptPreview';
import { UpcomingBills } from '../components/UpcomingBills';
import { C } from '../lib/tokens';
import { CATEGORIES, catFilter, categoryByName, categoryLabel, CC_PAYMENT_CATEGORY, OTHER_CATEGORIES, parseCatFilter } from '../data/categories';
import { isCard, merchantKey, type Bill } from '../data/transactions';
import { CARD_BANKS, cardName, guessCard, knownCards } from '../lib/cards';
import type { Subscription } from '../lib/subscriptions';
import { useApplyAll } from './applyScope';
import { useGuesses, type Guess } from '../lib/guesses';
import { SortQueue } from './SortQueue';
import { CalendarMain, CalendarSide, useCalendarMonth } from './CalendarView';
import { buildTransactionsCsv, downloadCsv } from '../lib/csvExport';

export type Range = 'today' | 'week' | 'last' | 'cycle' | 'custom';
export type TxSort = 'newest' | 'oldest' | 'highest' | 'lowest';
export type TxTypeFilter = 'all' | 'expense' | 'income' | 'transfer';
/** `from` / `to` (YYYY-MM-DD, inclusive) are the dates picked for the `custom` range. */
export type ActivityFilter = {
  range: Range;
  cat: string;
  q: string;
  from?: string;
  to?: string;
  hideTransfers?: boolean;
  sort?: TxSort;
  account?: string;
  txType?: TxTypeFilter;
  hasReceipt?: boolean;
  needsSort?: boolean;
  minAmount?: number;
};

const SORT_LABELS: Record<TxSort, string> = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  highest: 'Highest first',
  lowest: 'Lowest first',
};

const TYPE_LABELS: Record<TxTypeFilter, string> = {
  all: 'All',
  expense: 'Expenses',
  income: 'Income',
  transfer: 'Transfers',
};

type Props = {
  cycle: Cycle;
  budget: Budget;
  /** Every synced transaction, not only this cycle's: what a picked date range lists. */
  allTxs: TxView[];
  /** Transactions you removed by hand, so they can be restored. */
  removedTxs: TxView[];
  /** Hide a transaction everywhere (`true`) or bring it back. */
  onRemove: (txId: string, removed: boolean) => void;
  filter: ActivityFilter;
  setFilter: (f: ActivityFilter) => void;
  onRecat: (id: string, orig: string, cat: string) => void;
  /** Link an income to the expense it pays back; `null` unlinks. */
  onLink: (incomeId: string, expenseId: string | null) => void;
  /** Your share of an expense as a fraction (0–1); `null` counts the full amount. */
  onShare: (txId: string, ratio: number | null) => void;
  /** Hide a predicted bill for this cycle. */
  onDismissBill: (b: Bill) => void;
  /** 1-tap mark a fixed bill as paid for this cycle. */
  onMarkBillPaid?: (b: Bill) => void;
  /** Tracked fixed bills and their status this cycle, for the integrated Calendar view. */
  fixedBillStatuses?: FixedBillStatus[];
  /** Active subscriptions, for the integrated Calendar view. */
  subscriptions?: Record<string, Subscription>;
  /** Installment schedules, for the integrated Calendar view. */
  plans?: PlanView[];
};

type Popover = 'link' | 'share' | 'cat' | 'more' | 'note' | 'card';

/**
 * A row popover that would end behind the phone tab bar (or below the window) opens upward instead.
 * Spread `ref` and `style` onto the popover.
 */
function useFlipUp<T extends HTMLElement>(style?: CSSProperties) {
  const ref = useRef<T>(null);
  const phone = useIsPhone();
  const [up, setUp] = useState(false);
  useLayoutEffect(() => {
    if (phone) return;
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const bottom = window.innerHeight - 16;
    if (r.bottom <= bottom) return;
    if (r.top - r.height - 48 > 0) setUp(true);
    // Fits neither way: scroll the page until it clears the viewport edge.
    else window.scrollBy({ top: r.bottom - bottom, behavior: 'smooth' });
  }, [phone]);
  if (phone) {
    const clean = style ? { ...style, left: undefined, right: undefined, top: undefined, bottom: undefined, width: undefined } : undefined;
    return { ref, style: clean };
  }
  return { ref, style: up ? { ...style, top: 'auto', bottom: '100%', marginTop: 0, marginBottom: 6 } : style };
}

export function Activity({
  cycle,
  budget,
  allTxs,
  removedTxs,
  onRemove,
  filter,
  setFilter,
  onRecat,
  onLink,
  onShare,
  onDismissBill,
  onMarkBillPaid,
  fixedBillStatuses = [],
  subscriptions = {},
  plans = [],
}: Props) {
  const { full, short, settings, update } = useSettings();
  const phone = useIsPhone();
  const [view, setView] = useState<'list' | 'calendar'>('list');
  /** The row with an open popover: an income's "paid back for" picker or an expense's "my share" editor. */
  const [open, setOpen] = useState<{ id: string; kind: Popover } | null>(null);
  /** "New category" dialog, opened from a row's category menu; the new category is applied to that row. */
  const [creating, setCreating] = useState<{ name: string; tx: TxView } | null>(null);
  /** Transaction currently being turned into a recurring fixed bill (supports both expenses and account transfers). */
  const [recurringTx, setRecurringTx] = useState<TxView | null>(null);
  const [panel, setPanel] = useState<'cal' | 'filter' | 'sort' | null>(null);
  const [catQuery, setCatQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (phone && searchOpen) searchInputRef.current?.focus();
  }, [phone, searchOpen]);
  const panelSwipe = useSwipeDown(() => setPanel(null));
  const toolbarRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!panel) setCatQuery('');
    if (!panel || panel === 'cal') return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPanel(null);
    document.addEventListener('keydown', onKey);
    if (phone) {
      return () => document.removeEventListener('keydown', onKey);
    }
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!toolbarRef.current?.contains(target) && !sheetRef.current?.contains(target)) {
        setPanel(null);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [panel, phone]);
  const { installments, setInstallment, notes, rules, ruleSubs, subs, setRules, setSub, setOverride, receipts, recat } = useData();
  const linkedBillTxIds = useMemo(
    () => new Set(fixedBillStatuses.map(x => x.matchedTx?.id).filter((id): id is string => !!id)),
    [fixedBillStatuses],
  );

  const saveRecurringFromTx = (src: TxView, draft: Omit<FixedBill, 'id'>) => {
    const created: FixedBill = { ...draft, id: newBillId() };
    const beforeBills = settings.fixedBills ?? [];
    const beforeCycles = settings.fixedBillCycles;
    const cycleId = toISO(cycle.start);
    const inCurCycle = budget.txs.some(x => x.id === src.id);
    const movedCat = inCurCycle && !!categoryByName(created.category) && (src.cat === 'Buffer' || (src.isTransfer && !src.isCcPayment));
    const prevCat = src.cat;

    if (inCurCycle) {
      if (movedCat) setOverride(src.id, src.category, created.category);
      const cycleStates = settings.fixedBillCycles ?? {};
      const curState: FixedBillCycleState = cycleStates[cycleId] ?? {};
      const nextState: FixedBillCycleState = {
        ...curState,
        linked: { ...(curState.linked ?? {}), [created.id]: src.id },
      };
      const entries = Object.entries({ ...cycleStates, [cycleId]: nextState }).sort(([a], [b]) => b.localeCompare(a)).slice(0, 6);
      update({ fixedBills: [...beforeBills, created], fixedBillCycles: Object.fromEntries(entries) });
    } else {
      update({ fixedBills: [...beforeBills, created] });
    }

    setRecurringTx(null);
    setToast({
      text: `Added ${created.name} as a recurring bill`,
      action: 'Undo',
      run: () => {
        if (movedCat) setOverride(src.id, src.category, prevCat);
        update({ fixedBills: beforeBills, ...(inCurCycle ? { fixedBillCycles: beforeCycles } : {}) });
      },
    });
  };
  /** The purchase whose installment plan is open in the dialog. */
  const [planFor, setPlanFor] = useState<string | null>(null);
  const planTx = planFor ? allTxs.find(x => x.id === planFor) : undefined;
  const unplan = (id: string) => {
    const before = installments[id];
    setInstallment(id, null);
    setToast({ text: 'Got it, counted as one purchase again.', action: 'Undo', run: () => before && setInstallment(id, before) });
  };
  /** What just changed, with a way to take it back, for a few seconds. */
  const [toast, setToast] = useState<{ text: string; action?: string; run?: () => void } | null>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  /** Phones: the recap is folded. */
  const [recapOpen, setRecapOpen] = useState(false);
  /** Height of the pinned bar, so day headings pin just below it. */
  const bar = useRef<HTMLDivElement>(null);
  const [barH, setBarH] = useState(0);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBarH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(timer);
  }, [toast]);
  const remove = (t: TxView) => {
    setOpen(null);
    onRemove(t.id, true);
    setToast({ text: `Hidden ${t.title} from your spending.`, action: 'Undo', run: () => onRemove(t.id, false) });
  };
  /** Category guesses for what's still in Buffer (your patterns, then Gemini), and the To sort queue. */
  const guesses = useGuesses(allTxs, settings.subcategories);
  const [sorting, setSorting] = useState<string[] | null>(null);
  /** How many other transactions share each merchant, for the category menu's "All from …" choice. */
  const merchantCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of allTxs) if (!x.isCcPayment) m.set(merchantKey(x.title), (m.get(merchantKey(x.title)) ?? 0) + 1);
    return m;
  }, [allTxs]);
  /**
   * Re-categorise a row (and pick its sub-category). `all`: remember it for the merchant, so every transaction
   * from it, past and future, takes this category, including ones you'd fixed by hand before. Otherwise only
   * this row changes and the merchant's rule (if any) stays as it was.
   * An installment payment's sub-category is set on its purchase, so every month follows.
   */
  const recategorise = (t: TxView, to: string, sub: string | null = null, all = true): (() => void) => {
    // An installment payment's category is its plan's: a split purchase changes on the purchase (every payment
    // follows), a plan the bank bills changes on all its charges. Interest stays in Interest & fees.
    if (t.plan) {
      const rows = t.plan.of.startsWith('tracked:') ? allTxs.filter(x => x.plan?.of === t.plan!.of) : allTxs.filter(x => x.id === t.plan!.of);
      const before = rows.map(x => ({ x, was: recat[x.id] }));
      const prevSub = subs[t.plan.of] ?? null;
      rows.forEach(x => onRecat(x.id, x.category, to));
      setSub(t.plan.of, sub);
      const undo = () => {
        before.forEach(({ x, was }) => onRecat(x.id, '', was ?? x.category));
        setSub(t.plan!.of, prevSub);
      };
      setToast({
        text: `Moved ${tidyName(t.title.replace(/ \(\d+\/\d+\)( interest)?$/, ''))} to ${categoryLabel(to)} for every payment.`,
        action: 'Undo',
        run: undo,
      });
      return undo;
    }
    const key = merchantKey(t.title);
    const prevSubPick = t.id;
    const prevRowSub = subs[prevSubPick] ?? null;
    if (!all || !key) {
      // Keep this row's choice even when it's the category the email gave it, so a merchant rule can't move it.
      const hasRule = !!key && Object.keys(rules).some(m => merchantKey(m) === key);
      if (to !== t.cat) onRecat(t.id, hasRule ? '' : t.category, to);
      setSub(prevSubPick, sub);
      const was = t.cat;
      const undo = () => {
        onRecat(t.id, t.category, was);
        setSub(prevSubPick, prevRowSub);
      };
      setToast({ text: `Moved ${t.title} to ${categoryLabel(to)}${sub ? ' › ' + sub : ''} — just this one.`, action: 'Undo', run: undo });
      return undo;
    }
    if (to !== t.cat) onRecat(t.id, t.category, to);
    setSub(prevSubPick, sub);
    // The rule it replaces, however it's written in the sheet.
    const prev = Object.entries(rules).find(([m]) => merchantKey(m) === key);
    const prevSub = Object.entries(ruleSubs).find(([m]) => merchantKey(m) === key)?.[1] ?? null;
    setRules({ [key]: to }, { [key]: sub });
    const others = allTxs.filter(x => x.id !== t.id && !x.isCcPayment && merchantKey(x.title) === key);
    // Rows of this merchant you'd set by hand follow too, so the merchant reads the same everywhere.
    const handSet = others.filter(x => x.id in recat && recat[x.id] !== to).map(x => ({ x, was: recat[x.id] }));
    handSet.forEach(({ x }) => onRecat(x.id, x.category, to));
    const undo = () => {
      if (prev) setRules({ [prev[0]]: prev[1] }, { [prev[0]]: prevSub });
      else setRules({ [key]: null });
      handSet.forEach(({ x, was }) => onRecat(x.id, '', was));
      if (to !== t.cat) onRecat(t.id, t.category, t.cat);
      setSub(prevSubPick, prevRowSub);
    };
    setToast({
      text:
        `Moved ${t.title} to ${categoryLabel(to)}${sub ? ' › ' + sub : ''}` +
        (others.length ? ` across all ${others.length + 1} — I'll remember it for next time.` : " — I'll remember that for next time."),
      action: 'Undo',
      run: undo,
    });
    return undo;
  };
  const expenses = budget.txs.filter(t => !t.isIncome && !t.isTransfer);
  const { range, cat, q } = filter;
  const mobileSearchVisible = phone && (searchOpen || q.length > 0);
  const todayISO = toISO(cycle.today);
  const earliestISO = allTxs.length ? toISO(allTxs[allTxs.length - 1].date) : toISO(cycle.start);
  // Calendar weeks (Monday to Sunday), not weeks of the pay cycle, which start on payday's weekday.
  // Only this cycle's transactions are listed, so a week reaching back before payday starts at payday.
  const wStart = cycle.offsetOf(cycle.today) - ((cycle.today.getDay() + 6) % 7);
  // Named ranges come from other screens (a category's "see transactions") and the default; the picker sets `custom`.
  const bounds: Record<Exclude<Range, 'custom'>, [number, number]> = {
    today: [cycle.dayIdx, cycle.dayIdx],
    week: [Math.max(0, wStart), cycle.dayIdx],
    last: [Math.max(0, wStart - 7), wStart - 1],
    cycle: [0, cycle.dayIdx],
  };
  const [lo, hi] =
    range === 'custom' ? [cycle.offsetOf(parseISO(filter.from ?? toISO(cycle.start))), cycle.offsetOf(parseISO(filter.to ?? todayISO))] : bounds[range];
  /** The range as dates, for the picker and its button. */
  const from = toISO(cycle.dateOf(lo));
  const to = toISO(cycle.dateOf(Math.max(lo, hi)));
  const span = (a: number, b: number) => (a === b ? dayLabel(cycle.dateOf(a)) : `${dayLabel(cycle.dateOf(a))} – ${dayLabel(cycle.dateOf(b))}`);
  const rangeLabel =
    hi < lo
      ? 'Last week was before this pay cycle'
      : span(lo, hi) + ((range === 'week' || range === 'last') && lo === 0 && (range === 'last' ? wStart - 7 : wStart) < 0 ? ' (from payday)' : '');
  const needle = q.trim().toLowerCase();
  const pick = parseCatFilter(cat);
  const account = filter.account ?? '';
  const txType: TxTypeFilter = filter.txType ?? 'all';
  const hasReceipt = !!filter.hasReceipt;
  const needsSort = !!filter.needsSort;
  const minAmount = filter.minAmount && filter.minAmount > 0 ? filter.minAmount : 0;
  const largeStep = settings.currency === 'IDR' ? 50_000 : 10;
  const largeThreshold =
    settings.income > 0
      ? Math.max(largeStep, Math.round((settings.income * 0.02) / largeStep) * largeStep)
      : settings.currency === 'IDR'
        ? 250_000
        : 50;
  const accounts = useMemo(() => {
    const set = new Set<string>();
    for (const t of allTxs) {
      if (t.account) set.add(t.account);
      if (t.toAccount) set.add(t.toAccount);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [allTxs]);
  const matchesAccountAndType = (t: TxView) => {
    if (account && t.account !== account && t.toAccount !== account) return false;
    if (txType === 'expense' && (t.isIncome || t.isTransfer)) return false;
    if (txType === 'income' && !t.isIncome) return false;
    if (txType === 'transfer' && !t.isTransfer) return false;
    if (hasReceipt && !receipts[receiptTxId(t)]) return false;
    if (needsSort && (t.isIncome || t.isTransfer || t.cat !== 'Buffer')) return false;
    if (minAmount > 0 && (t.isIncome ? t.amount : t.net) < minAmount) return false;
    return true;
  };
  /** Everything in the range that matches the filters: what the recap adds up. */
  const inRange = (range === 'custom' ? allTxs : budget.txs).filter(
    t =>
      t.offset >= lo &&
      t.offset <= hi &&
      matchesAccountAndType(t) &&
      (!cat || (t.cat === pick.cat && (!pick.sub || t.sub === pick.sub))) &&
      (!needle || `${t.title} ${t.account} ${t.toAccount ?? ''} ${t.source} ${t.cat} ${t.sub ?? ''} ${notes[t.id] ?? ''} ${receipts[receiptTxId(t)] ? 'receipt' : ''}`.toLowerCase().includes(needle)),
  );
  /** What the list shows: the same, minus transfers between your accounts when you hide them. */
  const hideTransfersActive = !!filter.hideTransfers && txType !== 'transfer';
  const txs = hideTransfersActive ? inRange.filter(t => !t.isTransfer) : inRange;

  const sort: TxSort = filter.sort ?? 'newest';
  const groups: { label: string; items: TxView[] }[] = [];
  if (sort === 'highest' || sort === 'lowest') {
    if (txs.length > 0) {
      const valueOf = (t: TxView) => (t.isIncome ? t.amount : t.net);
      const sorted = [...txs].sort((a, b) => (sort === 'highest' ? valueOf(b) - valueOf(a) : valueOf(a) - valueOf(b)));
      groups.push({ label: SORT_LABELS[sort], items: sorted });
    }
  } else {
    const ordered = sort === 'oldest' ? [...txs].reverse() : txs;
    for (const t of ordered) {
      const label = dayLabel(t.date) + (t.offset === cycle.dayIdx ? ' (Today)' : '');
      let g = groups.find(x => x.label === label);
      if (!g) groups.push((g = { label, items: [] }));
      g.items.push(t);
    }
  }
  const spending = inRange.filter(t => !t.isIncome && !t.isTransfer);
  const out = spending.reduce((a, t) => a + t.net, 0);
  const paidBack = spending.reduce((a, t) => a + Math.min(t.reimbursed, t.amount), 0);
  const income = inRange.filter(t => t.isIncome && !t.reimbursesId).reduce((a, t) => a + t.amount, 0);
  const moved = inRange.filter(t => t.isTransfer && !t.isCcPayment && !t.isInvestment && !t.isSavings && !t.isInstallment).reduce((a, t) => a + t.amount, 0);
  const saved = inRange.filter(t => t.isSavings).reduce((a, t) => a + t.amount, 0);
  const invested = inRange.filter(t => t.isInvestment).reduce((a, t) => a + t.amount, 0);
  const cardBills = inRange.filter(t => t.isCcPayment).reduce((a, t) => a + t.amount, 0);
  const transferCount = inRange.filter(t => t.isTransfer && !t.isInstallment).length;
  /** Spending per category in the range, biggest first, for the recap. */
  const byCat = Object.entries(
    spending.reduce<Record<string, number>>((acc, t) => ({ ...acc, [t.cat]: (acc[t.cat] ?? 0) + t.net }), {}),
  )
    .filter(([, v]) => v > 0)
    .sort((x, y) => y[1] - x[1]);
  /** Each category's spending by sub-category ("No sub-category" for the rest), biggest first. */
  const subsOf: Record<string, [string, number][]> = {};
  for (const [name] of byCat) {
    const mine = spending.filter(t => t.cat === name);
    if (!mine.some(t => t.sub)) continue;
    const by = new Map<string, number>();
    for (const t of mine) by.set(t.sub ?? '', (by.get(t.sub ?? '') ?? 0) + t.net);
    subsOf[name] = [...by].filter(([, v]) => v > 0).sort((x, y) => (x[0] === '' ? 1 : y[0] === '' ? -1 : y[1] - x[1]));
  }
  const bills = budget.bills.filter(b => !cat || b.category === pick.cat);
  /** The account most spending comes from: phones only name the account on rows paid from another one. */
  const usualAccount = useMemo(() => {
    const n = new Map<string, number>();
    for (const t of allTxs) if (t.type === 'expense') n.set(t.account, (n.get(t.account) ?? 0) + 1);
    return [...n].sort((x, y) => y[1] - x[1])[0]?.[0];
  }, [allTxs]);
  const fromTo = (a: Date, b: Date) =>
    // Phones: "26–29 Oct" when both ends share a month.
    phone && a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear() ? `${a.getDate()}–${dayMonth(b)}` : `${dayMonth(a)} – ${dayMonth(b)}`;
  const dateChipLabel =
    range === 'today'
      ? 'Today'
      : range === 'week'
        ? 'This week'
        : range === 'last'
          ? 'Last week'
          : range === 'cycle'
            ? 'This cycle'
            : from === to
              ? dayMonth(parseISO(from))
              : fromTo(parseISO(from), parseISO(to));
  const needsSortCount = guesses.toSort.length;
  const activeFilterCount =
    (cat ? 1 : 0) +
    (account ? 1 : 0) +
    (txType !== 'all' ? 1 : 0) +
    (hideTransfersActive ? 1 : 0) +
    (hasReceipt ? 1 : 0) +
    (needsSort ? 1 : 0) +
    (minAmount > 0 ? 1 : 0) +
    (phone && view === 'list' && sort !== 'newest' ? 1 : 0);
  const categoryOptions: SelectOption<string>[] = [
    { value: '', label: 'All categories' },
    ...CATEGORIES.flatMap(c => [
      { value: c.name, label: c.name, dot: c.color, group: 'Spending' },
      ...(settings.subcategories[c.name] ?? []).map(sub => ({ value: catFilter(c.name, sub), label: catFilter(c.name, sub), dot: c.color, group: 'Spending' })),
    ]),
    ...[...OTHER_CATEGORIES, CC_PAYMENT_CATEGORY].map(c => ({ value: c, label: categoryLabel(c), group: 'Not spending' })),
  ];
  const catNeedle = catQuery.trim().toLowerCase();
  const filteredCategoryOptions = catNeedle
    ? categoryOptions.filter(o => o.value === '' || o.label.toLowerCase().includes(catNeedle))
    : categoryOptions;
  const accountOptions = [
    { value: '', label: 'All accounts' },
    ...accounts.map(a => ({ value: a, label: a })),
  ];
  const clearAllFilters = () =>
    setFilter({
      ...filter,
      cat: '',
      account: '',
      txType: 'all',
      hideTransfers: false,
      hasReceipt: false,
      needsSort: false,
      minAmount: undefined,
      sort: 'newest',
    });
  const exportCsv = () => {
    if (txs.length === 0) return;
    const csv = buildTransactionsCsv(txs, { notes, currency: settings.currency });
    downloadCsv(`maxie-transactions-${from}-to-${to}.csv`, csv);
    setToast({ text: `Exported ${txs.length} ${txs.length === 1 ? 'transaction' : 'transactions'} to CSV.` });
  };
  const removedHere = removedTxs.filter(t => t.offset >= lo && t.offset <= hi);

  const upcomingSection =
    bills.length > 0 ? <UpcomingBills embedded cycle={cycle} bills={bills} onDismiss={onDismissBill} onMarkPaid={onMarkBillPaid} /> : null;

  const recap = (
    <Recap
      bare={phone}
      rangeLabel={rangeLabel}
      count={inRange.length}
      figures={[
        ['Income', income, C.good],
        ['Reimbursed', paidBack, C.text],
        ['Card bills paid', cardBills, C.text],
        ['Saved', saved, C.text],
        ['Invested', invested, C.text],
        ['Moved between your accounts', moved, C.textMuted],
      ]}
      spent={out}
      transfers={transferCount}
      byCat={byCat}
      subsOf={subsOf}
      cat={cat}
      onPickCat={c => setFilter({ ...filter, cat: c === cat ? '' : c })}
      extra={upcomingSection}
    />
  );

  const calTxs = useMemo(
    () => (account || txType !== 'all' || hasReceipt || needsSort || minAmount > 0 ? allTxs.filter(matchesAccountAndType) : allTxs),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allTxs, account, txType, hasReceipt, needsSort, minAmount, receipts],
  );

  const cal = useCalendarMonth({
    cycle,
    allTxs: calTxs,
    fixedBillStatuses,
    subscriptions,
    plans,
    filterCat: pick,
    hideTransfers: hideTransfersActive,
    searchQ: q,
  });

  const openDateInList = (iso: string) => {
    setFilter({ ...filter, range: 'custom', from: iso, to: iso });
    setView('list');
  };

  const calPanel = (
    <DateRangePicker
      from={from}
      to={to}
      min={earliestISO}
      max={todayISO}
      cycleStart={toISO(cycle.start)}
      activePreset={range !== 'custom' ? range : undefined}
      isSheet={phone}
      onChange={(a, b, preset) =>
        preset
          ? setFilter({ ...filter, range: preset, from: undefined, to: undefined })
          : setFilter({ ...filter, range: 'custom', from: a, to: b })
      }
      onClose={() => setPanel(null)}
    />
  );

  const filterPanel = (
    <div
      ref={sheetRef}
      className={`${s.mxPop} ${s.mxPopFilter}`}
      role="dialog"
      aria-label="Filter transactions"
      style={phone ? panelSwipe.style : undefined}
      {...(phone ? panelSwipe.handlers : {})}
    >
      <div className={s.sheetGrab} aria-hidden="true" />
      <div className={s.mxPopHead}>
        <span className={s.mxPopTitle}>{phone && view === 'list' ? 'Filter & sort' : 'Filters'}</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {!phone && activeFilterCount > 0 && (
            <button type="button" className={s.mxLinkBtn} onClick={clearAllFilters}>
              Clear all
            </button>
          )}
          <button type="button" className={`${s.iconBtnSm} ${s.mobileOnly}`} aria-label="Close filters" onClick={() => setPanel(null)}>
            <Icon d={IC.close} size={16} />
          </button>
        </span>
      </div>
      <div className={s.txFilterBody}>
        {phone && view === 'list' && (
          <div className={s.txFilterField}>
            <span className={s.txFilterLabel}>Sort by</span>
            <div className={s.txTypeSeg} role="group" aria-label="Sort order">
              {(
                [
                  ['newest', 'Newest'],
                  ['oldest', 'Oldest'],
                  ['highest', 'Highest'],
                  ['lowest', 'Lowest'],
                ] as [TxSort, string][]
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={s.txTypeBtn}
                  aria-pressed={sort === k}
                  onClick={() => setFilter({ ...filter, sort: k })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className={s.txFilterField}>
          <span className={s.txFilterLabel}>Type</span>
          <div className={s.txTypeSeg} role="group" aria-label="Transaction type">
            {(['all', 'expense', 'income', 'transfer'] as TxTypeFilter[]).map(kind => (
              <button
                key={kind}
                type="button"
                className={s.txTypeBtn}
                aria-pressed={txType === kind}
                onClick={() => setFilter({ ...filter, txType: kind, hideTransfers: kind === 'transfer' ? false : filter.hideTransfers })}
              >
                {TYPE_LABELS[kind]}
              </button>
            ))}
          </div>
        </div>
        <div className={s.txFilterField}>
          <span className={s.txFilterLabel}>Quick filters</span>
          <div className={s.txQuickRow} role="group" aria-label="Quick filters">
            <button
              type="button"
              className={s.txChipBtn}
              aria-pressed={needsSort}
              onClick={() => setFilter({ ...filter, needsSort: !needsSort })}
            >
              <Icon d={IC.tag} size={13} />
              <span>Needs sorting</span>
              {needsSortCount > 0 && <span className={s.txChipCount}>{needsSortCount}</span>}
            </button>
            <button
              type="button"
              className={s.txChipBtn}
              aria-pressed={hasReceipt}
              onClick={() => setFilter({ ...filter, hasReceipt: !hasReceipt })}
            >
              <Icon d={IC.clip} size={13} />
              <span>Has receipt</span>
            </button>
            <button
              type="button"
              className={s.txChipBtn}
              aria-pressed={minAmount > 0}
              onClick={() => setFilter({ ...filter, minAmount: minAmount > 0 ? undefined : largeThreshold })}
            >
              <Icon d={IC.coins} size={13} />
              <span>Large ({short(largeThreshold)}+)</span>
            </button>
          </div>
        </div>
        <div className={s.txFilterField}>
          <span className={s.txFilterLabel}>Category</span>
          {phone ? (
            <>
              {categoryOptions.length > 10 && (
                <label className={s.txChipSearch}>
                  <Icon d={IC.search} size={14} color={C.textMuted} />
                  <input
                    type="search"
                    value={catQuery}
                    onChange={e => setCatQuery(e.target.value)}
                    placeholder="Search categories"
                    aria-label="Search categories"
                  />
                  {catQuery && (
                    <button type="button" className={s.mxSearchClear} aria-label="Clear category search" onClick={() => setCatQuery('')}>
                      <Icon d={IC.close} size={13} />
                    </button>
                  )}
                </label>
              )}
              <div className={s.txChipGrid} role="group" aria-label="Category">
                {filteredCategoryOptions.map(o => (
                  <button
                    key={o.value || '__all'}
                    type="button"
                    className={s.txChipBtn}
                    aria-pressed={cat === o.value}
                    onClick={() => setFilter({ ...filter, cat: o.value })}
                  >
                    {o.dot && <span aria-hidden="true" style={{ flex: 'none', width: 7, height: 7, borderRadius: '50%', background: o.dot }} />}
                    <span>{o.value === '' ? 'All' : o.label}</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <Select value={cat} onChange={v => setFilter({ ...filter, cat: v })} ariaLabel="Category" options={categoryOptions} style={{ minHeight: 36, fontSize: 14, padding: '6px 10px' }} />
          )}
        </div>
        {accounts.length > 0 && (
          <div className={s.txFilterField}>
            <span className={s.txFilterLabel}>Account or card</span>
            {phone || accounts.length <= 8 ? (
              <div className={s.txChipGrid} role="group" aria-label="Account or card">
                {accountOptions.map(o => (
                  <button
                    key={o.value || '__all_acc'}
                    type="button"
                    className={s.txChipBtn}
                    aria-pressed={account === o.value}
                    onClick={() => setFilter({ ...filter, account: o.value })}
                  >
                    <span>{o.value === '' ? 'All' : o.label}</span>
                  </button>
                ))}
              </div>
            ) : (
              <Select value={account} onChange={v => setFilter({ ...filter, account: v })} ariaLabel="Account or card" options={accountOptions} style={{ minHeight: 36, fontSize: 14, padding: '6px 10px' }} />
            )}
          </div>
        )}
        {txType === 'all' && (
          <div className={s.txFilterDivider}>
            <Checkbox checked={!!filter.hideTransfers} onChange={on => setFilter({ ...filter, hideTransfers: on })}>
              Hide transfers between your own accounts
            </Checkbox>
          </div>
        )}
        {phone && view === 'list' && (
          <div className={s.txFilterDivider}>
            <button
              type="button"
              className={s.txSheetAction}
              disabled={txs.length === 0}
              onClick={() => {
                exportCsv();
                setPanel(null);
              }}
            >
              <Icon d={IC.download} size={15} />
              <span>
                {txs.length === 0
                  ? 'No transactions to export'
                  : `Export ${txs.length} ${txs.length === 1 ? 'transaction' : 'transactions'} to CSV`}
              </span>
            </button>
          </div>
        )}
      </div>
      {phone && (
        <div className={s.txFilterFoot}>
          {activeFilterCount > 0 && (
            <button type="button" className={s.btnOutlineSm} onClick={clearAllFilters}>
              Reset
            </button>
          )}
          <button type="button" className={`${s.btnPrimary} ${s.txFilterApply}`} onClick={() => setPanel(null)}>
            {view === 'list' ? `Show ${txs.length} ${txs.length === 1 ? 'transaction' : 'transactions'}` : 'Done'}
          </button>
        </div>
      )}
    </div>
  );

  const sortPanel = (
    <div
      ref={sheetRef}
      className={`${s.mxPop} ${s.mxPopSort}`}
      role="dialog"
      aria-label="Sort transactions"
      style={phone ? panelSwipe.style : undefined}
      {...(phone ? panelSwipe.handlers : {})}
    >
      <div className={s.sheetGrab} aria-hidden="true" />
      <div className={s.mxPopHead}>
        <span className={s.mxPopTitle}>Sort by</span>
        <button type="button" className={`${s.iconBtnSm} ${s.mobileOnly}`} aria-label="Close sort" onClick={() => setPanel(null)}>
          <Icon d={IC.close} size={16} />
        </button>
      </div>
      <div className={s.mxSortList} role="listbox" aria-label="Sort order">
        {(Object.keys(SORT_LABELS) as TxSort[]).map(k => (
          <button
            key={k}
            type="button"
            role="option"
            aria-selected={sort === k}
            className={s.mxSortOpt}
            data-selected={sort === k || undefined}
            onClick={() => {
              setFilter({ ...filter, sort: k });
              setPanel(null);
            }}
          >
            {SORT_LABELS[k]}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div className={s.splitGrid} style={{ ['--bar-h' as string]: (phone ? 0 : barH) + 'px' }}>
      <div className={s.splitMain}>
        {/* Maxie Toolbar: view switcher, date chip, Filter, Sort on the left; Search on the right. */}
        <div ref={bar} className={s.stickyBar}>
          <div ref={toolbarRef} className={s.mxToolbar} role="toolbar" aria-label="Transaction view controls">
            <div className={s.mxToolbarLeft} data-own-gestures>
              <div className={s.mxViewSeg} role="group" aria-label="View mode">
                <button
                  type="button"
                  aria-pressed={view === 'list'}
                  aria-label="List view"
                  title="List view"
                  onClick={() => setView('list')}
                >
                  <Icon d={IC.list} size={16} />
                </button>
                <button
                  type="button"
                  aria-pressed={view === 'calendar'}
                  aria-label="Calendar view"
                  title="Calendar view"
                  onClick={() => { setPanel(null); setView('calendar'); }}
                >
                  <Icon d={IC.calendar} size={16} />
                </button>
              </div>

              {view === 'list' && (
                <div className={s.mxPopWrap}>
                  <button
                    type="button"
                    className={s.mxTbtn}
                    data-open={panel === 'cal' || undefined}
                    aria-label={`Date range: ${rangeLabel}. Change dates`}
                    title={rangeLabel}
                    aria-haspopup="dialog"
                    aria-expanded={panel === 'cal'}
                    onClick={() => setPanel(panel === 'cal' ? null : 'cal')}
                  >
                    <span>{dateChipLabel}</span>
                    <Icon d={IC.chevDown} size={14} style={{ transform: panel === 'cal' ? 'rotate(180deg)' : undefined, transition: 'transform 160ms ease' }} />
                  </button>
                  {!phone && panel === 'cal' && calPanel}
                </div>
              )}

              <div className={s.mxRightIcons}>
                {phone && (
                  <button
                    type="button"
                    className={`${s.mxTbtn} ${s.mxTbtnIcon}`}
                    data-active={mobileSearchVisible || undefined}
                    aria-label={mobileSearchVisible ? 'Close search' : 'Search transactions'}
                    aria-expanded={mobileSearchVisible}
                    title="Search transactions"
                    onClick={() => {
                      if (mobileSearchVisible) {
                        setSearchOpen(false);
                        if (q) setFilter({ ...filter, q: '' });
                      } else {
                        setPanel(null);
                        setSearchOpen(true);
                      }
                    }}
                  >
                    <Icon d={IC.search} size={15} />
                  </button>
                )}

                <div className={s.mxPopWrap}>
                  <button
                    type="button"
                    className={`${s.mxTbtn} ${activeFilterCount > 0 ? s.mxTbtnCompact : s.mxTbtnIcon}`}
                    data-open={panel === 'filter' || undefined}
                    data-active={activeFilterCount > 0 || undefined}
                    aria-haspopup="dialog"
                    aria-expanded={panel === 'filter'}
                    aria-label={activeFilterCount > 0 ? `Filter transactions (${activeFilterCount} active)` : 'Filter transactions'}
                    title={activeFilterCount > 0 ? `Filters (${activeFilterCount} active)` : 'Filter transactions'}
                    onClick={() => setPanel(panel === 'filter' ? null : 'filter')}
                  >
                    <Icon d={IC.filter} size={15} />
                    {activeFilterCount > 0 && <span className={s.mxCount}>{activeFilterCount}</span>}
                  </button>
                  {!phone && panel === 'filter' && filterPanel}
                </div>
              </div>

              {!phone && view === 'list' && (
                <div className={s.mxPopWrap}>
                  <button
                    type="button"
                    className={`${s.mxTbtn} ${s.mxTbtnCompact}`}
                    data-open={panel === 'sort' || undefined}
                    data-active={sort !== 'newest' || undefined}
                    aria-haspopup="dialog"
                    aria-expanded={panel === 'sort'}
                    aria-label={sort === 'newest' ? 'Sort transactions' : `Sort transactions (${SORT_LABELS[sort]})`}
                    title={sort === 'newest' ? 'Sort transactions' : `Sorted: ${SORT_LABELS[sort]}`}
                    onClick={() => setPanel(panel === 'sort' ? null : 'sort')}
                  >
                    <Icon d={IC.sort} size={15} />
                    <span className={s.mxTbtnLabel}>Sort</span>
                  </button>
                  {panel === 'sort' && sortPanel}
                </div>
              )}
            </div>

            {phone &&
              panel &&
              typeof document !== 'undefined' &&
              createPortal(
                <>
                  <div className={s.sheetBackdrop} onClick={() => setPanel(null)} aria-hidden="true" />
                  {panel === 'cal' ? calPanel : panel === 'filter' ? filterPanel : sortPanel}
                </>,
                document.body,
              )}

            {(!phone || mobileSearchVisible) && (
              <div className={s.mxToolbarRight}>
                <label className={s.mxSearch}>
                  <Icon d={IC.search} size={15} />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={q}
                    onChange={e => setFilter({ ...filter, q: e.target.value })}
                    placeholder="Search"
                    aria-label="Search transactions"
                  />
                  {(q || phone) && (
                    <button
                      type="button"
                      className={s.mxSearchClear}
                      aria-label={q ? 'Clear search' : 'Close search'}
                      onClick={() => {
                        if (q) {
                          setFilter({ ...filter, q: '' });
                          if (phone) searchInputRef.current?.focus();
                        } else if (phone) {
                          setSearchOpen(false);
                        }
                      }}
                    >
                      <Icon d={IC.close} size={14} />
                    </button>
                  )}
                </label>
                {!phone && view === 'list' && (
                  <button
                    type="button"
                    className={`${s.mxTbtn} ${s.mxTbtnIcon}`}
                    onClick={exportCsv}
                    disabled={txs.length === 0}
                    title={txs.length === 0 ? 'Nothing to export for these filters' : `Export ${txs.length} visible ${txs.length === 1 ? 'transaction' : 'transactions'} to CSV`}
                    aria-label="Export visible transactions to CSV"
                  >
                    <Icon d={IC.download} size={15} />
                  </button>
                )}
              </div>
            )}
          </div>

          {(activeFilterCount > 0 || (view === 'list' && sort !== 'newest')) && (
            <div className={s.txActiveBar} role="region" aria-label="Active filters">
              {txType !== 'all' && (
                <span className={s.txActiveTag}>
                  <button type="button" className={s.txActiveTagBtn} onClick={() => setPanel('filter')}>
                    <span className={s.txActiveTagMuted}>Type:</span> {TYPE_LABELS[txType]}
                  </button>
                  <button type="button" className={s.txActiveTagX} aria-label="Remove type filter" onClick={() => setFilter({ ...filter, txType: 'all' })}>
                    <Icon d={IC.close} size={12} />
                  </button>
                </span>
              )}
              {cat && (
                <span className={s.txActiveTag}>
                  <button type="button" className={s.txActiveTagBtn} onClick={() => setPanel('filter')}>
                    <span className={s.txActiveTagMuted}>Category:</span> {cat}
                  </button>
                  <button type="button" className={s.txActiveTagX} aria-label="Remove category filter" onClick={() => setFilter({ ...filter, cat: '' })}>
                    <Icon d={IC.close} size={12} />
                  </button>
                </span>
              )}
              {account && (
                <span className={s.txActiveTag}>
                  <button type="button" className={s.txActiveTagBtn} onClick={() => setPanel('filter')}>
                    <span className={s.txActiveTagMuted}>Account:</span> {account}
                  </button>
                  <button type="button" className={s.txActiveTagX} aria-label="Remove account filter" onClick={() => setFilter({ ...filter, account: '' })}>
                    <Icon d={IC.close} size={12} />
                  </button>
                </span>
              )}
              {needsSort && (
                <span className={s.txActiveTag}>
                  <button type="button" className={s.txActiveTagBtn} onClick={() => setPanel('filter')}>
                    Needs sorting
                  </button>
                  <button type="button" className={s.txActiveTagX} aria-label="Remove needs sorting filter" onClick={() => setFilter({ ...filter, needsSort: false })}>
                    <Icon d={IC.close} size={12} />
                  </button>
                </span>
              )}
              {hasReceipt && (
                <span className={s.txActiveTag}>
                  <button type="button" className={s.txActiveTagBtn} onClick={() => setPanel('filter')}>
                    Has receipt
                  </button>
                  <button type="button" className={s.txActiveTagX} aria-label="Remove receipt filter" onClick={() => setFilter({ ...filter, hasReceipt: false })}>
                    <Icon d={IC.close} size={12} />
                  </button>
                </span>
              )}
              {minAmount > 0 && (
                <span className={s.txActiveTag}>
                  <button type="button" className={s.txActiveTagBtn} onClick={() => setPanel('filter')}>
                    <span className={s.txActiveTagMuted}>Amount:</span> {short(minAmount)}+
                  </button>
                  <button type="button" className={s.txActiveTagX} aria-label="Remove minimum amount filter" onClick={() => setFilter({ ...filter, minAmount: undefined })}>
                    <Icon d={IC.close} size={12} />
                  </button>
                </span>
              )}
              {hideTransfersActive && (
                <span className={s.txActiveTag}>
                  <button type="button" className={s.txActiveTagBtn} onClick={() => setPanel('filter')}>
                    Own transfers hidden
                  </button>
                  <button type="button" className={s.txActiveTagX} aria-label="Show transfers again" onClick={() => setFilter({ ...filter, hideTransfers: false })}>
                    <Icon d={IC.close} size={12} />
                  </button>
                </span>
              )}
              {view === 'list' && sort !== 'newest' && (
                <span className={s.txActiveTag}>
                  <button type="button" className={s.txActiveTagBtn} onClick={() => setPanel(phone ? 'filter' : 'sort')}>
                    <span className={s.txActiveTagMuted}>Sorted:</span> {SORT_LABELS[sort]}
                  </button>
                  <button type="button" className={s.txActiveTagX} aria-label="Reset sort order" onClick={() => setFilter({ ...filter, sort: 'newest' })}>
                    <Icon d={IC.close} size={12} />
                  </button>
                </span>
              )}
              <button type="button" className={s.mxLinkBtn} onClick={clearAllFilters}>
                Clear all
              </button>
            </div>
          )}
        </div>

        {/* Narrow desktop/tablet: the recap as one short line above the list. */}
        {view === 'list' && !phone && (
          <div className={s.txSummaryLine} aria-live="polite">
            <strong className={s.recapNum} style={{ color: C.text, fontWeight: 600 }}>{full(out)} spent</strong>
            {`, ${rangeLabel}`}, {inRange.length} {inRange.length === 1 ? 'transaction' : 'transactions'}
            {txType !== 'all' ? `, ${TYPE_LABELS[txType].toLowerCase()}` : ''}
            {cat ? `, ${cat}` : ''}
            {account ? `, ${account}` : ''}
            {needsSort ? ', needs sorting' : ''}
            {hasReceipt ? ', with receipt' : ''}
            {minAmount > 0 ? `, ${short(minAmount)}+` : ''}
            {hideTransfersActive ? ', transfers hidden' : ''}
            {guesses.toSort.length > 0 && (
              <>
                {', '}
                <button type="button" className={s.sortLink} onClick={() => setSorting(guesses.toSort.map(t => t.id))}>
                  {guesses.toSort.length} to sort →
                </button>
              </>
            )}
          </div>
        )}

        {view === 'list' && phone && (
          <section className={s.txMobileStrip}>
            <div className={s.txMobileStripHead}>
              <button
                type="button"
                className={s.txMobileStripToggle}
                aria-expanded={recapOpen}
                onClick={() => setRecapOpen(!recapOpen)}
              >
                <strong className={s.recapNum}>{full(out)} spent</strong>
                <span className={s.txMobileStripMeta}>
                  {inRange.length} {inRange.length === 1 ? 'tx' : 'txs'}
                  {bills.length > 0 ? `, ${bills.length} upcoming` : ''}
                </span>
              </button>
              {guesses.toSort.length > 0 && (
                <button
                  type="button"
                  className={s.txMobileSortBtn}
                  onClick={() => setSorting(guesses.toSort.map(t => t.id))}
                >
                  Sort {guesses.toSort.length}
                </button>
              )}
              <button
                type="button"
                className={s.txMobileRecapBtn}
                aria-expanded={recapOpen}
                onClick={() => setRecapOpen(!recapOpen)}
              >
                <span>Recap</span>
                <Icon
                  d={IC.chevDown}
                  size={14}
                  color={C.textMuted}
                  style={{ transform: recapOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.16s ease' }}
                />
              </button>
            </div>
            {recapOpen && <div className={`fade-in ${s.txMobileStripBody}`}>{recap}</div>}
          </section>
        )}

        {view === 'calendar' ? (
          <CalendarMain
            data={cal.data}
            layer={cal.layer}
            setLayer={cal.setLayer}
            selectedISO={cal.selectedISO}
            onSelectDay={cal.setSelectedISO}
            onShiftMonth={cal.shiftMonth}
            onJumpToday={cal.jumpToday}
            todayISO={todayISO}
          />
        ) : (
          <>
            {!phone && guesses.toSort.length > 0 && (
              <div className={s.sortBanner}>
                <Logo size={phone ? 24 : 32} mood="curious" interactive cheer="Let's give every rupiah a calm home." />
                <span style={{ display: 'flex', flexDirection: 'column', gap: 1, marginRight: 'auto', minWidth: 0 }}>
                  <strong style={{ fontSize: phone ? 13.5 : 14, fontWeight: 600 }}>
                    {phone
                      ? `${guesses.toSort.length} in Buffer to sort`
                      : `${guesses.toSort.length} ${guesses.toSort.length === 1 ? 'item' : 'items'} in Buffer ready to sort`}
                  </strong>
                  {!phone && (
                    <span style={{ fontSize: 12.5, color: C.textMuted }}>
                      {guesses.status === 'asking' ? 'Maxie is guessing the best categories…' : 'Quick 1-tap cards with Maxie’s guesses — takes seconds.'}
                    </span>
                  )}
                </span>
                <button type="button" className={s.btnPrimarySm} onClick={() => setSorting(guesses.toSort.map(t => t.id))}>
                  {phone ? 'Sort' : 'Start sorting'}
                </button>
              </div>
            )}

            {/* overflow visible: the "paid back for" picker floats past the card's edge. */}
            <div className={`${s.cardFlush} ${s.txFeed}`} style={{ padding: '0 0 2px', overflow: 'visible' }}>
              {groups.length === 0 && (
                <div style={{ padding: '40px 24px', textAlign: 'center', fontSize: 14, color: C.textMuted, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                  <Logo size={44} mood={!cat && !account && txType === 'all' && !needle && range === 'today' ? 'happy' : 'curious'} interactive cheer="Nice and quiet." />
                  <span>
                    {!cat && !account && txType === 'all' && !needle && range === 'today'
                      ? 'Quiet day so far — nothing spent today.'
                      : !cat && !account && txType === 'all' && !needle
                        ? 'Nothing here for these dates.'
                        : 'No transactions match these filters.'}
                  </span>
                  {(cat || account || txType !== 'all' || needle || filter.hideTransfers || lo !== 0 || hi !== cycle.dayIdx) && (
                    <button
                      type="button"
                      className={s.btnOutline}
                      onClick={() => setFilter({ range: 'cycle', cat: '', account: '', txType: 'all', q: '', hideTransfers: false, from: undefined, to: undefined, sort: 'newest' })}
                    >
                      Show the whole cycle
                    </button>
                  )}
                </div>
              )}
              {groups.map(g => (
                <div key={g.label} className={s.txGroup}>
                  <h2 className={s.dayHead}>
                    <span>{g.label}</span>
                    {g.items.some(inDayTotal) && <span>{dayTotalLabel(g.items.reduce((a, t) => a + dayAmount(t), 0), full)}</span>}
                  </h2>
                  {g.items.map(t => (
                    <TxRow
                      key={t.id}
                      t={t}
                      showDate={sort === 'highest' || sort === 'lowest'}
                      sameMerchant={(merchantCount.get(merchantKey(t.title)) ?? 1) - 1}
                      suggested={guesses.suggest(t).filter(o => o.category !== t.cat || (o.sub ?? undefined) !== t.sub).slice(0, 3)}
                      guess={t.cat === 'Buffer' ? guesses.guesses[t.id] : undefined}
                      onRecat={recategorise}
                      onLink={onLink}
                      onShare={onShare}
                      onRemove={() => remove(t)}
                      onPlan={setPlanFor}
                      onUnplan={unplan}
                      alreadyRecurring={linkedBillTxIds.has(t.id)}
                      onMakeRecurring={tx => setRecurringTx(tx)}
                      expenses={expenses}
                      compact={phone}
                      usualAccount={usualAccount}
                      onNotice={text => setToast({ text })}
                      onNewCategory={name => {
                        setOpen(null);
                        setCreating({ name, tx: t });
                      }}
                      popover={open?.id === t.id ? open.kind : null}
                      setPopover={kind => setOpen(kind ? { id: t.id, kind } : null)}
                    />
                  ))}
                </div>
              ))}
            </div>

            {removedHere.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button type="button" className={s.textBtnSm} aria-expanded={showRemoved} onClick={() => setShowRemoved(!showRemoved)} style={{ alignSelf: 'flex-start' }}>
                  {showRemoved ? 'Hide' : 'Show'} {removedHere.length} removed {removedHere.length === 1 ? 'transaction' : 'transactions'} in these dates
                </button>
                {showRemoved && (
                  <div className={s.cardFlush} style={{ padding: '4px 0' }}>
                    {removedHere.map(t => (
                      <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 18px', color: C.textMuted }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginRight: 'auto', minWidth: 0 }}>
                          <span style={{ fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <span style={{ textDecoration: 'line-through', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title}</span>
                            {t.failed && (
                              <span className={s.badge} style={{ background: C.redTint, color: C.redInk, flex: 'none', padding: '1px 8px', borderRadius: 999, fontSize: 12, fontWeight: 600 }} title="Your bank reported this transaction as failed, so no money moved">
                                Failed
                              </span>
                            )}
                          </span>
                          <span style={{ fontSize: 13 }}>
                            {dayLabel(t.date)}, {t.cat}, {full(t.amount)}
                            {t.failed ? ', not charged' : ''}
                          </span>
                        </div>
                        <button type="button" className={s.btnOutline} onClick={() => onRemove(t.id, false)} style={{ flex: 'none' }}>
                          Restore
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
      {view === 'calendar' ? (
        <CalendarSide
          data={cal.data}
          day={cal.selectedDay}
          onSelectDay={cal.setSelectedISO}
          onViewInList={openDateInList}
          onMarkBillPaid={onMarkBillPaid}
          onDismissBill={onDismissBill}
        />
      ) : !phone ? (
        recap
      ) : null}
      {toast && (
        <Toast
          text={toast.text}
          action={toast.action}
          onAction={
            toast.action
              ? () => {
                  toast.run?.();
                  setToast(null);
                }
              : undefined
          }
          onClose={() => setToast(null)}
        />
      )}
      {planTx && (
        <InstallmentDialog
          tx={planTx}
          plan={installments[planTx.id]}
          onClose={() => setPlanFor(null)}
          onSave={plan => {
            setInstallment(planTx.id, plan);
            setPlanFor(null);
          }}
          onUndo={
            installments[planTx.id]
              ? () => {
                  unplan(planTx.id);
                  setPlanFor(null);
                }
              : undefined
          }
        />
      )}
      {sorting && <SortQueue ids={sorting} allTxs={allTxs} g={guesses} onPick={recategorise} onClose={() => setSorting(null)} />}
      {creating && (
        <CategoryDialog
          initialName={creating.name}
          onClose={() => setCreating(null)}
          onSaved={name => recategorise(creating.tx, name)}
        />
      )}
      {recurringTx && (
        <Modal title="Make recurring bill" onClose={() => setRecurringTx(null)} width={520}>
          <FixedBillForm
            key={recurringTx.id}
            initial={billDraftFromTx(recurringTx)}
            submitLabel="Add recurring bill"
            cycleAnchorMonth={cycle.start.getMonth() + 1}
            onSave={draft => saveRecurringFromTx(recurringTx, draft)}
            onCancel={() => setRecurringTx(null)}
          />
        </Modal>
      )}
    </div>
  );
}

/**
 * Wide screens: what the picked dates add up to, beside the list. Spending first and largest, the rest only
 * when it isn't zero, then spending by category (click one to filter the list to it).
 */
function Recap({
  bare,
  rangeLabel,
  count,
  spent,
  figures,
  transfers,
  byCat,
  subsOf,
  cat,
  onPickCat,
  extra,
}: {
  rangeLabel: string;
  count: number;
  spent: number;
  figures: [string, number, string][];
  transfers: number;
  byCat: [string, number][];
  /** Sub-categories per category, shown when you open one. */
  subsOf: Record<string, [string, number][]>;
  cat: string;
  onPickCat: (cat: string) => void;
  /** Phones: inside the Recap fold, without its own title and total. */
  bare?: boolean;
  /** Optional trailing hairline-separated section (e.g. Upcoming bills). */
  extra?: ReactNode;
}) {
  const { full } = useSettings();
  const total = sum(byCat.map(([, v]) => v));
  /** Categories opened to show their sub-categories (the filtered one opens by itself). */
  const [opened, setOpened] = useState<string[]>([]);
  const picked = parseCatFilter(cat);
  const hasFigures = figures.some(([, v]) => v > 0) || transfers > 0;
  return (
    <aside className={bare ? undefined : s.splitSide} aria-label="Recap of these dates">
      {(!bare || hasFigures) && (
        <section className={s.sideCard}>
          {!bare && (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <h3 className={s.sideTitle}>Recap</h3>
                <span style={{ fontSize: 13, color: C.textMuted }}>
                  {rangeLabel}, {count} {count === 1 ? 'transaction' : 'transactions'}
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 13, color: C.textMuted }}>Spent</span>
                <span className={s.recapNum} style={{ fontSize: 26, fontWeight: 600, letterSpacing: '-0.01em' }}>{full(spent)}</span>
              </div>
            </>
          )}
          {figures.some(([, v]) => v > 0) && (
            <div className={bare ? s.sideList : s.recapFigures} style={bare ? { gap: 8 } : undefined}>
              {figures
                .filter(([, v]) => v > 0)
                .map(([label, v, ink]) => (
                  <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 14 }}>
                    <span style={{ color: C.textSoft }}>{label}</span>
                    <span className={s.recapNum} style={{ fontWeight: 500, color: ink, whiteSpace: 'nowrap' }}>{full(v)}</span>
                  </div>
                ))}
            </div>
          )}
          {transfers > 0 && (
            <span style={{ fontSize: 13, color: C.textMuted }}>
              {transfers} {transfers === 1 ? 'transfer' : 'transfers'} aren't counted as spending.
            </span>
          )}
        </section>
      )}
      {byCat.length > 0 && (() => {
        const hasAnySubs = byCat.some(([name]) => !!subsOf[name]);
        return (
          <section className={s.sideCard}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <h3 className={s.sideTitle}>By category</h3>
              <span style={{ fontSize: 13, color: C.textMuted }}>Tap any category to filter</span>
            </div>
            <div className={s.sideList} style={{ gap: 4 }}>
              {byCat.map(([name, v]) => {
                const color = categoryByName(name)?.color ?? C.textFaint;
                const subs = subsOf[name];
                const isOpen = !!subs && (opened.includes(name) || picked.cat === name);
                return (
                  <div key={name} style={{ display: 'flex', flexDirection: 'column' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <button type="button" className={s.recapRow} style={{ flex: 1, minWidth: 0 }} aria-pressed={picked.cat === name && !picked.sub} onClick={() => onPickCat(name)}>
                        <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, fontSize: 14 }}>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <span aria-hidden="true" style={{ flex: 'none', width: 8, height: 8, borderRadius: '50%', background: color, opacity: 0.9 }} />
                            <span className={s.ellipsis}>{name}</span>
                          </span>
                          <span className={s.recapNum} style={{ fontWeight: 500, whiteSpace: 'nowrap' }}>
                            {full(v)}{' '}
                            <span style={{ color: C.textMuted, fontWeight: 400, fontSize: 12.5, opacity: 0.85 }}>({Math.round((v / total) * 100)}%)</span>
                          </span>
                        </span>
                        <span className={s.recapTrack}>
                          <span style={{ width: `${(v / byCat[0][1]) * 100}%`, background: color }} />
                        </span>
                      </button>
                      {hasAnySubs &&
                        (subs ? (
                          <button
                            type="button"
                            className={s.iconBtnSm}
                            aria-expanded={isOpen}
                            aria-label={`${isOpen ? 'Hide' : 'Show'} ${name} sub-categories`}
                            title={isOpen ? 'Hide sub-categories' : 'Show sub-categories'}
                            onClick={() => setOpened(isOpen ? opened.filter(x => x !== name) : [...opened, name])}
                            style={{ flex: 'none', width: 28, height: 28 }}
                          >
                            <Icon d={IC.chevDown} size={14} style={{ transform: isOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)' }} />
                          </button>
                        ) : (
                          <span style={{ width: 28, flex: 'none' }} aria-hidden="true" />
                        ))}
                    </div>
                  {isOpen && (
                    <div className={s.recapSubs}>
                      {subs.map(([sub, sv]) => (
                        <button
                          key={sub || '—'}
                          type="button"
                          className={s.recapSubRow}
                          aria-pressed={picked.cat === name && picked.sub === sub && !!sub}
                          disabled={!sub}
                          onClick={() => onPickCat(picked.cat === name && picked.sub === sub ? name : catFilter(name, sub))}
                        >
                          <span className={s.ellipsis} style={{ color: sub ? C.text : C.textMuted }}>
                            {sub || 'No sub-category'}
                          </span>
                          <span className={s.recapNum} style={{ whiteSpace: 'nowrap' }}>
                            {full(sv)} <span style={{ color: C.textMuted }}>({Math.round((sv / v) * 100)}%)</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
        );
      })()}
      {extra}
    </aside>
  );
}

type RowProps = {
  t: TxView;
  onRecat: (t: TxView, cat: string, sub?: string | null, all?: boolean) => void;
  /** Other transactions from the same merchant (for "All from …"). */
  sameMerchant: number;
  /** Categories to offer first in the menu. */
  suggested: { category: string; sub?: string }[];
  /** Why the first suggestion, when it's a guess for a transaction still to sort. */
  guess?: Guess;
  onLink: Props['onLink'];
  onShare: Props['onShare'];
  onRemove: () => void;
  /** Open the installment dialog for a purchase (by id). */
  onPlan: (purchaseId: string) => void;
  /** Make an installment purchase one purchase again. */
  onUnplan: (purchaseId: string) => void;
  /** True when this transaction is already linked/matched to a tracked recurring bill. */
  alreadyRecurring?: boolean;
  /** Open the "Make recurring bill" modal prefilled from this transaction or account transfer. */
  onMakeRecurring?: (t: TxView) => void;
  /** Open the "New category" dialog, prefilled with what was typed in the category search. */
  onNewCategory: (name: string) => void;
  /** This cycle's expenses, newest first: what an income can pay back. */
  expenses: TxView[];
  popover: Popover | null;
  setPopover: (kind: Popover | null) => void;
  /** Phones: category as plain text, the account only when it isn't the usual one, and tapping the row opens its menu. */
  compact?: boolean;
  usualAccount?: string;
  /** Show the date inline (e.g. when sorted by highest/lowest without day headers). */
  showDate?: boolean;
  /** A short message at the bottom of the screen (receipt saved, or why it wasn't). */
  onNotice: (text: string) => void;
};

function TxRow({ t, showDate, sameMerchant, suggested, guess, onRecat, onLink, onShare, onRemove, onPlan, onUnplan, alreadyRecurring, onMakeRecurring, onNewCategory, expenses, popover, setPopover, compact, usualAccount, onNotice }: RowProps) {
  const { installments, notes, setNote, receipts, attachReceipt, removeReceipt, txRows, cardStatements } = useData();
  const [moreCards, setMoreCards] = useState(false);
  /** The installment plan this row is (a purchase you split) or pays into (a monthly payment), from the one schedule. */
  const { views: plans, openSchedule, untrack } = usePlans();
  const receipt = receipts[receiptTxId(t)];
  const filePick = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const upload = async (file: File) => {
    setUploading(true);
    try {
      const f = await readReceipt(file);
      await attachReceipt(receiptTxId(t), { name: receiptName(t, f.ext), mime: f.mime, data: f.data });
      onNotice(`Receipt saved for ${tidyName(t.title)}`);
    } catch (e) {
      onNotice("Receipt not saved: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setUploading(false);
    }
  };
  const [viewing, setViewing] = useState(false);
  const viewReceipt = () => receipt && setViewing(true);
  const { full, settings, update } = useSettings();
  /** Card payments you marked by hand: which card this transfer paid, if any. */
  const markedCard = settings.ccPayments?.[t.id] ?? null;
  const cardChoices = knownCards(txRows, settings.cards, cardStatements);
  const cardGuess = guessCard(t.title, cardChoices);
  const cardOrder = cardGuess ? [cardGuess, ...cardChoices.filter(c => c !== cardGuess)] : cardChoices;
  // Cards not seen yet, for a payment to a card the app doesn't know (e.g. a new co-branded card).
  const otherCards = CARD_BANKS.map(cardName).filter(n => !cardChoices.includes(n));
  /** The importer already filed this as a card payment (then you can only change which card). */
  const importedAsCardPayment = txRows.find(r => r.id === t.id)?.category === CC_PAYMENT_CATEGORY;
  const setCardPayment = (card: string | null) => {
    const next = { ...(settings.ccPayments ?? {}) };
    if (card) next[t.id] = card;
    else delete next[t.id];
    update({ ccPayments: next });
    onNotice(card ? `Marked as a payment to ${card}: it settles that card's bill and isn't spending.` : 'Back to a regular transaction.');
  };
  const note = notes[t.id];
  const c = categoryByName(t.cat);
  const ic = iconChip(t.cat);
  const row = useRef<HTMLDivElement>(null);
  const linked = t.reimbursesId ? expenses.find(e => e.id === t.reimbursesId) : undefined;
  const canLink = t.isIncome && !t.isSalary;
  const isExpense = !t.isIncome && !t.isTransfer;
  const picking = popover === 'link';
  const setPicking = (on: boolean) => setPopover(on ? 'link' : null);

  // Close a popover on Escape or a click outside this row (which holds the toggles and the popovers).
  useEffect(() => {
    if (!popover) return;
    const onDown = (e: MouseEvent) => !row.current?.contains(e.target as Node) && setPopover(null);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPopover(null);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [popover, setPopover]);

  /** Where the money went from and to: the account for spending, the flow for a transfer, the source for income. */
  const fullWhere = t.isTransfer && !t.isCcPayment ? `${t.account}${t.toAccount ? ' → ' + t.toAccount : ''}` : t.type === 'expense' ? t.account : t.source;
  const where = compact && t.type === 'expense' && t.account === usualAccount ? '' : fullWhere;
  const paidBy = t.paidBackBy.join(', ');
  const shareNote = t.share != null ? `your share of ${full(t.amount)}` : '';
  const thePlan = planOf(plans, t.plan?.of ?? (t.isInstallment ? t.id : null));
  const amount: { text: string; ink: string; note?: string; noteInk?: string } = t.isIncome
    ? { text: '+ ' + full(t.amount), ink: t.reimbursesId ? C.textMuted : C.good }
    : t.isInstallment
      ? { text: full(t.amount), ink: C.textMuted, note: `in ${installments[t.id]?.amounts.length ?? '?'} payments`, noteInk: C.textMuted }
      : t.plan && thePlan
        ? { text: '- ' + full(t.amount), ink: C.text, note: `${t.plan.part === 'interest' ? 'Interest, ' : ''}${t.plan.month} of ${t.plan.months}, ${full(leftAfter(thePlan, t.date))} left`, noteInk: C.textMuted }
      : t.isTransfer
      ? { text: full(t.amount), ink: C.textMuted }
      : t.reimbursed && t.net === 0
        ? { text: full(0), ink: C.textMuted, note: 'paid back by ' + paidBy }
        : t.reimbursed
          ? { text: '- ' + full(t.net), ink: C.text, note: `${full(t.reimbursed)} paid back by ${paidBy}` }
          : t.share != null
            ? { text: t.net === 0 ? full(0) : '- ' + full(t.net), ink: t.net === 0 ? C.textMuted : C.text, note: shareNote }
            : { text: '- ' + full(t.amount), ink: C.text };
  /** Less-used actions, grouped neatly behind the row's ⋯ button. */
  /** The installment purchase this row belongs to: itself, or the purchase a monthly payment pays for. */
  const planId = t.plan?.of ?? (t.isInstallment ? t.id : null);
  const detected = !!planId?.startsWith('tracked:');
  type Item = [string, () => void];
  const everydayItems: Item[] = [
    [note ? 'Edit note' : 'Add note…', () => setPopover('note')],
    ...(receipt
      ? ([
          ['View receipt', viewReceipt],
          ['Replace receipt…', () => filePick.current?.click()],
          ['Remove receipt', () => (removeReceipt(receiptTxId(t)), onNotice("Receipt removed. It stays in Drive's trash for 30 days"))],
        ] as Item[])
      : [['Attach receipt…', () => filePick.current?.click()] as Item]),
    ...(isExpense && !t.plan ? [[t.share != null ? 'Edit my share' : 'My share…', () => setPopover('share')] as Item] : []),
    ...(canLink && !t.reimbursesId ? [['Paid back for…', () => setPicking(true)] as Item] : []),
  ];
  const planCardItems: Item[] = [
    ...(onMakeRecurring && !alreadyRecurring && !t.isIncome && !t.isCcPayment && !t.plan && !t.isInstallment
      ? [['Make recurring bill…', () => onMakeRecurring(t)] as Item]
      : []),
    // Installments: card purchases, and shopping paid any other way (paylater, store credit).
    ...(planId && detected
      ? ([
          ['Installment schedule', () => openSchedule(planId)],
          ['Not an installment', () => untrack(planId)],
        ] as Item[])
      : planId
        ? ([
            ['Installment schedule', () => openSchedule(planId)],
            ['Edit installment…', () => onPlan(planId)],
            ['Make it one purchase again', () => onUnplan(planId)],
          ] as Item[])
        : isExpense && (isCard(t.account) || t.cat === 'Shopping')
          ? [['Pay in installments…', () => onPlan(t.id)] as Item]
          : []),
    // A bank transfer that paid a credit card bill: pick the card (guessed from the bank in its name).
    ...(t.isCcPayment
      ? [['Change card…', () => setPopover('card')] as Item]
      : !t.isIncome && !isCard(t.account) && !t.plan && !t.isInstallment
        ? [['Paid a credit card…', () => setPopover('card')] as Item]
        : []),
    ...(markedCard ? [[importedAsCardPayment ? 'Use the detected card' : 'Not a card payment', () => setCardPayment(null)] as Item] : []),
  ];
  // A monthly payment is part of its plan; it's removed by making the purchase one purchase again.
  const destructiveItems: Item[] = t.plan ? [] : [['Remove transaction', onRemove]];
  const moreSections: Item[][] = [everydayItems, planCardItems, destructiveItems].filter(sec => sec.length > 0);

  return (
    <div
      ref={row}
      className={`${s.hoverRow} ${s.txRow}${compact ? ' ' + s.txRowCompact : ''}`}
      // Phones: tap anywhere that isn't a control to open the row's menu.
      onClick={e => compact && !(e.target as Element).closest('button, input, a, form, [role=dialog], [role=menu], [role=listbox]') && setPopover(popover === 'more' ? null : 'more')}
    >
      {compact && popover && <div className={s.sheetBackdrop} onClick={e => (e.stopPropagation(), setPopover(null))} aria-hidden="true" />}
      <span className={s.rowIcon}>
        <IconChip
          d={c ? c.icon : t.isCcPayment || t.isInstallment ? IC.card : t.isInvestment ? IC.trend : t.isSavings ? IC.piggy : t.isTransfer ? IC.transfer : IC.coins}
          bg={ic.bg}
          ink={ic.ink}
          size={compact ? 30 : 38}
          iconSize={compact ? 15 : 17}
        />
      </span>
      <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 3, flex: 1, minWidth: 0 }}>
        <span className={s.ellipsis} style={{ fontSize: compact ? 14 : 15, fontWeight: 600 }}>
          {tidyName(t.title)}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: compact ? 6 : 8, minWidth: 0, fontSize: compact ? 12.5 : 13, color: C.textMuted }}>
          {t.isCcPayment ? (
            <span className={`${s.ellipsis} ${s.txTransferLabel}`} style={{ maxWidth: '100%' }}>
              Transfer: {t.account} → {t.toAccount ?? 'card'}
            </span>
          ) : t.reimbursesId ? (
            <span className={s.paidChip}>
              <button type="button" className={s.paidChipLabel} aria-expanded={picking} onClick={() => setPicking(!picking)} title="Change the expense this pays back">
                Paid back: {linked?.title ?? 'an earlier expense'}
              </button>
              <button type="button" className={s.paidChipX} aria-label={`Unlink ${t.title}`} onClick={() => onLink(t.id, null)}>
                <Icon d={IC.close} size={12} />
              </button>
            </span>
          ) : t.isInstallment ? (
            <button type="button" className={s.txCatBtn} onClick={() => (thePlan ? openSchedule(t.id) : onPlan(t.id))} title="See the installment schedule">
              <span aria-hidden="true" style={{ flex: 'none', width: 7, height: 7, borderRadius: '50%', background: c?.color ?? C.textFaint }} />
              <span className={s.catPillText}>Installment, {thePlan ? planSummary(thePlan, full) : `${installments[t.id]?.amounts.length} months`}</span>
              <span className={s.txCatChev} aria-hidden="true">
                <Icon d={IC.chevDown} size={13} />
              </span>
            </button>
          ) : (
            <CategoryButton t={t} plain={compact} open={popover === 'cat'} onToggle={() => setPopover(popover === 'cat' ? null : 'cat')} />
          )}
          {/* Your note takes the account's place (the account moves under the time), so the row stays two lines. */}
          {note ? (
            <button type="button" className={s.txNote} onClick={() => setPopover('note')} title={`${note} (click to edit)`}>
              {note}
            </button>
          ) : (
            where && (
              <span className={s.ellipsis} style={{ flex: '1 1 0' }}>
                {where}
              </span>
            )
          )}
        </div>
        {popover === 'note' && (
          <NoteEditor
            t={t}
            note={note ?? ''}
            onClose={() => setPopover(null)}
            onSave={text => {
              setNote(t.id, text);
              setPopover(null);
            }}
          />
        )}
        {picking && (
          <Picker
            income={t}
            expenses={expenses}
            onClose={() => setPicking(false)}
            onPick={id => {
              onLink(t.id, id);
              setPicking(false);
            }}
          />
        )}
        {popover === 'cat' && (
          <CategoryMenu
            current={t.cat}
            currentSub={t.sub}
            merchant={merchantKey(t.title) ? tidyName(t.title) : undefined}
            others={sameMerchant}
            suggested={suggested}
            guess={guess}
            onClose={() => setPopover(null)}
            onPick={(cat, sub, all) => {
              if (cat !== t.cat || (sub ?? undefined) !== t.sub) onRecat(t, cat, sub, all);
              setPopover(null);
            }}
            onNew={onNewCategory}
          />
        )}
        {popover === 'card' && (
          <MoreMenu title="Which card did this pay?" onClose={() => (setPopover(null), setMoreCards(false))}>
            {cardChoices.length === 0 && (
              <span style={{ padding: '8px 14px', fontSize: 13, color: C.textMuted }}>No cards yet. Add one in Settings, under Connections.</span>
            )}
            {cardOrder.map(name => (
              <button
                key={name}
                type="button"
                role="menuitem"
                className={s.pickRow}
                style={{ fontSize: 14, fontWeight: 600, color: C.text }}
                onClick={() => {
                  setCardPayment(name);
                  setPopover(null);
                }}
              >
                <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, whiteSpace: 'nowrap' }}>
                  {name}
                  {name === t.toAccount && t.isCcPayment ? (
                    <span style={{ fontSize: 12, fontWeight: 500, color: C.textMuted }}>Current</span>
                  ) : name === cardGuess ? (
                    <span style={{ fontSize: 12, fontWeight: 500, color: C.textMuted }}>Matches the bank name</span>
                  ) : null}
                </span>
              </button>
            ))}
            {moreCards ? (
              otherCards.map(name => (
                <button
                  key={name}
                  type="button"
                  role="menuitem"
                  className={s.pickRow}
                  style={{ fontSize: 14, fontWeight: 600, color: C.text }}
                  onClick={() => {
                    setCardPayment(name);
                    setPopover(null);
                    setMoreCards(false);
                  }}
                >
                  {name}
                </button>
              ))
            ) : (
              <button type="button" role="menuitem" className={s.pickRow} style={{ fontSize: 14, fontWeight: 500, color: C.textMuted }} onClick={() => setMoreCards(true)}>
                Another card…
              </button>
            )}
          </MoreMenu>
        )}
        {popover === 'share' && (
          <ShareEditor
            t={t}
            onClose={() => setPopover(null)}
            onSave={ratio => {
              onShare(t.id, ratio);
              setPopover(null);
            }}
          />
        )}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3, flex: 'none', maxWidth: compact ? '42%' : undefined }}>
        <span className={s.txAmt} style={{ color: amount.ink }}>{amount.text}</span>
        {amount.note && (
          <span
            className={`${s.txTime}${compact ? ' ' + s.ellipsis : ''}`}
            style={{ fontSize: compact ? 12 : 13, fontWeight: 600, color: amount.noteInk ?? C.good, maxWidth: '100%', textAlign: 'right' }}
            title={amount.note}
          >
            {amount.note}
          </span>
        )}
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: compact ? 11.5 : 13, color: C.textMuted, maxWidth: '100%' }}>
          {uploading ? (
            'Uploading…'
          ) : receipt ? (
            <button type="button" className={s.receiptBtn} onClick={viewReceipt} aria-label={`View receipt for ${t.title}`} title={receipt.name}>
              <Icon d={IC.clip} size={13} />
            </button>
          ) : null}
          {viewing && receipt ? (
            <ReceiptPreview txId={receiptTxId(t)} receipt={receipt} title={`${tidyName(t.title)}, ${dayMonth(t.date)}`} onClose={() => setViewing(false)} />
          ) : null}
          <span className={`${s.ellipsis} ${s.txTime}`}>
            {showDate ? (compact ? dayMonth(t.date) : `${dayMonth(t.date)}, ${t.time}`) : t.time}
            {!compact && note && where ? `, ${where}` : ''}
          </span>
        </span>
        <input
          ref={filePick}
          type="file"
          accept="image/*,application/pdf"
          hidden
          onChange={e => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void upload(f);
          }}
        />
      </div>
      {(!compact || popover === 'more') && (
        <div style={{ position: 'relative', flex: 'none' }}>
          {!compact && (
            <button
              type="button"
              className={s.rowMore}
              aria-haspopup="menu"
              aria-expanded={popover === 'more'}
              aria-label={`More for ${t.title}`}
              onClick={() => setPopover(popover === 'more' ? null : 'more')}
            >
              <Icon d={IC.more} size={18} strokeWidth={3} />
            </button>
          )}
          {popover === 'more' && (
          <MoreMenu title={showDate ? `${tidyName(t.title)} — ${dayMonth(t.date)}, ${t.time}` : tidyName(t.title)} onClose={() => setPopover(null)}>
            {moreSections.map((items, idx) => (
              <div key={idx}>
                {idx > 0 && <div className={s.txMenuDivider} role="separator" />}
                {items.map(([label, run]) => (
                  <button
                    key={label}
                    type="button"
                    role="menuitem"
                    className={s.pickRow}
                    onClick={() => {
                      setPopover(null);
                      run();
                    }}
                    style={{ fontSize: 14, fontWeight: 600, color: label.startsWith('Remove') ? C.redInk : C.text }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ))}
          </MoreMenu>
        )}
        </div>
      )}
    </div>
  );
}

/** The row's ⋯ menu. */
function MoreMenu({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const flip = useFlipUp<HTMLDivElement>({ left: 'auto', right: 0, width: 210 });
  const swipe = useSwipeDown(onClose);
  return (
    <div ref={flip.ref} className={`${s.picker} ${s.rowSheet}`} role="menu" style={{ ...flip.style, ...swipe.style }} {...swipe.handlers}>
      <div className={s.sheetGrab} aria-hidden="true" />
      <div className={s.sheetHeadMobile}>
        <span className={`${s.mxPopTitle} ${s.ellipsis}`}>{title}</span>
        <button type="button" className={s.iconBtnSm} aria-label="Close menu" onClick={onClose}>
          <Icon d={IC.close} size={16} />
        </button>
      </div>
      {children}
    </div>
  );
}

/** Popover listing this cycle's expenses; the one with the same amount as the income is suggested first. */
function Picker({ income, expenses, onPick, onClose }: { income: TxView; expenses: TxView[]; onPick: (expenseId: string) => void; onClose: () => void }) {
  const { full } = useSettings();
  const phone = useIsPhone();
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const suggested = needle ? undefined : expenses.find(e => e.amount === income.amount);
  const flip = useFlipUp<HTMLDivElement>();
  const swipe = useSwipeDown(onClose);
  const list = needle
    ? expenses.filter(e => `${e.title} ${e.cat} ${e.source}`.toLowerCase().includes(needle))
    : (suggested ? [suggested, ...expenses.filter(e => e !== suggested)] : expenses).slice(0, 5);
  return (
    <div ref={flip.ref} className={`${s.picker} ${s.rowSheet}`} style={{ ...flip.style, ...swipe.style }} {...swipe.handlers} role="dialog" aria-label={`Expense paid back by ${income.title}`}>
      <div className={s.sheetGrab} aria-hidden="true" />
      <div className={s.sheetHeadMobile}>
        <span className={s.mxPopTitle}>Paid back for</span>
        <button type="button" className={s.iconBtnSm} aria-label="Close" onClick={onClose}>
          <Icon d={IC.close} size={16} />
        </button>
      </div>
      <label className={s.pickSearch}>
        <Icon d={IC.search} size={15} color={C.textMuted} />
        <input autoFocus={!phone} value={q} onChange={e => setQ(e.target.value)} placeholder="Search the expense this pays back" aria-label="Search the expense this pays back" />
      </label>
      <div className={s.pickList} style={{ maxHeight: needle ? 300 : undefined }}>
        {list.length === 0 && <div style={{ padding: '10px', fontSize: 13, color: C.textMuted }}>No expenses match.</div>}
        {list.map(e => (
          <button key={e.id} type="button" className={s.pickRow + (e.id === income.reimbursesId ? ' ' + s.pickRowOn : '')} onClick={() => onPick(e.id)}>
            <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, marginRight: 'auto' }}>
              {e === suggested && <span className={s.pickSuggest}>Suggested: same amount</span>}
              <span style={{ fontSize: 14, fontWeight: 600, color: C.text }}>{e.title}</span>
              <span style={{ fontSize: 13, color: C.textMuted }}>
                {dayMonth(e.date)}, {e.cat}
              </span>
            </span>
            <span style={{ fontSize: 13, fontWeight: 600, color: C.textMuted, whiteSpace: 'nowrap' }}>{full(e.amount)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Your own remark on a transaction: what it was for, the occasion. Saving it empty removes it. */
function NoteEditor({ t, note, onSave, onClose }: { t: TxView; note: string; onSave: (note: string) => void; onClose: () => void }) {
  const [text, setText] = useState(note);
  const flip = useFlipUp<HTMLFormElement>({ padding: 12, gap: 10 });
  const swipe = useSwipeDown(onClose);
  return (
    <form
      ref={flip.ref}
      className={`${s.picker} ${s.rowSheet}`}
      role="dialog"
      aria-label={`Note on ${t.title}`}
      onSubmit={e => {
        e.preventDefault();
        onSave(text);
      }}
      style={{ ...flip.style, ...swipe.style }}
      {...swipe.handlers}
    >
      <div className={s.sheetGrab} aria-hidden="true" />
      <div className={s.sheetHeadMobile}>
        <span className={s.mxPopTitle}>Note</span>
        <button type="button" className={s.iconBtnSm} aria-label="Close note" onClick={onClose}>
          <Icon d={IC.close} size={16} />
        </button>
      </div>
      <span style={{ fontSize: 13, color: C.textMuted }}>What was it for? It shows under the name, and search finds it.</span>
      <input
        autoFocus
        className={s.input}
        maxLength={200}
        value={text}
        onChange={e => setText(e.target.value)}
        placeholder="e.g. Mum's birthday dinner"
        aria-label="Note"
      />
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        {note && (
          <button type="button" className={s.textBtnSm} onClick={() => onSave('')} style={{ marginRight: 'auto', color: C.redInk }}>
            Remove note
          </button>
        )}
        <button type="submit" className={s.btnPrimarySm} disabled={text.trim() === note}>
          Save
        </button>
      </div>
    </form>
  );
}

/** Set the part of an expense that's yours, for a shared payment nobody has transferred back yet. */
function ShareEditor({ t, onSave, onClose }: { t: TxView; onSave: (ratio: number | null) => void; onClose: () => void }) {
  const { full, settings } = useSettings();
  const fmt = (v: number) => (settings.currency === 'IDR' ? Math.round(v).toLocaleString('id-ID') : String(Math.round(v * 100) / 100));
  const [text, setText] = useState(fmt(t.share ?? t.amount));
  const value = settings.currency === 'IDR' ? Number(text.replace(/\D/g, '')) : Number(text.replace(/[^\d.]/g, ''));
  const valid = text.trim() !== '' && Number.isFinite(value) && value >= 0 && value <= t.amount;
  const save = () => valid && onSave(value >= t.amount ? null : value / t.amount);
  const flip = useFlipUp<HTMLFormElement>({ padding: 12, gap: 10 });
  const swipe = useSwipeDown(onClose);
  return (
    <form
      ref={flip.ref}
      className={`${s.picker} ${s.rowSheet}`}
      role="dialog"
      aria-label={`Your share of ${t.title}`}
      onSubmit={e => {
        e.preventDefault();
        save();
      }}
      style={{ ...flip.style, ...swipe.style }}
      {...swipe.handlers}
    >
      <div className={s.sheetGrab} aria-hidden="true" />
      <div className={s.sheetHeadMobile}>
        <span className={s.mxPopTitle}>My share</span>
        <button type="button" className={s.iconBtnSm} aria-label="Close" onClick={onClose}>
          <Icon d={IC.close} size={16} />
        </button>
      </div>
      <span style={{ fontSize: 13, color: C.textMuted }}>
        You paid {full(t.amount)}. How much of it was yours? Only your share counts as spending.
      </span>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {[
          ['Half', 1 / 2],
          ['A third', 1 / 3],
          ['A quarter', 1 / 4],
        ].map(([label, f]) => (
          <button key={label} type="button" className={s.splitBtn} onClick={() => setText(fmt(t.amount * (f as number)))}>
            {label}
          </button>
        ))}
      </div>
      <label className={s.pickSearch}>
        <span style={{ fontSize: 13, fontWeight: 600, color: C.textMuted }}>My share</span>
        <input autoFocus inputMode="decimal" value={text} onChange={e => setText(e.target.value)} aria-label="My share" aria-invalid={!valid} />
      </label>
      {!valid && <span style={{ fontSize: 13, fontWeight: 600, color: C.redInk }}>Enter an amount from 0 to {full(t.amount)}.</span>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        {t.share != null && (
          <button type="button" className={s.textBtnSm} onClick={() => onSave(null)} style={{ marginRight: 'auto' }}>
            Count the full amount
          </button>
        )}
        <button type="submit" className={s.btnPrimarySm} disabled={!valid}>
          Save
        </button>
      </div>
    </form>
  );
}

/** Quiet clickable category trigger on a row: colour dot, label, and subtle hover chevron. Opens the searchable menu. */
function CategoryButton({ t, open, onToggle, plain }: { t: TxView; open: boolean; onToggle: () => void; plain?: boolean }) {
  const c = categoryByName(t.cat);
  return (
    <button
      type="button"
      className={plain ? s.catText : s.txCatBtn}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-label={`Category for ${t.title}: ${catFilter(t.cat, t.sub)}`}
      title={t.edited ? `Changed from ${categoryLabel(t.category)}. Click to change` : 'Change category'}
      onClick={onToggle}
    >
      <span aria-hidden="true" style={{ flex: 'none', width: 7, height: 7, borderRadius: '50%', background: c?.color ?? C.textFaint, marginRight: plain ? 6 : 0 }} />
      <span className={s.catPillText}>
        {t.cat}
        {t.sub && <span style={{ color: C.textMuted }}> › {t.sub}</span>}
      </span>
      {!plain && (
        <span className={s.txCatChev} aria-hidden="true" style={{ transform: open ? 'rotate(180deg)' : undefined }}>
          <Icon d={IC.chevDown} size={13} />
        </span>
      )}
    </button>
  );
}

type MenuItem = { key: string; label: string; value?: string; sub?: string; icon?: string; tint?: string; ink?: string; group: 'spend' | 'sub' | 'other' | 'new' };

/**
 * Searchable category list: budget categories (each with its sub-categories indented under it), then
 * "Not spending", then "New category". Arrow keys + Enter work.
 */
function CategoryMenu({
  current,
  currentSub,
  onPick,
  onNew,
  onClose,
  merchant,
  others = 0,
  suggested = [],
  guess,
}: {
  current: string;
  currentSub?: string;
  onPick: (cat: string, sub: string | null, all: boolean) => void;
  onNew: (name: string) => void;
  onClose: () => void;
  /** The row's merchant; without one, only this row can change. */
  merchant?: string;
  /** Other transactions from it. */
  others?: number;
  /** Shown first, as one-tap chips. */
  suggested?: { category: string; sub?: string }[];
  guess?: Guess;
}) {
  const { settings } = useSettings();
  const phone = useIsPhone();
  /** Apply to this row only, or to every transaction from the merchant (and future ones). Remembered between picks. */
  const [all, pickScope] = useApplyAll();
  const [q, setQ] = useState('');
  /** The highlighted row; until you move, the current category (or sub-category), so Enter right away keeps it. */
  const [active, setActive] = useState(-1);
  const listRef = useRef<HTMLDivElement>(null);
  const flip = useFlipUp<HTMLDivElement>({ width: 'min(300px, 100vw - 48px)' });
  const swipe = useSwipeDown(onClose);
  const needle = q.trim().toLowerCase();
  const match = (label: string) => !needle || label.toLowerCase().includes(needle);
  const items: MenuItem[] = [
    // A to Z, so a category is where you expect it; sub-categories A to Z under each.
    // Installments isn't offered: payments count in their own category (see lib/installments).
    ...CATEGORIES.filter(c => !c.auto).sort((a, b) => a.name.localeCompare(b.name)).flatMap(c => {
      const subs = [...(settings.subcategories[c.name] ?? [])].sort((a, b) => a.localeCompare(b));
      // A category shows when it or one of its sub-categories matches; then all its sub-categories that match too.
      const own = match(c.name);
      const shown = subs.filter(x => own || match(x));
      if (!own && !shown.length) return [];
      return [
        { key: c.name, label: c.name, value: c.name, icon: c.icon, tint: c.tint, ink: c.color, group: 'spend' as const },
        ...shown.map(x => ({ key: c.name + '›' + x, label: x, value: c.name, sub: x, group: 'sub' as const })),
      ];
    }),
    ...OTHER_CATEGORIES.map(o => ({ o, label: categoryLabel(o) }))
      .filter(x => match(x.label))
      .map(x => ({ key: x.o, label: x.label, value: x.o, icon: x.o === 'Transfer' ? IC.transfer : x.o === 'Savings' ? IC.piggy : x.o === 'Investment' ? IC.trend : IC.coins, group: 'other' as const })),
  ];
  const exact = items.some(i => i.label.toLowerCase() === needle || i.value?.toLowerCase() === needle);
  items.push({ key: '+new', label: needle && !exact ? `Create “${q.trim()}”` : 'New category…', group: 'new' });
  const isCurrent = (i: MenuItem) => i.value === current && (i.sub ?? undefined) === (currentSub ?? undefined);
  const at = active >= 0 ? Math.min(active, items.length - 1) : Math.max(0, items.findIndex(isCurrent));

  const choose = (i: MenuItem) => (i.group === 'new' ? onNew(exact ? '' : q.trim()) : i.value && onPick(i.value, i.sub ?? null, !!merchant && all));
  // Open on the current one, wherever it is in the list.
  useEffect(() => {
    // Scroll the list only (scrollIntoView would move the page too).
    const list = listRef.current;
    const el = list?.querySelectorAll('[role=option]')[at];
    if (list && el) list.scrollTop += el.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight / 2 + 18;
    // Only on opening.
  }, []);
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = (at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
      setActive(next);
      listRef.current?.querySelectorAll('[role=option]')[next]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(items[at]);
    }
  };

  return (
    <div ref={flip.ref} className={`${s.picker} ${s.rowSheet}`} style={{ ...flip.style, ...swipe.style }} {...swipe.handlers}>
      <div className={s.sheetGrab} aria-hidden="true" />
      <div className={s.sheetHeadMobile}>
        <span className={s.mxPopTitle}>Choose category</span>
        <button type="button" className={s.iconBtnSm} aria-label="Close categories" onClick={onClose}>
          <Icon d={IC.close} size={16} />
        </button>
      </div>
      <label className={s.pickSearch}>
        <Icon d={IC.search} size={15} color={C.textMuted} />
        <input
          autoFocus={!phone}
          value={q}
          onChange={e => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKey}
          placeholder="Search or create a category"
          aria-label="Search categories"
          role="combobox"
          aria-expanded="true"
          aria-controls="cat-menu"
          aria-activedescendant={'cat-opt-' + at}
        />
      </label>
      {merchant && (
        <div className={s.recatScope}>
          <span>Apply to</span>
          <div className={s.segment} role="group" aria-label="Apply to">
            <button type="button" aria-pressed={!all} onMouseDown={e => e.preventDefault()} onClick={() => pickScope(false)}>
              This one
            </button>
            <button type="button" aria-pressed={all} onMouseDown={e => e.preventDefault()} onClick={() => pickScope(true)} title={`Every ${merchant} transaction, and future ones`}>
              All {merchant}
              {others > 0 ? ` (${others + 1})` : ''}
            </button>
          </div>
        </div>
      )}
      {suggested.length > 0 && !needle && (
        <div className={s.menuSuggest}>
          <span>
            <Icon d={IC.sparkle} size={12} /> Suggested
          </span>
          <div className={s.tplGrid}>
            {suggested.map(o => (
              <button
                key={o.category + (o.sub ?? '')}
                type="button"
                className={s.tplOpt}
                onMouseDown={e => e.preventDefault()}
                onClick={() => onPick(o.category, o.sub ?? null, !!merchant && all)}
              >
                {categoryLabel(o.category)}
                {o.sub ? ' › ' + o.sub : ''}
              </button>
            ))}
          </div>
          {guess && <span className={s.menuSuggestWhy}>{guess.why}</span>}
        </div>
      )}
      <div ref={listRef} id="cat-menu" role="listbox" aria-label="Categories" className={s.pickList} style={{ maxHeight: 320 }}>
        {items.map((i, n) => (
          <div key={i.key}>
            {i.group === 'other' && items[n - 1]?.group !== 'other' && <div className={s.menuGroup}>Not spending</div>}
            {i.group === 'new' && n > 0 && <div style={{ borderTop: `1px solid ${C.divider}`, margin: '6px 0' }} />}
            {i.group === 'new' && n === 0 && <div style={{ padding: '6px 10px', fontSize: 13, color: C.textMuted }}>No categories match.</div>}
            <div
              id={'cat-opt-' + n}
              role="option"
              aria-selected={isCurrent(i)}
              className={s.pickRow + (n === at ? ' ' + s.pickRowActive : '') + (isCurrent(i) ? ' ' + s.pickRowOn : '')}
              onMouseEnter={() => setActive(n)}
              onMouseDown={e => e.preventDefault()}
              onClick={() => choose(i)}
              // Sub-categories sit indented under their category, without an icon of their own.
              style={i.group === 'sub' ? { paddingLeft: 48, minHeight: 36 } : undefined}
            >
              {i.group === 'sub' ? null : i.group === 'new' ? (
                <span className={s.menuIcon} style={{ background: C.accentTint, color: C.clayInk }}>
                  <Icon d={IC.plus} size={14} />
                </span>
              ) : (
                <span className={s.menuIcon} style={{ background: i.tint ?? C.divider, color: i.ink ?? C.textSoft }}>
                  <Icon d={i.icon ?? IC.coins} size={14} />
                </span>
              )}
              <span
                style={{
                  marginRight: 'auto',
                  fontSize: i.group === 'sub' ? 13 : 14,
                  fontWeight: i.group === 'new' ? 700 : i.group === 'sub' ? 500 : 600,
                  color: i.group === 'new' ? C.accent600 : i.group === 'sub' ? C.textSoft : C.text,
                }}
              >
                {i.label}
              </span>
              {isCurrent(i) && <Icon d="M20 6 9 17l-5-5" size={16} color={C.accent600} />}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}


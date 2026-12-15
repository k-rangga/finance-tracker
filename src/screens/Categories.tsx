import { useEffect, useState } from 'react';
import s from '../styles/ui.module.css';
import { FoundInstallments } from '../components/Plans';
import { BillItem, BudgetCard, InstallmentsGroup, SubscriptionBillRow, useInstallmentTotals } from './categoryCards';
import { Toast } from '../components/ui';
import { Select } from '../components/Select';
import { Celebrate } from '../components/Delight';
import { IC, Icon } from '../components/Icon';
import { categoryStatus, type Budget, type CatView, type TxView } from '../lib/budget';
import type { Cycle } from '../lib/cycle';
import { sum, toISO } from '../lib/format';
import { useSettings } from '../lib/settings';
import { useIsPhone } from '../lib/media';
import { C } from '../lib/tokens';
import { useSetLimits } from '../lib/limits';
import { fixedBillCategoryLimits, isTransferBillCategory, type FixedBillStatus } from '../lib/fixedBills';
import type { SubBill } from '../lib/billsList';
import type { Transaction } from '../data/transactions';
import {
  ChallengeBox,
  challengeState,
  startChallenge,
  Summary,
} from './categoriesExtras';
import { FixedBillsList, type FixedBillFilter } from './FixedBills';

type Mode = 'cycle' | 'week';
type CatSection = 'everyday' | 'bills';
type CatFilter = 'all' | 'watch' | 'untouched' | 'challenges';
type CatSort = 'attention' | 'spent' | 'room';

type Props = {
  cycle: Cycle;
  budget: Budget;
  /** Every transaction, for streaks across cycles and no-spend challenges. */
  allTxs: TxView[];
  /** Every raw transaction, for suggesting recurring fixed bills. */
  allRaw: Transaction[];
  /** Individual fixed bills with verification statuses for this cycle. */
  fixedBillStatuses: FixedBillStatus[];
  /** Subscriptions billed in a fixed category, as rows of the Bills list. */
  subBills: SubBill[];
  catOf: (t: Transaction) => string;
  open: string | null;
  setOpen: (n: string | null) => void;
  onShowTransactions: (cat: string, extra?: { q?: string; date?: string }) => void;
  /** Open the edit dialog for a category (built-in: limit and colour only). */
  onEditCategory: (name: string) => void;
  onNewCategory: () => void;
  /** Open Ask Maxie with a category-focused question. */
  onAskMaxie?: (ask?: string) => void;
};

type Row = ReturnType<ReturnType<typeof makeView>>;

/** Gmail import puts what it can't place here: the transactions to sort. */
const UNSORTED = 'Buffer';

/** This period's numbers for one category: spent, the same span last time, its limit, status and transactions. */
const makeView = (mode: Mode, wi: number, warnAt: number, txs: TxView[]) => (c: CatView) => {
  const isCycle = mode === 'cycle';
  const cur = isCycle ? c.spent : c.cur[wi];
  const last = isCycle ? c.lastSameDays : wi > 0 ? c.cur[wi - 1] : c.prev[3];
  // An everyday category's plan for spending is what's left once its bills still due are set aside (an
  // installment due on the 21st, a subscription charged here), so "left" here matches the cycle's "left".
  const heldAll = c.type === 'variable' ? c.due : 0;
  const held = isCycle ? heldAll : heldAll / 4;
  const lim = Math.max(0, (isCycle ? c.limit : c.limit / 4) - held);
  const used = lim ? (cur / lim) * 100 : 0;
  const st = isCycle ? c.status : categoryStatus(used, c, warnAt);
  const mine = txs.filter(t => t.cat === c.name && !t.isIncome && !t.isTransfer && (isCycle || t.week === wi));
  return { c, cur, last, lim, held, used, st, mine, scale: Math.max(lim, cur, 1) };
};

export function Categories({ cycle, budget, allTxs, allRaw, fixedBillStatuses, subBills, catOf, open, setOpen, onShowTransactions, onEditCategory, onNewCategory, onAskMaxie }: Props) {
  const { settings, update, full, short, ofIncome } = useSettings();
  const phone = useIsPhone();
  const fit = phone ? short : full;
  const setLimits = useSetLimits();
  const [mode, setMode] = useState<Mode>('cycle');
  const [section, setSection] = useState<CatSection>(() =>
    open && budget.cats.find(c => c.name === open)?.type === 'fixed' ? 'bills' : 'everyday',
  );
  const [filter, setFilter] = useState<CatFilter>('all');
  const [sort, setSort] = useState<CatSort>('attention');
  const [showUnused, setShowUnused] = useState(false);
  /** The last limit or bill change, with a way to take it back, for a few seconds. */
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const [rebalanced, setRebalanced] = useState<string[]>([]);
  const wi = cycle.weekIdx;

  useEffect(() => {
    if (!open) return;
    const target = budget.cats.find(c => c.name === open);
    if (target?.type === 'fixed') {
      setMode('cycle');
      setSection('bills');
    } else if (target) {
      setSection('everyday');
      if (target.spent === 0 && target.status.key === 'ok') setShowUnused(true);
    }
    requestAnimationFrame(() => document.getElementById('cat-' + open)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }, [open, budget.cats]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (rebalanced.length === 0) return;
    const timer = setTimeout(() => setRebalanced([]), 1500);
    return () => clearTimeout(timer);
  }, [rebalanced]);

  const view = makeView(mode, wi, settings.warnAt, budget.txs);
  const sorter = (a: Row, b: Row) => {
    if (sort === 'spent') return b.cur - a.cur || b.used - a.used || a.c.name.localeCompare(b.c.name);
    if (sort === 'room') return b.lim - b.cur - (a.lim - a.cur) || a.c.name.localeCompare(b.c.name);
    return a.st.rank - b.st.rank || b.used - a.used || b.cur - a.cur || a.c.name.localeCompare(b.c.name);
  };
  const variable = budget.cats.filter(c => c.type === 'variable').map(view).sort(sorter);
  const usedAll = variable.filter(r => r.cur > 0 || r.st.key !== 'ok');
  const unused = variable.filter(r => !usedAll.includes(r));
  const fixedAll = mode === 'cycle' ? budget.cats.filter(c => c.type === 'fixed').map(view) : [];
  /**
   * The Bills list shows each tracked fixed bill and each subscription on its own row; a fixed category's own row
   * is whatever's left of it beyond those (rent with no tracked bill, a % plan for utilities), so nothing shows twice.
   */
  const trackedAmt = fixedBillCategoryLimits(fixedBillStatuses);
  const trackedTxIds = new Set(fixedBillStatuses.flatMap(x => (x.matchedTx ? [x.matchedTx.id] : [])));
  const fixed = fixedAll
    .filter(r => !r.c.auto)
    .flatMap(r => {
      const subs = subBills.filter(x => x.category === r.c.name);
      const subTxIds = new Set(subs.flatMap(x => x.chargeIds));
      const mine = r.mine.filter(t => !trackedTxIds.has(t.id) && !subTxIds.has(t.id));
      const cur = sum(mine.map(t => t.net));
      const due = budget.bills.filter(b => b.category === r.c.name && b.source !== 'Fixed bill' && b.source !== 'Subscription');
      const lim = Math.max(0, r.lim - (trackedAmt[r.c.name] ?? 0) - sum(subs.map(x => x.amount)));
      // Only a category with nothing else in it can have its plan edited here (otherwise the plan follows its bills).
      const pure = !trackedAmt[r.c.name] && !subs.length;
      if (lim < 1 && cur < 1 && !due.length) return [];
      return [{ ...r, lim, cur, mine, due, pure }];
    });
  /** A fixed bill's monthly amount, as its limit (% of income); 0 hides it again. */
  const setAmount = (name: string, amount: number, before: number) => {
    setLimits({ [name]: settings.income > 0 ? (amount / settings.income) * 100 : 0 });
    setToast({
      text: amount > 0 ? `${name}: ${full(amount)} a month` : `${name} removed from fixed bills`,
      undo: () => setLimits({ [name]: settings.income > 0 ? (before / settings.income) * 100 : 0 }),
    });
  };
  const varSpent = sum(variable.map(r => r.cur));
  const varLimit = sum(variable.map(r => r.lim));

  /** Where spending should be by today, as a share of a limit: days gone in the cycle, or in the week. */
  const todayFrac = mode === 'cycle' ? cycle.dayN / cycle.cycleDays : Math.min(1, (cycle.dayIdx - wi * 7 + 1) / 7);
  const challenges = settings.challenges ?? [];
  const challengeOf = (r: Row) => {
    const ch = challenges.find(x => x.category === r.c.name);
    return ch ? challengeState(ch, allTxs, cycle.today, { cycleSpent: r.cur, cycleDaysLeft: cycle.daysLeft }) : null;
  };
  const activeChallenges = challenges
    .map(ch => {
      const r = variable.find(v => v.c.name === ch.category);
      return {
        ch,
        st: challengeState(ch, allTxs, cycle.today, { cycleSpent: r?.cur, cycleDaysLeft: cycle.daysLeft }),
      };
    })
    .filter(x => x.st.key === 'running' || x.st.key === 'done');
  const setChallenge = (name: string, opts: { days?: number; kind?: 'nospend' | 'beat_last'; target?: number } | null) => {
    update({
      challenges: [
        ...challenges.filter(x => x.category !== name),
        ...(opts ? [startChallenge(name, cycle.today, opts)] : []),
      ],
    });
    if (opts) {
      const label =
        opts.kind === 'beat_last'
          ? `Beat-last-cycle quest started for ${name} — let's finish lighter!`
          : opts.days === 3
            ? `3-day mini reset started for ${name} — you've got this!`
            : `7-day no-spend week started for ${name} — you've got this!`;
      setToast({ text: label });
    }
  };

  /** Move part of one variable category's limit to another; the total stays the same. */
  const move = (from: string, to: string, amount: number) => {
    const f = budget.cats.find(c => c.name === from)!;
    const t = budget.cats.find(c => c.name === to)!;
    const pct = amount / ofIncome(1);
    setLimits({ [to]: t.limitPct + pct, [from]: Math.max(0, f.limitPct - pct) });
    setRebalanced([from, to]);
    setToast({
      text: `Poured ${short(amount)} from ${from} into ${to} — total plan stays balanced.`,
      undo: () => setLimits({ [to]: t.limitPct, [from]: f.limitPct }),
    });
  };
  /** Nudge a variable category's monthly limit up or down by a fixed currency step, with Undo. */
  const nudgeLimit = (name: string, delta: number) => {
    const c = budget.cats.find(x => x.name === name);
    const onePct = ofIncome(1);
    if (!c || !(onePct > 0)) return;
    const beforePct = c.limitPct;
    const nextPct = Math.max(0, beforePct + delta / onePct);
    const nextAmt = Math.max(0, c.limit + delta);
    setLimits({ [name]: nextPct });
    setToast({
      text: `${name} limit updated to ${full(nextAmt)}`,
      undo: () => setLimits({ [name]: beforePct }),
    });
  };
  const donorsFor = (name: string) =>
    variable
      .filter(x => x.c.name !== name && x.lim - x.cur > 0)
      .map(x => ({ name: x.c.name, room: x.lim - x.cur, spent: x.cur, limit: x.lim }))
      .sort((a, b) => b.room - a.room);
  const shareTargetsFor = (name: string) =>
    variable
      .filter(x => x.c.name !== name && x.c.name !== UNSORTED)
      .map(x => ({ name: x.c.name, room: Math.max(0, x.lim - x.cur), over: Math.max(0, x.cur - x.lim) }))
      .sort((a, b) => b.over - a.over || a.room - b.room);

  const watchRows = variable.filter(r => r.st.key !== 'ok');
  const questRows = mode === 'cycle' ? variable.filter(r => !!challengeOf(r)) : [];
  const watchCount = watchRows.length;
  const effectiveFilter: CatFilter =
    (filter === 'watch' && watchCount === 0) ||
    (filter === 'challenges' && questRows.length === 0) ||
    (filter === 'untouched' && unused.length === 0)
      ? 'all'
      : filter;
  const filteredUsed =
    effectiveFilter === 'watch'
      ? watchRows
      : effectiveFilter === 'untouched'
        ? unused
        : effectiveFilter === 'challenges'
          ? questRows
          : usedAll;

  // Fixed bills you ticked off by hand this cycle.
  const cycleKey = toISO(cycle.start);
  const marked = new Set((settings.paidBills ?? []).filter(k => k.startsWith(cycleKey + '|')).map(k => k.slice(cycleKey.length + 1)));
  const toggleMarked = (name: string) => {
    const wasMarked = marked.has(name);
    const key = cycleKey + '|' + name;
    const kept = (settings.paidBills ?? []).filter(k => k.startsWith(cycleKey + '|') && k !== key);
    update({ paidBills: wasMarked ? kept : [...kept, key] });
    if (!wasMarked) setToast({ text: `${name} ticked off — one less thing on your mind.` });
  };
  const isPaid = (r: Row) => r.cur > 0 || marked.has(r.c.name);

  const toggle = (name: string) => setOpen(open === name ? null : name);

  /** An everyday category row inside the unified flat list. */
  const card = (r: Row) => {
    const ch = challengeOf(r);
    return (
      <BudgetCard
        key={r.c.name}
        r={r}
        cycle={cycle}
        open={open === r.c.name}
        onToggle={() => toggle(r.c.name)}
        challenge={ch}
        justRebalanced={rebalanced.includes(r.c.name)}
        todayFrac={todayFrac}
        donors={mode === 'cycle' && r.c.type === 'variable' ? donorsFor(r.c.name) : []}
        shareTargets={mode === 'cycle' && r.c.type === 'variable' ? shareTargetsFor(r.c.name) : []}
        onMove={(from, amount) => move(from, r.c.name, amount)}
        onShareRoom={mode === 'cycle' && r.c.type === 'variable' ? (to, amount) => move(r.c.name, to, amount) : undefined}
        onNudgeLimit={mode === 'cycle' && r.c.type === 'variable' ? delta => nudgeLimit(r.c.name, delta) : undefined}
        onShowTransactions={onShowTransactions}
        onEditCategory={onEditCategory}
        extra={
          r.c.name === UNSORTED && r.mine.length > 0 ? (
            <button type="button" className={s.btnOutlineSm} style={{ alignSelf: 'flex-start' }} onClick={() => onShowTransactions(r.c.name)}>
              Sort {r.mine.length} {r.mine.length === 1 ? 'transaction' : 'transactions'}
            </button>
          ) : r.c.name === UNSORTED && r.mine.length === 0 ? (
            <span style={{ fontSize: 13, color: C.good, fontWeight: 500 }}>Buffer zero — every receipt is sorted.</span>
          ) : undefined
        }
        questNode={
          mode === 'cycle' && r.c.type === 'variable' && r.c.name !== UNSORTED ? (
            <div style={{ alignSelf: 'flex-start' }}>
              <ChallengeBox
                name={r.c.name}
                state={ch}
                lastSpent={r.last}
                onStart={opts => setChallenge(r.c.name, opts ?? {})}
                onClear={() => setChallenge(r.c.name, null)}
              />
            </div>
          ) : undefined
        }
      />
    );
  };
  const inst = useInstallmentTotals(cycle);
  const [instOpen, setInstOpen] = useState(false);
  const [billFilter, setBillFilter] = useState<FixedBillFilter>('all');
  const [addingBill, setAddingBill] = useState(false);
  const [trackTx, setTrackTx] = useState<TxView | null>(null);

  const spendingIndiv = fixedBillStatuses.filter(x => !isTransferBillCategory(x.bill.category));
  const transferIndiv = fixedBillStatuses.filter(x => isTransferBillCategory(x.bill.category));
  const activeSpending = spendingIndiv.filter(x => x.status !== 'inactive' && x.status !== 'skipped');
  const paidSpending = activeSpending.filter(x => x.status === 'paid');
  const overdueCount = activeSpending.filter(x => x.status === 'overdue').length;
  const instCount = inst.planned > 0 ? 1 : 0;
  const instPaid = instCount > 0 && inst.paid >= inst.planned;
  const subsPaid = subBills.filter(x => x.state === 'paid');
  const paidCount = paidSpending.length + fixed.filter(isPaid).length + subsPaid.length + (instPaid ? 1 : 0);
  const totalItems = activeSpending.length + fixed.length + subBills.length + instCount;
  const allBillsPaid = totalItems > 0 && paidCount === totalItems;
  const hasAnyBills = fixedBillStatuses.length > 0 || fixed.length > 0 || subBills.length > 0 || inst.planned > 0;
  const fixedCats = budget.cats.filter(c => c.type === 'fixed' && c.limit >= 1);
  const totalPaidAmt = sum(fixedCats.map(c => c.spent));
  const totalPlannedAmt = sum(fixedCats.map(c => c.limit));
  const legacyFiltered =
    billFilter === 'transfers'
      ? []
      : billOrder(fixed, budget, isPaid).filter(r =>
          billFilter === 'unpaid' ? !isPaid(r) : billFilter === 'paid' ? isPaid(r) : true,
        );
  const showBillFilters = fixedBillStatuses.length + fixed.length + subBills.length >= 2;
  const showInst = instCount > 0 && (billFilter === 'all' || (billFilter === 'unpaid' && !instPaid) || (billFilter === 'paid' && instPaid));
  const groupHead = (label: string, amount: number) => (
    <div className={`${s.fbGroupLabel} ${s.fbGroupHead}`}>
      <span>{label}</span>
      <span>{fit(amount)}</span>
    </div>
  );
  const trackedShown =
    billFilter === 'all'
      ? spendingIndiv
      : activeSpending.filter(x => (billFilter === 'unpaid' ? x.status !== 'paid' : billFilter === 'paid' ? x.status === 'paid' : false));
  const billsRowsShown = trackedShown.length + legacyFiltered.length > 0;
  const billsTotal =
    sum(activeSpending.map(x => (x.status === 'paid' ? Math.max(x.actual, x.expected) : x.expected))) + sum(fixed.map(r => Math.max(r.lim, r.cur)));
  const subsTotal = sum(subBills.filter(x => x.state !== 'late').map(x => x.amount));
  const subsShown = billFilter === 'transfers' ? [] : subBills.filter(x => (billFilter === 'unpaid' ? x.state !== 'paid' : billFilter === 'paid' ? x.state === 'paid' : true));
  const nudgeStep = settings.currency === 'USD' ? 25 : 100_000;

  return (
    <div className={s.catPage}>
      {(() => {
        const rows = variable;
        const spent = mode === 'cycle' ? budget.spent : sum(rows.map(r => r.cur));
        const limit = mode === 'cycle' ? budget.budget : sum(rows.map(r => r.lim));
        const frac = mode === 'cycle' && budget.budget > 0 ? budget.paceToday / budget.budget : todayFrac;
        const days = cycle.daysLeft + 1;
        const topWatch = variable.find(r => r.st.key !== 'ok');
        const footnote =
          mode === 'week'
            ? spent > limit
              ? `${short(spent - limit)} over this week's share`
              : `${short(limit - spent)} left for this week`
            : spent > limit
              ? `${short(spent - limit)} over plan`
              : `${short(budget.safeDay)}/day safe · ${days} ${days === 1 ? 'day' : 'days'} left`;
        return (
          <Summary
            spent={spent}
            limit={limit}
            todayFrac={frac}
            period={mode === 'cycle' ? 'this cycle' : `in week ${wi + 1}`}
            footnote={footnote}
            onAskMaxie={
              onAskMaxie
                ? () =>
                    onAskMaxie(
                      topWatch
                        ? `How should I rebalance ${topWatch.c.name} and my other categories this cycle?`
                        : 'How are my spending categories looking this cycle?',
                    )
                : undefined
            }
            switcher={
              <div className={s.segment} role="group" aria-label="Period">
                {(['cycle', 'week'] as const).map(m => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={mode === m}
                    onClick={() => {
                      setMode(m);
                      if (m === 'week') setSection('everyday');
                      setOpen(null);
                    }}
                  >
                    {m === 'cycle' ? 'Cycle' : 'Week'}
                  </button>
                ))}
              </div>
            }
          />
        );
      })()}

      <div className={s.catTabsRow}>
        <div className={s.segment} role="tablist" aria-label="Category section">
          <button
            type="button"
            role="tab"
            aria-selected={section === 'everyday'}
            aria-pressed={section === 'everyday'}
            onClick={() => setSection('everyday')}
          >
            Everyday
            <span className={s.catTabCount}>{variable.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'bills'}
            aria-pressed={section === 'bills'}
            onClick={() => {
              setMode('cycle');
              setSection('bills');
            }}
          >
            Bills
            {totalItems > 0 && <span className={s.catTabCount}>{paidCount}/{totalItems}</span>}
          </button>
        </div>

        {section === 'everyday' ? (
          <button type="button" className={s.btnOutlineSm} onClick={onNewCategory}>
            <Icon d={IC.plus} size={14} />
            New category
          </button>
        ) : (
          <button
            type="button"
            className={s.btnOutlineSm}
            onClick={() => {
              setTrackTx(null);
              setAddingBill(v => !v);
            }}
          >
            <Icon d={addingBill ? IC.close : IC.plus} size={14} />
            {addingBill ? 'Close' : 'Add bill'}
          </button>
        )}
      </div>

      {section === 'everyday' ? (
        <section className={s.catSection} aria-label="Everyday spending">
          {variable.length > 0 && (
            <div className={s.catToolbar} data-own-gestures>
              <div className={s.catToolbarLeft}>
                {varLimit > 0 && (
                  <span className={s.catSectionMeta}>
                    {fit(varSpent)} spent ·{' '}
                    <span style={{ color: varSpent > varLimit ? C.redInk : C.good, fontWeight: 500 }}>
                      {varSpent > varLimit ? `${fit(varSpent - varLimit)} over` : `${fit(varLimit - varSpent)} left`}
                    </span>
                  </span>
                )}
                <div className={s.catFilterPills} role="tablist" aria-label="Filter categories">
                  {(
                    [
                      { key: 'all', label: 'All', count: usedAll.length },
                      ...(watchCount > 0 ? [{ key: 'watch' as const, label: 'Watch', count: watchCount }] : []),
                      ...(unused.length > 0 ? [{ key: 'untouched' as const, label: 'Untouched', count: unused.length }] : []),
                      ...(questRows.length > 0 ? [{ key: 'challenges' as const, label: 'Quests', count: questRows.length }] : []),
                    ] as { key: CatFilter; label: string; count?: number }[]
                  ).map(item => (
                    <button
                      key={item.key}
                      type="button"
                      role="tab"
                      aria-selected={effectiveFilter === item.key}
                      className={s.catFilterPill}
                      onClick={() => setFilter(item.key)}
                    >
                      {item.label}
                      {item.count != null && item.count > 0 && <span className={s.catFilterCount}>{item.count}</span>}
                    </button>
                  ))}
                </div>
              </div>
              <Select<CatSort>
                ariaLabel="Sort categories"
                align="right"
                value={sort}
                onChange={setSort}
                options={[
                  { value: 'attention', label: 'Attention' },
                  { value: 'spent', label: 'Most spent' },
                  { value: 'room', label: 'Most room' },
                ]}
                style={{ minHeight: 30, height: 30, padding: '0 10px', fontSize: 12, borderRadius: 999 }}
              />
            </div>
          )}
          <div className={s.mxCards}>
            {filteredUsed.length === 0 && (
              <div className={s.catEmptyRow}>
                <span>
                  {effectiveFilter === 'watch'
                    ? 'Every category is within its limit.'
                    : effectiveFilter === 'untouched'
                      ? 'Every category has spending this cycle.'
                      : effectiveFilter === 'challenges'
                        ? 'No active quests yet — open a category to start one.'
                        : `Nothing spent yet ${mode === 'cycle' ? 'this cycle' : 'this week'}.`}
                </span>
                {effectiveFilter !== 'all' && (
                  <button type="button" className={s.textBtnSm} style={{ padding: 0 }} onClick={() => setFilter('all')}>
                    Show all
                  </button>
                )}
              </div>
            )}
            {filteredUsed.map(card)}
            {effectiveFilter === 'all' && unused.length > 0 && (
              <button
                type="button"
                className={s.catUnusedToggle}
                aria-expanded={showUnused}
                onClick={() => setShowUnused(v => !v)}
              >
                <span>
                  {unused.length} untouched {unused.length === 1 ? 'category' : 'categories'}
                </span>
                <span className={s.catUnusedAction}>
                  {showUnused ? 'Hide' : 'Show'}
                  <Icon d={IC.chevDown} size={14} style={{ transform: showUnused ? 'rotate(180deg)' : 'none', transition: 'transform 0.16s ease-out' }} />
                </span>
              </button>
            )}
            {effectiveFilter === 'all' && showUnused && unused.map(card)}
          </div>
        </section>
      ) : (
        <section className={s.catSection} aria-label="Bills">
          <FoundInstallments />
          {(totalItems > 0 || showBillFilters) && (
            <div className={s.catToolbar} data-own-gestures>
              {totalItems > 0 && (
                <div className={s.catSectionMeta}>
                  <span style={{ color: allBillsPaid ? C.good : C.text, fontWeight: 500 }}>
                    {allBillsPaid ? `All ${totalItems} paid` : `${paidCount} of ${totalItems} paid`}
                  </span>
                  {totalPlannedAmt > 0 && (
                    <span>
                      {' '}
                      · {fit(totalPaidAmt)} / {fit(totalPlannedAmt)}
                    </span>
                  )}
                  {!allBillsPaid && overdueCount > 0 && (
                    <span className={s.fbOverduePill} style={{ marginLeft: 8 }}>
                      {overdueCount} overdue
                    </span>
                  )}
                </div>
              )}
              {showBillFilters && (
                <div className={s.catFilterPills} role="tablist" aria-label="Filter fixed bills">
                  {(
                    [
                      { key: 'all', label: 'All', count: fixedBillStatuses.length + fixed.length + subBills.length + instCount },
                      {
                        key: 'unpaid',
                        label: 'Unpaid',
                        count:
                          activeSpending.filter(x => x.status !== 'paid').length +
                          fixed.filter(r => !isPaid(r)).length +
                          subBills.length -
                          subsPaid.length +
                          (instCount && !instPaid ? 1 : 0),
                      },
                      { key: 'paid', label: 'Paid', count: paidCount },
                      ...(transferIndiv.length > 0 ? [{ key: 'transfers' as const, label: 'Transfers', count: transferIndiv.length }] : []),
                    ] as { key: FixedBillFilter; label: string; count: number }[]
                  ).map(item => (
                    <button
                      key={item.key}
                      type="button"
                      role="tab"
                      aria-selected={billFilter === item.key}
                      className={s.catFilterPill}
                      onClick={() => setBillFilter(item.key)}
                    >
                      {item.label}
                      <span className={s.catFilterCount}>{item.count}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <Celebrate id={'bills-' + cycleKey} when={allBillsPaid} />
          {activeChallenges.map(({ ch, st }) => (
            <Celebrate key={ch.category + ch.start} id={`challenge-${ch.category}-${ch.start}`} when={st.key === 'done'} />
          ))}
          <div className={s.mxBills}>
            {!hasAnyBills && !addingBill && (
              <div className={s.catEmptyRow}>
                <span>No fixed bills yet. Tap Add bill above to track rent, utilities, or recurring transfers.</span>
              </div>
            )}
            <FixedBillsList
              cycle={cycle}
              budget={budget}
              allRaw={allRaw}
              statuses={fixedBillStatuses}
              catOf={catOf}
              filter={billFilter}
              adding={addingBill}
              onSetAdding={setAddingBill}
              externalSourceTx={trackTx}
              onClearExternalTx={() => setTrackTx(null)}
              onShowTransactions={onShowTransactions}
              onToast={setToast}
              spendingLabel={billsRowsShown ? groupHead('Bills', billsTotal) : null}
              afterSpending={
                <>
                  {legacyFiltered.map(r => (
                    <BillItem
                      key={r.c.name}
                      r={r}
                      cycle={cycle}
                      due={[...r.due].sort((x, y) => x.date.getTime() - y.date.getTime())}
                      open={open === r.c.name}
                      onToggle={() => toggle(r.c.name)}
                      marked={marked.has(r.c.name)}
                      onMark={() => toggleMarked(r.c.name)}
                      onAmount={amount => setAmount(r.c.name, amount, r.lim)}
                      onTrackTx={tx => setTrackTx(tx)}
                      renderEditor={
                        !r.pure
                          ? undefined
                          : close => (
                              <AmountEditor
                                key={r.lim}
                                autoFocus={false}
                                label={`Monthly plan (${settings.currency})`}
                                initial={r.lim}
                                removeLabel="Clear plan"
                                helper="Clearing hides this category from Bills until a charge lands."
                                presets={[
                                  ...(r.cur > 0 ? [{ label: `Match paid (${short(r.cur)})`, value: Math.round(r.cur) }] : []),
                                  ...(r.last > 0 && Math.abs(r.last - r.cur) >= 1 ? [{ label: `Last cycle (${short(r.last)})`, value: Math.round(r.last) }] : []),
                                  ...(r.lim > nudgeStep ? [{ label: `−${short(nudgeStep)}`, value: Math.max(0, r.lim - nudgeStep) }] : []),
                                  ...(r.lim > 0 ? [{ label: `+${short(nudgeStep)}`, value: r.lim + nudgeStep }] : []),
                                ]}
                                onSave={amount => {
                                  setAmount(r.c.name, amount, r.lim);
                                  close();
                                }}
                                onCancel={close}
                                onRemove={() => {
                                  setAmount(r.c.name, 0, r.lim);
                                  close();
                                }}
                              />
                            )
                      }
                      onShowTransactions={onShowTransactions}
                    />
                  ))}
                  {subsShown.length > 0 && groupHead('Subscriptions', subsTotal)}
                  {subsShown.map(x => (
                    <SubscriptionBillRow key={x.id} x={x} />
                  ))}
                  {showInst && groupHead('Installments', inst.planned)}
                  {showInst && <InstallmentsGroup cycle={cycle} open={instOpen} onToggle={() => setInstOpen(!instOpen)} />}
                </>
              }
            />
          </div>
        </section>
      )}
      {toast && (
        <Toast
          text={toast.text}
          action={toast.undo ? 'Undo' : undefined}
          onAction={
            toast.undo
              ? () => {
                  toast.undo?.();
                  setToast(null);
                }
              : undefined
          }
          onClose={() => setToast(null)}
        />
      )}
    </div>
  );
}

/** Fixed bills sorted for a checklist: due soonest first, then not seen yet, then paid. */
function billOrder<R extends Row>(rows: R[], b: Budget, isPaid: (r: Row) => boolean): R[] {
  const due = (r: Row) => b.bills.filter(x => x.category === r.c.name).sort((x, y) => x.date.getTime() - y.date.getTime())[0];
  const key = (r: Row) => (isPaid(r) ? 2 : due(r) ? 0 : 1);
  return [...rows].sort((x, y) => key(x) - key(y) || (due(x)?.date.getTime() ?? 0) - (due(y)?.date.getTime() ?? 0) || x.c.name.localeCompare(y.c.name));
}

/** A monthly amount typed in rupiah (or dollars), saved as the bill's plan. */
export function AmountEditor({
  label,
  initial,
  onSave,
  onCancel,
  onRemove,
  autoFocus = true,
  presets = [],
  removeLabel = 'Remove',
  helper,
}: {
  label: string;
  initial: number;
  onSave: (v: number) => void;
  onCancel?: () => void;
  onRemove?: () => void;
  autoFocus?: boolean;
  presets?: { label: string; value: number }[];
  removeLabel?: string;
  helper?: string;
}) {
  const { settings } = useSettings();
  const idr = settings.currency === 'IDR';
  const show = (v: number) => (v > 0 ? (idr ? Math.round(v).toLocaleString('id-ID') : String(Math.round(v * 100) / 100)) : '');
  const [text, setText] = useState(show(initial));
  const value = idr ? Number(text.replace(/\D/g, '')) : Number(text.replace(/[^\d.]/g, ''));
  const changed = value > 0 && Math.abs(value - initial) >= (idr ? 1 : 0.01);
  return (
    <form
      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
      onSubmit={e => {
        e.preventDefault();
        if (changed) onSave(value);
      }}
    >
      <div className={s.amountEdit}>
        <label className={s.field} style={{ flex: 1, minWidth: 0 }}>
          <span style={{ fontWeight: 500 }}>{label}</span>
          <input
            className={s.input}
            inputMode="decimal"
            autoFocus={autoFocus}
            value={text}
            placeholder={idr ? 'e.g. 4.200.000' : 'e.g. 1200'}
            onChange={e => setText(idr ? (Number(e.target.value.replace(/\D/g, '')) || '').toLocaleString('id-ID') : e.target.value)}
            aria-label={label}
          />
        </label>
        <button type="submit" className={s.btnPrimary} disabled={!changed}>
          Save
        </button>
        {onCancel && (
          <button type="button" className={s.btnGhost} onClick={onCancel}>
            Cancel
          </button>
        )}
        {onRemove && initial > 0 && (
          <button type="button" className={s.btnGhost} onClick={onRemove} style={{ color: C.redInk }}>
            {removeLabel}
          </button>
        )}
      </div>
      {presets.length > 0 && (
        <div className={s.fbPresetRow}>
          {presets.map(p => (
            <button key={p.label} type="button" className={s.fbPresetChip} onClick={() => setText(show(p.value))}>
              {p.label}
            </button>
          ))}
        </div>
      )}
      {helper && <span style={{ fontSize: 12, color: C.textMuted }}>{helper}</span>}
    </form>
  );
}

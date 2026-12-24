import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import s from './styles/ui.module.css';
import { IC, Icon } from './components/Icon';
import { LoadingPill, PortfolioSkeleton, ScreenSkeleton } from './components/LoadingPrimitives';
import { Toast } from './components/ui';
import { Logo } from './components/Logo';
import { KEYS, ONBOARDING_STEP_KEY, storage } from './lib/storage';
import { getCycle, paydayRule, paydayShiftInfo, type Cycle } from './lib/cycle';
import { computeBudget, txViews } from './lib/budget';
import { addDays, dayLabel, dayMonth, ordinal, startOfToday, sum, tidyName, toISO } from './lib/format';
import { useSettings } from './lib/settings';
import { useData, useIsBooting } from './lib/data';
import { billKey, merchantKey, expectedBills, inCycle, installmentPayments, resolveSubs, toTransaction, withMerchantRules, type Bill, type Transaction } from './data/transactions';
import { CATEGORIES, CC_PAYMENT_CATEGORY, INSTALLMENT_CATEGORY, INSTALLMENTS_CATEGORY, SAVINGS_CATEGORY } from './data/categories';
import { PlansProvider, ScheduleModal } from './components/Plans';
import { detectInstallments, matchTracked, planBills, planViews, trackFound, withTrackedPlans } from './lib/installments';
import { cycleKey, matchCosts, nextCycleOf, plannedCostBills } from './lib/cyclePlans';
import { subscriptionBillRows } from './lib/billsList';
import { fixedBillCategoryLimits, fixedBillDueItems, matchFixedBills } from './lib/fixedBills';
import { Summary } from './screens/Summary';
import type { ActivityFilter } from './screens/Activity';
import { chargesBySub, subscriptionBills, subState, suggestSubscriptions } from './lib/subscriptions';
import { CategoryDialog } from './components/CategoryDialog';
import { computePortfolio, effectiveTrade } from './screens/invest/model';

const loadCategories = () => import('./screens/Categories');
const loadActivity = () => import('./screens/Activity');
const loadSavingsPlan = () => import('./screens/SavingsPlan');
const loadInstallmentsAhead = () => import('./screens/InstallmentsAhead');
const loadSubscriptions = () => import('./screens/Subscriptions');
const loadInvest = () => import('./screens/invest/Invest');
const loadChat = () => import('./components/Chat');
const loadSettings = () => import('./components/SettingsDialog');
const loadGmail = () => import('./components/GmailDialog');
const loadOnboarding = () => import('./components/OnboardingWizard');

const preloadTab = (key: Tab) => {
  if (key === 'categories') void loadCategories();
  else if (key === 'tx') void loadActivity();
  else if (key === 'plan') {
    void loadSavingsPlan();
    void loadInstallmentsAhead();
    void loadSubscriptions();
  } else if (key === 'invest') {
    void loadInvest();
  }
};
const preloadChat = () => {
  void loadChat();
};
const preloadSettings = () => {
  void loadSettings();
};
const preloadGmail = () => {
  void loadGmail();
};

const Categories = lazy(() => loadCategories().then(m => ({ default: m.Categories })));
const Activity = lazy(() => loadActivity().then(m => ({ default: m.Activity })));
const SavingsPlan = lazy(() => loadSavingsPlan().then(m => ({ default: m.SavingsPlan })));
const InstallmentsAhead = lazy(() => loadInstallmentsAhead().then(m => ({ default: m.InstallmentsAhead })));
const Subscriptions = lazy(() => loadSubscriptions().then(m => ({ default: m.Subscriptions })));
const Invest = lazy(() => loadInvest().then(m => ({ default: m.Invest })));
const Chat = lazy(() => loadChat().then(m => ({ default: m.Chat })));
const SettingsDialog = lazy(() => loadSettings().then(m => ({ default: m.SettingsDialog })));
const GmailDialog = lazy(() => loadGmail().then(m => ({ default: m.GmailDialog })));
const OnboardingWizard = lazy(() => loadOnboarding().then(m => ({ default: m.OnboardingWizard })));
import {
  computeImpulseSummary,
  computePayYourselfFirstStreak,
  computeWealthSnapshot,
  detectFortAssetsDip,
  detectLifestyleCreep,
} from './lib/wealth';
import { useIsPhone } from './lib/media';
import { PULL_TO_SYNC, usePageGestures } from './lib/gestures';
import { haptic } from './lib/haptics';
import { syncNow } from './lib/gmail';
import { classifyClientSyncError, formatSyncSummary, getSyncButtonState, type SyncApiError } from './lib/syncState';
import { buildBootHint, writeBootHint } from './lib/bootHint';
import { useLiveAtmosphere } from './lib/useAtmosphere';
import { clearJournalHash, parseJournalHash } from './screens/invest/journalRoute';

export type Tab = 'summary' | 'categories' | 'tx' | 'plan' | 'invest';

const TABS: { key: Tab; label: string; short: string; icon: string }[] = [
  { key: 'summary', label: 'Summary', short: 'Summary', icon: IC.home },
  { key: 'categories', label: 'Categories', short: 'Categories', icon: IC.categories },
  { key: 'tx', label: 'Transactions', short: 'Transactions', icon: IC.list },
  { key: 'plan', label: 'Savings plan', short: 'Plan', icon: IC.piggy },
  { key: 'invest', label: 'Investment journal', short: 'Invest', icon: IC.trend },
];

const MOBILE_TABS: { key: Tab; label: string; short: string; icon: string }[] = [
  TABS[1],
  TABS[2],
  { ...TABS[0], label: 'Home', short: 'Home', icon: IC.home },
  TABS[3],
  TABS[4],
];

function HomeFilledIcon({ size = 25 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false" style={{ flex: 'none' }}>
      <path d="M12 2.6 3 9.7V20a2 2 0 0 0 2 2h4.5v-6.5a2.5 2.5 0 0 1 5 0V22H19a2 2 0 0 0 2-2V9.7L12 2.6Z" />
    </svg>
  );
}

export default function App() {
  const [collapsed, setCollapsed] = useState(() => storage.getRaw(KEYS.nav) === 'mini');
  const [tab, setTabState] = useState<Tab>(() => {
    if (typeof location !== 'undefined' && parseJournalHash(location.hash).isJournal) return 'invest';
    const t = storage.getRaw(KEYS.tab) as Tab | null;
    return t && TABS.some(x => x.key === t) ? t : 'summary';
  });
  useEffect(() => {
    const syncFromHash = () => {
      if (parseJournalHash(window.location.hash).isJournal) {
        storage.setRaw(KEYS.tab, 'invest');
        setTabState('invest');
      }
    };
    window.addEventListener('popstate', syncFromHash);
    window.addEventListener('hashchange', syncFromHash);
    return () => {
      window.removeEventListener('popstate', syncFromHash);
      window.removeEventListener('hashchange', syncFromHash);
    };
  }, []);
  const { recat: fixed, links, shares, removed, installments, rules, ruleSubs, subs: picked, setOverride, setLink, setShare, setRemoved, saveError, dismissError, txRows, gmail, email, refreshImports, subscriptions, notes, journal, updates, prices, snaps, saveSnapshot, bootDestination, clearBootDestination } = useData();
  const isBooting = useIsBooting();
  // Transactions opens on "This cycle" by default while remembering display preferences on this device.
  const [txFilter, setTxFilterState] = useState<ActivityFilter>(() => {
    const saved = storage.get<Partial<ActivityFilter> | null>(KEYS.txFilter, null);
    return {
      range: 'cycle',
      cat: '',
      q: '',
      ...(saved?.hideTransfers !== undefined ? { hideTransfers: saved.hideTransfers } : {}),
      ...(saved?.sort ? { sort: saved.sort } : {}),
    };
  });
  const setTxFilter = useCallback((f: ActivityFilter) => {
    storage.set(KEYS.txFilter, f);
    setTxFilterState(f);
  }, []);
  const [openCat, setOpenCat] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Create (no name) or edit one of your categories; opened from Settings or a Categories row. */
  const [catDialog, setCatDialog] = useState<{ editing?: string } | null>(null);
  // Back from Google's consent screen (Vercel): resume Onboarding Step 2 if started there, else open Gmail sync.
  const [googleNotice] = useState(() => new URLSearchParams(location.search).get('google') ?? undefined);
  const [resumeOnboarding, setResumeOnboarding] = useState(() => {
    try {
      return !!new URLSearchParams(location.search).get('google') && sessionStorage.getItem(ONBOARDING_STEP_KEY) === '2';
    } catch {
      return false;
    }
  });
  const [gmailOpen, setGmailOpen] = useState(() => !!googleNotice && !resumeOnboarding);
  const [onboardingReplay, setOnboardingReplay] = useState(false);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  useEffect(() => {
    if (googleNotice) history.replaceState(null, '', location.pathname);
  }, [googleNotice]);
  /** Ask Maxie panel (Google Gemini underneath); `ask` is a question to send as it opens. */
  const [chat, setChat] = useState<{ ask?: string } | null>(null);
  const { settings, update } = useSettings();
  const { atmosphere } = useLiveAtmosphere();
  useEffect(() => {
    document.documentElement.dataset.weather = atmosphere.weather;
    document.documentElement.dataset.season = atmosphere.season;
  }, [atmosphere.weather, atmosphere.season]);

  const today = useMemo(startOfToday, []);
  // Recomputed when you change your payday in Settings.
  const cycle = useMemo(() => getCycle(today), [today, settings.payday?.day, settings.payday?.weekend]);
  const prevCycle = useMemo(() => getCycle(addDays(cycle.start, -1)), [cycle]);
  const imported = useMemo(() => {
    const paid = settings.ccPayments ?? {};
    return txRows.map(r => {
      const t = toTransaction(r, settings.currency, settings.fxRate);
      // A transfer you marked as paying a card is that card's bill payment (not spending, and it settles the card).
      return paid[t.id] ? { ...t, category: CC_PAYMENT_CATEGORY, toAccount: paid[t.id], type: 'transfer' as const } : t;
    });
  }, [txRows, settings.currency, settings.fxRate, settings.ccPayments]);
  // Failed transactions are removed automatically, unless you restored one.
  const removedIds = useMemo(() => {
    const kept = new Set(settings.keptFailed ?? []);
    return new Set([...removed, ...imported.filter(t => t.failed && !kept.has(t.id)).map(t => t.id)]);
  }, [removed, imported, settings.keptFailed]);
  const failedIds = useMemo(() => new Set(imported.filter(t => t.failed).map(t => t.id)), [imported]);
  /** Remove or restore: a failed transaction is restored by remembering you kept it. */
  const removeTx = (txId: string, isRemoved: boolean) => {
    if (failedIds.has(txId)) {
      const kept = (settings.keptFailed ?? []).filter(id => id !== txId);
      update({ keptFailed: isRemoved ? kept : [...kept, txId] });
      if (!isRemoved && removed.includes(txId)) setRemoved(txId, false);
      return;
    }
    setRemoved(txId, isRemoved);
  };
  /** Your fixes by hand, plus your merchant rules for every other transaction of those merchants. */
  // Categories are in the deps: a rule naming a category you just made starts to apply.
  const fixedAndRules = useMemo(() => withMerchantRules(imported, fixed, rules), [imported, fixed, rules, settings.customCategories]);
  const keptRaw = useMemo(() => imported.filter(t => !removedIds.has(t.id)), [imported, removedIds]);
  /** Installments the bank bills monthly that you confirmed: their charges become payments of the plan. */
  const tracked = useMemo(() => settings.trackedInstallments ?? [], [settings.trackedInstallments]);
  const matched = useMemo(() => matchTracked(keptRaw, tracked), [keptRaw, tracked]);
  const kept = useMemo(() => withTrackedPlans(keptRaw, tracked, matched), [keptRaw, tracked, matched]);
  /** Installment purchases become monthly payments, each on its due date, in the purchase's category. */
  const payments = useMemo(() => installmentPayments(kept, installments, t => fixedAndRules[t.id] ?? t.category), [kept, installments, fixedAndRules]);
  /** What every screen counts: imported transactions you kept, plus installment payments. */
  const all = useMemo(() => [...kept, ...payments], [kept, payments]);
  /** Categories as every screen sees them; an installment purchase itself is marked Installment (not spending). */
  const recat = useMemo(() => {
    const out = { ...fixedAndRules };
    for (const id of Object.keys(installments)) out[id] = INSTALLMENT_CATEGORY;
    return out;
  }, [fixedAndRules, installments]);
  /** Every installment plan's payments: the one schedule Fixed bills, Next cycle, transactions and card bills read. */
  const plans = useMemo(() => planViews(payments, keptRaw, tracked, matched, today, t => recat[t.id] ?? t.category), [payments, keptRaw, tracked, matched, today, recat]);
  /** Sub-categories: yours, else your rules', else a guess from the merchant name. */
  const subs = useMemo(() => resolveSubs(all, t => recat[t.id] ?? t.category, picked, ruleSubs, settings.subcategories), [all, recat, picked, ruleSubs, settings.subcategories]);
  const transactions = useMemo(() => inCycle(all, cycle), [all, cycle]);
  const prevTransactions = useMemo(() => all.filter(t => t.date >= prevCycle.start && t.date < cycle.start), [all, prevCycle, cycle]);
  /** Up to 3 past cycles (most recent first) that have any data, for the projection's spending rhythm. */
  const paceHistory = useMemo(() => {
    const out: { transactions: Transaction[]; cycle: Cycle }[] = [{ transactions: prevTransactions, cycle: prevCycle }];
    let c = prevCycle;
    for (let k = 1; k < 3; k++) {
      const older = getCycle(addDays(c.start, -1));
      const end = c.start;
      out.push({ transactions: all.filter(t => t.date >= older.start && t.date < end), cycle: older });
      c = older;
    }
    return out.filter(h => h.transactions.length > 0);
  }, [all, prevTransactions, prevCycle]);
  /** Each subscription's charges and where it stands: next billing date, missed, new price. */
  const subCharges = useMemo(() => chargesBySub(subscriptions, all), [subscriptions, all]);
  const subStates = useMemo(() => Object.fromEntries(Object.entries(subscriptions).map(([id, x]) => [id, subState(x, subCharges.get(id) ?? [], today)])), [subscriptions, subCharges, today]);
  const catOf = useCallback((t: { id: string; category: string }) => recat[t.id] ?? t.category, [recat]);
  /** Names printed on the user's own bank accounts, for auto-recognizing transfers to self. */
  const ownNames = useMemo(
    () =>
      [settings.name, ...(settings.ownAccountNames ?? '').split(/[,;\n]+/)]
        .map(x => x.trim())
        .filter(Boolean),
    [settings.name, settings.ownAccountNames],
  );
  /** This cycle's transaction views (before budget), used to verify individual fixed bills cleanly. */
  const cycleTxViews = useMemo(
    () => txViews(transactions, [...transactions, ...prevTransactions], { recat, links, shares, cycle, subs, ownNames }).txs,
    [transactions, prevTransactions, recat, links, shares, cycle, subs, ownNames],
  );
  /** Verification status of each individual fixed bill against actual transactions in this cycle. */
  const fixedBillStatuses = useMemo(
    () => matchFixedBills(settings.fixedBills ?? [], cycleTxViews, cycle, settings.fixedBillCycles?.[toISO(cycle.start)]),
    [settings.fixedBills, settings.fixedBillCycles, cycleTxViews, cycle],
  );
  /** Subscriptions billed in a fixed category, as rows of the Bills list (paid, set aside, or late). */
  const subBills = useMemo(
    () =>
      subscriptionBillRows(subscriptions, subStates, subCharges, cycle, id => {
        const last = subCharges.get(id)?.[0];
        return last ? catOf(last) : 'Subscriptions';
      }),
    [subscriptions, subStates, subCharges, cycle, catOf],
  );
  const bills = useMemo(() => {
    const cycleId = toISO(cycle.start);
    // A subscription's billing dates replace the guess from last cycle's charge of the same merchant.
    const subKeys = Object.values(subscriptions).map(x => merchantKey(x.merchant)).filter(Boolean);
    const isSub = (title: string) => subKeys.some(k => ` ${merchantKey(title)} `.includes(` ${k} `));
    const subCat = (id: string) => {
      const last = subCharges.get(id)?.[0];
      return last ? catOf(last) : 'Subscriptions';
    };
    // Categories already tracked via individual fixed bills (or manually ticked off in legacy paidBills) don't also guess from last cycle.
    const managedCats = new Set((settings.fixedBills ?? []).filter(b => !b.paused).map(b => b.category));
    const paidCats = new Set((settings.paidBills ?? []).filter(k => k.startsWith(cycleId + '|')).map(k => k.slice(cycleId.length + 1)));
    // One-off costs planned for this cycle, until a matching payment comes in.
    const costs = settings.cyclePlans?.[cycleKey(cycle)]?.costs ?? [];
    const spending = transactions.filter(t => t.type === 'expense').map(t => ({ id: t.id, date: t.date, amount: t.amount, cat: recat[t.id] ?? t.category }));
    return [
      ...expectedBills(prevTransactions, prevCycle, transactions, cycle, recat).filter(
        b => !isSub(b.title) && !managedCats.has(b.category) && !paidCats.has(b.category),
      ),
      ...fixedBillDueItems(fixedBillStatuses, cycle),
      ...planBills(plans, cycle),
      ...subscriptionBills(subscriptions, subStates, cycle, subCat),
      ...plannedCostBills(costs, cycle, matchCosts(costs, spending)),
    ]
      .filter(b => !settings.dismissedBills.includes(billKey(cycleId, b)))
      .sort((x, y) => x.date.getTime() - y.date.getTime());
    // Custom categories change which categories are fixed bills.
  }, [prevTransactions, prevCycle, transactions, cycle, recat, plans, settings.customCategories, settings.dismissedBills, settings.cyclePlans, settings.fixedBills, settings.paidBills, fixedBillStatuses, subscriptions, subStates, subCharges, catOf]);
  /** What the next cycle already holds: installment payments and subscription charges due in it. */
  const nextCycle = useMemo(() => nextCycleOf(cycle), [cycle]);
  const nextKnown = useMemo(() => {
    const subCat = (id: string) => {
      const last = subCharges.get(id)?.[0];
      return last ? catOf(last) : 'Subscriptions';
    };
    // Repeat charges this cycle that aren't in your subscriptions yet: they'd be missed next cycle.
    const notAdded = suggestSubscriptions(all, subscriptions, settings.notSubscriptions, catOf, today, t => notes[t.id]).filter(x => {
      const last = new Date(x.next + 'T00:00:00');
      return last >= nextCycle.start && last <= nextCycle.end;
    });
    return { installments: planBills(plans, nextCycle), subscriptions: subscriptionBills(subscriptions, subStates, nextCycle, subCat), notAdded };
  }, [plans, nextCycle, subscriptions, subStates, subCharges, catOf, all, settings.notSubscriptions, today, notes]);
  /** Charges that look like installments, for you to confirm (bills you set and subscriptions are left out). */
  const foundPlans = useMemo(
    () =>
      detectInstallments(keptRaw, {
        catOf: t => recat[t.id] ?? t.category,
        skipCats: [...CATEGORIES.filter(c => c.type === 'fixed' && c.name !== INSTALLMENTS_CATEGORY).map(c => c.name), INSTALLMENT_CATEGORY, SAVINGS_CATEGORY],
        subMerchants: Object.values(subscriptions).map(x => merchantKey(x.merchant)).filter(Boolean),
        tracked,
        notInstallments: settings.notInstallments ?? [],
        minAmount: settings.currency === 'USD' ? 20 : 100_000,
      }),
    [keptRaw, recat, subscriptions, tracked, settings.notInstallments, settings.currency],
  );
  /** The plan whose full schedule is open. */
  const [scheduleKey, setScheduleKey] = useState<string | null>(null);
  const plansCtx = useMemo(
    () => ({
      views: plans,
      today,
      found: foundPlans,
      confirm: (f: (typeof foundPlans)[number], payment: number, months: number) =>
        update({ trackedInstallments: [...(settings.trackedInstallments ?? []), trackFound(f, payment, months)] }),
      dismiss: (key: string) => update({ notInstallments: [...(settings.notInstallments ?? []), key] }),
      untrack: (key: string) => {
        const x = (settings.trackedInstallments ?? []).find(t => 'tracked:' + t.id === key);
        if (!x) return;
        update({
          trackedInstallments: (settings.trackedInstallments ?? []).filter(t => t !== x),
          notInstallments: [...(settings.notInstallments ?? []), `${x.account}|${x.merchant}`],
        });
      },
      openSchedule: setScheduleKey,
    }),
    [plans, today, foundPlans, settings.trackedInstallments, settings.notInstallments, update],
  );
  /** Plan tab: this cycle, or planning the next one (Summary's nudge opens it there). */
  const [planView, setPlanView] = useState<'this' | 'next'>('this');
  /** "Not a bill this cycle": hides a predicted bill until payday, with a few seconds to undo. */
  const [billUndo, setBillUndo] = useState<{ text: string; run: () => void } | null>(null);
  useEffect(() => {
    if (!billUndo) return;
    const t = setTimeout(() => setBillUndo(null), 5000);
    return () => clearTimeout(t);
  }, [billUndo]);
  const dismissBill = (b: Bill) => {
    const id = toISO(cycle.start);
    const label = tidyName(b.title.replace(/\s*\(overdue\)$/i, ''));
    if (b.billId) {
      const prevCycles = settings.fixedBillCycles ?? {};
      const cur = prevCycles[id] ?? {};
      const skipped = Array.from(new Set([...(cur.skipped ?? []), b.billId]));
      const paid = (cur.paid ?? []).filter(x => x !== b.billId);
      update({ fixedBillCycles: { ...prevCycles, [id]: { ...cur, skipped, paid } } });
      setBillUndo({ text: `${label} skipped for this cycle`, run: () => update({ fixedBillCycles: prevCycles }) });
      return;
    }
    if (b.costId) {
      const prevPlans = settings.cyclePlans ?? {};
      const key = cycleKey(cycle);
      const cur = prevPlans[key] ?? {};
      const costs = (cur.costs ?? []).filter(c => c.id !== b.costId);
      update({ cyclePlans: { ...prevPlans, [key]: { ...cur, costs } } });
      setBillUndo({ text: `${label} removed from upcoming bills`, run: () => update({ cyclePlans: prevPlans }) });
      return;
    }
    // Keys from earlier cycles no longer match anything.
    const before = settings.dismissedBills.filter(k => k.startsWith(id + '|'));
    update({ dismissedBills: [...before, billKey(id, b)] });
    setBillUndo({ text: `${label} removed for this cycle`, run: () => update({ dismissedBills: before }) });
  };
  const markBillPaid = (b: Bill) => {
    if (!b.billId) return;
    const id = toISO(cycle.start);
    const label = tidyName(b.title.replace(/\s*\(overdue\)$/i, ''));
    const prevCycles = settings.fixedBillCycles ?? {};
    const cur = prevCycles[id] ?? {};
    const paid = Array.from(new Set([...(cur.paid ?? []), b.billId]));
    const skipped = (cur.skipped ?? []).filter(x => x !== b.billId);
    update({ fixedBillCycles: { ...prevCycles, [id]: { ...cur, paid, skipped } } });
    setBillUndo({ text: `${label} marked paid — nice and tidy!`, run: () => update({ fixedBillCycles: prevCycles }) });
  };
  // Global ⌘K / Ctrl+K shortcut to summon Ask Maxie from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setChat(c => (c ? null : {}));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const budget = useMemo(
    () => {
      // Planned expenses you added for this cycle: money set aside in their category.
      const plannedCosts: Record<string, number> = {};
      for (const c of settings.cyclePlans?.[cycleKey(cycle)]?.costs ?? []) plannedCosts[c.category] = (plannedCosts[c.category] ?? 0) + c.amount;
      const fixedBillLimits = fixedBillCategoryLimits(fixedBillStatuses);
      // Charges matched to a tracked fixed bill are bills, even in an everyday category.
      const billTxIds = new Set(fixedBillStatuses.flatMap(x => (x.matchedTx ? [x.matchedTx.id] : [])));
      return computeBudget({ transactions, prevTransactions, prevCycle, bills, recat, links, shares, subs, ownNames, cycle, income: settings.income, warnAt: settings.warnAt, plannedCosts, fixedBillLimits, history: paceHistory, billTxIds });
    },
    [transactions, prevTransactions, prevCycle, paceHistory, bills, fixedBillStatuses, recat, links, shares, subs, ownNames, cycle, settings.income, settings.warnAt, settings.cyclePlans, settings.savingsPct, settings.customCategories, settings.limitOverrides, settings.colorOverrides],
  );
  // Keep personalized calm loading reflections fresh locally so the next initial load greets with real context.
  useEffect(() => {
    writeBootHint(buildBootHint({ cycle, budget, settings, plans }));
  }, [cycle, budget, settings, plans]);

  /** Unified Rich Dad + Jakarta behavioral snapshot (runway, freedom ratio, assets vs liabilities, impulse leaks). */
  const portfolioTotals = useMemo(() => {
    const eff = journal.map(t => effectiveTrade(t, updates));
    return computePortfolio(eff, prices, settings.fxRate, today.getFullYear());
  }, [journal, updates, prices, settings.fxRate, today]);

  const portfolioValueDisplay = settings.currency === 'USD' ? portfolioTotals.tot / settings.fxRate : portfolioTotals.tot;

  // Record today's open portfolio snapshot once per day on load so day-to-day history grows automatically.
  useEffect(() => {
    if (isBooting || !(portfolioTotals.tot > 0)) return;
    const todayISO = toISO(today);
    if (snaps.some(x => x.d === todayISO)) return;
    saveSnapshot({
      d: todayISO,
      v: portfolioTotals.tot,
      c: portfolioTotals.cost > 0 ? portfolioTotals.cost : portfolioTotals.tot,
    });
  }, [isBooting, portfolioTotals.tot, portfolioTotals.cost, today, snaps, saveSnapshot]);

  const { installmentLiabilities, monthlyInstallments } = useMemo(() => {
    let rem = 0;
    let thisCycle = 0;
    for (const p of plans) {
      for (const pay of p.payments) {
        if (pay.date > today && !pay.paid) rem += pay.amount;
        if (pay.date >= cycle.start && pay.date <= cycle.end) thisCycle += pay.amount;
      }
    }
    return { installmentLiabilities: rem, monthlyInstallments: thisCycle };
  }, [plans, today, cycle]);

  const wealth = useMemo(
    () =>
      computeWealthSnapshot({
        budget,
        emergencyFund: settings.emergencyFund ?? 0,
        emergencyTargetMonths: settings.emergencyTargetMonths ?? 6,
        portfolioValue: portfolioValueDisplay,
        installmentLiabilities,
        monthlyInstallments,
        assetCashflows: settings.assetCashflows ?? [],
        todayISO: toISO(today),
        giveFirstPct: settings.giveFirstPct,
      }),
    [
      budget,
      settings.emergencyFund,
      settings.emergencyTargetMonths,
      settings.assetCashflows,
      settings.giveFirstPct,
      portfolioValueDisplay,
      installmentLiabilities,
      monthlyInstallments,
      today,
    ],
  );

  const impulse = useMemo(() => computeImpulseSummary(budget.txs, settings.joyChecks ?? {}), [budget.txs, settings.joyChecks]);

  const fortDip = useMemo(
    () =>
      detectFortAssetsDip({
        txs: budget.txs,
        spent: budget.spent,
        budget: budget.budget,
        income: Math.max(budget.income, budget.incomeReceived),
        saved: budget.saved,
        dayN: cycle.dayN,
      }),
    [budget, cycle.dayN],
  );

  const lifestyleCreep = useMemo(() => {
    const prevInc = sum(prevTransactions.filter(t => t.type === 'income').map(t => t.amount));
    const prevExp = sum(prevTransactions.filter(t => t.type === 'expense').map(t => t.amount));
    const curInc = Math.max(budget.income, budget.incomeReceived);
    return detectLifestyleCreep({
      currentIncome: curInc,
      prevIncome: prevInc > 0 ? prevInc : settings.income,
      currentExpenses: budget.projTotal,
      prevExpenses: prevExp,
    });
  }, [prevTransactions, budget.income, budget.incomeReceived, budget.projTotal, settings.income]);

  const pyfStreak = useMemo(() => {
    const cid = toISO(cycle.start);
    const rec = settings.payYourselfFirst?.[cid];
    const saveGoal = (settings.savingsPct / 100) * settings.income;
    const investGoal = Math.min(saveGoal, (settings.investPct / 100) * settings.income);
    const cashGoal = Math.max(0, saveGoal - investGoal);
    const curComplete = !!(
      (rec?.savedDone || saveGoal <= 0 || budget.saved >= Math.max(1, cashGoal * 0.95)) &&
      (rec?.investedDone || investGoal <= 0 || budget.invested >= Math.max(1, investGoal * 0.95))
    );
    return computePayYourselfFirstStreak(settings.payYourselfFirst ?? {}, cid, curComplete);
  }, [cycle.start, settings.payYourselfFirst, settings.savingsPct, settings.investPct, settings.income, budget.saved, budget.invested]);
  /** Every synced transaction, for the Transactions screen's own date range. */
  const allTxs = useMemo(() => txViews(all, all, { recat, links, shares, cycle, subs, ownNames }).txs, [all, recat, links, shares, cycle, subs, ownNames]);
  const removedTxs = useMemo(
    () => txViews(imported.filter(t => removedIds.has(t.id)), imported, { recat, links, shares, cycle }).txs,
    [imported, removedIds, recat, links, shares, cycle],
  );
  const ready = !!gmail.label_name;

  // Phones: swipe sideways between tabs; pull down from the top to sync Gmail.
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const [syncingNow, setSyncingNow] = useState(false);
  const [liveSyncError, setLiveSyncError] = useState<SyncApiError | null>(null);
  const [tabDir, setTabDir] = useState<-1 | 0 | 1>(0);
  const pullSync = async () => {
    if (!ready) return setGmailOpen(true);
    setSyncingNow(true);
    setLiveSyncError(null);
    setSyncNote('Syncing…');
    try {
      const r = await syncNow();
      await refreshImports();
      const summary = formatSyncSummary(r, false);
      haptic(summary.outcome === 'parse_error' ? 'warn' : 'success', settings.quietMode);
      setSyncNote(summary.headline);
    } catch (err) {
      const apiErr = classifyClientSyncError(err);
      setLiveSyncError(apiErr);
      await refreshImports().catch(() => {});
      haptic('warn', settings.quietMode);
      setSyncNote(`Sync API error — ${apiErr.message.slice(0, 70)}`);
    } finally {
      setSyncingNow(false);
    }
    setTimeout(() => setSyncNote(null), 2600);
  };
  /** Phones: the header sticks to the top; what else sticks (Transactions' filters) sits under it. */
  // A state ref: the header appears after loading, and the effect must see it when it does.
  const [header, headerRef] = useState<HTMLElement | null>(null);
  const phone = useIsPhone();
  useEffect(() => {
    const el = header;
    const root = document.documentElement.style;
    if (!el || !phone) return void root.setProperty('--sticky-top', '0px');
    const ro = new ResizeObserver(() => root.setProperty('--sticky-top', Math.floor(el.getBoundingClientRect().height) + 'px'));
    ro.observe(el);
    return () => ro.disconnect();
  }, [header, phone]);

  const [navCollapsed, setNavCollapsed] = useState(false);
  useEffect(() => {
    if (!phone) {
      setNavCollapsed(false);
      return;
    }
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = Math.max(0, window.scrollY);
      const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      if (y <= 48) {
        setNavCollapsed(false);
        lastY = y;
        return;
      }
      // Ignore iOS rubber-band overscroll near the bottom edge.
      if (maxY > 0 && y >= maxY - 24) {
        lastY = y;
        return;
      }
      const dy = y - lastY;
      if (dy > 14 && y > 64) {
        setNavCollapsed(true);
        lastY = y;
      } else if (dy < -14) {
        setNavCollapsed(false);
        lastY = y;
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [phone]);

  const setTab = useCallback((t: Tab) => {
    storage.setRaw(KEYS.tab, t);
    if (t !== 'invest') clearJournalHash();
    setNavCollapsed(false);
    const list = phone ? MOBILE_TABS : TABS;
    setTabState(prev => {
      const a = list.findIndex(x => x.key === prev);
      const b = list.findIndex(x => x.key === t);
      setTabDir(b > a ? 1 : b < a ? -1 : 0);
      return t;
    });
    window.scrollTo({ top: 0 });
  }, [phone]);

  const { pull, handlers } = usePageGestures({
    onSwipe: dir => {
      const list = phone ? MOBILE_TABS : TABS;
      const next = list[list.findIndex(x => x.key === tab) + dir];
      if (next) setTab(next.key);
    },
    onPull: pullSync,
    quiet: settings.quietMode,
  });
  const syncBtn = getSyncButtonState(gmail, { syncing: syncingNow, liveError: liveSyncError });
  const setNav = (mini: boolean) => {
    storage.setRaw(KEYS.nav, mini ? 'mini' : 'full');
    setCollapsed(mini);
  };
  const showTransactions = useCallback(
    (cat: string, extra?: { q?: string; date?: string }) => {
      setTxFilter(extra?.date ? { range: 'custom', from: extra.date, to: extra.date, cat, q: extra.q ?? '' } : { range: 'cycle', cat, q: extra?.q ?? '' });
      setTab('tx');
    },
    [setTab],
  );
  const showCategory = useCallback(
    (name: string) => {
      setOpenCat(name);
      setTab('categories');
    },
    [setTab],
  );

  // Honor a 1-tap shortcut picked on the loading screen right after the Maxie portal reveal completes.
  useEffect(() => {
    if (isBooting || !bootDestination) return;
    if (bootDestination === 'chat') {
      setChat({});
    } else if (bootDestination === 'buffer') {
      setTxFilter({ range: 'cycle', cat: 'Buffer', q: '' });
      setTab('tx');
    }
    clearBootDestination();
  }, [isBooting, bootDestination, clearBootDestination, setTxFilter, setTab]);


  const current = TABS.find(t => t.key === tab)!;
  const mobileActiveIdx = Math.max(0, MOBILE_TABS.findIndex(t => t.key === tab));
  const rule = paydayRule();
  const nextShift = paydayShiftInfo(cycle.next, rule);
  const nextNote = nextShift.shifted ? ` (${ordinal(nextShift.targetDay)} is ${nextShift.rawDate.toLocaleDateString('en-GB', { weekday: 'long' })})` : '';

  // On mobile, Ask Maxie opens as its own standalone page so nothing underneath can bleed through the iOS keyboard.
  if (phone && chat) {
    return (
      <PlansProvider value={plansCtx}>
        <Suspense fallback={<LoadingPill overlay delayed label="Opening Maxie…" />}>
          <Chat
            cycle={cycle}
            budget={budget}
            allTxs={allTxs}
            fixedBills={fixedBillStatuses}
            wealth={wealth}
            impulse={impulse}
            fortDip={fortDip}
            lifestyleCreep={lifestyleCreep}
            pyfStreak={pyfStreak}
            ask={chat.ask}
            onClose={() => setChat(null)}
            pageMode
          />
        </Suspense>
      </PlansProvider>
    );
  }

  return (
    <PlansProvider value={plansCtx}>
    <div className={`${s.shell} ${collapsed ? s.collapsed : ''}`}>
      <aside className={s.sideFull} aria-label="Main navigation">
        <div className={s.brandRow}>
          <Logo size={32} interactive />
          <span className={s.brandText}>Maxie</span>
          <button type="button" className={s.miniBtn} onClick={() => setNav(true)} title="Minimize sidebar" aria-label="Minimize sidebar">
            <Icon d={IC.chevLeft} size={16} />
          </button>
        </div>
        <nav className={s.navList}>
          {TABS.map(t => (
            <button
              key={t.key}
              type="button"
              className={tab === t.key ? s.navItemActive : s.navItem}
              aria-current={tab === t.key ? 'page' : undefined}
              onMouseEnter={() => preloadTab(t.key)}
              onFocus={() => preloadTab(t.key)}
              onClick={() => setTab(t.key)}
            >
              <Icon d={t.icon} size={18} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <button type="button" className={s.navItem} onMouseEnter={preloadSettings} onFocus={preloadSettings} onClick={() => setSettingsOpen(true)}>
            <Icon d={IC.settings} size={18} />
            <span>Settings</span>
          </button>
        </div>
      </aside>

      <aside className={s.sideRail} aria-label="Main navigation">
        <Logo size={36} interactive />
        <nav style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {TABS.map(t => (
            <button
              key={t.key}
              type="button"
              className={tab === t.key ? s.railBtnActive : s.railBtn}
              aria-current={tab === t.key ? 'page' : undefined}
              onMouseEnter={() => preloadTab(t.key)}
              onFocus={() => preloadTab(t.key)}
              onClick={() => setTab(t.key)}
              title={t.label}
              aria-label={t.label}
            >
              <Icon d={t.icon} size={20} />
            </button>
          ))}
        </nav>
        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button type="button" className={`${s.railBtn} ${s.expandOnly}`} onClick={() => setNav(false)} title="Expand sidebar" aria-label="Expand sidebar">
            <Icon d={IC.chevRight} size={20} />
          </button>
          <button type="button" className={s.railBtn} onMouseEnter={preloadSettings} onFocus={preloadSettings} onClick={() => setSettingsOpen(true)} title="Settings" aria-label="Settings">
            <Icon d={IC.settings} size={20} />
          </button>
        </div>
      </aside>

      <nav className={s.bottomNav} data-collapsed={navCollapsed || undefined} aria-label="Main navigation">
        <span className={s.bottomNavPill} aria-hidden="true" style={{ transform: `translateX(${mobileActiveIdx * 100}%)` }} />
        {MOBILE_TABS.map(t => (
          <button
            key={t.key}
            type="button"
            className={tab === t.key ? s.bottomBtnActive : s.bottomBtn}
            data-home={t.key === 'summary' || undefined}
            title={navCollapsed && t.key === 'summary' ? 'Show navigation' : t.label}
            aria-label={navCollapsed && t.key === 'summary' ? 'Show navigation' : t.label}
            aria-current={tab === t.key ? 'page' : undefined}
            onMouseEnter={() => preloadTab(t.key)}
            onFocus={() => preloadTab(t.key)}
            onClick={() => {
              if (navCollapsed) {
                haptic('tick', settings.quietMode);
                setNavCollapsed(false);
                return;
              }
              if (tab !== t.key) haptic('tick', settings.quietMode);
              setTab(t.key);
            }}
          >
            {t.key === 'summary' && (tab === 'summary' || navCollapsed) ? (
              <HomeFilledIcon size={23} />
            ) : (
              <Icon d={t.icon} size={22} strokeWidth={tab === t.key ? 2.25 : 1.8} />
            )}
          </button>
        ))}
      </nav>

      <main className={s.main} {...handlers}>
        {(pull > 0 || syncNote) && (
          <div
            className={s.pullNote}
            data-ready={pull >= PULL_TO_SYNC || !!syncNote || undefined}
            role="status"
            style={{ transform: `translate(-50%, ${Math.min(pull / 2, 56)}px)` }}
          >
            <span className={s.pullMascot} aria-hidden="true">
              <Logo size={22} mood={syncNote ? 'happy' : pull >= PULL_TO_SYNC ? 'wink' : 'curious'} />
            </span>
            <span>{syncNote ?? (pull >= PULL_TO_SYNC ? 'Release to sync!' : 'Pull to sync')}</span>
          </div>
        )}
        <div className={s.content}>
          <header ref={headerRef} className={s.header}>
            <div className={s.headerTitle}>
              <div className={s.headerLine}>
                <h1 className={s.h1}>{current.label}</h1>
                <span className={s.label}>
                  <span className={s.desktopOnly}>
                    Cycle {dayMonth(cycle.start)} – {dayMonth(cycle.end)},&nbsp;
                  </span>
                  Day {cycle.dayN} of {cycle.cycleDays}
                </span>
              </div>
              <span className={s.cycleProgress} role="progressbar" aria-label="Pay cycle" aria-valuemin={1} aria-valuemax={cycle.cycleDays} aria-valuenow={cycle.dayN}>
                <span style={{ width: `${(cycle.dayN / cycle.cycleDays) * 100}%` }} />
              </span>
            </div>
            {/* Phones show payday in the Summary card instead. */}
            <span className={`${s.badgeAccent} ${s.desktopOnly}`}>
              Next payday {dayLabel(cycle.next)}
              {nextNote}
              {cycle.daysLeft <= 2 && budget.spent <= budget.budget ? ' — finishing strong' : ''}
            </span>
            <div className={s.headerActions}>
              <button
                type="button"
                className={s.chip}
                onMouseEnter={preloadChat}
                onFocus={preloadChat}
                onClick={() => setChat({})}
                aria-label="Ask Maxie"
                title="Ask Maxie about your spending (⌘K / Ctrl+K)"
              >
                <span className={s.purrMark} aria-hidden="true">
                  <Logo size={18} />
                </span>
                <span className={s.desktopOnly}>Ask Maxie</span>
              </button>
              <button
                type="button"
                className={`${s.chip} ${s.syncChip}`}
                data-sync-state={syncBtn.state}
                data-sync-tone={syncBtn.tone}
                onMouseEnter={preloadGmail}
                onFocus={preloadGmail}
                onClick={() => setGmailOpen(true)}
                title={syncBtn.detail}
                aria-label={syncBtn.label}
              >
                <span className={syncBtn.state === 'syncing' ? s.syncSpin : s.syncIconWrap} aria-hidden="true">
                  <Icon d={syncBtn.icon === 'alert' ? IC.alert : syncBtn.icon === 'check' ? IC.check : IC.refresh} size={14} />
                </span>
                <span className={s.desktopOnly}>{syncBtn.label}</span>
              </button>
              <button
                type="button"
                className={`${s.chip} ${s.mobileOnly}`}
                onMouseEnter={preloadSettings}
                onFocus={preloadSettings}
                onClick={() => setSettingsOpen(true)}
                aria-label="Settings"
                title="Settings"
              >
                <Icon d={IC.settings} size={14} />
              </button>
            </div>
          </header>

          {saveError && (
            <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--red-tint)', color: 'var(--red-ink)', borderRadius: 10, padding: '12px 16px', fontSize: 14 }}>
              <span style={{ marginRight: 'auto' }}>{saveError}</span>
              <button type="button" className={s.btnGhost} style={{ color: 'inherit', padding: '0 8px' }} onClick={dismissError}>
                Dismiss
              </button>
            </div>
          )}

          {(!ready || txRows.length === 0) && tab !== 'invest' && !(tab === 'summary' && !settings.quickStartDismissed) && (
            <div className={s.note} style={{ background: 'var(--accent-tint)', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <span style={{ marginRight: 'auto' }}>
                {!ready
                  ? 'Connect Gmail to auto-scan your bank & app receipts — zero labels or filters needed.'
                  : 'No receipts in this pay cycle yet. Press Sync now or check Gmail settings.'}
              </span>
              <button type="button" className={s.btnPrimary} onClick={() => setGmailOpen(true)}>
                {!ready ? 'Connect Gmail' : 'Open Gmail sync'}
              </button>
            </div>
          )}

          {/* Each tab glides in gently in the direction you moved (or fades in when reduced motion / quiet mode). */}
          <div
            key={tab}
            className={settings.quietMode || tabDir === 0 ? 'fade-in' : tabDir > 0 ? s.tabEnterNext : s.tabEnterPrev}
            style={{ display: 'flex', flexDirection: 'column', gap: 24, minWidth: 0 }}
          >
            {tab === 'summary' && (
              <Summary
                cycle={cycle}
                budget={budget}
                wealth={wealth}
                impulse={impulse}
                fortDip={fortDip}
                lifestyleCreep={lifestyleCreep}
                pyfStreak={pyfStreak}
                onOpenCategory={showCategory}
                onOpenCategories={() => {
                  setOpenCat(null);
                  setTab('categories');
                }}
                onOpenPlan={() => {
                  setPlanView('this');
                  setTab('plan');
                }}
                onOpenInvest={() => setTab('invest')}
                onOpenGmail={() => setGmailOpen(true)}
                onOpenSettings={() => setSettingsOpen(true)}
                onDismissBill={dismissBill}
                onMarkBillPaid={markBillPaid}
                onShowTransactions={patch => {
                  setTxFilter({ cat: '', q: '', ...patch });
                  setTab('tx');
                }}
                onPlanNext={() => {
                  setPlanView('next');
                  setTab('plan');
                }}
                onAskMaxie={ask => setChat({ ask })}
              />
            )}
            {tab === 'categories' && (
              <Suspense fallback={<ScreenSkeleton variant="categories" />}>
                <Categories
                  cycle={cycle}
                  budget={budget}
                  allTxs={allTxs}
                  allRaw={all}
                  fixedBillStatuses={fixedBillStatuses}
                  subBills={subBills}
                  catOf={catOf}
                  open={openCat}
                  setOpen={setOpenCat}
                  onShowTransactions={showTransactions}
                  onEditCategory={name => setCatDialog({ editing: name })}
                  onNewCategory={() => setCatDialog({})}
                  onAskMaxie={ask => setChat({ ask })}
                />
              </Suspense>
            )}
            {tab === 'tx' && (
              <Suspense fallback={<ScreenSkeleton variant="list" />}>
                <Activity cycle={cycle} budget={budget} allTxs={allTxs} removedTxs={removedTxs} onRemove={removeTx} filter={txFilter} setFilter={setTxFilter} onRecat={setOverride} onLink={setLink} onShare={setShare} onDismissBill={dismissBill} onMarkBillPaid={markBillPaid} fixedBillStatuses={fixedBillStatuses} subscriptions={subscriptions} plans={plans} />
              </Suspense>
            )}
            {tab === 'plan' && (
              <Suspense fallback={<ScreenSkeleton variant="plan" />}>
                <SavingsPlan
                  cycle={cycle}
                  budget={budget}
                  wealth={wealth}
                  impulse={impulse}
                  fortDip={fortDip}
                  lifestyleCreep={lifestyleCreep}
                  onOpenInvest={() => setTab('invest')}
                  onShowTransactions={showTransactions}
                  view={planView}
                  setView={setPlanView}
                  next={nextCycle}
                  nextKnown={nextKnown}
                >
                  <InstallmentsAhead cycle={cycle} monthlyAssetAdded={wealth.monthlyAssetAdded} />
                  <Subscriptions budget={budget} states={subStates} txs={all} catOf={catOf} fixedBillStatuses={fixedBillStatuses} />
                </SavingsPlan>
              </Suspense>
            )}
            {tab === 'invest' && (
              <Suspense fallback={<PortfolioSkeleton />}>
                <Invest cycle={cycle} wealth={wealth} budget={budget} impulse={impulse} />
              </Suspense>
            )}
          </div>
        </div>
      </main>

      {!isBooting && (onboardingReplay || resumeOnboarding || (!onboardingDismissed && !settings.onboardingDone && txRows.length === 0 && !gmail.label_name)) && (
        <Suspense fallback={<LoadingPill overlay delayed label="Preparing setup…" />}>
          <OnboardingWizard
            initialStep={resumeOnboarding ? 2 : 1}
            googleNotice={googleNotice}
            onDone={() => {
              setOnboardingReplay(false);
              setResumeOnboarding(false);
              setOnboardingDismissed(true);
            }}
          />
        </Suspense>
      )}
      {gmailOpen && (
        <Suspense fallback={<LoadingPill overlay delayed label="Opening email sync…" />}>
          <GmailDialog
            notice={googleNotice}
            onClose={() => setGmailOpen(false)}
            onSyncBusy={setSyncingNow}
            onSyncError={setLiveSyncError}
          />
        </Suspense>
      )}
      {billUndo && (
        <Toast
          text={billUndo.text}
          action="Undo"
          onAction={() => {
            billUndo.run();
            setBillUndo(null);
          }}
          onClose={() => setBillUndo(null)}
        />
      )}
      {chat && (
        <Suspense fallback={<LoadingPill overlay delayed label="Opening Maxie…" />}>
          <Chat
            cycle={cycle}
            budget={budget}
            allTxs={allTxs}
            fixedBills={fixedBillStatuses}
            wealth={wealth}
            impulse={impulse}
            fortDip={fortDip}
            lifestyleCreep={lifestyleCreep}
            pyfStreak={pyfStreak}
            ask={chat.ask}
            onClose={() => setChat(null)}
          />
        </Suspense>
      )}
      {settingsOpen && (
        <Suspense fallback={<LoadingPill overlay delayed label="Opening settings…" />}>
          <SettingsDialog
            email={email}
            onClose={() => setSettingsOpen(false)}
            onReplayOnboarding={() => setOnboardingReplay(true)}
            onOpenGmail={() => {
              setSettingsOpen(false);
              setGmailOpen(true);
            }}
            onEditCategory={name => {
              // Close Settings so the category editor opens cleanly on its own.
              setSettingsOpen(false);
              setCatDialog({ editing: name });
            }}
          />
        </Suspense>
      )}
      {catDialog && <CategoryDialog editing={catDialog.editing} onClose={() => setCatDialog(null)} />}
      {scheduleKey && <ScheduleModal planKey={scheduleKey} onClose={() => setScheduleKey(null)} />}
    </div>
    </PlansProvider>
  );
}

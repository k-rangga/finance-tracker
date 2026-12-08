import type { CSSProperties, ReactNode } from 'react';
import { useEffect, useState } from 'react';
import s from '../styles/ui.module.css';
import { IC, Icon } from '../components/Icon';
import { Logo, type MaxieMood } from '../components/Logo';
import { MaxieNote } from './categoryCards';
import { storage } from '../lib/storage';
import { Celebrate, useCountUp } from '../components/Delight';
import { cycleKey, hasPlan, nextCycleOf } from '../lib/cyclePlans';
import { changeBadge, isEverydaySpend, type Budget, type TxView } from '../lib/budget';
import type { Cycle } from '../lib/cycle';
import { billLandingDay, paceInsight, weekendSafeSplit } from '../lib/pace';
import { addDays, dayLabel, dayMonth, fmtApproxRange, fmtShort, pc, sum, tidyName, toISO } from '../lib/format';
import { haptic } from '../lib/haptics';
import { useData, useIsBooting } from '../lib/data';
import { useSettings } from '../lib/settings';
import { useIsPhone } from '../lib/media';
import { C } from '../lib/tokens';
import { categoryByName, SAVINGS_CATEGORY, SAVINGS_TARGET_PCT, TRANSFER_CATEGORY } from '../data/categories';
import type { Bill } from '../data/transactions';
import { UpcomingBills } from '../components/UpcomingBills';
import { nextDue } from '../lib/cards';
import type { ActivityFilter } from './Activity';
import { TargetIcon } from './categoriesExtras';
import { CycleStoryModal, resolveVignetteScene, VignetteSvg } from './SummaryRituals';
import { preloadCycleStoryLazy } from './story3d/lazyPreload';
import { WealthCompactStrip } from './WealthSection';
import { useLiveAtmosphere } from '../lib/useAtmosphere';
import type { FortAssetsAlert, ImpulseSummary, LifestyleCreepSignal, WealthSnapshot } from '../lib/wealth';

type TxPatch = Pick<ActivityFilter, 'range'> & Partial<ActivityFilter>;

/** Nice linear Y-axis ticks and headroom max for the daily bar chart. */
function computeDailyScale(rawMax: number): { maxVal: number; ticks: number[] } {
  if (rawMax <= 0) return { maxVal: 1, ticks: [] };
  const base = 10 ** Math.floor(Math.log10(rawMax));
  const candidates = [0.25, 0.5, 1, 2, 2.5, 5, 10].map(m => m * base);
  const step = candidates.find(s => Math.floor((rawMax * 1.02) / s) <= 3) ?? candidates[candidates.length - 1];
  const ticks: number[] = [];
  for (let v = step; v <= rawMax * 1.04 && ticks.length < 4; v += step) {
    ticks.push(v);
  }
  const topTick = ticks[ticks.length - 1] ?? rawMax;
  const maxVal = Math.max(rawMax * 1.18, topTick * 1.16, 1);
  return { maxVal, ticks };
}

/** Ultra-compact bar chart value label (e.g. `807k`, `2,9M`, `$450`) so narrow bars never collide. */
function compactBarVal(v: number, currency: 'IDR' | 'USD'): string {
  const a = Math.abs(v);
  if (currency === 'USD') {
    if (a >= 999_500) return '$' + (Math.round((a / 1e6) * 10) / 10).toString().replace(/\.0$/, '') + 'M';
    if (a >= 1_000) return '$' + (Math.round((a / 1e3) * 10) / 10).toString().replace(/\.0$/, '') + 'k';
    return '$' + Math.round(a);
  }
  if (a >= 999_500_000) return (Math.round((a / 1e9) * 10) / 10).toFixed(1).replace('.', ',').replace(/,0$/, '') + 'B';
  if (a >= 999_500) return (Math.round((a / 1e6) * 10) / 10).toFixed(1).replace('.', ',').replace(/,0$/, '') + 'M';
  if (a >= 1_000) return Math.round(a / 1e3) + 'k';
  return String(Math.round(a));
}

type SummaryProps = {
  cycle: Cycle;
  budget: Budget;
  wealth?: WealthSnapshot;
  impulse?: ImpulseSummary;
  fortDip?: FortAssetsAlert | null;
  lifestyleCreep?: LifestyleCreepSignal | null;
  pyfStreak?: number;
  onOpenCategory: (name: string) => void;
  onOpenCategories: () => void;
  onOpenPlan?: () => void;
  onOpenInvest?: () => void;
  onOpenGmail?: () => void;
  onOpenSettings?: () => void;
  /** Skip or remove an upcoming bill for this cycle. */
  onDismissBill: (b: Bill) => void;
  /** 1-tap mark a fixed bill as paid for this cycle. */
  onMarkBillPaid?: (b: Bill) => void;
  /** Open Transactions with a range/category/date filter. */
  onShowTransactions: (patch: TxPatch) => void;
  /** Open Plan on the next cycle. */
  onPlanNext: () => void;
  /** Open Ask Maxie, optionally pre-asking a contextual question. */
  onAskMaxie: (ask?: string) => void;
};

/**
 * The cycle at a glance, charts first: one unified Maxie companion bar (vignette, greeting, and Cycle Story),
 * what's left, three warm interactive tiles, wealth runway pulse, spending by day, where the money went (treemap),
 * upcoming bills, and recent activity.
 */
export function Summary({
  cycle,
  budget: b,
  wealth,
  impulse,
  fortDip,
  lifestyleCreep,
  pyfStreak,
  onOpenCategory,
  onOpenCategories,
  onOpenPlan,
  onOpenInvest,
  onOpenGmail,
  onOpenSettings,
  onDismissBill,
  onMarkBillPaid,
  onShowTransactions,
  onPlanNext,
  onAskMaxie,
}: SummaryProps) {
  const { ofIncome, settings } = useSettings();
  const isBooting = useIsBooting();
  const phone = useIsPhone();
  const id = toISO(cycle.start);
  const todayISO = toISO(cycle.today);
  const storyKey = `moneyTracker.storySeen.${todayISO}`;
  const [storyOpen, setStoryOpen] = useState(false);
  const [spendTab, setSpendTab] = useState<'day' | 'category'>('day');

  // Defer 3D valley warm-up until browser idle after boot completes so initial startup stays snappy.
  useEffect(() => {
    if (phone || isBooting) return;
    let idleId: number | null = null;
    let timerId: number | null = null;
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const trigger = () => {
      void preloadCycleStoryLazy();
    };
    if (typeof w.requestIdleCallback === 'function') {
      idleId = w.requestIdleCallback(trigger, { timeout: 1800 });
    } else {
      timerId = window.setTimeout(trigger, 900);
    }
    return () => {
      if (idleId !== null && typeof w.cancelIdleCallback === 'function') w.cancelIdleCallback(idleId);
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [phone, isBooting]);

  const preloadStory = () => {
    void preloadCycleStoryLazy();
  };

  // Open the 4-card Cycle Story pop-up gently on desktop first visit of the day (kept user-initiated on phones so boot stays instant).
  useEffect(() => {
    if (phone || isBooting || settings.quietMode || b.txs.length === 0) return;
    if (storage.getRaw(storyKey)) return;
    const t = setTimeout(() => {
      storage.setRaw(storyKey, '1');
      setStoryOpen(true);
    }, 320);
    return () => clearTimeout(t);
  }, [phone, isBooting, storyKey, settings.quietMode, b.txs.length]);

  const target = ofIncome(SAVINGS_TARGET_PCT);
  const scrollToBills = () => document.getElementById('summary-bills')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return (
    <div className={s.sxSumGrid}>
      <Celebrate id={id + '.payday'} when={!isBooting && cycle.dayN === 1} />
      <Celebrate id={id + '.saved'} when={!isBooting && target > 0 && b.saved >= target} />
      <Celebrate id={id + '.under'} when={!isBooting && cycle.daysLeft <= 1 && b.spent <= b.budget} />
      <MaxieGreeting
        cycle={cycle}
        budget={b}
        target={target}
        onAskMaxie={onAskMaxie}
        onOpenStory={() => {
          haptic('tap', settings.quietMode);
          setStoryOpen(true);
        }}
        onPreloadStory={preloadStory}
      />
      <QuickStartChecklist
        txCount={b.txs.length}
        onOpenGmail={onOpenGmail}
        onOpenSettings={onOpenSettings}
        onAskMaxie={onAskMaxie}
      />
      {cycle.daysLeft <= 4 && <PlanNextNudge cycle={cycle} planned={hasPlan(settings.cyclePlans?.[cycleKey(nextCycleOf(cycle))])} onOpen={onPlanNext} />}
      <CycleLine cycle={cycle} budget={b} />
      <Tiles
        budget={b}
        onSavings={() => onShowTransactions({ range: 'cycle', cat: b.saved > 0 ? SAVINGS_CATEGORY : TRANSFER_CATEGORY })}
        onBills={scrollToBills}
      />
      {wealth && impulse && (
        <WealthCompactStrip
          wealth={wealth}
          impulse={impulse}
          fortDip={fortDip ?? null}
          lifestyleCreep={lifestyleCreep ?? null}
          pyfStreak={pyfStreak ?? 0}
          onOpenPlan={onOpenPlan ?? onPlanNext}
          onOpenInvest={onOpenInvest ?? onOpenCategories}
          onAskMaxie={onAskMaxie}
        />
      )}
      <SpendingCard
        tab={spendTab}
        onTabChange={setSpendTab}
        cycle={cycle}
        budget={b}
        onOpenDay={iso => onShowTransactions({ range: 'custom', from: iso, to: iso })}
        onOpenCategory={onOpenCategory}
        onOpenCategories={onOpenCategories}
      />
      <UpcomingBills id="summary-bills" cycle={cycle} bills={b.bills} limit={5} compact onDismiss={onDismissBill} onMarkPaid={onMarkBillPaid} />
      <Recent
        budget={b}
        cycle={cycle}
        onSeeAll={range => onShowTransactions({ range })}
        onOpenTx={t => onShowTransactions({ range: 'custom', from: toISO(t.date), to: toISO(t.date), cat: categoryByName(t.cat) ? t.cat : '' })}
      />
      <CycleStoryModal cycle={cycle} budget={b} wealth={wealth} pyfStreak={pyfStreak} open={storyOpen} onClose={() => setStoryOpen(false)} />
    </div>
  );
}

/** Consecutive completed days (ending yesterday) where variable spending stayed within daily target. */
function smoothStreakDays(cycle: Cycle, b: Budget): number {
  const varLimit = sum(b.cats.filter(c => c.type === 'variable').map(c => c.limit));
  const dailyTarget = varLimit > 0 ? varLimit / Math.max(1, cycle.cycleDays) : b.safeDay;
  if (dailyTarget <= 0 || cycle.dayIdx < 3) return 0;
  const byDay = new Array<number>(cycle.dayIdx).fill(0);
  for (const t of b.txs) {
    if (t.offset >= 0 && t.offset < cycle.dayIdx && isEverydaySpend(t)) {
      byDay[t.offset] += t.net;
    }
  }
  let streak = 0;
  for (let d = cycle.dayIdx - 1; d >= 0; d--) {
    if (byDay[d] <= dailyTarget * 1.05) streak++;
    else break;
  }
  return streak;
}

/**
 * Unified Maxie Companion Bar: combines Maxie's living Husky window scene, personalized daily greeting,
 * optional zero-spend pledge, and the Cycle Story replay trigger into one clean strip.
 */
function MaxieGreeting({
  cycle,
  budget: b,
  target,
  onAskMaxie,
  onOpenStory,
  onPreloadStory,
}: {
  cycle: Cycle;
  budget: Budget;
  target: number;
  onAskMaxie: (ask?: string) => void;
  onOpenStory: () => void;
  onPreloadStory?: () => void;
}) {
  const { short, settings } = useSettings();
  const id = settings.maxieLanguage === 'id';
  const name = settings.name.trim();
  const pledgeKey = `moneyTracker.zeroPledge.${toISO(cycle.today)}`;
  const [pledged, setPledged] = useState(() => storage.get<boolean>(pledgeKey, false));
  const [pledgePop, setPledgePop] = useState(false);
  useEffect(() => {
    setPledged(storage.get<boolean>(pledgeKey, false));
  }, [pledgeKey]);
  useEffect(() => {
    if (!pledgePop) return;
    const t = setTimeout(() => setPledgePop(false), 1400);
    return () => clearTimeout(t);
  }, [pledgePop]);

  const togglePledge = () => {
    setPledged(prev => {
      const next = !prev;
      storage.set(pledgeKey, next);
      if (next) {
        haptic('success', settings.quietMode);
        if (!settings.quietMode) setPledgePop(true);
      } else {
        haptic('tick', settings.quietMode);
        setPledgePop(false);
      }
      return next;
    });
  };

  const { atmosphere, now } = useLiveAtmosphere();
  const hr = now.getHours();
  const isChristmas = atmosphere.season === 'christmas';
  const baseSalutation = isChristmas
    ? id
      ? hr < 11
        ? 'Selamat pagi Natal'
        : hr < 18
          ? 'Selamat hari Natal'
          : 'Selamat malam Natal'
      : hr < 12
        ? 'Warm holiday morning'
        : hr < 18
          ? 'Warm holiday afternoon'
          : 'Cozy holiday evening'
    : id
      ? hr < 11
        ? 'Selamat pagi'
        : hr < 15
          ? 'Selamat siang'
          : hr < 19
            ? 'Selamat sore'
            : 'Selamat malam'
      : hr < 12
        ? 'Good morning'
        : hr < 18
          ? 'Good afternoon'
          : 'Good evening';
  const salutation = `${baseSalutation}${name ? `, ${name}` : ''}!`;
  const left = b.budget - b.spent - b.fixedDue;
  // Everyday spending only: paying a bill doesn't break a zero-spend day.
  const todaySpend = sum(b.txs.filter(t => t.offset === cycle.dayIdx && isEverydaySpend(t)).map(t => t.net));
  const yesterdaySpend =
    cycle.dayIdx > 0
      ? sum(b.txs.filter(t => t.offset === cycle.dayIdx - 1 && isEverydaySpend(t)).map(t => t.net))
      : null;
  const yesterdayPledged = cycle.dayIdx > 0 && storage.get<boolean>(`moneyTracker.zeroPledge.${toISO(addDays(cycle.today, -1))}`, false);
  const keptYesterday = yesterdayPledged && yesterdaySpend === 0;
  const recentSavings = b.txs.some(t => t.isSavings && t.offset >= Math.max(0, cycle.dayIdx - 1));
  const streak = smoothStreakDays(cycle, b);
  const sceneInfo = resolveVignetteScene({
    cycle,
    budget: b,
    target,
    streak,
    todaySpend,
    now,
    weather: atmosphere.weather,
    season: atmosphere.season,
  });

  const insight = paceInsight({
    budget: b.budget,
    projTotal: b.projTotal,
    oneOffs: b.proj.oneOffs,
    remainingVar: b.proj.remainingVar,
    daysLeft: cycle.daysLeft,
    dayN: cycle.dayN,
    cycleDays: cycle.cycleDays,
    cats: b.cats,
  });

  let mood: MaxieMood = 'happy';
  let line = '';
  let quickAsk: string | undefined;
  if (cycle.dayN === 1) {
    mood = 'happy';
    line = id
      ? `Selamat gajian${name ? `, ${name}` : ''}. Siklus baru, lembaran bersih — semoga bulan ini terasa ringan.`
      : `Happy payday${name ? `, ${name}` : ''}. Fresh cycle, clean slate — wishing you a steady month ahead.`;
  } else if (left < 0) {
    mood = 'steady';
    line = id
      ? `${salutation} Siklus ini sedikit di atas rencana sebesar ${short(-left)} — tidak perlu buru-buru, kita atur pelan-pelan ya.`
      : `${salutation} Slightly above plan by ${short(-left)} — no rush, we can ease it back one day at a time.`;
    quickAsk = id ? 'Kenapa siklus ini di atas rencana dan gimana cara aturnya?' : 'Why am I above plan and how do I ease back?';
  } else if (cycle.daysLeft <= 3 && left >= 0) {
    mood = 'happy';
    line = id
      ? `${salutation} Tinggal ${cycle.daysLeft + 1} hari menuju gajian dengan sisa ${short(left)} — penutup yang tenang dan rapi.`
      : `${salutation} Just ${cycle.daysLeft + 1} days to payday with ${short(left)} to spare — a calm, steady finish.`;
  } else if (insight.tier === 'over' && insight.oneOffExplains) {
    mood = 'happy';
    line = id
      ? `${salutation} Ritme harianmu tetap tenang — proyeksi agak tinggi hanya karena transaksi besar ${short(b.proj.oneOffs)} sekali jalan.`
      : `${salutation} Your everyday pace is steady — the projection only edges over because of ${short(b.proj.oneOffs)} in one-offs.`;
  } else if (insight.tier === 'over' && insight.trimPerDay > 0) {
    mood = 'steady';
    const driverNoteId = insight.topDriver ? ` (terutama ${insight.topDriver.name})` : '';
    const driverNoteEn = insight.topDriver ? ` (mostly ${insight.topDriver.name})` : '';
    line = id
      ? `${salutation} Proyeksi sedikit di atas rencana — kurangi sekitar ${short(insight.trimPerDay)}/hari${driverNoteId} supaya finis tetap aman.`
      : `${salutation} Heading a touch above plan — easing back ~${short(insight.trimPerDay)}/day${driverNoteEn} brings you right back on track.`;
    quickAsk = id ? 'Gimana cara ngerem pengeluaran dengan santai sampai gajian?' : 'How can I gently ease back spending until payday?';
  } else if (SAVINGS_TARGET_PCT > 0 && b.savedPct >= SAVINGS_TARGET_PCT && (cycle.dayN <= 4 || recentSavings)) {
    mood = 'happy';
    line = id
      ? `${salutation} Target tabungan ${SAVINGS_TARGET_PCT}% siklus ini sudah tercapai — langkah yang mantap.`
      : `${salutation} Savings goal reached — ${Math.round(b.savedPct)}% already set aside this cycle.`;
  } else if (streak >= 4) {
    mood = 'happy';
    line = id
      ? `${salutation} ${streak} hari berturut-turut berjalan mulus — ruang lega masih ${short(b.safeDay)} per hari.`
      : `${salutation} ${streak} calm days in a row — steady room ahead at ${short(b.safeDay)} a day.`;
  } else if (yesterdaySpend === 0 && cycle.dayN >= 2) {
    mood = 'happy';
    line = id
      ? `${salutation} Kemarin nol pengeluaran — ritme yang tenang untuk dibawa ke hari ini.`
      : `${salutation} Zero spend yesterday — quiet momentum to carry into today.`;
  } else if (insight.tier === 'calm' && b.budget > 0 && insight.spareBy >= b.budget * 0.08 && cycle.dayN >= 4) {
    mood = 'happy';
    line = id
      ? `${salutation} Ritmemu terasa tenang — proyeksi masih punya ruang lega ${short(insight.spareBy)} sampai gajian.`
      : `${salutation} Nicely paced — on track to finish with ${short(insight.spareBy)} to spare by payday.`;
  } else {
    mood = 'happy';
    line = id
      ? `${salutation} Semua masih lega di ${short(b.safeDay)} per hari sampai gajian nanti — semoga harimu tenang.`
      : `${salutation} Looking steady at ${short(b.safeDay)} a day until payday — hope today feels light.`;
  }

  const cheer =
    pledged && todaySpend === 0
      ? id
        ? 'Mode nol pengeluaran aktif.'
        : 'Zero-spend day active.'
      : left < 0
        ? id
          ? 'Pelan-pelan kita rapikan bersama.'
          : 'Easy to ease back together.'
        : streak >= 3
          ? id
            ? `${streak} hari berjalan mulus.`
            : `${streak} calm days in a row.`
          : id
            ? `Masih ada ${short(left)} ruang lega.`
            : `${short(left)} of breathing room.`;

  const hasActions = !settings.quietMode || todaySpend === 0 || !!quickAsk || keptYesterday;

  return (
    <section
      className={s.vigCard}
      data-wide
      data-scene={sceneInfo.scene}
      data-weather={sceneInfo.weather}
      data-season={sceneInfo.season}
      aria-label={`Maxie: ${sceneInfo.label}`}
    >
      {settings.quietMode ? (
        <Logo size={36} mood={mood} interactive followCursor cheer={cheer} />
      ) : (
        <button
          type="button"
          className={s.vigArtBtn}
          onMouseEnter={onPreloadStory}
          onFocus={onPreloadStory}
          onClick={onOpenStory}
          title={`${sceneInfo.label} — open Cycle story`}
          aria-label={`Open Cycle story (${sceneInfo.label})`}
        >
          <VignetteSvg
            scene={sceneInfo.scene}
            weather={sceneInfo.weather}
            plantStage={sceneInfo.plantStage}
            plantWilted={sceneInfo.plantWilted}
            isChristmas={sceneInfo.isChristmas}
          />
        </button>
      )}
      <div className={s.vigBody}>
        {!settings.quietMode && <span className={s.vigTag}>{sceneInfo.label}</span>}
        <p className={s.mxGreetingText}>{line}</p>
        {hasActions && (
          <div className={s.vigMetaRow}>
            {!settings.quietMode && (
              <button
                type="button"
                className={s.vigStoryBtn}
                onMouseEnter={onPreloadStory}
                onFocus={onPreloadStory}
                onClick={onOpenStory}
              >
                <Icon d={IC.sparkle} size={13} />
                {id ? 'Cerita siklus' : 'Cycle story'}
              </button>
            )}
            {todaySpend === 0 && (
              <button
                type="button"
                className={s.mxPledgeBtn}
                data-active={pledged || undefined}
                data-pop={pledgePop || undefined}
                aria-pressed={pledged}
                onClick={togglePledge}
              >
                {pledged ? <Icon d={IC.check} size={12} strokeWidth={2.4} /> : <TargetIcon size={13} />}
                {pledged
                  ? id
                    ? 'Hari nol pengeluaran aktif'
                    : 'Zero-spend day active'
                  : id
                    ? 'Target nol pengeluaran'
                    : 'Zero-spend day'}
              </button>
            )}
            {keptYesterday && (
              <span className={s.pledgeKeptBadge}>
                <Icon d={IC.check} size={11} strokeWidth={2.5} />
                {id ? 'Target kemarin tercapai' : 'Pledge kept yesterday'}
              </span>
            )}
            {quickAsk && (
              <button type="button" className={s.sxAttnPill} onClick={() => onAskMaxie(quickAsk)}>
                <Icon d={IC.sparkle} size={12} /> {id ? 'Tanya Maxie' : 'Ask Maxie'}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

// ---- shared bits ----

/** A chart card: serif title, optional inline metadata, right header control, subtitle, and body. */
function ChartCard({
  id,
  title,
  titleMeta,
  right,
  sub,
  children,
  wide,
  hero,
}: {
  id?: string;
  title: string;
  titleMeta?: ReactNode;
  right?: ReactNode;
  sub?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  hero?: boolean;
}) {
  return (
    <section id={id} className={s.sxChartCard} data-wide={wide || undefined} data-hero={hero || undefined} aria-label={title}>
      <div className={s.sxChartHead}>
        <div className={s.sxChartTitleGroup}>
          <h2 className={s.sxChartTitle}>{title}</h2>
          {titleMeta}
        </div>
        {right != null && <span className={s.sxChartRight}>{right}</span>}
      </div>
      {sub != null && <span className={s.sxChartSub}>{sub}</span>}
      {children}
    </section>
  );
}

/** How the cycle is going: under the pace for today, on it, or past it. */
function paceTone(spent: number, budget: number, expected: number) {
  if (budget > 0 && spent > budget) return { bar: C.red, ink: C.redInk };
  if (expected > 0 && spent > expected * 1.1) return { bar: C.amber, ink: C.amberInk };
  return { bar: 'var(--category-1)', ink: C.text };
}

// ---- this cycle: spending so far, and where it's heading ----

const CW = 320;
const CH = 120;

/**
 * What's left on top; below it, the running total of what you've spent (solid), an ideal-pace reference diagonal,
 * a dashed projection to payday at your pace so far plus the bills still to come, and your plan as a flat line.
 */
function CycleLine({ cycle, budget: b }: { cycle: Cycle; budget: Budget }) {
  const { settings, short, full } = useSettings();
  const idr = settings.currency === 'IDR';
  const [hover, setHover] = useState<number | null>(null);
  const [showTip, setShowTip] = useState(false);
  const left = b.budget - b.spent - b.fixedDue;
  const shownLeft = useCountUp(Math.abs(left), 700, 'summary.left');
  const tone = paceTone(b.spent, b.budget, b.paceToday);
  const tomorrowSafe = cycle.daysLeft > 0 && left > 0 ? left / cycle.daysLeft : 0;
  const wkSplit = weekendSafeSplit(left, cycle.daysLeft + 1, cycle.today.getDay(), b.proj.weekendRatio);
  const hasDayTip = tomorrowSafe > b.safeDay + 1 || wkSplit != null;
  const days = cycle.cycleDays;
  const today = Math.min(cycle.dayIdx, days - 1);
  const perDay = new Array<number>(days).fill(0);
  for (const t of b.txs) {
    if (t.offset >= 0 && t.offset < days && categoryByName(t.cat)) {
      // Fold any post-dated already-counted cycle transaction into today so the curve always reconciles with b.spent.
      perDay[Math.min(t.offset, today)] += t.net;
    }
  }
  const cum: number[] = [];
  perDay.reduce((acc, v, i) => (cum[i] = acc + v), 0);
  const spentNow = cum[today] ?? b.spent;
  const todaySpend = sum(b.txs.filter(t => t.offset === today && isEverydaySpend(t)).map(t => t.net));
  const todayCap = Math.max(0, b.safeDay);
  const todayPct = todayCap > 0 ? (todaySpend / todayCap) * 100 : todaySpend > 0 ? 100 : 0;
  const todayTone: 'calm' | 'near' | 'over' = todayCap > 0 && todaySpend > todayCap ? 'over' : todayPct >= 82 ? 'near' : 'calm';
  const end = Math.max(b.projTotal, spentNow);
  const endLow = Math.max(spentNow, spentNow + (b.proj.bandLow[days - 1] ?? 0));
  const endHigh = Math.max(end, spentNow + (b.proj.bandHigh[days - 1] ?? 0));
  const top = Math.max(b.budget, endHigh, 1) * 1.08;
  const x = (i: number) => (days > 1 ? (i / (days - 1)) * CW : 0);
  const y = (v: number) => CH - (v / top) * CH;
  const actual = cum.slice(0, today + 1).map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const area = `${actual} L${x(today).toFixed(1)} ${CH} L0 ${CH} Z`;

  // 3-tier calm tone: neutral (<= plan), warm amber (within 5% over), soft red (>5% over).
  const insight = paceInsight({
    budget: b.budget,
    projTotal: end,
    oneOffs: b.proj.oneOffs,
    remainingVar: b.proj.remainingVar,
    daysLeft: cycle.daysLeft,
    dayN: cycle.dayN,
    cycleDays: days,
    cats: b.cats,
  });
  const projStroke = insight.tier === 'over' ? 'var(--danger)' : insight.tier === 'near' ? 'var(--amber)' : 'var(--clay-ink)';
  const projInk = insight.tier === 'over' ? C.redInk : insight.tier === 'near' ? C.amberInk : C.textMuted;
  const bandFill = insight.tier === 'over' ? 'var(--danger)' : insight.tier === 'near' ? 'var(--amber)' : 'var(--clay)';

  const shownPast = hover != null && hover >= 0 && hover <= today ? hover : null;
  const shownFuture = hover != null && hover > today && hover < days ? hover : null;
  const activeDay = shownPast ?? shownFuture;
  const projAt = (i: number) => spentNow + (b.proj.add[i] ?? 0);
  // Projected path: everyday spend follows your rhythm; bills step up on the day they're due.
  let projPath = `M${x(today).toFixed(1)} ${y(spentNow).toFixed(1)}`;
  const hiPts: string[] = [`${x(today).toFixed(1)} ${y(spentNow).toFixed(1)}`];
  const loPts: string[] = [`${x(today).toFixed(1)} ${y(spentNow).toFixed(1)}`];
  for (let i = today + 1; i < days; i++) {
    const bill = b.proj.billOn[i] ?? 0;
    if (bill > 0) projPath += ` L${x(i).toFixed(1)} ${y(projAt(i) - bill).toFixed(1)}`;
    projPath += ` L${x(i).toFixed(1)} ${y(projAt(i)).toFixed(1)}`;
    hiPts.push(`${x(i).toFixed(1)} ${y(spentNow + (b.proj.bandHigh[i] ?? 0)).toFixed(1)}`);
    loPts.push(`${x(i).toFixed(1)} ${y(spentNow + (b.proj.bandLow[i] ?? 0)).toFixed(1)}`);
  }
  const showBand = today < days - 1 && b.proj.bandHalf >= (idr ? 25_000 : 3);
  const bandPath = showBand ? `M${hiPts.join(' L')} L${loPts.reverse().join(' L')} Z` : '';
  const showRange = b.proj.confidence < 0.7 && b.proj.bandHalf >= (idr ? 50_000 : 5) && short(endLow) !== short(endHigh);

  const billsOnDay = (i: number) =>
    b.bills.filter(bl => billLandingDay(cycle.offsetOf(bl.date), today, days) === i).map(bl => bl.title);
  const projNote = [
    b.proj.basis === 'history'
      ? b.proj.historyCycles > 1
        ? `Follows your last ${b.proj.historyCycles} cycles' spending rhythm`
        : "Follows last cycle's spending rhythm"
      : b.proj.basis === 'plan'
        ? 'Anchored to your plan and blending in your live pace'
        : 'Based on your pace so far',
    b.proj.oneOffCount > 0 ? `${b.proj.oneOffCount} big one-off${b.proj.oneOffCount === 1 ? '' : 's'} counted once` : '',
    b.bills.length > 0 ? 'scheduled bills added on their due dates' : '',
  ]
    .filter(Boolean)
    .join(', ');

  const cur = settings.currency;
  // Crisp one-line guidance with essential numbers only.
  const minSpare = Math.max(b.budget * 0.05, idr ? 100_000 : 10);
  const guidance: { tone?: 'good' | 'near' | 'over'; node: ReactNode } | null = (() => {
    if (b.budget <= 0 || cycle.daysLeft <= 0) return null;
    if (insight.oneOffExplains) {
      return {
        node: (
          <>
            Steady pace · <strong>{fmtShort(b.proj.oneOffs, cur)}</strong> one-off
          </>
        ),
      };
    }
    if (insight.overBy > 0 && insight.trimPerDay > 0) {
      return {
        tone: insight.tier === 'over' ? 'over' : 'near',
        node: (
          <>
            Trim <strong>~{fmtShort(insight.trimPerDay, cur)}/day</strong>
            {insight.topDriver ? <> ({insight.topDriver.name})</> : null}
            {insight.zeroDaysToFix > 0 && insight.zeroDaysToFix <= 5 ? (
              <>
                {' or '}
                <strong>{insight.zeroDaysToFix} zero-spend d</strong>
              </>
            ) : null}
          </>
        ),
      };
    }
    if (insight.spareBy >= minSpare) {
      return {
        tone: 'good',
        node: (
          <>
            On track · <strong>{fmtShort(insight.spareBy, cur)}</strong> spare
          </>
        ),
      };
    }
    if (insight.topDriver) {
      return {
        node: (
          <>
            On pace · watch <strong>{insight.topDriver.name}</strong>
          </>
        ),
      };
    }
    return null;
  })();

  const dotDay = activeDay ?? today;
  const dotVal = shownFuture != null ? projAt(shownFuture) : cum[dotDay];
  const lastSameDays = sum(b.cats.map(c => c.lastSameDays));
  const vsLast = lastSameDays > 0 && b.spent > 0 ? changeBadge(b.spent, lastSameDays) : null;
  const pick = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    setHover(Math.round(frac * (days - 1)));
  };
  const estLabel = showRange ? fmtApproxRange(endLow, endHigh, cur) : fmtShort(end, cur);
  return (
    <ChartCard hero title="This cycle" right={`${cycle.daysLeft + 1}d left`}>
      <div className={s.sxLeftHead}>
        <span className={s.sxLeftBig} style={{ color: left < 0 ? C.redInk : C.text }}>
          {short(shownLeft)}
        </span>
        <span className={s.sxLeftLabel}>{left < 0 ? 'over' : 'left'}</span>
        {hasDayTip ? (
          <button
            type="button"
            className={s.sxLeftDayBtn}
            aria-expanded={showTip}
            onClick={() => setShowTip(v => !v)}
            title={`Safe daily cap: ${full(b.safeDay)}/day`}
          >
            <span>
              <strong style={{ color: tone.ink }}>{fmtShort(b.safeDay, cur)}</strong>/day
            </span>
            <span className={s.sxDayChev} data-open={showTip || undefined} aria-hidden="true">
              <Icon d={IC.chevDown} size={13} strokeWidth={2.2} />
            </span>
          </button>
        ) : (
          <span className={s.sxLeftDay}>
            <strong style={{ color: tone.ink }}>{fmtShort(b.safeDay, cur)}</strong>/day
          </span>
        )}
      </div>
      {showTip && hasDayTip && (
        <span className={s.sxPaceBonus}>
          {wkSplit && (
            <>
              Weekdays <strong>{fmtShort(wkSplit.weekdaySafe, cur)}</strong> · Weekends <strong>{fmtShort(wkSplit.weekendSafe, cur)}</strong>
              {tomorrowSafe > b.safeDay + 1 ? ' · ' : ''}
            </>
          )}
          {tomorrowSafe > b.safeDay + 1 && (
            <>
              Zero-spend today → <strong>{fmtShort(tomorrowSafe, cur)}</strong> tomorrow
            </>
          )}
        </span>
      )}
      <div className={s.sxParamWrap}>
        <div
          className={s.sxParamRow}
          role="group"
          aria-label={`Today ${full(todaySpend)} of ${full(todayCap)}, Plan ${full(b.budget)}, Estimated ${estLabel}`}
        >
          {todayCap > 0 && (
            <span className={s.sxParamItem} data-tone={todayTone}>
              Today <strong>{fmtShort(todaySpend, cur)}</strong>/{fmtShort(todayCap, cur)}
            </span>
          )}
          {todayCap > 0 && b.budget > 0 && <span className={s.sxParamDot} aria-hidden="true">·</span>}
          {b.budget > 0 && (
            <span className={s.sxParamItem}>
              Plan <strong>{fmtShort(b.budget, cur)}</strong>
            </span>
          )}
          <span className={s.sxParamDot} aria-hidden="true">·</span>
          <span className={s.sxParamItem} title={projNote}>
            Est. <strong style={{ color: projInk }}>{estLabel}</strong>
          </span>
        </div>
        {todayCap > 0 && (
          <span className={s.sxTodayBar} aria-hidden="true">
            <span className={s.sxTodayFill} data-tone={todayTone} style={{ width: pc(todayPct) }} />
          </span>
        )}
      </div>
      <div className={s.sxLine} data-own-gestures onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHover(null)} onPointerCancel={() => setHover(null)}>
        <svg viewBox={`0 0 ${CW} ${CH}`} preserveAspectRatio="none" role="img" aria-label={`Spent ${full(spentNow)} so far; heading for ${full(end)} by payday, plan ${full(b.budget)}`}>
          <defs>
            <linearGradient id="sxCycleFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--clay)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--clay)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={area} fill="url(#sxCycleFill)" />
          {b.budget > 0 && (
            <line
              x1={0}
              x2={CW}
              y1={y(b.budget)}
              y2={y(b.budget)}
              stroke="var(--line-strong)"
              strokeWidth={1}
              strokeDasharray="3 4"
              opacity={0.55}
              vectorEffect="non-scaling-stroke"
            />
          )}
          {b.budget > 0 && (
            <line
              x1={0}
              y1={y(0)}
              x2={CW}
              y2={y(b.budget)}
              stroke="var(--line-strong)"
              strokeWidth={1}
              strokeDasharray="2 4"
              opacity={0.32}
              vectorEffect="non-scaling-stroke"
            />
          )}
          {showBand && <path d={bandPath} fill={bandFill} opacity={0.11} />}
          {today < days - 1 && (
            <path
              d={projPath}
              fill="none"
              stroke={projStroke}
              strokeWidth={1.8}
              strokeDasharray="5 4"
              strokeLinejoin="round"
              opacity={insight.tier === 'calm' ? 0.72 : 0.88}
              vectorEffect="non-scaling-stroke"
            />
          )}
          <path d={actual} fill="none" stroke="var(--clay)" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {activeDay != null && <line x1={x(activeDay)} x2={x(activeDay)} y1={0} y2={CH} stroke="var(--line-strong)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        </svg>
        <span
          className={s.sxLineDot}
          data-future={shownFuture != null || undefined}
          data-near={shownFuture != null && insight.tier === 'near' ? true : undefined}
          data-over={shownFuture != null && insight.tier === 'over' ? true : undefined}
          style={{ left: `${(x(dotDay) / CW) * 100}%`, top: `${(y(dotVal) / CH) * 100}%` }}
        />
        {activeDay == null && (
          <span
            className={s.sxLineToday}
            data-below={y(cum[today]) < CH * 0.34 || undefined}
            style={{
              left: `${Math.max(8, Math.min(92, (x(today) / CW) * 100))}%`,
              top: `${(y(cum[today]) / CH) * 100}%`,
            }}
            aria-hidden="true"
          >
            Today
          </span>
        )}
        {b.budget > 0 && (
          <span className={s.sxLinePlan} style={{ top: `${(y(b.budget) / CH) * 100}%` }} aria-hidden="true">
            Plan
          </span>
        )}
      </div>
      <div className={s.sxDayAxis} aria-hidden="true">
        <span>{dayMonth(cycle.start)}</span>
        <span>{dayMonth(cycle.next)}</span>
      </div>
      <div className={s.sxPaceInsight} data-tone={activeDay != null ? undefined : guidance?.tone}>
        {shownPast != null ? (
          <span>
            {dayMonth(cycle.dateOf(shownPast))} · <strong>{fmtShort(cum[shownPast], cur)}</strong> spent
          </span>
        ) : shownFuture != null ? (
          (() => {
            const val = projAt(shownFuture);
            const rem = b.budget - val;
            const due = billsOnDay(shownFuture);
            return (
              <span>
                {dayMonth(cycle.dateOf(shownFuture))} · Est. <strong style={{ color: projInk }}>{fmtShort(val, cur)}</strong>
                {b.budget > 0 && (
                  <>
                    {' ('}
                    <strong style={{ color: rem >= 0 ? C.good : rem >= -b.budget * 0.05 ? C.amberInk : C.redInk }}>
                      {rem >= 0 ? `${fmtShort(rem, cur)} left` : `${fmtShort(-rem, cur)} over`}
                    </strong>
                    {due.length > 0 ? ` · ${due.join(', ')}` : ''}
                    {')'}
                  </>
                )}
              </span>
            );
          })()
        ) : (
          <span className={s.sxLineFootRow}>
            <span>
              <strong>{fmtShort(spentNow, cur)}</strong> spent
              {guidance ? (
                <>
                  {' · '}
                  {guidance.node}
                </>
              ) : null}
            </span>
            {vsLast && (
              <span className={s.sxDeltaText} style={{ color: vsLast.ink }} title="Compared to the same point last cycle">
                {vsLast.label} vs last
              </span>
            )}
          </span>
        )}
      </div>
    </ChartCard>
  );
}

/** Unified 3-column summary bar: Saved (% + goal), Bills to come, and Card bill (with expandable breakdown). */
function Tiles({ budget: b, onSavings, onBills }: { budget: Budget; onSavings: () => void; onBills: () => void }) {
  const { short, full, ofIncome, settings } = useSettings();
  const phone = useIsPhone();
  const { cardStatements } = useData();
  const [cardsOpen, setCardsOpen] = useState(false);
  const bills = b.bills;
  const billTotal = sum(bills.map(x => x.amount));
  const nextBill = [...bills].sort((a, z) => a.date.getTime() - z.date.getTime())[0];
  const owed = sum(b.cards.map(c => Math.max(0, c.owed)));
  const cardInstallments = sum(b.cards.map(c => c.installments));
  const target = ofIncome(SAVINGS_TARGET_PCT);
  const savedShare = SAVINGS_TARGET_PCT > 0 ? Math.min(1, b.savedPct / SAVINGS_TARGET_PCT) : 0;
  const savedNote = phone
    ? b.saved > 0
      ? short(b.saved)
      : target > 0
        ? `of ${short(target)}`
        : 'Not set'
    : target > 0
      ? savedShare >= 1
        ? `Goal reached, ${short(b.saved)} set aside`
        : `${short(b.saved)} of ${short(target)} goal`
      : b.saved > 0
        ? `${short(b.saved)} set aside`
        : 'No savings goal set';
  const activeCards = b.cards.filter(c => c.owed > 0 || c.spent > 0 || c.lastBill > 0 || c.paid > 0);
  // Each card's next due date (from its statement email or the due day in Settings) and when you last paid it.
  const dueOf = (account: string) => nextDue(account, settings.cards, cardStatements);
  const nextCardDue = activeCards
    .filter(c => c.owed > 0)
    .map(c => ({ account: c.account, due: dueOf(c.account) }))
    .filter((x): x is { account: string; due: Date } => !!x.due)
    .sort((a, z) => a.due.getTime() - z.due.getTime())[0];
  const billsNote = phone
    ? bills.length === 0
      ? 'All clear'
      : nextBill
        ? `${bills.length} · ${dayMonth(nextBill.date)}`
        : `${bills.length} due`
    : bills.length === 0
      ? 'All clear until payday'
      : bills.length === 1 && nextBill
        ? `${tidyName(nextBill.title)} on ${dayMonth(nextBill.date)}`
        : nextBill
          ? `${bills.length} scheduled, next on ${dayMonth(nextBill.date)}`
          : `${bills.length} scheduled before payday`;
  const cardsNote = phone
    ? owed <= 0
      ? 'Settled'
      : nextCardDue
        ? `Due ${dayMonth(nextCardDue.due)}`
        : `${activeCards.length} active`
    : owed <= 0
      ? 'All settled'
      : nextCardDue
        ? `${activeCards.length > 1 ? nextCardDue.account + ' due' : 'Due'} ${dayMonth(nextCardDue.due)}${cardInstallments > 0 ? ` (${short(cardInstallments)} installments)` : ''}`
      : cardInstallments > 0
        ? `Includes ${short(cardInstallments)} in installments`
        : activeCards.length > 1
          ? `Across ${activeCards.length} cards this cycle`
          : activeCards[0]
            ? `On ${activeCards[0].account} this cycle`
            : 'On your cards this cycle';

  return (
    <section className={s.sxTilesCard} aria-label="Cycle overview">
      <div className={s.sxTilesBar}>
        <button
          type="button"
          className={s.sxTileCell}
          onClick={() => {
            haptic('tick', settings.quietMode);
            onSavings();
          }}
        >
          <span className={s.sxTileLabel}>Saved</span>
          <span className={s.sxTileValue}>{Math.round(b.savedPct)}%</span>
          <span className={s.sxTileMeter}>
            <span style={{ width: savedShare * 100 + '%', background: savedShare >= 1 ? C.good : 'var(--clay)' }} />
          </span>
          <span className={s.sxTileNote}>{savedNote}</span>
        </button>
        <button
          type="button"
          className={s.sxTileCell}
          onClick={() => {
            haptic('tick', settings.quietMode);
            onBills();
          }}
        >
          <span className={s.sxTileLabel}>Bills</span>
          <span className={s.sxTileValue}>{short(billTotal)}</span>
          <span className={s.sxTileNote}>{billsNote}</span>
        </button>
        <button
          type="button"
          className={s.sxTileCell}
          aria-expanded={activeCards.length > 0 ? cardsOpen : undefined}
          disabled={activeCards.length === 0}
          onClick={() => {
            if (activeCards.length > 0) {
              haptic('tick', settings.quietMode);
              setCardsOpen(o => !o);
            }
          }}
        >
          <span className={s.sxTileLabel}>
            Cards
            {activeCards.length > 0 && (
              <Icon
                d={IC.chevDown}
                size={12}
                style={{ marginLeft: 'auto', transform: cardsOpen ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }}
              />
            )}
          </span>
          <span className={s.sxTileValue}>{short(owed)}</span>
          <span className={s.sxTileNote}>{cardsNote}</span>
        </button>
      </div>
      {cardsOpen && activeCards.length > 0 && (
        <div className={s.sxCardBreakdown} role="region" aria-label="Card bills breakdown">
          {activeCards.map(c => {
            const due = dueOf(c.account);
            const dates = [
              c.paidOn && c.paid > 0 ? `Paid ${dayMonth(c.paidOn)}` : null,
              due && c.owed > 0 ? `Due ${dayMonth(due)}` : null,
            ].filter(Boolean);
            return (
              <div key={c.account} className={s.sxCardBreakRow}>
                <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, marginRight: 'auto' }}>
                  <span className={s.ellipsis} style={{ fontWeight: 500 }}>
                    {c.account}
                  </span>
                  {dates.length > 0 ? (
                    <span className={s.sxCardBreakSub}>{dates.join(', ')}</span>
                  ) : !settings.cards?.[c.account]?.due ? (
                    <span className={s.sxCardBreakSub}>Add its due day in Settings</span>
                  ) : null}
                </span>
                {c.carriedOver > 0 && <span className={s.sxCardBreakSub}>{short(c.carriedOver)} last bill</span>}
                <span style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{c.owed > 0 ? full(c.owed) : 'Settled'}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** Bills sit at the bottom of a day's bar in soft peach, everyday spending in full clay above it. */
const FIXED_BAR = 'color-mix(in srgb, var(--category-1) 52%, white)';

/** Unified Spending card combining By day bars and By category treemap under interactive legend filters. */
function SpendingCard({
  tab,
  onTabChange,
  cycle,
  budget: b,
  onOpenDay,
  onOpenCategory,
  onOpenCategories,
}: {
  tab: 'day' | 'category';
  onTabChange: (t: 'day' | 'category') => void;
  cycle: Cycle;
  budget: Budget;
  onOpenDay: (iso: string) => void;
  onOpenCategory: (name: string) => void;
  onOpenCategories: () => void;
}) {
  const { short, full, settings } = useSettings();
  const [showBills, setShowBills] = useState(true);
  const [showEveryday, setShowEveryday] = useState(true);
  const [showProjected, setShowProjected] = useState(true);

  const days = cycle.cycleDays;
  const today = Math.min(cycle.dayIdx, days - 1);
  let fixedTotal = 0;
  let everydayTotal = 0;
  for (const t of b.txs) {
    const cat = categoryByName(t.cat);
    if (t.offset >= 0 && t.offset <= today && cat && !t.isIncome && !t.isTransfer) {
      if (t.isBill) fixedTotal += t.net;
      else everydayTotal += t.net;
    }
  }
  const hasFixed = fixedTotal > 0 || b.bills.length > 0 || b.cats.some(c => c.type === 'fixed' && c.spent > 0);
  const hasFutureBills = b.proj.billOn.some((v, i) => i > today && v > 0);
  const effectiveBills = hasFixed ? showBills : true;
  const catSpentAny = b.cats.some(c => c.spent > 0);
  const catActiveTotal = sum(
    b.cats
      .filter(c => c.spent > 0 && ((c.type === 'fixed' && effectiveBills) || (c.type === 'variable' && showEveryday)))
      .map(c => c.spent),
  );
  const catScopeWord =
    hasFixed && showBills && !showEveryday ? 'in bills' : (!hasFixed || !showBills) && showEveryday ? 'everyday' : 'spent';

  const left = Math.max(0, b.budget - b.spent - b.fixedDue);
  const wkSplit = weekendSafeSplit(left, Math.max(1, cycle.daysLeft + 1), cycle.today.getDay(), b.proj.weekendRatio);
  const wkdyCap = wkSplit ? wkSplit.weekdaySafe : b.safeDay;
  const wkndCap = wkSplit ? wkSplit.weekendSafe : b.safeDay;
  const showCap = tab === 'day' && (showBills || showEveryday) && (wkdyCap > 0 || wkndCap > 0);

  return (
    <ChartCard
      title="Spending"
      wide
      titleMeta={
        <span className={s.sxSpendDateSpan}>
          {dayMonth(cycle.start)} – {dayMonth(cycle.today)}
        </span>
      }
      right={
        <div className={s.sxMiniSeg} role="tablist" aria-label="Spending view">
          {([
            ['day', 'By day'],
            ['category', 'By category'],
          ] as const).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              aria-pressed={tab === k}
              onClick={() => {
                haptic('tick', settings.quietMode);
                onTabChange(k);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      }
    >
      <div className={s.sxSpendFilterRow}>
        <div className={s.sxSpendFilterPills} role="group" aria-label="Spending series filter">
          {hasFixed && (
            <button
              type="button"
              className={s.sxFilterPill}
              aria-pressed={showBills}
              onClick={() => {
                haptic('tick', settings.quietMode);
                setShowBills(v => !v);
              }}
            >
              <span className={s.sxFilterSwatch} style={{ background: FIXED_BAR }} aria-hidden="true" />
              <span>
                Bills <strong>{short(fixedTotal)}</strong>
              </span>
            </button>
          )}
          <button
            type="button"
            className={s.sxFilterPill}
            aria-pressed={showEveryday}
            onClick={() => {
              haptic('tick', settings.quietMode);
              setShowEveryday(v => !v);
            }}
          >
            <span className={s.sxFilterSwatch} style={{ background: 'var(--category-1)' }} aria-hidden="true" />
            <span>
              Everyday <strong>{short(everydayTotal)}</strong>
            </span>
          </button>
          {tab === 'day' && hasFutureBills && (
            <button
              type="button"
              className={s.sxFilterPill}
              aria-pressed={showProjected}
              onClick={() => {
                haptic('tick', settings.quietMode);
                setShowProjected(v => !v);
              }}
            >
              <span className={`${s.sxFilterSwatch} ${s.sxFilterSwatchProj}`} aria-hidden="true" />
              <span>Projected</span>
            </button>
          )}
        </div>
        {showCap && (
          <span
            className={s.sxCapCaption}
            title={
              wkSplit
                ? `Safe cap: ${short(wkdyCap)} weekdays, ${short(wkndCap)} weekends`
                : `Safe cap: ${short(b.safeDay)} a day`
            }
          >
            {wkSplit
              ? `Cap ${compactBarVal(wkdyCap, settings.currency)} / ${compactBarVal(wkndCap, settings.currency)}`
              : `Cap ${compactBarVal(b.safeDay, settings.currency)}/d`}
          </span>
        )}
        {tab === 'category' && catSpentAny && (
          <span className={s.sxCatTotal}>
            Total <strong>{full(catActiveTotal)}</strong> {catScopeWord}
          </span>
        )}
      </div>
      {tab === 'day' ? (
        <DailyBars
          cycle={cycle}
          budget={b}
          showBills={hasFixed && showBills}
          showEveryday={showEveryday}
          showProjected={showProjected}
          wkdyCap={wkdyCap}
          wkndCap={wkndCap}
          onOpenDay={onOpenDay}
        />
      ) : (
        <WhereMap
          cycle={cycle}
          budget={b}
          showBills={hasFixed ? showBills : true}
          showEveryday={showEveryday}
          onOpenCategory={onOpenCategory}
          onOpenCategories={onOpenCategories}
        />
      )}
    </ChartCard>
  );
}

/**
 * By day (Compact Stacked Bar Chart): fixed-height selected-day readout strip, linear Y-axis gridlines,
 * stacked Bills + Everyday + hatched Projected segments, knockout-stroked stepped safe-cap path, and
 * grid-aligned cycle start / today / payday axis.
 */
function DailyBars({
  cycle,
  budget: b,
  showBills,
  showEveryday,
  showProjected,
  wkdyCap,
  wkndCap,
  onOpenDay,
}: {
  cycle: Cycle;
  budget: Budget;
  showBills: boolean;
  showEveryday: boolean;
  showProjected: boolean;
  wkdyCap: number;
  wkndCap: number;
  onOpenDay: (iso: string) => void;
}) {
  const { short, full, settings } = useSettings();
  const phone = useIsPhone();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const cycleStartISO = toISO(cycle.start);
  useEffect(() => {
    setSelectedIdx(null);
    setHoverIdx(null);
  }, [cycleStartISO]);

  const days = cycle.cycleDays;
  const today = Math.min(cycle.dayIdx, days - 1);

  const fixedDay = new Array<number>(days).fill(0);
  const varDay = new Array<number>(days).fill(0);
  const billCats: Record<string, number>[] = Array.from({ length: days }, () => ({}));
  const everydayCats: Record<string, number>[] = Array.from({ length: days }, () => ({}));
  for (const t of b.txs) {
    const cat = categoryByName(t.cat);
    if (t.offset >= 0 && t.offset < days && cat && !t.isIncome && !t.isTransfer) {
      if (t.isBill) {
        fixedDay[t.offset] += t.net;
        billCats[t.offset][t.cat] = (billCats[t.offset][t.cat] ?? 0) + t.net;
      } else {
        varDay[t.offset] += t.net;
        everydayCats[t.offset][t.cat] = (everydayCats[t.offset][t.cat] ?? 0) + t.net;
      }
    }
  }

  const projBillOn = b.proj.billOn;
  const bVal = (i: number) => (i <= today && showBills ? fixedDay[i] : 0);
  const eVal = (i: number) => (i <= today && showEveryday ? varDay[i] : 0);
  const pVal = (i: number) => (i > today && showProjected ? (projBillOn[i] ?? 0) : 0);
  const visTotal = (i: number) => bVal(i) + eVal(i) + pVal(i);

  const visibleVals = Array.from({ length: days }, (_, i) => visTotal(i));
  const pastTotal = sum(visibleVals.slice(0, today + 1));

  const capForOffset = (i: number) => {
    const dow = cycle.dateOf(i).getDay();
    return dow === 0 || dow === 6 ? wkndCap : wkdyCap;
  };
  const showCapLine = (showBills || showEveryday) && (wkdyCap > 0 || wkndCap > 0);
  const rawMax = Math.max(...visibleVals, showCapLine ? Math.max(wkdyCap, wkndCap) : 0, 0);
  const { maxVal, ticks } = computeDailyScale(rawMax);

  // Default selected day: peak visible past day, falling back to peak projected bill day or today.
  const defaultSelectedIdx = (() => {
    let bestIdx = today;
    let bestVal = 0;
    for (let i = 0; i <= today; i++) {
      const v = visibleVals[i];
      if (v > bestVal) {
        bestVal = v;
        bestIdx = i;
      }
    }
    if (bestVal > 0) return bestIdx;
    for (let i = today + 1; i < days; i++) {
      const v = visibleVals[i];
      if (v > bestVal) {
        bestVal = v;
        bestIdx = i;
      }
    }
    return bestVal > 0 ? bestIdx : today;
  })();

  const isPickValid = (idx: number | null) => idx != null && idx >= 0 && idx < days && (idx <= today || pVal(idx) > 0);
  const activeIdx = hoverIdx != null && isPickValid(hoverIdx) ? hoverIdx : isPickValid(selectedIdx) ? selectedIdx! : defaultSelectedIdx;

  // Peak future projected bill day so we keep value labels calm (only active day + peak projected day).
  const peakProjIdx = (() => {
    if (!showProjected) return null;
    let bestIdx: number | null = null;
    let bestVal = 0;
    for (let i = today + 1; i < days; i++) {
      const pv = pVal(i);
      if (pv > bestVal) {
        bestVal = pv;
        bestIdx = i;
      }
    }
    return bestIdx;
  })();

  // Continuous stepped SVG safe-cap path rendered above bars with a surface knockout stroke.
  const stepPathD = (() => {
    if (!showCapLine) return '';
    const cmds: string[] = [];
    for (let i = 0; i < days; i++) {
      const x0 = ((i / days) * 100).toFixed(2);
      const x1 = (((i + 1) / days) * 100).toFixed(2);
      const y = Math.max(4, Math.min(96, 100 - (capForOffset(i) / maxVal) * 100)).toFixed(2);
      cmds.push(i === 0 ? `M ${x0} ${y}` : `L ${x0} ${y}`);
      cmds.push(`L ${x1} ${y}`);
    }
    return cmds.join(' ');
  })();

  const billsOnFutureDay = (i: number) =>
    b.bills.filter(bl => billLandingDay(cycle.offsetOf(bl.date), today, days) === i).map(bl => tidyName(bl.title));

  const activeIsPast = activeIdx <= today;
  const activeBills = bVal(activeIdx);
  const activeEveryday = eVal(activeIdx);
  const activeProj = pVal(activeIdx);
  const activeTotal = activeBills + activeEveryday + activeProj;
  const activeDotStyle: CSSProperties = !activeIsPast
    ? { background: FIXED_BAR, opacity: 0.78 }
    : activeEveryday > 0
      ? { background: 'var(--category-1)' }
      : activeBills > 0
        ? { background: FIXED_BAR }
        : { background: 'var(--text-faint)' };

  const activeDesc = (() => {
    if (!activeIsPast) {
      const names = billsOnFutureDay(activeIdx);
      return names.length > 0 ? names.join(', ') : 'Scheduled bills';
    }
    if (activeTotal <= 0) return 'No spending';
    const combined: Record<string, number> = {};
    if (showBills) {
      for (const [k, v] of Object.entries(billCats[activeIdx])) combined[k] = (combined[k] ?? 0) + v;
    }
    if (showEveryday) {
      for (const [k, v] of Object.entries(everydayCats[activeIdx])) combined[k] = (combined[k] ?? 0) + v;
    }
    const cats = Object.entries(combined)
      .sort((x, y) => y[1] - x[1])
      .slice(0, 3)
      .map(([c]) => c);
    return cats.length > 0 ? cats.join(', ') : 'Spending';
  })();

  // Position Today directly under today's column with edge guards so start/today/payday never collide.
  const todayPct = ((today + 0.5) / Math.max(1, days)) * 100;
  const nearStart = todayPct < (phone ? 22 : 16);
  const nearEnd = cycle.daysLeft > 0 && todayPct > (phone ? 74 : 80);
  const todayAnchorStyle: CSSProperties = nearStart
    ? { left: 0 }
    : nearEnd
      ? { right: 0 }
      : { left: `${todayPct.toFixed(2)}%`, transform: 'translateX(-50%)' };

  const safeCapSummary =
    wkdyCap > 0 || wkndCap > 0
      ? `Safe cap ${short(wkdyCap)} weekdays, ${short(wkndCap)} weekends`
      : '';

  return (
    <>
      <div className={s.sxDayReadout} aria-live="polite">
        <div className={s.sxDayReadoutLeft}>
          <span className={s.sxDayReadoutDot} style={activeDotStyle} aria-hidden="true" />
          <span className={s.sxDayReadoutDate}>
            {!activeIsPast ? `Projected · ${dayMonth(cycle.dateOf(activeIdx))}` : dayMonth(cycle.dateOf(activeIdx))}
          </span>
          <span aria-hidden="true">·</span>
          <span className={s.sxDayReadoutDesc} title={activeDesc}>
            {activeDesc}
          </span>
        </div>
        {activeIsPast ? (
          <button
            type="button"
            className={s.sxDayReadoutAmtBtn}
            onClick={() => {
              haptic('tick', settings.quietMode);
              onOpenDay(toISO(cycle.dateOf(activeIdx)));
            }}
            aria-label={`See transactions on ${dayMonth(cycle.dateOf(activeIdx))}, ${full(activeTotal)}`}
          >
            <span>{short(activeTotal)}</span>
            <Icon d={IC.arrowRight} size={13} />
          </button>
        ) : (
          <span className={s.sxDayReadoutAmt}>{short(activeTotal)}</span>
        )}
      </div>
      <div
        className={s.sxDailyChartWrap}
        onMouseLeave={() => setHoverIdx(null)}
        role="img"
        aria-label={`Spending by day, ${full(pastTotal)} in ${cycle.dayN} days${safeCapSummary ? `, ${safeCapSummary}` : ''}`}
      >
        {ticks.length > 0 && (
          <div className={s.sxGridLines} aria-hidden="true">
            {ticks.map(t => (
              <div key={t} className={s.sxGridLine} style={{ bottom: `${(t / maxVal) * 100}%` }}>
                <span className={s.sxGridLabel}>{compactBarVal(t, settings.currency)}</span>
              </div>
            ))}
          </div>
        )}
        {stepPathD && (
          <svg className={s.sxCapSvg} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path
              d={stepPathD}
              fill="none"
              stroke="var(--surface)"
              strokeWidth="3.2"
              strokeLinejoin="round"
              opacity="0.72"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={stepPathD}
              fill="none"
              stroke="color-mix(in srgb, var(--ink) 44%, transparent)"
              strokeWidth="1.25"
              strokeDasharray="3.5 3"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        )}
        <div className={s.sxBarsGrid} style={{ gridTemplateColumns: `repeat(${days}, minmax(0, 1fr))` }}>
          {visibleVals.map((total, i) => {
            const isPast = i <= today;
            const bv = bVal(i);
            const ev = eVal(i);
            const pv = pVal(i);
            const interactive = isPast || pv > 0;
            const isSelected = i === activeIdx;
            const showValueLabel =
              total > 0 &&
              (isSelected || (peakProjIdx != null && i === peakProjIdx && Math.abs(peakProjIdx - activeIdx) >= 3));
            const align = i <= 1 ? 'left' : i >= days - 2 ? 'right' : undefined;
            const barBody = (
              <>
                {showValueLabel && (
                  <span
                    className={s.sxBarVal}
                    data-selected={isSelected || undefined}
                    data-future={!isPast || undefined}
                    data-align={align}
                  >
                    {compactBarVal(total, settings.currency)}
                  </span>
                )}
                {total > 0 ? (
                  <span className={s.sxBarTrack} style={{ height: `${Math.max(3, (total / maxVal) * 100)}%` }}>
                    {bv > 0 && <span className={s.sxBarSegBills} style={{ flexGrow: bv }} />}
                    {ev > 0 && <span className={s.sxBarSegEveryday} style={{ flexGrow: ev }} />}
                    {pv > 0 && <span className={s.sxBarSegProjected} style={{ flexGrow: pv }} />}
                  </span>
                ) : (
                  <span className={s.sxBarStub} />
                )}
              </>
            );
            if (!interactive) {
              return (
                <span key={i} className={s.sxBarCol} aria-hidden="true">
                  {barBody}
                </span>
              );
            }
            return (
              <button
                key={i}
                type="button"
                className={s.sxBarCol}
                data-selected={isSelected || undefined}
                onMouseEnter={() => !phone && setHoverIdx(i)}
                onFocus={() => !phone && setHoverIdx(i)}
                onBlur={() => setHoverIdx(null)}
                onClick={() => {
                  haptic('tick', settings.quietMode);
                  setSelectedIdx(i);
                }}
                aria-label={
                  isPast
                    ? `${dayMonth(cycle.dateOf(i))}: ${full(total)}${bv > 0 ? `, including ${full(bv)} in bills` : ''}`
                    : `Projected bills ${dayMonth(cycle.dateOf(i))}: ${full(total)}${billsOnFutureDay(i).length ? ` (${billsOnFutureDay(i).join(', ')})` : ''}`
                }
                aria-pressed={isSelected}
              >
                {barBody}
              </button>
            );
          })}
        </div>
      </div>
      <div className={s.sxDayAxisGrid} aria-hidden="true">
        <span>{!nearStart ? dayMonth(cycle.start) : ''}</span>
        <span className={s.sxDayAxisToday} style={todayAnchorStyle}>
          <span className={s.sxDayAxisTodayDot} />
          Today, {dayMonth(cycle.today)}
        </span>
        <span>{cycle.daysLeft > 0 && !nearEnd ? `Payday ${dayMonth(cycle.next)}` : ''}</span>
      </div>
      <table className="sr-only">
        <caption>Daily spending</caption>
        <thead>
          <tr>
            <th>Date</th>
            <th>Amount</th>
            <th>Type</th>
          </tr>
        </thead>
        <tbody>
          {visibleVals.map((v, i) => (
            <tr key={i}>
              <td>{dayMonth(cycle.dateOf(i))}</td>
              <td>{full(v)}</td>
              <td>{i <= today ? 'Actual' : v > 0 ? 'Projected bill' : 'Upcoming'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

type Cell = {
  name: string;
  value: number;
  color: string;
  tint: string;
  dimmed?: boolean;
  detail?: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

/** Squarified treemap layout: rectangles close to square, biggest first. */
function squarify(items: Omit<Cell, 'x' | 'y' | 'w' | 'h'>[], W: number, H: number): Cell[] {
  const out: Cell[] = [];
  const total = sum(items.map(d => d.value));
  if (!total) return out;
  let x = 0, y = 0, w = W, h = H;
  const rest = items.map(d => ({ d, a: (d.value * W * H) / total }));
  const worst = (row: { a: number }[], side: number) => {
    const t = sum(row.map(r => r.a));
    const mx = Math.max(...row.map(r => r.a));
    const mn = Math.min(...row.map(r => r.a));
    return Math.max((side * side * mx) / (t * t), (t * t) / (side * side * mn));
  };
  while (rest.length) {
    const side = Math.min(w, h);
    const row = [rest.shift()!];
    while (rest.length && worst([...row, rest[0]], side) <= worst(row, side)) row.push(rest.shift()!);
    const t = sum(row.map(r => r.a));
    if (w >= h) {
      const cw = t / h;
      let yy = y;
      for (const r of row) {
        out.push({ ...r.d, x, y: yy, w: cw, h: r.a / cw });
        yy += r.a / cw;
      }
      x += cw;
      w -= cw;
    } else {
      const rh = t / w;
      let xx = x;
      for (const r of row) {
        out.push({ ...r.d, x: xx, y, w: r.a / rh, h: rh });
        xx += r.a / rh;
      }
      y += rh;
      h -= rh;
    }
  }
  return out;
}

/** Whether a flush treemap tile has room for its category label and value. */
const labelFits = (w: number, h: number) => w >= 68 && h >= 54;

/**
 * Where it went (Seamless Proportional Treemap): flush gradient-washed tiles separated by crisp hairlines,
 * dot accent, inline amounts + share inside tiles, and dim-in-place series filtering.
 */
function WhereMap({
  cycle,
  budget: b,
  showBills,
  showEveryday,
  onOpenCategory,
  onOpenCategories,
}: {
  cycle: Cycle;
  budget: Budget;
  showBills: boolean;
  showEveryday: boolean;
  onOpenCategory: (name: string) => void;
  onOpenCategories: () => void;
}) {
  const { full, short } = useSettings();
  const phone = useIsPhone();
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [hover, setHover] = useState<Cell | null>(null);
  const W = useWidth(box);
  const H = phone ? 224 : 216;
  const cats = b.cats.filter(c => c.spent > 0).sort((x, y) => y.spent - x.spent);
  const rawTotal = sum(cats.map(c => c.spent));
  const isCatActive = (c: Budget['cats'][number]) =>
    (c.type === 'fixed' && showBills) || (c.type === 'variable' && showEveryday);

  // Keep tiles readable: up to 6 main tiles, folding tiny tail slices (<3.5% beyond top 4) into Other when 2+ exist.
  const cut = cats.findIndex((c, i) => i >= 6 || (i >= 4 && rawTotal > 0 && c.spent / rawTotal < 0.035 && cats.length - i >= 2));
  const splitAt = cut === -1 ? cats.length : cut;
  const main = cats.slice(0, splitAt);
  const restCats = cats.slice(splitAt);
  const rest = sum(restCats.map(c => c.spent));
  const items: Omit<Cell, 'x' | 'y' | 'w' | 'h'>[] = [
    ...main.map(c => ({ name: c.name, value: c.spent, color: c.color, tint: c.tint, dimmed: !isCatActive(c) })),
    ...(rest > 0
      ? [
          {
            name: 'Other',
            value: rest,
            color: 'var(--category-other)',
            tint: 'var(--surface-100)',
            dimmed: !restCats.some(isCatActive),
            detail: restCats.map(c => c.name).join(', '),
          },
        ]
      : []),
  ].sort((x, y) => y.value - x.value);
  const total = rawTotal;
  const cells = W ? squarify(items, W, H) : [];
  const pct = (v: number) => {
    const p = Math.round((v / total) * 100);
    return p < 1 ? '<1%' : `${p}%`;
  };
  // Flush zero-gap coordinates so tiles meet cleanly along 0.5px hairlines.
  const laid = cells.map(c => {
    const x0 = Math.round(c.x);
    const y0 = Math.round(c.y);
    const x1 = Math.round(c.x + c.w);
    const y1 = Math.round(c.y + c.h);
    const w = Math.max(0, x1 - x0);
    const h = Math.max(0, y1 - y0);
    return {
      ...c,
      x: x0,
      y: y0,
      w,
      h,
      label: labelFits(w, h),
      compact: w < 140 || h < 92,
      fullAmt: w >= 165 && h >= 88,
    };
  });
  const unlabelled = laid.filter(c => !c.label);
  const openCell = (name: string) => (name === 'Other' ? onOpenCategories() : onOpenCategory(name));
  return (
    <>
      {total === 0 ? (
        <div className={s.mxEmptyInline}>
          <Logo size={28} mood="curious" interactive cheer="Fresh cycle!" />
          <span>Nothing spent yet — clean slate for this cycle.</span>
        </div>
      ) : (
        <>
          <div style={{ position: 'relative' }} onMouseLeave={() => setHover(null)}>
            <div ref={setBox} className={s.sxTreemap} style={{ height: H }} role="img" aria-label={items.map(d => `${d.name} ${full(d.value)} (${pct(d.value)})`).join(', ')}>
              {laid.map(c => (
                <button
                  key={c.name}
                  type="button"
                  className={s.sxTmCell}
                  data-dimmed={c.dimmed || undefined}
                  data-compact={c.compact || undefined}
                  onClick={() => openCell(c.name)}
                  onMouseEnter={() => setHover(c)}
                  onFocus={() => setHover(c)}
                  onBlur={() => setHover(null)}
                  aria-label={`${c.name}: ${full(c.value)} (${pct(c.value)})${c.detail ? ` — ${c.detail}` : ''}`}
                  style={
                    {
                      left: c.x,
                      top: c.y,
                      width: c.w,
                      height: c.h,
                      '--tm-color': c.color,
                    } as CSSProperties
                  }
                >
                  {c.label && (
                    <>
                      <span className={s.sxTmTop}>
                        <span className={s.sxTmDot} style={{ background: c.color }} aria-hidden="true" />
                        <span className={s.sxTmName}>{c.name}</span>
                      </span>
                      <span className={s.sxTmMeta}>
                        <span className={s.sxTmVal}>{c.fullAmt ? full(c.value) : short(c.value)}</span>
                        <span className={s.sxTmPct}>{pct(c.value)}</span>
                      </span>
                    </>
                  )}
                </button>
              ))}
            </div>
            {hover && W > 0 && (
              <div
                className={s.mxTip}
                style={{
                  left: Math.min(86, Math.max(14, ((hover.x + hover.w / 2) / W) * 100)) + '%',
                  top: Math.max(8, hover.y - 6),
                }}
                role="tooltip"
              >
                <strong className={s.mxTipVal}>
                  {full(hover.value)} ({pct(hover.value)})
                </strong>
                <span className={s.mxTipLabel}>{hover.detail ? `${hover.name}: ${hover.detail}` : hover.name}</span>
              </div>
            )}
          </div>
          {unlabelled.length > 0 && (
            <div className={s.sxTmFoot}>
              {unlabelled.map(p => (
                <button
                  key={p.name}
                  type="button"
                  className={s.sxTmKey}
                  data-dimmed={p.dimmed || undefined}
                  onClick={() => openCell(p.name)}
                  title={p.detail ? `${full(p.value)} — ${p.detail}` : full(p.value)}
                >
                  <span className={s.sxLegendDot} style={{ background: p.color }} />
                  <span>{p.name}</span>
                  <span style={{ color: C.textMuted }}>{short(p.value)} ({pct(p.value)})</span>
                </button>
              ))}
            </div>
          )}
          <table className="sr-only">
            <caption>Spending by category</caption>
            <thead>
              <tr>
                <th>Category</th>
                <th>Spent</th>
                <th>Share</th>
              </tr>
            </thead>
            <tbody>
              {items.map(d => (
                <tr key={d.name}>
                  <td>{d.name}</td>
                  <td>{full(d.value)}</td>
                  <td>{pct(d.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <WhereFlag cycle={cycle} budget={b} onOpenCategory={onOpenCategory} />
        </>
      )}
    </>
  );
}

/**
 * Maxie's flag under the treemap: a category well over its limit because of one big expense, which might be in
 * the wrong category. "Review it" opens the category; "It's right" hides it for this cycle (this device).
 */
function WhereFlag({ cycle, budget: b, onOpenCategory }: { cycle: Cycle; budget: Budget; onOpenCategory: (name: string) => void }) {
  const { full } = useSettings();
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const keyFor = (catName: string) => `moneyTracker.dismiss.flag.${toISO(cycle.start)}.${catName}`;
  const isDismissed = (catName: string) => {
    const k = keyFor(catName);
    return dismissed.has(k) || storage.getRaw(k) === '1';
  };
  const found = b.cats
    .filter(c => c.type === 'variable' && c.limit > 0 && c.spent > c.limit * 1.5 && !isDismissed(c.name))
    // The most over its limit first.
    .sort((x, y) => y.spent / y.limit - x.spent / x.limit)
    .map(c => {
      const big = b.txs.filter(t => t.cat === c.name && !t.isIncome && !t.isTransfer).sort((x, y) => y.net - x.net)[0];
      return big && big.net >= c.spent * 0.4 ? { c, big } : null;
    })
    .find(Boolean);
  if (!found) return null;
  const key = keyFor(found.c.name);
  return (
    <MaxieNote
      text={`${found.c.name} looks high this cycle. One ${tidyName(found.big.title)} expense (${full(found.big.net)}) might be in the wrong category.`}
      actions={[
        { label: 'Review it', primary: true, onClick: () => onOpenCategory(found.c.name) },
        {
          label: "It's right",
          onClick: () => {
            storage.setRaw(key, '1');
            setDismissed(prev => new Set(prev).add(key));
          },
        },
      ]}
    />
  );
}

/** An element's width, kept current as it resizes. */
function useWidth(el: HTMLElement | null) {
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return w;
}

// ---- today / recent activity ----

function Recent({
  budget: b,
  cycle,
  onSeeAll,
  onOpenTx,
}: {
  budget: Budget;
  cycle: Cycle;
  onSeeAll: (range: 'today' | 'cycle') => void;
  onOpenTx: (t: TxView) => void;
}) {
  const { full } = useSettings();
  const todayAll = b.txs.filter(t => t.offset === cycle.dayIdx && !t.isTransfer);
  const cycleAll = b.txs.filter(t => !t.isTransfer);
  const hasToday = todayAll.length > 0;
  const rows = (hasToday ? todayAll : cycleAll).slice(0, 4);
  const relDate = (t: TxView) => (t.offset === cycle.dayIdx ? 'Today' : t.offset === cycle.dayIdx - 1 ? 'Yesterday' : dayMonth(t.date));

  return (
    <ChartCard
      title={hasToday ? 'Today' : 'Recent'}
      sub={!hasToday && rows.length > 0 ? 'Quiet day so far — nothing spent today.' : undefined}
      right={
        rows.length > 0 ? (
          <button type="button" className={s.textBtnSm} style={{ padding: 0 }} onClick={() => onSeeAll(hasToday ? 'today' : 'cycle')}>
            {hasToday && todayAll.length > 4 ? `+${todayAll.length - 4} more` : 'See all'}
          </button>
        ) : undefined
      }
    >
      {rows.length === 0 ? (
        <div className={s.mxEmptyInline}>
          <Logo size={28} mood="happy" interactive cheer="Quiet and steady!" />
          <span>Quiet cycle so far — nothing spent yet.</span>
        </div>
      ) : (
        <div className={s.sxRecentList}>
          {rows.map(t => (
            <button key={t.id} type="button" className={s.sxRecentBtn} onClick={() => onOpenTx(t)}>
              <span className={s.sxLegendDot} style={{ background: categoryByName(t.cat)?.color ?? C.textFaint }} />
              <span className={s.ellipsis} style={{ marginRight: 'auto', minWidth: 0 }}>
                {tidyName(t.title)}
              </span>
              {!hasToday && <span className={s.sxRecentDate}>{relDate(t)}</span>}
              <span style={{ fontWeight: 600, whiteSpace: 'nowrap', color: t.isIncome ? C.good : C.text }}>
                {t.isIncome ? '+' : '−'}
                {full(t.isIncome ? t.amount : t.net)}
              </span>
            </button>
          ))}
        </div>
      )}
    </ChartCard>
  );
}

/** Near payday: plan the next cycle before it starts (or look over the plan already made). */
/** Maxie speaking up (InsightCard): one serif sentence and one next step. */
function PlanNextNudge({ cycle, planned, onOpen }: { cycle: Cycle; planned: boolean; onOpen: () => void }) {
  return (
    <aside className={s.insightCard} data-wide aria-label="Maxie noticed">
      <span className={s.insightHead}>
        <Logo size={28} mood="happy" interactive cheer="Almost payday!" /> Maxie noticed
      </span>
      <p className={s.insightBody}>
        {planned ? `Next cycle is planned, and payday is ${dayLabel(cycle.next)}. Want to look it over?` : `Payday is ${dayLabel(cycle.next)}. Want to plan the next cycle now?`}
      </p>
      <div>
        <button type="button" className={s.btnPrimarySm} onClick={onOpen}>
          {planned ? 'Review plan' : 'Plan next cycle'}
        </button>
      </div>
    </aside>
  );
}

/** Calm, dismissible Quick Start checklist for new users so initial onboarding stays under 20 seconds. */
function QuickStartChecklist({
  txCount,
  onOpenGmail,
  onOpenSettings,
  onAskMaxie,
}: {
  txCount: number;
  onOpenGmail?: () => void;
  onOpenSettings?: () => void;
  onAskMaxie: (ask?: string) => void;
}) {
  const { settings, update } = useSettings();
  const { gmail } = useData();
  const isId = settings.maxieLanguage === 'id';
  const [triedWhatIf, setTriedWhatIf] = useState(false);

  if (settings.quickStartDismissed) return null;

  const hasGmail = !!gmail.label_name || txCount > 0;
  const hasEmergency = (settings.emergencyFund ?? 0) > 0;
  const items = [
    {
      id: 'gmail',
      done: hasGmail,
      label: isId ? 'Hubungkan email struk Gmail' : 'Connect Gmail receipts',
      onClick: onOpenGmail,
    },
    {
      id: 'emergency',
      done: hasEmergency,
      label: isId ? 'Isi saldo dana darurat' : 'Set emergency fund balance',
      onClick: onOpenSettings,
    },
    {
      id: 'whatif',
      done: triedWhatIf,
      label: isId ? 'Coba simulasi What-If dengan Maxie' : 'Try a What-If scenario with Maxie',
      onClick: () => {
        setTriedWhatIf(true);
        onAskMaxie(isId ? 'Bagaimana proyeksi sisaku kalau aku batasi belanja Rp 300rb per hari?' : 'What if I cap my spending at 300k per day?');
      },
    },
  ];
  const doneCount = items.filter(x => x.done).length;
  if (doneCount === items.length) return null;

  return (
    <aside className={s.insightCard} data-wide aria-label="Getting started with Maxie">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <span className={s.insightHead}>
          <Logo size={24} mood="happy" interactive />
          {isId ? `Langkah pertama (${doneCount}/${items.length})` : `Quick start (${doneCount}/${items.length})`}
        </span>
        <button type="button" className={s.textBtnSm} onClick={() => update({ quickStartDismissed: true })}>
          {isId ? 'Tutup' : 'Dismiss'}
        </button>
      </div>
      <div className={s.qsList}>
        {items.map(it => (
          <button
            key={it.id}
            type="button"
            className={s.qsItem}
            data-done={it.done || undefined}
            disabled={it.done || !it.onClick}
            onClick={() => it.onClick?.()}
          >
            <span className={s.qsDot}>{it.done ? <Icon d={IC.check} size={11} strokeWidth={2.6} /> : null}</span>
            <span>{it.label}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}

export function usualDay(cycle: Cycle, b: Budget) {
  const from = Math.max(0, cycle.dayIdx - 7);
  if (cycle.dayIdx <= from) return null;
  const days = new Array<number>(cycle.dayIdx - from).fill(0);
  for (const t of b.txs) if (t.offset >= from && t.offset < cycle.dayIdx && isEverydaySpend(t)) days[t.offset - from] += t.net;
  days.sort((x, y) => x - y);
  const m = days.length >> 1;
  return days.length % 2 ? days[m] : (days[m - 1] + days[m]) / 2;
}

/**
 * One status, agreeing with the daily target (Summary and Plan both show it): over budget, nothing left, your
 * usual day against the target, or on track.
 */
export function cycleStatus(cycle: Cycle, b: Budget, full: (v: number) => string, short: (v: number) => string) {
  const over = b.spent - b.budget;
  const usual = usualDay(cycle, b);
  if (over > 0) return { ink: C.redInk, text: `Over budget by ${full(over)}` };
  if (b.budget - b.spent - b.fixedDue <= 0) return { ink: C.redInk, text: 'Nothing left for spending before payday' };
  if (usual == null) return { ink: C.textMuted, text: 'Stay at or under this each day to finish on budget' };
  if (usual > b.safeDay * 1.05) return { ink: C.amberInk, text: `Your usual day lately is ${short(usual)}, ${short(usual - b.safeDay)} more than this` };
  return { ink: C.good, text: `On track, your usual day lately is ${short(usual)}` };
}

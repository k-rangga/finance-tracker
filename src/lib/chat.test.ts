/**
 * Unit tests for Ask Maxie context awareness (weekday/weekend, local time, today budget) and 60% auto-compaction math.
 * Run with `npm run test:chat`.
 */
import assert from 'node:assert/strict';
import { getCycle } from './cycle';
import { addDays } from './format';
import { computeBudget } from './budget';
import { DEFAULT_SETTINGS, type Settings } from './settings';
import type { Transaction } from '../data/transactions';
import {
  AUTO_COMPACT_THRESHOLD_PCT,
  CHAT_CONTEXT_BUDGET_TOKENS,
  buildLocalCompactedSummary,
  chatContext,
  estimateChatContextUsage,
  extractFollowUps,
  salvageReplyJson,
  shouldUseDeepMode,
  whatIfChip,
  withWhatIfChip,
  type ChatMessage,
} from './chat';
import { categoryMath } from './categoryMath';
import { chargesBySub, subscriptionBills, subState, type Subscription } from './subscriptions';
import { spendWindows } from './budget';
import { subscriptionBillRows } from './billsList';
import { applyCategorySettings, categoryByName } from '../data/categories';
import { parseWhatIfPrompt } from './whatIf';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log('ok  ', name);
};

const baseSettings: Settings = {
  ...DEFAULT_SETTINGS,
  name: 'Rangga',
  income: 25_000_000,
  savingsPct: 30,
  investPct: 10,
  city: 'Jakarta Selatan',
  maxieLanguage: 'en',
};

const makeTx = (id: string, day: string, amount: number, title = 'Kopi Kenangan', category = 'Dining'): Transaction => ({
  id,
  title,
  category,
  date: new Date(day + 'T09:00:00'),
  time: '09:00',
  amount,
  account: 'BCA',
  source: 'Bank email',
});

const makePrevWeekendWeightedTxs = (): Transaction[] => [
  makeTx('p1', '2026-10-31', 500_000, 'Union', 'Dining'), // Sat
  makeTx('p2', '2026-11-01', 450_000, 'Gyu Kaku', 'Dining'), // Sun
  makeTx('p3', '2026-11-02', 80_000, 'Warteg', 'Dining'), // Mon
  makeTx('p4', '2026-11-03', 80_000, 'Warteg', 'Dining'), // Tue
  makeTx('p5', '2026-11-07', 480_000, 'PS Cafe', 'Dining'), // Sat
  makeTx('p6', '2026-11-08', 460_000, 'Common Grounds', 'Dining'), // Sun
  makeTx('p7', '2026-11-14', 440_000, 'Bistro', 'Dining'), // Sat
  makeTx('p8', '2026-11-15', 420_000, 'Bakmi', 'Dining'), // Sun
];

test('chatContext exposes Saturday weekend awareness, today spend, and PYF percentages', () => {
  const saturday = new Date(2026, 10, 28, 11, 58, 0); // Saturday, 28 Nov 2026 11:58
  const cycle = getCycle(saturday);
  const prevCycle = getCycle(addDays(cycle.start, -1));
  const txs = [
    makeTx('t1', '2026-11-28', 120_000, 'Saladstop', 'Dining'),
    makeTx('t2', '2026-11-26', 250_000, 'Grand Lucky', 'Groceries'),
  ];
  const budget = computeBudget({
    cycle,
    prevCycle,
    transactions: txs,
    prevTransactions: makePrevWeekendWeightedTxs(),
    bills: [],
    recat: {},
    links: {},
    shares: {},
    warnAt: 80,
    income: baseSettings.income,
  });

  const ctx = chatContext({
    cycle,
    budget,
    settings: baseSettings,
    notes: {},
    withNotes: false,
    now: saturday,
  });

  assert.equal(ctx.today, '2026-11-28');
  assert.equal(ctx.now.weekday, 'Saturday');
  assert.equal(ctx.now.isWeekend, true);
  assert.equal(ctx.now.dayType, 'weekend');
  assert.equal(ctx.now.localTime, '11:58');
  assert.equal(ctx.now.timeOfDay, 'midday');
  assert.match(ctx.now.formatted, /^Saturday, 28 Nov 2026, 11:58 \(weekend\)$/);
  assert.equal(ctx.todayBudget.everydaySpentToday, 120_000);
  assert.equal(ctx.todayBudget.capKind, 'weekend');
  assert.ok(ctx.todayBudget.weekendCap > ctx.todayBudget.weekdayCap);
  assert.equal(ctx.todayBudget.activeTodayCap, ctx.todayBudget.weekendCap);
  assert.equal(ctx.todayBudget.remainingSafeSpendToday, Math.max(0, ctx.todayBudget.activeTodayCap - 120_000));
  assert.equal(ctx.savingsTargetPct, 30);
  assert.equal(ctx.investTargetPct, 10);
  assert.equal(ctx.transactions[0].weekday, 'Sat');
});

test('chatContext switches to weekdaySafe on a Wednesday afternoon', () => {
  const wednesday = new Date(2026, 11, 2, 15, 10, 0); // Wednesday, 2 Dec 2026 15:10
  const cycle = getCycle(wednesday);
  const prevCycle = getCycle(addDays(cycle.start, -1));
  const budget = computeBudget({
    cycle,
    prevCycle,
    transactions: [],
    prevTransactions: makePrevWeekendWeightedTxs(),
    bills: [],
    recat: {},
    links: {},
    shares: {},
    warnAt: 80,
    income: baseSettings.income,
  });

  const ctx = chatContext({
    cycle,
    budget,
    settings: baseSettings,
    notes: {},
    withNotes: false,
    now: wednesday,
  });

  assert.equal(ctx.now.weekday, 'Wednesday');
  assert.equal(ctx.now.isWeekend, false);
  assert.equal(ctx.now.dayType, 'weekday');
  assert.equal(ctx.now.timeOfDay, 'afternoon');
  assert.equal(ctx.todayBudget.capKind, 'weekday');
  assert.equal(ctx.todayBudget.activeTodayCap, ctx.todayBudget.weekdayCap);
});

test('estimateChatContextUsage hits 60% threshold cleanly and buildLocalCompactedSummary merges memory', () => {
  const msgs: ChatMessage[] = Array.from({ length: 8 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'model',
    text: `Turn ${i + 1}: Checking Rp 400.948 weekend budget on Saturday with emergency runway notes.`,
  }));

  const under = estimateChatContextUsage({
    context: { today: '2026-11-28' },
    summary: '',
    activeMessages: msgs,
    reportedPromptTokens: Math.floor(CHAT_CONTEXT_BUDGET_TOKENS * 0.45),
  });
  assert.ok(under.pct < AUTO_COMPACT_THRESHOLD_PCT);
  assert.equal(under.canCompact, true);

  const over = estimateChatContextUsage({
    context: { today: '2026-11-28' },
    summary: '',
    activeMessages: msgs,
    reportedPromptTokens: Math.ceil(CHAT_CONTEXT_BUDGET_TOKENS * 0.62),
  });
  assert.ok(over.pct >= AUTO_COMPACT_THRESHOLD_PCT);
  assert.equal(over.canCompact, true);

  const merged = buildLocalCompactedSummary('- User lives in Jakarta Selatan.', msgs.slice(0, 4));
  assert.match(merged, /Jakarta Selatan/);
  assert.match(merged, /Turn 4/);
});

test('shouldUseDeepMode auto-routes simple lookups vs deep reasoning and includes notes by default', () => {
  assert.equal(shouldUseDeepMode('check today budget', false), false);
  assert.equal(shouldUseDeepMode('today is saturday', false), false);
  assert.equal(shouldUseDeepMode('how much left in dining?', false), false);

  assert.equal(shouldUseDeepMode('what if I cap my spending at 300k per day', true), true);
  assert.equal(shouldUseDeepMode('How should I plan my emergency runway and investments this cycle?', false), true);
  assert.equal(shouldUseDeepMode('kenapa pengeluaran dining naik minggu ini? gimana solusinya?', false), true);

  const sat = new Date(2026, 10, 28, 11, 58, 0);
  const cycle = getCycle(sat);
  const prevCycle = getCycle(addDays(cycle.start, -1));
  const txs = [makeTx('note-1', '2026-11-28', 95_000, 'Saladstop', 'Dining')];
  const budget = computeBudget({
    cycle,
    prevCycle,
    transactions: txs,
    prevTransactions: [],
    bills: [],
    recat: {},
    links: {},
    shares: {},
    warnAt: 80,
    income: baseSettings.income,
  });
  const ctx = chatContext({
    cycle,
    budget,
    settings: baseSettings,
    notes: { 'note-1': 'Team lunch reimbursed Monday' },
    now: sat,
  });
  assert.equal(ctx.transactions[0].note, 'Team lunch reimbursed Monday');
});


test('salvageReplyJson reads a reply cut off mid-JSON and drops the half sentence', () => {
  const cut = '{\n"reply": "Keeping them separate helps you spot the difference. Merging works well if you prefer simpler tracking. Right now,';
  const r = salvageReplyJson(cut)!;
  assert.equal(r.reply, 'Keeping them separate helps you spot the difference. Merging works well if you prefer simpler tracking.');
  const withChips = '{"reply": "Yes \\u2014 about **Rp 64.000** each.\\nEnjoy!", "actions": [], "followUps": ["Show Cafe trend", "Which cafe costs most?", "Show me the';
  const r2 = salvageReplyJson(withChips)!;
  assert.equal(r2.reply, 'Yes — about **Rp 64.000** each.\nEnjoy!');
  assert.deepEqual(r2.followUps, ['Show Cafe trend', 'Which cafe costs most?']);
  assert.equal(salvageReplyJson('Plain answer, no JSON.'), null);
  // Stored messages that still hold raw JSON render as clean text.
  assert.equal(extractFollowUps('{"reply": "All good.", "followUps": ["Next?"]}').reply, 'All good.');
});

test('categoryMath answers per-visit, after-purchase and daily room questions from real numbers', () => {
  const now = new Date(2026, 10, 29, 10, 0, 0);
  const cycle = getCycle(now);
  const prevCycle = getCycle(addDays(cycle.start, -1));
  const budget = computeBudget({
    cycle,
    prevCycle,
    transactions: [makeTx('c1', '2026-11-27', 219_620, 'Huisman', 'Cafe'), makeTx('d1', '2026-11-28', 246_100, 'Pecel Lele', 'Dining')],
    prevTransactions: [],
    bills: [],
    recat: {},
    links: {},
    shares: {},
    warnAt: 80,
    income: baseSettings.income,
  });
  const cafe = budget.cats.find(c => c.name === 'Cafe')!;
  const left = Math.round(cafe.limit - cafe.spent);
  const days = cycle.daysLeft + 1;

  const occ = categoryMath('If I am planning to do 5 more cafe occasions, how much budget per cafe in this cycle?', budget, cycle, 'IDR')!;
  assert.equal(occ.kind, 'occasions');
  assert.equal(occ.rows[0].name, 'Cafe');
  assert.equal(occ.rows[0].perOccasion, Math.round(left / 5));

  const buy = categoryMath('If i buy coffee today for 80k how much my spending for the rest of the month on that area', budget, cycle, 'IDR')!;
  assert.equal(buy.kind, 'purchase');
  assert.equal(buy.rows[0].afterPurchase, left - 80_000);
  assert.equal(buy.rows[0].perDayAfter, Math.round(Math.max(0, left - 80_000) / days));

  const both = categoryMath('For each dining and takeout, how much i can spend daily', budget, cycle, 'IDR')!;
  assert.equal(both.kind, 'allowance');
  assert.deepEqual(both.rows.map(r => r.name), ['Dining', 'Take out']);

  // A follow-up keeps the category from the earlier question.
  const follow = categoryMath('and if it is only 3 times?', budget, cycle, 'IDR', ['5 more cafe visits, how much each?'])!;
  assert.equal(follow.rows[0].name, 'Cafe');
  assert.equal(follow.rows[0].perOccasion, Math.round(left / 3));

  // Trims and past-tense questions are left to the What-If card and the regular answer.
  assert.equal(categoryMath('What if I trim Cafe 20%?', budget, cycle, 'IDR'), null);
  assert.equal(categoryMath('How much did I spend on cafe?', budget, cycle, 'IDR'), null);

  // The what-if chip always parses into an interactive scenario.
  for (const isId of [false, true]) {
    const chip = whatIfChip({ question: 'Cafe', budget, currency: 'IDR', isId });
    const spec = parseWhatIfPrompt(chip, budget, baseSettings);
    assert.equal(spec?.kind, 'category_trim', chip);
    const capChip = whatIfChip({ question: 'how am I doing?', budget, currency: 'IDR', isId });
    assert.equal(parseWhatIfPrompt(capChip, budget, baseSettings)?.kind, 'daily_cap', capChip);
  }
  assert.deepEqual(withWhatIfChip(['A?', 'What if I spend less?', 'B?', 'C?'], 'What if I trim Cafe 20%?'), ['A?', 'B?', 'What if I trim Cafe 20%?']);
  assert.equal(parseWhatIfPrompt('Can you change my / day spending to 250 k?', budget, baseSettings)?.kind, 'daily_cap');
});

test('a fixed bill with no monthly plan counts as planned at its cost, so totals agree everywhere', () => {
  const now = new Date(2026, 10, 29, 10, 0, 0);
  const cycle = getCycle(now);
  const prevCycle = getCycle(addDays(cycle.start, -1));
  // With no income, no category has a % plan: Insurance paid this cycle has no monthly plan yet.
  const empty = computeBudget({
    cycle,
    prevCycle,
    transactions: [makeTx('h1', '2026-11-25', 4_500_000, 'Kos Setiabudi', 'Insurance')],
    prevTransactions: [],
    bills: [],
    recat: {},
    links: {},
    shares: {},
    warnAt: 80,
    income: 0,
  });
  const ins = empty.cats.find(c => c.name === 'Insurance')!;
  assert.equal(ins.unplanned, true);
  assert.equal(ins.limit, 4_500_000);
  assert.equal(ins.status.key, 'ok');
  // Nothing reads as overspending just because a bill was paid without a plan.
  assert.equal(empty.budget - empty.spent, 0);
});

test('a fixed bill paid today never eats into today\'s everyday room, and Sunday uses the weekend cap', () => {
  const sunday = new Date(2026, 10, 29, 11, 0, 0);
  const cycle = getCycle(sunday);
  const prevCycle = getCycle(addDays(cycle.start, -1));
  const base = [makeTx('d1', '2026-11-26', 150_000, 'Warteg', 'Dining')];
  const make = (txs: Transaction[]) =>
    computeBudget({ cycle, prevCycle, transactions: txs, prevTransactions: makePrevWeekendWeightedTxs(), bills: [], recat: {}, links: {}, shares: {}, warnAt: 80, income: baseSettings.income });
  const ctx = (txs: Transaction[]) => chatContext({ cycle, budget: make(txs), settings: baseSettings, notes: {}, withNotes: false, now: sunday }).todayBudget;
  const before = ctx(base);
  // Paying a planned bill today (X, a subscription): moves from bills still due to spent, today's room unchanged.
  const withBill = ctx([...base, makeTx('x1', '2026-11-29', 282_523, 'X', 'Subscriptions')]);
  assert.equal(withBill.capKind, 'weekend');
  assert.equal(withBill.activeTodayCap, withBill.weekendCap);
  assert.equal(withBill.everydaySpentToday, 0);
  assert.equal(withBill.remainingSafeSpendToday, withBill.activeTodayCap);
  assert.deepEqual(withBill.fixedBillsPaidToday, [{ name: 'X', amount: 282_523 }]);
  // An installment payment in an everyday category is a bill too.
  const inst: Transaction = { ...makeTx('i1', '2026-11-29', 500_000, 'iBox', 'Shopping'), account: 'CC BCA', plan: { of: 'p1', month: 2, months: 6, part: 'price' } };
  const withInst = ctx([...base, inst]);
  assert.equal(withInst.everydaySpentToday, 0);
  // Everyday spending today does count, against a cap fixed at the start of the day.
  const lunch = ctx([...base, makeTx('l1', '2026-11-29', 90_000, 'Bakmi', 'Dining')]);
  assert.equal(lunch.everydaySpentToday, 90_000);
  assert.equal(lunch.activeTodayCap, before.activeTodayCap);
  assert.equal(lunch.remainingSafeSpendToday, before.activeTodayCap - 90_000);
});

test('spendWindows: rest of weekend and week are computed forward from today, without double-counting Saturday', () => {
  const run = (now: Date, txs: Transaction[]) => {
    const cycle = getCycle(now);
    const prevCycle = getCycle(addDays(cycle.start, -1));
    const budget = computeBudget({ cycle, prevCycle, transactions: txs, prevTransactions: makePrevWeekendWeightedTxs(), bills: [], recat: {}, links: {}, shares: {}, warnAt: 80, income: baseSettings.income });
    return chatContext({ cycle, budget, settings: baseSettings, notes: {}, withNotes: false, now });
  };
  const sat = run(new Date(2026, 10, 28, 10, 0, 0), [makeTx('a', '2026-11-28', 60_000, 'Tuku', 'Dining')]);
  const w = sat.spendWindows;
  // Saturday: today's cap + Sunday's cap, less today's everyday spend.
  assert.equal(w.restOfWeekend!.days, 2);
  assert.equal(w.restOfWeekend!.budget, sat.todayBudget.activeTodayCap + sat.todayBudget.weekendCap);
  assert.equal(w.restOfWeekend!.remaining, w.restOfWeekend!.budget - 60_000);
  assert.equal(w.restOfWeekThroughSunday.days, 2);
  assert.deepEqual(w.thisWeekend!.days.map(d => d.day), ['Saturday', 'Sunday']);

  const sun = run(new Date(2026, 10, 29, 10, 0, 0), [makeTx('a', '2026-11-28', 60_000, 'Tuku', 'Dining')]);
  // Sunday: only today is left; Saturday shows as past with what was spent, and isn't added on top.
  assert.equal(sun.spendWindows.restOfWeekend!.days, 1);
  assert.equal(sun.spendWindows.restOfWeekend!.remaining, sun.todayBudget.remainingSafeSpendToday);
  const satRow = sun.spendWindows.thisWeekend!.days[0];
  assert.equal(satRow.day, 'Saturday');
  assert.equal(satRow.past, true);
  assert.equal(satRow.everydaySpent, 60_000);
  // Saturday's cap is worked out too, so the weekend can be shown whole.
  assert.ok((satRow.cap ?? 0) > 0);

  const wed = run(new Date(2026, 10, 25, 15, 0, 0), []);
  assert.equal(wed.spendWindows.restOfWeekend, undefined);
  assert.equal(wed.spendWindows.restOfWeekThroughSunday.days, 5);
});

test('every "left" agrees: bills still due are set aside in their own category, and fixed plans cover all their bills', () => {
  const now = new Date(2026, 10, 29, 10, 0, 0);
  const cycle = getCycle(now);
  const prevCycle = getCycle(addDays(cycle.start, -1));
  const bills = [
    // An installment due later this cycle, counted in Shopping.
    { date: new Date(2026, 11, 21), title: 'Saturdays (2/3)', category: 'Shopping', amount: 568_500, source: 'Installment' },
    // Subscriptions due in a fixed category whose plan is only the tracked X bill.
    { date: new Date(2026, 11, 6), title: 'Claude', category: 'Subscriptions', amount: 349_000, source: 'Subscription' },
    { date: new Date(2026, 11, 7), title: 'Canva', category: 'Subscriptions', amount: 95_000, source: 'Subscription' },
  ];
  const b = computeBudget({
    cycle,
    prevCycle,
    transactions: [makeTx('x', '2026-11-29', 282_523, 'X', 'Subscriptions'), makeTx('s', '2026-11-26', 100_000, 'Uniqlo', 'Shopping')],
    prevTransactions: [],
    bills,
    recat: {},
    links: {},
    shares: {},
    warnAt: 80,
    income: baseSettings.income,
    fixedBillLimits: { Subscriptions: 282_523 },
  });
  const shop = b.cats.find(c => c.name === 'Shopping')!;
  const subs = b.cats.find(c => c.name === 'Subscriptions')!;
  // Shopping's plan includes the installment, and what's left of it doesn't.
  assert.equal(shop.due, 568_500);
  assert.equal(Math.round(shop.remaining), Math.round(shop.limit - 100_000 - 568_500));
  // Subscriptions plans X plus what's still due, so the Plan total covers every bill held back.
  assert.equal(subs.limit, 282_523 + 349_000 + 95_000);
  assert.equal(subs.remaining, 0);
  // The cycle's "left" is the sum of every category's left: Summary, Categories and Maxie say the same.
  const cycleLeft = b.budget - b.spent - b.fixedDue;
  const catsLeft = b.cats.reduce((a, c) => a + c.remaining, 0);
  assert.ok(Math.abs(cycleLeft - catsLeft) < 1);
});

test('subscriptions: a month name in the bank line still matches, and a bill due today is held back', () => {
  const now = new Date(2026, 10, 29, 10, 0, 0);
  const cycle = getCycle(now);
  const sub: Subscription = { name: 'Telkomsel', merchant: 'atpy telkmsl okt', amount: 133_200, every: 'month', next: '2026-11-17', account: 'CC BCA', status: 'active' };
  const charge = { ...makeTx('t', '2026-11-12', 134_754, 'Atpy Telkmsl Nov 0812', 'Phone & internet'), account: 'CC BCA', type: 'expense' as const };
  const found = chargesBySub({ tel: sub }, [charge]).get('tel') ?? [];
  assert.equal(found.length, 1);
  const st = subState(sub, found, now);
  assert.equal(st.state, 'ok');
  assert.equal(st.next?.getDate(), 12);
  const today: Subscription = { ...sub, name: 'MyRepublic', merchant: 'autopay', amount: 372_950, next: '2026-11-29' };
  const due = subscriptionBills({ my: today }, { my: subState(today, [], now) }, cycle, () => 'Phone & internet');
  assert.equal(due.length, 1);
  assert.equal(due[0].amount, 372_950);
});

test("this cycle's plan applies to your own categories too", () => {
  applyCategorySettings([{ name: 'Gifts', type: 'variable', icon: 'gift', color: '#c9a227', limitPct: 2 }], { cycleLimits: { Gifts: 2.58, Dining: 7.9 } });
  assert.equal(categoryByName('Gifts')?.limitPct, 2.58);
  assert.equal(categoryByName('Dining')?.limitPct, 7.9);
  applyCategorySettings([]);
});

test('installments count once, in Installments: never as Shopping spending', () => {
  const now = new Date(2026, 10, 29, 10, 0, 0);
  const cycle = getCycle(now);
  const prevCycle = getCycle(addDays(cycle.start, -1));
  const pay: Transaction = { ...makeTx('t~2', '2026-11-27', 306_705, 'Tokopedia (2/6)', 'Shopping'), account: 'CC BCA', type: 'expense', plan: { of: 't', month: 2, months: 6, part: 'price', for: 'Shopping' } };
  const due = { date: new Date(2026, 11, 21), title: 'Saturdays (2/3)', category: 'Installments', amount: 568_500, source: 'Installment' };
  const b = computeBudget({ cycle, prevCycle, transactions: [pay], prevTransactions: [], bills: [due], recat: {}, links: {}, shares: {}, warnAt: 80, income: baseSettings.income });
  const shop = b.cats.find(c => c.name === 'Shopping')!;
  const inst = b.cats.find(c => c.name === 'Installments')!;
  assert.equal(shop.spent, 0);
  assert.equal(shop.due, 0);
  assert.equal(inst.spent, 306_705);
  assert.equal(inst.limit, 306_705 + 568_500);
  assert.equal(inst.type, 'fixed');
});

test("Sunday: Saturday's cap is worked out, and its leftover only nudges today's cap", () => {
  const sunday = new Date(2026, 10, 29, 11, 0, 0);
  const cycle = getCycle(sunday);
  const prevCycle = getCycle(addDays(cycle.start, -1));
  const txs = [makeTx('s1', '2026-11-28', 94_168, 'Sate', 'Take out'), makeTx('d1', '2026-11-29', 186_888, 'Aeon', 'Groceries')];
  const b = computeBudget({ cycle, prevCycle, transactions: txs, prevTransactions: makePrevWeekendWeightedTxs(), bills: [], recat: {}, links: {}, shares: {}, warnAt: 80, income: baseSettings.income });
  const w = spendWindows(b, cycle);
  const sat = w.weekend!.days.find(d => d.day === 'Saturday')!;
  const sun = w.weekend!.days.find(d => d.day === 'Sunday')!;
  assert.equal(sat.past, true);
  assert.ok(sat.cap! > sat.everydaySpent);
  assert.equal(w.weekend!.totalSpent, 94_168 + 186_888);
  assert.ok(Math.abs(w.weekend!.totalCap - (sat.cap! + sun.cap!)) < 1);
  // Saturday came in under, so today's cap is a little higher, by much less than the whole leftover.
  assert.ok(w.weekend!.todayCapChangeFromSaturday! > 0);
  assert.ok(w.weekend!.todayCapChangeFromSaturday! < w.weekend!.saturdayLeftover! / 5);
  const ctx = chatContext({ cycle, budget: b, settings: baseSettings, notes: {}, withNotes: false, now: sunday });
  assert.equal(ctx.spendWindows.thisWeekend?.weekendSpentTotal, 94_168 + 186_888);
});

test('Bills list: subscriptions in a fixed category say paid, set aside or late', () => {
  const now = new Date(2026, 10, 29, 10, 0, 0);
  const cycle = getCycle(now);
  const subs: Record<string, Subscription> = {
    claude: { name: 'Claude', merchant: 'claude', amount: 349_000, every: 'month', next: '2026-12-06', account: 'CC BCA', status: 'active' },
    icloud: { name: 'iCloud', merchant: 'apple', amount: 199_000, every: 'month', next: '2026-11-26', account: 'CC BCA', status: 'active' },
    tel: { name: 'Telkomsel', merchant: 'telkomsel', amount: 133_200, every: 'month', next: '2026-11-17', account: 'CC BCA', status: 'active' },
    grab: { name: 'Grab ride pass', merchant: 'grab pass', amount: 24_000, every: 'month', next: '2026-12-10', account: 'CC BCA', status: 'active' },
  };
  const paid = { ...makeTx('a', '2026-11-26', 199_000, 'Apple', 'Subscriptions'), type: 'expense' as const };
  const charges = chargesBySub(subs, [paid]);
  const states = Object.fromEntries(Object.entries(subs).map(([id, x]) => [id, subState(x, charges.get(id) ?? [], now)]));
  const cat: Record<string, string> = { claude: 'Subscriptions', icloud: 'Subscriptions', tel: 'Utilities', grab: 'Transport' };
  const rows = subscriptionBillRows(subs, states, charges, cycle, id => cat[id]);
  const by = Object.fromEntries(rows.map(r => [r.id, r]));
  assert.equal(by.claude.state, 'held');
  assert.equal(by.icloud.state, 'paid');
  assert.equal(by.icloud.chargeIds[0], 'a');
  assert.equal(by.tel.state, 'late');
  // An everyday-category subscription is set aside in that category, not listed as a bill.
  assert.equal(by.grab, undefined);
});

test('chatContext analytics computes structure, weekend rhythm, silent leaks, multi-cycle trends, and strategist deep routing', () => {
  const sat = new Date(2026, 10, 28, 11, 58, 0);
  const cycle = getCycle(sat);
  const prevCycle = getCycle(addDays(cycle.start, -1));
  const currentTxs = [
    makeTx('c1', '2026-11-26', 65_000, 'Kopi Kenangan', 'Cafe'),
    makeTx('c2', '2026-11-27', 65_000, 'Kopi Kenangan', 'Cafe'),
    makeTx('c3', '2026-11-28', 65_000, 'Kopi Kenangan', 'Cafe'),
    makeTx('d1', '2026-11-28', 480_000, 'Union', 'Dining'),
  ];
  const prevTxs = makePrevWeekendWeightedTxs();
  const budget = computeBudget({
    cycle,
    prevCycle,
    transactions: currentTxs,
    prevTransactions: prevTxs,
    bills: [],
    recat: {},
    links: {},
    shares: {},
    warnAt: 80,
    income: baseSettings.income,
  });
  const ctx = chatContext({
    cycle,
    budget,
    settings: baseSettings,
    notes: {},
    withNotes: false,
    now: sat,
    allTxs: [
      ...budget.txs,
      ...prevTxs.map(t => ({
        ...t,
        cat: t.category,
        net: t.amount,
        reimb: 0,
        isIncome: false,
        isTransfer: false,
        isCredit: false,
      })),
    ],
    insightLevel: 'strategist',
  });

  assert.equal(ctx.insightLevel, 'strategist');
  assert.ok(ctx.analytics.structure.fixedCostRatioPct >= 0);
  assert.ok(ctx.analytics.rhythm.weekendAvgPerDay > ctx.analytics.rhythm.weekdayAvgPerDay);
  assert.equal(ctx.analytics.silentLeaks?.[0]?.merchant, 'Kopi Kenangan');
  assert.equal(ctx.analytics.silentLeaks?.[0]?.visits, 3);
  assert.equal(ctx.analytics.silentLeaks?.[0]?.annualised, 195_000 * 12);
  assert.ok(ctx.analytics.categoryTrends?.some(t => t.category === 'Dining' && (t.recentCycleAvg ?? 0) > 0));
  assert.ok((ctx.analytics.runwayLevers.unitInRunwayDays ?? 0) > 0);

  // Strategist mode keeps deeper reasoning on; companion mode reserves deep mode for analytical prompts.
  assert.equal(shouldUseDeepMode('why am I overspending?', false, 'companion'), true);
  assert.equal(shouldUseDeepMode('check today budget', false, 'companion'), false);
  assert.equal(shouldUseDeepMode('check today budget', false, 'strategist'), true);
});

console.log(`\nall passed (${passed})`);

import test from 'node:test';
import assert from 'node:assert/strict';
import type { PerpNote, PerpTrade } from '../../lib/perps';
import type { AnyTrade } from './trades';
import { buildRecapRows, calcPositionSize, exportRecapCsv, isoWeekOf, summarizeRecap } from './recap';

const mkPerp = (opts: {
  id: string;
  coin: string;
  side: 'Long' | 'Short';
  opened: string;
  closed: string | null;
  entry: number;
  exit: number | null;
  size: number;
  pnl: number;
  setup?: string;
}): AnyTrade => {
  const opened = new Date(opts.opened);
  const closed = opts.closed ? new Date(opts.closed) : null;
  const perp: PerpTrade = {
    id: opts.id,
    coin: opts.coin,
    side: opts.side,
    opened,
    closed,
    fills: [],
    entry: opts.entry,
    exit: opts.exit,
    maxSize: opts.size,
    maxNotional: opts.entry * opts.size,
    fees: 0,
    funding: 0,
    pnl: opts.pnl,
    liquidated: false,
  };
  return {
    key: 'p:' + opts.id,
    source: 'perp',
    name: opts.coin,
    side: opts.side,
    opened,
    closed,
    pnl: opts.pnl * 16_000,
    ret: closed ? (opts.pnl / (opts.entry * opts.size)) * 100 : null,
    r: null,
    fees: 0,
    funding: 0,
    liquidated: false,
    setup: opts.setup,
    mistakes: [],
    perp,
  };
};

test('isoWeekOf computes ISO week and year across boundaries', () => {
  const w = isoWeekOf(new Date('2026-12-09T12:42:00'));
  assert.equal(w.year, 2026);
  assert.equal(w.week, 50);
  assert.equal(w.label, 'Wk 50');
});

test('buildRecapRows and summarizeRecap compute W/L/BE, auto SL priority, R multiples, and risk helper', () => {
  const items: AnyTrade[] = [
    mkPerp({
      id: 't1',
      coin: 'ETH',
      side: 'Long',
      opened: '2026-12-02T10:51:00',
      closed: '2026-12-03T08:00:00',
      entry: 1628.88,
      exit: 1601.58,
      size: 7.58,
      pnl: -206.96,
      setup: 'Shark',
    }),
    mkPerp({
      id: 't2',
      coin: 'HYPE',
      side: 'Long',
      opened: '2026-12-02T11:08:00',
      closed: '2026-12-03T09:00:00',
      entry: 60.007,
      exit: 60.007,
      size: 73.3,
      pnl: 0,
      setup: 'Shark',
    }),
    mkPerp({
      id: 't3',
      coin: 'BTC',
      side: 'Long',
      opened: '2026-12-03T22:16:00',
      closed: '2026-12-04T09:00:00',
      entry: 51301.5,
      exit: 53199,
      size: 0.468,
      pnl: 888,
      setup: 'SS',
    }),
    mkPerp({
      id: 't4',
      coin: 'BTC',
      side: 'Long',
      opened: '2026-12-16T17:24:00',
      closed: null,
      entry: 43053.3,
      exit: null,
      size: 0.2126,
      pnl: 0,
      setup: 'SS',
    }),
  ];

  const perpNotes: Record<string, PerpNote> = {
    t1: { setup: 'Shark', mistakes: '', rating: 0, note: '', tf: '1h', autoSl: 1601.58, autoStopSet: true, autoTargetSet: true },
    t2: { setup: 'Shark', mistakes: '', rating: 0, note: '', tf: '4h', sl: 56.915, stopSet: true },
    t3: { setup: 'SS', mistakes: '', rating: 0, note: '', tf: '5', sl: 50815.1, stopSet: true, targetSet: true },
  };

  const rows = buildRecapRows({
    items,
    source: 'perp',
    initialCapital: 41_392.2,
    fxRate: 16_000,
    currency: 'USD',
    perpNotes,
    openPositions: [{ coin: 'BTC', size: 0.2126, entry: 43053.3, unrealized: 55 }],
    openTriggers: { BTC: { sl: 41987, stopSet: true, targetSet: true } },
  });

  assert.equal(rows.length, 4);
  assert.equal(rows[0].nr, 1);
  assert.equal(rows[0].outcome, 'L');
  assert.equal(rows[0].stopSource, 'auto');
  assert.equal(rows[0].stopSet, true);
  assert.ok(Math.abs((rows[0].rr ?? 0) - -1) < 0.05);

  assert.equal(rows[1].outcome, 'BE');
  assert.equal(rows[2].outcome, 'W');
  assert.ok((rows[2].rr ?? 0) > 3.5);

  assert.equal(rows[3].outcome, 'OPEN');
  assert.equal(rows[3].stopLoss, 41987);
  assert.equal(rows[3].stopSource, 'auto');
  assert.equal(rows[3].pnl, 55);

  const sum = summarizeRecap(rows, { initialCapital: 41_392.2, currentValue: 45_330.65, defaultRiskPct: 0.5 });
  assert.equal(sum.wins, 1);
  assert.equal(sum.losses, 1);
  assert.equal(sum.breakeven, 1);
  assert.equal(sum.openTrades, 1);
  assert.equal(sum.winRate, 50);
  assert.ok(Math.abs(sum.nextRiskValue - 226.65325) < 0.001);

  const sizer = calcPositionSize(sum.nextRiskValue, 43053.3, 41987);
  assert.ok(sizer && Math.abs(sizer.size - 226.65325 / (43053.3 - 41987)) < 1e-6);

  const csv = exportRecapCsv(rows);
  assert.ok(csv.startsWith('Nr,Year,Week,'));
  assert.ok(csv.includes('Shark'));
});

test('buildRecapRows ignores wrong-side and outlier autoSl values while preserving manual sl', () => {
  const items: AnyTrade[] = [
    mkPerp({
      id: 'short_wrong_side',
      coin: 'BTC',
      side: 'Short',
      opened: '2026-12-18T00:08:00',
      closed: null,
      entry: 46300,
      exit: null,
      size: 0.02323,
      pnl: 0,
    }),
    mkPerp({
      id: 'short_outlier',
      coin: 'ETH',
      side: 'Short',
      opened: '2026-12-17T08:07:00',
      closed: '2026-12-17T08:15:00',
      entry: 2000,
      exit: 1995,
      size: 1,
      pnl: 5,
    }),
    mkPerp({
      id: 'long_wrong_side',
      coin: 'SOL',
      side: 'Long',
      opened: '2026-12-17T09:00:00',
      closed: '2026-12-17T09:10:00',
      entry: 150,
      exit: 155,
      size: 2,
      pnl: 10,
    }),
    mkPerp({
      id: 'manual_override',
      coin: 'HYPE',
      side: 'Short',
      opened: '2026-12-17T10:00:00',
      closed: '2026-12-17T10:20:00',
      entry: 50,
      exit: 48,
      size: 10,
      pnl: 20,
    }),
  ];

  const rows = buildRecapRows({
    items,
    source: 'perp',
    initialCapital: 1000,
    fxRate: 16_000,
    currency: 'USD',
    perpNotes: {
      // Trigger below entry on Short is a Take Profit, not Stop Loss
      short_wrong_side: { setup: '', mistakes: '', rating: 0, note: '', autoSl: 45527, autoStopSet: true },
      // >35% away autoSl should be ignored as unrelated/outlier
      short_outlier: { setup: '', mistakes: '', rating: 0, note: '', autoSl: 2900, autoStopSet: true },
      // Trigger above entry on Long is a Take Profit, not Stop Loss
      long_wrong_side: { setup: '', mistakes: '', rating: 0, note: '', autoSl: 160, autoStopSet: true },
      // Manual SL must always be trusted even if wide
      manual_override: { setup: '', mistakes: '', rating: 0, note: '', sl: 75 },
    },
    openTriggers: {
      BTC: { sl: 45527, stopSet: true, targetSet: true },
    },
  });

  const byId = new Map(rows.map(r => [r.trade.perp!.id, r]));
  const rWrongShort = byId.get('short_wrong_side')!;
  const rOutlierShort = byId.get('short_outlier')!;
  const rWrongLong = byId.get('long_wrong_side')!;
  const rManual = byId.get('manual_override')!;

  assert.equal(rWrongShort.stopLoss, null);
  assert.equal(rWrongShort.riskValue, null);
  assert.equal(rWrongShort.stopSet, false);
  assert.equal(rWrongShort.targetSet, true);

  assert.equal(rOutlierShort.stopLoss, null);
  assert.equal(rOutlierShort.riskValue, null);
  assert.equal(rOutlierShort.stopSet, false);

  assert.equal(rWrongLong.stopLoss, null);
  assert.equal(rWrongLong.stopSet, false);

  assert.equal(rManual.stopLoss, 75);
  assert.equal(rManual.stopSource, 'manual');
  assert.equal(rManual.riskValue, 250);
  assert.equal(rManual.stopSet, true);
});

test('buildRecapRows anchors equityAtEntry backward from live currentValue and computes exact vs effective leverage', () => {
  const items: AnyTrade[] = [
    mkPerp({
      id: 'c1',
      coin: 'ETH',
      side: 'Long',
      opened: '2026-12-18T10:00:00',
      closed: '2026-12-18T10:30:00',
      entry: 3000,
      exit: 3010,
      size: 0.05, // notional 150
      pnl: 6.8,
    }),
    mkPerp({
      id: 'o1',
      coin: 'BTC',
      side: 'Short',
      opened: '2026-12-19T05:34:00',
      closed: null,
      entry: 45644,
      exit: null,
      size: 0.03307,
      pnl: 0,
    }),
  ];
  // Seed realistic open-trade fee and funding so backward anchor accounts for them.
  items[1].perp!.fees = 0.68;
  items[1].perp!.funding = 0.03;

  const rows = buildRecapRows({
    items,
    source: 'perp',
    initialCapital: 227, // stale net deposits from before withdrawals
    currentValue: 30,    // real live equity today
    fxRate: 16_000,
    currency: 'USD',
    openPositions: [
      {
        coin: 'BTC',
        size: -0.03307,
        entry: 45644,
        unrealized: -6.8,
        leverage: 40,
        leverageType: 'cross',
        marginUsed: 37.74, // initial margin > live cross equity (30) -> capped to 30
        liquidationPx: 46188,
        positionValue: 1509.45,
        markPx: 45812,
      },
    ],
  });

  const byId = new Map(rows.map(r => [r.trade.perp!.id, r]));
  const openRow = byId.get('o1')!;
  const closedRow = byId.get('c1')!;

  // anchor = 30 - (-6.80) + (0.68 - 0.03) = 37.45 -> -6.80 / 37.45 = -18.158%
  assert.ok(Math.abs(openRow.equityAtEntry - 37.45) < 0.001);
  assert.ok(Math.abs((openRow.profitPct ?? 0) - -18.158) < 0.05);
  assert.equal(openRow.leverage, 40);
  assert.equal(openRow.leverageSource, 'exact');
  assert.equal(openRow.leverageType, 'cross');
  // Cross margin capped at live currentValue (30)
  assert.equal(openRow.marginUsed, 30);
  assert.equal(openRow.notionalValue, 1509.45);
  assert.equal(openRow.liquidationPx, 46188);
  assert.equal(openRow.markPrice, 45812);

  // Closed row steps backward: eqBefore = 37.45 - 6.80 = 30.65 -> effective lev = 150 / 30.65 = 4.89x
  assert.ok(Math.abs(closedRow.equityAtEntry - 30.65) < 0.001);
  assert.equal(closedRow.leverageSource, 'effective');
  assert.ok(Math.abs((closedRow.leverage ?? 0) - 150 / 30.65) < 0.01);
  assert.equal(closedRow.closeHour, '10:30');
});

test('buildRecapRows adjusts backward equity with timestamped deposits, withdrawals, overlapping closes, and manual lev override', () => {
  // Exact scenario from #624 screenshot: $1,554.69 notional, -$2.60 P/L, equity was $35.76 before a later +$110.50 deposit.
  const tOpen624 = new Date('2026-12-18T23:01:00').getTime();
  const tClose624 = new Date('2026-12-18T23:02:00').getTime();
  const tDeposit = new Date('2026-12-19T06:00:00').getTime();
  const tWithdraw = new Date('2026-12-19T08:00:00').getTime();

  const items: AnyTrade[] = [
    mkPerp({
      id: '624',
      coin: 'BTC',
      side: 'Long',
      opened: '2026-12-18T23:01:00',
      closed: '2026-12-18T23:02:00',
      entry: 45313,
      exit: 45278,
      size: 0.03431, // notional 1554.68903
      pnl: -2.6,
    }),
    // 0ms open+close trade after the deposit
    mkPerp({
      id: '625',
      coin: 'BTC',
      side: 'Short',
      opened: '2026-12-19T07:00:00',
      closed: '2026-12-19T07:00:00',
      entry: 45000,
      exit: 44900,
      size: 0.04, // notional 1800
      pnl: 3.0,
    }),
  ];

  // After #624: 35.76 - 2.60 = 33.16; +110.50 deposit = 143.66; +3.00 (#625) = 146.66; -20.00 withdrawal = 126.66 live
  const rows = buildRecapRows({
    items,
    source: 'perp',
    initialCapital: 126.66,
    currentValue: 126.66,
    flows: [
      { t: tDeposit, a: 110.5 },
      { t: tWithdraw, a: -20 },
    ],
    fxRate: 16_000,
    currency: 'USD',
    perpNotes: {
      '625': {
        setup: '',
        mistakes: '',
        rating: 0,
        note: '',
        lev: 40,
      },
    },
  });

  const byId = new Map(rows.map(r => [r.trade.perp!.id, r]));
  const r624 = byId.get('624')!;
  const r625 = byId.get('625')!;

  assert.ok(tOpen624 < tClose624 && tClose624 < tDeposit && tDeposit < tWithdraw);
  // #624 must recover true pre-deposit equity ($35.76), ~43.5x effective leverage, and -7.27% P/L %
  assert.ok(Math.abs(r624.equityAtEntry - 35.76) < 0.01, `expected 35.76, got ${r624.equityAtEntry}`);
  assert.equal(r624.leverageSource, 'effective');
  assert.ok(Math.abs((r624.leverage ?? 0) - 1554.68903 / 35.76) < 0.05);
  assert.ok(Math.abs((r624.profitPct ?? 0) - (-2.6 / 35.76) * 100) < 0.05);

  // #625 (0ms open+close) recovers equity before #625 and withdrawal: 126.66 + 20 - 3 = 143.66
  assert.ok(Math.abs(r625.equityAtEntry - 143.66) < 0.01, `expected 143.66, got ${r625.equityAtEntry}`);
  // Manual lev=40 overrides effective leverage and computes marginUsed = 1800 / 40 = 45 (uncapped on closed trade)
  assert.equal(r625.leverage, 40);
  assert.equal(r625.leverageSource, 'exact');
  assert.ok(Math.abs((r625.marginUsed ?? 0) - 45) < 0.001);
});

test('buildRecapRows handles overlapping closed trades using exact close timestamps', () => {
  const items: AnyTrade[] = [
    // Trade A opens first, closes LAST
    mkPerp({
      id: 'A',
      coin: 'BTC',
      side: 'Long',
      opened: '2026-12-18T10:00:00',
      closed: '2026-12-18T12:00:00',
      entry: 45000,
      exit: 45100,
      size: 0.02,
      pnl: 10,
    }),
    // Trade B opens second, closes FIRST
    mkPerp({
      id: 'B',
      coin: 'ETH',
      side: 'Long',
      opened: '2026-12-18T10:30:00',
      closed: '2026-12-18T11:00:00',
      entry: 3000,
      exit: 3050,
      size: 0.1,
      pnl: 5,
    }),
  ];
  // Start equity 100 -> B closes (+5 at 11:00) -> A closes (+10 at 12:00) -> currentValue 115
  const rows = buildRecapRows({
    items,
    source: 'perp',
    initialCapital: 100,
    currentValue: 115,
    fxRate: 16_000,
    currency: 'USD',
  });
  const byId = new Map(rows.map(r => [r.trade.perp!.id, r]));
  // Both opened before either closed, so both saw starting equity of 100
  assert.ok(Math.abs(byId.get('B')!.equityAtEntry - 100) < 0.001);
  assert.ok(Math.abs(byId.get('A')!.equityAtEntry - 100) < 0.001);
});

test('buildRecapRows uses 4-tier leverage priority: manual > live/snapshot > coinLeverage > effective', () => {
  const items: AnyTrade[] = [
    // #635 scenario: closed BTC trade without live snapshot, coin setting is 40x cross
    mkPerp({
      id: '635',
      coin: 'BTC',
      side: 'Short',
      opened: '2026-12-20T13:50:00',
      closed: '2026-12-20T14:41:00',
      entry: 46584,
      exit: 46528,
      size: 0.02974, // notional ~1385.40816
      pnl: 0.85,
    }),
    // Manual override beats coinLeverage
    mkPerp({
      id: '636',
      coin: 'BTC',
      side: 'Long',
      opened: '2026-12-20T14:56:00',
      closed: '2026-12-20T16:06:00',
      entry: 46567,
      exit: 46478,
      size: 0.03899,
      pnl: -5.15,
    }),
    // Coin without coinLeverage falls back to effective
    mkPerp({
      id: '637',
      coin: 'SOL',
      side: 'Long',
      opened: '2026-12-20T16:28:00',
      closed: '2026-12-20T16:37:00',
      entry: 200,
      exit: 199,
      size: 5, // notional 1000
      pnl: -5,
    }),
  ];

  // After #635 (+0.85) -> 116.52; after #636 (-5.15) -> 111.37; after #637 (-5) -> 106.37 live
  const rows = buildRecapRows({
    items,
    source: 'perp',
    initialCapital: 106.37,
    currentValue: 106.37,
    coinLeverage: { BTC: { lev: 40, type: 'cross' } },
    perpNotes: {
      '636': { setup: '', mistakes: '', rating: 0, note: '', lev: 20 },
    },
    fxRate: 16_000,
    currency: 'USD',
  });

  const byId = new Map(rows.map(r => [r.trade.perp!.id, r]));
  const r635 = byId.get('635')!;
  const r636 = byId.get('636')!;
  const r637 = byId.get('637')!;

  assert.ok(Math.abs(r635.equityAtEntry - 115.67) < 0.01);
  assert.equal(r635.leverage, 40);
  assert.equal(r635.leverageSource, 'coin');
  assert.equal(r635.leverageType, 'cross');
  assert.ok(Math.abs((r635.marginUsed ?? 0) - r635.notionalValue / 40) < 0.01);
  assert.ok(Math.abs((r635.effectiveLeverage ?? 0) - r635.notionalValue / 115.67) < 0.01);

  assert.equal(r636.leverage, 20);
  assert.equal(r636.leverageSource, 'exact');
  assert.equal(r636.leverageType, 'cross');
  assert.ok(Math.abs((r636.marginUsed ?? 0) - r636.notionalValue / 20) < 0.01);

  assert.equal(r637.leverageSource, 'effective');
  assert.equal(r637.marginUsed, null);
  assert.ok(Math.abs((r637.leverage ?? 0) - 1000 / 111.37) < 0.01);
});

test('buildRecapRows resolves manual and auto targetPrice with direction validation and CSV export', () => {
  const items: AnyTrade[] = [
    mkPerp({
      id: 'tp_manual',
      coin: 'BTC',
      side: 'Long',
      opened: '2026-12-22T09:00:00',
      closed: '2026-12-22T12:00:00',
      entry: 95000,
      exit: 98000,
      size: 0.05,
      pnl: 150,
    }),
    mkPerp({
      id: 'tp_auto_valid',
      coin: 'ETH',
      side: 'Short',
      opened: '2026-12-22T13:00:00',
      closed: null,
      entry: 3400,
      exit: null,
      size: 1,
      pnl: 0,
    }),
    mkPerp({
      id: 'tp_auto_wrong_side',
      coin: 'SOL',
      side: 'Long',
      opened: '2026-12-22T14:00:00',
      closed: null,
      entry: 200,
      exit: null,
      size: 5,
      pnl: 0,
    }),
  ];

  const rows = buildRecapRows({
    items,
    source: 'perp',
    initialCapital: 1000,
    fxRate: 16_000,
    currency: 'USD',
    perpNotes: {
      tp_manual: { setup: '', mistakes: '', rating: 0, note: '', tp: 99500, autoTp: 97500 },
      tp_auto_valid: { setup: '', mistakes: '', rating: 0, note: '', autoTp: 3150, autoTargetSet: true },
      tp_auto_wrong_side: { setup: '', mistakes: '', rating: 0, note: '', autoTp: 185, autoTargetSet: true },
    },
    openTriggers: {
      SOL: { tp: 185, targetSet: true },
    },
  });

  const byId = new Map(rows.map(r => [r.trade.perp!.id, r]));
  assert.equal(byId.get('tp_manual')!.targetPrice, 99500);
  assert.equal(byId.get('tp_manual')!.targetSource, 'manual');
  assert.equal(byId.get('tp_manual')!.targetSet, true);

  assert.equal(byId.get('tp_auto_valid')!.targetPrice, 3150);
  assert.equal(byId.get('tp_auto_valid')!.targetSource, 'auto');
  assert.equal(byId.get('tp_auto_valid')!.targetSet, true);

  assert.equal(byId.get('tp_auto_wrong_side')!.targetPrice, null);
  assert.equal(byId.get('tp_auto_wrong_side')!.targetSource, null);
  assert.equal(byId.get('tp_auto_wrong_side')!.targetSet, false);

  const csv = exportRecapCsv(rows);
  assert.ok(csv.startsWith('Nr,Year,Week,Entry Date,Status,Hour,Time Frame,Setup,Asset,Side,Leverage,Entry Price,Stop Loss,Take Profit,'));
  assert.ok(csv.includes('99500'));
  assert.ok(csv.includes('3150'));

  const manualItem: AnyTrade = {
    key: 'm:m1',
    source: 'manual',
    name: 'NVDA',
    side: 'Long',
    opened: new Date('2026-12-22T10:00:00'),
    closed: null,
    pnl: 0,
    ret: null,
    r: null,
    fees: 0,
    funding: 0,
    liquidated: false,
    mistakes: [],
    manual: { id: 'm1', tk: 'NVDA', mk: 'US', d: '2026-12-22', px: 130, q: 10, sl: 122, tg: 155 },
  };
  const manualRows = buildRecapRows({
    items: [manualItem],
    source: 'manual',
    initialCapital: 1300,
    fxRate: 16_000,
    currency: 'USD',
  });
  assert.equal(manualRows[0].targetPrice, 155);
  assert.equal(manualRows[0].targetSource, 'manual');
  assert.equal(manualRows[0].targetSet, true);
});

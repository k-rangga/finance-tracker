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

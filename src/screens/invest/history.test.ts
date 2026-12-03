import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDailyHistory, filterHistoryByRange } from './history';
import type { Snap, Trade, TradeUpdate } from './model';

test('buildDailyHistory fills calendar gaps, merges live value, computes day deltas and trade events', () => {
  const snaps: Snap[] = [
    { d: '2026-11-29', v: 10_000_000, c: 9_000_000 },
    { d: '2026-12-01', v: 12_500_000, c: 11_000_000 },
  ];
  const trades: Trade[] = [
    {
      id: 't1',
      mk: 'IDX',
      tk: 'BBCA',
      nm: 'Bank Central Asia',
      d: '2026-12-01',
      px: 9500,
      q: 200,
      st: 'Long-term',
      cv: 4,
      th: 'Core bank',
    },
  ];
  const updates: TradeUpdate[] = [
    {
      id: 'u1',
      tradeId: 't1',
      at: '2026-12-02T09:15:00.000Z',
      kind: 'trim',
      px: 10000,
      q: 100,
    },
  ];

  const rows = buildDailyHistory({
    snaps,
    trades,
    updates,
    liveValue: 13_000_000,
    liveCost: 11_000_000,
    todayISO: '2026-12-02',
  });

  // 29 Nov, 30 Nov (carried gap), 1 Dec, 2 Dec (live upsert)
  assert.equal(rows.length, 4);
  assert.deepEqual(
    rows.map(r => r.d),
    ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'],
  );

  // Gap day carries prior value with 0 change and recorded = false
  assert.equal(rows[1].recorded, false);
  assert.equal(rows[1].v, 10_000_000);
  assert.equal(rows[1].dayDelta, 0);

  // 1 Dec gained 2.5M total: 2M added cost + 500k market movement
  assert.equal(rows[2].recorded, true);
  assert.equal(rows[2].dayDelta, 2_500_000);
  assert.equal(rows[2].flowDelta, 2_000_000);
  assert.equal(rows[2].marketDelta, 500_000);
  assert.deepEqual(rows[2].events, ['Bought BBCA']);

  // 2 Dec upserted live value & cost, +500k day delta (+4%)
  assert.equal(rows[3].recorded, true);
  assert.equal(rows[3].v, 13_000_000);
  assert.equal(rows[3].pl, 2_000_000);
  assert.equal(rows[3].dayDelta, 500_000);
  assert.equal(rows[3].dayDeltaPct, 4);
  assert.deepEqual(rows[3].events, ['Trimmed BBCA']);
});

test('filterHistoryByRange slices to requested timeframe', () => {
  const snaps: Snap[] = [
    { d: '2026-10-15', v: 8_000_000, c: 8_000_000 },
    { d: '2026-11-28', v: 10_000_000, c: 9_000_000 },
    { d: '2026-12-02', v: 10_500_000, c: 9_000_000 },
  ];
  const rows = buildDailyHistory({
    snaps,
    trades: [],
    updates: [],
    liveValue: 10_500_000,
    liveCost: 9_000_000,
    todayISO: '2026-12-02',
  });

  const last7 = filterHistoryByRange(rows, '7D', '2026-12-02');
  assert.equal(last7[0].d, '2026-11-26');
  assert.equal(last7.length, 7);

  const all = filterHistoryByRange(rows, 'All', '2026-12-02');
  assert.equal(all[0].d, '2026-10-15');
});

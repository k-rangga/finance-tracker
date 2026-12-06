import { localIsoDate } from './tradeFilter';
import type { AnyTrade, Group } from './trades';

export type ReviewEquityPoint = {
  index: number;
  key: string;
  name: string;
  side: 'Long' | 'Short';
  timeMs: number;
  label: string;
  tradePnl: number;
  cumPnl: number;
  drawdown: number;
};

export type ReviewDayStat = {
  iso: string;
  label: string;
  pnl: number;
  trades: number;
};

export type ReviewEquitySummary = {
  points: ReviewEquityPoint[];
  netPnl: number;
  grossPnl: number;
  totalFees: number;
  totalFunding: number;
  maxDrawdown: number;
  expectancy: number;
  bestDay: ReviewDayStat | null;
  worstDay: ReviewDayStat | null;
};

const fmtPointLabel = (d: Date): string =>
  d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

const fmtDayLabel = (d: Date): string =>
  d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

/** Builds cumulative P/L equity curve, drawdown, gross vs cost breakdown, expectancy, and best/worst day stats. */
export function buildReviewEquityCurve(closedTrades: readonly AnyTrade[]): ReviewEquitySummary {
  const closed = closedTrades
    .filter((t): t is AnyTrade & { closed: Date } => t.closed !== null)
    .slice()
    .sort((a, b) => a.closed.getTime() - b.closed.getTime());

  let cumPnl = 0;
  let peak = 0;
  let maxDrawdown = 0;
  let totalFees = 0;
  let totalFunding = 0;
  const byDay = new Map<string, ReviewDayStat>();

  const points: ReviewEquityPoint[] = closed.map((t, idx) => {
    cumPnl += t.pnl;
    totalFees += t.fees;
    totalFunding += t.funding;
    if (cumPnl > peak) peak = cumPnl;
    const drawdown = Math.max(0, peak - cumPnl);
    if (drawdown > maxDrawdown) maxDrawdown = drawdown;

    const iso = localIsoDate(t.closed);
    const existing = byDay.get(iso);
    if (existing) {
      existing.pnl += t.pnl;
      existing.trades++;
    } else {
      byDay.set(iso, {
        iso,
        label: fmtDayLabel(t.closed),
        pnl: t.pnl,
        trades: 1,
      });
    }

    return {
      index: idx,
      key: t.key,
      name: t.name,
      side: t.side,
      timeMs: t.closed.getTime(),
      label: fmtPointLabel(t.closed),
      tradePnl: t.pnl,
      cumPnl,
      drawdown,
    };
  });

  let bestDay: ReviewDayStat | null = null;
  let worstDay: ReviewDayStat | null = null;
  for (const day of byDay.values()) {
    if (day.pnl > 0 && (!bestDay || day.pnl > bestDay.pnl)) bestDay = day;
    if (day.pnl < 0 && (!worstDay || day.pnl < worstDay.pnl)) worstDay = day;
  }

  const netPnl = cumPnl;
  const grossPnl = netPnl + totalFees - totalFunding;
  const expectancy = points.length > 0 ? netPnl / points.length : 0;

  return {
    points,
    netPnl,
    grossPnl,
    totalFees,
    totalFunding,
    maxDrawdown,
    expectancy,
    bestDay,
    worstDay,
  };
}

/** Groups closed trades by holding duration (`< 5m scalp`, `5m – 1h`, `1h – 24h`, `1d+`). */
export function breakdownByHoldDuration(closedTrades: readonly AnyTrade[]): Group[] {
  const buckets: { key: string; minMs: number; maxMs: number }[] = [
    { key: '< 5m scalp', minMs: 0, maxMs: 5 * 60_000 },
    { key: '5m – 1h', minMs: 5 * 60_000, maxMs: 60 * 60_000 },
    { key: '1h – 24h', minMs: 60 * 60_000, maxMs: 24 * 60 * 60_000 },
    { key: '1d+', minMs: 24 * 60 * 60_000, maxMs: Number.POSITIVE_INFINITY },
  ];
  const map = new Map<string, Group>();
  for (const b of buckets) map.set(b.key, { key: b.key, trades: 0, wins: 0, pnl: 0 });

  for (const t of closedTrades) {
    if (!t.closed) continue;
    const holdMs = Math.max(0, t.closed.getTime() - t.opened.getTime());
    const bucket = buckets.find(b => holdMs >= b.minMs && holdMs < b.maxMs) ?? buckets[buckets.length - 1];
    const g = map.get(bucket.key)!;
    g.trades++;
    if (t.pnl > 0) g.wins++;
    g.pnl += t.pnl;
  }

  return buckets.map(b => map.get(b.key)!).filter(g => g.trades > 0);
}

const WEEKDAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** Groups closed trades by local weekday in Mon–Sun order, omitting days with no closed trades. */
export function breakdownByDayOfWeek(closedTrades: readonly AnyTrade[]): Group[] {
  const map = new Map<string, Group>();
  for (const d of WEEKDAY_ORDER) map.set(d, { key: d, trades: 0, wins: 0, pnl: 0 });

  for (const t of closedTrades) {
    if (!t.closed) continue;
    const jsDay = t.closed.getDay(); // 0=Sun..6=Sat
    const idx = (jsDay + 6) % 7;
    const g = map.get(WEEKDAY_ORDER[idx])!;
    g.trades++;
    if (t.pnl > 0) g.wins++;
    g.pnl += t.pnl;
  }

  return WEEKDAY_ORDER.map(d => map.get(d)!).filter(g => g.trades > 0);
}

/** Compares closed trades linked to a Journal entry vs. unjournaled trades (returns empty if none are journaled yet). */
export function breakdownJournaledVsUnjournaled(
  closedTrades: readonly AnyTrade[],
  entriesByTradeKey: ReadonlyMap<string, readonly unknown[]>,
): Group[] {
  const journaled: Group = { key: 'Journaled', trades: 0, wins: 0, pnl: 0 };
  const unjournaled: Group = { key: 'Unjournaled', trades: 0, wins: 0, pnl: 0 };

  for (const t of closedTrades) {
    if (!t.closed) continue;
    const isJournaled = (entriesByTradeKey.get(t.key)?.length ?? 0) > 0;
    const g = isJournaled ? journaled : unjournaled;
    g.trades++;
    if (t.pnl > 0) g.wins++;
    g.pnl += t.pnl;
  }

  if (journaled.trades === 0) return [];
  return unjournaled.trades > 0 ? [journaled, unjournaled] : [journaled];
}

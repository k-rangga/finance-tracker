import { addDays, parseISO, toISO } from '../../lib/format';
import { isAdd, isTrim, type Snap, type Trade, type TradeUpdate } from './model';

export type HistoryRange = '7D' | '30D' | '90D' | 'YTD' | '1Y' | 'All';

export type DailySnapRow = {
  /** Calendar date (YYYY-MM-DD). */
  d: string;
  /** Total open portfolio value (IDR). */
  v: number;
  /** Total invested cost basis (IDR). */
  c: number;
  /** Open unrealized P/L (`v - c`). */
  pl: number;
  /** Open unrealized return (`pl / c * 100`). */
  plPct: number;
  /** Change in value vs previous day. */
  dayDelta: number | null;
  /** Percentage change in value vs previous day. */
  dayDeltaPct: number | null;
  /** Change in cost basis vs previous day (new buys / trims). */
  flowDelta: number;
  /** Estimated market movement (`dayDelta - flowDelta`). */
  marketDelta: number | null;
  /** True when backed by a saved snapshot or live prices; false when carried forward across an unrecorded day. */
  recorded: boolean;
  /** Notable trade activity on that day (e.g. `Bought BBCA`, `Trimmed NVDA`). */
  events: string[];
};

/** Build a continuous day-by-day portfolio history table from daily snapshots, live open value, and trade events. */
export function buildDailyHistory({
  snaps,
  trades,
  updates,
  liveValue,
  liveCost,
  todayISO,
}: {
  snaps: Snap[];
  trades: Trade[];
  updates: TradeUpdate[];
  liveValue: number;
  liveCost: number;
  todayISO: string;
}): DailySnapRow[] {
  const byDay = new Map<string, Snap>();
  for (const s of snaps) {
    if (!s.d || !(s.v > 0)) continue;
    byDay.set(s.d, { d: s.d, v: s.v, c: s.c > 0 ? s.c : s.v });
  }
  if (liveValue > 0) {
    byDay.set(todayISO, {
      d: todayISO,
      v: liveValue,
      c: liveCost > 0 ? liveCost : liveValue,
    });
  }
  const snapDays = [...byDay.keys()].sort();
  if (snapDays.length === 0) return [];

  // Index trade activity labels by date so the day-to-day table explains jumps or dips.
  const eventsByDay = new Map<string, string[]>();
  const addEvent = (day: string, label: string) => {
    if (!day) return;
    const list = eventsByDay.get(day);
    if (!list) eventsByDay.set(day, [label]);
    else if (!list.includes(label)) list.push(label);
  };
  const tradeById = new Map(trades.map(t => [t.id, t]));
  for (const t of trades) {
    addEvent(t.d, `Bought ${t.tk}`);
    if (t.ex?.d) addEvent(t.ex.d, `Closed ${t.tk}`);
  }
  for (const u of updates) {
    const parent = tradeById.get(u.tradeId);
    if (!parent) continue;
    const day = u.at.slice(0, 10);
    if (isAdd(u)) addEvent(day, `Added ${parent.tk}`);
    else if (isTrim(u)) addEvent(day, `Trimmed ${parent.tk}`);
  }

  // Expand calendar days continuously across the last 365 days (preserving older snapshots verbatim).
  const firstDay = snapDays[0];
  const lastDay = snapDays[snapDays.length - 1] > todayISO ? snapDays[snapDays.length - 1] : todayISO;
  const gapFloor = toISO(addDays(parseISO(todayISO), -365));
  const rawSeries: { d: string; v: number; c: number; recorded: boolean }[] = [];

  for (const d of snapDays) {
    if (d < gapFloor) {
      const s = byDay.get(d)!;
      rawSeries.push({ d: s.d, v: s.v, c: s.c, recorded: true });
    }
  }

  const walkStart = firstDay < gapFloor ? gapFloor : firstDay;
  let lastKnown =
    rawSeries.length > 0
      ? { v: rawSeries[rawSeries.length - 1].v, c: rawSeries[rawSeries.length - 1].c }
      : byDay.get(walkStart)!;

  let cur = parseISO(walkStart);
  const endDt = parseISO(lastDay);
  while (cur <= endDt) {
    const iso = toISO(cur);
    const hit = byDay.get(iso);
    if (hit) {
      lastKnown = { v: hit.v, c: hit.c };
      rawSeries.push({ d: iso, v: hit.v, c: hit.c, recorded: true });
    } else if (lastKnown) {
      rawSeries.push({ d: iso, v: lastKnown.v, c: lastKnown.c, recorded: false });
    }
    cur = addDays(cur, 1);
  }

  return rawSeries.map((pt, i) => {
    const prev = i > 0 ? rawSeries[i - 1] : null;
    const pl = pt.v - pt.c;
    const plPct = pt.c > 0 ? (pl / pt.c) * 100 : 0;
    const dayDelta = prev ? pt.v - prev.v : null;
    const dayDeltaPct = prev && prev.v > 0 ? (dayDelta! / prev.v) * 100 : null;
    const flowDelta = prev ? pt.c - prev.c : 0;
    const marketDelta = dayDelta != null ? dayDelta - flowDelta : null;
    return {
      d: pt.d,
      v: pt.v,
      c: pt.c,
      pl,
      plPct,
      dayDelta,
      dayDeltaPct,
      flowDelta,
      marketDelta,
      recorded: pt.recorded,
      events: eventsByDay.get(pt.d) ?? [],
    };
  });
}

/** Filter continuous daily rows to a display window while always returning at least the latest snapshot. */
export function filterHistoryByRange(rows: DailySnapRow[], range: HistoryRange, todayISO: string): DailySnapRow[] {
  if (rows.length === 0 || range === 'All') return rows;
  const cutoff =
    range === 'YTD'
      ? `${todayISO.slice(0, 4)}-01-01`
      : toISO(addDays(parseISO(todayISO), -{ '7D': 6, '30D': 29, '90D': 89, '1Y': 364 }[range]));
  const filtered = rows.filter(r => r.d >= cutoff);
  return filtered.length > 0 ? filtered : rows.slice(-1);
}

const niceStep = (target: number): number => {
  const safe = Math.max(target, 1e-6);
  const mag = Math.pow(10, Math.floor(Math.log10(safe)));
  return [1, 2, 2.5, 5, 10, 20].map(k => k * mag).find(x => x >= safe) || safe;
};

/** Compute a rounded 4-interval Y-axis domain; tightens floor when series sits well above zero. */
export function computeChartScale(minVal: number, maxVal: number): { ymin: number; ymax: number; step: number } {
  if (!(maxVal > 0)) return { ymin: 0, ymax: 1, step: 0.25 };
  const tighten = minVal > 0 && minVal >= maxVal * 0.45 && maxVal > minVal;
  if (!tighten) {
    const step = niceStep((maxVal * 1.06) / 4);
    return { ymin: 0, ymax: step * 4, step };
  }
  const lo = Math.max(0, minVal * 0.96);
  const hi = maxVal * 1.04;
  let step = niceStep(Math.max((hi - lo) / 4, maxVal * 0.01));
  let ymin = Math.max(0, Math.floor(lo / step) * step);
  if (ymin + step * 4 < maxVal) {
    step = niceStep((hi - ymin) / 4);
    ymin = Math.max(0, Math.floor(lo / step) * step);
  }
  let ymax = ymin + step * 4;
  while (ymax < maxVal) {
    step *= 2;
    ymax = ymin + step * 4;
  }
  return { ymin, ymax, step };
}

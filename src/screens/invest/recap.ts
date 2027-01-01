import { sum } from '../../lib/format';
import type { JournalEntry } from '../../lib/journal';
import type { OpenTrigger, PerpNote, Position } from '../../lib/perps';
import type { AnyTrade, Source } from './trades';

export type Outcome = 'W' | 'L' | 'BE' | 'OPEN';

export type ManualTradeMeta = {
  tf?: string;
  stopSet?: boolean;
  targetSet?: boolean;
  chartUrl?: string;
};

export type RecapRow = {
  nr: number;
  trade: AnyTrade;
  year: number;
  week: number;
  weekKey: string;
  weekLabel: string;
  closeYear: number | null;
  closeWeek: number | null;
  hour: string;
  closeHour: string | null;
  entryPrice: number;
  exitPrice: number | null;
  markPrice: number | null;
  stopLoss: number | null;
  stopSource: 'manual' | 'auto' | null;
  targetPrice: number | null;
  targetSource: 'manual' | 'auto' | null;
  positionSize: number;
  notionalValue: number;
  leverage: number | null;
  leverageSource: 'exact' | 'coin' | 'effective' | null;
  leverageType: string | null;
  effectiveLeverage: number | null;
  marginUsed: number | null;
  liquidationPx: number | null;
  equityAtEntry: number;
  riskValue: number | null;
  riskPct: number | null;
  rr: number | null;
  pnl: number;
  profitPct: number | null;
  outcome: Outcome;
  tf: string;
  setup: string;
  stopSet: boolean;
  targetSet: boolean;
  chartUrl: string;
};

export type RecapSummary = {
  initialCapital: number;
  currentValue: number;
  totalPnl: number;
  returnPct: number | null;
  totalTrades: number;
  closedTrades: number;
  openTrades: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRate: number | null;
  avgPnl: number | null;
  avgR: number | null;
  rCount: number;
  nextRiskPct: number;
  nextRiskValue: number;
};

/** ISO-8601 week number and week-year for a given local Date. */
export function isoWeekOf(d: Date): { year: number; week: number; key: string; label: string } {
  const utc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const year = utc.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return {
    year,
    week,
    key: `${year}-W${String(week).padStart(2, '0')}`,
    label: `Wk ${week}`,
  };
}

/** First TradingView chart URL mentioned in any linked journal entry body. */
export function extractChartUrl(entries?: JournalEntry[]): string | null {
  if (!entries?.length) return null;
  for (const e of entries) {
    const m = e.body.match(/https?:\/\/(?:www\.)?tradingview\.com\/[^\s)\]"'<>]+/i);
    if (m) return m[0];
  }
  return null;
}

const fmtHour = (d: Date) =>
  d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

function isValidAutoSl(sl: number | null | undefined, entry: number, side: 'Long' | 'Short'): sl is number {
  if (sl == null || !(sl > 0) || !(entry > 0)) return false;
  const correctSide = side === 'Long' ? sl < entry : sl > entry;
  if (!correctSide) return false;
  return Math.abs(entry - sl) / entry <= 0.35;
}

function isValidAutoTp(tp: number | null | undefined, entry: number, side: 'Long' | 'Short'): tp is number {
  if (tp == null || !(tp > 0) || !(entry > 0)) return false;
  return side === 'Long' ? tp > entry : tp < entry;
}

/**
 * Builds chronological (#1..#N) recap rows combining execution fills/entries with risk, stop-loss, R-multiple,
 * and journal chart metadata. Money fields are expressed in USD when `source === 'perp'` or `currency === 'USD'`.
 */
export function buildRecapRows({
  items,
  source,
  initialCapital,
  currentValue,
  flows = [],
  coinLeverage = {},
  fxRate,
  currency,
  perpNotes = {},
  openPositions = [],
  openTriggers = {},
  manualMeta = {},
  entriesByTradeKey,
}: {
  items: AnyTrade[];
  source: Source;
  initialCapital: number;
  /** Optional live account value used to anchor `equityAtEntry` backward (avoids stale post-withdrawal drift). */
  currentValue?: number;
  /** Optional timestamped external USDC cash flows (deposits positive, withdrawals negative). */
  flows?: { t: number; a: number }[];
  /** Optional configured Hyperliquid leverage per coin (fallback for unsnapshotted closed trades). */
  coinLeverage?: Record<string, { lev: number; type?: string | null }>;
  fxRate: number;
  currency: 'IDR' | 'USD';
  perpNotes?: Record<string, PerpNote>;
  openPositions?: Position[];
  openTriggers?: Record<string, OpenTrigger>;
  manualMeta?: Record<string, ManualTradeMeta>;
  entriesByTradeKey?: Map<string, JournalEntry[]>;
}): RecapRow[] {
  const inSource = items
    .filter(t => t.source === source)
    .sort((a, b) => a.opened.getTime() - b.opened.getTime());

  const usdDisplay = source === 'perp' || currency === 'USD';
  const toMoney = (idrAmt: number) => (usdDisplay ? idrAmt / fxRate : idrAmt);
  const posByCoin = new Map<string, Position>();
  for (const p of openPositions) posByCoin.set(p.coin, p);
  const beFloor = usdDisplay ? 1 : 10_000;

  // Compute P/L array first so we can anchor equityAtEntry backward from live `currentValue` using exact timestamps.
  const pnls = inSource.map(t => (t.perp ? (t.closed ? t.perp.pnl : posByCoin.get(t.perp.coin)?.unrealized ?? 0) : toMoney(t.pnl)));
  const equitiesAtEntry = new Array<number>(inSource.length);
  if (currentValue != null && currentValue > 0) {
    const totalOpenUnrealized = pnls.reduce((acc, v, i) => (inSource[i].closed ? acc : acc + v), 0);
    const totalOpenRealizedCost = inSource.reduce((acc, t) => (!t.closed && t.perp ? acc + t.perp.fees - t.perp.funding : acc), 0);
    const anchor = Math.max(0, currentValue - totalOpenUnrealized + totalOpenRealizedCost);
    let eq = anchor > 0 ? anchor : currentValue;

    const events: Array<{ t: number; delta: number; tradeIdx?: number }> = [];
    for (let i = 0; i < inSource.length; i++) {
      const closed = inSource[i].closed;
      if (closed) events.push({ t: closed.getTime(), delta: pnls[i], tradeIdx: i });
    }
    for (const f of flows) {
      if (Number.isFinite(f.t) && Number.isFinite(f.a) && f.a !== 0) {
        events.push({ t: f.t, delta: f.a });
      }
    }
    events.sort((a, b) => {
      if (b.t !== a.t) return b.t - a.t;
      return (b.tradeIdx ?? -1) - (a.tradeIdx ?? -1);
    });

    const appliedTrades = new Set<number>();
    let eIdx = 0;
    for (let i = inSource.length - 1; i >= 0; i--) {
      const tOpen = inSource[i].opened.getTime();
      while (eIdx < events.length && events[eIdx].t > tOpen) {
        const ev = events[eIdx++];
        if (ev.tradeIdx != null) {
          if (appliedTrades.has(ev.tradeIdx)) continue;
          appliedTrades.add(ev.tradeIdx);
        }
        const next = eq - ev.delta;
        if (next > 0) eq = next;
      }
      const closedAt = inSource[i].closed;
      if (closedAt && closedAt.getTime() === tOpen && !appliedTrades.has(i)) {
        appliedTrades.add(i);
        const next = eq - pnls[i];
        if (next > 0) eq = next;
      }
      equitiesAtEntry[i] = eq;
    }
  } else {
    let runningEquity = Math.max(0, initialCapital);
    for (let i = 0; i < inSource.length; i++) {
      equitiesAtEntry[i] = runningEquity > 0 ? runningEquity : initialCapital;
      if (inSource[i].closed && (runningEquity > 0 || initialCapital > 0)) {
        runningEquity += pnls[i];
      }
    }
  }

  return inSource.map((t, idx) => {
    const nr = idx + 1;
    const wk = isoWeekOf(t.opened);
    const closeWk = t.closed ? isoWeekOf(t.closed) : null;
    const equityAtEntry = equitiesAtEntry[idx];

    const p = t.perp;
    const m = t.manual;
    const pNote = p ? perpNotes[p.id] : undefined;
    const openPos = p && !t.closed ? posByCoin.get(p.coin) : undefined;
    const openTrig = p && !t.closed ? openTriggers[p.coin] : undefined;
    const mMeta = m ? manualMeta[m.id] : undefined;
    const linked = entriesByTradeKey?.get(t.key);

    const entryPrice = p ? p.entry : m?.px ?? 0;
    const exitPrice = p ? p.exit : m?.ex?.px ?? null;
    const positionSize = p ? p.maxSize : m?.q ?? 0;

    let notionalValue = 0;
    let leverage: number | null = null;
    let leverageSource: 'exact' | 'coin' | 'effective' | null = null;
    let leverageType: string | null = null;
    let effectiveLeverage: number | null = null;
    let marginUsed: number | null = null;
    if (p) {
      notionalValue = openPos?.positionValue && openPos.positionValue > 0 ? openPos.positionValue : p.maxNotional;
      effectiveLeverage = equityAtEntry > 0 && notionalValue > 0 ? notionalValue / equityAtEntry : null;
      const manualLev = pNote?.lev != null && pNote.lev > 0 ? pNote.lev : null;
      const exactLev = openPos?.leverage ?? pNote?.autoLev ?? null;
      const coinLev = coinLeverage[p.coin];
      if (manualLev != null) {
        leverage = manualLev;
        leverageSource = 'exact';
        leverageType = openPos?.leverageType ?? pNote?.autoLevType ?? coinLev?.type ?? null;
        marginUsed = notionalValue > 0 ? notionalValue / manualLev : null;
      } else if (exactLev != null && exactLev > 0) {
        leverage = exactLev;
        leverageSource = 'exact';
        leverageType = openPos?.leverageType ?? pNote?.autoLevType ?? null;
        marginUsed =
          openPos?.marginUsed != null && openPos.marginUsed > 0
            ? openPos.marginUsed
            : pNote?.autoMargin != null && pNote.autoMargin > 0
              ? pNote.autoMargin
              : notionalValue / exactLev;
      } else if (coinLev != null && coinLev.lev > 0) {
        leverage = coinLev.lev;
        leverageSource = 'coin';
        leverageType = coinLev.type ?? null;
        marginUsed = notionalValue > 0 ? notionalValue / coinLev.lev : null;
      } else if (effectiveLeverage != null) {
        leverage = effectiveLeverage;
        leverageSource = 'effective';
        leverageType = null;
        marginUsed = null;
      }
    } else if (m) {
      const rawNotional = entryPrice * positionSize;
      notionalValue = currency === 'USD' ? (m.mk === 'IDX' ? rawNotional / fxRate : rawNotional) : (m.mk === 'IDX' ? rawNotional : rawNotional * fxRate);
      effectiveLeverage = equityAtEntry > 0 && notionalValue > 0 ? notionalValue / equityAtEntry : null;
      const exactLev = m.lev && m.lev > 1 ? m.lev : null;
      if (exactLev) {
        leverage = exactLev;
        leverageSource = 'exact';
        marginUsed = notionalValue / exactLev;
      } else {
        marginUsed = notionalValue;
      }
    }
    const liquidationPx = openPos?.liquidationPx ?? null;
    const markPrice = openPos ? (openPos.markPx ?? (openPos.positionValue && openPos.size ? openPos.positionValue / Math.abs(openPos.size) : null)) : null;
    if (p && !t.closed && leverageType === 'cross' && marginUsed != null && currentValue != null && currentValue > 0 && marginUsed > currentValue) {
      marginUsed = currentValue;
    }

    let stopLoss: number | null = null;
    let stopSource: 'manual' | 'auto' | null = null;
    if (p) {
      if (pNote?.sl != null && pNote.sl > 0) {
        stopLoss = pNote.sl;
        stopSource = 'manual';
      } else if (isValidAutoSl(pNote?.autoSl, entryPrice, t.side)) {
        stopLoss = pNote!.autoSl!;
        stopSource = 'auto';
      } else if (isValidAutoSl(openTrig?.sl, entryPrice, t.side)) {
        stopLoss = openTrig!.sl!;
        stopSource = 'auto';
      }
    } else if (m?.sl != null && m.sl > 0) {
      stopLoss = m.sl;
      stopSource = 'manual';
    }

    let targetPrice: number | null = null;
    let targetSource: 'manual' | 'auto' | null = null;
    if (p) {
      if (pNote?.tp != null && pNote.tp > 0) {
        targetPrice = pNote.tp;
        targetSource = 'manual';
      } else if (isValidAutoTp(pNote?.autoTp, entryPrice, t.side)) {
        targetPrice = pNote!.autoTp!;
        targetSource = 'auto';
      } else if (isValidAutoTp(openTrig?.tp, entryPrice, t.side)) {
        targetPrice = openTrig!.tp!;
        targetSource = 'auto';
      }
    } else if (m?.tg != null && m.tg > 0) {
      targetPrice = m.tg;
      targetSource = 'manual';
    }

    const autoSlRejected = pNote?.autoSl != null && pNote.autoSl > 0 && !isValidAutoSl(pNote.autoSl, entryPrice, t.side);
    const openSlRejected = openTrig?.sl != null && openTrig.sl > 0 && !isValidAutoSl(openTrig.sl, entryPrice, t.side);
    const validAutoStop = (!!pNote?.autoStopSet && !autoSlRejected) || (!!openTrig?.stopSet && !openSlRejected);
    const autoTpRejected = pNote?.autoTp != null && pNote.autoTp > 0 && !isValidAutoTp(pNote.autoTp, entryPrice, t.side);
    const openTpRejected = openTrig?.tp != null && openTrig.tp > 0 && !isValidAutoTp(openTrig.tp, entryPrice, t.side);
    const validAutoTarget = (!!pNote?.autoTargetSet && !autoTpRejected) || (!!openTrig?.targetSet && !openTpRejected);
    const stopSet = p
      ? (pNote?.stopSet ?? (stopLoss != null || validAutoStop))
      : (mMeta?.stopSet ?? (m?.sl != null && m.sl > 0));
    const targetSet = p
      ? (pNote?.targetSet ?? (targetPrice != null || validAutoTarget))
      : (mMeta?.targetSet ?? (m?.tg != null && m.tg > 0));
    const tf = p ? (pNote?.tf ?? '') : (mMeta?.tf ?? '');
    const setup = t.setup ?? '';
    const chartUrl = (p ? pNote?.chartUrl : mMeta?.chartUrl) || extractChartUrl(linked) || '';

    let riskValue: number | null = null;
    if (stopLoss != null && entryPrice > 0 && positionSize > 0) {
      const rawDist = Math.abs(entryPrice - stopLoss) * positionSize;
      if (p) riskValue = rawDist;
      else if (m) riskValue = currency === 'USD' ? (m.mk === 'IDX' ? rawDist / fxRate : rawDist) : (m.mk === 'IDX' ? rawDist : rawDist * fxRate);
    } else if (p && pNote?.riskPct != null && pNote.riskPct > 0 && equityAtEntry > 0) {
      riskValue = (pNote.riskPct / 100) * equityAtEntry;
    }

    const riskPct =
      riskValue != null && equityAtEntry > 0
        ? (riskValue / equityAtEntry) * 100
        : p && pNote?.riskPct != null && pNote.riskPct > 0
          ? pNote.riskPct
          : null;

    const pnl = pnls[idx];
    const rr = t.closed && riskValue != null && riskValue > 0 ? pnl / riskValue : null;
    const profitPct = equityAtEntry > 0 ? (pnl / equityAtEntry) * 100 : t.ret;

    let outcome: Outcome = 'OPEN';
    if (t.closed) {
      if ((rr != null && Math.abs(rr) <= 0.05) || Math.abs(pnl) < beFloor) outcome = 'BE';
      else if (pnl > 0) outcome = 'W';
      else outcome = 'L';
    }

    return {
      nr,
      trade: t,
      year: wk.year,
      week: wk.week,
      weekKey: wk.key,
      weekLabel: wk.label,
      closeYear: closeWk?.year ?? null,
      closeWeek: closeWk?.week ?? null,
      hour: fmtHour(t.opened),
      closeHour: t.closed ? fmtHour(t.closed) : null,
      entryPrice,
      exitPrice,
      markPrice,
      stopLoss,
      stopSource,
      targetPrice,
      targetSource,
      positionSize,
      notionalValue,
      leverage,
      leverageSource,
      leverageType,
      effectiveLeverage,
      marginUsed,
      liquidationPx,
      equityAtEntry,
      riskValue,
      riskPct,
      rr,
      pnl,
      profitPct,
      outcome,
      tf,
      setup,
      stopSet,
      targetSet,
      chartUrl,
    };
  });
}

/** Aggregates recap KPIs (total P/L, W/L/BE counts, win rate excluding BE, expectancy, and next-trade risk helper). */
export function summarizeRecap(
  rows: RecapRow[],
  opts: { initialCapital: number; currentValue: number; defaultRiskPct: number },
): RecapSummary {
  const closed = rows.filter(r => r.outcome !== 'OPEN');
  const openTrades = rows.length - closed.length;
  const wins = closed.filter(r => r.outcome === 'W').length;
  const losses = closed.filter(r => r.outcome === 'L').length;
  const breakeven = closed.filter(r => r.outcome === 'BE').length;
  const decided = wins + losses;
  const winRate = decided > 0 ? (wins / decided) * 100 : null;
  const closedPnl = sum(closed.map(r => r.pnl));
  const totalPnl = opts.currentValue - opts.initialCapital;
  const returnPct = opts.initialCapital > 0 ? (totalPnl / opts.initialCapital) * 100 : null;
  const avgPnl = decided > 0 ? closedPnl / decided : null;
  const rs = closed.filter(r => r.rr != null).map(r => r.rr!);
  const avgR = rs.length > 0 ? sum(rs) / rs.length : null;
  const nextRiskPct = Math.max(0.05, opts.defaultRiskPct);
  const nextRiskValue = opts.currentValue > 0 ? (opts.currentValue * nextRiskPct) / 100 : 0;

  return {
    initialCapital: opts.initialCapital,
    currentValue: opts.currentValue,
    totalPnl,
    returnPct,
    totalTrades: rows.length,
    closedTrades: closed.length,
    openTrades,
    wins,
    losses,
    breakeven,
    winRate,
    avgPnl,
    avgR,
    rCount: rs.length,
    nextRiskPct,
    nextRiskValue,
  };
}

/** Computes exact position size, notional value, and stop distance % from risk budget and entry/stop prices. */
export function calcPositionSize(riskValue: number, entry: number, stopLoss: number): { size: number; notional: number; stopPct: number } | null {
  if (!(riskValue > 0) || !(entry > 0) || !(stopLoss > 0)) return null;
  const dist = Math.abs(entry - stopLoss);
  if (!(dist > 0)) return null;
  const size = riskValue / dist;
  return {
    size,
    notional: size * entry,
    stopPct: (dist / entry) * 100,
  };
}

const csvCell = (v: string | number | boolean | null | undefined) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const isoDay = (d: Date | null) =>
  d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';

/** Exports recap rows as an RFC-4180 CSV matching the trading spreadsheet columns. */
export function exportRecapCsv(rows: RecapRow[]): string {
  const headers = [
    'Nr', 'Year', 'Week', 'Entry Date', 'Status', 'Hour', 'Time Frame', 'Setup',
    'Asset', 'Side', 'Leverage', 'Entry Price', 'Stop Loss', 'Take Profit', 'Risk %', 'Risk Value',
    'Position Size', 'Notional', 'Margin Used', 'RR', 'Chart URL', 'Stop Set', 'Target Set',
    'Close Year', 'Close Week', 'Close Date', 'W/L/BE', 'P/L', 'Profit %',
  ];
  const lines = [headers.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.nr,
        r.year,
        r.week,
        isoDay(r.trade.opened),
        r.outcome === 'OPEN' ? 'Opened' : 'Closed',
        r.hour,
        r.tf,
        r.setup,
        r.trade.name,
        r.trade.side === 'Short' ? 'S' : 'L',
        r.leverage != null ? `${r.leverage.toFixed(1)}x` : '',
        r.entryPrice,
        r.stopLoss ?? '',
        r.targetPrice ?? '',
        r.riskPct != null ? r.riskPct.toFixed(2) + '%' : '',
        r.riskValue != null ? r.riskValue.toFixed(2) : '',
        r.positionSize,
        r.notionalValue > 0 ? r.notionalValue.toFixed(2) : '',
        r.marginUsed != null && r.marginUsed > 0 ? r.marginUsed.toFixed(2) : '',
        r.rr != null ? r.rr.toFixed(2) : '',
        r.chartUrl,
        r.stopSet ? 'YES' : 'NO',
        r.targetSet ? 'YES' : 'NO',
        r.closeYear ?? '',
        r.closeWeek ?? '',
        isoDay(r.trade.closed),
        r.outcome === 'OPEN' ? '' : r.outcome,
        r.pnl.toFixed(2),
        r.profitPct != null ? r.profitPct.toFixed(2) + '%' : '',
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return lines.join('\n');
}

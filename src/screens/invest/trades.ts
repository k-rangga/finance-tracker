import type { PerpNote, PerpTrade } from '../../lib/perps';
import { parseISO, sum } from '../../lib/format';
import { buyFee, sellFee, type FollowedPlan, type Portfolio, type Trade } from './model';
import type { ReviewDraft } from './ReviewFields';

export type Source = 'manual' | 'perp';
export const SOURCE_NAME: Record<Source, string> = { manual: 'Stocks & crypto', perp: 'Hyperliquid' };

/**
 * A trade from either source, in one shape, so the Trades list and the Review count them the same way. Money is in
 * rupiah (Hyperliquid's USDC at your USD rate); each source's own detail stays on `manual` / `perp`.
 */
export type AnyTrade = {
  key: string;
  source: Source;
  /** Ticker or coin. */
  name: string;
  side: 'Long' | 'Short';
  opened: Date;
  closed: Date | null;
  /** Realised once closed; while open, unrealised for typed-in entries and 0 for Hyperliquid (its open PnL is on Overview). */
  pnl: number;
  /** Return on the money in the trade, % (Hyperliquid: on its biggest position value). */
  ret: number | null;
  /** In units of planned risk; only for entries with a stop. */
  r: number | null;
  fees: number;
  /** Funding paid (negative) or received; Hyperliquid only. */
  funding: number;
  liquidated: boolean;
  followed?: FollowedPlan;
  rating?: number;
  setup?: string;
  mistakes: string[];
  lesson?: string;
  /** Left unreviewed on purpose ("mark the rest as reviewed"). */
  skipped?: boolean;
  /** Optional saved chart URL / `journal-img:` snapshot reference, timeframe, and stop loss for inline previews. */
  chartUrl?: string;
  tf?: string;
  sl?: number | null;
  tp?: number | null;
  manual?: Trade;
  perp?: PerpTrade;
};

/** A Hyperliquid note's followed-plan answer; older notes only had a 1–5 rating, which meant the same. */
export const followedOf = (n?: PerpNote): FollowedPlan | undefined =>
  n?.followed ? n.followed : n?.rating ? (n.rating >= 4 ? 'Yes' : n.rating === 3 ? 'Partly' : 'No') : undefined;

export const splitTags = (v?: string) => (v ? v.split(',').map(x => x.trim()).filter(Boolean) : []);

/** Closed and not reviewed yet: no followed-plan answer, rating, setup, mistakes or lesson, and not skipped. */
export const needsReview = (t: AnyTrade) => !!t.closed && !t.skipped && !t.followed && !t.rating && !t.setup && !t.mistakes.length && !t.lesson;

/** A Hyperliquid note as a review draft, and back (null when there's nothing in it). */
export const perpDraft = (n?: PerpNote): ReviewDraft => ({
  followed: followedOf(n) ?? '',
  rating: n?.rating ?? 0,
  setup: n?.setup ?? '',
  mistakes: splitTags(n?.mistakes),
  note: n?.note ?? '',
  tf: n?.tf ?? '',
  sl: n?.sl != null && n.sl > 0 ? String(n.sl) : '',
  tp: n?.tp != null && n.tp > 0 ? String(n.tp) : '',
  lev: n?.lev != null && n.lev > 0 ? String(n.lev) : '',
  stopSet: n?.stopSet ?? undefined,
  targetSet: n?.targetSet ?? undefined,
  chartUrl: n?.chartUrl ?? '',
  autoSl: n?.autoSl ?? null,
  autoTp: n?.autoTp ?? null,
  autoLev: n?.autoLev ?? null,
  autoStopSet: n?.autoStopSet,
  autoTargetSet: n?.autoTargetSet,
  riskPct: n?.riskPct ?? null,
});
export const perpNoteOf = (d: ReviewDraft): PerpNote | null => {
  const slNum = parseFloat(String(d.sl ?? '').replace(/[^\d.]/g, ''));
  const sl = Number.isFinite(slNum) && slNum > 0 ? slNum : null;
  const tpNum = parseFloat(String(d.tp ?? '').replace(/[^\d.]/g, ''));
  const tp = Number.isFinite(tpNum) && tpNum > 0 ? tpNum : null;
  const levNum = parseFloat(String(d.lev ?? '').replace(/[^\d.]/g, ''));
  const lev = Number.isFinite(levNum) && levNum > 0 ? levNum : null;
  const n: PerpNote = {
    followed: d.followed,
    rating: d.rating,
    setup: d.setup,
    mistakes: d.mistakes.join(','),
    note: d.note.trim(),
    ...(d.tf ? { tf: d.tf } : {}),
    ...(sl != null ? { sl } : {}),
    ...(tp != null ? { tp } : {}),
    ...(lev != null ? { lev } : {}),
    ...(d.riskPct != null && d.riskPct > 0 ? { riskPct: d.riskPct } : {}),
    ...(d.stopSet != null ? { stopSet: d.stopSet } : {}),
    ...(d.targetSet != null ? { targetSet: d.targetSet } : {}),
    ...(d.chartUrl?.trim() ? { chartUrl: d.chartUrl.trim() } : {}),
  };
  return n.followed || n.rating || n.setup || n.mistakes || n.note || n.tf || n.sl != null || n.tp != null || n.lev != null || n.riskPct != null || n.stopSet != null || n.targetSet != null || n.chartUrl ? n : null;
};

/** A typed-in trade's review as a draft, and the exit with a draft's review in it. */
export const manualDraft = (ex?: Trade['ex']): ReviewDraft => ({ followed: ex?.fp ?? '', rating: ex?.rt ?? 0, setup: ex?.su ?? '', mistakes: splitTags(ex?.mi), note: ex?.ls ?? '' });
export const withReview = (ex: NonNullable<Trade['ex']>, d: ReviewDraft): NonNullable<Trade['ex']> => ({
  ...ex,
  fp: d.followed || undefined,
  rt: d.rating || undefined,
  ls: d.note.trim(),
  su: d.setup || undefined,
  mi: d.mistakes.join(',') || undefined,
});

export function allTrades(
  P: Portfolio,
  journal: Trade[],
  perps: PerpTrade[],
  notes: Record<string, PerpNote>,
  fx: number,
  manualMeta?: Record<string, { tf?: string; chartUrl?: string }>,
): AnyTrade[] {
  const manual = journal.map((t): AnyTrade => {
    const done = P.done.find(d => d.t.id === t.id);
    const pos = P.pos.find(p => p.t.id === t.id);
    const meta = manualMeta?.[t.id];
    return {
      key: 'm:' + t.id,
      source: 'manual',
      name: t.tk,
      side: t.dir === 'Short' ? 'Short' : 'Long',
      opened: parseISO(t.d),
      closed: t.ex ? parseISO(t.ex.d) : null,
      pnl: done ? done.net : (pos?.pl ?? 0),
      ret: done ? done.ret : pos ? pos.plp : null,
      r: done ? done.r : null,
      fees: P.toIdr(buyFee(t) + sellFee(t), t.mk),
      funding: 0,
      liquidated: false,
      followed: t.ex?.fp,
      rating: t.ex?.rt,
      setup: t.ex?.su,
      mistakes: splitTags(t.ex?.mi),
      lesson: t.ex?.ls || undefined,
      chartUrl: meta?.chartUrl || undefined,
      tf: meta?.tf || undefined,
      sl: t.sl ?? null,
      tp: t.tg ?? null,
      manual: t,
    };
  });
  const hl = perps.map((t): AnyTrade => {
    const n = notes[t.id];
    const sl = n?.sl && n.sl > 0 ? n.sl : n?.autoSl && n.autoSl > 0 ? n.autoSl : null;
    const tp = n?.tp && n.tp > 0 ? n.tp : n?.autoTp && n.autoTp > 0 ? n.autoTp : null;
    const riskUsd = sl != null && t.entry > 0 && t.maxSize > 0 ? Math.abs(t.entry - sl) * t.maxSize : 0;
    return {
      key: 'p:' + t.id,
      source: 'perp',
      name: t.coin,
      side: t.side,
      opened: t.opened,
      closed: t.closed,
      pnl: t.closed ? t.pnl * fx : 0,
      ret: t.closed && t.maxNotional > 0 ? (t.pnl / t.maxNotional) * 100 : null,
      r: t.closed && riskUsd > 0 ? t.pnl / riskUsd : null,
      fees: t.fees * fx,
      funding: t.funding * fx,
      liquidated: t.liquidated,
      followed: followedOf(n),
      rating: n?.rating || undefined,
      setup: n?.setup || undefined,
      mistakes: splitTags(n?.mistakes),
      lesson: n?.note || undefined,
      skipped: !!n?.skipped,
      chartUrl: n?.chartUrl || undefined,
      tf: n?.tf || undefined,
      sl,
      tp,
      perp: t,
    };
  });
  return [...manual, ...hl].sort((a, b) => b.opened.getTime() - a.opened.getTime());
}

export type Group = { key: string; trades: number; wins: number; pnl: number };

/** Closed trades' numbers, the same for every source and period. */
export function reviewStats(closed: AnyTrade[]) {
  const wins = closed.filter(t => t.pnl > 0);
  const losses = closed.filter(t => t.pnl <= 0);
  const won = sum(wins.map(t => t.pnl));
  const lost = -sum(losses.map(t => t.pnl));
  const rs = closed.filter(t => t.r != null).map(t => t.r!);
  const answered = closed.filter(t => t.followed);
  const group = (keys: (t: AnyTrade) => string[]): Group[] => {
    const m = new Map<string, Group>();
    for (const t of closed)
      for (const k of keys(t)) {
        const g = m.get(k) ?? { key: k, trades: 0, wins: 0, pnl: 0 };
        g.trades++;
        if (t.pnl > 0) g.wins++;
        g.pnl += t.pnl;
        m.set(k, g);
      }
    return [...m.values()].sort((a, b) => a.pnl - b.pnl);
  };
  const avgOf = (list: AnyTrade[]) => (list.length ? sum(list.map(t => t.pnl)) / list.length : null);
  return {
    count: closed.length,
    wins: wins.length,
    winRate: closed.length ? (wins.length / closed.length) * 100 : null,
    pnl: won - lost,
    avgWin: wins.length ? won / wins.length : 0,
    avgLoss: losses.length ? lost / losses.length : 0,
    /** Won for every 1 lost; above 1 makes money. */
    perLost: lost > 0 ? won / lost : null,
    avgR: rs.length ? sum(rs) / rs.length : null,
    rCount: rs.length,
    followedPct: answered.length ? (answered.filter(t => t.followed === 'Yes').length / answered.length) * 100 : null,
    answered: answered.length,
    /** Average result when you followed the plan, and when you didn't (or only partly). */
    avgFollowed: avgOf(answered.filter(t => t.followed === 'Yes')),
    avgNotFollowed: avgOf(answered.filter(t => t.followed !== 'Yes')),
    fees: sum(closed.map(t => t.fees)),
    funding: sum(closed.map(t => t.funding)),
    liquidated: closed.filter(t => t.liquidated).length,
    byName: group(t => [t.name]),
    bySide: group(t => [t.side]),
    byMistake: group(t => t.mistakes),
    bySetup: group(t => (t.setup ? [t.setup] : [])),
  };
}

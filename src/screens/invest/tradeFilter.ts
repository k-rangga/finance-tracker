import { formatTradeWhen } from './tradeJournal';
import { SOURCE_NAME, type AnyTrade, type Source } from './trades';

export type TradeFilterField = 'date' | 'ticker' | 'side' | 'pnl' | 'status';
export type TradeFilterMatchMode = 'all' | 'any';

export type TradeFilterRule =
  | { id: string; field: 'date'; op: 'is' | 'after' | 'before'; value: string }
  | { id: string; field: 'ticker'; op: 'is' | 'is_not'; value: string }
  | { id: string; field: 'side'; op: 'is'; value: 'Long' | 'Short' }
  | { id: string; field: 'pnl'; op: 'is' | 'gt' | 'lt'; value: string }
  | { id: string; field: 'status'; op: 'is'; value: 'open' | 'closed' };

export const localIsoDate = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const addDaysLocal = (d: Date, delta: number): Date =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta);

const fmtShort = (d: Date): string =>
  d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

const fmtIsoLabel = (iso: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return fmtShort(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
};

export function distinctTickers(trades: readonly AnyTrade[]): string[] {
  const set = new Set<string>();
  for (const t of trades) {
    if (t.name) set.add(t.name);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function distinctTradeDates(trades: readonly AnyTrade[]): { iso: string; label: string }[] {
  const byIso = new Map<string, string>();
  for (const t of trades) {
    const d = t.closed ?? t.opened;
    const iso = localIsoDate(d);
    if (!byIso.has(iso)) {
      byIso.set(iso, d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }));
    }
  }
  return Array.from(byIso.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([iso, label]) => ({ iso, label }));
}

let seq = 0;
export const nextFilterRuleId = () => `tf_${++seq}`;

export function defaultRuleForField(
  field: TradeFilterField,
  tickers: readonly string[],
  now = new Date(),
  id = nextFilterRuleId(),
): TradeFilterRule {
  switch (field) {
    case 'date':
      return { id, field: 'date', op: 'is', value: 'today' };
    case 'ticker':
      return { id, field: 'ticker', op: 'is', value: tickers[0] ?? 'BTC' };
    case 'side':
      return { id, field: 'side', op: 'is', value: 'Short' };
    case 'pnl':
      return { id, field: 'pnl', op: 'is', value: 'loss' };
    case 'status':
      return { id, field: 'status', op: 'is', value: 'closed' };
  }
  void now;
}

export function matchesTradeRule(trade: AnyTrade, rule: TradeFilterRule, now = new Date()): boolean {
  switch (rule.field) {
    case 'date': {
      const refIso = localIsoDate(trade.closed ?? trade.opened);
      const val = rule.value.trim();
      if (!val) return true;
      if (rule.op === 'is') {
        if (val === 'today') return refIso === localIsoDate(now);
        if (val === 'yesterday') return refIso === localIsoDate(addDaysLocal(now, -1));
        if (val === '7d') return refIso >= localIsoDate(addDaysLocal(now, -6)) && refIso <= localIsoDate(now);
        if (val === '30d') return refIso >= localIsoDate(addDaysLocal(now, -29)) && refIso <= localIsoDate(now);
        return refIso === val;
      }
      if (rule.op === 'after') return refIso >= val;
      if (rule.op === 'before') return refIso <= val;
      return true;
    }
    case 'ticker': {
      const target = rule.value.trim().toLowerCase();
      if (!target) return true;
      const same = trade.name.toLowerCase() === target;
      return rule.op === 'is' ? same : !same;
    }
    case 'side':
      return trade.side === rule.value;
    case 'pnl': {
      const metric = trade.perp ? trade.perp.pnl : trade.pnl;
      if (rule.op === 'is') {
        if (!trade.closed) return false;
        if (rule.value === 'win') return metric > 0;
        if (rule.value === 'loss') return metric < 0;
        if (rule.value === 'even') return metric === 0;
        return true;
      }
      const raw = rule.value.trim();
      if (!raw) return true;
      const num = Number(raw);
      if (Number.isNaN(num)) return true;
      if (!trade.closed) return false;
      return rule.op === 'gt' ? metric > num : metric < num;
    }
    case 'status':
      return rule.value === 'open' ? !trade.closed : !!trade.closed;
  }
}

export function filterTradesByRules(
  trades: readonly AnyTrade[],
  rules: readonly TradeFilterRule[],
  opts?: {
    source?: 'all' | Source;
    query?: string;
    matchMode?: TradeFilterMatchMode;
    now?: Date;
  },
): AnyTrade[] {
  const source = opts?.source ?? 'all';
  const q = (opts?.query ?? '').trim().toLowerCase();
  const matchMode = opts?.matchMode ?? 'all';
  const now = opts?.now ?? new Date();

  return trades.filter(t => {
    if (source !== 'all' && t.source !== source) return false;
    if (q) {
      const hay = `${t.name} ${t.side} ${t.setup ?? ''} ${SOURCE_NAME[t.source]} ${formatTradeWhen(t)}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (rules.length === 0) return true;
    return matchMode === 'all'
      ? rules.every(r => matchesTradeRule(t, r, now))
      : rules.some(r => matchesTradeRule(t, r, now));
  });
}

export function formatRuleChip(rule: TradeFilterRule): string {
  switch (rule.field) {
    case 'date': {
      const valLabel =
        rule.value === 'today'
          ? 'Today'
          : rule.value === 'yesterday'
            ? 'Yesterday'
            : rule.value === '7d'
              ? 'Last 7d'
              : rule.value === '30d'
                ? 'Last 30d'
                : fmtIsoLabel(rule.value);
      if (rule.op === 'after') return `Date ≥ ${valLabel}`;
      if (rule.op === 'before') return `Date ≤ ${valLabel}`;
      return `Date: ${valLabel}`;
    }
    case 'ticker':
      return rule.op === 'is_not' ? `Ticker ≠ ${rule.value}` : `Ticker: ${rule.value}`;
    case 'side':
      return `Side: ${rule.value}`;
    case 'pnl': {
      if (rule.op === 'is') {
        const lbl = rule.value === 'win' ? 'Wins' : rule.value === 'loss' ? 'Losses' : 'Breakeven';
        return `P/L: ${lbl}`;
      }
      const val = rule.value.trim() || '0';
      return rule.op === 'gt' ? `P/L > ${val}` : `P/L < ${val}`;
    }
    case 'status':
      return `Status: ${rule.value === 'open' ? 'Open' : 'Closed'}`;
  }
}

export type TradeDayGroup = {
  iso: string;
  label: string;
  trades: AnyTrade[];
};

/**
 * Groups trades by calendar day (`t.closed ?? t.opened`), preserving their current order.
 * Labels today as `Today · 6 Dec`, yesterday as `Yesterday · 5 Dec`, and older days with year.
 */
export function groupTradesByDay(trades: readonly AnyTrade[], now = new Date()): TradeDayGroup[] {
  const todayIso = localIsoDate(now);
  const yestIso = localIsoDate(addDaysLocal(now, -1));
  const groups: TradeDayGroup[] = [];
  const byIso = new Map<string, TradeDayGroup>();

  for (const t of trades) {
    const d = t.closed ?? t.opened;
    const iso = localIsoDate(d);
    let g = byIso.get(iso);
    if (!g) {
      const label =
        iso === todayIso
          ? `Today · ${fmtShort(d)}`
          : iso === yestIso
            ? `Yesterday · ${fmtShort(d)}`
            : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      g = { iso, label, trades: [] };
      byIso.set(iso, g);
      groups.push(g);
    }
    g.trades.push(t);
  }
  return groups;
}

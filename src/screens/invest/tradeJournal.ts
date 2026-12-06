import { extractLinkedTradeIds, type JournalEntry } from '../../lib/journal';
import { SOURCE_NAME, type AnyTrade, type Source } from './trades';

export type LinkedTradesSummary = {
  count: number;
  closedCount: number;
  openCount: number;
  wins: number;
  losses: number;
  winRate: number | null;
  netPnl: number;
  totalFees: number;
  totalFunding: number;
  hasPerp: boolean;
  hasManual: boolean;
  sourceLabel: string;
};

/** Map every referenced `AnyTrade.key` (`m:...` / `p:...`) to its linking journal entries (newest first). */
export function buildEntriesByTradeKey(entries: readonly JournalEntry[]): Map<string, JournalEntry[]> {
  const out = new Map<string, JournalEntry[]>();
  for (const entry of entries) {
    const ids = extractLinkedTradeIds(entry.body);
    for (const id of ids) {
      const list = out.get(id);
      if (list) list.push(entry);
      else out.set(id, [entry]);
    }
  }
  return out;
}

/** Aggregate metrics across 1 or more linked trades (Hyperliquid, Stocks & crypto, or mixed). */
export function summarizeLinkedTrades(trades: readonly AnyTrade[]): LinkedTradesSummary {
  let closedCount = 0;
  let openCount = 0;
  let wins = 0;
  let losses = 0;
  let netPnl = 0;
  let totalFees = 0;
  let totalFunding = 0;
  let hasPerp = false;
  let hasManual = false;

  for (const t of trades) {
    if (t.source === 'perp') hasPerp = true;
    else hasManual = true;
    if (t.closed) {
      closedCount++;
      if (t.pnl > 0) wins++;
      else losses++;
    } else {
      openCount++;
    }
    netPnl += t.pnl;
    totalFees += t.fees;
    totalFunding += t.funding;
  }

  const sourceLabel =
    hasPerp && hasManual
      ? `${SOURCE_NAME.perp} & ${SOURCE_NAME.manual}`
      : hasPerp
        ? SOURCE_NAME.perp
        : SOURCE_NAME.manual;

  return {
    count: trades.length,
    closedCount,
    openCount,
    wins,
    losses,
    winRate: closedCount > 0 ? (wins / closedCount) * 100 : null,
    netPnl,
    totalFees,
    totalFunding,
    hasPerp,
    hasManual,
    sourceLabel,
  };
}

const fmtShortDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** Pre-populated Journal draft from 1 or multiple selected trades across Hyperliquid & Stocks/crypto. */
export function buildTradeJournalDraft(
  trades: readonly AnyTrade[],
  dS: (idr: number, signed?: boolean) => string,
): { title: string; subtitle: string; tags: string[]; body: string; account: 'all' | Source } {
  if (trades.length === 1) {
    const t = trades[0];
    const when = t.closed ? fmtShortDate(t.closed) : fmtShortDate(t.opened);
    const statusLabel = t.closed ? 'Post-trade' : 'In-trade';
    const tags = Array.from(
      new Set([t.name, SOURCE_NAME[t.source], ...(t.setup ? [t.setup] : []), statusLabel]),
    );
    const body = [
      `[[trade:${t.key}]]`,
      '',
      '## Thesis & plan',
      '',
      '- ',
      '',
      '## Execution',
      '',
      '- ',
      '',
      '## What I learned',
      t.lesson ? `> ${t.lesson}` : '> ',
    ].join('\n');

    return {
      account: t.source,
      title: `${t.name} ${t.side} (${when})`,
      subtitle: `${dS(t.pnl, true)}${t.setup ? ` · ${t.setup}` : ''}${!t.closed ? ' · Open' : ''}`,
      tags,
      body,
    };
  }

  const summary = summarizeLinkedTrades(trades);
  const distinctNames = Array.from(new Set(trades.map(t => t.name)));
  const titleNames =
    distinctNames.length <= 3
      ? distinctNames.join(', ')
      : `${distinctNames.slice(0, 2).join(', ')} +${distinctNames.length - 2}`;
  const latestDate = trades.reduce(
    (best, t) => Math.max(best, (t.closed ?? t.opened).getTime()),
    0,
  );
  const when = latestDate ? fmtShortDate(new Date(latestDate)) : fmtShortDate(new Date());

  const parts: string[] = [`${summary.count} trades`];
  if (summary.closedCount > 0) {
    parts.push(`${summary.wins}W / ${summary.losses}L`);
  }
  if (summary.openCount > 0) {
    parts.push(`${summary.openCount} open`);
  }
  parts.push(dS(summary.netPnl, true));

  const tags = Array.from(
    new Set([
      ...distinctNames.slice(0, 4),
      ...(summary.hasPerp ? [SOURCE_NAME.perp] : []),
      ...(summary.hasManual ? [SOURCE_NAME.manual] : []),
      'Trade session',
    ]),
  );

  const embeds = trades.map(t => `[[trade:${t.key}]]`).join('\n\n');
  const body = [
    embeds,
    '',
    '## Session context & plan',
    '',
    '- ',
    '',
    '## Execution notes',
    '',
    '- ',
    '',
    '## Key lessons',
    '',
    '> ',
  ].join('\n');

  return {
    account: summary.hasPerp && !summary.hasManual ? 'perp' : summary.hasManual && !summary.hasPerp ? 'manual' : 'all',
    title: `${titleNames} — ${summary.count} trades (${when})`,
    subtitle: parts.join(' · '),
    tags,
    body,
  };
}

/** Pre-entry journal template written before taking a position (can be linked to 1 or N fills later). */
export function buildPreTradeDraft(account: 'all' | Source): {
  title: string;
  subtitle: string;
  tags: string[];
  body: string;
  account: 'all' | Source;
} {
  const when = fmtShortDate(new Date());
  return {
    account,
    title: `Pre-trade plan (${when})`,
    subtitle: 'Setup, invalidation & sizing before entry — link fills once executed',
    tags: ['Pre-trade'],
    body: [
      '## Thesis & setup',
      '',
      '- What setup or catalyst am I seeing?',
      '',
      '## Entry, invalidation & sizing',
      '',
      '- **Planned entry:** ',
      '- **Invalidation / stop:** ',
      '- **Risk / size:** ',
      '',
      '## Execution & after-entry review',
      '',
      '> Link your executed trade(s) above once entered, then note how execution compared to plan.',
    ].join('\n'),
  };
}

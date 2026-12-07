import assert from 'node:assert/strict';
import {
  attachTradesToBody,
  bodyToEditorHtml,
  clearJournalEntriesCache,
  composeBodyWithLeadingTrades,
  excerptOf,
  extractLinkedTradeIds,
  getCachedJournalEntries,
  hasJournalContent,
  isPreTradeEntry,
  JOURNAL_IMG_PREFIX,
  leadImageOf,
  mergeEntriesWithDraftBackups,
  parseJournalBlocks,
  primeJournalEntriesCache,
  readingTimeMinutes,
  removeTradeFromBody,
  splitLeadingTrades,
  syncTradesInBody,
  tiptapDocToMarkdown,
  type JournalEntry,
} from './journal';
import {
  buildInlineTradeNodes,
  filterSlashCommands,
  matchSlashQuery,
  SLASH_COMMANDS,
  SLASH_TRADE_REVIEW_MD,
} from '../screens/invest/slashCommands';
import { buildJournalHabitGrid, togglePaperDate } from '../screens/invest/journalHabit';
import { journalHashOf, parseJournalHash } from '../screens/invest/journalRoute';
import {
  distinctTickers,
  distinctTradeDates,
  filterTradesByRules,
  formatRuleChip,
  groupTradesByDay,
} from '../screens/invest/tradeFilter';
import {
  buildSessionEquityPoints,
  formatHoldDuration,
  formatTradeClock,
  formatTradePnl,
  formatTradeWhen,
  summarizeLinkedTrades,
} from '../screens/invest/tradeJournal';
import {
  breakdownByDayOfWeek,
  breakdownByHoldDuration,
  breakdownJournaledVsUnjournaled,
  buildReviewEquityCurve,
  buildTickerTreemap,
} from '../screens/invest/reviewInsights';
import { computeChartScale } from '../screens/invest/history';
import type { AnyTrade } from '../screens/invest/trades';

function test(name: string, fn: () => void) {
  fn();
  console.log('ok  ', name);
}

test('parses headings, quotes, lists, dividers, images, trade embeds, and paragraphs', () => {
  const md = [
    '## Weekly review',
    '',
    'A calm week with **two** clean trades.',
    '',
    '> Never chase a green candle.',
    '> Wait for the retest.',
    '',
    '- Stuck to sizing',
    '- Cut losers fast',
    '',
    `![BTC 4H breakout](${JOURNAL_IMG_PREFIX}uid/img_1.jpg)`,
    '',
    '[[trade:hl:btc-123]]',
    '',
    '---',
    '',
    'Closing thought.',
  ].join('\n');

  const blocks = parseJournalBlocks(md);
  assert.deepEqual(
    blocks.map(b => b.type),
    ['h2', 'p', 'quote', 'list', 'image', 'trade', 'hr', 'p'],
  );
  assert.equal(blocks[0].type === 'h2' && blocks[0].text, 'Weekly review');
  assert.equal(blocks[2].type === 'quote' && blocks[2].text, 'Never chase a green candle.\nWait for the retest.');
  assert.deepEqual(blocks[3].type === 'list' && blocks[3].items, ['Stuck to sizing', 'Cut losers fast']);
  assert.equal(blocks[4].type === 'image' && blocks[4].caption, 'BTC 4H breakout');
  assert.equal(blocks[4].type === 'image' && blocks[4].storagePath, 'uid/img_1.jpg');
  assert.equal(blocks[5].type === 'trade' && blocks[5].tradeId, 'hl:btc-123');
});

test('excerptOf strips markdown, images, and trade embeds cleanly', () => {
  const md = `## Title\n\n![chart](${JOURNAL_IMG_PREFIX}u/a.jpg)\n\n[[trade:t1]]\n\nThis was a **great** lesson in *patience* and \`discipline\`.`;
  assert.equal(excerptOf(md, 120), 'This was a great lesson in patience and discipline.');
});

test('readingTimeMinutes ignores embeds and image syntax', () => {
  const words = Array.from({ length: 410 }, () => 'word').join(' ');
  assert.equal(readingTimeMinutes(words), 2);
  assert.equal(readingTimeMinutes('short note'), 1);
});

test('leadImageOf prefers coverPath and falls back to first inline image', () => {
  assert.deepEqual(leadImageOf({ coverPath: 'u/cover.jpg', body: `![a](${JOURNAL_IMG_PREFIX}u/inline.jpg)` }), {
    src: `${JOURNAL_IMG_PREFIX}u/cover.jpg`,
    storagePath: 'u/cover.jpg',
  });
  assert.deepEqual(leadImageOf({ coverPath: null, body: `Text\n\n![a](${JOURNAL_IMG_PREFIX}u/inline.jpg)` }), {
    src: `${JOURNAL_IMG_PREFIX}u/inline.jpg`,
    storagePath: 'u/inline.jpg',
  });
  assert.equal(leadImageOf({ coverPath: null, body: 'Just text' }), null);
});

test('ordered lists and TipTap HTML/JSON round-trip cleanly', () => {
  const md = `## Plan\n\n1. Wait for retest\n2. Size **calmly**\n\n[[trade:p:123]]`;
  const blocks = parseJournalBlocks(md);
  assert.deepEqual(blocks.map(b => b.type), ['h2', 'ol', 'trade']);
  const html = bodyToEditorHtml(md);
  assert.ok(html.includes('<h2>Plan</h2>'));
  assert.ok(html.includes('<ol><li><p>Wait for retest</p></li><li><p>Size <strong>calmly</strong></p></li></ol>'));
  assert.ok(html.includes('data-journal-trade="p:123"'));

  const back = tiptapDocToMarkdown({
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Plan' }] },
      {
        type: 'orderedList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Wait for retest' }] }] },
          {
            type: 'listItem',
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'text', text: 'Size ' },
                  { type: 'text', text: 'calmly', marks: [{ type: 'bold' }] },
                ],
              },
            ],
          },
        ],
      },
      { type: 'journalTrade', attrs: { tradeId: 'p:123' } },
    ],
  });
  assert.equal(back, md);
});

test('extractLinkedTradeIds, attachTradesToBody, removeTradeFromBody, syncTradesInBody, and isPreTradeEntry work cleanly', () => {
  const pre = '## Thesis\n\nBreakout retest on BTC.';
  assert.equal(isPreTradeEntry({ tags: ['Pre-trade', 'BTC'] }), true);
  assert.equal(isPreTradeEntry({ tags: ['Monthly review'] }), false);

  const attached = attachTradesToBody(pre, ['p:btc-1', 'p:eth-2', 'p:btc-1'], { appendExecutionHeading: true });
  assert.deepEqual(extractLinkedTradeIds(attached), ['p:btc-1', 'p:eth-2']);
  assert.ok(attached.startsWith('[[trade:p:btc-1]]\n\n[[trade:p:eth-2]]\n\n## Thesis'));
  assert.ok(attached.includes('## Execution & after-entry review'));

  // Attaching again does not duplicate the execution heading or existing trade IDs.
  const attachedAgain = attachTradesToBody(attached, ['m:bbca-1', 'p:btc-1'], { appendExecutionHeading: true });
  assert.deepEqual(extractLinkedTradeIds(attachedAgain), ['p:btc-1', 'p:eth-2', 'm:bbca-1']);
  assert.equal(attachedAgain.match(/## Execution & after-entry review/g)?.length, 1);

  const removed = removeTradeFromBody(attachedAgain, 'p:eth-2');
  assert.deepEqual(extractLinkedTradeIds(removed), ['p:btc-1', 'm:bbca-1']);
  assert.ok(removed.includes('Breakout retest on BTC.'));

  const synced = syncTradesInBody(removed, ['m:bbca-1', 'p:sol-3']);
  assert.deepEqual(extractLinkedTradeIds(synced), ['m:bbca-1', 'p:sol-3']);
  assert.ok(synced.includes('## Thesis'));
});

function makeTrade(partial: Partial<AnyTrade>): AnyTrade {
  return {
    key: 'p:1',
    source: 'perp',
    name: 'BTC',
    side: 'Short',
    opened: new Date(2026, 11, 6, 14, 5),
    closed: new Date(2026, 11, 6, 14, 32),
    pnl: 0,
    ret: null,
    r: null,
    fees: 0,
    funding: 0,
    liquidated: false,
    mistakes: [],
    ...partial,
  };
}

test('formatTradeWhen and formatTradeClock show intraday times for perps and clean dates for manual', () => {
  const sameDay = makeTrade({});
  assert.equal(formatTradeWhen(sameDay), '6 Dec, 14:05 → 14:32');
  assert.equal(formatTradeWhen(sameDay, { compact: true }), '6 Dec, 14:32');
  assert.equal(formatTradeWhen(sameDay, { includeYear: true, showRange: false }), '6 Dec 2026, 14:32');
  assert.equal(formatTradeClock(sameDay), '14:32');

  const sameMin = makeTrade({ closed: new Date(2026, 11, 6, 14, 5) });
  assert.equal(formatTradeWhen(sameMin), '6 Dec, 14:05');

  const crossDay = makeTrade({
    opened: new Date(2026, 11, 5, 22, 10),
    closed: new Date(2026, 11, 6, 8, 15),
  });
  assert.equal(formatTradeWhen(crossDay), '5 Dec 22:10 → 6 Dec 08:15');

  const openPerp = makeTrade({ closed: null });
  assert.equal(formatTradeWhen(openPerp), 'Open · 6 Dec, 14:05');
  assert.equal(formatTradeWhen(openPerp, { compact: true }), 'Open · 14:05');
  assert.equal(formatTradeClock(openPerp), '14:05');

  const closedManual = makeTrade({
    key: 'm:1',
    source: 'manual',
    name: 'BBCA',
    side: 'Long',
    opened: new Date(2026, 11, 1, 0, 0),
    closed: new Date(2026, 11, 6, 0, 0),
  });
  assert.equal(formatTradeWhen(closedManual), '6 Dec');
  assert.equal(formatTradeWhen(closedManual, { includeYear: true }), '6 Dec 2026');
  assert.equal(formatTradeClock(closedManual), null);

  const openManual = makeTrade({
    key: 'm:2',
    source: 'manual',
    opened: new Date(2026, 11, 6, 0, 0),
    closed: null,
  });
  assert.equal(formatTradeWhen(openManual), 'Open · 6 Dec');
});

test('matchSlashQuery detects /commands cleanly while ignoring URLs and pairs', () => {
  assert.deepEqual(matchSlashQuery('/'), { query: '', startOffset: 0, endOffset: 1 });
  assert.deepEqual(matchSlashQuery('Notes /tr'), { query: 'tr', startOffset: 6, endOffset: 9 });
  assert.equal(matchSlashQuery('https://example.com'), null);
  assert.equal(matchSlashQuery('BTC/USD'), null);
  assert.equal(matchSlashQuery('/ '), null);
});

test('filterSlashCommands ranks exact and prefix matches first', () => {
  assert.equal(filterSlashCommands('').length, SLASH_COMMANDS.length);
  const tradeResults = filterSlashCommands('trade');
  assert.equal(tradeResults[0]?.id, 'trade');
  assert.ok(tradeResults.some(x => x.id === 'trade-review'));
  assert.equal(filterSlashCommands('h2')[0]?.id, 'h2');
  assert.equal(filterSlashCommands('maxie')[0]?.id, 'maxie');
  assert.deepEqual(filterSlashCommands('zzzunknown'), []);
});

test('inline mid-article and bottom-of-page trade cards stay separate from top session links', () => {
  const md = [
    '## Session overview',
    '',
    'Market notes first.',
    '',
    '[[trade:hl:btc-1]]',
    '',
    SLASH_TRADE_REVIEW_MD,
    '',
    '[[trade:m:bbca-2]]',
  ].join('\n');

  const split = splitLeadingTrades(md);
  assert.deepEqual(split.leadingTradeIds, []);
  assert.ok(split.proseBody.includes('[[trade:hl:btc-1]]'));
  assert.ok(split.proseBody.includes('[[trade:m:bbca-2]]'));

  const blocks = parseJournalBlocks(md);
  const tradeBlocks = blocks.filter(b => b.type === 'trade');
  assert.equal(tradeBlocks.length, 2);
  assert.equal(tradeBlocks[0].tradeId, 'hl:btc-1');
  assert.equal(tradeBlocks[1].tradeId, 'm:bbca-2');
});

test('buildInlineTradeNodes builds atomic TipTap nodes that serialize and round-trip without losing cards', () => {
  const singleNodes = buildInlineTradeNodes(['hl:btc-1'], false);
  const singleMd = tiptapDocToMarkdown({ type: 'doc', content: singleNodes });
  assert.equal(singleMd, '[[trade:hl:btc-1]]');
  assert.ok(bodyToEditorHtml(singleMd).includes('<div data-journal-trade="hl:btc-1"></div>'));

  const reviewNodes = buildInlineTradeNodes(['hl:btc-1', 'm:bbca-2'], true);
  const reviewMd = tiptapDocToMarkdown({ type: 'doc', content: reviewNodes });
  assert.ok(reviewMd.includes('[[trade:hl:btc-1]]'));
  assert.ok(reviewMd.includes('[[trade:m:bbca-2]]'));
  assert.ok(reviewMd.includes('### Trade review'));
  assert.ok(reviewMd.includes('- **Setup / thesis:**'));
  assert.ok(reviewMd.includes('> **Takeaway:**'));
});

test('splitLeadingTrades and composeBodyWithLeadingTrades separate session trades without losing mid-article embeds', () => {
  const md = [
    '[[trade:p:1]]',
    '[[trade:p:2]]',
    '[[trade:p:1]]',
    '## Session notes',
    'Focused on trend.',
    '[[trade:p:3]]',
  ].join('\n\n');

  const split = splitLeadingTrades(md);
  assert.deepEqual(split.leadingTradeIds, ['p:1', 'p:2']);
  assert.equal(split.proseBody, '## Session notes\n\nFocused on trend.\n\n[[trade:p:3]]');

  const recomposed = composeBodyWithLeadingTrades(['p:1', 'p:2', 'p:3', 'p:4'], split.proseBody);
  assert.deepEqual(extractLinkedTradeIds(recomposed), ['p:1', 'p:2', 'p:4', 'p:3']);
  assert.equal(composeBodyWithLeadingTrades([], 'Only prose'), 'Only prose');
  assert.equal(composeBodyWithLeadingTrades(['p:9'], ''), '[[trade:p:9]]');
});

test('summarizeLinkedTrades, formatTradePnl, formatHoldDuration, and buildSessionEquityPoints work cleanly', () => {
  const mkPerp = (id: string, side: 'Long' | 'Short', usdPnl: number, closeMin: number): AnyTrade =>
    makeTrade({
      key: `p:${id}`,
      side,
      pnl: usdPnl * 16_000,
      opened: new Date(2026, 11, 6, 14, 0),
      closed: new Date(2026, 11, 6, 14, closeMin),
      perp: {
        id,
        coin: 'BTC',
        side,
        opened: new Date(2026, 11, 6, 14, 0),
        closed: new Date(2026, 11, 6, 14, closeMin),
        size: 0.05,
        entry: 90000,
        exit: 90100,
        maxNotional: 4500,
        pnl: usdPnl,
        fees: 0.5,
        funding: -0.1,
        liquidated: false,
        fills: [],
      },
    });

  const t1 = mkPerp('1', 'Short', -4.0, 27);
  const t2 = mkPerp('2', 'Long', 10.5, 45);
  const s = summarizeLinkedTrades([t1, t2]);
  assert.equal(s.longCount, 1);
  assert.equal(s.shortCount, 1);
  assert.equal(s.netPnlUsd, 6.5);
  assert.equal(s.totalFeesUsd, 1);
  assert.ok(Math.abs(s.totalFundingUsd + 0.2) < 1e-9);

  const eq = buildSessionEquityPoints([t2, t1]);
  assert.equal(eq.useUsd, true);
  assert.deepEqual(eq.values, [0, -4, 6.5]);
  assert.equal(eq.points.length, 3);
  assert.equal(eq.points[0].trade, null);
  assert.equal(eq.points[1].trade?.key, 'p:1');
  assert.equal(eq.points[1].delta, -4);
  assert.equal(eq.points[1].cumulative, -4);
  assert.equal(eq.points[2].trade?.key, 'p:2');
  assert.equal(eq.points[2].delta, 10.5);
  assert.equal(eq.points[2].cumulative, 6.5);

  const dS = (idr: number, signed?: boolean) => `${signed && idr > 0 ? '+' : idr < 0 ? '-' : ''}Rp${Math.abs(idr)}`;
  const perpPnl = formatTradePnl(t1, dS);
  assert.equal(perpPnl.primary, '−$4.00');
  assert.equal(perpPnl.secondary, '-Rp64000');

  assert.equal(formatHoldDuration(t1.opened, t1.closed), '27m');
  assert.equal(formatHoldDuration(new Date(2026, 11, 6, 10, 0), new Date(2026, 11, 6, 12, 15)), '2h 15m');
  assert.equal(formatHoldDuration(t1.opened, null), null);
});

test('ClickUp-style trade filters match date, ticker, side, P/L, status, and AND/OR rules', () => {
  const now = new Date(2026, 11, 6, 20, 0);
  const perp = (id: string, coin: string, side: 'Long' | 'Short', day: number, usdPnl: number | null): AnyTrade =>
    makeTrade({
      key: `p:${id}`,
      name: coin,
      side,
      opened: new Date(2026, 11, day, 14, 0),
      closed: usdPnl === null ? null : new Date(2026, 11, day, 14, 20),
      pnl: (usdPnl ?? 0) * 16_000,
      perp: {
        id,
        coin,
        side,
        opened: new Date(2026, 11, day, 14, 0),
        closed: usdPnl === null ? null : new Date(2026, 11, day, 14, 20),
        size: 0.05,
        entry: 90000,
        exit: 90050,
        maxNotional: 4500,
        pnl: usdPnl ?? 0,
        fees: 0.4,
        funding: 0,
        liquidated: false,
        fills: [],
      },
    });

  const tTodayLoss = perp('1', 'BTC', 'Short', 6, -3.5);
  const tTodayWin = perp('2', 'ETH', 'Long', 6, 8.2);
  const tYesterdayLoss = perp('3', 'BTC', 'Short', 5, -1.2);
  const tOpen = perp('4', 'SOL', 'Long', 6, null);
  const all = [tTodayLoss, tTodayWin, tYesterdayLoss, tOpen];

  assert.deepEqual(distinctTickers(all), ['BTC', 'ETH', 'SOL']);
  assert.deepEqual(
    distinctTradeDates(all).map(d => d.iso),
    ['2026-12-06', '2026-12-05'],
  );

  // Date: today + Side: Short
  const res1 = filterTradesByRules(
    all,
    [
      { id: '1', field: 'date', op: 'is', value: 'today' },
      { id: '2', field: 'side', op: 'is', value: 'Short' },
    ],
    { matchMode: 'all', now },
  );
  assert.deepEqual(res1.map(t => t.key), ['p:1']);

  // OR matching: ETH or Open
  const res2 = filterTradesByRules(
    all,
    [
      { id: '1', field: 'ticker', op: 'is', value: 'ETH' },
      { id: '2', field: 'status', op: 'is', value: 'open' },
    ],
    { matchMode: 'any', now },
  );
  assert.deepEqual(res2.map(t => t.key), ['p:2', 'p:4']);

  // P/L < -2 and non-empty threshold
  const res3 = filterTradesByRules(all, [{ id: '1', field: 'pnl', op: 'lt', value: '-2' }], { now });
  assert.deepEqual(res3.map(t => t.key), ['p:1']);

  // Date >= yesterday & P/L losses
  const res4 = filterTradesByRules(
    all,
    [
      { id: '1', field: 'date', op: 'is', value: 'yesterday' },
      { id: '2', field: 'pnl', op: 'is', value: 'loss' },
    ],
    { now },
  );
  assert.deepEqual(res4.map(t => t.key), ['p:3']);

  assert.equal(formatRuleChip({ id: 'a', field: 'date', op: 'is', value: 'today' }), 'Date: Today');
  assert.equal(formatRuleChip({ id: 'b', field: 'ticker', op: 'is_not', value: 'ETH' }), 'Ticker ≠ ETH');
  assert.equal(formatRuleChip({ id: 'c', field: 'pnl', op: 'lt', value: '-2' }), 'P/L < -2');

  const grouped = groupTradesByDay(all, now);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].label, 'Today · 6 Dec');
  assert.deepEqual(grouped[0].trades.map(t => t.key), ['p:1', 'p:2', 'p:4']);
  assert.equal(grouped[1].label, 'Yesterday · 5 Dec');
  assert.deepEqual(grouped[1].trades.map(t => t.key), ['p:3']);
});

test('togglePaperDate and buildJournalHabitGrid combine digital entries and paper check-ins', () => {
  let paper = togglePaperDate([], '2026-12-05');
  paper = togglePaperDate(paper, '2026-12-04');
  assert.deepEqual(paper, ['2026-12-04', '2026-12-05']);
  paper = togglePaperDate(paper, '2026-12-04');
  assert.deepEqual(paper, ['2026-12-05']);

  const mkEntry = (id: string, iso: string) => ({
    id,
    account: 'all' as const,
    title: 'Note',
    subtitle: '',
    body: 'Reflection',
    coverPath: null,
    tags: [],
    status: 'published' as const,
    createdAt: `${iso}T10:00:00`,
    updatedAt: `${iso}T10:00:00`,
  });

  // Sun 6 Dec 2026: 2 entries on Dec 6 (level 3), paper only on Dec 5 (level 1), 1 entry on Dec 4 (level 2)
  const now = new Date(2026, 11, 6, 20, 0);
  const grid = buildJournalHabitGrid(
    [mkEntry('1', '2026-12-06'), mkEntry('2', '2026-12-06'), mkEntry('3', '2026-12-04')],
    ['2026-12-05'],
    { weeks: 6, now },
  );

  assert.equal(grid.todayIso, '2026-12-06');
  assert.equal(grid.todayLoggedDigital, true);
  assert.equal(grid.todayLoggedPaper, false);
  assert.equal(grid.currentStreak, 3);
  assert.equal(grid.bestStreak, 3);
  assert.equal(grid.totalActiveDays, 3);

  const lastCol = grid.weeks[grid.weeks.length - 1];
  assert.equal(lastCol[4].level, 2); // Fri Dec 4: 1 digital
  assert.equal(lastCol[5].level, 1); // Sat Dec 5: paper only
  assert.equal(lastCol[6].level, 3); // Sun Dec 6: 2 digital
});

test('parseJournalHash and journalHashOf handle per-entry URL links cleanly', () => {
  assert.deepEqual(parseJournalHash(''), { isJournal: false, entryId: null, mode: 'feed' });
  assert.deepEqual(parseJournalHash('#access_token=abc&token_type=bearer'), {
    isJournal: false,
    entryId: null,
    mode: 'feed',
  });
  assert.deepEqual(parseJournalHash('#journal'), { isJournal: true, entryId: null, mode: 'feed' });
  assert.deepEqual(parseJournalHash('#journal/je_123'), {
    isJournal: true,
    entryId: 'je_123',
    mode: 'read',
  });
  assert.deepEqual(parseJournalHash('#journal/je_123/edit'), {
    isJournal: true,
    entryId: 'je_123',
    mode: 'edit',
  });

  const roundTrip = parseJournalHash(journalHashOf('je abc/1', 'edit'));
  assert.deepEqual(roundTrip, { isJournal: true, entryId: 'je abc/1', mode: 'edit' });
  assert.equal(journalHashOf(null), '#journal');
  assert.equal(journalHashOf('je_9', 'read'), '#journal/je_9');
});

test('hasJournalContent detects non-empty title, subtitle, body, or cover', () => {
  assert.equal(hasJournalContent({ title: '  ', subtitle: '', body: '\n ', coverPath: null }), false);
  assert.equal(hasJournalContent({ title: 'Note', subtitle: '', body: '', coverPath: null }), true);
  assert.equal(hasJournalContent({ title: '', subtitle: 'Sub', body: '', coverPath: null }), true);
  assert.equal(hasJournalContent({ title: '', subtitle: '', body: '[[trade:p:1]]', coverPath: null }), true);
  assert.equal(hasJournalContent({ title: '', subtitle: '', body: '', coverPath: 'u/cover.jpg' }), true);
});

test('mergeEntriesWithDraftBackups recovers unsynced drafts, prefers newer backups, and flags stale ones', () => {
  const mk = (id: string, createdAt: string, updatedAt: string, title = id, commentCount = 0): JournalEntry => ({
    id,
    account: 'all',
    title,
    subtitle: '',
    body: title ? `Body for ${title}` : '',
    coverPath: null,
    tags: [],
    status: 'draft',
    createdAt,
    updatedAt,
    commentCount,
  });

  const remote = [
    mk('e_stale_remote', '2026-12-05T10:00:00Z', '2026-12-05T10:05:00Z', 'Old remote title', 3),
    mk('e_newer_remote', '2026-12-04T10:00:00Z', '2026-12-06T12:00:00Z', 'Fresh remote title', 1),
    mk('e_equal_remote', '2026-12-03T10:00:00Z', '2026-12-03T11:00:00Z', 'Equal remote title', 2),
  ];

  const backups: Record<string, JournalEntry> = {
    // Brand new draft not yet persisted remotely
    e_new_local: mk('e_new_local', '2026-12-06T09:00:00Z', '2026-12-06T09:01:00Z', 'Time that matter'),
    // Strictly newer local edits than remote row -> keep local content & preserve remote commentCount
    e_stale_remote: mk('e_stale_remote', '2026-12-05T10:00:00Z', '2026-12-05T10:15:00Z', 'Updated local title', 0),
    // Remote row is newer than local backup -> keep remote, mark backup stale
    e_newer_remote: mk('e_newer_remote', '2026-12-04T10:00:00Z', '2026-12-06T10:00:00Z', 'Stale backup title', 0),
    // Equal timestamp -> mark backup stale
    e_equal_remote: mk('e_equal_remote', '2026-12-03T10:00:00Z', '2026-12-03T11:00:00Z', 'Equal backup title', 0),
    // Empty local backup -> mark stale
    e_empty_local: { ...mk('e_empty_local', '2026-12-02T10:00:00Z', '2026-12-02T10:00:00Z', ''), body: '   ' },
  };

  const res = mergeEntriesWithDraftBackups(remote, backups);
  assert.deepEqual(
    res.merged.map(e => e.id),
    ['e_new_local', 'e_stale_remote', 'e_newer_remote', 'e_equal_remote'],
  );
  assert.equal(res.merged[0].title, 'Time that matter');
  assert.equal(res.merged[1].title, 'Updated local title');
  assert.equal(res.merged[1].commentCount, 3);
  assert.equal(res.merged[2].title, 'Fresh remote title');
  assert.equal(res.merged[3].title, 'Equal remote title');
  assert.deepEqual(res.pendingBackups.map(e => e.id).sort(), ['e_new_local', 'e_stale_remote']);
  assert.deepEqual(res.staleBackupIds.sort(), ['e_empty_local', 'e_equal_remote', 'e_newer_remote']);
});

test('nested bullet and ordered lists round-trip cleanly between TipTap JSON, Markdown, and HTML', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'Fibbonaci', marks: [{ type: 'bold' }] }] },
              {
                type: 'bulletList',
                content: [
                  {
                    type: 'listItem',
                    content: [
                      { type: 'paragraph', content: [{ type: 'text', text: '0.618 - 0.65' }] },
                      {
                        type: 'bulletList',
                        content: [
                          {
                            type: 'listItem',
                            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Mark as pivot point' }] }],
                          },
                          {
                            type: 'listItem',
                            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'lost around $80 on golden pocket' }] }],
                          },
                        ],
                      },
                    ],
                  },
                  {
                    type: 'listItem',
                    content: [
                      { type: 'paragraph', content: [{ type: 'text', text: '0.5' }] },
                      {
                        type: 'bulletList',
                        content: [
                          { type: 'listItem', content: [{ type: 'paragraph' }] },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  const md = tiptapDocToMarkdown(doc);
  assert.equal(
    md,
    [
      '- **Fibbonaci**',
      '  - 0.618 - 0.65',
      '    - Mark as pivot point',
      '    - lost around $80 on golden pocket',
      '  - 0.5',
    ].join('\n'),
  );

  const blocks = parseJournalBlocks(md);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'list');
  if (blocks[0].type === 'list') {
    assert.deepEqual(blocks[0].items, [
      '**Fibbonaci**',
      '0.618 - 0.65',
      'Mark as pivot point',
      'lost around $80 on golden pocket',
      '0.5',
    ]);
    assert.equal(blocks[0].tree?.[0].children?.[0].items[0].children?.[0].items[1].text, 'lost around $80 on golden pocket');
  }

  const html = bodyToEditorHtml(md);
  assert.ok(html.includes('<strong>Fibbonaci</strong>'));
  assert.ok(html.includes('<ul><li><p>0.618 - 0.65</p><ul><li><p>Mark as pivot point</p></li>'));

  // Mixed nested ordered list inside bullet list, and separate top-level bullet -> ordered blocks
  const mixedMd = [
    '- Thesis',
    '  1. First confirmation',
    '  2. Second confirmation',
    '',
    '1. Standalone step',
  ].join('\n');
  const mixedBlocks = parseJournalBlocks(mixedMd);
  assert.deepEqual(mixedBlocks.map(b => b.type), ['list', 'ol']);
  if (mixedBlocks[0].type === 'list') {
    assert.equal(mixedBlocks[0].tree?.[0].children?.[0].type, 'ol');
    assert.deepEqual(mixedBlocks[0].tree?.[0].children?.[0].items.map(i => i.text), [
      'First confirmation',
      'Second confirmation',
    ]);
  }
});

test('getCachedJournalEntries, primeJournalEntriesCache, and clearJournalEntriesCache manage session cache', () => {
  clearJournalEntriesCache();
  assert.equal(getCachedJournalEntries(), null);

  const sample: JournalEntry = {
    id: 'je_cached_1',
    account: 'all',
    title: 'Cached note',
    subtitle: '',
    body: 'Instant render on tab switch.',
    coverPath: null,
    tags: [],
    status: 'published',
    createdAt: '2026-12-06T12:00:00Z',
    updatedAt: '2026-12-06T12:00:00Z',
    commentCount: 1,
  };

  primeJournalEntriesCache([sample]);
  assert.equal(getCachedJournalEntries()?.length, 1);
  assert.equal(getCachedJournalEntries()?.[0].id, 'je_cached_1');

  clearJournalEntriesCache();
  assert.equal(getCachedJournalEntries(), null);
});

test('buildJournalHabitGrid defaults to 52 weeks (all 12 months), emits Dec label, and tracks last14Days', () => {
  // Sun 6 Dec 2026: final column spans Mon 30 Nov – Sun 6 Dec (Dec 1 falls on Tuesday).
  const now = new Date(2026, 11, 6, 20, 0);
  const grid = buildJournalHabitGrid([], ['2026-12-06'], { now });

  assert.equal(grid.weeks.length, 52);
  assert.ok(grid.months.length >= 12);
  assert.ok(grid.months.some(m => m.label === 'Dec' && m.col === 51));
  // Ensure consecutive month labels never overlap (at least 3 columns apart)
  for (let i = 1; i < grid.months.length; i++) {
    assert.ok(grid.months[i].col - grid.months[i - 1].col >= 3);
  }
  assert.equal(grid.last14Days.length, 14);
  assert.equal(grid.last14Days[13].iso, '2026-12-06');
  assert.equal(grid.last14Days[13].paper, true);
  assert.equal(grid.last7Days.length, 7);
});

test('reviewInsights builds equity curve, max drawdown, cost breakdown, hold duration, weekday, and journaled splits', () => {
  const mk = (
    key: string,
    opened: Date,
    closed: Date,
    pnl: number,
    fees = 0,
    funding = 0,
  ): AnyTrade => ({
    key,
    source: 'perp',
    name: 'BTC',
    side: pnl >= 0 ? 'Long' : 'Short',
    opened,
    closed,
    pnl,
    ret: null,
    r: null,
    fees,
    funding,
    liquidated: false,
    mistakes: [],
  });

  // Fri Dec 4: +100 (2m scalp), Sat Dec 5: -60 (20m), -20 (3h), Sun Dec 6: +40 (2d hold)
  const t1 = mk('p:1', new Date(2026, 11, 4, 10, 0), new Date(2026, 11, 4, 10, 2), 100, 10, -2);
  const t2 = mk('p:2', new Date(2026, 11, 5, 11, 0), new Date(2026, 11, 5, 11, 20), -60, 5, 0);
  const t3 = mk('p:3', new Date(2026, 11, 5, 12, 0), new Date(2026, 11, 5, 15, 0), -20, 5, 0);
  const t4 = mk('p:4', new Date(2026, 11, 4, 12, 0), new Date(2026, 11, 6, 12, 0), 40, 5, 2);

  // Pass unsorted to confirm sorting by close time
  const eq = buildReviewEquityCurve([t4, t2, t1, t3]);
  assert.deepEqual(eq.points.map(p => p.cumPnl), [100, 40, 20, 60]);
  assert.equal(eq.maxDrawdown, 80); // Peak 100 -> trough 20
  assert.equal(eq.totalFees, 25);
  assert.equal(eq.totalFunding, 0);
  assert.equal(eq.netPnl, 60);
  assert.equal(eq.grossPnl, 85); // 60 + 25 - 0
  assert.equal(eq.expectancy, 15);
  assert.equal(eq.bestDay?.iso, '2026-12-04');
  assert.equal(eq.bestDay?.pnl, 100);
  assert.equal(eq.worstDay?.iso, '2026-12-05');
  assert.equal(eq.worstDay?.pnl, -80);

  const holds = breakdownByHoldDuration([t1, t2, t3, t4]);
  assert.deepEqual(
    holds.map(h => [h.key, h.trades, h.pnl]),
    [
      ['< 5m scalp', 1, 100],
      ['5m – 1h', 1, -60],
      ['1h – 24h', 1, -20],
      ['1d+', 1, 40],
    ],
  );

  const days = breakdownByDayOfWeek([t1, t2, t3, t4]);
  assert.deepEqual(
    days.map(d => [d.key, d.trades, d.pnl]),
    [
      ['Fri', 1, 100],
      ['Sat', 2, -80],
      ['Sun', 1, 40],
    ],
  );

  const emptyJ = breakdownJournaledVsUnjournaled([t1, t2], new Map());
  assert.equal(emptyJ.length, 0);

  const withJ = breakdownJournaledVsUnjournaled(
    [t1, t2, t4],
    new Map([
      ['p:1', [{}]],
      ['p:4', [{}]],
    ]),
  );
  assert.deepEqual(withJ, [
    { key: 'Journaled', trades: 2, wins: 2, pnl: 140 },
    { key: 'Unjournaled', trades: 1, wins: 0, pnl: -60 },
  ]);
});

test('buildTickerTreemap produces valid 0..100 squarified tiles, folds tail into Other, and handles flat P/L', () => {
  assert.deepEqual(buildTickerTreemap([]), []);

  const tiles = buildTickerTreemap(
    [
      { key: 'BTC', trades: 10, wins: 6, pnl: 500 },
      { key: 'ETH', trades: 5, wins: 2, pnl: -300 },
      { key: 'SOL', trades: 4, wins: 3, pnl: 150 },
      { key: 'NVDA', trades: 2, wins: 1, pnl: -50 },
    ],
    3,
  );
  assert.equal(tiles.length, 3);
  const totalArea = tiles.reduce((a, t) => a + t.w * t.h, 0);
  assert.ok(Math.abs(totalArea - 10_000) < 0.05);
  assert.ok(tiles.every(t => t.x >= -1e-6 && t.y >= -1e-6 && t.x + t.w <= 100.01 && t.y + t.h <= 100.01));
  const other = tiles.find(t => t.isOther);
  assert.ok(other && other.key === 'Other (2)' && other.trades === 6 && other.pnl === 100);

  // Zero-PnL trades still get laid out proportionally by trade count
  const flat = buildTickerTreemap([
    { key: 'BBCA', trades: 3, wins: 0, pnl: 0 },
    { key: 'BBRI', trades: 1, wins: 0, pnl: 0 },
  ]);
  assert.equal(flat.length, 2);
  assert.equal(flat[0].key, 'BBCA');
  assert.ok(flat[0].share > flat[1].share);
});

test('computeChartScale anchors low-floor series to 0 and tightens high-floor ranges cleanly', () => {
  const zeroFloor = computeChartScale(100, 500);
  assert.equal(zeroFloor.ymin, 0);
  assert.ok(zeroFloor.ymax >= 500);

  const tightened = computeChartScale(9_500_000, 10_400_000);
  assert.ok(tightened.ymin > 0);
  assert.ok(tightened.ymin <= 9_500_000);
  assert.ok(tightened.ymax >= 10_400_000);
});

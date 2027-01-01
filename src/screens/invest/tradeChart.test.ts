import assert from 'node:assert/strict';
import test from 'node:test';
import {
  candleWindowForTrade,
  INTERVAL_MS,
  normalizeChartCoin,
  pickCandleInterval,
  resolveChartPreview,
} from './tradeChart';

test('resolveChartPreview handles TradingView snapshots, storage paths, data URLs, direct images, and links', () => {
  assert.deepEqual(resolveChartPreview(''), { kind: 'none' });
  assert.deepEqual(resolveChartPreview('   '), { kind: 'none' });

  assert.deepEqual(resolveChartPreview('https://www.tradingview.com/x/AbCd1234/'), {
    kind: 'image',
    imageUrl: 'https://s3.tradingview.com/snapshots/a/AbCd1234.png',
    openUrl: 'https://www.tradingview.com/x/AbCd1234/',
    label: 'TradingView snapshot',
  });

  assert.deepEqual(resolveChartPreview('journal-img:user-1/img-99.webp'), {
    kind: 'storage',
    storagePath: 'user-1/img-99.webp',
    openUrl: '',
  });

  assert.deepEqual(resolveChartPreview('data:image/png;base64,iVBORw0KGgo='), {
    kind: 'image',
    imageUrl: 'data:image/png;base64,iVBORw0KGgo=',
    openUrl: '',
    label: 'Chart screenshot',
  });

  assert.deepEqual(resolveChartPreview('https://example.com/chart.png?v=2'), {
    kind: 'image',
    imageUrl: 'https://example.com/chart.png?v=2',
    openUrl: 'https://example.com/chart.png?v=2',
    label: 'Chart snapshot',
  });

  assert.deepEqual(resolveChartPreview('https://www.tradingview.com/chart/abc123/'), {
    kind: 'link',
    openUrl: 'https://www.tradingview.com/chart/abc123/',
    label: 'TradingView chart',
  });

  assert.deepEqual(resolveChartPreview('not a url'), { kind: 'none' });
});

test('normalizeChartCoin strips perp/quote suffixes while preserving k-prefixed meme coins', () => {
  assert.equal(normalizeChartCoin('BTC-PERP'), 'BTC');
  assert.equal(normalizeChartCoin('ETH/USDC'), 'ETH');
  assert.equal(normalizeChartCoin('SOLUSDC'), 'SOL');
  assert.equal(normalizeChartCoin('kPEPE'), 'kPEPE');
  assert.equal(normalizeChartCoin('kBONK-PERP'), 'kBONK');
});

test('pickCandleInterval honors saved timeframes and picks duration buckets automatically', () => {
  const base = Date.UTC(2026, 11, 21, 6, 0, 0);
  assert.equal(pickCandleInterval(base, base + 60_000, '1D', base + 120_000), '1d');
  assert.equal(pickCandleInterval(base, base + 60_000, '2h', base + 120_000), '1h');
  assert.equal(pickCandleInterval(base, base + 15 * 60_000, undefined, base + 30 * 60_000), '1m');
  assert.equal(pickCandleInterval(base, base + 90 * 60_000, undefined, base + 120 * 60_000), '5m');
  assert.equal(pickCandleInterval(base, base + 6 * 3_600_000, undefined, base + 8 * 3_600_000), '15m');
  assert.equal(pickCandleInterval(base, base + 2 * 86_400_000, undefined, base + 3 * 86_400_000), '1h');
  assert.equal(pickCandleInterval(base, base + 7 * 86_400_000, undefined, base + 10 * 86_400_000), '4h');
  assert.equal(pickCandleInterval(base, base + 20 * 86_400_000, undefined, base + 25 * 86_400_000), '1d');
});

test('candleWindowForTrade adds pre/post padding, caps at nowMs, and clamps to 120 candles', () => {
  const step = INTERVAL_MS['5m'];
  const now = Date.UTC(2026, 11, 21, 10, 0, 0);
  const opened = now - 60 * 60_000;
  const closed = now - 30 * 60_000;

  const w1 = candleWindowForTrade(opened, closed, '5m', now);
  assert.equal(w1.startTime, opened - 22 * step);
  assert.equal(w1.endTime, closed + 16 * step > now ? now : closed + 16 * step);

  // Open trade caps endTime at nowMs and pads only 4 bars forward (clamped to nowMs).
  const wOpen = candleWindowForTrade(opened, null, '5m', now);
  assert.equal(wOpen.endTime, now);

  // Very long trade clamps startTime so span stays at most 120 candles.
  const wLong = candleWindowForTrade(now - 300 * step, now - 10 * step, '5m', now);
  assert.ok(wLong.endTime - wLong.startTime <= 120 * step);
});

/**
 * Helpers for trade chart previews:
 * - Resolves TradingView share links (`/x/<id>/`), direct image URLs, and Supabase `journal-img:` paths
 * - Picks sensible candlestick intervals & windows around a trade's open/close timestamps
 * - Fetches and caches OHLCV candles from Hyperliquid's public `/info` endpoint (`candleSnapshot`)
 */

export type CandleInterval = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';
export const CANDLE_INTERVALS: readonly CandleInterval[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

export const INTERVAL_MS: Record<CandleInterval, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

export type OhlcCandle = {
  t: number;
  T: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
};

export type ResolvedChartPreview =
  | { kind: 'none' }
  | { kind: 'storage'; storagePath: string; openUrl: '' }
  | { kind: 'image'; imageUrl: string; openUrl: string; label: string }
  | { kind: 'link'; openUrl: string; label: string };

const CHART_IMG_PREFIX = 'journal-img:';
const MAX_CANDLES_SPAN = 120;

/** Resolve a stored chart URL or `journal-img:` storage reference into an inline preview descriptor. */
export function resolveChartPreview(rawUrl?: string | null): ResolvedChartPreview {
  const raw = (rawUrl ?? '').trim();
  if (!raw) return { kind: 'none' };

  if (raw.startsWith(CHART_IMG_PREFIX)) {
    const storagePath = raw.slice(CHART_IMG_PREFIX.length).trim();
    return storagePath ? { kind: 'storage', storagePath, openUrl: '' } : { kind: 'none' };
  }

  if (/^data:image\//i.test(raw)) {
    return { kind: 'image', imageUrl: raw, openUrl: '', label: 'Chart screenshot' };
  }

  const tvSnap = raw.match(/^https?:\/\/(?:www\.)?tradingview\.com\/x\/([A-Za-z0-9]+)\/?/i);
  if (tvSnap) {
    const id = tvSnap[1];
    const imageUrl = `https://s3.tradingview.com/snapshots/${id[0].toLowerCase()}/${id}.png`;
    return { kind: 'image', imageUrl, openUrl: raw, label: 'TradingView snapshot' };
  }

  if (/^https?:\/\/s3\.tradingview\.com\/snapshots\//i.test(raw) || /^https?:\/\/.+\.(png|jpe?g|webp|gif)(?:\?.*)?$/i.test(raw)) {
    return { kind: 'image', imageUrl: raw, openUrl: raw, label: 'Chart snapshot' };
  }

  if (/^https?:\/\//i.test(raw)) {
    return {
      kind: 'link',
      openUrl: raw,
      label: /tradingview\.com/i.test(raw) ? 'TradingView chart' : 'External chart',
    };
  }

  return { kind: 'none' };
}

/** Normalize a Hyperliquid coin symbol while preserving leading lowercase `k` (e.g. `kPEPE`, `kBONK`). */
export function normalizeChartCoin(coin: string): string {
  return coin
    .trim()
    .replace(/-PERP$/i, '')
    .replace(/\/USDC?$/i, '')
    .replace(/USDC$/i, '');
}

/** Choose a default Hyperliquid candle interval from the saved timeframe or trade hold duration. */
export function pickCandleInterval(
  openedMs: number,
  closedMs: number | null,
  savedTf?: string,
  nowMs = Date.now(),
): CandleInterval {
  const tf = (savedTf ?? '').trim().toLowerCase();
  if (tf === '2h') return '1h';
  if ((CANDLE_INTERVALS as readonly string[]).includes(tf)) {
    return tf as CandleInterval;
  }

  const dur = Math.max(60_000, (closedMs ?? nowMs) - openedMs);
  if (dur <= 30 * 60_000) return '1m';
  if (dur <= 3 * 3_600_000) return '5m';
  if (dur <= 14 * 3_600_000) return '15m';
  if (dur <= 3.5 * 86_400_000) return '1h';
  if (dur <= 14 * 86_400_000) return '4h';
  return '1d';
}

/** Compute a padded candle fetch window around a trade's lifecycle, clamped to `nowMs` and 120 bars. */
export function candleWindowForTrade(
  openedMs: number,
  closedMs: number | null,
  interval: CandleInterval,
  nowMs = Date.now(),
): { startTime: number; endTime: number } {
  const step = INTERVAL_MS[interval];
  const endRef = closedMs ?? nowMs;
  const pre = 22 * step;
  const post = closedMs != null ? 16 * step : 4 * step;
  const endTime = Math.min(nowMs, endRef + post);
  const rawStart = Math.max(0, openedMs - pre);
  const minStart = Math.max(0, endTime - MAX_CANDLES_SPAN * step);
  return {
    startTime: Math.max(rawStart, minStart),
    endTime: Math.max(endTime, Math.max(rawStart, minStart) + step),
  };
}

const candleCache = new Map<string, OhlcCandle[]>();

/** Fetch OHLCV candles from Hyperliquid's public `/info` API with an in-memory session cache. */
export async function fetchHyperliquidCandles(
  coin: string,
  interval: CandleInterval,
  startTime: number,
  endTime: number,
  signal?: AbortSignal,
): Promise<OhlcCandle[]> {
  const normCoin = normalizeChartCoin(coin);
  if (!normCoin) return [];
  const cacheKey = `${normCoin}|${interval}|${Math.floor(startTime / 60_000)}|${Math.floor(endTime / 60_000)}`;
  const cached = candleCache.get(cacheKey);
  if (cached) return cached;

  const res = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'candleSnapshot',
      req: { coin: normCoin, interval, startTime: Math.floor(startTime), endTime: Math.floor(endTime) },
    }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Chart data unavailable (${res.status}).`);
  }

  const raw: unknown = await res.json();
  if (!Array.isArray(raw)) return [];

  const parsed: OhlcCandle[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const t = Number(row.t);
    const T = Number(row.T);
    const o = Number(row.o);
    const h = Number(row.h);
    const l = Number(row.l);
    const c = Number(row.c);
    const v = Number(row.v);
    if (![t, o, h, l, c].every(Number.isFinite)) continue;
    parsed.push({
      t,
      T: Number.isFinite(T) ? T : t + INTERVAL_MS[interval],
      o,
      h,
      l,
      c,
      v: Number.isFinite(v) ? v : 0,
    });
  }
  parsed.sort((a, b) => a.t - b.t);
  candleCache.set(cacheKey, parsed);
  return parsed;
}

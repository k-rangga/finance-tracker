import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import s from '../../styles/ui.module.css';
import { IC, Icon } from '../../components/Icon';
import { JOURNAL_IMG_PREFIX, resolveJournalImageUrl, uploadJournalImage } from '../../lib/journal';
import type { PerpTrade } from '../../lib/perps';
import { C } from '../../lib/tokens';
import {
  CANDLE_INTERVALS,
  candleWindowForTrade,
  fetchHyperliquidCandles,
  pickCandleInterval,
  resolveChartPreview,
  type CandleInterval,
  type OhlcCandle,
} from './tradeChart';

const fmtPx = (v: number) =>
  v >= 1000
    ? v.toLocaleString('en-US', { maximumFractionDigits: 1 })
    : v >= 1
      ? v.toFixed(3).replace(/\.?0+$/, '')
      : v.toPrecision(4);

const fmtShortTime = (ms: number) => {
  const d = new Date(ms);
  return (
    d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) +
    ' ' +
    d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  );
};

export function TradeChartPreview({
  perp,
  entryPrice,
  exitPrice,
  markPrice,
  stopLoss,
  targetPrice,
  side = 'Long',
  tf,
  chartUrl,
  onChangeChartUrl,
  compact = false,
}: {
  perp?: PerpTrade;
  entryPrice?: number | null;
  exitPrice?: number | null;
  markPrice?: number | null;
  stopLoss?: number | null;
  targetPrice?: number | null;
  side?: 'Long' | 'Short';
  tf?: string;
  chartUrl?: string;
  onChangeChartUrl?: (nextUrl: string) => void;
  compact?: boolean;
}) {
  const hasSnapshot = !!chartUrl?.trim();
  const canCandles = !!perp;
  const [mode, setMode] = useState<'candles' | 'snapshot'>(() => (hasSnapshot ? 'snapshot' : canCandles ? 'candles' : 'snapshot'));
  const [interval, setInterval] = useState<CandleInterval>(() =>
    perp ? pickCandleInterval(perp.opened.getTime(), perp.closed ? perp.closed.getTime() : null, tf) : '15m',
  );
  const [candles, setCandles] = useState<OhlcCandle[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const [resolvedSnap, setResolvedSnap] = useState<string | null>(null);
  const [snapFailed, setSnapFailed] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState('');
  const [urlOpen, setUrlOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState(chartUrl ?? '');
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setUrlDraft(chartUrl ?? '');
  }, [chartUrl]);

  useEffect(() => {
    if (!zoomUrl) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setZoomUrl(null);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [zoomUrl]);

  const resolved = useMemo(() => resolveChartPreview(chartUrl), [chartUrl]);

  // Resolve private Supabase Storage chart images (`journal-img:`) into signed URLs.
  useEffect(() => {
    let alive = true;
    setSnapFailed(false);
    if (resolved.kind === 'storage') {
      setResolvedSnap(null);
      resolveJournalImageUrl(resolved.storagePath).then(u => {
        if (!alive) return;
        if (u) setResolvedSnap(u);
        else setSnapFailed(true);
      });
    } else if (resolved.kind === 'image') {
      setResolvedSnap(resolved.imageUrl);
    } else {
      setResolvedSnap(null);
    }
    return () => {
      alive = false;
    };
  }, [resolved]);

  // Fetch Hyperliquid OHLCV candles when in Candles mode.
  const openedMs = perp?.opened.getTime() ?? 0;
  const closedMs = perp?.closed ? perp.closed.getTime() : null;
  const coin = perp?.coin ?? '';

  useEffect(() => {
    if (!canCandles || mode !== 'candles' || !coin) return;
    const ac = new AbortController();
    const { startTime, endTime } = candleWindowForTrade(openedMs, closedMs, interval);
    setLoading(true);
    setErr('');
    setHoverIdx(null);
    fetchHyperliquidCandles(coin, interval, startTime, endTime, ac.signal)
      .then(list => {
        if (!ac.signal.aborted) setCandles(list);
      })
      .catch(e => {
        if (ac.signal.aborted) return;
        setCandles([]);
        setErr(e instanceof Error ? e.message : 'Could not load candles.');
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [canCandles, mode, coin, interval, openedMs, closedMs, retrySeq]);

  const handleFile = async (file: File) => {
    if (!onChangeChartUrl) return;
    setUploading(true);
    setUploadErr('');
    try {
      const { path } = await uploadJournalImage(file);
      const next = path.startsWith('data:') ? path : `${JOURNAL_IMG_PREFIX}${path}`;
      onChangeChartUrl(next);
      setMode('snapshot');
      setUrlOpen(false);
    } catch (e) {
      setUploadErr(e instanceof Error ? e.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (!onChangeChartUrl) return;
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) {
          e.preventDefault();
          void handleFile(f);
          return;
        }
      }
    }
  };

  const commitUrl = () => {
    if (!onChangeChartUrl) return;
    const next = urlDraft.trim();
    onChangeChartUrl(next);
    if (next) setMode('snapshot');
    setUrlOpen(false);
  };

  // Show mode switcher whenever Hyperliquid candles are available and user has a snapshot or can add one.
  const showModeToggle = canCandles && (hasSnapshot || !!onChangeChartUrl);
  const effectiveOpenUrl = resolved.kind === 'image' || resolved.kind === 'link' ? resolved.openUrl : '';

  // Chart SVG dimensions & scales
  const W = 640;
  const H = compact ? 168 : 204;
  const padL = 10;
  const padR = 58;
  const padT = 14;
  const padB = 18;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const chartMath = useMemo(() => {
    if (!candles.length) return null;
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of candles) {
      if (c.l < lo) lo = c.l;
      if (c.h > hi) hi = c.h;
    }
    if (entryPrice != null && entryPrice > 0) {
      lo = Math.min(lo, entryPrice);
      hi = Math.max(hi, entryPrice);
    }
    const endPx = exitPrice ?? markPrice ?? null;
    if (endPx != null && endPx > 0) {
      lo = Math.min(lo, endPx);
      hi = Math.max(hi, endPx);
    }
    const baseSpan = Math.max(hi - lo, (hi || 1) * 0.002);
    // Include SL/TP in scale only if reasonably close so outlier stops never crush candle bodies.
    if (stopLoss != null && stopLoss > 0 && stopLoss >= lo - baseSpan * 0.6 && stopLoss <= hi + baseSpan * 0.6) {
      lo = Math.min(lo, stopLoss);
      hi = Math.max(hi, stopLoss);
    }
    if (targetPrice != null && targetPrice > 0 && targetPrice >= lo - baseSpan * 0.6 && targetPrice <= hi + baseSpan * 0.6) {
      lo = Math.min(lo, targetPrice);
      hi = Math.max(hi, targetPrice);
    }
    const span = Math.max(hi - lo, (hi || 1) * 0.002);
    const pad = span * 0.08;
    const minY = lo - pad;
    const maxY = hi + pad;
    const ySpan = maxY - minY;
    const yOf = (p: number) => padT + ((maxY - p) / ySpan) * plotH;
    const stepX = plotW / Math.max(candles.length, 1);
    const xOfIdx = (i: number) => padL + (i + 0.5) * stepX;

    // Nearest candle index for any timestamp
    const idxForTime = (ms: number) => {
      let best = 0;
      let bestDiff = Infinity;
      for (let i = 0; i < candles.length; i++) {
        const diff = Math.abs(candles[i].t - ms);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = i;
        }
      }
      return best;
    };

    const gridTicks = [0.2, 0.5, 0.8].map(f => maxY - f * ySpan);
    const bodyW = Math.max(2, Math.min(10, stepX * 0.64));
    const entryIdx = perp ? idxForTime(perp.opened.getTime()) : 0;
    const exitIdx = perp ? idxForTime(perp.closed ? perp.closed.getTime() : candles[candles.length - 1].t) : candles.length - 1;
    const winDir = endPx != null && entryPrice != null ? (side === 'Short' ? entryPrice - endPx : endPx - entryPrice) >= 0 : true;

    return {
      minY,
      maxY,
      yOf,
      xOfIdx,
      stepX,
      bodyW,
      gridTicks,
      entryIdx,
      exitIdx,
      endPx,
      winDir,
    };
  }, [candles, entryPrice, exitPrice, markPrice, stopLoss, targetPrice, perp, side, plotW, plotH]);

  const activeCandle = hoverIdx != null && candles[hoverIdx] ? candles[hoverIdx] : candles[candles.length - 1] ?? null;

  const handlePointer = (e: PointerEvent<SVGSVGElement>) => {
    if (!candles.length || !chartMath) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * W;
    const idx = Math.max(0, Math.min(candles.length - 1, Math.floor((relX - padL) / chartMath.stepX)));
    setHoverIdx(idx);
  };

  const renderSnapshotBody = () => {
    if (resolved.kind === 'storage' || resolved.kind === 'image') {
      if (snapFailed) {
        return <div className={s.tcStateBox}>Snapshot image unavailable.</div>;
      }
      if (!resolvedSnap) {
        return <div className={s.tcStateBox}>Loading chart snapshot…</div>;
      }
      return (
        <div className={s.tcSnapWrap}>
          <img
            src={resolvedSnap}
            alt={resolved.kind === 'image' ? resolved.label : 'Chart snapshot'}
            className={`${s.tcSnapImg}${compact ? ' ' + s.tcSnapImgCompact : ''}`}
            loading="lazy"
            onError={() => setSnapFailed(true)}
            onClick={() => setZoomUrl(resolvedSnap)}
          />
        </div>
      );
    }

    if (resolved.kind === 'link') {
      return (
        <div className={s.tcLinkCard}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <Icon d={IC.trend} size={18} color={C.clayInk} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <strong style={{ fontSize: 13 }}>{resolved.label}</strong>
              <span className={s.tcSubHint}>
                Paste a screenshot (Cmd/Ctrl+V) or use a TradingView /x/ snapshot link to preview inline.
              </span>
            </div>
          </div>
          <a href={resolved.openUrl} target="_blank" rel="noopener noreferrer" className={s.btnOutlineSm} style={{ flex: 'none' }}>
            Open chart
          </a>
        </div>
      );
    }

    return (
      <div className={s.tcDropZone}>
        <Icon d={IC.image} size={18} color={C.textMuted} />
        <span>
          {uploading
            ? 'Uploading screenshot…'
            : onChangeChartUrl
              ? 'Paste chart screenshot (Cmd/Ctrl+V), upload an image, or add a TradingView /x/ link.'
              : 'No chart snapshot attached.'}
        </span>
        {onChangeChartUrl && !uploading && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button type="button" className={s.btnOutlineSm} onClick={() => fileRef.current?.click()}>
              Upload image
            </button>
            <button type="button" className={s.textBtnSm} onClick={() => setUrlOpen(true)}>
              Add link
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={s.tcWrap} onPaste={handlePaste}>
      <div className={s.tcHead}>
        <div className={s.tcHeadLeft}>
          {showModeToggle ? (
            <div className={s.rcSegSm} role="group" aria-label="Chart mode">
              <button type="button" aria-pressed={mode === 'candles'} onClick={() => setMode('candles')}>
                Candles
              </button>
              <button type="button" aria-pressed={mode === 'snapshot'} onClick={() => setMode('snapshot')}>
                Snapshot
              </button>
            </div>
          ) : (
            <span className={s.tcTitle}>
              {mode === 'candles' ? `${coin} replay` : 'Chart snapshot'}
            </span>
          )}
        </div>

        <div className={s.tcHeadRight}>
          {mode === 'candles' && canCandles ? (
            <div className={s.rcTfGroup} role="group" aria-label="Candle timeframe">
              {CANDLE_INTERVALS.map(iv => (
                <button key={iv} type="button" aria-pressed={interval === iv} onClick={() => setInterval(iv)}>
                  {iv}
                </button>
              ))}
            </div>
          ) : (
            <div className={s.tcActionRow}>
              {onChangeChartUrl && (
                <>
                  <button type="button" className={s.tcTinyBtn} disabled={uploading} onClick={() => fileRef.current?.click()}>
                    {uploading ? 'Uploading…' : hasSnapshot ? 'Replace' : 'Upload'}
                  </button>
                  <button type="button" className={s.tcTinyBtn} onClick={() => setUrlOpen(v => !v)}>
                    Link
                  </button>
                  {hasSnapshot && (
                    <button
                      type="button"
                      className={s.tcTinyBtn}
                      style={{ color: C.redInk }}
                      onClick={() => {
                        onChangeChartUrl('');
                        if (canCandles) setMode('candles');
                      }}
                    >
                      Remove
                    </button>
                  )}
                </>
              )}
              {effectiveOpenUrl && (
                <a href={effectiveOpenUrl} target="_blank" rel="noopener noreferrer" className={s.tcTinyLink}>
                  Open ↗
                </a>
              )}
            </div>
          )}
        </div>
      </div>

      {onChangeChartUrl && (
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={e => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void handleFile(f);
          }}
        />
      )}

      {urlOpen && onChangeChartUrl && (
        <div className={s.tcUrlRow}>
          <input
            className={s.rcLessonInput}
            type="text"
            inputMode="url"
            value={urlDraft}
            onChange={e => setUrlDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') commitUrl();
              else if (e.key === 'Escape') setUrlOpen(false);
            }}
            placeholder="https://www.tradingview.com/x/..."
            aria-label="TradingView chart URL"
            autoFocus
          />
          <button type="button" className={s.btnOutlineSm} onClick={commitUrl}>
            Save
          </button>
        </div>
      )}

      {uploadErr && <div className={s.tcErrBar}>{uploadErr}</div>}

      {mode === 'candles' && canCandles ? (
        <div className={s.tcCandleBox}>
          {loading ? (
            <div className={s.tcStateBox} style={{ height: H }}>
              Loading {coin} {interval} candles…
            </div>
          ) : err ? (
            <div className={s.tcStateBox} style={{ height: H, flexDirection: 'column', gap: 8 }}>
              <span>{err}</span>
              <button type="button" className={s.btnOutlineSm} onClick={() => setRetrySeq(n => n + 1)}>
                Retry
              </button>
            </div>
          ) : !chartMath ? (
            <div className={s.tcStateBox} style={{ height: H }}>
              No candles available for this window.
            </div>
          ) : (
            <>
              <div className={s.tcReadout}>
                {activeCandle && (
                  <>
                    <span className={s.tcReadTime}>{fmtShortTime(activeCandle.t)}</span>
                    <span>O {fmtPx(activeCandle.o)}</span>
                    <span>H {fmtPx(activeCandle.h)}</span>
                    <span>L {fmtPx(activeCandle.l)}</span>
                    <span style={{ color: activeCandle.c >= activeCandle.o ? C.good : C.redInk, fontWeight: 600 }}>
                      C {fmtPx(activeCandle.c)}
                    </span>
                  </>
                )}
              </div>
              <svg
                viewBox={`0 0 ${W} ${H}`}
                className={s.tcSvg}
                role="img"
                aria-label={`${coin} ${interval} candlestick chart`}
                onPointerMove={handlePointer}
                onPointerDown={handlePointer}
                onPointerLeave={() => setHoverIdx(null)}
              >
                {/* Horizontal gridlines + price axis */}
                {chartMath.gridTicks.map((tick, i) => {
                  const y = chartMath.yOf(tick);
                  return (
                    <g key={i}>
                      <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--divider)" strokeWidth={1} />
                      <text x={W - padR + 6} y={y + 3.5} fontSize={10} fill="var(--text-muted)" className={s.tcAxisText}>
                        {fmtPx(tick)}
                      </text>
                    </g>
                  );
                })}

                {/* Shaded P/L band between entry and exit/mark */}
                {entryPrice != null && chartMath.endPx != null && (
                  <rect
                    x={chartMath.xOfIdx(chartMath.entryIdx)}
                    width={Math.max(4, chartMath.xOfIdx(chartMath.exitIdx) - chartMath.xOfIdx(chartMath.entryIdx))}
                    y={Math.min(chartMath.yOf(entryPrice), chartMath.yOf(chartMath.endPx))}
                    height={Math.max(2, Math.abs(chartMath.yOf(entryPrice) - chartMath.yOf(chartMath.endPx)))}
                    fill={chartMath.winDir ? 'var(--good)' : 'var(--red-ink)'}
                    opacity={0.11}
                  />
                )}

                {/* Entry, SL & TP horizontal dashed lines */}
                {entryPrice != null && entryPrice >= chartMath.minY && entryPrice <= chartMath.maxY && (
                  <line
                    x1={padL}
                    x2={W - padR}
                    y1={chartMath.yOf(entryPrice)}
                    y2={chartMath.yOf(entryPrice)}
                    stroke="var(--ink-muted)"
                    strokeWidth={1}
                    strokeDasharray="3 3"
                    opacity={0.75}
                  />
                )}
                {stopLoss != null && stopLoss >= chartMath.minY && stopLoss <= chartMath.maxY && (
                  <g>
                    <line
                      x1={padL}
                      x2={W - padR}
                      y1={chartMath.yOf(stopLoss)}
                      y2={chartMath.yOf(stopLoss)}
                      stroke="var(--red-ink)"
                      strokeWidth={1}
                      strokeDasharray="4 3"
                      opacity={0.85}
                    />
                    <text x={W - padR + 6} y={chartMath.yOf(stopLoss) + 3.5} fontSize={9.5} fontWeight={600} fill="var(--red-ink)" className={s.tcAxisText}>
                      SL
                    </text>
                  </g>
                )}
                {targetPrice != null && targetPrice >= chartMath.minY && targetPrice <= chartMath.maxY && (
                  <g>
                    <line
                      x1={padL}
                      x2={W - padR}
                      y1={chartMath.yOf(targetPrice)}
                      y2={chartMath.yOf(targetPrice)}
                      stroke="var(--good)"
                      strokeWidth={1}
                      strokeDasharray="4 3"
                      opacity={0.85}
                    />
                    <text x={W - padR + 6} y={chartMath.yOf(targetPrice) + 3.5} fontSize={9.5} fontWeight={600} fill="var(--good)" className={s.tcAxisText}>
                      TP
                    </text>
                  </g>
                )}

                {/* Hover crosshair */}
                {hoverIdx != null && (
                  <line
                    x1={chartMath.xOfIdx(hoverIdx)}
                    x2={chartMath.xOfIdx(hoverIdx)}
                    y1={padT}
                    y2={H - padB}
                    stroke="var(--line-strong)"
                    strokeWidth={1}
                    strokeDasharray="2 3"
                  />
                )}

                {/* OHLC candles */}
                {candles.map((c, i) => {
                  const up = c.c >= c.o;
                  const col = up ? 'var(--good)' : 'var(--red-ink)';
                  const x = chartMath.xOfIdx(i);
                  const yTop = chartMath.yOf(Math.max(c.o, c.c));
                  const yBot = chartMath.yOf(Math.min(c.o, c.c));
                  const bodyH = Math.max(1.5, yBot - yTop);
                  return (
                    <g key={c.t}>
                      <line x1={x} x2={x} y1={chartMath.yOf(c.h)} y2={chartMath.yOf(c.l)} stroke={col} strokeWidth={1.15} opacity={0.9} />
                      <rect
                        x={x - chartMath.bodyW / 2}
                        y={yTop}
                        width={chartMath.bodyW}
                        height={bodyH}
                        rx={1}
                        fill={col}
                        opacity={hoverIdx === i ? 1 : 0.88}
                      />
                    </g>
                  );
                })}

                {/* Entry & Exit markers */}
                {entryPrice != null && entryPrice >= chartMath.minY && entryPrice <= chartMath.maxY && (
                  <circle
                    cx={chartMath.xOfIdx(chartMath.entryIdx)}
                    cy={chartMath.yOf(entryPrice)}
                    r={4}
                    fill="var(--surface)"
                    stroke="var(--ink)"
                    strokeWidth={2}
                  />
                )}
                {perp?.closed && exitPrice != null && exitPrice >= chartMath.minY && exitPrice <= chartMath.maxY && (
                  <circle
                    cx={chartMath.xOfIdx(chartMath.exitIdx)}
                    cy={chartMath.yOf(exitPrice)}
                    r={4}
                    fill={chartMath.winDir ? 'var(--good)' : 'var(--red-ink)'}
                    stroke="var(--surface)"
                    strokeWidth={1.5}
                  />
                )}
              </svg>
            </>
          )}
        </div>
      ) : (
        renderSnapshotBody()
      )}

      {zoomUrl &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className={s.subLightbox} role="dialog" aria-modal="true" aria-label="Chart zoom" onClick={() => setZoomUrl(null)}>
            <button type="button" className={s.subLightboxClose} aria-label="Close chart preview" onClick={() => setZoomUrl(null)}>
              <Icon d={IC.close} size={20} />
            </button>
            <img src={zoomUrl} alt="Zoomed chart preview" onClick={e => e.stopPropagation()} />
          </div>,
          document.body,
        )}
    </div>
  );
}

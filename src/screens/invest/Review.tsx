import { useId, useMemo, useState } from 'react';
import s from '../../styles/ui.module.css';
import { Card, CardHead, Stat } from '../../components/ui';
import { Logo } from '../../components/Logo';
import { fullDate } from '../../lib/format';
import type { JournalEntry } from '../../lib/journal';
import { useSettings } from '../../lib/settings';
import { C, plInk } from '../../lib/tokens';
import { evaluateNoiseVsAnalysis } from '../../lib/wealth';
import { fmtR } from './model';
import {
  breakdownByDayOfWeek,
  breakdownByHoldDuration,
  breakdownJournaledVsUnjournaled,
  buildReviewEquityCurve,
  buildTickerTreemap,
  type ReviewEquityPoint,
} from './reviewInsights';
import { reviewStats, type AnyTrade, type Group } from './trades';

const EMPTY_TRADE_MAP = new Map<string, JournalEntry[]>();

function ReviewEquityChart({
  points,
  maxDrawdown,
  dS,
}: {
  points: ReviewEquityPoint[];
  maxDrawdown: number;
  dS: (idr: number, signed?: boolean) => string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradId = useId();
  const W = 560;
  const H = 112;
  const padX = 8;
  const padY = 12;

  const vals = points.map(p => p.cumPnl);
  const min = Math.min(0, ...vals);
  const max = Math.max(0, ...vals);
  const span = max - min || 1;
  const xAt = (i: number) =>
    points.length === 1 ? W / 2 : padX + (i / Math.max(1, points.length - 1)) * (W - padX * 2);
  const yAt = (v: number) => padY + ((max - v) / span) * (H - padY * 2);
  const zeroY = yAt(0);

  const coords = points.map((p, i) => ({ x: xAt(i), y: yAt(p.cumPnl), p }));
  const linePath = coords.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
  const areaPath =
    `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${zeroY.toFixed(1)} ` +
    `L${coords[0].x.toFixed(1)},${zeroY.toFixed(1)} Z`;

  const last = points[points.length - 1];
  const isPos = last.cumPnl >= 0;
  const stroke = isPos ? C.good : C.redInk;
  const activeIdx = hoverIdx !== null && hoverIdx < points.length ? hoverIdx : points.length - 1;
  const active = coords[activeIdx];

  const pickNearestX = (clientX: number, rect: DOMRect) => {
    const svgX = ((clientX - rect.left) / Math.max(1, rect.width)) * W;
    let bestIdx = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < coords.length; i++) {
      const dist = Math.abs(coords[i].x - svgX);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    setHoverIdx(bestIdx);
  };

  return (
    <div className={s.revChartCard}>
      <div className={s.revChartHead}>
        <div className={s.revChartReadout}>
          <span className={s.caption}>{hoverIdx === null ? 'Cumulative P/L curve' : active.p.label}</span>
          <strong>
            {hoverIdx === null
              ? `${points.length} closed trades`
              : `${active.p.name} ${active.p.side} (${dS(active.p.tradePnl, true)})`}
          </strong>
        </div>
        <div className={s.revChartRight}>
          <span style={{ color: plInk(active.p.cumPnl), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
            {dS(active.p.cumPnl, true)}
          </span>
          {maxDrawdown > 0 && (
            <span className={s.caption} style={{ fontVariantNumeric: 'tabular-nums' }}>
              Max DD −{dS(maxDrawdown)}
            </span>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={s.revChartSvg}
        role="img"
        aria-label={`Cumulative P/L curve ending at ${dS(last.cumPnl, true)}`}
        onPointerMove={e => pickNearestX(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerDown={e => pickNearestX(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.22" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line
          x1={padX}
          y1={zeroY}
          x2={W - padX}
          y2={zeroY}
          stroke="currentColor"
          strokeOpacity="0.16"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        <path d={areaPath} fill={`url(#${gradId})`} />
        <path d={linePath} fill="none" stroke={stroke} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        {hoverIdx !== null && (
          <line
            x1={active.x}
            y1={padY - 4}
            x2={active.x}
            y2={H - padY + 4}
            stroke="currentColor"
            strokeOpacity="0.28"
            strokeWidth="1"
          />
        )}
        <circle cx={active.x} cy={active.y} r={hoverIdx !== null ? 4.4 : 3.2} fill={plInk(active.p.cumPnl)} />
      </svg>

      <div className={s.revChartFoot}>
        <span>{points[0].label}</span>
        <span>{hoverIdx === null ? 'Hover curve to inspect trades' : `${activeIdx + 1} / ${points.length}`}</span>
        <span>{last.label}</span>
      </div>
    </div>
  );
}

/**
 * How well you trade, from closed trades in the chosen period: metrics, interactive equity curve, fee drag,
 * hold duration / weekday / journaled discipline patterns, and mistake & setup breakdowns.
 * `dS` renders amounts in the active view currency (`items` are in rupiah).
 */
export function Review({
  today,
  items,
  from,
  dS,
  entriesByTradeKey = EMPTY_TRADE_MAP,
}: {
  today: Date;
  items: AnyTrade[];
  from: number;
  dS: (idr: number, signed?: boolean) => string;
  entriesByTradeKey?: Map<string, JournalEntry[]>;
}) {
  const { settings } = useSettings();
  const closed = useMemo(() => items.filter(t => t.closed && t.closed.getTime() >= from), [items, from]);
  const st = useMemo(() => reviewStats(closed), [closed]);
  const eq = useMemo(() => buildReviewEquityCurve(closed), [closed]);
  const tickerTiles = useMemo(() => buildTickerTreemap(st.byName), [st.byName]);
  const [activeTickerKey, setActiveTickerKey] = useState<string | null>(null);
  const byHold = useMemo(() => breakdownByHoldDuration(closed), [closed]);
  const byDow = useMemo(() => breakdownByDayOfWeek(closed), [closed]);
  const byJournaled = useMemo(
    () => breakdownJournaledVsUnjournaled(closed, entriesByTradeKey),
    [closed, entriesByTradeKey],
  );
  const noiseRows = evaluateNoiseVsAnalysis(
    closed.filter(t => t.manual).map(t => ({ id: t.manual!.id, pnl: t.pnl })),
    settings.tradeSources ?? {},
  );
  const nextReview = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  const n = (k: number) => k + (k === 1 ? ' trade' : ' trades');
  const wins = (g: Group) => Math.round((g.wins / g.trades) * 100) + '% wins';

  // Plain findings, most useful first.
  const findings: { ink: string; text: string }[] = [];
  const worst = st.byName[0];
  const best = st.byName[st.byName.length - 1];
  if (worst && worst.pnl < 0) findings.push({ ink: C.redInk, text: `${worst.key} lost ${dS(-worst.pnl)} over ${n(worst.trades)} (${wins(worst)}).` });
  if (best && best.pnl > 0 && best !== worst) findings.push({ ink: C.good, text: `${best.key} made ${dS(best.pnl)} over ${n(best.trades)} (${wins(best)}).` });
  const costly = st.byMistake[0];
  if (costly && costly.pnl < 0) findings.push({ ink: C.redInk, text: `Trades tagged ${costly.key} cost ${dS(-costly.pnl)} over ${n(costly.trades)}: your most expensive mistake.` });
  if (st.avgFollowed != null && st.avgNotFollowed != null)
    findings.push({
      ink: st.avgFollowed >= st.avgNotFollowed ? C.good : C.amberInk,
      text: `Following your plan averaged ${dS(st.avgFollowed, true)} a trade; not following it, ${dS(st.avgNotFollowed, true)}.`,
    });
  if (noiseRows.length === 2) {
    const own = noiseRows.find(r => r.group === 'Own analysis')!;
    const noise = noiseRows.find(r => r.group === 'Tips & social noise')!;
    findings.push({
      ink: own.pnl >= noise.pnl ? C.good : C.amberInk,
      text: `Own analysis made ${dS(own.pnl, true)} (${Math.round(own.winRate)}% wins); tips & social noise made ${dS(noise.pnl, true)} (${Math.round(noise.winRate)}% wins).`,
    });
  }
  const costs = st.fees - st.funding;
  if (costs > 0 && st.count)
    findings.push({
      ink: C.amberInk,
      text: `Fees${st.funding < 0 ? ' and funding' : ''} cost ${dS(costs)}. Before them you'd be at ${dS(st.pnl + costs, true)}${st.pnl < 0 && st.pnl + costs > 0 ? ': they turned a profit into a loss' : ''}.`,
    });
  if (!st.answered && st.count) findings.push({ ink: C.textMuted, text: 'Review a few trades (followed plan, mistakes) to see what your habits cost.' });

  const activeTile =
    (activeTickerKey ? tickerTiles.find(t => t.key === activeTickerKey) : undefined) ?? tickerTiles[0] ?? null;
  const winnerCount = st.byName.filter(g => g.pnl > 0).length;
  const loserCount = st.byName.filter(g => g.pnl < 0).length;

  return (
    <div className={s.stack}>
      <Card style={{ gap: 20 }}>
        <CardHead title="How you trade" caption={`${n(st.count)} closed, monthly review on the 1st, next ${fullDate(nextReview)}`} />
        <div className={s.stats} style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 155px), 1fr))' }}>
          <Stat label="Net P/L" value={st.count ? dS(st.pnl, true) : '—'} ink={plInk(st.pnl)} sub={`after fees${st.funding ? ' & funding' : ''}`} />
          <Stat label="Win rate" value={st.winRate == null ? '—' : Math.round(st.winRate) + '%'} sub={st.count ? `avg win ${dS(st.avgWin)}, avg loss ${dS(st.avgLoss)}` : 'No closed trades'} />
          <Stat
            label="Won per 1 lost"
            value={st.perLost == null ? '—' : st.perLost.toFixed(2)}
            ink={st.perLost == null ? undefined : st.perLost >= 1 ? C.good : C.redInk}
            sub={
              (st.perLost == null ? 'No losses yet' : st.perLost >= 1 ? 'Above 1: profitable' : 'Below 1: net loss') +
              (st.followedPct != null ? `, plan ${Math.round(st.followedPct)}%` : '') +
              (st.avgR != null ? `, avg ${fmtR(st.avgR)}` : '')
            }
          />
          <Stat
            label="Avg per trade"
            value={st.count ? dS(eq.expectancy, true) : '—'}
            ink={st.count ? plInk(eq.expectancy) : undefined}
            sub={eq.maxDrawdown > 0 ? `max drawdown −${dS(eq.maxDrawdown)}` : st.count ? 'steady curve' : 'No closed trades'}
          />
        </div>

        {eq.points.length >= 2 && (
          <ReviewEquityChart points={eq.points} maxDrawdown={eq.maxDrawdown} dS={dS} />
        )}

        {st.count > 0 && (eq.totalFees > 0 || eq.totalFunding !== 0 || eq.bestDay || eq.worstDay) && (
          <div className={s.revCostBar}>
            {(eq.totalFees > 0 || eq.totalFunding !== 0) && (
              <div className={s.revCostGroup}>
                <span>
                  Gross <strong style={{ color: plInk(eq.grossPnl) }}>{dS(eq.grossPnl, true)}</strong>
                </span>
                <span aria-hidden="true">→</span>
                <span>
                  Fees <strong style={{ color: C.redInk }}>−{dS(eq.totalFees)}</strong>
                </span>
                {eq.totalFunding !== 0 && (
                  <span>
                    Funding <strong style={{ color: plInk(eq.totalFunding) }}>{dS(eq.totalFunding, true)}</strong>
                  </span>
                )}
                <span aria-hidden="true">=</span>
                <span>
                  Net <strong style={{ color: plInk(eq.netPnl) }}>{dS(eq.netPnl, true)}</strong>
                </span>
              </div>
            )}
            {(eq.bestDay || eq.worstDay) && (
              <div className={s.revCostDays}>
                {eq.bestDay && (
                  <span className={s.revDayPill}>
                    Best day: {eq.bestDay.label}{' '}
                    <strong style={{ color: C.good }}>{dS(eq.bestDay.pnl, true)}</strong>
                  </span>
                )}
                {eq.worstDay && (
                  <span className={s.revDayPill}>
                    Worst day: {eq.worstDay.label}{' '}
                    <strong style={{ color: C.redInk }}>{dS(eq.worstDay.pnl, true)}</strong>
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {findings.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {findings.map(f => (
              <span key={f.text} style={{ display: 'flex', gap: 8, fontSize: 14, lineHeight: 1.45 }}>
                <span className={s.badgeDot} style={{ background: f.ink, marginTop: 7, flex: 'none' }} aria-hidden="true" />
                {f.text}
              </span>
            ))}
          </div>
        )}
        {!st.count && (
          <div className={s.mxEmptyInline} style={{ padding: 0 }}>
            <Logo size={28} mood="curious" interactive cheer="Patience pays!" />
            <span>No closed trades in this period yet — insights appear here as soon as you close one.</span>
          </div>
        )}
      </Card>

      {st.count > 0 && (
        <>
          {tickerTiles.length > 0 && (
            <Card style={{ gap: 12 }}>
              <div className={s.revTreemapHead}>
                <h3 className={s.sideTitle}>By ticker or coin</h3>
                <div className={s.revTreemapReadout} aria-live="polite">
                  {activeTickerKey && activeTile ? (
                    <>
                      <strong>{activeTile.key}</strong>
                      <span className={s.caption}>
                        {n(activeTile.trades)} · {Math.round(activeTile.winRate)}% wins
                      </span>
                      <strong style={{ color: plInk(activeTile.pnl), fontVariantNumeric: 'tabular-nums' }}>
                        {dS(activeTile.pnl, true)}
                      </strong>
                    </>
                  ) : (
                    <span className={s.caption}>
                      {st.byName.length} {st.byName.length === 1 ? 'ticker' : 'tickers'} · {winnerCount} green · {loserCount} red · sized by P/L impact
                    </span>
                  )}
                </div>
              </div>
              <div
                className={s.revTreemap}
                role="list"
                aria-label="P/L impact treemap by ticker or coin"
                onMouseLeave={() => setActiveTickerKey(null)}
              >
                {tickerTiles.map(tile => {
                  const tone = tile.pnl > 0 ? 'pos' : tile.pnl < 0 ? 'neg' : 'flat';
                  const strength = Math.min(34, Math.max(12, Math.round(12 + tile.share * 0.45)));
                  const fillBg =
                    tone === 'pos'
                      ? `color-mix(in srgb, var(--good) ${strength}%, var(--surface))`
                      : tone === 'neg'
                        ? `color-mix(in srgb, var(--red) ${strength}%, var(--surface))`
                        : 'var(--surface-200)';
                  const showFull = tile.w >= 14 && tile.h >= 24;
                  const showMeta = tile.w >= 21 && tile.h >= 34;
                  const showName = tile.w >= 8 && tile.h >= 13;
                  return (
                    <div
                      key={tile.key}
                      role="listitem"
                      className={s.revTreemapSlot}
                      style={{
                        left: `${tile.x}%`,
                        top: `${tile.y}%`,
                        width: `${tile.w}%`,
                        height: `${tile.h}%`,
                      }}
                    >
                      <button
                        type="button"
                        className={s.revTreemapTile}
                        data-tone={tone}
                        data-active={activeTickerKey === tile.key || undefined}
                        style={{ background: fillBg }}
                        aria-label={`${tile.key}: ${dS(tile.pnl, true)}, ${n(tile.trades)}, ${Math.round(tile.winRate)}% wins`}
                        title={`${tile.key} · ${dS(tile.pnl, true)} · ${n(tile.trades)} · ${Math.round(tile.winRate)}% wins`}
                        onMouseEnter={() => setActiveTickerKey(tile.key)}
                        onFocus={() => setActiveTickerKey(tile.key)}
                        onClick={() => setActiveTickerKey(cur => (cur === tile.key ? null : tile.key))}
                      >
                        {showName && (
                          <span className={`${s.revTreemapTicker} ${s.ellipsis}`}>{tile.key}</span>
                        )}
                        {showFull && (
                          <span className={s.revTreemapPnl} style={{ color: plInk(tile.pnl) }}>
                            {dS(tile.pnl, true)}
                          </span>
                        )}
                        {showMeta && (
                          <span className={s.revTreemapSub}>
                            {tile.trades}t · {Math.round(tile.winRate)}%
                          </span>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 16, alignItems: 'start' }}>
            <Card style={{ gap: 12 }}>
              <h3 className={s.sideTitle}>Long vs short</h3>
              <Breakdown rows={[...st.bySide].reverse()} fmt={v => dS(v, true)} />
              {byHold.length >= 2 && (
                <>
                  <h3 className={s.sideTitle} style={{ marginTop: 6 }}>
                    By hold duration
                  </h3>
                  <Breakdown rows={byHold} fmt={v => dS(v, true)} />
                </>
              )}
              {st.bySetup.length > 0 && (
                <>
                  <h3 className={s.sideTitle} style={{ marginTop: 6 }}>
                    By setup
                  </h3>
                  <Breakdown rows={[...st.bySetup].reverse()} fmt={v => dS(v, true)} />
                </>
              )}
            </Card>
            <Card style={{ gap: 12 }}>
              <h3 className={s.sideTitle}>Mistakes, by what they cost</h3>
              {st.byMistake.length ? (
                <Breakdown rows={st.byMistake} fmt={v => dS(v, true)} />
              ) : (
                <span style={{ fontSize: 14, color: C.textMuted }}>Tag mistakes when you review a trade, and their cost shows here.</span>
              )}
              {byDow.length >= 2 && (
                <>
                  <h3 className={s.sideTitle} style={{ marginTop: 6 }}>
                    By day of week
                  </h3>
                  <Breakdown rows={byDow} fmt={v => dS(v, true)} />
                </>
              )}
              {byJournaled.length > 0 && (
                <>
                  <h3 className={s.sideTitle} style={{ marginTop: 6 }}>
                    Journaled vs. unjournaled
                  </h3>
                  <Breakdown rows={byJournaled} fmt={v => dS(v, true)} />
                </>
              )}
              {noiseRows.length > 0 && (
                <>
                  <h3 className={s.sideTitle} style={{ marginTop: 6 }}>
                    Noise vs. analysis
                  </h3>
                  <Breakdown
                    rows={noiseRows.map(r => ({ key: r.group, trades: r.trades, wins: r.wins, pnl: r.pnl }))}
                    fmt={v => dS(v, true)}
                  />
                </>
              )}
              {st.liquidated > 0 && <span style={{ fontSize: 13, color: C.redInk }}>{n(st.liquidated)} liquidated.</span>}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Breakdown({ rows, fmt }: { rows: Group[]; fmt: (v: number) => string }) {
  const maxAbs = Math.max(1, ...rows.map(r => Math.abs(r.pnl)));
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {rows.map(r => {
        const pct = Math.max(4, Math.min(100, Math.round((Math.abs(r.pnl) / maxAbs) * 100)));
        return (
          <div key={r.key} className={s.revBreakRow}>
            <div className={s.revBreakTop}>
              <span className={s.ellipsis} style={{ marginRight: 'auto', minWidth: 0 }}>
                {r.key}
              </span>
              <span style={{ fontSize: 12, color: C.textMuted, whiteSpace: 'nowrap' }}>
                {r.trades}, {Math.round((r.wins / r.trades) * 100)}% wins
              </span>
              <span style={{ fontWeight: 600, color: plInk(r.pnl), minWidth: 92, textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                {fmt(r.pnl)}
              </span>
            </div>
            {r.pnl !== 0 && (
              <div className={s.revBreakBarWrap} aria-hidden="true">
                <span
                  className={s.revBreakBar}
                  style={{
                    width: `${pct}%`,
                    background: r.pnl > 0 ? C.good : C.redInk,
                  }}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

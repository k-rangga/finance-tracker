import { useId, useMemo, useState } from 'react';
import s from '../../styles/ui.module.css';
import { Card, CardHead, Dot, Stat } from '../../components/ui';
import { IC, Icon } from '../../components/Icon';
import { fmtPct, fullDate, parseISO, pc } from '../../lib/format';
import { usd } from '../../lib/perps';
import { C, plInk } from '../../lib/tokens';
import { HL_COLOR } from './Journal';
import { px, type Perps } from './Perps';
import { MARKETS, MK_COLOR, MK_NAME, nat, qtyLabel, type Portfolio as PortfolioModel } from './model';
import { computeChartScale, filterHistoryByRange, type DailySnapRow, type HistoryRange } from './history';

const RANGES: HistoryRange[] = ['7D', '30D', '90D', 'YTD', '1Y', 'All'];

/** Live current portfolio card showing total value, market allocation, and open holdings ranked by size. */
export function CurrentPortfolioCard({
  P,
  hl,
  fxRate,
  todayRow,
  dS,
  onOpenTrade,
  onNewTrade,
}: {
  P: PortfolioModel;
  hl: Perps;
  fxRate: number;
  todayRow?: DailySnapRow;
  dS: (idr: number, signed?: boolean) => string;
  onOpenTrade: (tradeId: string) => void;
  onNewTrade: () => void;
}) {
  const hlPositions = hl.state?.positions ?? [];
  const hlEquityUsd = hl.state?.equity ?? 0;
  const hlEquityIdr = hlEquityUsd * fxRate;
  const hlOpenUsd = hlPositions.reduce((a, p) => a + p.unrealized, 0);
  const hlOpenIdr = hlOpenUsd * fxRate;

  const combinedTotal = P.tot + hlEquityIdr;
  const combinedOpenPl = P.upl + hlOpenIdr;
  const sortedPos = useMemo(() => [...P.pos].sort((a, b) => b.val - a.val), [P.pos]);

  const alloc = useMemo(() => {
    const base = MARKETS.map(m => ({
      key: m,
      label: MK_NAME[m],
      color: MK_COLOR[m],
      value: P.pos.filter(p => p.t.mk === m).reduce((a, p) => a + p.val, 0),
    }));
    if (hlEquityIdr > 0) {
      base.push({ key: 'Perps' as never, label: 'Hyperliquid Perps', color: HL_COLOR, value: hlEquityIdr });
    }
    return base
      .filter(a => a.value > 0)
      .map(a => ({ ...a, share: combinedTotal > 0 ? (a.value / combinedTotal) * 100 : 0 }));
  }, [P.pos, hlEquityIdr, combinedTotal]);

  const dayDelta = todayRow?.dayDelta ?? null;
  const dayDeltaPct = todayRow?.dayDeltaPct ?? null;

  const totalBase = P.cost + Math.max(0, hlEquityIdr - hlOpenIdr);
  const hasAnyOpen = sortedPos.length > 0 || hlPositions.length > 0;

  return (
    <Card style={{ gap: 20 }}>
      <CardHead
        title="Current portfolio"
        caption={
          hasAnyOpen
            ? [
                sortedPos.length > 0 ? `${sortedPos.length} open ${sortedPos.length === 1 ? 'position' : 'positions'}` : '',
                hlPositions.length > 0 ? `${hlPositions.length} perp` : '',
              ]
                .filter(Boolean)
                .join(', ')
            : 'Live open holdings'
        }
      />

      <div className={s.stats}>
        <Stat
          label="Total portfolio"
          value={dS(combinedTotal)}
          sub={P.cost > 0 ? `Cost basis ${dS(P.cost)}` : 'Across active markets'}
        />
        <Stat
          label="Day change"
          value={dayDelta != null ? dS(dayDelta, true) : '—'}
          sub={dayDeltaPct != null ? `${fmtPct(dayDeltaPct)} vs yesterday` : 'Starts after 2 daily snapshots'}
          ink={dayDelta != null ? plInk(dayDelta) : undefined}
          subInk={dayDelta != null ? plInk(dayDelta) : undefined}
        />
        <Stat
          label="Open P/L"
          value={hasAnyOpen ? dS(combinedOpenPl, true) : '—'}
          sub={
            hasAnyOpen
              ? totalBase > 0
                ? `${fmtPct((combinedOpenPl / totalBase) * 100)} unrealized`
                : 'Unrealized open P/L'
              : 'No open positions'
          }
          ink={hasAnyOpen ? plInk(combinedOpenPl) : undefined}
          subInk={hasAnyOpen ? plInk(combinedOpenPl) : undefined}
        />
      </div>

      {alloc.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          <div style={{ display: 'flex', height: 11, borderRadius: 999, overflow: 'hidden', gap: 3 }} aria-hidden="true">
            {alloc.map(a => (
              <div key={a.label} style={{ flex: a.value, background: a.color }} />
            ))}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 18px', fontSize: 13 }}>
            {alloc.map(a => (
              <span key={a.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Dot color={a.color} size={8} />
                <span>{a.label}</span>
                <strong>{Math.round(a.share)}%</strong>
                <span style={{ color: C.textMuted }}>{dS(a.value)}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {sortedPos.length === 0 && hlPositions.length === 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12, paddingTop: 4 }}>
          <p style={{ fontSize: 14, color: C.textMuted, lineHeight: 1.5 }}>
            No open positions right now. Log a stock or crypto buy to track its live value, market weight, and daily progress.
          </p>
          <button type="button" className={s.btnPrimarySm} onClick={onNewTrade}>
            <Icon d={IC.plus} size={14} /> New trade
          </button>
        </div>
      ) : (
        <div className={s.invHoldList}>
          {sortedPos.map(p => {
            const weightPct = P.tot > 0 ? (p.val / P.tot) * 100 : 0;
            const liveQuoted = P.hasPrice(p.t);
            return (
              <button key={p.t.id} type="button" className={`${s.invHoldRow} ${s.hoverRow}`} onClick={() => onOpenTrade(p.t.id)}>
                <span style={{ marginTop: 5 }}>
                  <Dot color={MK_COLOR[p.t.mk]} />
                </span>
                <span className={s.invHoldMain}>
                  <span className={s.invHoldTop}>
                    <strong className={s.invHoldTicker}>{p.t.tk}</strong>
                    <span className={s.tradeTag}>{p.t.nm}</span>
                  </span>
                  <span className={s.tradeLine}>
                    {qtyLabel(p.t)} · {nat(p.t.px, p.t.mk)} → {nat(p.last, p.t.mk)}
                    {!liveQuoted ? ' (entry)' : ''}
                  </span>
                  <span className={s.invWeightRow}>
                    <span className={s.invWeightTrack} aria-hidden="true">
                      <span className={s.invWeightFill} style={{ width: pc(weightPct), background: MK_COLOR[p.t.mk] }} />
                    </span>
                    <span>{weightPct.toFixed(1)}%</span>
                  </span>
                </span>
                <span className={s.invHoldNums}>
                  <strong style={{ fontSize: 15, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{dS(p.val)}</strong>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: plInk(p.pl), fontVariantNumeric: 'tabular-nums' }}>
                    {fmtPct(p.plp)} · {dS(p.pl, true)}
                  </span>
                </span>
              </button>
            );
          })}

          {hlPositions.map(pos => {
            const mark = pos.markPx ?? (pos.positionValue && pos.size ? pos.positionValue / Math.abs(pos.size) : null);
            return (
              <div key={pos.coin} className={s.invHoldRow} style={{ cursor: 'default' }}>
                <span style={{ marginTop: 5 }}>
                  <Dot color={HL_COLOR} />
                </span>
                <span className={s.invHoldMain}>
                  <span className={s.invHoldTop}>
                    <strong className={s.invHoldTicker}>{pos.coin}</strong>
                    <span className={s.tradeTag}>{pos.size > 0 ? 'Perp Long' : 'Perp Short'}</span>
                    {pos.leverage != null && pos.leverage > 0 && <span className={s.rcLevTag}>{Math.round(pos.leverage * 10) / 10}x</span>}
                  </span>
                  <span className={s.tradeLine} style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '0 10px' }}>
                    <span>
                      {Math.abs(pos.size)} {pos.coin}
                    </span>
                    <span>Entry {px(pos.entry)}</span>
                    {mark != null && <span>Mark {px(mark)}</span>}
                    {pos.liquidationPx != null && <span>Liq {px(pos.liquidationPx)}</span>}
                  </span>
                </span>
                <span className={s.invHoldNums}>
                  {pos.positionValue != null && pos.positionValue > 0 && (
                    <strong style={{ fontSize: 15, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{usd(pos.positionValue)}</strong>
                  )}
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: plInk(pos.unrealized), fontVariantNumeric: 'tabular-nums' }}>
                    {pos.roe != null ? `${fmtPct(pos.roe)} ` : ''}
                    {usd(pos.unrealized, true)}
                  </span>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

/** Interactive day-to-day portfolio chart & calendar breakdown log. */
export function DailyHistoryCard({
  rows,
  todayISO,
  dS,
  dF,
}: {
  rows: DailySnapRow[];
  todayISO: string;
  dS: (idr: number, signed?: boolean) => string;
  dF: (idr: number, signed?: boolean) => string;
}) {
  const [range, setRange] = useState<HistoryRange>('30D');
  const [hov, setHov] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const gradId = useId();

  const visible = useMemo(() => filterHistoryByRange(rows, range, todayISO), [rows, range, todayISO]);
  const chartSer = useMemo(() => (visible.length >= 2 ? visible : rows.slice(-2)), [visible, rows]);

  if (rows.length === 0) {
    return (
      <Card style={{ gap: 10 }}>
        <CardHead title="Day-to-day history" caption="Daily portfolio value & P/L" />
        <p style={{ fontSize: 14, color: C.textMuted, lineHeight: 1.5 }}>
          Daily portfolio snapshots start saving automatically once you hold an open position. Each day&apos;s close builds your curve and daily log here.
        </p>
      </Card>
    );
  }

  const first = visible[0];
  const latest = visible[visible.length - 1];
  const rangeChange = latest.v - first.v;
  const rangeChangePct = first.v > 0 ? (rangeChange / first.v) * 100 : 0;

  const hasChart = chartSer.length >= 2;
  const hi = hov != null && hov < chartSer.length ? hov : chartSer.length - 1;
  const hp = chartSer[hi];

  let ymin = 0;
  let ymax = 1;
  let step = 0.25;
  let vPath = '';
  let cPath = '';
  let vArea = '';
  const xTicks: { label: string; left: string; align: 'left' | 'center' | 'right' }[] = [];
  const X = (i: number) => (chartSer.length > 1 ? (i / (chartSer.length - 1)) * 1000 : 500);
  const Y = (val: number) => 220 - ((val - ymin) / Math.max(1e-6, ymax - ymin)) * 220;

  if (hasChart) {
    const minVal = Math.min(...chartSer.map(p => Math.min(p.v, p.c)));
    const maxVal = Math.max(...chartSer.map(p => Math.max(p.v, p.c)), 1);
    ({ ymin, ymax, step } = computeChartScale(minVal, maxVal));
    const f1 = (n: number) => n.toFixed(1);
    vPath = chartSer.map((p, i) => (i ? 'L' : 'M') + f1(X(i)) + ' ' + f1(Y(p.v))).join(' ');
    cPath = chartSer.map((p, i) => (i ? 'L' : 'M') + f1(X(i)) + ' ' + f1(Y(p.c))).join(' ');
    vArea = `${vPath} L${f1(X(chartSer.length - 1))} 220 L${f1(X(0))} 220 Z`;

    const tickCount = Math.min(5, chartSer.length);
    for (let k = 0; k < tickCount; k++) {
      const idx = tickCount === 1 ? 0 : Math.round((k * (chartSer.length - 1)) / (tickCount - 1));
      const dt = parseISO(chartSer[idx].d);
      xTicks.push({
        label: dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
        left: pc(X(idx) / 10),
        align: k === 0 ? 'left' : k === tickCount - 1 ? 'right' : 'center',
      });
    }
  }
  const areaInk = latest.pl >= 0 ? C.good : C.redInk;
  const pickNearestX = (clientX: number, rect: DOMRect) => {
    const ratio = (clientX - rect.left) / Math.max(1, rect.width);
    const idx = Math.max(0, Math.min(chartSer.length - 1, Math.round(ratio * (chartSer.length - 1))));
    setHov(idx);
  };

  const newestFirst = [...visible].reverse();
  const tableRows = showAll ? newestFirst : newestFirst.slice(0, 10);

  return (
    <Card style={{ gap: 20 }}>
      <div className={s.invHistHead}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <h2 className={s.h2}>Day-to-day history</h2>
          <span className={s.caption}>Daily portfolio value, day-over-day change, and cost basis</span>
        </div>
        <div className={s.sxMiniSeg} role="group" aria-label="History range">
          {RANGES.map(r => (
            <button
              key={r}
              type="button"
              aria-pressed={range === r}
              onClick={() => {
                setRange(r);
                setHov(null);
              }}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      <div className={s.stats}>
        <Stat label="Latest value" value={dS(latest.v)} sub={fullDate(parseISO(latest.d))} />
        <Stat
          label={`${range} change`}
          value={visible.length >= 2 ? dS(rangeChange, true) : '—'}
          sub={visible.length >= 2 ? `${fmtPct(rangeChangePct)} since ${fullDate(parseISO(first.d))}` : 'Tracking daily forward'}
          ink={visible.length >= 2 ? plInk(rangeChange) : undefined}
          subInk={visible.length >= 2 ? plInk(rangeChange) : undefined}
        />
        <Stat
          label="Total gain"
          value={dS(latest.pl, true)}
          sub={`${fmtPct(latest.plPct)} vs cost basis`}
          ink={plInk(latest.pl)}
          subInk={plInk(latest.pl)}
        />
      </div>

      {hasChart ? (
        <>
          <div aria-live="polite" className={s.invHistReadout}>
            <strong style={{ marginRight: 'auto' }}>{fullDate(parseISO(hp.d))}</strong>
            <span>
              Value <strong>{dF(hp.v)}</strong>
            </span>
            <span>
              Day Δ{' '}
              <strong style={{ color: hp.dayDelta != null ? plInk(hp.dayDelta) : C.textMuted }}>
                {hp.dayDelta != null ? `${dS(hp.dayDelta, true)} (${fmtPct(hp.dayDeltaPct ?? 0)})` : 'Baseline'}
              </strong>
            </span>
            <span>
              Cost <strong>{dF(hp.c)}</strong>
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0,1fr)', gap: '8px 12px' }}>
            <div style={{ position: 'relative', height: 220, minWidth: 52 }} aria-hidden="true">
              {[4, 3, 2, 1, 0].map(k => {
                const val = ymin + step * k;
                return (
                  <span key={k} style={{ position: 'absolute', right: 0, top: pc(100 - k * 25), transform: 'translateY(-50%)', fontSize: 12, color: C.textMuted, whiteSpace: 'nowrap' }}>
                    {val > 0 ? dS(val) : '0'}
                  </span>
                );
              })}
            </div>
            <div style={{ position: 'relative', height: 220 }} role="img" aria-label={`Daily portfolio value ending at ${dF(latest.v)}`}>
              {[4, 3, 2, 1, 0].map(k => (
                <div key={k} style={{ position: 'absolute', left: 0, right: 0, top: pc(100 - k * 25), borderTop: `1px solid ${C.divider}` }} />
              ))}
              <svg viewBox="0 0 1000 220" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible' }}>
                <defs>
                  <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={areaInk} stopOpacity="0.18" />
                    <stop offset="100%" stopColor={areaInk} stopOpacity="0.02" />
                  </linearGradient>
                </defs>
                <path d={vArea} fill={`url(#${gradId})`} />
                <path d={cPath} fill="none" style={{ stroke: C.textMuted }} strokeWidth={1.75} strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
                <path d={vPath} fill="none" style={{ stroke: C.accent700 }} strokeWidth={2.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              </svg>
              <div style={{ position: 'absolute', top: 0, bottom: 0, width: 1, background: C.text, opacity: 0.2, left: pc(X(hi) / 10), pointerEvents: 'none' }} />
              <div
                style={{
                  position: 'absolute',
                  width: 11,
                  height: 11,
                  borderRadius: '50%',
                  background: C.accent700,
                  border: '2px solid var(--surface-000)',
                  transform: 'translate(-50%,-50%)',
                  left: pc(X(hi) / 10),
                  top: pc((Y(hp.v) / 220) * 100),
                  pointerEvents: 'none',
                }}
              />
              <div
                onPointerMove={e => pickNearestX(e.clientX, e.currentTarget.getBoundingClientRect())}
                onPointerDown={e => pickNearestX(e.clientX, e.currentTarget.getBoundingClientRect())}
                onPointerLeave={() => setHov(null)}
                style={{ position: 'absolute', inset: 0, touchAction: 'pan-y', cursor: 'crosshair' }}
              />
            </div>
            <div />
            <div style={{ position: 'relative', height: 18 }} aria-hidden="true">
              {xTicks.map((t, i) => (
                <span
                  key={`${t.label}-${i}`}
                  style={{
                    position: 'absolute',
                    left: t.left,
                    transform: t.align === 'left' ? 'translateX(0)' : t.align === 'right' ? 'translateX(-100%)' : 'translateX(-50%)',
                    fontSize: 12,
                    color: C.textMuted,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {t.label}
                </span>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div className={s.invHistBaseline}>
          Today&apos;s snapshot ({dF(latest.v)}) is saved as your baseline. Tomorrow&apos;s update starts your day-to-day chart.
        </div>
      )}

      {/* Daily log table */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className={s.invHistListHead}>
          <span>Daily log ({visible.length} {visible.length === 1 ? 'day' : 'days'})</span>
          <span>Value · Day Δ · Open P/L</span>
        </div>
        <div className={s.invHistList}>
          {tableRows.map(row => {
            const chartIdx = chartSer.findIndex(c => c.d === row.d);
            const active = hasChart && chartIdx >= 0 && chartIdx === hi;
            return (
              <div
                key={row.d}
                className={s.invHistRow}
                data-active={active || undefined}
                onMouseEnter={() => chartIdx >= 0 && setHov(chartIdx)}
                onClick={() => chartIdx >= 0 && setHov(chartIdx)}
              >
                <div className={s.invHistDate}>
                  <span style={{ fontWeight: 600 }}>
                    {fullDate(parseISO(row.d))}
                    {row.d === todayISO && <span className={s.invTodayPill}>Today</span>}
                    {!row.recorded && <span className={s.invCarriedTag}>carried</span>}
                  </span>
                  {row.events.length > 0 && (
                    <span className={s.invHistEvents}>
                      {row.events.map(ev => (
                        <span key={ev} className={s.tradeChip}>
                          {ev}
                        </span>
                      ))}
                    </span>
                  )}
                </div>
                <div className={s.invHistNums}>
                  <strong className={s.invHistVal}>{dF(row.v)}</strong>
                  <span className={s.invHistDelta} style={{ color: row.dayDelta != null ? plInk(row.dayDelta) : C.textMuted }}>
                    {row.dayDelta != null ? `${dS(row.dayDelta, true)} (${fmtPct(row.dayDeltaPct ?? 0)})` : 'Baseline'}
                  </span>
                  <span className={s.invHistPl} style={{ color: plInk(row.pl) }}>
                    P/L {dS(row.pl, true)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        {newestFirst.length > 10 && (
          <button type="button" className={s.textBtnSm} style={{ alignSelf: 'flex-start' }} onClick={() => setShowAll(v => !v)}>
            {showAll ? 'Show recent 10 days' : `Show all ${newestFirst.length} days`}
          </button>
        )}
      </div>
    </Card>
  );
}

import { useId, useMemo, useState } from 'react';
import s from '../../styles/ui.module.css';
import { Card, Stat } from '../../components/ui';
import { fmtPct, fullDate, parseISO, pc, toISO } from '../../lib/format';
import { C, plInk } from '../../lib/tokens';
import { computeChartScale } from './history';
import type { Snap } from './model';
import { useInvestFmt } from './Invest';

type Range = '3M' | '6M' | 'YTD' | '1Y' | 'All';
type Pt = { dt: Date; v: number; c: number };


export function Progress({ today, snaps }: { today: Date; snaps: Snap[] }) {
  const { dF, dS } = useInvestFmt();
  const [rg, setRg] = useState<Range>('6M');
  const [hov, setHov] = useState<number | null>(null);
  const gradId = useId();

  const pts = useMemo<Pt[]>(() => snaps.filter(x => x.v > 0 && x.c > 0).map(x => ({ dt: parseISO(x.d), v: x.v, c: x.c })), [snaps]);

  if (pts.length < 2)
    return (
      <Card>
        <h2 className={s.h2}>Value vs contributions</h2>
        <p style={{ fontSize: 14, lineHeight: 1.5, color: C.textMuted }}>
          {pts.length
            ? 'One point so far. The chart fills in as you update prices each week.'
            : 'Add a journal entry and update prices weekly to start tracking value against what you put in.'}
        </p>
      </Card>
    );

  const from =
    rg === 'All'
      ? null
      : rg === 'YTD'
        ? new Date(today.getFullYear(), 0, 1)
        : new Date(today.getFullYear(), today.getMonth() - { '3M': 3, '6M': 6, '1Y': 12 }[rg], today.getDate());
  let ser = from ? pts.filter(p => p.dt >= from) : pts;
  if (ser.length < 2) ser = pts.slice(-2);

  const minVal = Math.min(...ser.map(p => Math.min(p.v, p.c)));
  const maxVal = Math.max(...ser.map(p => Math.max(p.v, p.c)));
  const { ymin, ymax, step } = computeChartScale(minVal, maxVal);
  const ySpan = Math.max(1e-6, ymax - ymin);
  const t0 = ser[0].dt.getTime();
  const t1 = ser[ser.length - 1].dt.getTime();
  const X = (d: Date, i: number) =>
    t1 > t0 ? ((d.getTime() - t0) / (t1 - t0)) * 1000 : (i / Math.max(1, ser.length - 1)) * 1000;
  const xDate = (d: Date) => (t1 > t0 ? ((d.getTime() - t0) / (t1 - t0)) * 1000 : 500);
  const Y = (v: number) => 300 - ((v - ymin) / ySpan) * 300;
  const f1 = (n: number) => n.toFixed(1);

  const coords = ser.map((p, i) => ({ x: X(p.dt, i), yv: Y(p.v), yc: Y(p.c) }));
  const vPath = coords.map((q, i) => (i ? 'L' : 'M') + f1(q.x) + ' ' + f1(q.yv)).join(' ');
  const vArea =
    `${vPath} L${f1(coords[coords.length - 1].x)} 300 L${f1(coords[0].x)} 300 Z`;
  const cPts: [number, number][] = [[coords[0].x, coords[0].yc]];
  coords.slice(1).forEach((q, i) => cPts.push([q.x, coords[i].yc], [q.x, q.yc]));
  const cPath = cPts.map((q, i) => (i ? 'L' : 'M') + f1(q[0]) + ' ' + f1(q[1])).join(' ');

  const mos: Date[] = [];
  for (let m = new Date(ser[0].dt.getFullYear(), ser[0].dt.getMonth() + 1, 1); m.getTime() <= t1; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) mos.push(m);
  const ev = Math.max(1, Math.ceil(mos.length / 7));
  const xTicks = mos
    .filter((_, i) => i % ev === 0)
    .map(m => ({ label: m.toLocaleDateString('en-GB', { month: 'short' }) + (m.getMonth() === 0 ? ' ' + String(m.getFullYear()).slice(2) : ''), pct: xDate(m) / 10 }))
    .filter(t => t.pct >= 4 && t.pct <= 96)
    .map(t => ({ label: t.label, left: pc(t.pct) }));

  const hi = hov != null && hov < ser.length ? hov : ser.length - 1;
  const hp = ser[hi];
  const hc = coords[hi];
  const hg = hp.v - hp.c;
  const fs0 = ser[0];
  const fl = ser[ser.length - 1];
  const gNow = fl.v - fl.c;
  const areaInk = gNow >= 0 ? C.good : C.redInk;
  const gRange = gNow - (fs0.v - fs0.c);
  const firstReal = parseISO(snaps.find(x => x.v > 0)?.d ?? toISO(today));

  const pickNearestX = (clientX: number, rect: DOMRect) => {
    const svgX = ((clientX - rect.left) / Math.max(1, rect.width)) * 1000;
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < coords.length; i++) {
      const dist = Math.abs(coords[i].x - svgX);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    setHov(best);
  };

  return (
    <Card style={{ gap: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <h2 className={s.h2}>Value vs contributions</h2>
          <span className={s.caption}>Stocks & crypto positions, from your weekly price updates</span>
        </div>
        <div className={s.sxMiniSeg} role="group" aria-label="Range">
          {(['3M', '6M', 'YTD', '1Y', 'All'] as Range[]).map(k => (
            <button
              key={k}
              type="button"
              aria-pressed={rg === k}
              onClick={() => {
                setRg(k);
                setHov(null);
              }}
            >
              {k}
            </button>
          ))}
        </div>
      </div>
      <div className={s.stats}>
        <Stat label="Total contributed" value={dS(fl.c)} sub={dS(fl.c - fs0.c, true) + ' added in this range'} />
        <Stat label="Total gain" value={dS(gNow, true)} sub={fmtPct((gNow / fl.c) * 100) + ' of contributions'} ink={plInk(gNow)} subInk={plInk(gNow)} />
        <Stat label="Gain in range" value={dS(gRange, true)} sub={'Since ' + fullDate(fs0.dt) + ', excluding deposits'} ink={plInk(gRange)} />
      </div>
      <div aria-live="polite" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 24px', fontSize: 14, padding: '12px 16px', background: C.bg, borderRadius: 12 }}>
        <strong style={{ marginRight: 'auto' }}>{fullDate(hp.dt)}</strong>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ width: 16, height: 3, borderRadius: 2, background: C.accent700 }} />
          Value <strong>{dF(hp.v)}</strong>
        </span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ width: 16, height: 0, borderTop: `2px dashed ${C.textMuted}` }} />
          Contributed <strong>{dF(hp.c)}</strong>
        </span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ width: 10, height: 10, borderRadius: 3, background: plInk(hg) }} />
          Gain{' '}
          <strong style={{ color: plInk(hg) }}>
            {dS(hg, true)} ({fmtPct((hg / hp.c) * 100)})
          </strong>
        </span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0,1fr)', gap: '8px 12px' }}>
        <div style={{ position: 'relative', height: 300, minWidth: 56 }} aria-hidden="true">
          {[4, 3, 2, 1, 0].map(k => {
            const val = ymin + step * k;
            return (
              <span key={k} style={{ position: 'absolute', right: 0, top: pc(100 - k * 25), transform: 'translateY(-50%)', fontSize: 13, color: C.textMuted, whiteSpace: 'nowrap' }}>
                {val > 0 ? dS(val) : '0'}
              </span>
            );
          })}
        </div>
        <div style={{ position: 'relative', height: 300 }} role="img" aria-label={`Portfolio value ${dF(fl.v)} against ${dF(fl.c)} contributed`}>
          {[4, 3, 2, 1, 0].map(k => (
            <div key={k} style={{ position: 'absolute', left: 0, right: 0, top: pc(100 - k * 25), borderTop: `1px solid ${C.divider}` }} />
          ))}
          <svg viewBox="0 0 1000 300" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible' }}>
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={areaInk} stopOpacity="0.20" />
                <stop offset="100%" stopColor={areaInk} stopOpacity="0.02" />
              </linearGradient>
            </defs>
            <path d={vArea} fill={`url(#${gradId})`} />
            <path d={cPath} fill="none" style={{ stroke: C.textMuted }} strokeWidth={1.75} strokeDasharray="6 5" vectorEffect="non-scaling-stroke" />
            <path d={vPath} fill="none" style={{ stroke: C.accent700 }} strokeWidth={2.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
          <div style={{ position: 'absolute', top: 0, bottom: 0, width: 1, background: C.text, opacity: 0.2, left: pc(hc.x / 10), pointerEvents: 'none' }} />
          <div
            style={{
              position: 'absolute',
              width: 10,
              height: 10,
              borderRadius: '50%',
              background: C.surface,
              border: `2px solid ${C.textMuted}`,
              transform: 'translate(-50%,-50%)',
              left: pc(hc.x / 10),
              top: pc(hc.yc / 3),
              pointerEvents: 'none',
            }}
          />
          <div
            style={{
              position: 'absolute',
              width: 12,
              height: 12,
              borderRadius: '50%',
              background: C.accent700,
              border: '2px solid var(--surface-000)',
              transform: 'translate(-50%,-50%)',
              left: pc(hc.x / 10),
              top: pc(hc.yv / 3),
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
          {xTicks.map(t => (
            <span key={t.label + t.left} style={{ position: 'absolute', left: t.left, transform: 'translateX(-50%)', fontSize: 13, color: C.textMuted, whiteSpace: 'nowrap' }}>
              {t.label}
            </span>
          ))}
        </div>
      </div>
      <span className={s.caption}>Tracking since {fullDate(firstReal)}. Each price update adds a point.</span>
    </Card>
  );
}

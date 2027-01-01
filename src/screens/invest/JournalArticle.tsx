import { memo, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import s from '../../styles/ui.module.css';
import { IC, Icon } from '../../components/Icon';
import { ReflectionsSkeleton } from '../../components/LoadingPrimitives';
import { Dot, Modal } from '../../components/ui';
import {
  addJournalComment,
  deleteJournalComment,
  extractLinkedTradeIds,
  listJournalComments,
  parseJournalBlocks,
  readingTimeMinutes,
  resolveJournalImageUrl,
  saveJournalEntry,
  syncTradesInBody,
  updateJournalComment,
  type CommentKind,
  type JournalComment,
  type JournalEntry,
  type JournalListItem,
} from '../../lib/journal';
import { usd } from '../../lib/perps';
import { C, plInk } from '../../lib/tokens';
import { MK_COLOR } from './model';
import { FP_COLORS } from './Journal';
import {
  buildSessionEquityPoints,
  formatHoldDuration,
  formatTradePnl,
  formatTradeWhen,
  summarizeLinkedTrades,
} from './tradeJournal';
import { TradeLinkPicker } from './TradeLinkPicker';
import { TradeChartPreview } from './TradeChartPreview';
import { LessonContent } from './LessonEditor';
import { SOURCE_NAME, type AnyTrade } from './trades';

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

const fmtDateTime = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

/** Resolves a Supabase Storage path (or direct URL) and renders a clean editorial image. */
export function JournalImage({
  src,
  storagePath,
  alt,
  className,
  onClick,
}: {
  src: string;
  storagePath?: string;
  alt: string;
  className?: string;
  onClick?: (resolvedUrl: string) => void;
}) {
  const [url, setUrl] = useState<string | null>(storagePath ? null : src);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    if (!storagePath) {
      setUrl(src);
      return;
    }
    resolveJournalImageUrl(storagePath).then(u => {
      if (!alive) return;
      if (u) setUrl(u);
      else setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [src, storagePath]);

  if (failed) return <div className={s.subImgBroken}>Image unavailable</div>;
  if (!url) return <div className={s.subImgSkeleton} aria-label="Loading image" />;
  return (
    <img
      src={url}
      alt={alt}
      className={className ? `${className} ${s.fadeReveal}` : s.fadeReveal}
      loading="lazy"
      onError={() => setFailed(true)}
      onClick={onClick ? () => onClick(url) : undefined}
      style={onClick ? { cursor: 'zoom-in' } : undefined}
    />
  );
}

/** Inline Markdown formatting: **bold**, *italic*, ~~strike~~, `code`, and [label](https://...). */
function renderInline(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|~~[^~]+~~|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/g);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith('*') && p.endsWith('*') && p.length > 2) return <em key={i}>{p.slice(1, -1)}</em>;
    if (p.startsWith('~~') && p.endsWith('~~') && p.length > 4) return <s key={i}>{p.slice(2, -2)}</s>;
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2)
      return (
        <code key={i} className={s.subInlineCode}>
          {p.slice(1, -1)}
        </code>
      );
    const link = p.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (link)
      return (
        <a key={i} href={link[2]} target="_blank" rel="noopener noreferrer" className={s.subLink}>
          {link[1]}
        </a>
      );
    return p;
  });
}

function renderJournalList(type: 'list' | 'ol', items: JournalListItem[], key: string): ReactNode {
  const Tag = type === 'ol' ? 'ol' : 'ul';
  return (
    <Tag key={key} className={s.subArticleList}>
      {items.map((item, ii) => (
        <li key={ii}>
          {item.text && <span>{renderInline(item.text)}</span>}
          {(item.children ?? []).map((ch, ci) => renderJournalList(ch.type, ch.items, `${key}-${ii}-${ci}`))}
        </li>
      ))}
    </Tag>
  );
}

const fmtPx = (v: number) =>
  v >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : v >= 1 ? v.toFixed(2) : v.toPrecision(4);

/** Generated SVG execution chart for multi-fill perp trades (`>= 3` fills) or compact single-line execution strip otherwise. */
function TradeMiniChart({ trade }: { trade: AnyTrade }) {
  const W = 420;
  const H = 84;
  const padX = 14;
  const padY = 14;
  const win = trade.pnl >= 0;
  const tone = win ? 'var(--good)' : 'var(--red-ink)';
  const gradId = useId();
  const duration = formatHoldDuration(trade.opened, trade.closed);

  if (trade.perp) {
    const p = trade.perp;
    const sorted = [...(p.fills ?? [])].sort((a, b) => a.time - b.time);
    const hasPath = sorted.length >= 3;

    if (!hasPath) {
      return (
        <div className={s.subTradeStrip}>
          <span>{p.exit != null ? `$${fmtPx(p.entry)}` : `Entry $${fmtPx(p.entry)}`}</span>
          {p.exit != null && (
            <>
              <span aria-hidden="true">→</span>
              <span>${fmtPx(p.exit)}</span>
            </>
          )}
          {duration && <span>· {duration}</span>}
        </div>
      );
    }

    const pts = sorted.map(f => f.px);
    const min = Math.min(...pts, p.entry);
    const max = Math.max(...pts, p.entry);
    const span = Math.max(max - min, p.entry * 0.005 || 1);
    const xOf = (i: number) => padX + (i / (pts.length - 1)) * (W - padX * 2);
    const yOf = (v: number) => H - padY - ((v - min) / span) * (H - padY * 2);
    const line = pts.map((v, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`).join(' ');
    const area = `${line} L${xOf(pts.length - 1).toFixed(1)} ${H - 4} L${xOf(0).toFixed(1)} ${H - 4} Z`;
    const entryY = yOf(p.entry);

    return (
      <div className={s.subTradeChartWrap}>
        <svg viewBox={`0 0 ${W} ${H}`} className={s.subTradeChartSvg} role="img" aria-label={`${trade.name} execution chart`}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={tone} stopOpacity="0.2" />
              <stop offset="100%" stopColor={tone} stopOpacity="0" />
            </linearGradient>
          </defs>
          <line x1={padX} x2={W - padX} y1={entryY} y2={entryY} stroke="var(--line-strong)" strokeWidth={1} strokeDasharray="3 4" opacity={0.7} />
          <path d={area} fill={`url(#${gradId})`} />
          <path d={line} fill="none" stroke={tone} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={xOf(0)} cy={yOf(pts[0])} r={3} fill="var(--surface)" stroke="var(--ink-muted)" strokeWidth={1.75} />
          <circle cx={xOf(pts.length - 1)} cy={yOf(pts[pts.length - 1])} r={3.5} fill={tone} />
        </svg>
        <div className={s.subTradeChartMeta}>
          <span>
            {p.exit != null ? `$${fmtPx(p.entry)} → $${fmtPx(p.exit)}` : `Entry $${fmtPx(p.entry)}`}
          </span>
          {duration && <span>· {duration}</span>}
        </div>
      </div>
    );
  }

  if (trade.manual) {
    const m = trade.manual;
    return (
      <div className={s.subTradeStrip}>
        <span>{m.ex?.px != null ? fmtPx(m.px) : `Entry ${fmtPx(m.px)}`}</span>
        {m.ex?.px != null && (
          <>
            <span aria-hidden="true">→</span>
            <span>{fmtPx(m.ex.px)}</span>
          </>
        )}
        {m.tg && <span style={{ color: C.good }}>· TP {fmtPx(m.tg)}</span>}
        {m.sl && <span style={{ color: C.redInk }}>· SL {fmtPx(m.sl)}</span>}
        {duration && <span>· {duration}</span>}
      </div>
    );
  }

  return null;
}

/** Interactive cumulative P/L sparkline for a multi-trade session card (hover/scrub to inspect time & P/L). */
function SessionEquitySparkline({
  trades,
  dS,
  onSelectTrade,
}: {
  trades: readonly AnyTrade[];
  dS: (idr: number, signed?: boolean) => string;
  onSelectTrade?: (tradeKey: string) => void;
}) {
  const gradId = useId();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const { points, useUsd } = useMemo(() => buildSessionEquityPoints(trades), [trades]);
  if (points.length < 3) return null;

  const W = 600;
  const H = 56;
  const padY = 8;
  const finalPt = points[points.length - 1];
  const tone = finalPt.cumulative >= 0 ? 'var(--good)' : 'var(--red-ink)';
  const min = Math.min(...points.map(p => p.cumulative), 0);
  const max = Math.max(...points.map(p => p.cumulative), 0);
  const span = Math.max(max - min, 1e-6);

  const xPctOf = (i: number) => (i / (points.length - 1)) * 100;
  const yPctOf = (v: number) => ((H - padY - ((v - min) / span) * (H - padY * 2)) / H) * 100;
  const xSvgOf = (i: number) => (i / (points.length - 1)) * W;
  const ySvgOf = (v: number) => H - padY - ((v - min) / span) * (H - padY * 2);

  const zeroSvgY = ySvgOf(0);
  const zeroPctY = yPctOf(0);
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xSvgOf(i).toFixed(2)} ${ySvgOf(p.cumulative).toFixed(2)}`).join(' ');
  const area = `${line} L${W} ${zeroSvgY.toFixed(2)} L0 ${zeroSvgY.toFixed(2)} Z`;

  const fmtMetric = (val: number) => (useUsd ? usd(val, true) : dS(val, true));
  const activePt = hoverIdx != null && hoverIdx >= 1 && hoverIdx < points.length ? points[hoverIdx] : null;
  const firstTrade = points[1]?.trade;
  const lastTrade = finalPt.trade;

  const updateHover = (clientX: number, rect: DOMRect) => {
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const idx = Math.max(1, Math.min(points.length - 1, Math.round(ratio * (points.length - 1))));
    setHoverIdx(idx);
  };

  return (
    <div className={s.subSessionSparkWrap}>
      <div
        className={s.subSessionSparkPlot}
        role="img"
        aria-label="Session cumulative P/L curve — hover or tap to inspect trades"
        onPointerMove={e => updateHover(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerDown={e => updateHover(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => setHoverIdx(null)}
        onClick={() => {
          if (activePt?.trade && onSelectTrade) onSelectTrade(activePt.trade.key);
        }}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={s.subSessionSparkSvg}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={tone} stopOpacity="0.18" />
              <stop offset="100%" stopColor={tone} stopOpacity="0" />
            </linearGradient>
          </defs>
          <line
            x1={0}
            x2={W}
            y1={zeroSvgY}
            y2={zeroSvgY}
            stroke="var(--line-strong)"
            strokeWidth={1}
            strokeDasharray="3 4"
            vectorEffect="non-scaling-stroke"
            opacity={0.75}
          />
          <path d={area} fill={`url(#${gradId})`} />
          <path
            d={line}
            fill="none"
            stroke={tone}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>

        <span className={s.subSessionSparkDot} style={{ left: '0%', top: `${zeroPctY}%` }} aria-hidden="true" />
        <span
          className={s.subSessionSparkDot}
          style={{ left: '100%', top: `${yPctOf(finalPt.cumulative)}%`, background: tone }}
          aria-hidden="true"
        />

        {activePt && (
          <>
            <span
              className={s.subSessionSparkLine}
              style={{ left: `${xPctOf(activePt.index)}%` }}
              aria-hidden="true"
            />
            <span
              className={s.subSessionSparkActiveDot}
              style={{
                left: `${xPctOf(activePt.index)}%`,
                top: `${yPctOf(activePt.cumulative)}%`,
                background: activePt.cumulative >= 0 ? 'var(--good)' : 'var(--red-ink)',
              }}
              aria-hidden="true"
            />
          </>
        )}
      </div>

      <div className={s.subSessionSparkReadout}>
        {activePt?.trade ? (
          <>
            <span className={s.subSessionSparkMeta}>
              <span style={{ color: 'var(--ink)', fontWeight: 600 }}>#{activePt.index}</span>
              <span>{formatTradeWhen(activePt.trade, { compact: true })}</span>
              <span>
                {activePt.trade.name} {activePt.trade.side}
              </span>
              <strong style={{ color: plInk(activePt.delta), fontVariantNumeric: 'tabular-nums' }}>
                ({fmtMetric(activePt.delta)})
              </strong>
            </span>
            <span className={s.subSessionSparkTotal}>
              <span>Cumulative</span>
              <strong
                title={useUsd ? dS(activePt.cumulativeIdr, true) : undefined}
                style={{ color: plInk(activePt.cumulative), fontVariantNumeric: 'tabular-nums' }}
              >
                {fmtMetric(activePt.cumulative)}
              </strong>
            </span>
          </>
        ) : (
          <>
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>
              {firstTrade && lastTrade
                ? `${formatTradeWhen(firstTrade, { compact: true })} → ${formatTradeWhen(lastTrade, { compact: true })}`
                : 'Chronological equity curve'}
            </span>
            <span>Hover curve to inspect</span>
          </>
        )}
      </div>
    </div>
  );
}

/** Embedded live trade snapshot card (shared by WYSIWYG Editor and Reader). */
export const EmbeddedTradeCard = memo(function EmbeddedTradeCard({
  trade,
  dS,
  onManage,
  onRemove,
}: {
  trade: AnyTrade | undefined;
  dS: (idr: number, signed?: boolean) => string;
  onManage?: () => void;
  onRemove?: () => void;
}) {
  if (!trade) {
    return (
      <div className={s.subTradeMissing}>
        <span>Linked trade no longer found.</span>
        {onRemove && (
          <button type="button" className={s.textBtnSm} onClick={onRemove}>
            Remove
          </button>
        )}
      </div>
    );
  }
  const curYear = new Date().getFullYear();
  const includeYear = trade.opened.getFullYear() !== curYear || (!!trade.closed && trade.closed.getFullYear() !== curYear);
  const dateStr = formatTradeWhen(trade, { includeYear });
  const pnl = formatTradePnl(trade, dS);
  const tone = !trade.closed ? 'open' : trade.pnl > 0 ? 'pos' : trade.pnl < 0 ? 'neg' : 'flat';
  const detailParts: string[] = [];
  if (trade.perp) {
    if (trade.perp.maxNotional > 0) detailParts.push(`Size ${usd(trade.perp.maxNotional)}`);
    if (trade.perp.fees > 0) detailParts.push(`Fees ${usd(trade.perp.fees)}`);
    if (Math.abs(trade.perp.funding) >= 0.005) detailParts.push(`Funding ${usd(trade.perp.funding, true)}`);
  }
  const detailTitle = [pnl.secondary, ...detailParts].filter(Boolean).join(' · ');

  return (
    <div className={s.subTradeEmbed} data-tone={tone} contentEditable={false}>
      <div className={s.subTradeEmbedTop}>
        <span className={s.subTradeEmbedTitle}>
          <strong>{trade.name}</strong>
          <span className={s.subTradeSide} data-side={trade.side}>{trade.side}</span>
          <span className={s.subTradeDate}>{dateStr}</span>
        </span>
        <span className={s.subTradeEmbedRight}>
          <strong
            title={detailTitle || undefined}
            className={s.subTradePnl}
            style={{ color: trade.closed ? plInk(trade.pnl) : C.textMuted }}
          >
            {pnl.primary}
          </strong>
          {trade.ret != null && (
            <span className={s.subTradeRet} style={{ color: plInk(trade.ret) }}>
              {trade.ret >= 0 ? '+' : ''}
              {trade.ret.toFixed(1)}%
            </span>
          )}
          {(onManage || onRemove) && (
            <span className={s.subTradeActions}>
              {onManage && (
                <button type="button" className={s.textBtnSm} onClick={onManage}>
                  Manage
                </button>
              )}
              {onRemove && (
                <button type="button" className={s.iconBtnSm} aria-label="Remove trade card" title="Remove trade card" onClick={onRemove}>
                  <Icon d={IC.close} size={13} />
                </button>
              )}
            </span>
          )}
        </span>
      </div>
      {trade.perp || trade.chartUrl ? (
        <div style={{ marginTop: 8 }}>
          <TradeChartPreview
            compact
            perp={trade.perp}
            entryPrice={trade.perp?.entry ?? trade.manual?.px ?? null}
            exitPrice={trade.perp?.exit ?? trade.manual?.ex?.px ?? null}
            stopLoss={trade.sl ?? null}
            targetPrice={trade.tp ?? null}
            side={trade.side}
            tf={trade.tf}
            chartUrl={trade.chartUrl}
          />
        </div>
      ) : (
        <TradeMiniChart trade={trade} />
      )}
      {(trade.followed || trade.setup || trade.mistakes.length > 0) && (
        <div className={s.tradeTags} style={{ marginTop: 4 }}>
          {trade.followed && (
            <span className={s.tradeChip} style={{ background: FP_COLORS[trade.followed][0], color: FP_COLORS[trade.followed][1] }}>
              Plan: {trade.followed}
            </span>
          )}
          {trade.setup && <span className={s.tradeChip}>{trade.setup}</span>}
          {trade.mistakes.map(m => (
            <span key={m} className={s.tradeChip} style={{ background: C.redTint, color: C.redInk }}>
              {m}
            </span>
          ))}
        </div>
      )}
      {trade.lesson && <LessonContent text={trade.lesson} className={s.subTradeEmbedLesson} />}
    </div>
  );
});

/** Grouped Session Summary card with cumulative equity curve & collapsible per-trade details when 2+ trades are linked. */
export const GroupedLinkedTradesCard = memo(function GroupedLinkedTradesCard({
  tradeIds,
  tradesById,
  dS,
  defaultCollapsed = false,
  onManage,
  onRemoveTrade,
}: {
  tradeIds: string[];
  tradesById: Map<string, AnyTrade>;
  dS: (idr: number, signed?: boolean) => string;
  defaultCollapsed?: boolean;
  onManage?: () => void;
  onRemoveTrade?: (id: string) => void;
}) {
  const [listOpen, setListOpen] = useState(!defaultCollapsed);
  const [sortBy, setSortBy] = useState<'time' | 'pnl'>('time');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const entries = useMemo(
    () => tradeIds.map(id => ({ id, trade: tradesById.get(id) })),
    [tradeIds, tradesById],
  );
  const resolved = useMemo(
    () => entries.map(x => x.trade).filter((t): t is AnyTrade => !!t),
    [entries],
  );
  const summary = useMemo(() => summarizeLinkedTrades(resolved), [resolved]);
  const purePerp = summary.hasPerp && !summary.hasManual;

  const sortedEntries = useMemo(() => {
    const copy = [...entries];
    if (sortBy === 'pnl') {
      copy.sort((a, b) => {
        const av = Math.abs(purePerp ? (a.trade?.perp?.pnl ?? 0) : (a.trade?.pnl ?? 0));
        const bv = Math.abs(purePerp ? (b.trade?.perp?.pnl ?? 0) : (b.trade?.pnl ?? 0));
        return bv - av;
      });
    } else {
      copy.sort((a, b) => {
        const at = (a.trade?.closed ?? a.trade?.opened)?.getTime() ?? 0;
        const bt = (b.trade?.closed ?? b.trade?.opened)?.getTime() ?? 0;
        return at - bt;
      });
    }
    return copy;
  }, [entries, sortBy, purePerp]);

  const maxAbsMetric = useMemo(() => {
    let best = 0;
    for (const { trade } of entries) {
      if (!trade) continue;
      const val = Math.abs(purePerp && trade.perp ? trade.perp.pnl : trade.pnl);
      if (val > best) best = val;
    }
    return best;
  }, [entries, purePerp]);

  const allExpanded = entries.length > 0 && entries.every(e => expanded.has(e.id));

  const toggleOne = (id: string) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllDetails = () => {
    setExpanded(allExpanded ? new Set() : new Set(entries.map(e => e.id)));
  };

  const sideSummary = [
    summary.shortCount > 0 ? `${summary.shortCount} Short` : '',
    summary.longCount > 0 ? `${summary.longCount} Long` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const netLabel = purePerp ? usd(summary.netPnlUsd, true) : dS(summary.netPnl, true);
  const netHover = purePerp ? dS(summary.netPnl, true) : undefined;
  const feesLabel = purePerp ? usd(-Math.abs(summary.totalFeesUsd), true) : dS(-Math.abs(summary.totalFees), true);
  const fundingLabel = purePerp ? usd(summary.totalFundingUsd, true) : dS(summary.totalFunding, true);

  return (
    <section className={s.subSessionCard} aria-label="Linked trades session summary">
      <div className={s.subSessionHead}>
        <div className={s.subSessionHeadTop}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
            <strong style={{ fontSize: 15 }}>
              {tradeIds.length} linked {tradeIds.length === 1 ? 'trade' : 'trades'}
            </strong>
            {resolved.length > 0 && <span className={s.tradeChip}>{summary.sourceLabel}</span>}
            {sideSummary && <span className={s.caption}>{sideSummary}</span>}
          </div>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginLeft: 'auto', flex: 'none' }}>
            <button
              type="button"
              className={s.btnOutlineSm}
              aria-expanded={listOpen}
              onClick={() => setListOpen(v => !v)}
            >
              <span>{listOpen ? 'Hide' : `Show (${tradeIds.length})`}</span>
              <Icon d={IC.chevDown} size={13} style={{ transform: listOpen ? 'rotate(180deg)' : 'none' }} />
            </button>
            {onManage && (
              <button type="button" className={s.textBtnSm} onClick={onManage}>
                Manage
              </button>
            )}
          </span>
        </div>
        {resolved.length > 0 && (
          <div className={s.subSessionMetrics}>
            <div className={s.subSessionMetric}>
              <span className={s.subSessionMetricLbl}>Net P/L</span>
              <strong
                title={netHover}
                className={s.subSessionMetricPrimary}
                style={{ color: plInk(summary.netPnl) }}
              >
                {netLabel}
              </strong>
            </div>
            {summary.closedCount > 0 && (
              <div className={s.subSessionMetric}>
                <span className={s.subSessionMetricLbl}>Win rate</span>
                <span className={s.subSessionMetricVal}>
                  <strong>{Math.round(summary.winRate ?? 0)}%</strong>{' '}
                  <span style={{ color: C.textMuted }}>
                    ({summary.wins}W/{summary.losses}L)
                  </span>
                </span>
              </div>
            )}
            {summary.openCount > 0 && (
              <div className={s.subSessionMetric}>
                <span className={s.subSessionMetricLbl}>Open</span>
                <strong className={s.subSessionMetricVal}>{summary.openCount}</strong>
              </div>
            )}
            {summary.totalFees !== 0 && (
              <div className={s.subSessionMetric}>
                <span className={s.subSessionMetricLbl}>Fees</span>
                <strong className={s.subSessionMetricVal}>{feesLabel}</strong>
              </div>
            )}
            {summary.totalFunding !== 0 && (
              <div className={s.subSessionMetric}>
                <span className={s.subSessionMetricLbl}>Funding</span>
                <strong className={s.subSessionMetricVal}>{fundingLabel}</strong>
              </div>
            )}
          </div>
        )}
      </div>

      {resolved.length > 0 && (
        <SessionEquitySparkline
          trades={resolved}
          dS={dS}
          onSelectTrade={tradeKey => {
            setListOpen(true);
            setSortBy('time');
            setExpanded(prev => new Set(prev).add(tradeKey));
          }}
        />
      )}

      {listOpen && (
        <>
          <div className={s.subSessionListBar}>
            <div className={s.sxMiniSeg} role="group" aria-label="Sort session trades">
              <button type="button" aria-pressed={sortBy === 'time'} onClick={() => setSortBy('time')}>
                Time
              </button>
              <button type="button" aria-pressed={sortBy === 'pnl'} onClick={() => setSortBy('pnl')}>
                Largest P/L
              </button>
            </div>
            <button type="button" className={s.textBtnSm} onClick={toggleAllDetails}>
              {allExpanded ? 'Collapse details' : 'Expand details'}
            </button>
          </div>

          <div className={s.subSessionList}>
            {sortedEntries.map(({ id, trade }) => {
              const isOpen = expanded.has(id);
              if (!trade) {
                return (
                  <div key={id} className={s.subTradeMissing}>
                    <span>Linked trade ({id}) no longer found.</span>
                    {onRemoveTrade && (
                      <button type="button" className={s.textBtnSm} onClick={() => onRemoveTrade(id)}>
                        Remove
                      </button>
                    )}
                  </div>
                );
              }
              const whenLabel = formatTradeWhen(trade);
              const duration = formatHoldDuration(trade.opened, trade.closed);
              const pnl = formatTradePnl(trade, dS);
              const dotColor = trade.manual ? MK_COLOR[trade.manual.mk] : 'var(--category-3)';
              const metricAbs = Math.abs(purePerp && trade.perp ? trade.perp.pnl : trade.pnl);
              const barPct = maxAbsMetric > 0 && trade.closed ? Math.max(4, Math.round((metricAbs / maxAbsMetric) * 100)) : 0;

              return (
                <div key={id} className={s.subSessionItem}>
                  <div className={s.subSessionRowWrap}>
                    {barPct > 0 && (
                      <span
                        aria-hidden="true"
                        className={s.subSessionBar}
                        data-tone={trade.pnl >= 0 ? 'good' : 'bad'}
                        style={{ width: `${barPct}%` }}
                      />
                    )}
                    <button
                      type="button"
                      className={s.subSessionRow}
                      aria-expanded={isOpen}
                      onClick={() => toggleOne(id)}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
                        <Dot color={dotColor} size={8} />
                        <strong>{trade.name}</strong>
                        <span className={s.subSidePill} data-side={trade.side}>{trade.side}</span>
                        <span className={s.caption} style={{ fontVariantNumeric: 'tabular-nums' }}>{whenLabel}</span>
                        {duration && <span className={s.caption}>· {duration}</span>}
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginLeft: 'auto', flex: 'none' }}>
                        <strong
                          title={pnl.secondary}
                          style={{ color: trade.closed ? plInk(trade.pnl) : C.textMuted, fontVariantNumeric: 'tabular-nums', fontSize: 13.5 }}
                        >
                          {pnl.primary}
                        </strong>
                        <Icon d={IC.chevDown} size={14} color={C.textMuted} style={{ transform: isOpen ? 'rotate(180deg)' : 'none' }} />
                      </span>
                    </button>
                    {onRemoveTrade && (
                      <button
                        type="button"
                        className={s.subSessionUnlink}
                        aria-label={`Unlink ${trade.name} ${trade.side}`}
                        title="Unlink trade"
                        onClick={() => onRemoveTrade(id)}
                      >
                        <Icon d={IC.close} size={13} />
                      </button>
                    )}
                  </div>
                  {isOpen && (
                    <div className={s.subSessionDetail}>
                      <EmbeddedTradeCard trade={trade} dS={dS} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
});

/** Renders a journal entry's Markdown body in Substack editorial style (shared by Reader and Editor preview). */
export const JournalArticleBody = memo(function JournalArticleBody({
  body,
  tradesById,
  dS,
  onZoom,
  onManageTrades,
}: {
  body: string;
  tradesById: Map<string, AnyTrade>;
  dS: (idr: number, signed?: boolean) => string;
  onZoom?: (url: string, caption: string) => void;
  onManageTrades?: () => void;
}) {
  const blocks = useMemo(() => parseJournalBlocks(body), [body]);
  if (!blocks.length) return <p className={s.subEmptyBody}>Nothing written yet.</p>;

  // Only trades pinned at the very top group into the session summary card;
  // inline trades placed anywhere below stay standalone cards in place.
  let firstNonTradeIdx = blocks.findIndex(b => b.type !== 'trade');
  if (firstNonTradeIdx < 0) firstNonTradeIdx = blocks.length;
  const leadingTradeIds = blocks
    .slice(0, firstNonTradeIdx)
    .filter((b): b is Extract<typeof b, { type: 'trade' }> => b.type === 'trade')
    .map(b => b.tradeId);
  const useGroupedTop = leadingTradeIds.length > 1;

  return (
    <div className={s.subBody}>
      {useGroupedTop && (
        <GroupedLinkedTradesCard
          tradeIds={leadingTradeIds}
          tradesById={tradesById}
          dS={dS}
          defaultCollapsed={leadingTradeIds.length > 4}
          onManage={onManageTrades}
        />
      )}
      {blocks.map((b, idx) => {
        if (b.type === 'trade' && useGroupedTop && idx < firstNonTradeIdx) {
          return null;
        }
        if (b.type === 'h1') return <h2 key={idx} className={s.subH2}>{renderInline(b.text)}</h2>;
        if (b.type === 'h2') return <h2 key={idx} className={s.subH2}>{renderInline(b.text)}</h2>;
        if (b.type === 'h3') return <h3 key={idx} className={s.subH3}>{renderInline(b.text)}</h3>;
        if (b.type === 'hr') return <hr key={idx} className={s.subHr} />;
        if (b.type === 'quote')
          return (
            <blockquote key={idx} className={s.subQuote}>
              {b.text.split('\n').map((line, li) => (
                <p key={li} style={{ margin: li ? '6px 0 0' : 0 }}>
                  {renderInline(line)}
                </p>
              ))}
            </blockquote>
          );
        if (b.type === 'list' || b.type === 'ol')
          return renderJournalList(b.type, b.tree ?? b.items.map(text => ({ text })), String(idx));
        if (b.type === 'trade')
          return <EmbeddedTradeCard key={idx} trade={tradesById.get(b.tradeId)} dS={dS} onManage={onManageTrades} />;
        if (b.type === 'image')
          return (
            <figure key={idx} className={s.subFigure}>
              <JournalImage
                src={b.src}
                storagePath={b.storagePath}
                alt={b.caption || 'Journal image'}
                className={s.subFigureImg}
                onClick={onZoom ? url => onZoom(url, b.caption) : undefined}
              />
              {b.caption && <figcaption className={s.subCaption}>{b.caption}</figcaption>}
            </figure>
          );
        return (
          <p key={idx} className={s.subP}>
            {b.text.split('\n').map((line, li) => (
              <span key={li}>
                {li > 0 && <br />}
                {renderInline(line)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
});

/** Full Substack-style Article Reader with cover image, multi-trade linking, lightbox zoom, and bottom Comments/Reflections thread. */
export function JournalReader({
  entry,
  allTrades = [],
  tradesById,
  dS,
  onBack,
  onEdit,
  onDelete,
  onUpdateEntry,
  onCommentCountChange,
}: {
  entry: JournalEntry;
  allTrades?: AnyTrade[];
  tradesById: Map<string, AnyTrade>;
  dS: (idr: number, signed?: boolean) => string;
  onBack: () => void;
  onEdit: () => void;
  onDelete: () => Promise<void>;
  onUpdateEntry?: (updated: JournalEntry) => void;
  onCommentCountChange: (entryId: string, count: number) => void;
}) {
  const [comments, setComments] = useState<JournalComment[]>([]);
  const [loadingComments, setLoadingComments] = useState(true);
  const [newBody, setNewBody] = useState('');
  const [newKind, setNewKind] = useState<CommentKind>('note');
  const [submitting, setSubmitting] = useState(false);
  const [commentErr, setCommentErr] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [editKind, setEditKind] = useState<CommentKind>('note');
  const [confirmDel, setConfirmDel] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFallback, setCopyFallback] = useState<string | null>(null);
  const [zoom, setZoom] = useState<{ url: string; caption: string } | null>(null);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [savingLinks, setSavingLinks] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const linkedIds = useMemo(() => extractLinkedTradeIds(entry.body), [entry.body]);

  useEffect(() => {
    let alive = true;
    setLoadingComments(true);
    listJournalComments(entry.id)
      .then(list => {
        if (!alive) return;
        setComments(list);
        onCommentCountChange(entry.id, list.length);
      })
      .catch(e => {
        if (alive) setCommentErr(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (alive) setLoadingComments(false);
      });
    return () => {
      alive = false;
    };
  }, [entry.id]);

  const copyMarkdown = async () => {
    const md = [
      `# ${entry.title || 'Untitled'}`,
      ...(entry.subtitle ? [`*${entry.subtitle}*`] : []),
      '',
      entry.body,
      ...(comments.length
        ? ['', '---', '## Reflections', ...comments.map(c => `- (${fmtDate(c.createdAt)}${c.kind === 'hindsight' ? ' · Hindsight' : ''}) ${c.body}`)]
        : []),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopyFallback(md);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBody.trim() || submitting) return;
    setSubmitting(true);
    setCommentErr('');
    try {
      const added = await addJournalComment(entry.id, newBody, newKind);
      const next = [...comments, added];
      setComments(next);
      onCommentCountChange(entry.id, next.length);
      setNewBody('');
      setNewKind('note');
    } catch (err) {
      setCommentErr(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async (id: string) => {
    if (!editBody.trim()) return;
    setCommentErr('');
    try {
      const updated = await updateJournalComment(id, editBody, editKind);
      setComments(prev => prev.map(c => (c.id === id ? updated : c)));
      setEditingId(null);
    } catch (err) {
      setCommentErr(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteComment = async (id: string) => {
    setCommentErr('');
    try {
      await deleteJournalComment(id);
      const next = comments.filter(c => c.id !== id);
      setComments(next);
      onCommentCountChange(entry.id, next.length);
    } catch (err) {
      setCommentErr(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const mins = readingTimeMinutes(entry.body);
  const coverStorage =
    entry.coverPath && !entry.coverPath.startsWith('data:') && !entry.coverPath.startsWith('http')
      ? entry.coverPath
      : undefined;

  const canManageTrades = !!onUpdateEntry && allTrades.length > 0;

  const readerOverlay = (
    <div className={s.subFullScreen} role="dialog" aria-modal="true" aria-label={entry.title || 'Journal entry'}>
      <header className={s.subFsBar}>
        <div className={s.subReaderBarInner}>
          <button type="button" className={s.subFsBackBtn} onClick={onBack}>
            <Icon d={IC.chevLeft} size={17} /> <span>Back</span>
          </button>
          <div className={s.subFsBarRight}>
            {canManageTrades && linkedIds.length === 0 && (
              <button type="button" className={s.textBtnSm} onClick={() => setLinkModalOpen(true)}>
                <Icon d={IC.link} size={13} /> Link trades
              </button>
            )}
            <button type="button" className={s.textBtnSm} onClick={copyMarkdown}>
              <Icon d={IC.copy} size={13} /> {copied ? 'Copied' : 'Copy'}
            </button>
            {entry.status === 'draft' && onUpdateEntry && (
              <button
                type="button"
                className={s.btnOutlineSm}
                disabled={publishing}
                onClick={async () => {
                  setPublishing(true);
                  try {
                    const saved = await saveJournalEntry({ ...entry, status: 'published' });
                    onUpdateEntry(saved);
                  } finally {
                    setPublishing(false);
                  }
                }}
              >
                {publishing ? 'Publishing…' : 'Publish'}
              </button>
            )}
            <button type="button" className={s.btnPrimarySm} onClick={onEdit}>
              <Icon d={IC.edit} size={13} /> Edit
            </button>
            {!confirmDel ? (
              <button type="button" className={s.iconBtnSm} aria-label="Delete entry" title="Delete entry" onClick={() => setConfirmDel(true)}>
                <Icon d={IC.trash} size={15} />
              </button>
            ) : (
              <span className={s.subConfirmDel}>
                <button
                  type="button"
                  className={s.btnDangerSm}
                  disabled={deleting}
                  onClick={async () => {
                    setDeleting(true);
                    await onDelete();
                  }}
                >
                  {deleting ? 'Deleting…' : 'Delete'}
                </button>
                <button type="button" className={s.subFsPillBtn} onClick={() => setConfirmDel(false)}>
                  Cancel
                </button>
              </span>
            )}
          </div>
        </div>
      </header>

      <div className={s.subFsScroll}>
        <div className={s.subFsInner}>
          <article className={s.subFsArticle}>
        <header className={s.subArticleHead}>
          <h1 className={s.subTitle}>{entry.title || 'Untitled entry'}</h1>
          {entry.subtitle && <p className={s.subSubtitle}>{entry.subtitle}</p>}
          <div className={s.subMetaRow}>
            {entry.status === 'draft' && <span className={s.subDraftBadge}>Draft</span>}
            <span>{fmtDate(entry.createdAt)}</span>
            <span aria-hidden="true">·</span>
            <span>{mins} min read</span>
            {entry.account && entry.account !== 'all' && SOURCE_NAME[entry.account as keyof typeof SOURCE_NAME] && (
              <>
                <span aria-hidden="true">·</span>
                <span>{SOURCE_NAME[entry.account as keyof typeof SOURCE_NAME]}</span>
              </>
            )}
          </div>
          {entry.tags.length > 0 && (
            <div className={s.subTagRow}>
              {entry.tags.map(t => (
                <span key={t} className={s.subTag}>
                  {t}
                </span>
              ))}
            </div>
          )}
        </header>

        {entry.coverPath && (
          <div className={s.subCoverWrap}>
            <JournalImage
              src={entry.coverPath}
              storagePath={coverStorage}
              alt={entry.title || 'Cover image'}
              className={s.subCoverImg}
              onClick={url => setZoom({ url, caption: entry.title })}
            />
          </div>
        )}

        <JournalArticleBody
          body={entry.body}
          tradesById={tradesById}
          dS={dS}
          onZoom={(url, caption) => setZoom({ url, caption })}
          onManageTrades={canManageTrades ? () => setLinkModalOpen(true) : undefined}
        />
      </article>

      {/* Substack-style Comments & Hindsight Reflections */}
      <section className={s.subComments} aria-label="Comments and reflections">
        <div className={s.subCommentsHead}>
          <Icon d={IC.message} size={17} color={C.textMuted} />
          <h2 className={s.h2} style={{ margin: 0 }}>
            Reflections {comments.length > 0 && <span className={s.caption}>({comments.length})</span>}
          </h2>
        </div>
        <p className={s.caption} style={{ margin: '2px 0 14px' }}>
          Add follow-up thoughts or hindsight takeaways days later without rewriting your original post.
        </p>

        {commentErr && (
          <p className={s.caption} style={{ color: C.redInk, marginBottom: 10 }}>
            {commentErr}
          </p>
        )}

        {loadingComments ? (
          <ReflectionsSkeleton />
        ) : comments.length > 0 ? (
          <div className={`${s.subCommentList} ${s.fadeReveal}`}>
            {comments.map(c => (
              <div key={c.id} className={s.subCommentItem} data-kind={c.kind}>
                {editingId === c.id ? (
                  <div className={s.subCommentEdit}>
                    <textarea
                      className={s.subCommentInput}
                      rows={3}
                      value={editBody}
                      onChange={e => setEditBody(e.target.value)}
                    />
                    <div className={s.subCommentFormBar}>
                      <div className={s.sxMiniSeg} role="group" aria-label="Reflection type">
                        <button type="button" aria-pressed={editKind === 'note'} onClick={() => setEditKind('note')}>
                          Note
                        </button>
                        <button type="button" aria-pressed={editKind === 'hindsight'} onClick={() => setEditKind('hindsight')}>
                          Hindsight
                        </button>
                      </div>
                      <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 8 }}>
                        <button type="button" className={s.textBtnSm} onClick={() => setEditingId(null)}>
                          Cancel
                        </button>
                        <button type="button" className={s.btnPrimarySm} onClick={() => handleSaveEdit(c.id)}>
                          Save
                        </button>
                      </span>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className={s.subCommentMeta}>
                      {c.kind === 'hindsight' && <span className={s.subHindsightBadge}>Hindsight takeaway</span>}
                      <span className={s.caption}>{fmtDateTime(c.createdAt)}</span>
                      <span className={s.subCommentActions}>
                        <button
                          type="button"
                          className={s.textBtnSm}
                          onClick={() => {
                            setEditingId(c.id);
                            setEditBody(c.body);
                            setEditKind(c.kind);
                          }}
                        >
                          Edit
                        </button>
                        <button type="button" className={s.textBtnSm} onClick={() => handleDeleteComment(c.id)}>
                          Delete
                        </button>
                      </span>
                    </div>
                    <p className={s.subCommentBody}>{c.body}</p>
                  </>
                )}
              </div>
            ))}
          </div>
        ) : null}

        <form className={s.subCommentForm} onSubmit={handleAddComment}>
          <textarea
            className={s.subCommentInput}
            rows={3}
            value={newBody}
            onChange={e => setNewBody(e.target.value)}
            placeholder="Write a follow-up comment or hindsight note…"
          />
          <div className={s.subCommentFormBar}>
            <div className={s.sxMiniSeg} role="group" aria-label="Reflection type">
              <button type="button" aria-pressed={newKind === 'note'} onClick={() => setNewKind('note')}>
                Note
              </button>
              <button type="button" aria-pressed={newKind === 'hindsight'} onClick={() => setNewKind('hindsight')}>
                Hindsight
              </button>
            </div>
            <button type="submit" className={s.btnPrimarySm} style={{ marginLeft: 'auto' }} disabled={!newBody.trim() || submitting}>
              {submitting ? 'Posting…' : 'Add reflection'}
            </button>
          </div>
        </form>
      </section>
        </div>
      </div>

      {zoom && (
        <div className={s.subLightbox} role="dialog" aria-modal="true" onClick={() => setZoom(null)}>
          <button type="button" className={s.subLightboxClose} aria-label="Close image" onClick={() => setZoom(null)}>
            <Icon d={IC.close} size={20} />
          </button>
          <img src={zoom.url} alt={zoom.caption || 'Zoomed image'} onClick={e => e.stopPropagation()} />
          {zoom.caption && <span className={s.subLightboxCap}>{zoom.caption}</span>}
        </div>
      )}
      {linkModalOpen && onUpdateEntry && (
        <TradeLinkPicker
          modal
          trades={allTrades}
          linkedIds={linkedIds}
          dS={dS}
          saving={savingLinks}
          onApply={async nextIds => {
            setSavingLinks(true);
            try {
              const nextBody = syncTradesInBody(entry.body, nextIds);
              const saved = await saveJournalEntry({ ...entry, body: nextBody });
              onUpdateEntry(saved);
              setLinkModalOpen(false);
            } finally {
              setSavingLinks(false);
            }
          }}
          onClose={() => setLinkModalOpen(false)}
        />
      )}
      {copyFallback !== null && (
        <Modal title="Copy entry" onClose={() => setCopyFallback(null)} width={520}>
          <textarea
            className={s.input}
            readOnly
            rows={10}
            value={copyFallback}
            aria-label="Entry markdown"
            onFocus={e => e.currentTarget.select()}
            style={{ width: '100%', fontSize: 13, lineHeight: 1.5 }}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" className={s.btnPrimary} onClick={() => setCopyFallback(null)}>
              Done
            </button>
          </div>
        </Modal>
      )}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(readerOverlay, document.body) : readerOverlay;
}

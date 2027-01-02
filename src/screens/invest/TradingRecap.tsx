import { useEffect, useMemo, useRef, useState } from 'react';
import s from '../../styles/ui.module.css';
import { IC, Icon } from '../../components/Icon';
import { Select } from '../../components/Select';
import { dayMonth, fmtPct } from '../../lib/format';
import type { JournalEntry } from '../../lib/journal';
import { useIsPhone } from '../../lib/media';
import { TIMEFRAMES, usd, type PerpNote } from '../../lib/perps';
import { C, plInk } from '../../lib/tokens';
import { nat, type Trade } from './model';
import { px, type Perps } from './Perps';
import { calcPositionSize, exportRecapCsv, type ManualTradeMeta, type RecapRow, type RecapSummary } from './recap';
import { ReviewFields, useAutosave } from './ReviewFields';
import { TradeChartPreview } from './TradeChartPreview';
import { perpDraft, perpNoteOf, type AnyTrade, type Source } from './trades';

const RISK_PRESETS = [0.25, 0.5, 1];

const fmtNum = (v: number) =>
  v >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : v >= 1 ? v.toFixed(4).replace(/\.?0+$/, '') : v.toPrecision(4);

const fmtSignedPct = (v: number | null) =>
  v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;

const fmtRVal = (v: number | null) =>
  v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`;

/**
 * Compact performance recap & Next Trade Risk Helper bar sitting at the top of Invest → Trades.
 */
export function RecapHeaderCard({
  source,
  summary,
  autoBaseline,
  onSetInitialCapital,
  onChangeRiskPct,
  fmtMoney,
  reviewCount = 0,
  onOpenReview,
}: {
  source: Source;
  summary: RecapSummary;
  /** Auto-detected initial capital baseline (e.g. Hyperliquid net deposits or stock cost basis). */
  autoBaseline: number;
  onSetInitialCapital?: (v: number | undefined) => void;
  onChangeRiskPct: (pct: number) => void;
  fmtMoney: (v: number, signed?: boolean) => string;
  reviewCount?: number;
  onOpenReview?: () => void;
}) {
  const phone = useIsPhone();
  const [expanded, setExpanded] = useState(false);
  const [editingInit, setEditingInit] = useState(false);
  const [initInput, setInitInput] = useState('');
  const [customRisk, setCustomRisk] = useState('');
  const [editingRisk, setEditingRisk] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);
  const [calcEntry, setCalcEntry] = useState('');
  const [calcSl, setCalcSl] = useState('');
  const [copiedSize, setCopiedSize] = useState(false);

  const entryNum = parseFloat(calcEntry.replace(/[^\d.]/g, ''));
  const slNum = parseFloat(calcSl.replace(/[^\d.]/g, ''));
  const sized = calcPositionSize(summary.nextRiskValue, entryNum, slNum);

  const commitInitial = () => {
    const val = parseFloat(initInput.replace(/[^\d.]/g, ''));
    if (Number.isFinite(val) && val > 0 && onSetInitialCapital) onSetInitialCapital(val);
    setEditingInit(false);
  };

  const commitCustomRisk = () => {
    const val = parseFloat(customRisk.replace(/[^\d.]/g, ''));
    if (Number.isFinite(val) && val > 0 && val <= 25) onChangeRiskPct(Math.round(val * 100) / 100);
    setEditingRisk(false);
    setCustomRisk('');
  };

  return (
    <section className={`${s.rcCard}${phone ? ' ' + s.rcCardMobile : ''}`} aria-label="Trading recap">
      {phone && (
        <div className={s.rcMobStrip}>
          <div className={s.rcMobTop}>
            <div className={s.rcMobStats}>
              <div className={s.rcMobStat}>
                <span className={s.rcMobStatLbl}>Portfolio</span>
                <span className={s.rcMobStatVal}>
                  {fmtMoney(summary.currentValue)}
                  {summary.returnPct != null && (
                    <span className={s.rcKpiDelta} style={{ color: plInk(summary.returnPct) }}>
                      {fmtPct(summary.returnPct)}
                    </span>
                  )}
                </span>
              </div>
              <div className={s.rcMobStat}>
                <span className={s.rcMobStatLbl}>Net P/L</span>
                <span className={s.rcMobStatVal} style={{ color: plInk(summary.totalPnl) }}>
                  {fmtMoney(summary.totalPnl, true)}
                </span>
              </div>
            </div>
            <div className={s.rcMobActions}>
              {reviewCount > 0 && onOpenReview && (
                <button type="button" className={s.txMobileSortBtn} onClick={onOpenReview}>
                  Review {reviewCount}
                </button>
              )}
              <button
                type="button"
                className={s.rcMobToggle}
                aria-expanded={expanded}
                onClick={() => setExpanded(v => !v)}
              >
                <span>Stats</span>
                <Icon
                  d={IC.chevDown}
                  size={14}
                  color={C.textMuted}
                  style={{ transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform 0.16s ease' }}
                />
              </button>
            </div>
          </div>
          <div className={s.rcMobMeta}>
            <span>
              <span className={s.rcWin}>{summary.wins}W</span>{' '}
              <span className={s.rcLoss}>{summary.losses}L</span>{' '}
              <span className={s.rcBe}>{summary.breakeven}BE</span>
            </span>
            {summary.winRate != null && <span>{summary.winRate.toFixed(0)}% win</span>}
            <span>
              Risk {summary.nextRiskPct}%
              {summary.nextRiskValue > 0 ? ` (${fmtMoney(summary.nextRiskValue)})` : ''}
            </span>
          </div>
        </div>
      )}
      {(!phone || expanded) && (
        <>
          <div className={s.rcKpiGrid}>
        <div className={s.rcKpiCell}>
          <span className={s.rcKpiLabel}>Portfolio</span>
          <span className={s.rcKpiValue}>
            {fmtMoney(summary.currentValue)}
            {summary.returnPct != null && (
              <span className={s.rcKpiDelta} style={{ color: plInk(summary.returnPct) }}>
                {fmtPct(summary.returnPct)}
              </span>
            )}
          </span>
          {editingInit && onSetInitialCapital ? (
            <span className={s.rcInlineEdit}>
              <input
                className={s.rcMiniInput}
                inputMode="decimal"
                value={initInput}
                onChange={e => setInitInput(e.target.value)}
                placeholder={String(Math.round(summary.initialCapital))}
                aria-label="Initial investment"
                autoFocus
                onKeyDown={e => {
                  if (e.key === 'Enter') commitInitial();
                  else if (e.key === 'Escape') setEditingInit(false);
                }}
              />
              <button type="button" className={s.textBtnSm} style={{ padding: 0 }} onClick={commitInitial}>
                Save
              </button>
              {autoBaseline > 0 && (
                <button
                  type="button"
                  className={s.textBtnSm}
                  style={{ padding: 0, color: C.textMuted }}
                  onClick={() => {
                    onSetInitialCapital(undefined);
                    setEditingInit(false);
                  }}
                >
                  Auto
                </button>
              )}
            </span>
          ) : (
            <button
              type="button"
              className={s.rcSubBtn}
              disabled={!onSetInitialCapital}
              onClick={() => {
                setInitInput(summary.initialCapital > 0 ? String(Math.round(summary.initialCapital * 100) / 100) : '');
                setEditingInit(true);
              }}
              title={onSetInitialCapital ? 'Edit starting capital baseline' : undefined}
            >
              From {summary.initialCapital > 0 ? fmtMoney(summary.initialCapital) : '—'}
            </button>
          )}
        </div>

        <div className={s.rcKpiCell}>
          <span className={s.rcKpiLabel}>Net P/L</span>
          <span className={s.rcKpiValue} style={{ color: plInk(summary.totalPnl) }}>
            {fmtMoney(summary.totalPnl, true)}
          </span>
          <span className={s.rcKpiSub}>
            {summary.closedTrades} closed{summary.openTrades > 0 ? `, ${summary.openTrades} open` : ''}
          </span>
        </div>

        <div className={s.rcKpiCell}>
          <span className={s.rcKpiLabel}>Record</span>
          <span className={s.rcRecordRow}>
            <span className={s.rcWin}>{summary.wins}W</span>
            <span className={s.rcLoss}>{summary.losses}L</span>
            <span className={s.rcBe}>{summary.breakeven}BE</span>
          </span>
          <span className={s.rcKpiSub}>{summary.totalTrades} total</span>
        </div>

        <div className={s.rcKpiCell}>
          <span className={s.rcKpiLabel}>Win rate</span>
          <span className={s.rcKpiValue}>{summary.winRate != null ? `${summary.winRate.toFixed(1)}%` : '—'}</span>
          <span className={s.rcKpiSub}>{source === 'perp' ? 'Perps' : 'Stocks & crypto'}</span>
        </div>

        <div className={s.rcKpiCell}>
          <span className={s.rcKpiLabel}>Avg trade</span>
          <span className={s.rcKpiValue} style={{ color: summary.avgPnl != null ? plInk(summary.avgPnl) : C.textMuted }}>
            {summary.avgPnl != null ? fmtMoney(summary.avgPnl, true) : '—'}
          </span>
          <span className={s.rcKpiSub}>
            {summary.avgR != null ? `${fmtRVal(summary.avgR)} avg (${summary.rCount})` : 'Add SL for avg R'}
          </span>
        </div>
      </div>

      <div className={s.rcRiskBar}>
        <div className={s.rcRiskLeft}>
          <span className={s.rcRiskTitle}>Next trade risk</span>
          <div className={s.rcRiskPills} role="group" aria-label="Risk percentage per trade">
            {RISK_PRESETS.map(p => (
              <button
                key={p}
                type="button"
                className={s.rcRiskPill}
                aria-pressed={Math.abs(summary.nextRiskPct - p) < 0.005}
                onClick={() => onChangeRiskPct(p)}
              >
                {p.toFixed(2)}%
              </button>
            ))}
            {editingRisk ? (
              <input
                className={s.rcMiniInput}
                inputMode="decimal"
                value={customRisk}
                onChange={e => setCustomRisk(e.target.value)}
                placeholder="%"
                aria-label="Custom risk percentage"
                style={{ width: 54 }}
                autoFocus
                onKeyDown={e => {
                  if (e.key === 'Enter') commitCustomRisk();
                  else if (e.key === 'Escape') setEditingRisk(false);
                }}
                onBlur={commitCustomRisk}
              />
            ) : (
              <button
                type="button"
                className={s.rcRiskPill}
                aria-pressed={!RISK_PRESETS.some(p => Math.abs(summary.nextRiskPct - p) < 0.005)}
                onClick={() => {
                  setCustomRisk(String(summary.nextRiskPct));
                  setEditingRisk(true);
                }}
              >
                {RISK_PRESETS.some(p => Math.abs(summary.nextRiskPct - p) < 0.005) ? 'Custom' : `${summary.nextRiskPct}%`}
              </button>
            )}
          </div>
          <strong className={s.rcRiskAmt}>{summary.nextRiskValue > 0 ? fmtMoney(summary.nextRiskValue) : '—'}</strong>
        </div>

        <button
          type="button"
          className={s.btnOutlineSm}
          aria-expanded={calcOpen}
          onClick={() => setCalcOpen(v => !v)}
        >
          {calcOpen ? 'Hide sizer' : 'Size calc'}
        </button>
      </div>

      {calcOpen && (
        <div className={s.rcCalcBar}>
          <label className={s.rcCalcField}>
            <span>Entry</span>
            <input
              className={s.rcFieldInput}
              inputMode="decimal"
              value={calcEntry}
              onChange={e => setCalcEntry(e.target.value)}
              placeholder="e.g. 95000"
            />
          </label>
          <label className={s.rcCalcField}>
            <span>Stop loss</span>
            <input
              className={s.rcFieldInput}
              inputMode="decimal"
              value={calcSl}
              onChange={e => setCalcSl(e.target.value)}
              placeholder="e.g. 93800"
            />
          </label>
          <div className={s.rcCalcOut}>
            {sized ? (
              <>
                <span className={s.rcCalcResult}>
                  Size <strong>{fmtNum(sized.size)}</strong>
                </span>
                <span className={s.rcCalcMeta}>
                  Notional {fmtMoney(sized.notional)} ({sized.stopPct.toFixed(2)}% stop)
                </span>
                <button
                  type="button"
                  className={s.textBtnSm}
                  style={{ padding: 0 }}
                  onClick={() => {
                    void navigator.clipboard?.writeText(fmtNum(sized.size).replace(/,/g, ''));
                    setCopiedSize(true);
                    setTimeout(() => setCopiedSize(false), 1400);
                  }}
                >
                  {copiedSize ? 'Copied' : 'Copy'}
                </button>
              </>
            ) : (
              <span className={s.rcCalcMeta}>Enter Entry &amp; Stop loss to size for {fmtMoney(summary.nextRiskValue)} risk.</span>
            )}
          </div>
        </div>
      )}
        </>
      )}
    </section>
  );
}

/**
 * Compact 10-column interactive Recap Ledger matching the trading spreadsheet columns without dot clutter.
 */
export function TradingLedger({
  rows,
  source,
  hl,
  fmtMoney,
  entriesByTradeKey,
  manualMeta,
  onSaveManualMeta,
  onSaveManualLevels,
  onEditManual,
  onOpenJournalEntry,
  onJournalTrade,
  onLinkTradeToExisting,
}: {
  rows: RecapRow[];
  source: Source;
  hl: Perps;
  fmtMoney: (v: number, signed?: boolean) => string;
  entriesByTradeKey: Map<string, JournalEntry[]>;
  manualMeta: Record<string, ManualTradeMeta>;
  onSaveManualMeta: (tradeId: string, patch: ManualTradeMeta) => void;
  onSaveManualLevels?: (tradeId: string, levels: { sl?: number; tg?: number }) => void;
  onEditManual: (t: Trade) => void;
  onOpenJournalEntry: (entryId: string) => void;
  onJournalTrade: (t: AnyTrade) => void;
  onLinkTradeToExisting: (t: AnyTrade) => void;
}) {
  const phone = useIsPhone();
  const [weekFilter, setWeekFilter] = useState<string>('all');
  const [openKey, setOpenKey] = useState<string | null>(null);

  const weeks = useMemo(() => {
    const map = new Map<string, { key: string; label: string; count: number; pnl: number }>();
    for (const r of rows) {
      const cur = map.get(r.weekKey) ?? { key: r.weekKey, label: r.weekLabel, count: 0, pnl: 0 };
      cur.count++;
      if (r.outcome !== 'OPEN') cur.pnl += r.pnl;
      map.set(r.weekKey, cur);
    }
    return [...map.values()].sort((a, b) => b.key.localeCompare(a.key));
  }, [rows]);

  const effectiveWeek = weekFilter === 'all' || weeks.some(w => w.key === weekFilter) ? weekFilter : 'all';
  const recentWeeks = weeks.slice(0, 4);
  const olderWeeks = weeks.slice(4);
  const visible = useMemo(() => {
    const list = effectiveWeek === 'all' ? rows : rows.filter(r => r.weekKey === effectiveWeek);
    return [...list].sort((a, b) => b.nr - a.nr);
  }, [rows, effectiveWeek]);

  const downloadCsv = () => {
    const csv = exportRecapCsv(rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `maxie-${source}-recap-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const fmtPx = (v: number | null, r: RecapRow) => {
    if (v == null || !(v > 0)) return '—';
    return r.trade.manual ? nat(v, r.trade.manual.mk) : px(v);
  };

  return (
    <section className={s.rcLedgerCard} aria-label="Trading ledger">
      <div className={s.rcLedgerBar}>
        <div className={s.rcWeekBar} role="tablist" aria-label="Filter by week">
          <button
            type="button"
            role="tab"
            className={s.rcWeekPill}
            aria-selected={effectiveWeek === 'all'}
            onClick={() => setWeekFilter('all')}
          >
            All
            <span className={s.rcWeekCount}>{rows.length}</span>
          </button>
          {recentWeeks.map(w => (
            <button
              key={w.key}
              type="button"
              role="tab"
              className={s.rcWeekPill}
              aria-selected={effectiveWeek === w.key}
              onClick={() => setWeekFilter(w.key)}
            >
              {w.label}
              <span className={s.rcWeekCount} style={{ color: w.pnl !== 0 ? plInk(w.pnl) : undefined }}>
                {w.count}
              </span>
            </button>
          ))}
          {olderWeeks.length > 0 && (
            <Select
              size="sm"
              value={olderWeeks.some(w => w.key === effectiveWeek) ? effectiveWeek : ''}
              onChange={v => setWeekFilter(v)}
              placeholder={`Older (${olderWeeks.length})`}
              options={olderWeeks.map(w => ({ value: w.key, label: `${w.label} (${w.count})` }))}
              ariaLabel="Older weeks"
            />
          )}
        </div>
        {!phone && rows.length > 0 && (
          <button type="button" className={s.textBtnSm} onClick={downloadCsv} title="Export recap CSV">
            Export CSV
          </button>
        )}
      </div>

      {visible.length === 0 ? (
        <div style={{ padding: '36px 20px', textAlign: 'center', fontSize: 14, color: C.textMuted }}>No trades match.</div>
      ) : phone ? (
        <div className={s.rcMobList}>
          {visible.map(r => {
            const isOpen = openKey === r.trade.key;
            const linked = entriesByTradeKey.get(r.trade.key) ?? [];
            const isShort = r.trade.side === 'Short';
            return (
              <MobileLedgerRowGroup
                key={r.trade.key}
                r={r}
                isOpen={isOpen}
                isShort={isShort}
                linked={linked}
                hl={hl}
                fmtMoney={fmtMoney}
                fmtPx={v => fmtPx(v, r)}
                manualMeta={r.trade.manual ? manualMeta[r.trade.manual.id] : undefined}
                onToggle={() => setOpenKey(isOpen ? null : r.trade.key)}
                onSaveManualMeta={onSaveManualMeta}
                onSaveManualLevels={onSaveManualLevels}
                onEditManual={onEditManual}
                onOpenJournalEntry={onOpenJournalEntry}
                onJournalTrade={onJournalTrade}
                onLinkTradeToExisting={onLinkTradeToExisting}
              />
            );
          })}
        </div>
      ) : (
        <div className={s.rcTableWrap}>
          <table className={s.rcTable}>
            <thead>
              <tr>
                <th># / Date</th>
                <th>Asset</th>
                <th>Setup</th>
                <th className={s.rcNumCol}>Entry</th>
                <th className={s.rcNumCol}>Exit</th>
                <th className={s.rcNumCol}>Size</th>
                <th className={s.rcNumCol}>Risk / SL</th>
                <th className={s.rcNumCol}>R</th>
                <th className={s.rcNumCol}>P/L</th>
                <th className={s.rcPlanCol}>Plan</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(r => {
                const isOpen = openKey === r.trade.key;
                const linked = entriesByTradeKey.get(r.trade.key) ?? [];
                const isShort = r.trade.side === 'Short';
                return (
                  <LedgerRowGroup
                    key={r.trade.key}
                    r={r}
                    isOpen={isOpen}
                    isShort={isShort}
                    linked={linked}
                    hl={hl}
                    fmtMoney={fmtMoney}
                    fmtPx={v => fmtPx(v, r)}
                    manualMeta={r.trade.manual ? manualMeta[r.trade.manual.id] : undefined}
                    onToggle={() => setOpenKey(isOpen ? null : r.trade.key)}
                    onSaveManualMeta={onSaveManualMeta}
                    onSaveManualLevels={onSaveManualLevels}
                    onEditManual={onEditManual}
                    onOpenJournalEntry={onOpenJournalEntry}
                    onJournalTrade={onJournalTrade}
                    onLinkTradeToExisting={onLinkTradeToExisting}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function MobileLedgerRowGroup({
  r,
  isOpen,
  isShort,
  linked,
  hl,
  fmtMoney,
  fmtPx,
  manualMeta,
  onToggle,
  onSaveManualMeta,
  onSaveManualLevels,
  onEditManual,
  onOpenJournalEntry,
  onJournalTrade,
  onLinkTradeToExisting,
}: {
  r: RecapRow;
  isOpen: boolean;
  isShort: boolean;
  linked: JournalEntry[];
  hl: Perps;
  fmtMoney: (v: number, signed?: boolean) => string;
  fmtPx: (v: number | null) => string;
  manualMeta?: ManualTradeMeta;
  onToggle: () => void;
  onSaveManualMeta: (tradeId: string, patch: ManualTradeMeta) => void;
  onSaveManualLevels?: (tradeId: string, levels: { sl?: number; tg?: number }) => void;
  onEditManual: (t: Trade) => void;
  onOpenJournalEntry: (entryId: string) => void;
  onJournalTrade: (t: AnyTrade) => void;
  onLinkTradeToExisting: (t: AnyTrade) => void;
}) {
  const { outcome } = r;
  const effText =
    r.effectiveLeverage != null && r.effectiveLeverage >= 0.1
      ? `${r.effectiveLeverage >= 10 ? Math.round(r.effectiveLeverage) : r.effectiveLeverage.toFixed(1)}x eff`
      : '';
  const sizeLabel =
    r.marginUsed != null && r.marginUsed > 0 && r.leverage != null && r.leverage > 1.05
      ? `${fmtMoney(r.marginUsed)} used`
      : r.notionalValue > 0
        ? fmtMoney(r.notionalValue)
        : fmtNum(r.positionSize);
  const levLabel =
    r.leverage != null && r.leverage >= 0.1
      ? r.leverageSource === 'exact'
        ? `${Math.round(r.leverage * 10) / 10}x`
        : r.leverageSource === 'coin'
          ? `~${Math.round(r.leverage * 10) / 10}x`
          : `~${r.leverage >= 10 ? Math.round(r.leverage) : r.leverage.toFixed(1)}x`
      : '';
  return (
    <div className={s.rcMobItem}>
      <div className={s.rcMobRow} data-open={isOpen || undefined} data-live={outcome === 'OPEN' || undefined} onClick={onToggle}>
        <div className={s.rcMobRowTop}>
          <div className={s.rcMobRowLeft}>
            <span className={s.rcMobAsset}>{r.trade.name}</span>
            <span className={s.rcSideBadge} data-side={r.trade.side}>
              {isShort ? 'S' : 'L'}
            </span>
            {levLabel && <span className={s.rcLevTag}>{levLabel}</span>}
            {r.setup && <span className={s.rcMobSetup}>{r.setup}</span>}
          </div>
          <div className={s.rcMobRowRight}>
            <span className={s.rcMobPnl} style={{ color: r.outcome === 'OPEN' && r.pnl === 0 ? C.textMuted : plInk(r.pnl) }}>
              {r.outcome === 'OPEN' && r.pnl === 0 ? '—' : fmtMoney(r.pnl, true)}
            </span>
            <span className={s.rcOutcome} data-outcome={outcome}>
              {outcome === 'BE' ? 'BE' : r.rr != null ? fmtRVal(r.rr) : outcome === 'OPEN' ? 'Open' : outcome}
            </span>
          </div>
        </div>
        <div className={s.rcMobRowSub}>
          <div className={s.rcMobRowLeft}>
            <span className={s.rcMobSubText}>
              #{r.nr} {dayMonth(r.trade.opened)}
            </span>
            <span className={s.rcMobSubText}>
              {fmtPx(r.entryPrice)} → {r.exitPrice != null ? fmtPx(r.exitPrice) : r.markPrice != null ? fmtPx(r.markPrice) : 'Live'}
            </span>
          </div>
          <div className={s.rcMobRowRight}>
            {r.profitPct != null && (
              <span className={s.rcMobSubText} style={{ color: plInk(r.profitPct) }}>
                {fmtSignedPct(r.profitPct)}
              </span>
            )}
            <span className={s.rcMobSubText}>{sizeLabel}</span>
            {r.stopSet && <span className={s.rcPlanFlag} data-on="true">SL</span>}
            {r.targetSet && <span className={s.rcPlanFlag} data-on="true">TP</span>}
            {linked.length > 0 && <Icon d={IC.book} size={12} color={C.clayInk} />}
          </div>
        </div>
      </div>
      {isOpen && (
        <div className={s.rcMobDrawer}>
          <TradeChartPreview
            perp={r.trade.perp}
            entryPrice={r.entryPrice}
            exitPrice={r.exitPrice}
            markPrice={r.markPrice}
            stopLoss={r.stopLoss}
            targetPrice={r.targetPrice}
            side={r.trade.side}
            tf={r.tf || undefined}
            chartUrl={r.chartUrl || undefined}
            onChangeChartUrl={
              r.trade.perp
                ? nextUrl => hl.saveNote(r.trade.perp!.id, perpNoteOf({ ...perpDraft(hl.notes[r.trade.perp!.id]), chartUrl: nextUrl }))
                : r.trade.manual
                  ? nextUrl => onSaveManualMeta(r.trade.manual!.id, { chartUrl: nextUrl })
                  : undefined
            }
          />
          {r.trade.perp ? (
            <PerpLedgerEditor
              key={r.trade.perp.id}
              id={r.trade.perp.id}
              note={hl.notes[r.trade.perp.id]}
              fallbackLev={r.leverageSource === 'coin' ? r.leverage : null}
              onSave={n => hl.saveNote(r.trade.perp!.id, n)}
            />
          ) : r.trade.manual ? (
            <ManualLedgerEditor
              trade={r.trade.manual}
              meta={manualMeta}
              onSaveMeta={patch => onSaveManualMeta(r.trade.manual!.id, patch)}
              onSaveLevels={onSaveManualLevels ? levels => onSaveManualLevels(r.trade.manual!.id, levels) : undefined}
              onEdit={() => onEditManual(r.trade.manual!)}
            />
          ) : null}
          <div className={s.rcDrawerLinks}>
            {linked.length > 0 && (
              <button type="button" className={s.textBtnSm} style={{ padding: 0 }} onClick={() => onOpenJournalEntry(linked[0].id)}>
                <Icon d={IC.book} size={13} /> {linked[0].title || 'Open journal'}
              </button>
            )}
            <button type="button" className={s.textBtnSm} style={{ padding: 0 }} onClick={() => onJournalTrade(r.trade)}>
              <Icon d={IC.edit} size={13} /> Write in Journal
            </button>
            <button type="button" className={s.textBtnSm} style={{ padding: 0 }} onClick={() => onLinkTradeToExisting(r.trade)}>
              <Icon d={IC.link} size={13} /> Link to existing
            </button>
            {r.trade.perp && (
              <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '4px 10px', fontSize: 11.5, color: C.textMuted, fontVariantNumeric: 'tabular-nums', width: '100%' }}>
                <span>{fmtNum(r.positionSize)} {r.trade.name}</span>
                {effText && <span>{effText}</span>}
                {r.liquidationPx != null && <span>Liq {fmtPx(r.liquidationPx)}</span>}
                <span>Fees {usd(r.trade.perp.fees)}</span>
                <span>Funding {usd(r.trade.perp.funding, true)}</span>
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function LedgerRowGroup({
  r,
  isOpen,
  isShort,
  linked,
  hl,
  fmtMoney,
  fmtPx,
  manualMeta,
  onToggle,
  onSaveManualMeta,
  onSaveManualLevels,
  onEditManual,
  onOpenJournalEntry,
  onJournalTrade,
  onLinkTradeToExisting,
}: {
  r: RecapRow;
  isOpen: boolean;
  isShort: boolean;
  linked: JournalEntry[];
  hl: Perps;
  fmtMoney: (v: number, signed?: boolean) => string;
  fmtPx: (v: number | null) => string;
  manualMeta?: ManualTradeMeta;
  onToggle: () => void;
  onSaveManualMeta: (tradeId: string, patch: ManualTradeMeta) => void;
  onSaveManualLevels?: (tradeId: string, levels: { sl?: number; tg?: number }) => void;
  onEditManual: (t: Trade) => void;
  onOpenJournalEntry: (entryId: string) => void;
  onJournalTrade: (t: AnyTrade) => void;
  onLinkTradeToExisting: (t: AnyTrade) => void;
}) {
  const { outcome } = r;
  const effText =
    r.effectiveLeverage != null && r.effectiveLeverage >= 0.1
      ? `${r.effectiveLeverage >= 10 ? Math.round(r.effectiveLeverage) : r.effectiveLeverage.toFixed(1)}x eff`
      : '';
  return (
    <>
      <tr className={s.rcRow} data-open={isOpen || undefined} data-live={outcome === 'OPEN' || undefined} onClick={onToggle}>
        <td>
          <span className={s.rcCellTop}>
            <span className={s.rcNr}>#{r.nr}</span> {dayMonth(r.trade.opened)}
          </span>
          <span className={s.rcCellSub}>
            {r.trade.closed ? (
              dayMonth(r.trade.closed) === dayMonth(r.trade.opened)
                ? `${r.hour} → ${r.closeHour}`
                : `${r.hour} → ${dayMonth(r.trade.closed)}`
            ) : (
              <span className={s.rcOpenSub}>
                <span className={s.rcOpenDot} aria-hidden="true" />
                Open {r.hour}
              </span>
            )}
          </span>
        </td>
        <td>
          <span className={s.rcAssetWrap}>
            <span className={s.rcCellTop}>{r.trade.name}</span>
            <span className={s.rcSideBadge} data-side={r.trade.side}>
              {isShort ? 'S' : 'L'}
            </span>
            {r.leverage != null && r.leverage >= 0.1 && (
              <span
                className={s.rcLevTag}
                title={
                  r.leverageSource === 'exact'
                    ? `${r.leverage}x${r.leverageType ? ' ' + r.leverageType : ''}${effText ? ` (${effText})` : ''}`
                    : r.leverageSource === 'coin'
                      ? `${r.trade.name} setting ${r.leverage}x${r.leverageType ? ' ' + r.leverageType : ''}${effText ? ` (${effText})` : ''}`
                      : 'Effective leverage (notional / equity at entry)'
                }
              >
                {r.leverageSource === 'exact'
                  ? `${Math.round(r.leverage * 10) / 10}x`
                  : r.leverageSource === 'coin'
                    ? `~${Math.round(r.leverage * 10) / 10}x`
                    : `~${r.leverage >= 10 ? Math.round(r.leverage) : r.leverage.toFixed(1)}x`}
              </span>
            )}
          </span>
        </td>
        <td>
          {!r.setup && !r.tf ? (
            <span className={s.rcEmptyDash}>—</span>
          ) : (
            <>
              <span className={s.rcCellTop}>{r.setup || '—'}</span>
              {r.tf && <span className={s.rcCellSub}>{r.tf}</span>}
            </>
          )}
        </td>
        <td className={`${s.rcNumCol} ${s.rcMono}`}>
          <span className={s.rcCellTop}>{fmtPx(r.entryPrice)}</span>
        </td>
        <td className={`${s.rcNumCol} ${s.rcMono}`}>
          {r.exitPrice != null ? (
            <span className={s.rcCellTop}>{fmtPx(r.exitPrice)}</span>
          ) : r.markPrice != null ? (
            <>
              <span className={s.rcCellTop}>{fmtPx(r.markPrice)}</span>
              <span className={s.rcCellSub}>Mark</span>
            </>
          ) : (
            <>
              <span className={s.rcEmptyDash}>—</span>
              <span className={s.rcCellSub}>Live</span>
            </>
          )}
        </td>
        <td className={`${s.rcNumCol} ${s.rcMono}`}>
          <span
            className={s.rcCellTop}
            title={
              r.marginUsed != null && r.marginUsed > 0 && r.leverage != null && r.leverage > 1.05
                ? `${fmtNum(r.positionSize)} ${r.trade.name} (${fmtMoney(r.notionalValue)} notional, ${fmtMoney(r.marginUsed)} margin)`
                : `${fmtNum(r.positionSize)} ${r.trade.name}`
            }
          >
            {r.notionalValue > 0 ? fmtMoney(r.notionalValue) : fmtNum(r.positionSize)}
          </span>
          <span className={s.rcCellSub}>
            {r.marginUsed != null && r.marginUsed > 0 && r.leverage != null && r.leverage > 1.05
              ? `${fmtMoney(r.marginUsed)} used`
              : fmtNum(r.positionSize)}
          </span>
        </td>
        <td className={`${s.rcNumCol} ${s.rcMono}`}>
          {r.riskValue == null && r.stopLoss == null && r.targetPrice == null ? (
            <span className={s.rcEmptyDash}>—</span>
          ) : (
            <>
              <span className={s.rcCellTop}>
                {r.riskValue != null ? fmtMoney(r.riskValue) : '—'}
                {r.riskPct != null && <span className={s.rcRiskPct}>{r.riskPct.toFixed(1)}%</span>}
              </span>
              {(r.stopLoss != null || r.targetPrice != null) && (
                <span className={s.rcCellSub} style={{ display: 'inline-flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  {r.stopLoss != null && (
                    <span title={r.stopSource === 'auto' ? 'Auto-detected stop loss from Hyperliquid' : 'Manual stop loss'}>
                      SL {fmtPx(r.stopLoss)}
                    </span>
                  )}
                  {r.targetPrice != null && (
                    <span
                      style={{ color: C.good }}
                      title={r.targetSource === 'auto' ? 'Auto-detected take profit from Hyperliquid' : 'Manual take profit'}
                    >
                      TP {fmtPx(r.targetPrice)}
                    </span>
                  )}
                </span>
              )}
            </>
          )}
        </td>
        <td className={`${s.rcNumCol} ${s.rcMono}`}>
          <span className={s.rcOutcome} data-outcome={outcome}>
            {outcome === 'BE' ? 'BE' : r.rr != null ? fmtRVal(r.rr) : outcome === 'OPEN' ? 'Open' : outcome}
          </span>
        </td>
        <td className={`${s.rcNumCol} ${s.rcMono}`}>
          <span className={s.rcCellTop} style={{ color: r.outcome === 'OPEN' && r.pnl === 0 ? C.textMuted : plInk(r.pnl), fontWeight: 600 }}>
            {r.outcome === 'OPEN' && r.pnl === 0 ? '—' : fmtMoney(r.pnl, true)}
          </span>
          {r.profitPct != null && (
            <span className={s.rcCellSub} style={{ color: plInk(r.profitPct) }}>
              {fmtSignedPct(r.profitPct)}
            </span>
          )}
        </td>
        <td className={s.rcPlanCol} onClick={e => e.stopPropagation()}>
          <div className={s.rcPlanWrap}>
            <span className={s.rcPlanFlag} data-on={r.stopSet || undefined} title={r.stopSet ? 'Stop loss set' : 'No stop set'}>
              SL
            </span>
            <span className={s.rcPlanFlag} data-on={r.targetSet || undefined} title={r.targetSet ? 'Target set' : 'No target set'}>
              TP
            </span>
            {r.chartUrl && (
              <a
                href={r.chartUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={s.rcChartLink}
                title="Open chart"
                aria-label="Open TradingView chart"
              >
                <Icon d={IC.trend} size={13} />
              </a>
            )}
            {linked.length > 0 && (
              <button
                type="button"
                className={s.rcChartLink}
                onClick={() => onOpenJournalEntry(linked[0].id)}
                title={linked[0].title || 'Open linked journal'}
                aria-label="Open linked journal"
              >
                <Icon d={IC.book} size={13} />
              </button>
            )}
          </div>
        </td>
      </tr>
      {isOpen && (
        <tr className={s.rcDrawerRow}>
          <td colSpan={10} className={s.rcDrawerCell}>
            <div className={s.rcDrawer}>
              <TradeChartPreview
                perp={r.trade.perp}
                entryPrice={r.entryPrice}
                exitPrice={r.exitPrice}
                markPrice={r.markPrice}
                stopLoss={r.stopLoss}
                targetPrice={r.targetPrice}
                side={r.trade.side}
                tf={r.tf || undefined}
                chartUrl={r.chartUrl || undefined}
                onChangeChartUrl={
                  r.trade.perp
                    ? nextUrl => hl.saveNote(r.trade.perp!.id, perpNoteOf({ ...perpDraft(hl.notes[r.trade.perp!.id]), chartUrl: nextUrl }))
                    : r.trade.manual
                      ? nextUrl => onSaveManualMeta(r.trade.manual!.id, { chartUrl: nextUrl })
                      : undefined
                }
              />
              {r.trade.perp ? (
                <PerpLedgerEditor
                  key={r.trade.perp.id}
                  id={r.trade.perp.id}
                  note={hl.notes[r.trade.perp.id]}
                  fallbackLev={r.leverageSource === 'coin' ? r.leverage : null}
                  onSave={n => hl.saveNote(r.trade.perp!.id, n)}
                />
              ) : r.trade.manual ? (
                <ManualLedgerEditor
                  trade={r.trade.manual}
                  meta={manualMeta}
                  onSaveMeta={patch => onSaveManualMeta(r.trade.manual!.id, patch)}
                  onSaveLevels={onSaveManualLevels ? levels => onSaveManualLevels(r.trade.manual!.id, levels) : undefined}
                  onEdit={() => onEditManual(r.trade.manual!)}
                />
              ) : null}
              <div className={s.rcDrawerLinks}>
                {linked.length > 0 && (
                  <button type="button" className={s.textBtnSm} style={{ padding: 0 }} onClick={() => onOpenJournalEntry(linked[0].id)}>
                    <Icon d={IC.book} size={13} /> {linked[0].title || 'Open journal'}
                  </button>
                )}
                <button type="button" className={s.textBtnSm} style={{ padding: 0 }} onClick={() => onJournalTrade(r.trade)}>
                  <Icon d={IC.edit} size={13} /> Write in Journal
                </button>
                <button type="button" className={s.textBtnSm} style={{ padding: 0 }} onClick={() => onLinkTradeToExisting(r.trade)}>
                  <Icon d={IC.link} size={13} /> Link to existing
                </button>
                {r.trade.perp && (
                  <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 12, fontSize: 12, color: C.textMuted, fontVariantNumeric: 'tabular-nums' }}>
                    <span>{fmtNum(r.positionSize)} {r.trade.name}</span>
                    {effText && <span>{effText}</span>}
                    {r.liquidationPx != null && <span>Liq {fmtPx(r.liquidationPx)}</span>}
                    <span>Fees {usd(r.trade.perp.fees)}</span>
                    <span>Funding {usd(r.trade.perp.funding, true)}</span>
                  </span>
                )}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function PerpLedgerEditor({
  id,
  note,
  fallbackLev,
  onSave,
}: {
  id: string;
  note?: PerpNote;
  fallbackLev?: number | null;
  onSave: (n: PerpNote | null) => void;
}) {
  const baseDraft = perpDraft(note);
  const { draft, change, label } = useAutosave(
    { ...baseDraft, autoLev: baseDraft.autoLev ?? fallbackLev ?? null },
    d => onSave(perpNoteOf(d)),
  );
  return <ReviewFields key={id} value={draft} onChange={change} showPlanFields compact statusLabel={label} hideChartInput />;
}

function ManualLedgerEditor({
  trade,
  meta,
  onSaveMeta,
  onSaveLevels,
  onEdit,
}: {
  trade: Trade;
  meta?: ManualTradeMeta;
  onSaveMeta: (patch: ManualTradeMeta) => void;
  onSaveLevels?: (levels: { sl?: number; tg?: number }) => void;
  onEdit: () => void;
}) {
  const [slInput, setSlInput] = useState(() => (trade.sl != null && trade.sl > 0 ? String(trade.sl) : ''));
  const [tpInput, setTpInput] = useState(() => (trade.tg != null && trade.tg > 0 ? String(trade.tg) : ''));
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    setSlInput(trade.sl != null && trade.sl > 0 ? String(trade.sl) : '');
    setTpInput(trade.tg != null && trade.tg > 0 ? String(trade.tg) : '');
  }, [trade.id, trade.sl, trade.tg]);

  useEffect(() => () => clearTimeout(saveTimer.current), []);

  const parsePx = (raw: string): number | undefined => {
    const n = parseFloat(raw.replace(/[^\d.]/g, ''));
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };

  const commitLevels = (nextSl: string, nextTp: string) => {
    if (!onSaveLevels) return;
    const sl = parsePx(nextSl);
    const tg = parsePx(nextTp);
    if (sl === trade.sl && tg === trade.tg) return;
    onSaveLevels({ sl, tg });
  };

  const scheduleCommit = (nextSl: string, nextTp: string) => {
    if (!onSaveLevels) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => commitLevels(nextSl, nextTp), 700);
  };

  const stopOn = meta?.stopSet ?? (trade.sl != null && trade.sl > 0);
  const targetOn = meta?.targetSet ?? (trade.tg != null && trade.tg > 0);
  return (
    <div className={s.rcReviewCompact}>
      <div className={s.rcExecStrip}>
        <div className={s.rcTfGroup} role="group" aria-label="Time frame">
          {TIMEFRAMES.map(tf => (
            <button
              key={tf}
              type="button"
              aria-pressed={meta?.tf === tf}
              onClick={() => onSaveMeta({ tf: meta?.tf === tf ? '' : tf })}
            >
              {tf}
            </button>
          ))}
        </div>
        {onSaveLevels && (
          <>
            <label className={s.rcInlineNumChip}>
              <span>SL</span>
              <input
                inputMode="decimal"
                value={slInput}
                onChange={e => {
                  const val = e.target.value;
                  setSlInput(val);
                  scheduleCommit(val, tpInput);
                }}
                onBlur={() => {
                  clearTimeout(saveTimer.current);
                  commitLevels(slInput, tpInput);
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    clearTimeout(saveTimer.current);
                    commitLevels(slInput, tpInput);
                  }
                }}
                placeholder="Price"
                aria-label="Stop loss price"
              />
            </label>
            <label className={s.rcInlineNumChip}>
              <span>TP</span>
              <input
                inputMode="decimal"
                value={tpInput}
                onChange={e => {
                  const val = e.target.value;
                  setTpInput(val);
                  scheduleCommit(slInput, val);
                }}
                onBlur={() => {
                  clearTimeout(saveTimer.current);
                  commitLevels(slInput, tpInput);
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    clearTimeout(saveTimer.current);
                    commitLevels(slInput, tpInput);
                  }
                }}
                placeholder="Price"
                aria-label="Take profit price"
              />
            </label>
          </>
        )}
        <button type="button" className={s.rcExecPill} aria-pressed={stopOn} onClick={() => onSaveMeta({ stopSet: !stopOn })}>
          SL
        </button>
        <button type="button" className={s.rcExecPill} aria-pressed={targetOn} onClick={() => onSaveMeta({ targetSet: !targetOn })}>
          TP
        </button>
        <button type="button" className={s.textBtnSm} style={{ marginLeft: 'auto', padding: 0 }} onClick={onEdit}>
          Edit trade
        </button>
      </div>
    </div>
  );
}

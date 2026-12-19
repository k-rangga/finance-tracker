import { useEffect, useMemo, useRef, useState } from 'react';
import s from '../../styles/ui.module.css';
import { IC, Icon } from '../../components/Icon';
import { Dot } from '../../components/ui';
import { DatePicker } from '../../components/DatePicker';
import { extractLinkedTradeIds, isPreTradeEntry, type JournalEntry } from '../../lib/journal';
import { usd } from '../../lib/perps';
import { C, plInk } from '../../lib/tokens';
import { MK_COLOR } from './model';
import {
  defaultRuleForField,
  distinctTickers,
  distinctTradeDates,
  filterTradesByRules,
  formatRuleChip,
  groupTradesByDay,
  localIsoDate,
  nextFilterRuleId,
  type TradeFilterField,
  type TradeFilterMatchMode,
  type TradeFilterRule,
} from './tradeFilter';
import { formatTradePnl, formatTradeWhen, summarizeLinkedTrades } from './tradeJournal';
import { type AnyTrade, type Source } from './trades';

const PERP_DOT = 'var(--category-3)';

const tradeDotColor = (t: AnyTrade) => (t.manual ? MK_COLOR[t.manual.mk] : PERP_DOT);

const fmtEntryCreated = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })}`;
};

type QuickPreset = {
  key: string;
  label: string;
  field: TradeFilterField;
  op: string;
  value: string;
  make: () => TradeFilterRule;
};

const QUICK_PRESETS: readonly QuickPreset[] = [
  { key: 'today', label: 'Today', field: 'date', op: 'is', value: 'today', make: () => ({ id: nextFilterRuleId(), field: 'date', op: 'is', value: 'today' }) },
  { key: 'yesterday', label: 'Yesterday', field: 'date', op: 'is', value: 'yesterday', make: () => ({ id: nextFilterRuleId(), field: 'date', op: 'is', value: 'yesterday' }) },
  { key: '7d', label: 'Last 7d', field: 'date', op: 'is', value: '7d', make: () => ({ id: nextFilterRuleId(), field: 'date', op: 'is', value: '7d' }) },
  { key: 'win', label: 'Wins', field: 'pnl', op: 'is', value: 'win', make: () => ({ id: nextFilterRuleId(), field: 'pnl', op: 'is', value: 'win' }) },
  { key: 'loss', label: 'Losses', field: 'pnl', op: 'is', value: 'loss', make: () => ({ id: nextFilterRuleId(), field: 'pnl', op: 'is', value: 'loss' }) },
  { key: 'long', label: 'Long', field: 'side', op: 'is', value: 'Long', make: () => ({ id: nextFilterRuleId(), field: 'side', op: 'is', value: 'Long' }) },
  { key: 'short', label: 'Short', field: 'side', op: 'is', value: 'Short', make: () => ({ id: nextFilterRuleId(), field: 'side', op: 'is', value: 'Short' }) },
  { key: 'open', label: 'Open', field: 'status', op: 'is', value: 'open', make: () => ({ id: nextFilterRuleId(), field: 'status', op: 'is', value: 'open' }) },
];

/**
 * Reusable cross-account multi-select trade picker (Hyperliquid + Stocks & crypto)
 * with cohesive pill search and a ClickUp-style Filter builder (Date, Ticker, Side, P/L, Status).
 */
export function TradeLinkPicker({
  trades,
  linkedIds,
  dS,
  onApply,
  onClose,
  saving = false,
  modal = false,
  placement = 'top',
  onPlacementChange,
  includeReview = false,
  onIncludeReviewChange,
}: {
  trades: AnyTrade[];
  linkedIds: string[];
  dS: (idr: number, signed?: boolean) => string;
  onApply: (nextIds: string[]) => void;
  onClose: () => void;
  saving?: boolean;
  modal?: boolean;
  placement?: 'cursor' | 'top';
  onPlacementChange?: (next: 'cursor' | 'top') => void;
  includeReview?: boolean;
  onIncludeReviewChange?: (next: boolean) => void;
}) {
  const [sourceFilter, setSourceFilter] = useState<'all' | Source>('all');
  const [query, setQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [rules, setRules] = useState<TradeFilterRule[]>([]);
  const [matchMode, setMatchMode] = useState<TradeFilterMatchMode>('all');
  const [picked, setPicked] = useState<string[]>(() => (placement === 'cursor' ? [] : linkedIds));

  useEffect(() => {
    setPicked(placement === 'cursor' ? [] : linkedIds);
  }, [linkedIds, placement]);

  const pickedSet = useMemo(() => new Set(picked), [picked]);
  const tickers = useMemo(() => distinctTickers(trades), [trades]);
  const dates = useMemo(() => distinctTradeDates(trades), [trades]);

  const filtered = useMemo(
    () => filterTradesByRules(trades, rules, { source: sourceFilter, query, matchMode }),
    [trades, rules, sourceFilter, query, matchMode],
  );
  const dayGroups = useMemo(() => groupTradesByDay(filtered), [filtered]);
  const lastClickedKeyRef = useRef<string | null>(null);

  const toggleKeys = (keys: readonly string[], shouldCheck: boolean) => {
    const keySet = new Set(keys);
    if (!shouldCheck) {
      setPicked(prev => prev.filter(k => !keySet.has(k)));
      return;
    }
    setPicked(prev => {
      const seen = new Set(prev);
      const next = [...prev];
      for (const k of keys) {
        if (!seen.has(k)) {
          seen.add(k);
          next.push(k);
        }
      }
      return next;
    });
  };

  const handleRowClick = (key: string, shiftKey: boolean) => {
    const currentlyChecked = pickedSet.has(key);
    const shouldCheck = !currentlyChecked;
    const prevKey = lastClickedKeyRef.current;
    if (shiftKey && prevKey && prevKey !== key) {
      const a = filtered.findIndex(t => t.key === prevKey);
      const b = filtered.findIndex(t => t.key === key);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        toggleKeys(
          filtered.slice(lo, hi + 1).map(t => t.key),
          shouldCheck,
        );
        lastClickedKeyRef.current = key;
        return;
      }
    }
    lastClickedKeyRef.current = key;
    toggleKeys([key], shouldCheck);
  };

  const allVisiblePicked = filtered.length > 0 && filtered.every(t => pickedSet.has(t.key));
  const toggleSelectVisible = () => {
    toggleKeys(
      filtered.map(t => t.key),
      !allVisiblePicked,
    );
  };

  const togglePreset = (preset: QuickPreset) => {
    const existing = rules.find(r => r.field === preset.field && r.op === preset.op && r.value === preset.value);
    if (existing) {
      setRules(prev => prev.filter(r => r.id !== existing.id));
    } else {
      setRules(prev => [...prev, preset.make()]);
    }
  };

  const addRule = () => {
    setRules(prev => [...prev, defaultRuleForField('ticker', tickers)]);
  };

  const updateRule = (id: string, next: TradeFilterRule) => {
    setRules(prev => prev.map(r => (r.id === id ? next : r)));
  };

  const removeRule = (id: string) => {
    setRules(prev => prev.filter(r => r.id !== id));
  };

  const hasAnyFilter = sourceFilter !== 'all' || query.trim().length > 0 || rules.length > 0;

  const panel = (
    <div
      className={modal ? s.subPickerModal : s.subTradePicker}
      role="dialog"
      aria-modal={modal || undefined}
      aria-label="Link trades to journal entry"
      onClick={e => e.stopPropagation()}
    >
      <div className={s.subPickerHead}>
        <div>
          <strong style={{ fontSize: 14.5 }}>{placement === 'cursor' ? 'Insert trade card' : 'Link trades'}</strong>
          <span className={s.caption} style={{ marginLeft: 8 }}>
            {placement === 'cursor'
              ? 'Drops each selected trade as its own card at your cursor'
              : 'Pins trades to the top session summary'}
          </span>
        </div>
        <div className={s.subPickerHeadActions}>
          {onPlacementChange && (
            <div className={s.sxMiniSeg} role="group" aria-label="Trade card placement">
              <button type="button" aria-pressed={placement === 'cursor'} onClick={() => onPlacementChange('cursor')}>
                At cursor
              </button>
              <button type="button" aria-pressed={placement === 'top'} onClick={() => onPlacementChange('top')}>
                Top summary
              </button>
            </div>
          )}
          <button type="button" className={s.iconBtnSm} aria-label="Close trade picker" onClick={onClose}>
            <Icon d={IC.close} size={15} />
          </button>
        </div>
      </div>

      {/* Cohesive 32px pill toolbar: account segments + integrated search pill + ClickUp filter toggle */}
      <div className={s.subPickerBar}>
        <div className={s.sxMiniSeg} role="group" aria-label="Trade account filter">
          <button type="button" aria-pressed={sourceFilter === 'all'} onClick={() => setSourceFilter('all')}>
            All
          </button>
          <button type="button" aria-pressed={sourceFilter === 'perp'} onClick={() => setSourceFilter('perp')}>
            Hyperliquid
          </button>
          <button type="button" aria-pressed={sourceFilter === 'manual'} onClick={() => setSourceFilter('manual')}>
            Stocks &amp; crypto
          </button>
        </div>

        <label className={s.subPickerSearch}>
          <Icon d={IC.search} size={13} color={C.textMuted} />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search ticker, setup, time…"
            aria-label="Search trades to link"
          />
          {query && (
            <button
              type="button"
              className={s.subPickerSearchClear}
              aria-label="Clear search"
              onClick={() => setQuery('')}
            >
              <Icon d={IC.close} size={11} />
            </button>
          )}
        </label>

        <button
          type="button"
          className={s.subFilterToggle}
          data-active={rules.length > 0 || filterOpen || undefined}
          aria-expanded={filterOpen}
          onClick={() => setFilterOpen(v => !v)}
        >
          <Icon d={IC.filter} size={13} />
          <span>Filter</span>
          {rules.length > 0 && <span className={s.subFilterCount}>{rules.length}</span>}
        </button>
      </div>

      {/* ClickUp-style collapsible Filter panel */}
      {filterOpen && (
        <div className={s.subFilterPanel} role="region" aria-label="Trade filter rules">
          <div className={s.subFilterPresets}>
            {QUICK_PRESETS.map(p => {
              const on = rules.some(r => r.field === p.field && r.op === p.op && r.value === p.value);
              return (
                <button
                  key={p.key}
                  type="button"
                  className={s.subFilterPreset}
                  data-on={on || undefined}
                  aria-pressed={on}
                  onClick={() => togglePreset(p)}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          {rules.length > 0 && (
            <div className={s.subFilterRules}>
              {rules.map((rule, idx) => (
                <div key={rule.id} className={s.subFilterRuleRow}>
                  {idx === 0 ? (
                    <span className={s.subFilterPrefix}>Where</span>
                  ) : (
                    <button
                      type="button"
                      className={s.subFilterJoinBtn}
                      title="Click to switch between AND / OR matching"
                      onClick={() => setMatchMode(m => (m === 'all' ? 'any' : 'all'))}
                    >
                      {matchMode === 'all' ? 'AND' : 'OR'}
                    </button>
                  )}

                  <select
                    className={s.subFilterCtrl}
                    aria-label="Filter field"
                    value={rule.field}
                    onChange={e => updateRule(rule.id, defaultRuleForField(e.target.value as TradeFilterField, tickers, undefined, rule.id))}
                  >
                    <option value="date">Date</option>
                    <option value="ticker">Ticker</option>
                    <option value="side">Type (Side)</option>
                    <option value="pnl">P/L</option>
                    <option value="status">Status</option>
                  </select>

                  {rule.field === 'date' && (
                    <>
                      <select
                        className={s.subFilterCtrl}
                        aria-label="Date operator"
                        value={rule.op}
                        onChange={e => {
                          const op = e.target.value as 'is' | 'after' | 'before';
                          const fallbackIso = dates[0]?.iso ?? localIsoDate(new Date());
                          const value = op === 'is' ? 'today' : /^\d{4}-\d{2}-\d{2}$/.test(rule.value) ? rule.value : fallbackIso;
                          updateRule(rule.id, { ...rule, op, value });
                        }}
                      >
                        <option value="is">is</option>
                        <option value="after">on or after</option>
                        <option value="before">on or before</option>
                      </select>
                      {rule.op === 'is' ? (
                        <select
                          className={s.subFilterCtrl}
                          style={{ flex: '1 1 130px' }}
                          aria-label="Date value"
                          value={rule.value}
                          onChange={e => updateRule(rule.id, { ...rule, value: e.target.value })}
                        >
                          <option value="today">Today</option>
                          <option value="yesterday">Yesterday</option>
                          <option value="7d">Last 7 days</option>
                          <option value="30d">Last 30 days</option>
                          {dates.length > 0 && (
                            <optgroup label="Trade dates">
                              {dates.map(d => (
                                <option key={d.iso} value={d.iso}>
                                  {d.label}
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                      ) : (
                        <DatePicker
                          compact
                          value={rule.value}
                          onChange={v => updateRule(rule.id, { ...rule, value: v })}
                          ariaLabel="Date value"
                          style={{ flex: '1 1 130px' }}
                        />
                      )}
                    </>
                  )}

                  {rule.field === 'ticker' && (
                    <>
                      <select
                        className={s.subFilterCtrl}
                        aria-label="Ticker operator"
                        value={rule.op}
                        onChange={e => updateRule(rule.id, { ...rule, op: e.target.value as 'is' | 'is_not' })}
                      >
                        <option value="is">is</option>
                        <option value="is_not">is not</option>
                      </select>
                      <select
                        className={s.subFilterCtrl}
                        style={{ flex: '1 1 110px' }}
                        aria-label="Ticker value"
                        value={rule.value}
                        onChange={e => updateRule(rule.id, { ...rule, value: e.target.value })}
                      >
                        {tickers.map(tk => (
                          <option key={tk} value={tk}>
                            {tk}
                          </option>
                        ))}
                      </select>
                    </>
                  )}

                  {rule.field === 'side' && (
                    <>
                      <span className={s.subFilterPrefix} style={{ width: 'auto', padding: '0 4px' }}>
                        is
                      </span>
                      <select
                        className={s.subFilterCtrl}
                        style={{ flex: '1 1 100px' }}
                        aria-label="Trade side"
                        value={rule.value}
                        onChange={e => updateRule(rule.id, { ...rule, value: e.target.value as 'Long' | 'Short' })}
                      >
                        <option value="Long">Long</option>
                        <option value="Short">Short</option>
                      </select>
                    </>
                  )}

                  {rule.field === 'pnl' && (
                    <>
                      <select
                        className={s.subFilterCtrl}
                        aria-label="P/L operator"
                        value={rule.op}
                        onChange={e => {
                          const op = e.target.value as 'is' | 'gt' | 'lt';
                          const value = op === 'is' ? 'loss' : rule.op === 'is' ? '0' : rule.value;
                          updateRule(rule.id, { ...rule, op, value });
                        }}
                      >
                        <option value="is">is</option>
                        <option value="gt">&gt; greater than</option>
                        <option value="lt">&lt; less than</option>
                      </select>
                      {rule.op === 'is' ? (
                        <select
                          className={s.subFilterCtrl}
                          style={{ flex: '1 1 120px' }}
                          aria-label="P/L outcome"
                          value={rule.value}
                          onChange={e => updateRule(rule.id, { ...rule, value: e.target.value })}
                        >
                          <option value="win">Wins (+)</option>
                          <option value="loss">Losses (-)</option>
                          <option value="even">Breakeven (0)</option>
                        </select>
                      ) : (
                        <input
                          type="number"
                          step="any"
                          className={s.subFilterCtrl}
                          style={{ flex: '1 1 100px' }}
                          placeholder="e.g. -5"
                          aria-label="P/L threshold"
                          value={rule.value}
                          onChange={e => updateRule(rule.id, { ...rule, value: e.target.value })}
                        />
                      )}
                    </>
                  )}

                  {rule.field === 'status' && (
                    <>
                      <span className={s.subFilterPrefix} style={{ width: 'auto', padding: '0 4px' }}>
                        is
                      </span>
                      <select
                        className={s.subFilterCtrl}
                        style={{ flex: '1 1 100px' }}
                        aria-label="Trade status"
                        value={rule.value}
                        onChange={e => updateRule(rule.id, { ...rule, value: e.target.value as 'open' | 'closed' })}
                      >
                        <option value="closed">Closed</option>
                        <option value="open">Open</option>
                      </select>
                    </>
                  )}

                  <button
                    type="button"
                    className={s.iconBtnSm}
                    aria-label="Remove filter rule"
                    onClick={() => removeRule(rule.id)}
                  >
                    <Icon d={IC.close} size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className={s.subFilterFoot}>
            <button type="button" className={s.textBtnSm} onClick={addRule}>
              <Icon d={IC.plus} size={12} /> Add filter rule
            </button>
            {rules.length > 0 && (
              <button type="button" className={s.textBtnSm} onClick={() => setRules([])}>
                Clear filters
              </button>
            )}
            <button type="button" className={s.textBtnSm} style={{ marginLeft: 'auto' }} onClick={() => setFilterOpen(false)}>
              Done
            </button>
          </div>
        </div>
      )}

      {/* Active filter chips + 1-tap Select visible */}
      {(rules.length > 0 || filtered.length > 0) && (
        <div className={s.subPickerSubBar}>
          <div className={s.subFilterChips}>
            {rules.map(r => (
              <span key={r.id} className={s.subFilterChip}>
                <button type="button" onClick={() => setFilterOpen(true)} title="Edit filter">
                  {formatRuleChip(r)}
                </button>
                <button type="button" aria-label={`Remove ${formatRuleChip(r)}`} onClick={() => removeRule(r.id)}>
                  ×
                </button>
              </span>
            ))}
            {hasAnyFilter && (
              <span className={s.caption} style={{ fontVariantNumeric: 'tabular-nums' }}>
                {filtered.length} of {trades.length} shown
              </span>
            )}
          </div>
          {filtered.length > 0 && (
            <button type="button" className={s.textBtnSm} style={{ marginLeft: 'auto' }} onClick={toggleSelectVisible}>
              {allVisiblePicked ? `Deselect ${filtered.length}` : `Select all ${filtered.length}`}
            </button>
          )}
        </div>
      )}

      <div className={s.subTradePickList} style={modal ? { maxHeight: 320 } : undefined}>
        {filtered.length === 0 ? (
          <div style={{ padding: '16px 4px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span className={s.caption}>No matching trades.</span>
            {hasAnyFilter && (
              <button
                type="button"
                className={s.textBtnSm}
                onClick={() => {
                  setSourceFilter('all');
                  setQuery('');
                  setRules([]);
                }}
              >
                Reset filters
              </button>
            )}
          </div>
        ) : (
          dayGroups.map(group => {
            const groupKeys = group.trades.map(t => t.key);
            const allDayPicked = groupKeys.every(k => pickedSet.has(k));
            return (
              <div key={group.iso} className={s.subPickerDayGroup}>
                <div className={s.subPickerDayHead}>
                  <span>
                    <strong>{group.label}</strong>{' '}
                    <span className={s.caption}>({group.trades.length})</span>
                  </span>
                  <button
                    type="button"
                    className={s.textBtnSm}
                    onClick={() => toggleKeys(groupKeys, !allDayPicked)}
                  >
                    {allDayPicked ? 'Deselect day' : 'Select day'}
                  </button>
                </div>
                {group.trades.map(t => {
                  const checked = pickedSet.has(t.key);
                  const pnl = formatTradePnl(t, dS);
                  return (
                    <button
                      key={t.key}
                      type="button"
                      className={s.subTradePickRow}
                      data-on={checked || undefined}
                      aria-pressed={checked}
                      onClick={e => handleRowClick(t.key, e.shiftKey)}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <span className={s.subPickerCheck} data-checked={checked || undefined} aria-hidden="true">
                          {checked && <Icon d={IC.check} size={12} strokeWidth={2.4} />}
                        </span>
                        <Dot color={tradeDotColor(t)} size={8} />
                        <span style={{ minWidth: 0 }}>
                          <strong>{t.name}</strong> <span className={s.subSidePill} data-side={t.side}>{t.side}</span>
                          <span className={s.caption} style={{ marginLeft: 8, fontVariantNumeric: 'tabular-nums' }}>
                            {formatTradeWhen(t)}
                          </span>
                        </span>
                      </span>
                      <strong
                        title={pnl.secondary}
                        style={{ color: t.closed ? plInk(t.pnl) : C.textMuted, fontVariantNumeric: 'tabular-nums', flex: 'none' }}
                      >
                        {pnl.primary}
                      </strong>
                    </button>
                  );
                })}
              </div>
            );
          })
        )}
      </div>

      <div className={s.subPickerFoot}>
        <span className={s.caption}>
          {placement === 'cursor'
            ? picked.length === 0
              ? 'Pick 1 or more trades'
              : `${picked.length} ${picked.length === 1 ? 'card' : 'cards'} to insert`
            : picked.length === 0
              ? 'None selected'
              : `${picked.length} ${picked.length === 1 ? 'trade' : 'trades'} linked`}
        </span>
        {placement === 'cursor' && onIncludeReviewChange && (
          <label className={s.subPickerReviewToggle}>
            <input
              type="checkbox"
              checked={!!includeReview}
              onChange={e => onIncludeReviewChange(e.target.checked)}
            />
            <span>Add review block below</span>
          </label>
        )}
        <span style={{ display: 'inline-flex', gap: 8, marginLeft: 'auto' }}>
          {picked.length > 0 && (
            <button type="button" className={s.textBtnSm} onClick={() => setPicked([])} disabled={saving}>
              Clear
            </button>
          )}
          <button type="button" className={s.btnOutlineSm} onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button
            type="button"
            className={s.btnPrimarySm}
            disabled={saving || (placement === 'cursor' && picked.length === 0)}
            onClick={() => onApply(picked)}
          >
            {saving
              ? 'Saving…'
              : placement === 'cursor'
                ? picked.length <= 1
                  ? 'Insert card'
                  : `Insert ${picked.length} cards`
                : 'Apply links'}
          </button>
        </span>
      </div>
    </div>
  );

  if (!modal) return panel;
  return (
    <div className={s.subModalBackdrop} role="presentation" onClick={onClose}>
      {panel}
    </div>
  );
}

/**
 * Modal opened from Invest -> Trades to attach 1 or multiple selected trades to an existing journal entry
 * (surfacing unlinked Pre-trade plans and Drafts at the top).
 */
export function AttachToJournalModal({
  trades,
  entries,
  dS,
  onAttach,
  onCreateNew,
  onClose,
}: {
  trades: AnyTrade[];
  entries: JournalEntry[];
  dS: (idr: number, signed?: boolean) => string;
  onAttach: (entry: JournalEntry) => Promise<void> | void;
  onCreateNew: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const summary = useMemo(() => summarizeLinkedTrades(trades), [trades]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ordered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = entries.filter(e => {
      if (!q) return true;
      return `${e.title} ${e.subtitle} ${e.tags.join(' ')}`.toLowerCase().includes(q);
    });
    // Prioritize unlinked Pre-trade plans first, then drafts, then newest entries.
    return [...list].sort((a, b) => {
      const aPre = isPreTradeEntry(a) && extractLinkedTradeIds(a.body).length === 0 ? 0 : 1;
      const bPre = isPreTradeEntry(b) && extractLinkedTradeIds(b.body).length === 0 ? 0 : 1;
      if (aPre !== bPre) return aPre - bPre;
      const aDraft = a.status === 'draft' ? 0 : 1;
      const bDraft = b.status === 'draft' ? 0 : 1;
      if (aDraft !== bDraft) return aDraft - bDraft;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [entries, query]);

  const singleTrade = summary.count === 1 ? trades[0] : null;
  const singlePnl = singleTrade ? formatTradePnl(singleTrade, dS).primary : '';
  const singleWhen = singleTrade ? formatTradeWhen(singleTrade, { compact: true }).replace(/\s*·\s*/g, ' ') : '';

  return (
    <div className={s.subModalBackdrop} role="presentation" onClick={onClose}>
      <div
        className={s.subPickerModal}
        role="dialog"
        aria-modal="true"
        aria-label="Attach trades to existing journal entry"
        onClick={e => e.stopPropagation()}
      >
        <div className={s.subPickerHead}>
          <div style={{ minWidth: 0 }}>
            <h2 className={s.h2} style={{ fontSize: 20, lineHeight: '26px' }}>
              Link to journal entry
            </h2>
            <div className={s.subAttachMeta}>
              {singleTrade ? (
                <>
                  <span>
                    {singleTrade.name} {singleTrade.side}
                  </span>
                  <span>{singleWhen}</span>
                  {singlePnl && singlePnl !== 'Open' && singlePnl !== '—' && <span>{singlePnl}</span>}
                </>
              ) : (
                <>
                  <span>
                    {summary.count} trades ({summary.sourceLabel})
                  </span>
                  <span>{summary.hasPerp && !summary.hasManual ? usd(summary.netPnlUsd, true) : dS(summary.netPnl, true)}</span>
                </>
              )}
            </div>
          </div>
          <button type="button" className={s.iconBtnSm} aria-label="Close" onClick={onClose}>
            <Icon d={IC.close} size={15} />
          </button>
        </div>

        <label className={s.subAttachSearch}>
          <Icon d={IC.search} size={14} color={C.textMuted} />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search journal entries or pre-trade plans…"
            aria-label="Search journal entries"
          />
          {query && (
            <button type="button" className={s.subPickerSearchClear} aria-label="Clear search" onClick={() => setQuery('')}>
              <Icon d={IC.close} size={11} />
            </button>
          )}
        </label>

        <div className={s.subTradePickList} style={{ maxHeight: 300 }}>
          {ordered.length === 0 ? (
            <div style={{ padding: '24px 8px', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}>
              <span className={s.caption}>
                {entries.length === 0 ? 'No journal entries yet.' : 'No matching journal entries.'}
              </span>
            </div>
          ) : (
            ordered.map(e => {
              const count = extractLinkedTradeIds(e.body).length;
              const pre = isPreTradeEntry(e);
              const dateLabel = fmtEntryCreated(e.createdAt);
              const busy = savingId === e.id;
              return (
                <button
                  key={e.id}
                  type="button"
                  className={s.subTradePickRow}
                  disabled={savingId !== null}
                  onClick={async () => {
                    setSavingId(e.id);
                    try {
                      await onAttach(e);
                    } finally {
                      setSavingId(null);
                    }
                  }}
                >
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <strong className={s.ellipsis}>{e.title || 'Untitled entry'}</strong>
                      {pre && count === 0 && <span className={s.subAwaitingBadge}>Pre-trade plan</span>}
                      {e.status === 'draft' && <span className={s.subDraftBadge}>Draft</span>}
                    </span>
                    <span className={s.subAttachRowMeta}>
                      <span>{dateLabel}</span>
                      <span>{count > 0 ? `${count} ${count === 1 ? 'trade' : 'trades'} linked` : 'No trades yet'}</span>
                    </span>
                  </span>
                  <span className={s.caption} style={{ color: C.clayInk, fontWeight: 600, flex: 'none' }}>
                    {busy ? 'Linking…' : 'Attach'}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className={s.subPickerFoot}>
          <button type="button" className={s.btnOutlineSm} onClick={onCreateNew} disabled={savingId !== null}>
            <Icon d={IC.plus} size={13} /> New journal instead
          </button>
          <button
            type="button"
            className={s.textBtnSm}
            style={{ marginLeft: 'auto', color: C.textMuted }}
            onClick={onClose}
            disabled={savingId !== null}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

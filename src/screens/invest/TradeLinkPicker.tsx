import { useEffect, useMemo, useState } from 'react';
import s from '../../styles/ui.module.css';
import { IC, Icon } from '../../components/Icon';
import { Dot } from '../../components/ui';
import { extractLinkedTradeIds, isPreTradeEntry, type JournalEntry } from '../../lib/journal';
import { usd } from '../../lib/perps';
import { C, plInk } from '../../lib/tokens';
import { MK_COLOR } from './model';
import { formatTradePnl, formatTradeWhen, summarizeLinkedTrades } from './tradeJournal';
import { SOURCE_NAME, type AnyTrade, type Source } from './trades';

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

/**
 * Reusable cross-account multi-select trade picker (Hyperliquid + Stocks & crypto).
 * Supports inline rendering (inside JournalEditor) or modal overlay (inside JournalReader / JournalFeed).
 */
export function TradeLinkPicker({
  trades,
  linkedIds,
  dS,
  onApply,
  onClose,
  saving = false,
  modal = false,
}: {
  trades: AnyTrade[];
  linkedIds: string[];
  dS: (idr: number, signed?: boolean) => string;
  onApply: (nextIds: string[]) => void;
  onClose: () => void;
  saving?: boolean;
  modal?: boolean;
}) {
  const [sourceFilter, setSourceFilter] = useState<'all' | Source>('all');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string[]>(() => linkedIds);

  useEffect(() => {
    setPicked(linkedIds);
  }, [linkedIds]);

  const pickedSet = useMemo(() => new Set(picked), [picked]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return trades.filter(t => {
      if (sourceFilter !== 'all' && t.source !== sourceFilter) return false;
      if (!q) return true;
      const hay = `${t.name} ${t.side} ${t.setup ?? ''} ${SOURCE_NAME[t.source]} ${formatTradeWhen(t)}`.toLowerCase();
      return hay.includes(q);
    });
  }, [trades, sourceFilter, query]);

  const toggle = (key: string) => {
    setPicked(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]));
  };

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
          <strong style={{ fontSize: 14.5 }}>Link trades</strong>
          <span className={s.caption} style={{ marginLeft: 8 }}>
            Select one or multiple from Hyperliquid &amp; Stocks
          </span>
        </div>
        <button type="button" className={s.iconBtnSm} aria-label="Close trade picker" onClick={onClose}>
          <Icon d={IC.close} size={15} />
        </button>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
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
        <input
          className={s.input}
          style={{ minHeight: 34, fontSize: 13, flex: '1 1 180px' }}
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search BTC, HYPE, BBCA…"
          aria-label="Search trades to link"
        />
      </div>

      <div className={s.subTradePickList} style={modal ? { maxHeight: 320 } : undefined}>
        {filtered.length === 0 ? (
          <span className={s.caption} style={{ padding: '12px 4px' }}>
            No matching trades.
          </span>
        ) : (
          filtered.map(t => {
            const checked = pickedSet.has(t.key);
            const pnl = formatTradePnl(t, dS);
            return (
              <button
                key={t.key}
                type="button"
                className={s.subTradePickRow}
                data-on={checked || undefined}
                aria-pressed={checked}
                onClick={() => toggle(t.key)}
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
          })
        )}
      </div>

      <div className={s.subPickerFoot}>
        <span className={s.caption}>
          {picked.length === 0 ? 'None selected' : `${picked.length} ${picked.length === 1 ? 'trade' : 'trades'} linked`}
        </span>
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
            disabled={saving}
            onClick={() => onApply(picked)}
          >
            {saving ? 'Saving…' : 'Apply links'}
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
          <div>
            <strong style={{ fontSize: 15 }}>Link to journal entry</strong>
            <div className={s.caption} style={{ marginTop: 2 }}>
              {summary.count === 1
                ? `${trades[0].name} ${trades[0].side} · ${formatTradeWhen(trades[0], { compact: true })} · ${formatTradePnl(trades[0], dS).primary}`
                : `${summary.count} trades (${summary.sourceLabel}) · ${summary.hasPerp && !summary.hasManual ? usd(summary.netPnlUsd, true) : dS(summary.netPnl, true)}`}
            </div>
          </div>
          <button type="button" className={s.iconBtnSm} aria-label="Close" onClick={onClose}>
            <Icon d={IC.close} size={15} />
          </button>
        </div>

        <input
          className={s.input}
          style={{ minHeight: 36, fontSize: 13.5 }}
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search journal entries or pre-trade plans…"
          aria-label="Search journal entries"
        />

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
                    <span className={s.caption}>
                      {dateLabel}
                      {count > 0 ? ` · ${count} ${count === 1 ? 'trade' : 'trades'} linked` : ' · No trades linked yet'}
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
          <button type="button" className={s.textBtnSm} style={{ marginLeft: 'auto' }} onClick={onClose} disabled={savingId !== null}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

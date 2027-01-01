import { useState, type ReactNode } from 'react';
import s from '../../styles/ui.module.css';
import { Dot } from '../../components/ui';
import { DatePicker } from '../../components/DatePicker';
import { isPreTradeEntry, type JournalEntry } from '../../lib/journal';
import { useIsPhone } from '../../lib/media';
import { usd } from '../../lib/perps';
import { IC, Icon } from '../../components/Icon';
import { diffDays, fmtPct, parseISO } from '../../lib/format';
import { useSettings } from '../../lib/settings';
import { C, plInk } from '../../lib/tokens';
import { computeReturnOfCapital, IDEA_SOURCES } from '../../lib/wealth';
import {
  dirOf,
  fmtD,
  fmtR,
  levOf,
  levTag,
  liqOf,
  MK_COLOR,
  nat,
  numIn,
  qtyLabel,
  rMultiple,
  isAdd,
  totalBoughtCostOf,
  trimmedProceedsOf,
  type FollowedPlan,
  type Portfolio,
  type Trade,
  type TradeUpdate,
} from './model';
import { useInvestFmt } from './Invest';
import { UpdateDetail, UpdateForm, UpdateTimeline } from './Updates';
import { manualDraft, needsReview, withReview, type AnyTrade } from './trades';
import { ReviewFields, useAutosave, type ReviewDraft } from './ReviewFields';
import { lessonPlainText } from './LessonEditor';
import { TradeChartPreview } from './TradeChartPreview';
import { PerpDetail, px, ReviewBox, when, type Perps } from './Perps';

/** Perps' colour: beside their trades and on the Perps switch, as markets have theirs. */
export const HL_COLOR = 'var(--category-3)';


/** A trade's row: hover-revealed checkbox beside colored dot, name and what kind, dates and size, return and P/L, and its review/journal backlinks. */
function TradeHead({
  open,
  onClick,
  selected,
  selectMode,
  onToggleSelect,
  dot,
  name,
  tag,
  line,
  pct,
  money,
  review,
}: {
  open: boolean;
  onClick: () => void;
  selected: boolean;
  selectMode: boolean;
  onToggleSelect?: () => void;
  dot: string;
  name: string;
  tag: string;
  line: string;
  pct: number | null;
  money: string;
  review: ReactNode;
}) {
  return (
    <div
      className={`${s.tradeRowWrap} ${s.hoverRow}`}
      data-selected={selected || undefined}
      data-selecting={selectMode || undefined}
    >
      {onToggleSelect ? (
        <button
          type="button"
          className={s.tradeSelectSlot}
          aria-pressed={selected}
          aria-label={selected ? `Deselect ${name}` : `Select ${name}`}
          onClick={e => {
            e.stopPropagation();
            onToggleSelect();
          }}
        >
          <span className={s.tradeDotSlot} aria-hidden="true">
            <Dot color={dot} />
          </span>
          <span className={s.tradeCheckBtn} data-checked={selected || undefined} aria-hidden="true">
            {selected && <Icon d={IC.check} size={12} strokeWidth={2.4} />}
          </span>
        </button>
      ) : (
        <span className={s.tradeDotOnly}>
          <Dot color={dot} />
        </span>
      )}
      <button type="button" className={s.tradeRowBtn} aria-expanded={open} onClick={onClick}>
        <span className={s.tradeMain}>
          <span className={s.tradeName}>
            {name} <span className={s.tradeTag}>{tag}</span>
          </span>
          <span className={s.tradeLine}>{line}</span>
          {review}
        </span>
        <span className={s.tradeNums}>
          <span style={{ fontSize: 16, fontWeight: 600, color: pct == null ? C.textMuted : plInk(pct) }}>{pct == null ? '—' : fmtPct(pct)}</span>
          <span className={s.tradeLine}>{money}</span>
        </span>
        <Icon d={IC.chevDown} size={16} color={C.textMuted} style={{ transform: open ? 'rotate(180deg)' : 'none', flex: 'none' }} />
      </button>
    </div>
  );
}

/** Setup, mistakes, followed plan, and journal link status tags on a trade row. */
function ReviewLine({ item: t, journalCount = 0, compact = false }: { item: AnyTrade; journalCount?: number; compact?: boolean }) {
  const showNeedsReview = !!t.closed && needsReview(t);
  const showReviewTags = !!t.closed && !showNeedsReview && (!!t.followed || !!t.setup || t.mistakes.length > 0 || !!t.lesson);
  if (!showNeedsReview && !showReviewTags && journalCount === 0) return null;

  if (compact) {
    if (showNeedsReview) {
      return (
        <span className={s.tradeTags}>
          <span className={s.badgeDot} style={{ background: C.amber }} aria-hidden="true" />
          <span style={{ color: C.amberInk, fontWeight: 600 }}>Needs review</span>
        </span>
      );
    }
    if (journalCount > 0) {
      return (
        <span className={s.tradeTags}>
          <span className={s.tradeJournalPill}>
            <Icon d={IC.edit} size={11} />
            <span>{journalCount === 1 ? 'Journaled' : `${journalCount} journals`}</span>
          </span>
        </span>
      );
    }
    if (t.setup) {
      return (
        <span className={s.tradeTags}>
          <span className={s.tradeChip}>{t.setup}</span>
        </span>
      );
    }
    return null;
  }

  return (
    <span className={s.tradeTags}>
      {journalCount > 0 && (
        <span className={s.tradeJournalPill}>
          <Icon d={IC.edit} size={11} />
          <span>{journalCount === 1 ? 'Journaled' : `${journalCount} journals`}</span>
        </span>
      )}
      {showNeedsReview && (
        <>
          <span className={s.badgeDot} style={{ background: C.amber }} aria-hidden="true" />
          <span style={{ color: C.amberInk, fontWeight: 600 }}>Needs review</span>
        </>
      )}
      {showReviewTags && (
        <>
          {t.followed && (
            <span className={s.tradeChip} style={{ background: FP_COLORS[t.followed][0], color: FP_COLORS[t.followed][1] }}>
              Plan: {t.followed}
            </span>
          )}
          {t.setup && <span className={s.tradeChip}>{t.setup}</span>}
          {t.mistakes.map(m => (
            <span key={m} className={s.tradeChip} style={{ background: C.redTint, color: C.redInk }}>
              {m}
            </span>
          ))}
          {t.lesson && (
            <span className={s.ellipsis} style={{ color: C.textSoft, fontStyle: 'italic', minWidth: 0, flex: '1 1 160px' }}>
              “{lessonPlainText(t.lesson)}”
            </span>
          )}
        </>
      )}
    </span>
  );
}

/** Backlinks panel inside an expanded trade row showing every linked Journal entry. */
function LinkedJournalsBlock({
  entries,
  onOpenEntry,
}: {
  entries: JournalEntry[];
  onOpenEntry?: (entryId: string) => void;
}) {
  if (!entries.length) return null;
  return (
    <div className={s.tradeJournalLinks}>
      <span className={s.eyebrow}>Linked journal {entries.length === 1 ? 'entry' : 'entries'}</span>
      <div className={s.tradeJournalList}>
        {entries.map(e => {
          const whenStr = new Date(e.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
          const pre = isPreTradeEntry(e);
          return (
            <button
              key={e.id}
              type="button"
              className={s.tradeJournalLinkBtn}
              onClick={() => onOpenEntry?.(e.id)}
            >
              <Icon d={IC.edit} size={13} color={C.clayInk} />
              <strong className={s.ellipsis}>{e.title || 'Untitled entry'}</strong>
              {pre && <span className={s.subAwaitingBadge}>Pre-trade</span>}
              {e.status === 'draft' && <span className={s.subDraftBadge}>Draft</span>}
              <span className={s.caption} style={{ marginLeft: 'auto', flex: 'none' }}>
                {whenStr}
              </span>
              <Icon d={IC.chevRight} size={13} color={C.textMuted} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

type Props = {
  today: Date;
  todayISO: string;
  P: Portfolio;
  /** The trades to list (one account, already filtered), newest first. */
  items: AnyTrade[];
  hl: Perps;
  openId: string | null;
  setOpenId: (id: string | null) => void;
  onClose: (id: string, ex: NonNullable<Trade['ex']>) => void;
  /** Entries as stored (first buy only); `journal` holds them with avg ups/downs folded in. */
  stored: Trade[];
  updates: TradeUpdate[];
  onEdit: (t: Trade) => void;
  onSaveUpdate: (u: TradeUpdate) => void;
  onDeleteUpdate: (id: string) => void;
  manualMeta?: Record<string, { tf?: string; chartUrl?: string }>;
  onSaveManualMeta?: (tradeId: string, patch: { chartUrl?: string }) => void;
  selectedKeys?: Set<string>;
  selectMode?: boolean;
  onToggleSelect?: (key: string) => void;
  entriesByTradeKey?: Map<string, JournalEntry[]>;
  onOpenJournalEntry?: (entryId: string) => void;
  onJournalTrade?: (item: AnyTrade) => void;
  onLinkTradeToExisting?: (item: AnyTrade) => void;
};

/** "Refresh prices" state, shared by Portfolio and Journal. */
export type PriceRefresh = { refresh: () => void; busy: boolean; msg: string };

export const FP_COLORS: Record<FollowedPlan, [string, string]> = {
  Yes: [C.goodTint, C.good],
  Partly: [C.amberTint, C.amberInk],
  No: [C.redTint, C.redInk],
};

/** Closing a trade: exit price and date, then the review. */
type CloseDraft = { px: string; d: string; review: ReviewDraft };

/** A closed entry's review, saved as you go, like a Hyperliquid trade's. */
function ManualReview({ ex, onSave }: { ex: NonNullable<Trade['ex']>; onSave: (ex: NonNullable<Trade['ex']>) => void }) {
  const { draft, change, label } = useAutosave(manualDraft(ex), d => onSave(withReview(ex, d)));
  return (
    <ReviewBox label={label}>
      <ReviewFields value={draft} onChange={change} />
    </ReviewBox>
  );
}

export function Journal({
  today,
  todayISO,
  P,
  items,
  hl,
  openId,
  setOpenId,
  onClose,
  stored,
  updates,
  onEdit,
  onSaveUpdate,
  onDeleteUpdate,
  manualMeta,
  onSaveManualMeta,
  selectedKeys,
  selectMode = false,
  onToggleSelect,
  entriesByTradeKey,
  onOpenJournalEntry,
  onJournalTrade,
  onLinkTradeToExisting,
}: Props) {
  const { settings } = useSettings();
  const { dS } = useInvestFmt();
  const phone = useIsPhone();
  const selectingAny = selectMode || (selectedKeys?.size ?? 0) > 0;
  /** Add/edit update form, and the detail view of one update. */
  const [form, setForm] = useState<{ t: Trade; editing?: TradeUpdate } | null>(null);
  const [detail, setDetail] = useState<{ t: Trade; u: TradeUpdate } | null>(null);
  const storedOf = (t: Trade) => stored.find(x => x.id === t.id) ?? t;
  const [closing, setClosing] = useState<string | null>(null);
  const [cd, setCd] = useState<CloseDraft>({ px: '', d: todayISO, review: manualDraft() });
  const [err, setErr] = useState('');

  const startClose = (t: Trade) => {
    setClosing(t.id);
    setErr('');
    setCd({ px: String(P.lastOf(t)), d: todayISO, review: manualDraft() });
  };
  const saveClose = (t: Trade) => {
    const px = numIn(cd.px, t.mk);
    if (!(px > 0)) return setErr('Enter the exit price.');
    onClose(t.id, withReview({ px, d: cd.d || todayISO }, cd.review));
    setClosing(null);
  };

  /** A Hyperliquid trade, laid out like an entry's row: name, dates and size, side, return and P/L, result. */
  const perpRow = (item: AnyTrade) => {
    const t = item.perp!;
    const isOpen = openId === item.key;
    const isSelected = !!selectedKeys?.has(item.key);
    const linked = entriesByTradeKey?.get(item.key) ?? [];
    return (
      <div key={item.key} className={s.tradeListItem} data-open={isOpen || undefined}>
        <TradeHead
          open={isOpen}
          onClick={() => setOpenId(isOpen ? null : item.key)}
          selected={isSelected}
          selectMode={selectingAny}
          onToggleSelect={onToggleSelect ? () => onToggleSelect(item.key) : undefined}
          dot={HL_COLOR}
          name={t.coin}
          tag={t.side + (t.liquidated ? ', liquidated' : '')}
          line={(t.closed ? `${when(t.opened)} → ${when(t.closed)}` : 'Open since ' + when(t.opened)) + `, ${px(t.maxSize)} @ ${px(t.entry)}`}
          pct={item.ret}
          money={t.closed ? usd(t.pnl, true) : 'Open'}
          review={<ReviewLine item={item} journalCount={linked.length} compact={phone} />}
        />
        {isOpen && (
          <>
            <PerpDetail key={t.id} t={t} note={hl.notes[t.id]} onSave={n => hl.saveNote(t.id, n)} />
            <div style={{ padding: phone ? '0 16px 16px' : '0 20px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <LinkedJournalsBlock entries={linked} onOpenEntry={onOpenJournalEntry} />
              {(onJournalTrade || onLinkTradeToExisting) && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  {onJournalTrade && (
                    <button type="button" className={s.btnOutlineSm} onClick={() => onJournalTrade(item)}>
                      <Icon d={IC.edit} size={13} /> Write in Journal
                    </button>
                  )}
                  {onLinkTradeToExisting && (
                    <button type="button" className={s.textBtnSm} onClick={() => onLinkTradeToExisting(item)}>
                      <Icon d={IC.link} size={13} /> Link to existing
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className={`${s.cardFlush} ${s.txFeed}`}>
        {items.length === 0 && <div style={{ padding: '48px 24px', textAlign: 'center', fontSize: 15, color: C.textMuted }}>No trades match.</div>}
        {items.map(item => {
          if (item.perp) return perpRow(item);
          const t = item.manual!;
          const isOpen = openId === item.key;
          const cl = !!t.ex;
          const last = cl ? t.ex!.px : P.lastOf(t);
          const ret = ((last - t.px) / t.px) * 100 * dirOf(t) * levOf(t);
          const r = rMultiple(t, last);
          const pl = cl ? P.done.find(d => d.t.id === t.id)?.net ?? 0 : P.pos.find(p => p.t.id === t.id)?.pl ?? 0;
          const rr = t.tg && t.sl && (t.px - t.sl) * dirOf(t) > 0 ? (t.tg - t.px) / (t.px - t.sl) : null;
          const cdays = t.cd ? diffDays(today, parseISO(t.cd)) : null;
          const plan: { k: string; v: string; sub: string; ink?: string }[] = [
            { k: t.q !== storedOf(t).q ? 'Avg entry' : 'Entry', v: nat(t.px, t.mk), sub: qtyLabel(t) + (t.q !== storedOf(t).q ? `, ${1 + updates.filter(u => u.tradeId === t.id && isAdd(u)).length} buys` : '') },
            { k: 'Target', v: t.tg ? nat(t.tg, t.mk) : '—', sub: t.tg ? fmtPct(((t.tg - t.px) / t.px) * 100) : 'Not set' },
            { k: 'Stop', v: t.sl ? nat(t.sl, t.mk) : '—', sub: t.sl ? fmtPct(((t.sl - t.px) / t.px) * 100) : 'Not set' },
            { k: 'Reward : risk', v: rr ? rr.toFixed(1) + ' : 1' : '—', sub: rr ? (rr >= 2 ? 'Meets 2 : 1' : 'Below 2 : 1') : 'Needs target and stop', ink: rr && rr < 2 ? C.amberInk : undefined },
            { k: 'Conviction', v: t.cv + ' / 5', sub: t.st },
          ];
          if (levOf(t) > 1) plan.splice(1, 0, { k: 'Leverage', v: levTag(t), sub: 'Liquidation ~' + nat(liqOf(t), t.mk), ink: C.amberInk });
          if (cl) plan.push({ k: 'Exit', v: nat(t.ex!.px, t.mk), sub: fmtD(t.ex!.d) }, { k: 'R multiple', v: r == null ? '—' : fmtR(r), sub: fmtPct(ret), ink: plInk(ret) });
          const catWhen = t.cd
            ? fmtD(t.cd) + (cl ? '' : cdays! > 0 ? `, in ${cdays} days` : cdays === 0 ? ', today' : ', passed')
            : t.cat
              ? 'No date set'
              : 'Add one so the position has a reason to move';

          const raw = storedOf(t);
          const toDisp = (idr: number) => (settings.currency === 'USD' ? idr / settings.fxRate : idr);
          const roc = computeReturnOfCapital({
            initialCostDisplay: toDisp(P.toIdr(totalBoughtCostOf(raw, updates), t.mk)),
            recoveredFromTrimsDisplay: toDisp(P.toIdr(trimmedProceedsOf(raw, updates), t.mk)),
            ticker: t.tk,
            assetCashflows: settings.assetCashflows ?? [],
          });
          const srcKey = settings.tradeSources?.[t.id];
          const srcMeta = srcKey ? IDEA_SOURCES.find(x => x.key === srcKey) : undefined;
          const closePxNum = closing === t.id ? numIn(cd.px, t.mk) : NaN;
          const isClosingLoss = closePxNum > 0 && (closePxNum - t.px) * dirOf(t) < 0;
          const isSelected = !!selectedKeys?.has(item.key);
          const linked = entriesByTradeKey?.get(item.key) ?? [];

          return (
            <div key={t.id} className={s.tradeListItem} data-open={isOpen || undefined}>
              <TradeHead
                open={isOpen}
                onClick={() => {
                  setOpenId(isOpen ? null : item.key);
                  setClosing(null);
                }}
                selected={isSelected}
                selectMode={selectingAny}
                onToggleSelect={onToggleSelect ? () => onToggleSelect(item.key) : undefined}
                dot={MK_COLOR[t.mk]}
                name={t.tk}
                tag={[
                  t.nm || t.mk,
                  t.st,
                  levTag(t),
                  roc.isFreeRoll ? 'Free-Roll Asset' : roc.recoveredPct >= 1 ? `${Math.round(roc.recoveredPct)}% principal back` : '',
                ]
                  .filter(Boolean)
                  .join(', ')}
                line={
                  (cl ? `${fmtD(t.d)} → ${fmtD(t.ex!.d)}` : 'Since ' + fmtD(t.d)) +
                  `, ${qtyLabel(t)} @ ${nat(t.px, t.mk)}` +
                  (cl ? '' : P.hasPrice(t) ? `, now ${nat(last, t.mk)}` : ', no price yet')
                }
                pct={ret}
                money={(cl ? '' : 'Open ') + dS(pl, true)}
                review={<ReviewLine item={item} journalCount={linked.length} compact={phone} />}
              />
              {isOpen && (
                <div className="fade-in" style={{ padding: phone ? '8px 16px 16px' : '8px 20px 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <TradeChartPreview
                    entryPrice={t.px}
                    exitPrice={t.ex?.px ?? null}
                    markPrice={cl ? null : P.lastOf(t)}
                    stopLoss={t.sl ?? null}
                    targetPrice={t.tg ?? null}
                    side={dirOf(t) < 0 ? 'Short' : 'Long'}
                    tf={manualMeta?.[t.id]?.tf}
                    chartUrl={manualMeta?.[t.id]?.chartUrl}
                    onChangeChartUrl={onSaveManualMeta ? url => onSaveManualMeta(t.id, { chartUrl: url }) : undefined}
                  />
                  {(roc.totalRecovered > 0 || srcMeta) && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                      {roc.isFreeRoll ? (
                        <span className={s.badge} style={{ background: C.goodTint, color: C.good, padding: '4px 10px', fontSize: 12.5 }}>
                          Free-Roll Asset · {Math.round(roc.recoveredPct)}% principal recovered
                        </span>
                      ) : roc.totalRecovered > 0 ? (
                        <span className={s.badge} style={{ background: C.skyTint, color: C.sky, padding: '4px 10px', fontSize: 12.5 }}>
                          Return of capital: {Math.round(roc.recoveredPct)}% back
                        </span>
                      ) : null}
                      {srcMeta && (
                        <span
                          className={s.badge}
                          style={{
                            background: srcMeta.group === 'noise' ? C.amberTint : C.divider,
                            color: srcMeta.group === 'noise' ? C.amberInk : C.textSoft,
                            padding: '4px 10px',
                            fontSize: 12.5,
                          }}
                        >
                          Source: {srcMeta.label}
                        </span>
                      )}
                    </div>
                  )}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: '20px 32px' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <span className={s.eyebrow}>Thesis</span>
                      <p style={{ fontSize: 14, lineHeight: 1.55 }}>{t.th || 'No thesis written.'}</p>
                      {t.tags && <span style={{ fontSize: 13, color: C.textMuted }}>Tags: {t.tags}</span>}
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <span className={s.eyebrow}>Catalyst</span>
                      <span style={{ fontSize: 14, fontWeight: 600 }}>{t.cat || 'No catalyst set'}</span>
                      <span style={{ fontSize: 13, color: C.textMuted }}>{catWhen}</span>
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
                    {plan.map(p => (
                      <div key={p.k} style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <span style={{ fontSize: 13, color: C.textMuted }}>{p.k}</span>
                        <span style={{ fontSize: 16, fontWeight: 600, color: p.ink }}>{p.v}</span>
                        <span style={{ fontSize: 13, color: C.textMuted }}>{p.sub}</span>
                      </div>
                    ))}
                  </div>
                  {cl && <ManualReview key={t.id} ex={t.ex!} onSave={ex => onClose(t.id, ex)} />}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <span className={s.eyebrow}>Updates</span>
                    <UpdateTimeline t={storedOf(t)} updates={updates} onOpen={u => setDetail({ t, u })} />
                  </div>
                  <LinkedJournalsBlock entries={linked} onOpenEntry={onOpenJournalEntry} />
                  {closing !== t.id && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      {!cl && (
                        <button type="button" className={s.btnOutlineSm} onClick={() => setForm({ t })}>
                          <Icon d={IC.plus} size={14} /> Add update
                        </button>
                      )}
                      <button type="button" className={s.btnOutlineSm} onClick={() => onEdit(storedOf(t))}>
                        Edit entry
                      </button>
                      {onJournalTrade && (
                        <button type="button" className={s.btnOutlineSm} onClick={() => onJournalTrade(item)}>
                          <Icon d={IC.edit} size={13} /> Write in Journal
                        </button>
                      )}
                      {onLinkTradeToExisting && (
                        <button type="button" className={s.textBtnSm} onClick={() => onLinkTradeToExisting(item)}>
                          <Icon d={IC.link} size={13} /> Link to existing
                        </button>
                      )}
                      {/* Closing is final, so it sits apart from the everyday actions. */}
                      {!cl && (
                        <button type="button" className={s.textBtnSm} onClick={() => startClose(t)} style={{ marginLeft: 'auto' }}>
                          Close trade
                        </button>
                      )}
                    </div>
                  )}
                  {!cl && closing === t.id && (
                    <div style={{ background: C.surface, border: `1.5px solid ${C.accent600}`, borderRadius: 10, padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <span style={{ fontSize: 16, fontWeight: 600 }}>Close {t.tk}</span>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
                        <label className={s.field}>
                          Exit price ({t.mk === 'IDX' ? 'Rp' : '$'})
                          <input
                            className={s.input}
                            inputMode="decimal"
                            value={cd.px}
                            onChange={e => {
                              setCd({ ...cd, px: e.target.value });
                              setErr('');
                            }}
                          />
                        </label>
                        <div className={s.field}>
                          <span>Exit date</span>
                          <DatePicker value={cd.d} onChange={v => setCd({ ...cd, d: v })} ariaLabel="Exit date" />
                        </div>
                      </div>
                      {isClosingLoss && (
                        <div style={{ background: C.amberTint, color: C.amberInk, borderRadius: 10, padding: '10px 14px', fontSize: 13, lineHeight: 1.45 }}>
                          <strong>Turn this loss into an asset:</strong> Before moving on, capture one rule or thesis flaw below so this tuition pays you back on future trades.
                        </div>
                      )}
                      <ReviewFields value={cd.review} onChange={review => setCd({ ...cd, review })} />
                      {err && (
                        <span className={s.error} role="alert">
                          {err}
                        </span>
                      )}
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button type="button" className={s.btnPrimary} onClick={() => saveClose(t)}>
                          Close trade
                        </button>
                        <button type="button" className={s.btnGhost} onClick={() => setClosing(null)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {form && (
        <UpdateForm
          t={storedOf(form.t)}
          avg={form.t.px}
          last={P.lastOf(form.t)}
          editing={form.editing}
          onClose={() => setForm(null)}
          onSave={u => {
            onSaveUpdate(u);
            setForm(null);
          }}
        />
      )}
      {detail && (
        <UpdateDetail
          t={storedOf(detail.t)}
          updates={updates}
          update={detail.u}
          last={P.lastOf(detail.t)}
          onClose={() => setDetail(null)}
          onEdit={() => {
            setForm({ t: detail.t, editing: detail.u });
            setDetail(null);
          }}
          onDelete={() => {
            onDeleteUpdate(detail.u.id);
            setDetail(null);
          }}
        />
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import s from '../../styles/ui.module.css';
import { IC, Icon } from '../../components/Icon';
import { MISTAKES, SETUPS, TIMEFRAMES } from '../../lib/perps';
import { useSettings } from '../../lib/settings';
import { C } from '../../lib/tokens';
import { LessonEditor } from './LessonEditor';
import type { FollowedPlan } from './model';

/**
 * A trade's review, the same for typed-in entries and Hyperliquid trades. `rating` is kept from older reviews but no
 * longer asked: followed plan says the same thing more plainly.
 */
export type ReviewDraft = {
  followed: FollowedPlan | '';
  rating: number;
  setup: string;
  mistakes: string[];
  note: string;
  tf?: string;
  sl?: string;
  tp?: string;
  lev?: string;
  stopSet?: boolean;
  targetSet?: boolean;
  chartUrl?: string;
  autoSl?: number | null;
  autoTp?: number | null;
  autoLev?: number | null;
  autoStopSet?: boolean;
  autoTargetSet?: boolean;
  riskPct?: number | null;
};

export const emptyReview = (): ReviewDraft => ({ followed: '', rating: 0, setup: '', mistakes: [], note: '' });

/** The setups and mistakes shown before "+ more": the ones most reviews use. */
const FIRST_SETUPS = 4;
const FIRST_MISTAKES = 4;

const LESSON_STARTERS = ['Worked because ', "Next time I'll ", 'Felt rushed when '];

/** Followed plan, tags (setup, mistakes, optional timeframe/SL/chart), and a one-line lesson. */
export function ReviewFields({
  value: v,
  onChange,
  showPlanFields = false,
  compact = false,
  statusLabel = '',
  hideChartInput = false,
}: {
  value: ReviewDraft;
  onChange: (v: ReviewDraft) => void;
  showPlanFields?: boolean;
  /** Borderless 3-row layout used inside the expanded Trading Ledger drawer. */
  compact?: boolean;
  /** Optional inline autosave status (`Saving…` / `Saved`) shown at the right end of compact Row 1. */
  statusLabel?: string;
  /** Hide the chart URL input when a dedicated `TradeChartPreview` sits directly above. */
  hideChartInput?: boolean;
}) {
  const { settings, update } = useSettings();
  const set = (patch: Partial<ReviewDraft>) => onChange({ ...v, ...patch });
  const customSetups = settings.customSetups ?? [];
  const allSetups = [...new Set([...SETUPS, ...customSetups, ...(v.setup ? [v.setup] : [])])];
  const setupIdx = allSetups.indexOf(v.setup);
  // Show every tag when a custom/later setup or later mistake is already picked.
  const [more, setMore] = useState(() => setupIdx >= FIRST_SETUPS || customSetups.length > 0 || v.mistakes.some(m => MISTAKES.indexOf(m) >= FIRST_MISTAKES));
  const [addingSetup, setAddingSetup] = useState(false);
  const [newSetup, setNewSetup] = useState('');
  const [tagsOpen, setTagsOpen] = useState(false);
  const [chartOpen, setChartOpen] = useState(() => !!v.chartUrl?.trim());
  const setups = more ? allSetups : allSetups.slice(0, FIRST_SETUPS);
  const mistakes = more ? MISTAKES : MISTAKES.slice(0, FIRST_MISTAKES);

  const commitCustomSetup = () => {
    const name = newSetup.trim();
    if (!name) {
      setAddingSetup(false);
      return;
    }
    if (!allSetups.some(x => x.toLowerCase() === name.toLowerCase())) {
      update({ customSetups: [...customSetups, name] });
    }
    set({ setup: name });
    setNewSetup('');
    setAddingSetup(false);
    setMore(true);
  };

  const stopSetVal = v.stopSet ?? !!v.autoStopSet;
  const targetSetVal = v.targetSet ?? !!v.autoTargetSet;
  const hasChart = !!v.chartUrl?.trim();

  if (compact) {
    return (
      <div className={s.rcReviewCompact}>
        {/* Row 1: Execution strip */}
        <div className={s.rcExecStrip}>
          <div className={s.rcSegSm} role="group" aria-label="Followed plan">
            {(['Yes', 'Partly', 'No'] as const).map(x => (
              <button key={x} type="button" aria-pressed={v.followed === x} onClick={() => set({ followed: v.followed === x ? '' : x })}>
                {x}
              </button>
            ))}
          </div>

          {showPlanFields && (
            <>
              <div className={s.rcTfGroup} role="group" aria-label="Time frame">
                {TIMEFRAMES.map(tf => (
                  <button
                    key={tf}
                    type="button"
                    aria-pressed={v.tf === tf}
                    onClick={() => set({ tf: v.tf === tf ? '' : tf })}
                  >
                    {tf}
                  </button>
                ))}
              </div>
              <label className={s.rcInlineNumChip}>
                <span>SL</span>
                <input
                  inputMode="decimal"
                  value={v.sl ?? ''}
                  onChange={e => {
                    const nextSl = e.target.value;
                    const n = parseFloat(nextSl.replace(/[^\d.]/g, ''));
                    set({ sl: nextSl, ...(Number.isFinite(n) && n > 0 && v.stopSet === false ? { stopSet: true } : {}) });
                  }}
                  placeholder={v.autoSl ? `${v.autoSl}` : 'Price'}
                  aria-label="Stop loss price"
                />
              </label>
              <label className={s.rcInlineNumChip}>
                <span>TP</span>
                <input
                  inputMode="decimal"
                  value={v.tp ?? ''}
                  onChange={e => {
                    const nextTp = e.target.value;
                    const n = parseFloat(nextTp.replace(/[^\d.]/g, ''));
                    set({ tp: nextTp, ...(Number.isFinite(n) && n > 0 && v.targetSet === false ? { targetSet: true } : {}) });
                  }}
                  placeholder={v.autoTp ? `${v.autoTp}` : 'Price'}
                  aria-label="Take profit price"
                />
              </label>
              <input
                className={s.rcInlineLevInput}
                inputMode="decimal"
                value={v.lev ?? ''}
                onChange={e => set({ lev: e.target.value })}
                placeholder={v.autoLev ? `${Math.round(v.autoLev * 10) / 10}x` : 'Lev'}
                aria-label="Leverage override"
                title="Override leverage (e.g. 40 for 40x). Leave blank for automatic."
              />
              <button
                type="button"
                className={s.rcExecPill}
                aria-pressed={stopSetVal}
                title={stopSetVal ? 'Stop loss set' : 'Mark stop loss set'}
                onClick={() => set({ stopSet: !stopSetVal })}
              >
                SL
              </button>
              <button
                type="button"
                className={s.rcExecPill}
                aria-pressed={targetSetVal}
                title={targetSetVal ? 'Target set' : 'Mark target set'}
                onClick={() => set({ targetSet: !targetSetVal })}
              >
                TP
              </button>
            </>
          )}

          {statusLabel && (
            <span style={{ marginLeft: 'auto', flex: 'none' }}>
              <SavedLabel label={statusLabel} />
            </span>
          )}
        </div>

        {/* Row 2: Active tags + collapsible tag & chart toggles */}
        <div className={s.rcTagStrip}>
          {v.setup && (
            <button
              type="button"
              className={s.rcActiveTag}
              onClick={() => set({ setup: '' })}
              title="Remove setup tag"
            >
              <span>{v.setup}</span>
              <Icon d={IC.close} size={11} />
            </button>
          )}
          {v.mistakes.map(m => (
            <button
              key={m}
              type="button"
              className={s.rcActiveTagMistake}
              onClick={() => set({ mistakes: v.mistakes.filter(x => x !== m) })}
              title="Remove mistake tag"
            >
              <span>{m}</span>
              <Icon d={IC.close} size={11} />
            </button>
          ))}
          <button
            type="button"
            className={s.rcTagToggle}
            aria-expanded={tagsOpen}
            onClick={() => setTagsOpen(o => !o)}
          >
            <Icon d={tagsOpen ? IC.close : IC.plus} size={11} />
            <span>{tagsOpen ? 'Done' : 'Tag'}</span>
          </button>
          {showPlanFields && !hideChartInput && (
            <button
              type="button"
              className={s.rcTagToggle}
              data-has={hasChart || undefined}
              aria-expanded={chartOpen}
              onClick={() => setChartOpen(o => !o)}
            >
              <Icon d={IC.trend} size={11} />
              <span>{hasChart ? 'Chart link' : '+ Chart link'}</span>
            </button>
          )}
        </div>

        {tagsOpen && (
          <div className={s.rcTagTray}>
            <div className={s.rcTagTrayGroup}>
              <span className={s.rcTagTrayLabel}>Setup</span>
              <div className={s.tagRow}>
                {setups.map(x => (
                  <button key={x} type="button" className={s.tag} aria-pressed={v.setup === x} onClick={() => set({ setup: v.setup === x ? '' : x })}>
                    {x}
                  </button>
                ))}
                {addingSetup ? (
                  <span className={s.rcInlineAdd}>
                    <input
                      className={s.rcMiniInput}
                      value={newSetup}
                      onChange={e => setNewSetup(e.target.value)}
                      placeholder="e.g. Shark, SFP"
                      aria-label="New setup tag"
                      maxLength={24}
                      autoFocus
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitCustomSetup();
                        } else if (e.key === 'Escape') {
                          setAddingSetup(false);
                          setNewSetup('');
                        }
                      }}
                    />
                    <button type="button" className={s.tagMore} onClick={commitCustomSetup}>
                      Add
                    </button>
                  </span>
                ) : (
                  <button type="button" className={s.tagMore} onClick={() => setAddingSetup(true)} title="Add a custom setup name">
                    + Setup
                  </button>
                )}
              </div>
            </div>
            <div className={s.rcTagTrayGroup}>
              <span className={s.rcTagTrayLabel}>Mistake</span>
              <div className={s.tagRow}>
                {mistakes.map(x => {
                  const on = v.mistakes.includes(x);
                  return (
                    <button
                      key={x}
                      type="button"
                      className={s.tag}
                      data-mistake
                      aria-pressed={on}
                      onClick={() => set({ mistakes: on ? v.mistakes.filter(m => m !== x) : [...v.mistakes, x] })}
                    >
                      {x}
                    </button>
                  );
                })}
                <button type="button" className={s.tagMore} onClick={() => setMore(!more)} aria-expanded={more}>
                  {more ? 'Fewer' : '+ more'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Row 3: Lesson + optional Chart URL */}
        <div className={s.rcLessonWrap}>
          <LessonEditor
            value={v.note}
            onChange={next => set({ note: next })}
            compact
            placeholder="Lesson… (bold, bullets, numbered lists)"
            starters={LESSON_STARTERS}
          />
          {showPlanFields && !hideChartInput && chartOpen && (
            <input
              className={s.rcLessonInput}
              type="text"
              inputMode="url"
              value={v.chartUrl ?? ''}
              onChange={e => set({ chartUrl: e.target.value })}
              placeholder="https://www.tradingview.com/x/..."
              aria-label="TradingView chart URL"
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={s.reviewForm}>
      <div className={s.reviewRow}>
        <span className={s.reviewLabel}>Followed plan?</span>
        <div className={s.segment} role="group" aria-label="Followed plan">
          {(['Yes', 'Partly', 'No'] as const).map(x => (
            <button key={x} type="button" aria-pressed={v.followed === x} onClick={() => set({ followed: v.followed === x ? '' : x })}>
              {x}
            </button>
          ))}
        </div>
      </div>
      <div className={s.reviewRow}>
        <span className={s.reviewLabel}>Tags</span>
        <div className={s.tagRow} role="group" aria-label="Setup and mistakes">
          {setups.map(x => (
            <button key={x} type="button" className={s.tag} aria-pressed={v.setup === x} onClick={() => set({ setup: v.setup === x ? '' : x })}>
              {x}
            </button>
          ))}
          {addingSetup ? (
            <span className={s.rcInlineAdd}>
              <input
                className={s.rcMiniInput}
                value={newSetup}
                onChange={e => setNewSetup(e.target.value)}
                placeholder="e.g. Shark, SFP"
                aria-label="New setup tag"
                maxLength={24}
                autoFocus
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitCustomSetup();
                  } else if (e.key === 'Escape') {
                    setAddingSetup(false);
                    setNewSetup('');
                  }
                }}
              />
              <button type="button" className={s.tagMore} onClick={commitCustomSetup}>
                Add
              </button>
            </span>
          ) : (
            <button type="button" className={s.tagMore} onClick={() => setAddingSetup(true)} title="Add a custom setup name">
              + Setup
            </button>
          )}
          <span className={s.tagDivider} aria-hidden="true" />
          {mistakes.map(x => {
            const on = v.mistakes.includes(x);
            return (
              <button
                key={x}
                type="button"
                className={s.tag}
                data-mistake
                aria-pressed={on}
                onClick={() => set({ mistakes: on ? v.mistakes.filter(m => m !== x) : [...v.mistakes, x] })}
              >
                {x}
              </button>
            );
          })}
          <button type="button" className={s.tagMore} onClick={() => setMore(!more)} aria-expanded={more}>
            {more ? 'Fewer' : '+ more'}
          </button>
        </div>
      </div>
      {showPlanFields && (
        <>
          <div className={s.reviewRow}>
            <span className={s.reviewLabel}>Time frame</span>
            <div className={s.tagRow} role="group" aria-label="Time frame">
              {TIMEFRAMES.map(tf => (
                <button
                  key={tf}
                  type="button"
                  className={s.tag}
                  aria-pressed={v.tf === tf}
                  onClick={() => set({ tf: v.tf === tf ? '' : tf })}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>
          <div className={s.reviewRow}>
            <span className={s.reviewLabel}>Execution</span>
            <div className={s.rcExecFields}>
              <label className={s.rcFieldChip}>
                <span>Stop loss</span>
                <input
                  className={s.rcFieldInput}
                  inputMode="decimal"
                  value={v.sl ?? ''}
                  onChange={e => {
                    const nextSl = e.target.value;
                    const n = parseFloat(nextSl.replace(/[^\d.]/g, ''));
                    set({ sl: nextSl, ...(Number.isFinite(n) && n > 0 && v.stopSet === false ? { stopSet: true } : {}) });
                  }}
                  placeholder={v.autoSl ? `Auto ${v.autoSl}` : 'Price'}
                  aria-label="Stop loss price"
                />
              </label>
              <label className={s.rcFieldChip}>
                <span>Take profit</span>
                <input
                  className={s.rcFieldInput}
                  inputMode="decimal"
                  value={v.tp ?? ''}
                  onChange={e => {
                    const nextTp = e.target.value;
                    const n = parseFloat(nextTp.replace(/[^\d.]/g, ''));
                    set({ tp: nextTp, ...(Number.isFinite(n) && n > 0 && v.targetSet === false ? { targetSet: true } : {}) });
                  }}
                  placeholder={v.autoTp ? `Auto ${v.autoTp}` : 'Price'}
                  aria-label="Take profit price"
                />
              </label>
              <button
                type="button"
                className={s.tag}
                aria-pressed={stopSetVal}
                onClick={() => set({ stopSet: !stopSetVal })}
              >
                Stop set {stopSetVal ? 'YES' : 'NO'}
              </button>
              <button
                type="button"
                className={s.tag}
                aria-pressed={targetSetVal}
                onClick={() => set({ targetSet: !targetSetVal })}
              >
                Target set {targetSetVal ? 'YES' : 'NO'}
              </button>
            </div>
          </div>
          {!hideChartInput && (
            <div className={s.reviewRow}>
              <span className={s.reviewLabel}>Chart URL</span>
              <input
                className={s.input}
                type="text"
                inputMode="url"
                value={v.chartUrl ?? ''}
                onChange={e => set({ chartUrl: e.target.value })}
                placeholder="https://www.tradingview.com/x/..."
                aria-label="TradingView chart URL"
                style={{ flex: 1, minHeight: 34, padding: '6px 10px', fontSize: 13 }}
              />
            </div>
          )}
        </>
      )}
      <div className={s.reviewRow}>
        <span className={s.reviewLabel}>Lesson</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <LessonEditor
            value={v.note}
            onChange={next => set({ note: next })}
            placeholder="What you'd repeat or change (supports bold, bullets, lists)"
            starters={LESSON_STARTERS}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Saves a review as you go: taps at once, typing after a short pause. Shows "Saving…" / "Saved".
 * `save` gets the draft; give the component a `key` per trade so another trade starts fresh.
 */
export function useAutosave(initial: ReviewDraft, save: (d: ReviewDraft) => void) {
  const [draft, setDraft] = useState(initial);
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const last = useRef(JSON.stringify(initial));
  const saveRef = useRef(save);
  saveRef.current = save;
  const pending = useRef<ReviewDraft | null>(null);
  const flush = () => {
    const d = pending.current;
    pending.current = null;
    if (!d) return;
    const json = JSON.stringify(d);
    if (json !== last.current) {
      last.current = json;
      saveRef.current(d);
    }
  };
  const change = (d: ReviewDraft) => {
    const typing = d.note !== draft.note || d.sl !== draft.sl || d.tp !== draft.tp || d.lev !== draft.lev || d.chartUrl !== draft.chartUrl;
    setDraft(d);
    pending.current = d;
    clearTimeout(timer.current);
    setState('saving');
    timer.current = setTimeout(
      () => {
        flush();
        setState('saved');
      },
      typing ? 700 : 0,
    );
  };
  // Closing the trade (or moving on) before the pause ends still saves what was typed.
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      flush();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const label = state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : '';
  return { draft, change, label };
}

export const SavedLabel = ({ label }: { label: string }) => (label ? <span style={{ fontSize: 12, color: label === 'Saved' ? C.good : C.textMuted }}>{label}</span> : null);

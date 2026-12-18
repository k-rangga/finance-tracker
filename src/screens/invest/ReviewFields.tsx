import { useEffect, useRef, useState } from 'react';
import s from '../../styles/ui.module.css';
import { MISTAKES, SETUPS, TIMEFRAMES } from '../../lib/perps';
import { useSettings } from '../../lib/settings';
import { C } from '../../lib/tokens';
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
  stopSet?: boolean;
  targetSet?: boolean;
  chartUrl?: string;
  autoSl?: number | null;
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
}: {
  value: ReviewDraft;
  onChange: (v: ReviewDraft) => void;
  showPlanFields?: boolean;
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
  const setups = more ? allSetups : allSetups.slice(0, FIRST_SETUPS);
  const mistakes = more ? MISTAKES : MISTAKES.slice(0, FIRST_MISTAKES);
  const note = useRef<HTMLTextAreaElement>(null);
  // The lesson box grows with what's typed, from one line.
  useEffect(() => {
    const el = note.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 2 + 'px';
  }, [v.note]);

  const appendStarter = (s0: string) => {
    const cur = v.note.trimEnd();
    set({ note: cur ? `${cur} ${s0}` : s0 });
    note.current?.focus();
  };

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
                  onChange={e => set({ sl: e.target.value })}
                  placeholder={v.autoSl ? `Auto ${v.autoSl}` : 'Price'}
                  aria-label="Stop loss price"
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
        </>
      )}
      <div className={s.reviewRow}>
        <span className={s.reviewLabel}>Lesson</span>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <textarea
            ref={note}
            className={s.input}
            rows={1}
            value={v.note}
            onChange={e => set({ note: e.target.value })}
            placeholder="One line: what you'd repeat or change"
            style={{ resize: 'none', minHeight: 40, padding: '9px 12px', width: '100%' }}
          />
          {!v.note.trim() && (
            <div className={s.invStarterRow}>
              {LESSON_STARTERS.map(st => (
                <button key={st} type="button" className={s.invStarterChip} onClick={() => appendStarter(st)}>
                  + {st.trim()}…
                </button>
              ))}
            </div>
          )}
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
    const typing = d.note !== draft.note || d.sl !== draft.sl || d.chartUrl !== draft.chartUrl;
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

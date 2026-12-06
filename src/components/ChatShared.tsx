import { useState, type ReactNode } from 'react';
import s from '../styles/ui.module.css';
import {
  friendlyErrorDetail,
  type AppliedActionState,
  type AppliedActionUndo,
  type ChatAction,
} from '../lib/chat';
import type { TxView } from '../lib/budget';
import { useData } from '../lib/data';
import { useSettings } from '../lib/settings';
import { useSetLimits } from '../lib/limits';
import { onVercel } from '../lib/supabase';
import { C } from '../lib/tokens';
import { CATEGORIES, categoryByName, categoryLabel, OTHER_CATEGORIES } from '../data/categories';
import { merchantKey } from '../data/transactions';
import { tidyName, toISO } from '../lib/format';
import { startChallenge } from '../screens/categoriesExtras';

/** What Maxie is doing, by how long it's been working: warm and grounded, zero emojis. */
export const thinkingLabel = (secs: number, deep = false) =>
  secs < 2
    ? deep
      ? 'Taking a closer look…'
      : 'Checking your cycle…'
    : secs < 5
      ? deep
        ? 'Spotting patterns in your cycle…'
        : 'Checking the numbers…'
      : secs < 10
        ? deep
          ? 'Weighing the trade-offs…'
          : 'Putting it together…'
        : secs < 20
          ? 'Almost there…'
          : 'Still working — deeper analysis can take a little longer…';

/** Three small crescents that blink in turn (Maxie ThinkingIndicator). */
export function ThinkingArcs() {
  return (
    <span className={s.thinkArcs} aria-hidden="true">
      {[0, 1, 2].map(i => (
        <svg key={i} className={s.thinkArc} style={{ animationDelay: i * 180 + 'ms' }} width={14} height={8} viewBox="0 0 14 8">
          <path d="M2 2q5 5 10 0" />
        </svg>
      ))}
    </span>
  );
}

/** Gemini's text: headings, Markdown tables, "- " bullets, "1. " numbered lists, **bold**, *italic*, and `code`. */
export function Rich({ text }: { text: string }) {
  const inline = (line: string): ReactNode[] => {
    const tokens = line.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`)/g);
    return tokens.map((part, i) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>;
      if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={i}>{part.slice(1, -1)}</em>;
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2)
        return (
          <code key={i} className={s.chatCode}>
            {part.slice(1, -1)}
          </code>
        );
      return part;
    });
  };
  const splitRow = (line: string) =>
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map(c => c.trim());
  const isSep = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);
  const isTableRow = (line: string) => line.includes('|') && splitRow(line).length >= 2;

  const raw = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  for (let i = 0; i < raw.length; i++) {
    const l = raw[i];
    if (!l.trim()) continue;
    if (i + 1 < raw.length && isTableRow(l) && isSep(raw[i + 1])) {
      const headers = splitRow(l);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < raw.length && raw[j].trim() && isTableRow(raw[j])) {
        rows.push(splitRow(raw[j]));
        j++;
      }
      blocks.push(
        <div key={`tbl-${i}`} className={s.chatTableWrap}>
          <table className={s.chatTable}>
            <thead>
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi}>{inline(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => (
                    <td key={ci}>{inline(r[ci] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      i = j - 1;
      continue;
    }
    const heading = l.match(/^\s*#{1,3}\s+(.+)/);
    if (heading) {
      blocks.push(
        <p key={i} className={s.chatRichHeading}>
          {inline(heading[1])}
        </p>,
      );
      continue;
    }
    if (/^\s*[-*•]\s+/.test(l)) {
      blocks.push(
        <div key={i} style={{ display: 'flex', gap: 8 }}>
          <span aria-hidden="true">•</span>
          <span>{inline(l.replace(/^\s*[-*•]\s+/, ''))}</span>
        </div>,
      );
      continue;
    }
    const numbered = l.match(/^\s*(\d+\.)\s+(.+)/);
    if (numbered) {
      blocks.push(
        <div key={i} style={{ display: 'flex', gap: 8 }}>
          <span style={{ fontWeight: 600, flex: 'none', minWidth: 18 }}>{numbered[1]}</span>
          <span>{inline(numbered[2])}</span>
        </div>,
      );
      continue;
    }
    blocks.push(
      <p key={i} style={{ margin: 0 }}>
        {inline(l)}
      </p>,
    );
  }
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>{blocks}</div>;
}

export function Problem({ p, onRetry }: { p: { kind: string; detail?: string }; onRetry: () => void }) {
  const where = onVercel ? 'Vercel → Project Settings → Environment Variables' : 'Apps Script editor → Project Settings → Script properties';
  if (p.kind === 'no_key')
    return (
      <div className={s.chatNote}>
        <strong>Maxie isn't set up yet.</strong>
        <span>
          Create an API key in Google AI Studio, then open <strong>{where}</strong> and add <code>GEMINI_API_KEY</code>. Then ask again.
        </span>
      </div>
    );
  if (p.kind === 'quota')
    return (
      <div className={s.chatNote}>
        <strong>I've hit my Gemini limit for now.</strong>
        <span>The free Gemini key allows only so many questions a minute and a day. Try again in a minute.</span>
        <button type="button" className={s.textBtnSm} onClick={onRetry} style={{ alignSelf: 'flex-start', padding: 0 }}>
          Try again
        </button>
      </div>
    );
  if (p.kind === 'slow')
    return (
      <div className={s.chatNote}>
        <strong>Maxie is taking too long.</strong>
        <span>
          Try asking again in a moment. You can also set <code>GEMINI_MODEL</code> = <code>gemini-3.5-flash-lite</code> in{' '}
          <strong>{where}</strong>.
        </span>
        <button type="button" className={s.textBtnSm} onClick={onRetry} style={{ alignSelf: 'flex-start', padding: 0 }}>
          Try again
        </button>
      </div>
    );
  if (p.kind === 'busy')
    return (
      <div className={s.chatNote}>
        <strong>Maxie's a little swamped right now.</strong>
        <span>Lots of people are chatting with Gemini at the moment. I tried a few times, so give it a minute and we'll go again.</span>
        <button type="button" className={s.textBtnSm} onClick={onRetry} style={{ alignSelf: 'flex-start', padding: 0 }}>
          Try again
        </button>
      </div>
    );
  const detail = friendlyErrorDetail(p.detail);
  return (
    <div className={s.chatNote}>
      <strong>{p.kind === 'blocked' ? "Hmm, I can't answer that one." : "Oops, my answer got lost on the way."}</strong>
      <span>{p.kind === 'blocked' ? 'Try asking it a little differently.' : "It's not you, it's the connection. Let's try that again."}</span>
      {detail && <span className={s.chatNoteDetail}>{detail}</span>}
      <button type="button" className={s.textBtnSm} onClick={onRetry} style={{ alignSelf: 'flex-start', padding: 0 }}>
        Try again
      </button>
    </div>
  );
}

/** Category names as the app has them (Gemini may change the case); undefined when there's no such category. */
const known = (name: string | undefined) => [...CATEGORIES.map(c => c.name), ...OTHER_CATEGORIES].find(n => n.toLowerCase() === (name ?? '').trim().toLowerCase());

type PreparedAction = {
  title: ReactNode;
  preview?: string;
  why?: string;
  apply: () => AppliedActionState;
};

/** Resolve an AI-proposed action against real data, returning null if it doesn't match cleanly. */
function usePrepareAction(allTxs: TxView[]) {
  const { settings, update, short, ofIncome } = useSettings();
  const { rules, ruleSubs, subs, setRules, setSub, setOverride } = useData();
  const setLimits = useSetLimits();
  const subOf = (cat: string, sub?: string | null) => (sub ? settings.subcategories[cat]?.find(x => x.toLowerCase() === sub.trim().toLowerCase()) : undefined);

  const undoApplied = (u?: AppliedActionUndo) => {
    if (!u) return;
    if (u.type === 'rule') {
      if (u.prev) setRules({ [u.prev[0]]: u.prev[1] }, { [u.prev[0]]: u.prevSub });
      else setRules({ [u.key]: null });
      return;
    }
    if (u.type === 'recategorize') {
      u.items.forEach(x => {
        setOverride(x.id, x.rawCat, x.prevCat);
        setSub(x.planOf ?? x.id, x.prevSub);
      });
      return;
    }
    if (u.type === 'move_limit') {
      setLimits({ [u.to]: u.toPct, [u.from]: u.fromPct });
      return;
    }
    if (u.type === 'challenge') {
      const rest = (settings.challenges ?? []).filter(c => c.category !== u.category);
      update({ challenges: u.prev ? [...rest, u.prev] : rest });
      return;
    }
    if (u.type === 'wishlist') {
      update({ wishlist: (settings.wishlist ?? []).filter(w => w.id !== u.id) });
      return;
    }
    if (u.type === 'pay_yourself_first') {
      update({ savingsPct: u.prevSave, investPct: u.prevInv });
    }
  };

  const prepare = (a: ChatAction, applied?: AppliedActionState): PreparedAction | null => {
    if (a.type === 'rule') {
      const cat = known(a.category);
      const key = merchantKey(a.merchant ?? '');
      if (!cat || !key) return null;
      const sub = subOf(cat, a.sub);
      return {
        title: (
          <>
            Always put <strong>{a.merchant}</strong> in <strong>{categoryLabel(cat)}{sub ? ' › ' + sub : ''}</strong>
          </>
        ),
        preview: applied?.preview,
        why: a.why,
        apply: () => {
          const prev = Object.entries(rules).find(([m]) => merchantKey(m) === key);
          const prevSub = Object.entries(ruleSubs).find(([m]) => merchantKey(m) === key)?.[1] ?? null;
          setRules({ [key]: cat }, { [key]: sub ?? null });
          return {
            appliedAt: new Date().toISOString(),
            undo: { type: 'rule', key, ...(prev ? { prev: [prev[0], prev[1]] as [string, string] } : {}), prevSub },
          };
        },
      };
    }
    if (a.type === 'recategorize') {
      const cat = known(a.category);
      const txs = (a.txIds ?? []).map(id => allTxs.find(t => t.id === id)).filter((t): t is TxView => !!t && !t.isCcPayment);
      if (!cat || (!txs.length && !applied)) return null;
      const sub = subOf(cat, a.sub);
      const count = txs.length || a.txIds?.length || 0;
      return {
        title: (
          <>
            Move {txs.length === 1 ? <strong>{tidyName(txs[0].title)}</strong> : <strong>{count} transactions</strong>} to{' '}
            <strong>
              {categoryLabel(cat)}
              {sub ? ' › ' + sub : ''}
            </strong>
          </>
        ),
        preview: applied?.preview,
        why: a.why,
        apply: () => {
          const before = txs.map(t => ({
            id: t.id,
            rawCat: t.category,
            planOf: t.plan?.of ?? null,
            prevCat: t.cat,
            prevSub: subs[t.plan?.of ?? t.id] ?? null,
          }));
          for (const t of txs) {
            setOverride(t.id, t.category, cat);
            setSub(t.plan?.of ?? t.id, sub ?? null);
          }
          return {
            appliedAt: new Date().toISOString(),
            undo: { type: 'recategorize', items: before },
          };
        },
      };
    }
    if (a.type === 'move_limit') {
      const from = categoryByName(known(a.from) ?? '');
      const to = categoryByName(known(a.to) ?? '');
      const onePct = ofIncome(1);
      if (!from || !to || from === to || from.type !== 'variable' || to.type !== 'variable' || !(onePct > 0)) return null;
      const fromLimit = ofIncome(from.limitPct);
      const toLimit = ofIncome(to.limitPct);
      const rawAmount = Number(a.amount) || 0;
      const amount = applied ? rawAmount : Math.min(rawAmount, fromLimit);
      if (!(amount > 0)) return null;
      const preview =
        applied?.preview ??
        `${from.name}: ${short(fromLimit)} → ${short(Math.max(0, fromLimit - amount))}, ${to.name}: ${short(toLimit)} → ${short(toLimit + amount)}`;
      return {
        title: (
          <>
            Move <strong>{short(amount)}</strong> of limit from <strong>{from.name}</strong> to <strong>{to.name}</strong>
          </>
        ),
        preview,
        why: a.why,
        apply: () => {
          const pct = Math.ceil((amount / onePct) * 100) / 100;
          setLimits({ [to.name]: to.limitPct + pct, [from.name]: Math.max(0, from.limitPct - pct) });
          return {
            appliedAt: new Date().toISOString(),
            preview,
            undo: { type: 'move_limit', from: from.name, fromPct: from.limitPct, to: to.name, toPct: to.limitPct },
          };
        },
      };
    }
    if (a.type === 'challenge') {
      const cat = categoryByName(known(a.category) ?? '');
      if (!cat || cat.type !== 'variable') return null;
      const preview = applied?.preview ?? `7 days starting today — spend nothing on ${cat.name} to earn a keepsake.`;
      return {
        title: (
          <>
            Start a 7-day no-spend challenge for <strong>{cat.name}</strong>
          </>
        ),
        preview,
        why: a.why,
        apply: () => {
          const prevList = settings.challenges ?? [];
          const prevItem = prevList.find(c => c.category === cat.name) ?? null;
          const next = [...prevList.filter(c => c.category !== cat.name), startChallenge(cat.name, new Date())];
          update({ challenges: next });
          return {
            appliedAt: new Date().toISOString(),
            preview,
            undo: { type: 'challenge', category: cat.name, prev: prevItem },
          };
        },
      };
    }
    if (a.type === 'wishlist') {
      const name = String(a.name ?? '').trim().slice(0, 60);
      const amount = Math.max(0, Math.round(Number(a.amount) || 0));
      const coolDays = Math.max(1, Math.min(90, Math.round(Number(a.coolDays) || 3)));
      if (!name || !(amount > 0)) return null;
      const preview = applied?.preview ?? `${coolDays}-day pause before buying — fund from assets or surplus, not impulse.`;
      return {
        title: (
          <>
            Pause <strong>{name}</strong> ({short(amount)}) in Cooling-Off Wishlist
          </>
        ),
        preview,
        why: a.why,
        apply: () => {
          const prev = settings.wishlist ?? [];
          const id = 'wl_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
          const next = [
            { id, name, amount, addedAt: toISO(new Date()), coolDays, fundingMode: 'assets' as const, status: 'cooling' as const },
            ...prev,
          ];
          update({ wishlist: next });
          return {
            appliedAt: new Date().toISOString(),
            preview,
            undo: { type: 'wishlist', id },
          };
        },
      };
    }
    if (a.type === 'pay_yourself_first') {
      const rawSave = a.savingsPct != null && isFinite(Number(a.savingsPct)) ? Math.max(0, Math.min(90, Math.round(Number(a.savingsPct)))) : undefined;
      const rawInv = a.investPct != null && isFinite(Number(a.investPct)) ? Math.max(0, Math.min(90, Math.round(Number(a.investPct)))) : undefined;
      const saveChanged = rawSave != null && rawSave !== settings.savingsPct;
      const invChanged = rawInv != null && rawInv !== settings.investPct;
      if (!applied && !saveChanged && !invChanged) return null;
      const parts: string[] = [];
      if (saveChanged) parts.push(`Savings ${settings.savingsPct}% → ${rawSave}%`);
      if (invChanged) parts.push(`Invest ${settings.investPct}% → ${rawInv}%`);
      const preview = applied?.preview ?? (parts.join(', ') || 'Updated Pay-Yourself-First targets');
      return {
        title: <>Update Pay-Yourself-First targets</>,
        preview,
        why: a.why,
        apply: () => {
          const prevSave = settings.savingsPct;
          const prevInv = settings.investPct;
          update({
            ...(saveChanged ? { savingsPct: rawSave } : {}),
            ...(invChanged ? { investPct: rawInv } : {}),
          });
          return {
            appliedAt: new Date().toISOString(),
            preview,
            undo: { type: 'pay_yourself_first', prevSave, prevInv },
          };
        },
      };
    }
    return null;
  };

  return { prepare, undoApplied };
}

/** One or more suggested changes on a reply; adds a one-tap "Apply all" when 2+ valid actions are shown. */
export function ActionGroup({
  actions,
  applied,
  onAppliedChange,
  allTxs,
}: {
  actions: ChatAction[];
  applied?: Record<number, AppliedActionState>;
  onAppliedChange: (next: Record<number, AppliedActionState>) => void;
  allTxs: TxView[];
}) {
  const { prepare, undoApplied } = usePrepareAction(allTxs);
  const appliedMap = applied ?? {};
  const items = actions
    .map((a, idx) => ({ idx, prepared: prepare(a, appliedMap[idx]) }))
    .filter((x): x is { idx: number; prepared: PreparedAction } => !!x.prepared);
  if (!items.length) return null;

  const remaining = items.filter(x => !appliedMap[x.idx]);
  const applyOne = (idx: number, fn: () => AppliedActionState) => onAppliedChange({ ...appliedMap, [idx]: fn() });
  const undoOne = (idx: number) => {
    const entry = appliedMap[idx];
    undoApplied(entry?.undo);
    const next = { ...appliedMap };
    delete next[idx];
    onAppliedChange(next);
  };
  const applyAll = () => {
    const added: Record<number, AppliedActionState> = {};
    for (const x of remaining) added[x.idx] = x.prepared.apply();
    onAppliedChange({ ...appliedMap, ...added });
  };
  const undoAll = () => {
    for (const x of [...items].reverse()) undoApplied(appliedMap[x.idx]?.undo);
    onAppliedChange({});
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {items.length >= 2 && (
        <div className={s.chatActionBatch}>
          <span style={{ fontSize: 12, color: C.textMuted, marginRight: 'auto' }}>{items.length} suggested changes</span>
          {remaining.length > 0 ? (
            <button type="button" className={s.btnPrimarySm} onClick={applyAll}>
              Apply all ({remaining.length})
            </button>
          ) : (
            <button type="button" className={s.textBtnSm} style={{ padding: 0 }} onClick={undoAll}>
              Undo all
            </button>
          )}
        </div>
      )}
      {items.map(({ idx, prepared }) => {
        const entry = appliedMap[idx];
        return (
          <ActionCardView
            key={idx}
            prepared={prepared}
            done={!!entry}
            canUndo={!entry || !!entry.undo}
            onApply={() => applyOne(idx, prepared.apply)}
            onUndo={() => undoOne(idx)}
          />
        );
      })}
    </div>
  );
}

function ActionCardView({
  prepared,
  done,
  canUndo = true,
  onApply,
  onUndo,
}: {
  prepared: PreparedAction;
  done: boolean;
  canUndo?: boolean;
  onApply: () => void;
  onUndo: () => void;
}) {
  return (
    <div className={s.chatAction}>
      <span style={{ fontSize: 14 }}>{prepared.title}</span>
      {prepared.preview && <span className={s.chatActionPreview}>{prepared.preview}</span>}
      {prepared.why && <span style={{ fontSize: 13, color: C.textMuted }}>{prepared.why}</span>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {!done ? (
          <button type="button" className={s.btnPrimarySm} onClick={onApply}>
            Apply
          </button>
        ) : (
          <>
            <span className={s.mxTag} data-tone="success">
              Done — all tidy.
            </span>
            {canUndo && (
              <button type="button" className={s.textBtnSm} onClick={onUndo}>
                Undo
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** A single change Gemini suggests (used by ActionPlan): what it does and why, Apply, then Undo. */
export function ActionCard({ action: a, allTxs }: { action: ChatAction; allTxs: TxView[] }) {
  const { prepare, undoApplied } = usePrepareAction(allTxs);
  const [applied, setApplied] = useState<AppliedActionState | null>(null);
  const prepared = prepare(a, applied ?? undefined);
  if (!prepared) return null;
  return (
    <ActionCardView
      prepared={prepared}
      done={!!applied}
      canUndo={!applied || !!applied.undo}
      onApply={() => setApplied(prepared.apply())}
      onUndo={() => {
        undoApplied(applied?.undo);
        setApplied(null);
      }}
    />
  );
}

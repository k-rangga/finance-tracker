import { run } from './gas';
import { accessToken, onVercel } from './supabase';
import { spendWindows, todayRoom, type Budget, type TxView } from './budget';
import type { Cycle } from './cycle';
import type { MaxieInsightLevel, Settings } from './settings';
import { tidyName, toISO } from './format';
import { CATEGORIES, OTHER_CATEGORIES } from '../data/categories';
import { merchantKey } from '../data/transactions';
import type { FixedBillStatus } from './fixedBills';
import { paceInsight, weekendSafeSplit } from './pace';
import type { FortAssetsAlert, ImpulseSummary, LifestyleCreepSignal, WealthSnapshot } from './wealth';
import type { WhatIfResult, WhatIfSpec } from './whatIf';
import { categoriesInText, categoryMathForPrompt, type CategoryMath } from './categoryMath';

/** A change Gemini suggests; shown as a card you apply yourself (see askGemini_ in apps-script/Gemini.js). */
export type ChatAction =
  | { type: 'rule'; merchant: string; category: string; sub?: string | null; why?: string }
  | { type: 'recategorize'; txIds: string[]; category: string; sub?: string | null; why?: string }
  | { type: 'move_limit'; from: string; to: string; amount: number; why?: string }
  | { type: 'challenge'; category: string; why?: string }
  | { type: 'wishlist'; name: string; amount: number; coolDays?: number; why?: string }
  | { type: 'pay_yourself_first'; savingsPct?: number; investPct?: number; why?: string };

/** Serializable undo payload so applied suggestion cards stay applied and undoable across page refreshes. */
export type AppliedActionUndo =
  | { type: 'rule'; key: string; prev?: [string, string]; prevSub: string | null }
  | { type: 'recategorize'; items: Array<{ id: string; rawCat: string; planOf: string | null; prevCat: string; prevSub: string | null }> }
  | { type: 'move_limit'; from: string; fromPct: number; to: string; toPct: number }
  | { type: 'challenge'; category: string; prev?: { category: string; start: string; days?: number; kind?: 'nospend' | 'beat_last'; target?: number } | null }
  | { type: 'wishlist'; id: string }
  | { type: 'pay_yourself_first'; prevSave: number; prevInv: number };

export type AppliedActionState = {
  appliedAt: string;
  preview?: string;
  undo?: AppliedActionUndo;
};

/** Serializable undo payload for applied What-If projections (spending pockets, wishlist, PYF, challenge). */
export type AppliedScenarioUndo =
  | { type: 'pockets'; prevPcts: Record<string, number> }
  | { type: 'wishlist'; id: string }
  | { type: 'pyf'; prevSave: number; prevInv: number }
  | { type: 'challenge'; category: string; prev?: { category: string; start: string; days?: number; kind?: 'nospend' | 'beat_last'; target?: number } | null };

export type AppliedScenarioState = {
  appliedAt: string;
  summary: string;
  celebration: string;
  spec: WhatIfSpec;
  undo?: AppliedScenarioUndo;
};

/** Receipt or bank screenshot attached to a user prompt for multimodal Gemini analysis. */
export type ChatAttachment = {
  name: string;
  mimeType: string;
  dataUrl: string;
};

export type SavedMemoryProposal = {
  text: string;
  tag?: string;
};

/** A reply also carries the model that wrote it, suggested next questions, husky mood, and your thumbs up or down once rated. */
export type ChatMessage = {
  role: 'user' | 'model';
  text: string;
  attachment?: ChatAttachment;
  actions?: ChatAction[];
  appliedActions?: Record<number, AppliedActionState>;
  savedMemories?: Array<{ id: string; text: string; tag?: string }>;
  scenario?: WhatIfSpec;
  appliedScenario?: AppliedScenarioState;
  /** Exact per-category numbers behind the answer (see categoryMath.ts), shown as a small card. */
  categoryMath?: CategoryMath;
  followUps?: string[];
  mood?: 'happy' | 'curious' | 'steady';
  model?: string;
  rating?: 'up' | 'down';
};

export type ChatAnswer =
  | {
      reply: string;
      actions: ChatAction[];
      memories?: SavedMemoryProposal[];
      followUps?: string[];
      mood?: 'happy' | 'curious' | 'steady';
      model?: string;
      promptTokens?: number;
      scenario?: WhatIfSpec;
    }
  | { error: 'no_key' | 'api' | 'blocked' | 'quota' | 'busy'; detail?: string };

/**
 * Safety net: if a model ever places follow-up questions as trailing bullet lines inside `reply`,
 * pull them out into `followUps` so they always render as tappable chips instead of plain bullets.
 */
export function extractFollowUps(rawReply: string, existing?: string[]): { reply: string; followUps: string[] } {
  // A reply that is still the model's raw JSON (cut off mid-answer, or saved before this fix): read what's there.
  const salvaged = salvageReplyJson(rawReply);
  if (salvaged) {
    rawReply = salvaged.reply;
    existing = [...(existing ?? []), ...salvaged.followUps];
  }
  const cleanChip = (s: string) => s.replace(/^[-*•]\s+|\d+[.)]\s+/, '').replace(/^["'“]|["'”]$/g, '').trim();
  const base = (existing ?? []).map(cleanChip).filter(x => x && x.length <= 75);
  const lines = String(rawReply || '').replace(/\r\n/g, '\n').split('\n');
  const pulled: string[] = [];
  let end = lines.length;
  while (end > 0 && !lines[end - 1].trim()) end--;
  while (end > 0) {
    const line = lines[end - 1].trim();
    const m = line.match(/^(?:[-*•]|\d+[.)])\s+(.+\?)$/);
    if (!m) break;
    const q = cleanChip(m[1]);
    if (!q || q.length > 75) break;
    pulled.unshift(q);
    end--;
  }
  if (pulled.length > 0 && end > 0) {
    // Drop blank lines and optional lead-in lines like "Want to check next:" directly above pulled questions.
    let probe = end;
    while (probe > 0 && !lines[probe - 1].trim()) probe--;
    if (probe > 0 && /^(?:next|follow[- ]?ups?|want to|you (?:could|might) ask|suggested|mau cek|pertanyaan)/i.test(lines[probe - 1].trim()) && lines[probe - 1].trim().length <= 60) {
      end = probe - 1;
    }
  }
  const reply = pulled.length > 0 ? lines.slice(0, end).join('\n').trim() : String(rawReply || '').trim();
  const merged: string[] = [];
  for (const q of [...base, ...pulled]) {
    if (!merged.some(x => x.toLowerCase() === q.toLowerCase())) merged.push(q);
    if (merged.length >= 3) break;
  }
  return { reply, followUps: merged };
}

/**
 * Read `{"reply": "...", "followUps": [...]}` even when the JSON is cut off part-way (the model ran out of room):
 * the reply up to where it stopped, and every follow-up that finished. Null when the text isn't that JSON.
 */
export function salvageReplyJson(text: string): { reply: string; followUps: string[] } | null {
  const t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '');
  if (!t.startsWith('{') || !/"reply"\s*:/.test(t)) return null;
  try {
    const out = JSON.parse(t.replace(/\s*```\s*$/, ''));
    if (out && typeof out.reply === 'string')
      return { reply: out.reply.trim(), followUps: Array.isArray(out.followUps) ? out.followUps.filter((x: unknown): x is string => typeof x === 'string') : [] };
  } catch {
    // Cut off: read the strings by hand below.
  }
  const readString = (from: number): { value: string; done: boolean; end: number } => {
    let out = '';
    for (let i = from; i < t.length; i++) {
      const ch = t[i];
      if (ch === '"') return { value: out, done: true, end: i + 1 };
      if (ch !== '\\') {
        out += ch;
        continue;
      }
      const nx = t[++i];
      if (nx === undefined) break;
      if (nx === 'n') out += '\n';
      else if (nx === 't') out += ' ';
      else if (nx === 'u' && /^[0-9a-f]{4}$/i.test(t.slice(i + 1, i + 5))) {
        out += String.fromCharCode(parseInt(t.slice(i + 1, i + 5), 16));
        i += 4;
      } else out += nx;
    }
    return { value: out, done: false, end: t.length };
  };
  const rm = /"reply"\s*:\s*"/.exec(t);
  if (!rm) return null;
  const reply = readString(rm.index + rm[0].length);
  // Trim a half-written last sentence so the answer doesn't end mid-word.
  let body = reply.value.trim();
  if (!reply.done) {
    const cut = Math.max(body.lastIndexOf('. '), body.lastIndexOf('.\n'), body.lastIndexOf('\n\n'));
    if (cut > body.length * 0.4) body = body.slice(0, cut + 1).trim();
  }
  const followUps: string[] = [];
  const fm = /"followUps"\s*:\s*\[/.exec(t);
  if (fm) {
    let i = fm.index + fm[0].length;
    while (i < t.length) {
      while (i < t.length && /[\s,]/.test(t[i])) i++;
      if (t[i] !== '"') break;
      const s = readString(i + 1);
      if (!s.done) break;
      followUps.push(s.value);
      i = s.end;
    }
  }
  return body ? { reply: body, followUps } : null;
}

/** Conversation context budget and auto-compaction thresholds. */
export const CHAT_CONTEXT_BUDGET_TOKENS = 12_000;
export const AUTO_COMPACT_THRESHOLD_PCT = 60;
export const COMPACT_KEEP_RECENT = 4;
export const COMPACT_MIN_ACTIVE = 6;
export const SYSTEM_PROMPT_EST_TOKENS = 1_150;

export const estimateTokens = (text: string): number => Math.ceil((text?.length ?? 0) / 4);

export function estimateChatContextUsage({
  context,
  summary,
  activeMessages,
  reportedPromptTokens,
}: {
  context: object;
  summary: string;
  activeMessages: ChatMessage[];
  reportedPromptTokens?: number | null;
}): { tokens: number; budget: number; pct: number; canCompact: boolean } {
  const tokens =
    reportedPromptTokens != null && reportedPromptTokens > 0
      ? Math.round(reportedPromptTokens)
      : SYSTEM_PROMPT_EST_TOKENS +
        estimateTokens(JSON.stringify(context)) +
        estimateTokens(summary) +
        activeMessages.reduce((acc, m) => acc + estimateTokens(m.text) + 12, 0);
  const pct = Math.min(100, Math.round((tokens / CHAT_CONTEXT_BUDGET_TOKENS) * 100));
  return {
    tokens,
    budget: CHAT_CONTEXT_BUDGET_TOKENS,
    pct,
    canCompact: activeMessages.length >= COMPACT_MIN_ACTIVE,
  };
}

export function buildLocalCompactedSummary(previousSummary: string, dropped: ChatMessage[]): string {
  const prevLines = previousSummary
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);
  const nextLines = dropped
    .filter(m => m.text.trim())
    .map(m => {
      const clean = m.text.replace(/\s+/g, ' ').trim();
      return `- ${m.role === 'user' ? 'User' : 'Maxie'}: ${clean.slice(0, 110)}${clean.length > 110 ? '…' : ''}`;
    });
  const combined = [...prevLines, ...nextLines];
  while (combined.join('\n').length > 1100 && combined.length > 2) combined.shift();
  return combined.join('\n').slice(0, 1100);
}

/** Automatically decide whether a question needs deeper reasoning vs a simple factual lookup. */
const DEEP_QUESTION_RE =
  /\b(plan|strategy|optimize|compare|comparison|analy[sz]e|breakdown|audit|review|diagnos|leak|overspend|should i|worth it|afford|better to|why\b|explain|how should i|how can i|recommend|suggest|rebalance|restructure|allocate|allocation|portfolio|runway|freedom|rat race|retire|invest|installment|cicilan|debt|windfall|bonus|thr|stress[- ]?test|compound|opportunity cost|what if|projection|forecast|scenario|local price|jakarta|habit|pattern|creep|rencana|strategi|banding|analisa|analisis|kenapa|sebaiknya|jelaskan|sarankan|rekomendasi|alokasi|dana darurat|bebas finansial|proyeksi|simulasi|boros|kebocoran|kalau aku|seandainya|sort.*buffer|rapikan.*buffer)\b/i;

export function shouldUseDeepMode(question: string, hasWhatIf = false, insightLevel?: MaxieInsightLevel): boolean {
  if (insightLevel === 'strategist') return true;
  if (hasWhatIf) return true;
  const trimmed = String(question || '').trim();
  if (trimmed.length >= 110) return true;
  if ((trimmed.match(/\?/g) || []).length >= 2) return true;
  return DEEP_QUESTION_RE.test(trimmed);
}

function isAppsScriptEnv(): boolean {
  return typeof globalThis !== 'undefined' && typeof (globalThis as { google?: { script?: unknown } }).google?.script !== 'undefined';
}

function serializeMessagesForServer(messages: ChatMessage[]) {
  return messages.map(m => ({
    role: m.role,
    text: m.text,
    ...(m.attachment
      ? {
          attachment: {
            name: m.attachment.name,
            mimeType: m.attachment.mimeType,
            dataBase64: m.attachment.dataUrl.replace(/^data:[^;]+;base64,/, ''),
          },
        }
      : {}),
  }));
}

/**
 * True when Maxie's model was just too busy (Gemini's 503 "high demand"), so asking again shortly usually works.
 * Also catches the raw message from a server that predates the 'busy' label.
 */
export function isBusyAnswer(a: { error: string; detail?: string }): boolean {
  return a.error === 'busy' || /\b503\b|unavailable|high demand|overloaded/i.test(a.detail ?? '');
}

/** An error's plain message: Gemini's JSON ({"error":{"message":"..."}}) reduced to its message, cut short. */
export function friendlyErrorDetail(detail?: string): string | undefined {
  if (!detail) return undefined;
  const m = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(detail);
  const text = (m ? m[1] : detail).replace(/\\"/g, '"').trim();
  return text.length > 160 ? text.slice(0, 157) + '…' : text;
}

/** JSON headers for Maxie's endpoints, with the Supabase session on Vercel (they're signed-in only there). */
async function maxieHeaders(): Promise<Record<string, string>> {
  const token = onVercel ? await accessToken() : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) };
}

/**
 * Stream a response from Maxie's server-side Free-Tier Gemini endpoint (`/api/maxie/chat`) with live token chunks,
 * structured Function Calling actions, companion memory proposals, and multimodal receipt analysis.
 * Falls back cleanly to Apps Script `askGemini` only when embedded inside Google Apps Script.
 */
export async function askGeminiStream(
  messages: ChatMessage[],
  context: object,
  opts: {
    deep?: boolean;
    insightLevel?: MaxieInsightLevel;
    summary?: string;
    onDelta?: (partialText: string) => void;
    signal?: AbortSignal;
  } = {},
): Promise<ChatAnswer> {
  if (isAppsScriptEnv()) {
    return askGemini(messages, context, opts.deep, opts.summary);
  }

  try {
    const res = await fetch('/api/maxie/chat', {
      method: 'POST',
      headers: await maxieHeaders(),
      signal: opts.signal,
      body: JSON.stringify({
        messages: serializeMessagesForServer(messages),
        context,
        deep: Boolean(opts.deep),
        ...(opts.insightLevel ? { insightLevel: opts.insightLevel } : {}),
        ...(opts.summary ? { summary: opts.summary } : {}),
      }),
    });

    if (!res.ok) {
      let detail = `Server responded with ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: string; detail?: string };
        if (errJson.detail) detail = errJson.detail;
        if (errJson.error === 'no_key' || errJson.error === 'quota' || errJson.error === 'blocked' || errJson.error === 'busy') {
          return { error: errJson.error, detail };
        }
      } catch {
        // Ignore JSON parse errors on non-JSON error responses
      }
      return { error: 'api', detail };
    }

    const reader = res.body?.getReader();
    if (!reader) {
      return { error: 'api', detail: 'Streaming response body unavailable.' };
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    let actions: ChatAction[] = [];
    let memories: SavedMemoryProposal[] = [];
    let followUps: string[] = [];
    let mood: 'happy' | 'curious' | 'steady' | undefined;
    let model: string | undefined;
    let promptTokens: number | undefined;
    let streamError: { error: 'no_key' | 'api' | 'blocked' | 'quota' | 'busy'; detail?: string } | null = null;

    const processLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) return;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr) return;
      try {
        const ev = JSON.parse(jsonStr) as {
          type?: string;
          text?: string;
          actions?: ChatAction[];
          memories?: SavedMemoryProposal[];
          followUps?: string[];
          mood?: 'happy' | 'curious' | 'steady';
          model?: string;
          promptTokens?: number;
          error?: 'no_key' | 'api' | 'blocked' | 'quota' | 'busy';
          detail?: string;
        };
        if (ev.type === 'delta' && typeof ev.text === 'string') {
          fullText += ev.text;
          opts.onDelta?.(fullText);
        } else if (ev.type === 'meta') {
          if (Array.isArray(ev.actions)) actions = ev.actions;
          if (Array.isArray(ev.memories)) memories = ev.memories;
          if (Array.isArray(ev.followUps)) followUps = ev.followUps;
          if (ev.mood) mood = ev.mood;
          if (ev.model) model = ev.model;
          if (typeof ev.promptTokens === 'number') promptTokens = ev.promptTokens;
        } else if (ev.type === 'error') {
          streamError = { error: ev.error ?? 'api', detail: ev.detail };
        }
      } catch {
        // Ignore malformed SSE fragments
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop() ?? '';
      for (const part of parts) {
        for (const line of part.split('\n')) processLine(line);
      }
    }
    if (buffer.trim()) {
      for (const line of buffer.split('\n')) processLine(line);
    }

    if (streamError) return streamError;
    return {
      reply: fullText.trim(),
      actions,
      ...(memories.length ? { memories } : {}),
      followUps,
      mood,
      model,
      promptTokens,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { error: 'api', detail: 'Cancelled.' };
    }
    return { error: 'api', detail: err instanceof Error ? err.message : String(err) };
  }
}

/** `deep`: deeper reasoning + local price context (Free Tier: Gemini 4 Hydrogen / 3.1 Flash-Lite). */
export const askGemini = (messages: ChatMessage[], context: object, deep = false, summary?: string) =>
  run<ChatAnswer>('askGemini', {
    messages: messages.map(m => ({ role: m.role, text: m.text })),
    context,
    ...(deep ? { deep: true } : {}),
    ...(summary ? { summary } : {}),
  });

export async function compactChat(
  messages: ChatMessage[],
  previousSummary: string,
  language: string,
): Promise<{ summary: string; model?: string } | { error: string; detail?: string }> {
  if (isAppsScriptEnv()) {
    return run<{ summary: string; model?: string } | { error: string; detail?: string }>('compactChat', {
      messages: messages.map(m => ({ role: m.role, text: m.text })),
      previousSummary,
      language,
    });
  }
  try {
    const res = await fetch('/api/maxie/compact', {
      method: 'POST',
      headers: await maxieHeaders(),
      body: JSON.stringify({
        messages: messages.map(m => ({ role: m.role, text: m.text })),
        previousSummary,
        language,
      }),
    });
    if (!res.ok) return { error: 'api', detail: `Status ${res.status}` };
    return (await res.json()) as { summary: string; model?: string } | { error: string; detail?: string };
  } catch (err) {
    return { error: 'api', detail: err instanceof Error ? err.message : String(err) };
  }
}

/** Friendly short name for a Gemini model id, shown quietly on Maxie's replies. */
export function modelLabel(id?: string): string {
  if (!id) return '';
  if (/4-hydrogen/i.test(id)) return 'Gemini 4 Hydrogen';
  if (/3\.1-flash-lite/i.test(id)) return 'Gemini 3.1 Flash-Lite';
  if (/4-argon/i.test(id)) return 'Gemini 4 Argon';
  if (/4-carbon/i.test(id)) return 'Gemini 4 Carbon';
  if (/3\.8-flash/i.test(id)) return '3.8 Flash';
  if (/3\.6-flash/i.test(id)) return '3.6 Flash';
  if (/3\.5-flash-lite/i.test(id)) return '3.5 Flash-Lite';
  return id.replace(/^gemini-/, '');
}

/** Compact transaction slice: all Buffer items (so sorting works) plus newest 45 others, keeping prompts fast. */
const MAX_BUFFER_TXS = 30;
const MAX_OTHER_TXS = 45;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/**
 * What Gemini sees with each question: this cycle's numbers, savings & card bills, pre-aggregated top merchants,
 * categories (with sub-categories and last cycle at the same point), bills still due, recent transactions,
 * and your personal transaction notes automatically so answers stay tailored.
 */
export function chatContext({
  cycle,
  budget: b,
  allTxs,
  settings,
  notes,
  withNotes = true,
  fixedBills,
  wealth,
  impulse,
  fortDip,
  lifestyleCreep,
  pyfStreak,
  whatIf,
  categoryMath,
  insightLevel,
  now,
}: {
  cycle: Cycle;
  budget: Budget;
  /** Optional full transaction history across recent cycles for multi-cycle trend analysis. */
  allTxs?: TxView[];
  settings: Settings;
  notes: Record<string, string>;
  withNotes?: boolean;
  fixedBills?: FixedBillStatus[];
  wealth?: WealthSnapshot;
  impulse?: ImpulseSummary;
  fortDip?: FortAssetsAlert | null;
  lifestyleCreep?: LifestyleCreepSignal | null;
  pyfStreak?: number;
  whatIf?: WhatIfResult | null;
  categoryMath?: CategoryMath | null;
  insightLevel?: MaxieInsightLevel;
  now?: Date;
}) {
  const r = Math.round;
  const name = settings.name.trim();
  const clock = now ?? new Date();
  const dow = cycle.today.getDay();
  const weekday = WEEKDAYS[dow];
  const isWeekend = dow === 0 || dow === 6;
  const dayType = isWeekend ? 'weekend' : 'weekday';
  const hr = clock.getHours();
  const localTime = `${String(hr).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`;
  const timeOfDay =
    hr < 5 ? 'late night' : hr < 11 ? 'morning' : hr < 14 ? 'midday' : hr < 18 ? 'afternoon' : hr < 21 ? 'evening' : 'night';
  let timeZone = 'Asia/Jakarta';
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jakarta';
  } catch {
    // Keep default timezone fallback
  }
  const todayISO = toISO(cycle.today);
  const formattedNow = `${weekday}, ${cycle.today.getDate()} ${MONTHS_SHORT[cycle.today.getMonth()]} ${cycle.today.getFullYear()}, ${localTime} (${dayType})`;

  // Pre-aggregate spending by merchant across the whole cycle so Maxie never has to sum raw rows mentally.
  const merch = new Map<string, { merchant: string; category: string; count: number; total: number }>();
  let bufferCount = 0;
  for (const t of b.txs) {
    if (t.isIncome || t.isTransfer || t.net <= 0) continue;
    if (t.cat === 'Buffer') bufferCount++;
    const k = merchantKey(t.title) || t.title.toLowerCase();
    const cur = merch.get(k);
    if (cur) {
      cur.count++;
      cur.total += t.net;
    } else {
      merch.set(k, { merchant: tidyName(t.title), category: t.cat, count: 1, total: t.net });
    }
  }
  const topMerchants = [...merch.values()]
    .sort((a, z) => z.total - a.total)
    .slice(0, 12)
    .map(m => ({ ...m, total: r(m.total) }));

  const cards = b.cards
    .filter(c => c.owed > 0 || c.spent > 0 || c.lastBill > 0)
    .map(c => ({
      account: c.account,
      owed: r(Math.max(0, c.owed)),
      spent: r(c.spent),
      carriedOver: r(c.carriedOver),
      installments: r(c.installments),
    }));

  const bufferTxs = b.txs.filter(t => t.cat === 'Buffer' && !t.isIncome && !t.isTransfer).slice(0, MAX_BUFFER_TXS);
  const bufferIds = new Set(bufferTxs.map(t => t.id));
  const recentTxs = [...bufferTxs, ...b.txs.filter(t => !bufferIds.has(t.id)).slice(0, MAX_OTHER_TXS)];
  const trackedFixed = (fixedBills ?? [])
    .filter(x => x.status !== 'inactive')
    .map(x => ({
      name: x.bill.name,
      category: x.bill.category,
      expected: r(x.expected),
      status: x.status,
      ...(x.dueDate ? { due: toISO(x.dueDate).slice(5) } : {}),
      ...(x.status === 'paid' ? { actual: r(x.actual), verified: !!x.matchedTx } : {}),
    }));

  const insight = paceInsight({
    budget: b.budget,
    projTotal: b.projTotal,
    oneOffs: b.proj.oneOffs,
    remainingVar: b.proj.remainingVar,
    daysLeft: cycle.daysLeft,
    dayN: cycle.dayN,
    cycleDays: cycle.cycleDays,
    cats: b.cats,
  });
  const left = b.budget - b.spent - b.fixedDue;
  const wkSplit = weekendSafeSplit(left, cycle.daysLeft + 1, dow, b.proj.weekendRatio);
  // Today's everyday room, worked out in code: bills paid today never count against it (see todayRoom).
  const room = todayRoom(b, cycle);

  // Pre-compute behavioral & financial-health analytics so Maxie can diagnose patterns without mental math.
  const fixedCats = new Set(b.cats.filter(c => c.type === 'fixed').map(c => c.name));
  const varCats = new Set(b.cats.filter(c => c.type === 'variable').map(c => c.name));
  const varTxs = b.txs.filter(t => !t.isIncome && !t.isTransfer && t.net > 0 && varCats.has(t.cat));
  const fixedSpent = b.cats.filter(c => c.type === 'fixed').reduce((a, c) => a + c.spent, 0);
  const varSpent = b.cats.filter(c => c.type === 'variable').reduce((a, c) => a + c.spent, 0);
  const totalCardOwed = cards.reduce((a, c) => a + c.owed, 0);
  const inc = Math.max(1, settings.income);

  // Weekday vs. weekend variable spending rhythm across elapsed days in this cycle.
  let elapsedWeekdays = 0;
  let elapsedWeekends = 0;
  for (let d = 0; d <= cycle.dayIdx; d++) {
    const wd = cycle.dateOf(d).getDay();
    if (wd === 0 || wd === 6) elapsedWeekends++;
    else elapsedWeekdays++;
  }
  let weekdaySpend = 0;
  let weekendSpend = 0;
  const weekendByCat = new Map<string, number>();
  for (const t of varTxs) {
    const wd = t.date.getDay();
    if (wd === 0 || wd === 6) {
      weekendSpend += t.net;
      weekendByCat.set(t.cat, (weekendByCat.get(t.cat) ?? 0) + t.net);
    } else {
      weekdaySpend += t.net;
    }
  }
  const weekdayAvgPerDay = elapsedWeekdays > 0 ? r(weekdaySpend / elapsedWeekdays) : 0;
  const weekendAvgPerDay = elapsedWeekends > 0 ? r(weekendSpend / elapsedWeekends) : 0;
  const weekendMultiplier =
    weekdayAvgPerDay > 0 && weekendAvgPerDay > 0 ? Math.round((weekendAvgPerDay / weekdayAvgPerDay) * 10) / 10 : null;
  const topWeekendCategories = [...weekendByCat.entries()]
    .sort((a, z) => z[1] - a[1])
    .slice(0, 2)
    .map(([category, amount]) => ({ category, amount: r(amount) }));

  // Silent leaks: frequent repeat merchants (2+ visits) in variable categories, with annualised cost.
  const silentLeaks = [...merch.values()]
    .filter(m => m.count >= 2 && !fixedCats.has(m.category))
    .sort((a, z) => z.count * z.total - a.count * a.total)
    .slice(0, 5)
    .map(m => ({
      merchant: m.merchant,
      category: m.category,
      visits: m.count,
      avgTicket: r(m.total / m.count),
      total: r(m.total),
      annualised: r(m.total * 12),
    }));

  // Multi-cycle 3-cycle average per category when full transaction history is available.
  const priorCatAvg = new Map<string, number>();
  if (allTxs && allTxs.length > 0) {
    const curStartMs = cycle.start.getTime();
    const dayMs = 86_400_000;
    const cycleLen = Math.max(28, cycle.cycleDays);
    const buckets = [new Map<string, number>(), new Map<string, number>(), new Map<string, number>()];
    const hasBucket = [false, false, false];
    for (const t of allTxs) {
      if (t.isIncome || t.isTransfer || t.net <= 0) continue;
      const daysBefore = (curStartMs - t.date.getTime()) / dayMs;
      if (daysBefore <= 0 || daysBefore > cycleLen * 3) continue;
      const idx = Math.min(2, Math.floor((daysBefore - 0.001) / cycleLen));
      hasBucket[idx] = true;
      buckets[idx].set(t.cat, (buckets[idx].get(t.cat) ?? 0) + t.net);
    }
    const activePriorCount = hasBucket.filter(Boolean).length;
    if (activePriorCount > 0) {
      for (const c of b.cats) {
        if (c.type !== 'variable') continue;
        const sumPrior = buckets.reduce((acc, m) => acc + (m.get(c.name) ?? 0), 0);
        if (sumPrior > 0) priorCatAvg.set(c.name, r(sumPrior / activePriorCount));
      }
    }
  }

  const categoryTrends = b.cats
    .filter(c => c.type === 'variable' && (c.spent > 0 || c.lastSameDays > 0))
    .sort((a, z) => z.spent - a.spent)
    .slice(0, 6)
    .map(c => {
      const deltaPct = c.lastSameDays > 0 ? Math.round(((c.spent - c.lastSameDays) / c.lastSameDays) * 100) : null;
      const priorAvg = priorCatAvg.get(c.name);
      return {
        category: c.name,
        spent: r(c.spent),
        lastCycleSameDay: r(c.lastSameDays),
        ...(deltaPct != null ? { vsLastCyclePct: deltaPct } : {}),
        ...(c.limit > 0 ? { ofLimitPct: Math.round((c.spent / c.limit) * 100) } : {}),
        ...(priorAvg != null ? { recentCycleAvg: priorAvg } : {}),
      };
    });

  // Runway lever: translate a standard unit (1M IDR or $100 USD) into days of emergency runway.
  const monthlyBurn = Math.max(1, b.projTotal > 0 ? b.projTotal : b.budget);
  const dailyBurnRate = r(monthlyBurn / Math.max(28, cycle.cycleDays));
  const unitAmount = settings.currency === 'IDR' ? 1_000_000 : 100;
  const unitInRunwayDays = dailyBurnRate > 0 ? Math.round((unitAmount / dailyBurnRate) * 10) / 10 : null;
  const resolvedInsightLevel: MaxieInsightLevel = insightLevel ?? settings.maxieInsightLevel ?? 'companion';

  return {
    today: todayISO,
    now: {
      date: todayISO,
      weekday,
      isWeekend,
      dayType,
      localTime,
      timeOfDay,
      timeZone,
      formatted: formattedNow,
    },
    todayBudget: {
      dayType: room.dayType,
      activeTodayCap: r(room.cap),
      capKind: room.capKind,
      weekdayCap: r(room.weekdayCap),
      weekendCap: r(room.weekendCap),
      everydaySpentToday: r(room.everydaySpent),
      remainingSafeSpendToday: r(room.remaining),
      fixedBillsPaidToday: room.billsPaidToday.map(x => ({ name: tidyName(x.name), amount: r(x.amount) })),
      upcomingUnpaidBillsTotal: r(b.fixedDue),
    },
    // Everyday room by window (bills excluded), computed in code: quote these, never add or subtract them.
    spendWindows: (() => {
      const w = spendWindows(b, cycle);
      const win = (x: { days: number; budget: number; everydaySpent: number; remaining: number }) => ({ days: x.days, budget: r(x.budget), everydaySpentToday: r(x.everydaySpent), remaining: r(x.remaining) });
      return {
        ...(w.restOfWeekend ? { restOfWeekend: win(w.restOfWeekend) } : {}),
        restOfWeekThroughSunday: win(w.restOfWeek),
        untilPayday: { days: w.untilPayday.days, remaining: r(w.untilPayday.remaining) },
        ...(w.weekend
          ? {
              thisWeekend: {
                days: w.weekend.days.map(d => ({ day: d.day, past: d.past, everydaySpent: r(d.everydaySpent), ...(d.cap != null ? { cap: r(d.cap) } : {}) })),
                weekendCapTotal: r(w.weekend.totalCap),
                weekendSpentTotal: r(w.weekend.totalSpent),
                ...(w.weekend.saturdayLeftover != null
                  ? {
                      saturdayLeftover: r(w.weekend.saturdayLeftover),
                      todayCapChangeFromSaturday: r(w.weekend.todayCapChangeFromSaturday ?? 0),
                    }
                  : {}),
              },
            }
          : {}),
      };
    })(),
    cycle: {
      start: toISO(cycle.start),
      end: toISO(cycle.dateOf(cycle.cycleDays - 1)),
      nextPayday: toISO(cycle.next),
      nextPaydayWeekday: WEEKDAYS[cycle.next.getDay()],
      weekOfCycle: cycle.weekIdx + 1,
      day: cycle.dayN,
      days: cycle.cycleDays,
      daysLeft: cycle.daysLeft,
      daysToPayday: cycle.daysLeft + 1,
    },
    currency: settings.currency,
    ...(name ? { name } : {}),
    ...(settings.city ? { city: settings.city } : {}),
    language: settings.maxieLanguage === 'id' ? 'Indonesian' : 'English',
    insightLevel: resolvedInsightLevel,
    income: r(settings.income),
    savingsTargetPct: settings.savingsPct,
    investTargetPct: settings.investPct,
    savingsTarget: r(b.savingsTarget),
    saved: r(b.saved),
    savedPct: Math.round(b.savedPct),
    budget: r(b.budget),
    spent: r(b.spent),
    billsStillDue: r(b.fixedDue),
    remainingAfterBills: r(left),
    variableAveragePerDay: r(b.velDay),
    projectedSpendByPayday: r(b.projTotal),
    ...(b.proj.oneOffs > 0 ? { oneOffsCountedOnce: r(b.proj.oneOffs) } : {}),
    averageEverydayRoomPerDayUntilPayday: r(b.safeDay),
    projectionInsight: {
      tier: insight.tier,
      oneOffExplains: insight.oneOffExplains,
      ...(insight.overBy > 0 ? { overBy: r(insight.overBy), trimPerDay: r(insight.trimPerDay), zeroDaysToFix: insight.zeroDaysToFix } : {}),
      ...(insight.spareBy > 0 ? { spareBy: r(insight.spareBy) } : {}),
      ...(insight.topDriver ? { topDriver: { name: insight.topDriver.name, ahead: r(insight.topDriver.ahead) } } : {}),
      ...(wkSplit ? { weekendsLeft: wkSplit.weekendsLeft } : {}),
    },
    bufferCount,
    ...(cards.length ? { cards } : {}),
    ...(trackedFixed.length ? { fixedBills: trackedFixed } : {}),
    ...(topMerchants.length ? { topMerchants } : {}),
    categoryNames: [...CATEGORIES.map(c => c.name), ...OTHER_CATEGORIES],
    categories: b.cats.map(c => ({
      name: c.name,
      type: c.type,
      limit: r(c.limit),
      spent: r(c.spent),
      lastCycleBySameDay: r(c.lastSameDays),
      ...(c.due >= 1 ? { billsStillDue: r(c.due) } : {}),
      // What's left to spend after its bills still due (installments, subscriptions charged here).
      ...(c.type === 'variable' ? { left: r(Math.max(0, c.remaining)), perDayLeft: r(Math.max(0, c.remaining) / Math.max(1, cycle.daysLeft + 1)) } : {}),
      ...(settings.subcategories[c.name]?.length ? { subs: settings.subcategories[c.name] } : {}),
    })),
    bills: b.bills.map(x => ({ title: tidyName(x.title), category: x.category, amount: r(x.amount), date: toISO(x.date) })),
    transactions: recentTxs.map(t => ({
      id: t.id,
      date: toISO(t.date).slice(5),
      weekday: WEEKDAYS_SHORT[t.date.getDay()],
      merchant: tidyName(t.title),
      category: t.cat,
      ...(t.sub ? { sub: t.sub } : {}),
      amount: r(t.isIncome || t.isTransfer ? t.amount : t.net),
      ...(withNotes && notes[t.id] ? { note: notes[t.id] } : {}),
    })),
    // Compact feedback memory: enough to steer tone without inflating every request.
    ...(settings.chatFeedback?.length
      ? {
          answerFeedback: {
            liked: settings.chatFeedback.filter(f => f.good).slice(-4).map(f => ({ q: f.q.slice(0, 80), a: f.a.slice(0, 140) })),
            disliked: settings.chatFeedback.filter(f => !f.good).slice(-4).map(f => ({ q: f.q.slice(0, 80), a: f.a.slice(0, 140) })),
          },
        }
      : {}),
    // Holistic Rich Dad + Jakarta behavioral snapshot: Balance Sheet, Runway, Freedom Ratio, Wishlist & Impulse lures.
    ...(wealth
      ? {
          wealth: {
            emergencyFund: r(wealth.emergencyFund),
            emergencyTargetMonths: wealth.emergencyTargetMonths,
            runwayMonths: Math.round(wealth.runwayMonths * 10) / 10,
            runwayDays: wealth.runwayDays,
            portfolioValue: r(wealth.portfolioValue),
            assetsTotal: r(wealth.assetsTotal),
            liabilitiesTotal: r(wealth.liabilitiesTotal),
            cardLiabilities: r(wealth.cardLiabilities),
            installmentLiabilities: r(wealth.installmentLiabilities),
            netProductiveWealth: r(wealth.netProductiveWealth),
            passiveMonthlyCashflow: r(wealth.passiveMonthly),
            freedomPct: Math.round(wealth.freedomPct * 10) / 10,
            freedomStage: wealth.freedomStage,
            cashflowPattern: wealth.cashflowPattern,
            investedThisCycle: r(b.invested),
            ...(pyfStreak != null ? { payYourselfFirstStreak: pyfStreak } : {}),
            ...(fortDip?.dipped ? { fortAssetsDip: { amount: r(fortDip.amount), reason: fortDip.reason } } : {}),
            ...(lifestyleCreep?.detected ? { lifestyleCreep: { expenseCapturePct: lifestyleCreep.expenseCapturePct, message: lifestyleCreep.message } } : {}),
          },
        }
      : {}),
    ...(impulse && impulse.skipCount > 0
      ? {
          impulseLeaks: {
            skipCount: impulse.skipCount,
            skipTotal: r(impulse.skipTotal),
            topTrigger: impulse.topTrigger ? { label: impulse.topTrigger.label, count: impulse.topTrigger.count, total: r(impulse.topTrigger.total) } : null,
          },
        }
      : {}),
    ...(settings.wishlist?.length
      ? {
          wishlist: settings.wishlist
            .filter(w => w.status === 'cooling' || w.status === 'ready')
            .slice(0, 6)
            .map(w => ({ name: w.name, amount: r(w.amount), status: w.status, fundingMode: w.fundingMode })),
        }
      : {}),
    ...(settings.maxieMemories?.length
      ? {
          memories: settings.maxieMemories.slice(-12).map(m => ({
            text: m.text,
            ...(m.tag ? { tag: m.tag } : {}),
          })),
        }
      : {}),
    analytics: {
      structure: {
        fixedCostRatioPct: Math.round(((fixedSpent + b.fixedDue) / inc) * 100),
        variableSpendRatioPct: Math.round((varSpent / inc) * 100),
        savingsRatePct: Math.round((b.saved / inc) * 100),
        cardDebtToIncomePct: Math.round((totalCardOwed / inc) * 100),
      },
      rhythm: {
        weekdayAvgPerDay,
        weekendAvgPerDay,
        ...(weekendMultiplier != null ? { weekendMultiplier } : {}),
        ...(topWeekendCategories.length ? { topWeekendCategories } : {}),
      },
      ...(silentLeaks.length ? { silentLeaks } : {}),
      ...(categoryTrends.length ? { categoryTrends } : {}),
      runwayLevers: {
        dailyBurnRate,
        unitAmount,
        ...(unitInRunwayDays != null ? { unitInRunwayDays } : {}),
      },
    },
    ...(whatIf ? { whatIfSimulation: whatIf.summaryForPrompt } : {}),
    ...(categoryMath ? { categoryMath: categoryMathForPrompt(categoryMath) } : {}),
  };
}

/** "250k" / "1.5jt"-style short amount for a chip the What-If parser can read back. */
function chipAmount(v: number, currency: Settings['currency'], isId: boolean): string {
  if (currency !== 'IDR') return String(Math.round(v));
  const k = Math.max(10, Math.round(v / 10_000) * 10);
  return k >= 1000 ? `${Math.round(k / 100) / 10}${isId ? 'jt' : 'M'}` : `${k}${isId ? 'rb' : 'k'}`;
}

/**
 * The third follow-up chip: always a "What if…" the What-If card understands, so tapping it opens the
 * interactive chart. It follows the category in focus, and never repeats the scenario just shown.
 */
export function whatIfChip({
  question,
  budget: b,
  currency,
  isId,
  shown,
}: {
  question: string;
  budget: Budget;
  currency: Settings['currency'];
  isId: boolean;
  shown?: WhatIfSpec | null;
}): string {
  const cat = categoriesInText(question, b)[0];
  if (cat && !(shown?.kind === 'category_trim' && shown.category === cat)) return isId ? `Kalau aku kurangi ${cat} 20%?` : `What if I trim ${cat} 20%?`;
  if (shown?.kind !== 'daily_cap' && b.safeDay > 0) {
    const cap = chipAmount(b.safeDay * 0.85, currency, isId);
    return isId ? `Kalau aku batasi ${cap} per hari?` : `What if I cap spending at ${cap} a day?`;
  }
  return isId ? 'Kalau aku 3 hari tanpa belanja?' : 'What if I do 3 no-spend days?';
}

/** Two of Maxie's own follow-ups plus the What-If chip, without repeats. */
export function withWhatIfChip(followUps: string[], chip: string): string[] {
  const own = followUps.filter(q => !/^(what if|kalau|seandainya|andaikan)\b/i.test(q.trim())).slice(0, 2);
  return own.some(q => q.toLowerCase() === chip.toLowerCase()) ? own : [...own, chip];
}

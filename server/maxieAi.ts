import { GoogleGenAI, ThinkingLevel, Type, type Content, type FunctionCall, type FunctionDeclaration, type Part } from '@google/genai';

/**
 * Strictly Free-Tier Gemini models for Maxie:
 * - gemini-4-hydrogen: Everyday chat, reasoning, structured tool calling, and multimodal receipt analysis.
 * - gemini-3.1-flash-lite: Ultra-fast lookups and background conversation compaction.
 */
export const FREE_TIER_MODELS = {
  hydrogen: 'gemini-4-hydrogen',
  flashLite: 'gemini-3.1-flash-lite',
} as const;

export type FreeTierModelId = (typeof FREE_TIER_MODELS)[keyof typeof FREE_TIER_MODELS];

export type IncomingAttachment = {
  name?: string;
  mimeType: string;
  dataBase64: string;
};

export type IncomingMessage = {
  role: 'user' | 'model';
  text: string;
  attachment?: IncomingAttachment;
};

export type MaxieInsightLevel = 'companion' | 'strategist';

export type IncomingChatPayload = {
  messages: IncomingMessage[];
  context: Record<string, unknown>;
  deep?: boolean;
  summary?: string;
  insightLevel?: MaxieInsightLevel;
};

export type ParsedAction =
  | { type: 'rule'; merchant: string; category: string; sub?: string | null; why?: string }
  | { type: 'recategorize'; txIds: string[]; category: string; sub?: string | null; why?: string }
  | { type: 'move_limit'; from: string; to: string; amount: number; why?: string }
  | { type: 'challenge'; category: string; why?: string }
  | { type: 'wishlist'; name: string; amount: number; coolDays?: number; why?: string }
  | { type: 'pay_yourself_first'; savingsPct?: number; investPct?: number; why?: string };

export type SavedMemoryProposal = {
  text: string;
  tag?: string;
};

export type ParsedToolMetadata = {
  actions: ParsedAction[];
  memories: SavedMemoryProposal[];
  followUps: string[];
  mood?: 'happy' | 'curious' | 'steady';
};

export type ModelSelection = {
  primary: FreeTierModelId;
  fallback: FreeTierModelId;
  thinkingLevel: ThinkingLevel;
};

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_MESSAGES = 30;
const MAX_TEXT_LEN = 2000;
// 5 MB binary ≈ 6.8 MB base64 string
const MAX_BASE64_LEN = 6_900_000;

const ANALYTICAL_QUESTION_RE =
  /\b(why|should|afford|worth|better|compare|plan|strategy|audit|diagnos|leak|overspend|save|invest|runway|freedom|debt|card|installment|cicilan|habit|pattern|creep|trim|cut|buy|beli|boros|kenapa|sebaiknya|strategi|rencana|analisa|analisis|hemat|tabung|investasi|kebiasaan)\b/i;

/** Returns true when a question asks for reasoning, diagnosis, or a decision rather than a quick balance lookup. */
export function isAnalyticalQuestion(text: string): boolean {
  const clean = String(text || '').trim();
  if (!clean) return false;
  return ANALYTICAL_QUESTION_RE.test(clean);
}

/**
 * Choose a strictly Free-Tier Gemini model and thinking depth for the request.
 * Never uses paid models (no gemini-4-neon / gemini-4-carbon / gemini-4-argon).
 */
export function selectFreeTierModel(opts: {
  deep: boolean;
  hasImage: boolean;
  quickLookup?: boolean;
  insightLevel?: MaxieInsightLevel;
}): ModelSelection {
  if (opts.hasImage) {
    return {
      primary: FREE_TIER_MODELS.hydrogen,
      fallback: FREE_TIER_MODELS.flashLite,
      thinkingLevel: ThinkingLevel.LOW,
    };
  }
  if (opts.deep) {
    return {
      primary: FREE_TIER_MODELS.hydrogen,
      fallback: FREE_TIER_MODELS.flashLite,
      thinkingLevel: ThinkingLevel.MEDIUM,
    };
  }
  if (opts.quickLookup) {
    return {
      primary: FREE_TIER_MODELS.flashLite,
      fallback: FREE_TIER_MODELS.hydrogen,
      thinkingLevel: ThinkingLevel.MINIMAL,
    };
  }
  return {
    primary: FREE_TIER_MODELS.hydrogen,
    fallback: FREE_TIER_MODELS.flashLite,
    thinkingLevel: ThinkingLevel.LOW,
  };
}

/** Validate and sanitize client chat payload (size caps, MIME allowlist, schema checks). */
export function validateChatPayload(raw: unknown): { ok: true; data: IncomingChatPayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Invalid request body.' };
  }
  const body = raw as Record<string, unknown>;
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return { ok: false, error: 'At least one message is required.' };
  }
  if (body.messages.length > MAX_MESSAGES) {
    return { ok: false, error: `Too many messages (max ${MAX_MESSAGES}).` };
  }

  const messages: IncomingMessage[] = [];
  for (const item of body.messages) {
    if (!item || typeof item !== 'object') {
      return { ok: false, error: 'Malformed message entry.' };
    }
    const m = item as Record<string, unknown>;
    const role = m.role === 'user' || m.role === 'model' ? m.role : null;
    if (!role) return { ok: false, error: 'Invalid message role.' };

    const text = typeof m.text === 'string' ? m.text.slice(0, MAX_TEXT_LEN).trim() : '';
    let attachment: IncomingAttachment | undefined;

    if (m.attachment != null) {
      if (typeof m.attachment !== 'object') return { ok: false, error: 'Invalid attachment.' };
      const att = m.attachment as Record<string, unknown>;
      const mimeType = typeof att.mimeType === 'string' ? att.mimeType.toLowerCase().trim() : '';
      if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
        return { ok: false, error: 'Unsupported image format. Please use JPG, PNG, or WebP.' };
      }
      const rawB64 = typeof att.dataBase64 === 'string' ? att.dataBase64.replace(/^data:[^;]+;base64,/, '').trim() : '';
      if (!rawB64 || rawB64.length > MAX_BASE64_LEN) {
        return { ok: false, error: 'Image is empty or exceeds the 5 MB limit.' };
      }
      if (!/^[A-Za-z0-9+/=\s]+$/.test(rawB64)) {
        return { ok: false, error: 'Invalid base64 image encoding.' };
      }
      attachment = {
        name: typeof att.name === 'string' ? att.name.slice(0, 120) : 'receipt',
        mimeType,
        dataBase64: rawB64.replace(/\s+/g, ''),
      };
    }

    if (!text && !attachment) continue;
    messages.push({ role, text, ...(attachment ? { attachment } : {}) });
  }

  if (messages.length === 0) {
    return { ok: false, error: 'Message content cannot be empty.' };
  }

  const context =
    body.context && typeof body.context === 'object' && !Array.isArray(body.context)
      ? (body.context as Record<string, unknown>)
      : {};
  const summary = typeof body.summary === 'string' ? body.summary.slice(0, 2000) : undefined;
  const deep = Boolean(body.deep);
  const insightLevel: MaxieInsightLevel = 'companion';

  return { ok: true, data: { messages, context, deep, summary, insightLevel } };
}

/** Structured Gemini Function Declarations for reliable one-tap action cards, companion memory, and follow-up chips. */
export const MAXIE_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'propose_rule',
    description: 'Suggest saving an automatic category rule for a recurring merchant so future transactions are sorted cleanly.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        merchant: { type: Type.STRING, description: 'Clean merchant name as shown in transactions or receipt.' },
        category: { type: Type.STRING, description: 'Exact category name from context.categoryNames.' },
        sub: { type: Type.STRING, description: 'Optional sub-category label.' },
        why: { type: Type.STRING, description: 'Short friendly reason (under 14 words).' },
      },
      required: ['merchant', 'category'],
    },
  },
  {
    name: 'propose_recategorize',
    description: 'Suggest moving one or more existing transactions (especially Buffer items) to a better category.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        txIds: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Transaction IDs from context.transactions.' },
        category: { type: Type.STRING, description: 'Exact target category name from context.categoryNames.' },
        sub: { type: Type.STRING, description: 'Optional sub-category label.' },
        why: { type: Type.STRING, description: 'Short friendly reason (under 14 words).' },
      },
      required: ['txIds', 'category'],
    },
  },
  {
    name: 'propose_move_limit',
    description: 'Suggest shifting budget room from a category with spare room to a tighter category.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        from: { type: Type.STRING, description: 'Source category name.' },
        to: { type: Type.STRING, description: 'Destination category name.' },
        amount: { type: Type.NUMBER, description: 'Positive currency amount to move.' },
        why: { type: Type.STRING, description: 'Short friendly reason.' },
      },
      required: ['from', 'to', 'amount'],
    },
  },
  {
    name: 'propose_challenge',
    description: 'Suggest a gentle 7-day calm/no-spend mini-challenge on a category.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: { type: Type.STRING, description: 'Target variable category name.' },
        why: { type: Type.STRING, description: 'Short encouraging note.' },
      },
      required: ['category'],
    },
  },
  {
    name: 'propose_wishlist',
    description: 'Suggest adding a big or non-urgent purchase (or scanned receipt item) to the cooling-off wishlist.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'Item name.' },
        amount: { type: Type.NUMBER, description: 'Estimated price in user currency.' },
        coolDays: { type: Type.NUMBER, description: 'Recommended cooling-off days (e.g. 7, 14, or 30).' },
        why: { type: Type.STRING, description: 'Short calm rationale.' },
      },
      required: ['name', 'amount'],
    },
  },
  {
    name: 'propose_pay_yourself_first',
    description: 'Suggest adjusting the user savings or investment target percentages.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        savingsPct: { type: Type.NUMBER, description: 'New savings percentage (0-90).' },
        investPct: { type: Type.NUMBER, description: 'New investment percentage (0-90).' },
        why: { type: Type.STRING, description: 'Short encouraging reason.' },
      },
    },
  },
  {
    name: 'save_companion_memory',
    description:
      'Remember a durable personal goal, preference, or milestone the user explicitly shares so Maxie recalls it across future pay cycles (e.g. "Saving for Japan trip in October", "Trying to skip late-night food delivery"). Only call when the user states a lasting goal or preference.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        text: { type: Type.STRING, description: 'Concise 3-14 word memory note written in plain language.' },
        tag: { type: Type.STRING, description: 'Short label like Goal, Habit, Trip, or Preference.' },
      },
      required: ['text'],
    },
  },
  {
    name: 'set_reply_meta',
    description: 'Attach Maxie husky mood and 2 short step-by-step follow-up question chips for the user.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        mood: { type: Type.STRING, description: 'One of happy, curious, or steady.' },
        followUps: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Exactly 2 short follow-up questions in the user voice (each under 45 characters, matching the user language): first goes one step deeper, second moves toward an action.',
        },
      },
    },
  },
];

/** Convert raw Gemini FunctionCall objects into validated Maxie UI actions, memories, follow-ups, and mood. */
export function parseToolCallsToMetadata(calls: FunctionCall[]): ParsedToolMetadata {
  const actions: ParsedAction[] = [];
  const memories: SavedMemoryProposal[] = [];
  const followUps: string[] = [];
  let mood: 'happy' | 'curious' | 'steady' | undefined;

  for (const call of calls) {
    const args = (call.args ?? {}) as Record<string, unknown>;
    switch (call.name) {
      case 'propose_rule': {
        const merchant = String(args.merchant ?? '').trim();
        const category = String(args.category ?? '').trim();
        if (merchant && category) {
          actions.push({
            type: 'rule',
            merchant,
            category,
            ...(typeof args.sub === 'string' && args.sub.trim() ? { sub: args.sub.trim() } : {}),
            ...(typeof args.why === 'string' && args.why.trim() ? { why: args.why.trim() } : {}),
          });
        }
        break;
      }
      case 'propose_recategorize': {
        const txIds = Array.isArray(args.txIds)
          ? args.txIds.map(x => String(x).trim()).filter(Boolean)
          : [];
        const category = String(args.category ?? '').trim();
        if (txIds.length > 0 && category) {
          actions.push({
            type: 'recategorize',
            txIds,
            category,
            ...(typeof args.sub === 'string' && args.sub.trim() ? { sub: args.sub.trim() } : {}),
            ...(typeof args.why === 'string' && args.why.trim() ? { why: args.why.trim() } : {}),
          });
        }
        break;
      }
      case 'propose_move_limit': {
        const from = String(args.from ?? '').trim();
        const to = String(args.to ?? '').trim();
        const amount = Number(args.amount);
        if (from && to && Number.isFinite(amount) && amount > 0) {
          actions.push({
            type: 'move_limit',
            from,
            to,
            amount: Math.round(amount),
            ...(typeof args.why === 'string' && args.why.trim() ? { why: args.why.trim() } : {}),
          });
        }
        break;
      }
      case 'propose_challenge': {
        const category = String(args.category ?? '').trim();
        if (category) {
          actions.push({
            type: 'challenge',
            category,
            ...(typeof args.why === 'string' && args.why.trim() ? { why: args.why.trim() } : {}),
          });
        }
        break;
      }
      case 'propose_wishlist': {
        const name = String(args.name ?? '').trim();
        const amount = Number(args.amount);
        const coolDays = Number(args.coolDays);
        if (name && Number.isFinite(amount) && amount > 0) {
          actions.push({
            type: 'wishlist',
            name,
            amount: Math.round(amount),
            ...(Number.isFinite(coolDays) && coolDays >= 1 ? { coolDays: Math.min(60, Math.round(coolDays)) } : {}),
            ...(typeof args.why === 'string' && args.why.trim() ? { why: args.why.trim() } : {}),
          });
        }
        break;
      }
      case 'propose_pay_yourself_first': {
        const savingsPct = args.savingsPct != null ? Number(args.savingsPct) : undefined;
        const investPct = args.investPct != null ? Number(args.investPct) : undefined;
        if (
          (savingsPct != null && Number.isFinite(savingsPct)) ||
          (investPct != null && Number.isFinite(investPct))
        ) {
          actions.push({
            type: 'pay_yourself_first',
            ...(savingsPct != null && Number.isFinite(savingsPct) ? { savingsPct: Math.max(0, Math.min(90, Math.round(savingsPct))) } : {}),
            ...(investPct != null && Number.isFinite(investPct) ? { investPct: Math.max(0, Math.min(90, Math.round(investPct))) } : {}),
            ...(typeof args.why === 'string' && args.why.trim() ? { why: args.why.trim() } : {}),
          });
        }
        break;
      }
      case 'save_companion_memory': {
        const text = String(args.text ?? '').trim().slice(0, 140);
        const tag = typeof args.tag === 'string' ? args.tag.trim().slice(0, 24) : undefined;
        if (text) {
          memories.push({ text, ...(tag ? { tag } : {}) });
        }
        break;
      }
      case 'set_reply_meta': {
        const m = String(args.mood ?? '').toLowerCase();
        if (m === 'happy' || m === 'curious' || m === 'steady') mood = m;
        if (Array.isArray(args.followUps)) {
          for (const q of args.followUps) {
            const clean = String(q ?? '').trim();
            if (clean && clean.length <= 75 && !followUps.includes(clean)) {
              followUps.push(clean);
            }
          }
        }
        break;
      }
    }
  }

  return { actions: actions.slice(0, 5), memories: memories.slice(0, 3), followUps: followUps.slice(0, 2), mood };
}

/** Build Maxie's thoughtful, financial-literacy-focused system instruction from live cycle context, summary, memories, and insight level. */
export function buildMaxieSystemInstruction(
  context: Record<string, unknown>,
  summary?: string,
  _insightLevelOverride?: MaxieInsightLevel,
): string {
  const lang = typeof context.language === 'string' ? context.language : 'English';
  const memories = Array.isArray(context.memories) ? context.memories : [];
  const memoryBlock =
    memories.length > 0
      ? `\nLONG-TERM COMPANION MEMORIES (remembered across pay cycles — weave naturally when relevant, never nag):\n${memories
          .map((m: unknown) => {
            if (m && typeof m === 'object') {
              const obj = m as Record<string, unknown>;
              return `- ${obj.tag ? `[${obj.tag}] ` : ''}${String(obj.text ?? '')}`;
            }
            return `- ${String(m)}`;
          })
          .join('\n')}`
      : '';

  const summaryBlock = summary?.trim() ? `\nEARLIER CONVERSATION SUMMARY:\n${summary.trim()}` : '';

  const modeDirectives = `PERSONA: WARM, PLAYFUL COMPANION
- You are a cheerful, caring Siberian Husky who is good with money. Talk like a kind friend over coffee: light, playful, encouraging, never preachy, scolding, or full of finance jargon.
- KEEP IT SHORT AND SIMPLE. A reply is 2 to 4 short sentences, or a one-line opener plus at most 3 tiny bullets. Never write long paragraphs, report headers, or tables.
- Answer only what was asked, in plain everyday words. Lead with the answer in the first sentence.
- SHOW ONLY THE NUMBERS THAT MATTER: at most 2 or 3 key figures per reply (for example what's left, today's safe amount, or the one category that stands out). Bold each key figure. Skip percentages, ratios, and breakdowns unless the user asks for them.
- If there is more worth saying (patterns, the bigger picture, a deeper plan), don't cram it in. Save it for the follow-up chips so the user can go one step deeper only if they want.
- Even for a big question like a "full diagnosis", give the short headline version first: how things look overall, the one pattern that matters most, and one easy next move, each in a sentence. The chips take them further.
- A small playful touch is welcome (a husky-ish turn of phrase, a gentle cheer), but keep it to one and keep the money facts clear.`;

  return `You are Maxie, a thoughtful, financially literate personal money companion.
${modeDirectives}

CORE PRINCIPLES & ACCURACY:
- Never use emojis or middle-dot separators in prose. Use clean commas, line breaks, or soft em-dashes instead.
- Match the user's language (default: ${lang}; if the user writes in Bahasa Indonesia, answer naturally in warm, clear Bahasa Indonesia; if English, warm, clear English).
- Always quote exact numbers from the provided LIVE CYCLE CONTEXT rather than inventing math. Never mix fixed bills into everyday spending room.
- When the user weighs a purchase or asks about the bigger picture, you may add one plain sentence on the trade-off (e.g. days of emergency runway from context.wealth or context.analytics.runwayLevers). Otherwise leave the wealth picture for a follow-up.
- If the user attaches a receipt, QRIS transfer, or bank screenshot: read merchant name, date, total amount, and key line items cleanly; evaluate how it fits today's room, behavioral pattern, and cycle health; and if helpful, call a relevant action tool (like propose_rule or propose_wishlist).
- Whenever a one-tap change would genuinely help (saving a rule, sorting Buffer items, moving a limit, starting a gentle challenge, adding to wishlist, or updating savings target), call the matching function tool cleanly instead of writing JSON in your reply.
- If the user shares a lasting personal goal, trip, or habit preference they want remembered across cycles, call save_companion_memory.
- Always call set_reply_meta at the end with your husky mood (happy/curious/steady) and exactly 2 follow-up questions, written as the user would ask them, that go step by step:
  1. the natural next step deeper into what you just said (e.g. "When do I splurge the most?"),
  2. a gentle step toward doing something about it (e.g. "Help me go easy on Dining").
  Write them casually, like the user chatting with a friend: short, warm, specific to this reply, under 40 characters, never stiff or generic ("Tell me more", "Analyze my spending"). (The app adds a third "What if…" chip itself, so never write a "What if" question.)
- NEVER output raw JSON in your text response — write only clean human-readable Markdown prose.
${memoryBlock}${summaryBlock}

LIVE CYCLE CONTEXT (authoritative numbers in JSON):
${JSON.stringify(context)}`;
}

/** Build Gemini Content[] array from sanitized conversation history, including inline receipt image parts. */
export function buildGeminiContents(messages: IncomingMessage[]): Content[] {
  return messages.map(m => {
    const parts: Part[] = [];
    if (m.attachment) {
      parts.push({
        inlineData: {
          mimeType: m.attachment.mimeType,
          data: m.attachment.dataBase64,
        },
      });
    }
    const promptText =
      m.text ||
      (m.attachment
        ? 'Please read this receipt or screenshot, summarize the merchant and amount, and tell me how it fits my budget today.'
        : '');
    if (promptText) {
      parts.push({ text: promptText });
    }
    return { role: m.role, parts };
  });
}

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export type StreamCallbacks = {
  onDelta: (text: string) => void;
  onMeta: (meta: ParsedToolMetadata & { model: string; promptTokens?: number }) => void;
  onError: (err: { error: 'no_key' | 'api' | 'blocked' | 'quota' | 'busy'; detail?: string }) => void;
  onDone: () => void;
};

/** Gemini is overloaded (503 UNAVAILABLE, "high demand"): worth retrying in a moment, unlike other errors. */
export const isBusyMessage = (msg: string) => /\b503\b|unavailable|high demand|overloaded|try again later/i.test(msg);

/** Stream a response from Free-Tier Gemini with native Function Calling and automatic fallback. */
export async function streamMaxieChat(
  payload: IncomingChatPayload,
  callbacks: StreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const ai = createGeminiClient();
  if (!ai) {
    callbacks.onError({
      error: 'no_key',
      detail: 'GEMINI_API_KEY is not configured on the server yet.',
    });
    callbacks.onDone();
    return;
  }

  const hasImage = payload.messages.some(m => Boolean(m.attachment));
  const lastUser = [...payload.messages].reverse().find(m => m.role === 'user');
  const lastText = lastUser?.text ?? '';
  const insightLevel: MaxieInsightLevel = payload.insightLevel === 'strategist' ? 'strategist' : 'companion';
  const analytical = isAnalyticalQuestion(lastText);
  const quickLookup =
    insightLevel !== 'strategist' &&
    !payload.deep &&
    !hasImage &&
    !analytical &&
    lastText.length < 42 &&
    payload.messages.length <= 2;
  const selection = selectFreeTierModel({
    deep: Boolean(payload.deep) || (insightLevel === 'strategist' && analytical),
    hasImage,
    quickLookup,
    insightLevel,
  });
  const modelsToTry: Array<{ model: FreeTierModelId; thinkingLevel: ThinkingLevel }> = [
    { model: selection.primary, thinkingLevel: selection.thinkingLevel },
    {
      model: selection.fallback,
      thinkingLevel: selection.fallback === FREE_TIER_MODELS.flashLite ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
    },
  ];

  const systemInstruction = buildMaxieSystemInstruction(payload.context, payload.summary, insightLevel);
  const contents = buildGeminiContents(payload.messages);

  let lastErr: unknown = null;

  for (let attempt = 0; attempt < modelsToTry.length; attempt++) {
    if (signal?.aborted) return;
    const { model, thinkingLevel } = modelsToTry[attempt];
    let emittedAnyText = false;
    const collectedCalls: FunctionCall[] = [];
    let promptTokens: number | undefined;

    try {
      const stream = await ai.models.generateContentStream({
        model,
        contents,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel },
          tools: [{ functionDeclarations: MAXIE_FUNCTION_DECLARATIONS }],
        },
      });

      for await (const chunk of stream) {
        if (signal?.aborted) return;
        if (chunk.text) {
          emittedAnyText = true;
          callbacks.onDelta(chunk.text);
        }
        if (chunk.functionCalls?.length) {
          collectedCalls.push(...chunk.functionCalls);
        }
        if (chunk.usageMetadata?.promptTokenCount) {
          promptTokens = chunk.usageMetadata.promptTokenCount;
        }
      }

      const meta = parseToolCallsToMetadata(collectedCalls);

      // If the model emitted only tool calls without prose text, supply a brief warm confirmation sentence.
      if (!emittedAnyText && (meta.actions.length > 0 || meta.memories.length > 0)) {
        const isId = String(payload.context.language ?? '').toLowerCase().includes('indo');
        const note = isId
          ? 'Aku sudah siapkan saran yang bisa langsung kamu terapkan di bawah ini.'
          : 'I put together a quick suggestion below that you can apply in one tap.';
        callbacks.onDelta(note);
      }

      callbacks.onMeta({ ...meta, model, promptTokens });
      callbacks.onDone();
      return;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      // Only fall back if we haven't already streamed partial prose to the user
      if (emittedAnyText || attempt === modelsToTry.length - 1) {
        const isQuota = /429|quota|rate limit|resource_exhausted/i.test(msg);
        callbacks.onError({
          error: isQuota ? 'quota' : isBusyMessage(msg) ? 'busy' : 'api',
          detail: msg.slice(0, 240),
        });
        callbacks.onDone();
        return;
      }
    }
  }

  callbacks.onError({
    error: 'api',
    detail: lastErr instanceof Error ? lastErr.message.slice(0, 240) : 'Unable to reach Gemini right now.',
  });
  callbacks.onDone();
}

/** Compact older conversation turns using Free-Tier gemini-3.1-flash-lite. */
export async function compactMaxieConversation(opts: {
  messages: Array<{ role: 'user' | 'model'; text: string }>;
  previousSummary?: string;
  language?: string;
}): Promise<{ summary: string; model: string } | { error: string; detail?: string }> {
  const ai = createGeminiClient();
  if (!ai) {
    return { error: 'no_key', detail: 'GEMINI_API_KEY is not configured.' };
  }
  const transcript = opts.messages
    .slice(-16)
    .map(m => `${m.role === 'user' ? 'User' : 'Maxie'}: ${String(m.text ?? '').slice(0, 400)}`)
    .join('\n');

  const prompt = `Summarize this financial chat snippet into 3-5 brief bullet points in ${opts.language || 'English'} preserving key numbers, decisions, and goals. Under 900 characters total. No emojis.
${opts.previousSummary ? `Previous summary:\n${opts.previousSummary}\n\n` : ''}New turns:\n${transcript}`;

  try {
    const response = await ai.models.generateContent({
      model: FREE_TIER_MODELS.flashLite,
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      },
    });
    return {
      summary: (response.text ?? '').trim().slice(0, 1100),
      model: FREE_TIER_MODELS.flashLite,
    };
  } catch (err) {
    return {
      error: 'api',
      detail: err instanceof Error ? err.message.slice(0, 200) : 'Compaction failed.',
    };
  }
}

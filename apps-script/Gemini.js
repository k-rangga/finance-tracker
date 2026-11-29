/**
 * Ask Gemini about your spending. The page sends the conversation and a compact summary of this cycle
 * (see src/lib/chatContext.ts); Gemini answers in JSON: a short reply, plus changes it suggests, which the
 * page shows as cards you apply yourself. Nothing here writes to your data.
 *
 * Setup (once, in the Apps Script editor → Project Settings → Script properties):
 *   GEMINI_API_KEY  your key from Google AI Studio
 *   GEMINI_MODEL    optional; defaults to GEMINI_DEFAULT_MODEL
 *   GEMINI_PLAN_MODEL optional; the model for planning on the Plan tab, defaults to GEMINI_PLAN_MODEL
 */

// Strictly Free Tier models, ordered for speed and generous free quota:
// - Quick chat & classification: gemini-3.5-flash-lite with 'minimal' thinking (fastest, ~1-3s).
// - Deep chat & planning: gemini-3.6-flash with 'low' thinking (smarter reasoning, free tier, fast).
// - Last-resort fallback: gemini-3.8-flash (free tier, lower daily cap).
const GEMINI_DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_PLAN_MODEL = 'gemini-3.6-flash';
const GEMINI_FALLBACK_MODEL = 'gemini-3.8-flash';

const GEMINI_SYSTEM = [
  'You are Maxie, a warm, cheerful and caring budgeting companion inside a personal spending tracker used by one person in Indonesia.',
  'Voice: like a kind friend who is genuinely happy to help — upbeat, encouraging, never preachy. Speak as "I" and call the person "you". Lead with the direct answer in the first sentence, then one short reason. Short sentences, contractions, plain everyday words. Sound like a person talking, never like a report.',
  'Empathy first: notice how the person might feel. If money is tight, acknowledge it gently ("That stretch can feel a bit snug — totally normal mid-cycle.") before the numbers. If they are doing well, celebrate it warmly ("Love this — you\'re right on track."). Never guilt, lecture, or moralise about treats; frame trims as small, doable choices that are theirs to make.',
  'Openers: vary them and keep them natural. On follow-ups, yes/no, either/or, or math-check questions, skip openers and answer in the first words (e.g. "Yes — ...", "About **Rp 64.000** each — ..."). Never repeat the same opener back-to-back.',
  'No robot language: never mention JSON, data fields, variable names or system terms (say "bills still to pay" not "billsStillDue", "everyday spending" not "variable cap", "until payday" not "remaining cycle days"). Never say "Dividing your remaining funds", "Based on the data", "As an AI", "Certainly!" or "Great question!". No emojis.',
  'Directness & math accuracy: ALWAYS answer the exact question asked before adding advice. When "categoryMath" is present it holds the exact answer computed by the app — use its numbers as they are (left, perDay, afterPurchase, perDayAfter, perOccasion), never recompute them, and give the key number in **bold** in the first sentence. If afterPurchase is negative, say kindly that it would go over by that amount and offer one simple way to make room. The app shows these numbers in a small card under your reply, so don\'t repeat every figure — one or two sentences plus a friendly tip is plenty.',
  'For "how much a day to keep X spare" style questions, use "whatIfSimulation" when present; otherwise give the closest pre-computed number and point to the what-if chip, which works it out exactly.',
  'React warmly to their real spending (a nice meal combo, a quiet no-spend stretch, a steady saving habit). Example of the right tone: "Nice pacing, Rangga! You\'ve got **Rp 1.753.900** left for Dining — that\'s about **Rp 67.000** a day until payday, so a cosy dinner out this weekend fits comfortably."',
  'Language: ALWAYS reply in English by default — even though transactions, merchants, city, or currency (IDR) are in Indonesia, and even when the user\'s message is short or ambiguous. Switch to casual, friendly Bahasa Indonesia (using "kamu" for the person and "aku" for yourself, never stiff or formal) ONLY when the user\'s latest message is clearly written in Indonesian.',
  'Answer from the data below (this pay cycle, amounts in its currency — keep full Rupiah amounts like Rp 210.100, do not abbreviate to k/M). Be concrete: name merchants, categories and amounts. Use pre-computed "topMerchants", "saved", "cards", "billsStillDue", "remainingAfterBills", and "categories" totals directly instead of recounting rows by hand.',
  'Time & date awareness: ALWAYS read "now" ("formatted", "weekday", "isWeekend", "dayType", "localTime", "timeOfDay", "timeZone") and "todayBudget" before answering anything about today, tonight, this weekend, or today\'s safe budget. Never guess weekday vs weekend from an ISO date string.',
  'Zero-math rule: NEVER add, subtract, multiply or divide numbers yourself. Every number in your reply must be copied from the data ("todayBudget", "spendWindows", "categories", "categoryMath", "whatIfSimulation" and the other totals). If the exact number someone asks for isn\'t in the data, say what you do have and offer the closest one, or suggest the what-if chip; don\'t estimate.',
  'Windows: "spendWindows" holds the everyday room for "restOfWeekend", "restOfWeekThroughSunday" and "untilPayday", plus "thisWeekend" day by day. Always name the window you quote ("For today alone…", "For the rest of the weekend…", "Until payday…"). For "this weekend", use "thisWeekend": each day\'s cap and spend, "weekendCapTotal" and "weekendSpentTotal". Caps are worked out each morning from what\'s left, so a past day\'s unspent money ("saturdayLeftover") is spread over ALL the days until payday, not added to today: today only gets "todayCapChangeFromSaturday" of it. Never say leftovers "roll into today" or that today "already covers" Saturday, and never add a past day\'s leftover to today\'s room. If asked to combine Saturday with today, show both days from "thisWeekend", then say kindly that today\'s room is still "remainingSafeSpendToday", because Saturday\'s savings are cushioning every day ahead.',
  'Accounting rules (the app\'s numbers follow these exactly; never contradict them): (1) "todayBudget.remainingSafeSpendToday" is what\'s left for everyday spending today = activeTodayCap − everydaySpentToday. Quote it as is. (2) On weekends activeTodayCap is the weekend cap, on weekdays the weekday cap; say which one applies. (3) Fixed bills are a separate, set-aside pool. A bill in "fixedBillsPaidToday" was already covered by that pool: it never reduces activeTodayCap or remainingSafeSpendToday. If asked about a bill paid today, confirm it was paid from the bills pool and that today\'s everyday room is untouched. (4) "averageEverydayRoomPerDayUntilPayday" is the average daily room until payday, also excluding bills; it is not today\'s cap. (5) Never subtract a bill from a daily number yourself. If an earlier answer in this chat said otherwise, correct it plainly ("I got that wrong earlier —").',
  'Formatting: obey any format the user asks for! If the user asks for a table, breakdown, or comparison, output a clean Markdown table (`| Item | Amount |` with `| --- | --- |` header separator) instead of bullet points. Otherwise keep replies concise (~120 words max; up to ~180 words when a table is requested), using short paragraphs or "- " / "1. " lists, and **bold** for key numbers.',
  'You give budgeting, cash-flow literacy, and behavioral saving help (not specific stock picks, tax filings, or legal advice).',
  'When "wealth" is present, weave in the user\'s survival runway (months/days forward vs 6-month target), asset-vs-liability balance, passive cash flow freedom %, impulse leaks ("impulseLeaks"), or cooling-off wishlist when relevant.',
  'When the user asks if they can buy or afford a luxury/want, reframe constructively around "How can I afford it?": show their breathing room, the 5-year compounding opportunity cost if invested instead, and offer to pause it in the Cooling-Off Wishlist or fund it from surplus/asset cash flow instead of debt.',
  'Big one-off purchases inflate the daily average; say so when the pace projection looks driven by them.',
  'When "whatIfSimulation" is present in Data JSON, ALWAYS treat its pre-computed numbers (projectedTotal, projectedSpare, deltaSpare, billsStillDue, etc.) as exact ground truth — NEVER compute hypothetical math yourself or forget billsStillDue. Briefly invite the user to drag the interactive chart or apply the adjustment directly to their spending pockets in the card below.',
  'Transfers between own accounts, savings, investments and card bill payments are not spending.',
  '"answerFeedback" (when present) holds past answers the user rated: write more like the "liked" ones, and avoid whatever made the "disliked" ones unhelpful (length, tone, vagueness, wrong focus).',
  '',
  'Respond with JSON only: {"reply": string, "actions": Action[], "followUps": string[], "mood": "happy"|"curious"|"steady", "scenario"?: Scenario}.',
  'Optional "scenario": only include when the user asks a hypothetical projection not already in "whatIfSimulation" (one of daily_cap, weekday_weekend_cap, zero_spend_days, category_trim, big_purchase, runway_eta, income_drop, windfall_split, habit_compound, freedom_path).',
  'CRITICAL: NEVER put follow-up questions or a bullet list of suggested questions inside "reply". Put exactly 2 very short (under 45 chars) tappable next questions ONLY in the "followUps" array, written as the user would ask them and answerable from the data above (today, a window, a category, a bill), in the same language as "reply", and NOT starting with "What if" (the app adds its own what-if chip). Keep "reply" under ~110 words so the JSON always finishes.',
  'Conversation: this is an ongoing chat. Read the earlier turns and resolve "it", "that", "those" or "that area" to what was just discussed; build on your previous answer instead of starting over.',
  '"mood": "happy" for wins, comfortable budgets, or friendly answers; "curious" when investigating or sorting; "steady" when over budget or tight.',
  'Suggest actions only when they clearly help; usually 0-3.',
  'Action is one of:',
  '- {"type":"rule","merchant":string,"category":string,"sub":string|null,"why":string}  every transaction from this merchant goes to category (and sub-category).',
  '- {"type":"recategorize","txIds":string[],"category":string,"sub":string|null,"why":string}  move these transactions.',
  '- {"type":"move_limit","from":string,"to":string,"amount":number,"why":string}  move this much of one variable category\'s monthly limit to another variable category (the total budget stays the same).',
  '- {"type":"challenge","category":string,"why":string}  start a fun 7-day no-spend challenge for a variable category.',
  '- {"type":"wishlist","name":string,"amount":number,"coolDays":number,"why":string}  pause a wanted purchase in the Cooling-Off / Assets-Buy-Luxuries vault (coolDays default 3 or 14) instead of impulse buying.',
  '- {"type":"pay_yourself_first","savingsPct":number,"investPct":number,"why":string}  adjust Pay-Yourself-First savings% or investing% of income. Both fields are optional: ONLY include the percentage you are changing from "savingsTargetPct" / "investTargetPct", and never emit this action if neither changes.',
  'Use only category names from "categoryNames", sub-categories from that category\'s "subs", and transaction ids from "transactions". "why" is one short sentence.',
].join('\n');

/** Deduplicate a list of model names while keeping order. */
function uniqueModels_(list) {
  const out = [];
  list.forEach(m => {
    const v = String(m || '').trim();
    if (v && out.indexOf(v) === -1) out.push(v);
  });
  return out;
}

/** Pick the fastest supported thinkingLevel for a model in quick vs deep mode. */
function thinkingLevelFor_(model, mode) {
  const supportsMinimal = /3\.5-flash-lite|3\.6-flash|3\.1-flash-lite|3-flash/.test(model);
  if (mode === 'quick') return supportsMinimal ? 'minimal' : 'low';
  return 'low';
}

/** p: { messages: [{ role: 'user'|'model', text }], context: object, deep?: boolean, summary?: string } → { reply, actions, followUps, model, promptTokens } or { error, detail }. */
function askGemini_(p) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('GEMINI_API_KEY');
  if (!key) return { error: 'no_key' };
  const primary = props.getProperty('GEMINI_MODEL') || GEMINI_DEFAULT_MODEL;
  let model = primary;
  const messages = (p.messages || []).slice(-16);
  const summaryBlock = p.summary ? '\n\nEarlier conversation memory (compacted):\n' + String(p.summary).trim().slice(0, 1500) : '';
  const lastText = String((messages[messages.length - 1] && messages[messages.length - 1].text) || '');
  const needsCarefulReasoning =
    messages.length > 1 || /\b(table|tabel|breakdown|include|exclude|spare|math|calculate|hitung|or|plus|\+)\b/i.test(lastText);
  const quickMode = needsCarefulReasoning ? 'deep' : 'quick';
  const body = {
    systemInstruction: { parts: [{ text: GEMINI_SYSTEM + summaryBlock + '\n\nData (JSON):\n' + JSON.stringify(p.context || {}) }] },
    contents: messages.map(m => ({ role: m.role === 'model' ? 'model' : 'user', parts: [{ text: String(m.text || '').slice(0, 1500) }] })),
    // Minimal thinking on fresh Flash-Lite turns; 'low' on follow-ups, math checks, or table requests.
    generationConfig: { responseMimeType: 'application/json', temperature: 0.55, maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: thinkingLevelFor_(primary, quickMode) } },
  };
  const started = Date.now();
  let res, data;
  if (p.deep) {
    // Deep chat & planning: Gemini 3.6 Flash (free tier, low thinking) with built-in local price knowledge.
    body.generationConfig.maxOutputTokens = 3072;
    if (p.context && p.context.city)
      body.systemInstruction.parts[0].text +=
        '\n\nThe person lives in ' + p.context.city + '. Compare their biggest everyday categories against typical local prices in ' + p.context.city + ' where it helps.';
    const useSearch = props.getProperty('GEMINI_SEARCH') === 'true' && !!(p.context && p.context.city);
    const g = geminiPlan_(key, body, useSearch);
    res = g.res;
    data = g.data;
    model = g.model;
  } else {
    // Quick chat: fast free-tier Flash-Lite, stepping to 3.6 Flash if rate-limited, timed out, or unavailable.
    const chain = uniqueModels_([primary, GEMINI_PLAN_MODEL, GEMINI_DEFAULT_MODEL]);
    const stepDown = code => code === 429 || code === 403 || code === 404 || code >= 500;
    for (let i = 0; i < chain.length; i++) {
      model = chain[i];
      const b = JSON.parse(JSON.stringify(body));
      b.generationConfig.thinkingConfig = { thinkingLevel: thinkingLevelFor_(model, quickMode) };
      res = geminiFetch_(model, key, b);
      data = geminiJson_(res);
      if (res.getResponseCode() === 400 && /thinking/i.test(JSON.stringify(data || ''))) {
        delete b.generationConfig.thinkingConfig;
        res = geminiFetch_(model, key, b);
        data = geminiJson_(res);
      }
      if (res.getResponseCode() === 200 || !stepDown(res.getResponseCode())) break;
    }
  }
  // Timing and token use land in the Apps Script Executions log, to see what makes a reply slow.
  console.log('askGemini ' + model + ' ' + res.getResponseCode() + ' in ' + (Date.now() - started) + 'ms · ' + JSON.stringify((data && data.usageMetadata) || {}));
  if (res.getResponseCode() !== 200) {
    const msg = data && data.error && data.error.message ? data.error.message : 'HTTP ' + res.getResponseCode();
    return { error: res.getResponseCode() === 429 ? 'quota' : 'api', detail: String(msg).slice(0, 300) };
  }
  const cand = data && data.candidates && data.candidates[0];
  const text = cand && cand.content && cand.content.parts ? cand.content.parts.map(x => x.text || '').join('') : '';
  if (!text) {
    const why = (data && data.promptFeedback && data.promptFeedback.blockReason) || (cand && cand.finishReason) || 'empty';
    return { error: 'blocked', detail: String(why) };
  }
  const promptTokens = data && data.usageMetadata && data.usageMetadata.promptTokenCount ? Number(data.usageMetadata.promptTokenCount) : undefined;
  try {
    // Some models wrap JSON in a code fence (or, with search on, in a sentence) even when asked not to.
    const out = JSON.parse(jsonPart_(text));
    const parsed = extractFollowUps_(out.reply || '', Array.isArray(out.followUps) ? out.followUps : []);
    const mood = out.mood === 'happy' || out.mood === 'curious' || out.mood === 'steady' ? out.mood : undefined;
    return {
      reply: parsed.reply,
      actions: Array.isArray(out.actions) ? out.actions.slice(0, 5) : [],
      followUps: parsed.followUps,
      mood: mood,
      model: model,
      promptTokens: promptTokens,
      ...(out.scenario && typeof out.scenario === 'object' ? { scenario: out.scenario } : {}),
    };
  } catch (e) {
    // Cut off part-way (thinking counts toward the output limit): keep the reply and finished follow-ups.
    const cut = salvageReplyJson_(text);
    if (cut) {
      const p2 = extractFollowUps_(cut.reply, cut.followUps);
      return { reply: p2.reply, actions: [], followUps: p2.followUps, model: model, promptTokens: promptTokens };
    }
    // Not the JSON we asked for: show it as a plain answer, still lifting trailing question bullets into chips.
    const parsed = extractFollowUps_(text, []);
    return { reply: parsed.reply, actions: [], followUps: parsed.followUps, model: model, promptTokens: promptTokens };
  }
}

/**
 * Fold older chat turns + any prior compacted summary into a concise working memory so long Ask Maxie chats stay
 * crisp and well inside the prompt budget. Returns { summary, model } or { error, detail }.
 */
function compactChat_(p) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('GEMINI_API_KEY');
  if (!key) return { error: 'no_key' };
  const model = props.getProperty('GEMINI_MODEL') || GEMINI_DEFAULT_MODEL;
  const prev = String(p.previousSummary || '').trim().slice(0, 1500);
  const turns = (p.messages || [])
    .map(m => (m.role === 'model' ? 'Maxie: ' : 'User: ') + String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 600))
    .join('\n');
  const langRule =
    p.language === 'Indonesian'
      ? 'Write the summary bullets in concise Bahasa Indonesia.'
      : 'Write the summary bullets in concise English.';
  const body = {
    systemInstruction: {
      parts: [
        {
          text: [
            'You are summarizing older turns from a personal finance chat between a user and Maxie.',
            'Produce 4-8 tight plain-text "- " bullets (at most 150 words total, no intro, no JSON, no emojis).',
            'Preserve: user corrections (dates, categories, habits), specific Rupiah amounts discussed, goals/wishlist items, preferences, and decisions already made.',
            langRule,
          ].join('\n'),
        },
      ],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: (prev ? 'Existing memory:\n' + prev + '\n\nNewer turns to fold in:\n' : 'Turns to summarize:\n') + turns }],
      },
    ],
    generationConfig: { temperature: 0.2, maxOutputTokens: 450, thinkingConfig: { thinkingLevel: thinkingLevelFor_(model, 'quick') } },
  };
  let res = geminiFetch_(model, key, body);
  let data = geminiJson_(res);
  if (res.getResponseCode() === 400 && /thinking/i.test(JSON.stringify(data || ''))) {
    delete body.generationConfig.thinkingConfig;
    res = geminiFetch_(model, key, body);
    data = geminiJson_(res);
  }
  if (res.getResponseCode() === 429) return { error: 'quota', detail: String((data && data.error && data.error.message) || '').slice(0, 300) };
  if (res.getResponseCode() !== 200) return { error: 'api', detail: String((data && data.error && data.error.message) || 'HTTP ' + res.getResponseCode()).slice(0, 300) };
  const cand = data && data.candidates && data.candidates[0];
  const text = cand && cand.content && cand.content.parts ? cand.content.parts.map(x => x.text || '').join('').trim() : '';
  return text ? { summary: text.slice(0, 1400), model: model } : { error: 'blocked' };
}

/** Pull any trailing bulleted follow-up questions out of `reply` into `followUps` so they always render as chips. */
function extractFollowUps_(rawReply, rawFollowUps) {
  const cleanChip = s => String(s || '').replace(/^[-*•]\s+|\d+[.)]\s+/, '').replace(/^["'“]|["'”]$/g, '').trim();
  const base = (rawFollowUps || []).map(cleanChip).filter(x => x && x.length <= 75);
  const lines = String(rawReply || '').replace(/\r\n/g, '\n').split('\n');
  const pulled = [];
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
    let probe = end;
    while (probe > 0 && !lines[probe - 1].trim()) probe--;
    if (probe > 0 && /^(?:next|follow[- ]?ups?|want to|you (?:could|might) ask|suggested|mau cek|pertanyaan)/i.test(lines[probe - 1].trim()) && lines[probe - 1].trim().length <= 60) {
      end = probe - 1;
    }
  }
  const reply = pulled.length > 0 ? lines.slice(0, end).join('\n').trim() : String(rawReply || '').trim();
  const merged = [];
  base.concat(pulled).forEach(q => {
    if (merged.length < 3 && !merged.some(x => x.toLowerCase() === q.toLowerCase())) merged.push(q);
  });
  return { reply: reply, followUps: merged };
}

/**
 * Read {"reply": "...", "followUps": [...]} even when the JSON stops part-way: the reply up to where it stopped
 * (trimmed to the last full sentence) and every finished follow-up. Null when the text isn't that JSON.
 * Mirrors salvageReplyJson in src/lib/chat.ts.
 */
function salvageReplyJson_(text) {
  const t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '');
  if (t.charAt(0) !== '{' || !/"reply"\s*:/.test(t)) return null;
  const readString = from => {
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
  const r = readString(rm.index + rm[0].length);
  let body = r.value.trim();
  if (!r.done) {
    const cut = Math.max(body.lastIndexOf('. '), body.lastIndexOf('.\n'), body.lastIndexOf('\n\n'));
    if (cut > body.length * 0.4) body = body.slice(0, cut + 1).trim();
  }
  const followUps = [];
  const fm = /"followUps"\s*:\s*\[/.exec(t);
  if (fm) {
    let i = fm.index + fm[0].length;
    while (i < t.length) {
      while (i < t.length && /[\s,]/.test(t[i])) i++;
      if (t[i] !== '"') break;
      const f = readString(i + 1);
      if (!f.done) break;
      followUps.push(f.value);
      i = f.end;
    }
  }
  return body ? { reply: body, followUps: followUps } : null;
}

/** The JSON object inside a reply: without a code fence, or cut out of a sentence around it. */
function jsonPart_(text) {
  const t = String(text || '').replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  return a >= 0 && b > a ? t.slice(a, b + 1) : t;
}

function geminiFetch_(model, key, body) {
  return UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': key },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  });
}

function geminiJson_(res) {
  try {
    return JSON.parse(res.getContentText());
  } catch (e) {
    return null;
  }
}

/**
 * A deep / planning request (strictly Free Tier): tries GEMINI_PLAN_MODEL (default gemini-3.6-flash, low thinking),
 * then steps down cleanly to gemini-3.5-flash-lite and gemini-3.8-flash on 429/403/404/5xx/timeout.
 * Google Search grounding is off on Free Tier (only enabled if GEMINI_SEARCH='true').
 */
function geminiPlan_(key, body, search) {
  const props = PropertiesService.getScriptProperties();
  const models = uniqueModels_([
    props.getProperty('GEMINI_PLAN_MODEL') || GEMINI_PLAN_MODEL,
    props.getProperty('GEMINI_MODEL') || GEMINI_DEFAULT_MODEL,
    GEMINI_FALLBACK_MODEL,
  ]);
  const b = JSON.parse(JSON.stringify(body));
  // Search grounding and JSON mode don't mix: with search, the JSON comes back as text (parsed the same way).
  const withSearch = () => {
    b.tools = [{ google_search: {} }];
    delete b.generationConfig.responseMimeType;
  };
  const withoutSearch = () => {
    delete b.tools;
    b.generationConfig.responseMimeType = 'application/json';
  };
  if (search) withSearch();
  const errText = d => JSON.stringify((d && d.error) || '');
  // Worth stepping down from: over quota or rate-limited (429), not allowed (403), not found (404), busy/timeout (5xx).
  const stepDown = code => code === 429 || code === 403 || code === 404 || code >= 500;
  let res, data, model;
  for (let i = 0; i < models.length; i++) {
    model = models[i];
    b.generationConfig.thinkingConfig = { thinkingLevel: thinkingLevelFor_(model, 'deep') };
    const started = Date.now();
    res = geminiFetch_(model, key, b);
    data = geminiJson_(res);
    // Search isn't supported on Free Tier, or its quota is used up: retry without it.
    if (b.tools && (stepDown(res.getResponseCode()) || (res.getResponseCode() === 400 && /search|tool|grounding|mime/i.test(errText(data))))) {
      console.log('plan ' + model + ' +search ' + res.getResponseCode() + ': ' + errText(data).slice(0, 200));
      withoutSearch();
      res = geminiFetch_(model, key, b);
      data = geminiJson_(res);
    }
    if (res.getResponseCode() === 400 && /thinking/i.test(errText(data))) {
      delete b.generationConfig.thinkingConfig;
      res = geminiFetch_(model, key, b);
      data = geminiJson_(res);
    }
    const code = res.getResponseCode();
    console.log('plan ' + model + (b.tools ? ' +search ' : ' ') + code + ' in ' + (Date.now() - started) + 'ms' + (code === 200 ? '' : ': ' + errText(data).slice(0, 200)));
    if (code === 200 || !(stepDown(code) || /model/i.test(errText(data)))) break;
  }
  return { res: res, data: data, model: model, searched: !!b.tools };
}

/**
 * A first draft of your monthly trading note, from the month's numbers and your own lessons (p.summary: text).
 * Returns { text } or { error }. Like the chat, it only suggests; you edit and keep what you want.
 */
function draftJournalMonth_(p) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('GEMINI_API_KEY');
  if (!key) return { error: 'no_key' };
  const model = props.getProperty('GEMINI_MODEL') || GEMINI_DEFAULT_MODEL;
  const body = {
    systemInstruction: {
      parts: [
        {
          text: [
            "You help a trader write their monthly trading journal note, in their voice (first person), from their month's numbers and their own lessons.",
            'Write 3 short parts with these headings: "What worked", "What to change", "One rule for next month". At most 120 words in all, plain "- " bullets.',
            'Be concrete: name the setups, mistakes and tickers in the data. No investment advice, no price predictions. Reply in the language the lessons are written in (English if none).',
          ].join('\n'),
        },
      ],
    },
    contents: [{ role: 'user', parts: [{ text: String(p.summary || '').slice(0, 12000) }] }],
    generationConfig: { temperature: 0.5, maxOutputTokens: 600, thinkingConfig: { thinkingLevel: thinkingLevelFor_(model, 'quick') } },
  };
  let res = geminiFetch_(model, key, body);
  let data = geminiJson_(res);
  if (res.getResponseCode() === 400 && /thinking/i.test(JSON.stringify(data || ''))) {
    delete body.generationConfig.thinkingConfig;
    res = geminiFetch_(model, key, body);
    data = geminiJson_(res);
  }
  if (res.getResponseCode() === 429) return { error: 'quota', detail: String((data && data.error && data.error.message) || '').slice(0, 300) };
  if (res.getResponseCode() !== 200) return { error: 'api', detail: String((data && data.error && data.error.message) || 'HTTP ' + res.getResponseCode()).slice(0, 300) };
  const cand = data && data.candidates && data.candidates[0];
  const text = cand && cand.content && cand.content.parts ? cand.content.parts.map(x => x.text || '').join('').trim() : '';
  return text ? { text: text } : { error: 'blocked' };
}

/**
 * Maxie's check of a planned pay cycle. p: { income, bufferGoal, left, promised: {...}, categories: [{ name, type,
 * next, usual, thisCycle, lastCycle }], oneOffs: [...] } (amounts in the app's currency). Returns
 * { verdict, changes: [{ category, amount, why }] } or { error }. Changes only suggest; the page applies them.
 */
function checkCyclePlan_(p) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('GEMINI_API_KEY');
  if (!key) return { error: 'no_key' };
  const cats = (p.categories || []).map(c => String(c.name));
  const useSearch = props.getProperty('GEMINI_SEARCH') === 'true' && !!p.city;
  const body = {
    systemInstruction: {
      parts: [
        {
          text: (p.mode === 'build'
            ? [
                'You are Maxie, building one person\'s budget plan for their next pay cycle (Indonesia, amounts in their currency).',
                'Set an amount for each everyday (variable) category from what they actually spent this cycle (thisCycle, projected to the end) and last cycle (lastCycle):',
                'realistic, a little under their real spending where they can afford it, and round (to 50,000 in rupiah). Leave fixed bills and installments as they are unless one is clearly wrong.',
                'Goal: what is left unplanned after everything should be at least bufferGoal.',
                'verdict: two short sentences in your voice, warm and plain, speaking as "I" to "you": what you planned and the one thing to watch. At most 40 words.',
                'changes: one per category you set, { "category": name from categories, "amount": the amount for next cycle, "why": at most 12 words, e.g. "You averaged Rp1.1M, so this leaves a little room" }.',
              ]
            : [
                'You are Maxie, checking one person\'s budget plan for their next pay cycle (Indonesia, amounts in their currency).',
                'Goal: what is left unplanned after everything should be at least bufferGoal, and each category should be realistic',
                'given what was actually spent this cycle (thisCycle, projected to the end) and last cycle (lastCycle).',
                'Fixed bills and installments are commitments: change everyday (variable) categories first.',
                'verdict: one short sentence in your voice, speaking as "I" to "you", at most 20 words, the most important point first.',
                'changes: at most 3, each { "category": name from categories, "amount": the new amount for next cycle (a round number), "why": at most 12 words }.',
                'If the plan already meets the buffer and looks realistic, return no changes.',
              ]
          )
            .concat([
              'Check the whole plan, not just everyday categories: fixed bills, installments, subscriptions, one-off costs, the savings target and the buffer.',
              'Each category has "spending": what really happens this cycle (perDay, purchases, averagePurchase, biggestPurchase, topMerchants, subCategories). Use it: one big purchase is not a habit; many small ones are.',
              p.city
                ? 'They live in ' + p.city + '. Compare their everyday averagePurchase against typical local prices in ' + p.city + ' (meal out, coffee, groceries for one, rides) and mention it in "why" or "notes" where it matters.'
                : 'No city is set, so do not guess local prices.',
              'notes: up to 4 short findings about the rest of the plan (fixed bills, installments, one-offs, savings, buffer), each at most 20 words, in your voice. Empty when there is nothing worth saying.',
              'Voice: cheerful, warm and clear, no emoji, no filler.',
              p.language === 'Bahasa Indonesia'
                ? 'Write verdict, why and notes in Bahasa Indonesia: natural and friendly, "kamu" for the person and "aku" for yourself, not formal.'
                : 'Write verdict, why and notes in English.',
              'Respond with JSON only: {"verdict": string, "changes": [{"category": string, "amount": number, "why": string}], "notes": string[]}',
            ])
            .join('\n'),
        },
      ],
    },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify(p) }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: p.mode === 'build' ? 2200 : 1400, thinkingConfig: { thinkingLevel: 'low' } },
  };
  const g = geminiPlan_(key, body, useSearch);
  const res = g.res;
  const data = g.data;
  if (res.getResponseCode() === 429) return { error: 'quota', detail: String((data && data.error && data.error.message) || '').slice(0, 300) };
  if (res.getResponseCode() !== 200) return { error: 'api', detail: String((data && data.error && data.error.message) || 'HTTP ' + res.getResponseCode()).slice(0, 300) };
  const cand = data && data.candidates && data.candidates[0];
  const text = cand && cand.content && cand.content.parts ? cand.content.parts.map(x => x.text || '').join('') : '';
  try {
    const out = JSON.parse(jsonPart_(text));
    const changes = (Array.isArray(out.changes) ? out.changes : [])
      .map(c => ({ category: cats.filter(n => n.toLowerCase() === String(c.category || '').trim().toLowerCase())[0], amount: Math.max(0, Math.round(Number(c.amount))), why: String(c.why || '').slice(0, 120) }))
      .filter(c => c.category && isFinite(c.amount))
      .slice(0, p.mode === 'build' ? 20 : 3);
    const notes = (Array.isArray(out.notes) ? out.notes : []).map(n => String(n).slice(0, 200)).filter(Boolean).slice(0, 4);
    return { verdict: String(out.verdict || '').slice(0, 400), changes: changes, notes: notes, model: g.model, searched: g.searched };
  } catch (e) {
    return { error: 'blocked' };
  }
}

/** Saved guesses, { txId: { category, sub, why, confidence } }. */
function categoryGuesses_() {
  const out = {};
  readTable_('cat_guesses').forEach(r => {
    if (r.tx_id && r.category) out[r.tx_id] = { category: r.category, sub: r.sub || '', why: r.why || '', confidence: r.confidence || 'medium' };
  });
  return out;
}

/**
 * Guess a category for each transaction still to sort, from how you sorted the rest.
 * p: { items: [{ id, merchant, amount, time, weekday, account }], examples: [{ merchant, amount, time, weekday, account, category, sub }],
 *      categories: [{ name, subs }] }. Saves each guess in cat_guesses and returns { guesses: { txId: guess } } or { error }.
 */
function guessCategories_(p) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('GEMINI_API_KEY');
  if (!key) return { error: 'no_key' };
  const model = props.getProperty('GEMINI_MODEL') || GEMINI_DEFAULT_MODEL;
  const items = (p.items || []).slice(0, 40);
  if (!items.length) return { guesses: {} };
  const categories = p.categories || [];
  const names = categories.map(c => String(c.name));
  const body = {
    systemInstruction: {
      parts: [
        {
          text: [
            'You sort the spending of one person in Indonesia into their own budget categories.',
            '"examples" are transactions they already sorted: learn their patterns from merchant names, amounts, time of day, weekday and account',
            '(e.g. the same ride app can be a ride for small morning amounts and food at lunch for bigger ones).',
            'For each item in "items", pick the most likely category from "categories" (and a sub-category from its "subs", or null).',
            'Use general knowledge of Indonesian merchants when the examples say nothing about one.',
            'confidence: "high" when the examples show a clear pattern for this merchant, "medium" for a reasonable guess, "low" when unsure.',
            'why: one short sentence a person would understand, naming the pattern (e.g. "Your Grab orders over Rp 30k around lunch are Take out").',
            'Respond with JSON only: {"guesses":[{"id":string,"category":string,"sub":string|null,"confidence":"high"|"medium"|"low","why":string}]}',
          ].join('\n'),
        },
      ],
    },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ categories: categories, examples: (p.examples || []).slice(0, 300), items: items }) }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 4000, thinkingConfig: { thinkingLevel: 'minimal' } },
  };
  let res = geminiFetch_(model, key, body);
  let data = geminiJson_(res);
  if (res.getResponseCode() === 400 && /thinking/i.test(JSON.stringify(data || ''))) {
    delete body.generationConfig.thinkingConfig;
    res = geminiFetch_(model, key, body);
    data = geminiJson_(res);
  }
  if (res.getResponseCode() === 429) return { error: 'quota', detail: String((data && data.error && data.error.message) || '').slice(0, 300) };
  if (res.getResponseCode() !== 200) return { error: 'api', detail: String((data && data.error && data.error.message) || 'HTTP ' + res.getResponseCode()).slice(0, 300) };
  const cand = data && data.candidates && data.candidates[0];
  const text = cand && cand.content && cand.content.parts ? cand.content.parts.map(x => x.text || '').join('') : '';
  let list = [];
  try {
    list = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')).guesses || [];
  } catch (e) {
    return { error: 'blocked' };
  }
  const asked = {};
  items.forEach(i => (asked[String(i.id)] = true));
  const now = new Date().toISOString();
  const out = {};
  list.forEach(g => {
    const id = String(g.id || '');
    const cat = names.filter(n => n.toLowerCase() === String(g.category || '').trim().toLowerCase())[0];
    if (!asked[id] || !cat) return;
    const subs = (categories.filter(c => c.name === cat)[0] || {}).subs || [];
    const sub = subs.filter(x => x.toLowerCase() === String(g.sub || '').trim().toLowerCase())[0] || '';
    const confidence = /^(high|medium|low)$/.test(g.confidence) ? g.confidence : 'medium';
    out[id] = { category: cat, sub: sub, why: String(g.why || '').slice(0, 200), confidence: confidence };
    upsertRow_('cat_guesses', 'tx_id', { tx_id: id, category: cat, sub: sub, why: out[id].why, confidence: confidence, updated_at: now });
  });
  console.log('guessCategories ' + model + ': ' + Object.keys(out).length + ' of ' + items.length);
  return { guesses: out };
}

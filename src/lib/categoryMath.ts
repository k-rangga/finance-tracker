/**
 * Ask Maxie's per-category calculator. Questions like "if I plan 5 more cafe visits, how much per visit?",
 * "if I buy an 80k coffee today, how much is left for Cafe?" or "how much can I spend daily on dining and take out?"
 * are answered here in code, so the numbers are exact and Maxie only has to say them kindly.
 */
import type { Budget } from './budget';
import type { Cycle } from './cycle';
import type { Currency } from './format';

export type CategoryMathRow = {
  name: string;
  limit: number;
  spent: number;
  /** Bills still due in this category (set aside from `left`). */
  billsDue?: number;
  /** What's left in the category before anything hypothetical. */
  left: number;
  /** `left` spread over the days to payday (today included). */
  perDay: number;
  /** Left after the hypothetical purchase, when the question has one. */
  afterPurchase?: number;
  perDayAfter?: number;
  /** Budget per planned occasion, when the question counts occasions. */
  perOccasion?: number;
};

export type CategoryMath = {
  kind: 'allowance' | 'occasions' | 'purchase';
  /** Days to payday, today included. */
  days: number;
  occasions?: number;
  purchase?: number;
  rows: CategoryMathRow[];
};

/** Everyday words people use for each built-in variable category (English and Indonesian). */
const ALIASES: Array<[RegExp, string]> = [
  [/\b(dining|makan|food|restaurant|resto|dinner|lunch|breakfast|sarapan|makan siang|makan malam)\b/i, 'Dining'],
  [/\b(cafe|caf[eé]|coffee|kopi|ngopi|matcha|latte)\b/i, 'Cafe'],
  [/\b(take ?out|takeaway|delivery|gofood|grabfood|shopeefood|jajan)\b/i, 'Take out'],
  [/\b(groceries|grocery|belanja dapur|supermarket|sayur)\b/i, 'Groceries'],
  [/\b(shopping|baju|mall|tokped|shopee|online shop)\b/i, 'Shopping'],
  [/\b(transport|grab|gojek|ojol|bensin|parkir|commute|taxi|ride)\b/i, 'Transport'],
  [/\b(entertainment|hiburan|nonton|movie|cinema|concert|game)\b/i, 'Entertainment'],
];

/** Every variable category the question mentions, by name or everyday alias, in the order they appear. */
export function categoriesInText(text: string, budget: Budget): string[] {
  const lower = text.toLowerCase();
  const variable = budget.cats.filter(c => c.type === 'variable' && !c.auto);
  const hits: Array<{ name: string; at: number }> = [];
  for (const c of variable) {
    const at = lower.indexOf(c.name.toLowerCase());
    if (at >= 0) hits.push({ name: c.name, at });
  }
  for (const [re, name] of ALIASES) {
    if (hits.some(h => h.name === name) || !variable.some(c => c.name === name)) continue;
    const m = lower.match(re);
    if (m && m.index != null) hits.push({ name, at: m.index });
  }
  return hits.sort((a, z) => a.at - z.at).map(h => h.name);
}

/** "80k", "80rb", "1.5jt", "Rp 80.000" → number. Percentages are not amounts. */
function amountIn(text: string, currency: Currency): number | null {
  const clean = text.replace(/\d+(?:[.,]\d+)?\s*%/g, ' ');
  const re = /(?:rp\.?\s*)?(\d+(?:[.,]\d+)*)\s*(k|rb|ribu|m|jt|juta)?\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    const unit = (m[2] || '').toLowerCase();
    let raw = m[1];
    let n: number;
    if (unit) {
      n = Number(raw.replace(',', '.')) * (unit === 'k' || unit === 'rb' || unit === 'ribu' ? 1_000 : 1_000_000);
    } else {
      if (currency === 'IDR' && /^\d{1,3}(?:[.,]\d{3})+$/.test(raw)) raw = raw.replace(/[.,]/g, '');
      else raw = raw.replace(',', '.');
      n = Number(raw);
    }
    if (isFinite(n) && (n >= 1_000 || (currency === 'USD' && n > 0))) return Math.round(n);
  }
  return null;
}

const OCCASION_RE =
  /(\d+)\s*(?:more\s+)?(?:times?|x\b|kali|occasions?|visits?|trips?|outings?|meals?|orders?|cups?|rounds?|sessions?|cafes?|dinners?|lunches?|nights?|hangouts?)/i;
const OCCASION_WORD_RE = /\b(?:per|each|every|setiap|tiap|per\s+(?:visit|occasion|trip|cafe|meal|order|kali))\b/i;
const PURCHASE_RE = /\b(buy|buying|spend|spending|order|beli|jajan|pay|bayar|treat)\b/i;
const ALLOWANCE_RE =
  /\b(how much|berapa|left|remaining|rest of|sisa|daily|per day|a day|\/\s*day|sehari|per hari|each day|can i spend|budget for|allowance)\b/i;
/** Questions about trimming, caps or habits belong to the What-If card instead. */
const WHAT_IF_ONLY_RE = /%|\b(cut|trim|reduce|freeze|kurangi|hemat|bekukan|compound|habit|per week|a week|seminggu|invest)\b/i;
const FOLLOW_UP_RE = /\b(that|it|them|those|same|that area|there|instead|again|itu|tadi|yang sama)\b/i;

/**
 * Work out a per-category answer from the question, or null when it isn't one.
 * `earlier` holds previous user questions (newest last) so a follow-up like "and if it's 3 times?" keeps its category.
 */
export function categoryMath(question: string, budget: Budget, cycle: Cycle, currency: Currency, earlier: string[] = []): CategoryMath | null {
  const q = question.trim();
  if (!q || WHAT_IF_ONLY_RE.test(q)) return null;
  const occ = q.match(OCCASION_RE);
  const occasions = occ ? Math.max(1, Math.min(60, Number(occ[1]))) : null;
  const amount = amountIn(occ ? q.replace(occ[0], ' ') : q, currency);
  const purchase = amount != null && PURCHASE_RE.test(q) ? amount : null;
  const asksAllowance = ALLOWANCE_RE.test(q) || OCCASION_WORD_RE.test(q);
  if (occasions == null && purchase == null && !asksAllowance) return null;
  // "How much did I spend on Cafe?" looks back, not ahead: leave it to the regular answer.
  if (occasions == null && purchase == null && /\b(did|spent|last (?:cycle|month|week)|kemarin|bulan lalu)\b/i.test(q)) return null;

  let names = categoriesInText(q, budget);
  if (!names.length && (occasions != null || purchase != null || FOLLOW_UP_RE.test(q))) {
    for (let i = earlier.length - 1; i >= 0 && !names.length; i--) names = categoriesInText(earlier[i], budget);
  }
  if (!names.length) return null;

  const days = Math.max(1, cycle.daysLeft + 1);
  const rows: CategoryMathRow[] = names.flatMap(name => {
    const c = budget.cats.find(x => x.name === name);
    if (!c) return [];
    // Left after the bills still due here (an installment due later this cycle is already spoken for).
    const left = Math.max(0, c.remaining);
    const row: CategoryMathRow = { name, limit: Math.round(c.limit), spent: Math.round(c.spent), ...(c.due >= 1 ? { billsDue: Math.round(c.due) } : {}), left: Math.round(left), perDay: Math.round(left / days) };
    // A purchase belongs to the first category named; occasions share whatever is left after it.
    const isFirst = name === names[0];
    const pool = purchase != null && isFirst ? left - purchase : left;
    if (purchase != null && isFirst) {
      row.afterPurchase = Math.round(pool);
      row.perDayAfter = Math.round(Math.max(0, pool) / days);
    }
    if (occasions != null) row.perOccasion = Math.round(Math.max(0, pool) / occasions);
    return [row];
  });
  if (!rows.length) return null;
  return {
    kind: occasions != null ? 'occasions' : purchase != null ? 'purchase' : 'allowance',
    days,
    ...(occasions != null ? { occasions } : {}),
    ...(purchase != null ? { purchase } : {}),
    rows,
  };
}

/** Compact ground truth for the prompt: the model reads these numbers, it doesn't compute them. */
export function categoryMathForPrompt(m: CategoryMath) {
  return {
    kind: m.kind,
    daysToPaydayIncludingToday: m.days,
    ...(m.occasions != null ? { plannedOccasions: m.occasions } : {}),
    ...(m.purchase != null ? { hypotheticalPurchase: m.purchase } : {}),
    rows: m.rows,
  };
}

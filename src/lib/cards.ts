/**
 * Credit cards: which ones you have (from transactions, card bill payments, card statements in your email and
 * Settings), when each bill is due, and which card a bank transfer most likely paid.
 */
import type { CardStatement, TxRow } from '../data/transactions';
import type { CardDates } from './settings';

/** Card issuers as the importer names them ("CC BCA", "CC Mandiri"…), for adding a card by hand. */
export const CARD_BANKS = [
  'BCA', 'Mandiri', 'BNI', 'BRI', 'CIMB', 'Permata', 'OCBC', 'Danamon', 'UOB', 'HSBC', 'Citi', 'Jenius', 'Mega',
  // Co-branded cards, named after the partner as the importer does (see CO_BRAND in apps-script/Parse.js).
  'Tokopedia', 'Traveloka', 'Shopee', 'Blibli', 'Garuda', 'Lotte',
] as const;

export const cardName = (bank: string) => 'CC ' + (bank.length <= 4 ? bank.toUpperCase() : bank.charAt(0).toUpperCase() + bank.slice(1).toLowerCase());

/** Every card we know of, sorted: spending on it, payments to it, a statement for it, or set up in Settings. */
export function knownCards(rows: Pick<TxRow, 'account' | 'to_account'>[], cards: Record<string, CardDates> = {}, statements: CardStatement[] = []): string[] {
  const names = new Set<string>();
  for (const r of rows) {
    if (r.account?.startsWith('CC ')) names.add(r.account);
    if (r.to_account?.startsWith('CC ')) names.add(r.to_account);
  }
  for (const k of Object.keys(cards)) if (k.startsWith('CC ')) names.add(k);
  for (const st of statements) if (st.account.startsWith('CC ')) names.add(st.account);
  return [...names].sort();
}

/** Cards found in your email or transactions that have no statement/due day set yet. */
export function newCards(known: string[], cards: Record<string, CardDates> = {}): string[] {
  return known.filter(n => !(cards[n]?.due > 0 || cards[n]?.statement > 0));
}

const BANK_WORDS: Array<[RegExp, string]> = [
  [/\bbca\b|klikbca|mybca/i, 'BCA'],
  [/\bmandiri\b|livin/i, 'Mandiri'],
  [/\bbni\b/i, 'BNI'],
  [/\bbri\b|brimo/i, 'BRI'],
  [/\bcimb\b|niaga|octo/i, 'CIMB'],
  [/\bpermata\b/i, 'Permata'],
  [/\bocbc\b|nisp/i, 'OCBC'],
  [/\bdanamon\b/i, 'Danamon'],
  [/\buob\b/i, 'UOB'],
  [/\bhsbc\b/i, 'HSBC'],
  [/\bciti(?:bank)?\b/i, 'Citi'],
  [/\bjenius\b|\bbtpn\b/i, 'Jenius'],
  [/\bmega\b/i, 'Mega'],
  [/\btokopedia\b/i, 'Tokopedia'],
  [/\btraveloka\b/i, 'Traveloka'],
  [/\bshopee\b/i, 'Shopee'],
  [/\bblibli\b/i, 'Blibli'],
  [/\bgaruda\b/i, 'Garuda'],
  [/\blotte\b/i, 'Lotte'],
];

/**
 * The card a transfer most likely paid, from the bank named in its title ("Transfer to BCA Card 4xxx",
 * "MANDIRI KARTU KREDIT") among your cards; with only one card, that one. Null when it can't tell.
 */
export function guessCard(title: string, cards: string[]): string | null {
  for (const [re, bank] of BANK_WORDS) if (re.test(title)) {
    const hit = cards.find(c => c === cardName(bank));
    if (hit) return hit;
  }
  return cards.length === 1 ? cards[0] : null;
}

/** True when a transfer's title reads like a card bill payment. */
export const looksLikeCardPayment = (title: string) => /\b(kartu kredit|credit card|cc payment|bayar cc|pembayaran cc|card payment|tagihan kartu)\b/i.test(title);

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * The card's next due date on or after `today`: the statement's own due date when it hasn't passed, else the
 * due day from Settings in this month or the next. Null when neither is known.
 */
export function nextDue(card: string, cards: Record<string, CardDates> = {}, statements: CardStatement[] = [], today = new Date()): Date | null {
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const st = statements.find(s => s.account === card && s.due);
  if (st?.due && st.due >= iso(t0)) {
    const [y, m, d] = st.due.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  const day = cards[card]?.due || (st?.due ? Number(st.due.slice(8, 10)) : 0);
  if (!(day >= 1 && day <= 31)) return null;
  const inMonth = (y: number, m: number) => new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate()));
  const thisMonth = inMonth(t0.getFullYear(), t0.getMonth());
  return thisMonth >= t0 ? thisMonth : inMonth(t0.getFullYear(), t0.getMonth() + 1);
}

/** Statement and due days to pre-fill in Settings from a card's latest statement email. */
export function datesFromStatement(st: CardStatement | undefined): Partial<CardDates> {
  if (!st) return {};
  return {
    ...(st.statementDate ? { statement: Number(st.statementDate.slice(8, 10)) } : {}),
    ...(st.due ? { due: Number(st.due.slice(8, 10)) } : {}),
  };
}

/**
 * Turn a receipt email into a transaction. Used by Gmail.js; tested by test/parse.test.mjs.
 *
 * parseReceipt({ subject, from, text }) → null (not a transaction) or
 *   { kind, amount, currency, title, category, source, ref, account, to_account }
 * kind: 'spend' | 'income' | 'transfer' | 'reversal'
 * account: where the money came from — 'Bank' | 'E-wallet' | 'CC BCA' | 'CC Mandiri' …
 * to_account: transfers to a credit card only (a bill payment, category 'CC Payment').
 * ref:  a reference shared by emails about the same purchase (e.g. a Grab booking id that also
 *       appears in the card alert), used to drop duplicates and match reversals. May be ''.
 *
 * Handles emails forwarded from another mailbox: the original From/Subject inside the body win.
 * Specific formats first (BCA journal, BCA credit card, blu, Grab), then a generic fallback.
 * Category names must match src/data/categories.ts.
 */

const TRANSFER = 'Transfer';
/** Paying a credit card bill: a transfer to the card, never spending. */
const CC_PAYMENT = 'CC Payment';
/** Money moved to a broker: the Investing pocket, never spending. Must match src/data/categories.ts. */
const INVESTMENT = 'Investment';
const CARD_BANK = /(bca|mandiri|bni|bri|cimb|permata|ocbc|danamon|uob|hsbc|citi(?:bank)?|jenius|mega)\b/i;
const CC_PAYMENT_WORDS = /\b(credit card payment|pembayaran kartu kredit|bayar kartu kredit|payment to credit card|kartu kredit)\b/i;
/** Grab booking/order code, e.g. A-9SNARFAGWUHIAV (the card alert shows it as "Grab* A-…"). */
const GRAB_CODE = /\bA-[A-Z0-9]{10,}\b/;
const INCOME = 'Income';

const CATEGORY_RULES = [
  ['Housing', /\b(sewa|rent|kost?|apartemen|apartment|ipl|mortgage|kpr)\b/i],
  ['Insurance', /\b(asuransi|insurance|premi|prudential|allianz|axa|manulife|bpjs)\b/i],
  ['Utilities', /\b(pln|listrik|electricity|token listrik|pdam|water bill|indihome|biznet|first ?media|myrepublic|pulsa|paket data|gas bill|pgn|telkomsel)\b/i],
  ['Subscriptions', /\b(netflix|spotify|youtube premium|apple\.com\/bill|icloud|google (one|play)|disney|vidio|prime video|chatgpt|openai|anthropic|claude|subscription|langganan|membership)\b/i],
  ['Groceries', /\b(grabmart|supermarket|hypermart|superindo|alfamart|alfamidi|indomaret|ranch market|lotte mart|transmart|hero|sayurbox|segari|astro|grocer|groceries|fresh market|carrefour|aeon|lawson|family ?mart|circle ?k|buah|fruit|sayur|minimarket)\b/i],
  // Food delivery apps: ordered in, not eaten out.
  ['Take out', /\b(grabfood|gofood|shopeefood|take ?away|take ?out|bungkus)\b/i],
  ['Cafe', /\b(cafe|caf[eé]|coffee|kopi|tuku|starbucks|janji jiwa|bakery|patisserie|boba|chatime|mixue|teh|tea)\b/i],
  ['Dining', /\b(restaurant|restoran|resto|rm|mcdonald|kfc|dining|warung|bakso|pentol|mie|bakmi|kwetiau|nasi|ayam|bebek|geprek|pecel|padang|sate|soto|martabak|kebab|roti|dimsum|sushi|ramen|pizza|burger|bowls?|food ?court|food)\b/i],
  // Car service and repairs, before Transport (which keeps fuel, tolls and rides).
  ['Maintenance', /\b(toyota|honda|auto ?2000|bengkel|bodyrepai\w*|servis|spare ?parts?|tambal ban|cuci ac|service ac)\b/i],
  ['Transport', /\b(goride|gocar|grabbike|grabcar|bluebird|taxi|taksi|krl|mrt|lrt|stasiun|transjakarta|busway|bus|feeder|damri|commuter|pertamina|shell|spbu|bensin|fuel|bbm|parkir|parking|e-?toll|tol|flazz|e-?money|tapcash|brizzi|kai|tiket kereta|transportasi|transport)\b/i],
  ['Shopping', /\b(tokopedia|shopee|lazada|blibli|zalora|bukalapak|amazon|uniqlo|ikea|ace hardware|pesanan|order|grabexpress)\b/i],
];

const SOURCE_RULES = [
  ['Ride app email', /\b(grab|gojek|bluebird|maxim)\b/i],
  ['Card receipt', /\b(kartu ?kredit|credit card|kartukreditbca)\b/i],
  ['E-wallet email', /\b(gopay|ovo|dana|shopeepay|linkaja)\b/i],
  ['Marketplace email', /\b(tokopedia|shopee|lazada|blibli|zalora|bukalapak|amazon)\b/i],
  ['Bank email', /\b(bca|blu|mandiri|bni|bri|cimb|permata|jenius|jago|seabank|superbank|danamon|ocbc)\b/i],
  ['Payroll email', /\b(gaji|salary|payroll|payslip)\b/i],
  ['Billing email', /\b(netflix|spotify|apple|google|disney|vidio|subscription|langganan|invoice)\b/i],
];

const TOTAL_WORDS = /(grand total|total bayar|total pembayaran|total tagihan|total payment|total paid|total amount|amount paid|top up amount|transfer amount|jumlah (?:bayar|pembayaran|tagihan|transfer)?|nominal|sejumlah|total|tagihan|amount|charged|dibayar|paid)\s*[:\-]?\s*$/i;
const PROMO_SUBJECT = /\b(promo|promosi|diskon|discount|cashback|voucher|kupon|coupon|flash ?sale|gratis ongkir|free shipping|newsletter|webinar|penawaran|special offer|limited offer|hadiah|giveaway|undian|hemat hingga|save up to|up to \d+%|bonus poin|tukar poin|cicilan 0%|bunga 0%|apply now|daftar sekarang|jangan lewatkan|don'?t miss)\b/i;
const PROMO_BODY = /\b(promo|promosi|cashback|diskon|flash ?sale|kode promo|promo code|minimal transaksi|min\. transaksi|syarat & ketentuan|s&k berlaku|terms & conditions apply|unsubscribe|berhenti berlangganan|kelola preferensi)\b/i;
const TX_CONFIRM = /\b(transaksi berhasil|pembayaran berhasil|payment successful|payment confirmation|thank you for your payment|thank you for using|terima kasih atas pembayaran|terima kasih telah bertransaksi|bukti transaksi|bukti pembayaran|e-receipt|receipt|invoice|tagihan|amount charged|amount paid|total paid|total payment|total bayar|total pembayaran|saldo masuk|dana masuk|transfer masuk|incoming transaction|gaji|salary|payroll|payslip)\b/i;

/** A bank or wallet telling you the transaction did NOT go through. */
const FAILED_WORDS = /\b(transaksi (?:anda |kamu )?gagal|pembayaran (?:anda |kamu )?gagal|transfer (?:anda |kamu )?gagal|top ?up (?:anda |kamu )?gagal|gagal diproses|gagal dilakukan|tidak berhasil|transaction (?:has |was )?failed|payment (?:has |was )?failed|transfer (?:has |was )?failed|failed (?:transaction|payment|transfer)|transaction (?:was )?declined|payment (?:was )?declined|card (?:was )?declined|unsuccessful (?:transaction|payment|transfer))\b/i;
const FAILED_STATUS = /\bstatus(?:\s+transaksi)?\s*[:\-]\s*(gagal|failed|ditolak|declined|unsuccessful|tidak berhasil)\b/i;
const SUCCESS_SUBJECT = /\b(berhasil|sukses|successful|success|completed)\b/i;

/** True when the email reports a failed / declined transaction (checked in the subject and the top of the body only). */
function isFailed_(subject, text) {
  const s = String(subject || '');
  const head = String(text || '').slice(0, 800);
  if (FAILED_WORDS.test(s)) return true;
  if (SUCCESS_SUBJECT.test(s)) return false;
  return FAILED_WORDS.test(head) || FAILED_STATUS.test(String(text || '').slice(0, 3000));
}

function isPromotional_(subject, text) {
  if (PROMO_SUBJECT.test(subject) && !TX_CONFIRM.test(subject)) return true;
  const head = text.slice(0, 1500);
  if (PROMO_BODY.test(head) && !TX_CONFIRM.test(subject + '\n' + head)) return true;
  return false;
}

// ---------------------------------------------------------------- entry point

function parseReceipt(e) {
  const fwd = unwrapForward_(e);
  const subject = fwd.subject;
  const from = fwd.from;
  const text = fwd.text;
  const ownerNames = Array.isArray(e && e.ownerNames) ? e.ownerNames : [];
  const hay = subject + '\n' + from + '\n' + text;
  // A card's monthly bill isn't a transaction, but it tells us the card exists, its due date and what's owed.
  const statement = parseCardStatement_(subject, from, text);
  if (statement) return statement;
  const specific = parseBcaJournal_(subject, text, ownerNames) || parseBcaCard_(subject, text) || parseBlu_(subject, text, ownerNames) || parseGrab_(subject, from, text) || parseTokopedia_(subject, from, text);
  if (!specific && isPromotional_(subject, text)) return null;
  const p = specific || parseGeneric_(subject, from, text, ownerNames);
  if (!p || !(p.amount > 0)) return null;
  const source = p.source || sourceOf_(hay);
  const category = p.category || categoryOf_(p.kind, hay);
  // Headers and title only: bank email footers often mention credit cards.
  const acc = accounts_({ kind: p.kind || 'spend', category: category, source: source, account: p.account, to_account: p.to_account }, subject + '\n' + from + '\n' + (p.title || ''));
  // A card bill payment names its card in the body ("Bank : Tokopedia Card"): that beats a guess from the headers.
  if (acc.category === CC_PAYMENT && !p.to_account) {
    const issuer = cardIssuer_(text);
    if (issuer) acc.to_account = issuer;
  }
  const title = clip_(p.title || titleFrom_(subject, from), 60);
  return {
    ...(isFailed_(subject, text) ? { status: 'failed' } : {}),
    kind: p.kind || 'spend',
    amount: p.amount,
    currency: p.currency || 'IDR',
    title: title,
    category: investmentCategory_({ kind: p.kind, category: acc.category, title: title }),
    source: source,
    ref: p.ref || '',
    account: acc.account,
    to_account: acc.to_account,
  };
}

// ---------------------------------------------------------------- card statements

const STATEMENT_SUBJECT = /\b(e-?statement|e-?billing|lembar tagihan|tagihan kartu kredit|billing statement|card statement|credit card statement|credit card bill|ringkasan tagihan|informasi tagihan|pemberitahuan tagihan)\b/i;
const CARD_WORDS = /\b(kartu kredit|credit card|card statement|cc)\b/i;
const MONTHS_ = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, agu: 8, agt: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, des: 12 };

/** "12/12/2026", "12-12-26", "12 Des 2026", "12 December 2026" → "2026-12-12" (day first, as Indonesian banks write it). */
function statementDate_(raw) {
  const m = String(raw || '').match(/(\d{1,2})[\s\/\-.]+(\d{1,2}|[A-Za-z]{3,9})[\s\/\-.]+(\d{2,4})/);
  if (!m) return '';
  const d = Number(m[1]);
  const mon = /^\d+$/.test(m[2]) ? Number(m[2]) : MONTHS_[m[2].slice(0, 3).toLowerCase()] || 0;
  let y = Number(m[3]);
  if (y < 100) y += 2000;
  if (!(d >= 1 && d <= 31 && mon >= 1 && mon <= 12 && y >= 2000)) return '';
  return y + '-' + String(mon).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}

/** The value after a label like "Tanggal Jatuh Tempo : 12/12/2026" (same line or the next one). */
function labelledAfter_(text, re) {
  const m = re.exec(text);
  if (!m) return '';
  return text.slice(m.index + m[0].length, m.index + m[0].length + 60).replace(/^[\s:\-]+/, '');
}

/**
 * A credit card statement email → { kind: 'statement', account: 'CC Mandiri', due: 'YYYY-MM-DD', statementDate, amount }.
 * Stored as a note in the skipped log (see storeParsed_), read back by cardStatements_.
 */
function parseCardStatement_(subject, from, text) {
  const head = subject + '\n' + from + '\n' + text.slice(0, 1500);
  if (!STATEMENT_SUBJECT.test(subject) || !CARD_WORDS.test(head)) return null;
  const due = statementDate_(labelledAfter_(text, /(tanggal jatuh tempo|jatuh tempo pembayaran|jatuh tempo|payment due date|due date|batas (?:akhir )?pembayaran)/i));
  const printed = statementDate_(labelledAfter_(text, /(tanggal (?:cetak|tagihan|statement|penagihan)|statement date|billing date|print date)/i));
  const amt = money_(labelledAfter_(text, /(total tagihan(?: baru)?|tagihan baru|new balance|total amount due|total payment due|jumlah tagihan|total balance)/i));
  if (!due && !printed && !amt) return null;
  return {
    kind: 'statement',
    account: cardAccount_(head),
    due: due,
    statementDate: printed,
    amount: amt ? amt.amount : 0,
    currency: amt ? amt.currency : 'IDR',
  };
}

// ---------------------------------------------------------------- accounts

/** Co-branded cards named after a partner rather than the bank ("Tokopedia Card", "Traveloka Card"). */
const CO_BRAND = /\b(tokopedia|traveloka|shopee|blibli|bukalapak|lazada|garuda|lotte|kaskus|grab|gojek|astra|pertamina)\s*(?:card|kartu kredit|credit card)\b/i;

const cardName_ = name => 'CC ' + (name.length <= 4 ? name.toUpperCase() : name.charAt(0).toUpperCase() + name.slice(1).toLowerCase());

/** 'CC BCA' from the issuer named in the email (BCA when none is); a co-branded card by its brand ('CC Tokopedia'). */
function cardAccount_(hay) {
  const co = String(hay || '').match(CO_BRAND);
  if (co) return cardName_(co[1]);
  const m = String(hay || '').match(CARD_BANK);
  return cardName_(m ? m[1] : 'BCA');
}

/**
 * The card a bill payment went to, from the email's own fields: "Bank : Tokopedia Card", "Penerbit : BNI",
 * a co-branded card name, or else the card's last four digits ("CC ••2108"). Null when the email doesn't say.
 * Only labelled fields are read, since email footers often mention other banks.
 */
function cardIssuer_(text) {
  const t = String(text || '');
  const label = labelled_(t, ['bank penerbit', 'penerbit kartu', 'penerbit', 'nama bank', 'bank tujuan', 'issuer', 'issuing bank', 'bank', 'kartu kredit']);
  if (label) {
    const co = (label + ' card').match(CO_BRAND);
    if (co) return cardName_(co[1]);
    const b = label.match(CARD_BANK);
    if (b) return cardName_(b[1]);
    const word = label.replace(/\b(card|kartu|kredit|credit|bank|tbk|pt)\b/gi, ' ').trim().split(/\s+/)[0];
    if (word && /^[a-z]{3,15}$/i.test(word)) return cardName_(word);
  }
  const co = t.slice(0, 2000).match(CO_BRAND);
  if (co) return cardName_(co[1]);
  const num = labelled_(t, ['nomor kartu kredit', 'no. kartu kredit', 'nomor kartu', 'no kartu', 'card number', 'credit card number']);
  const last4 = (num.match(/(\d{4})\s*$/) || [])[1];
  return last4 ? 'CC ••' + last4 : null;
}

/**
 * Account, destination and category for a transaction. Card receipts are spending on the card;
 * a transfer that pays a credit card is a 'CC Payment' from the bank to that card.
 * Also used for rows imported before accounts were stored (see transactionsSince_).
 */
function accounts_(r, hay) {
  if (r.account) return { account: r.account, to_account: r.to_account || '', category: r.category };
  if (r.kind === 'transfer' && (r.category === CC_PAYMENT || CC_PAYMENT_WORDS.test(hay)))
    return { account: 'Bank', to_account: cardAccount_(hay), category: CC_PAYMENT };
  if (r.source === 'Card receipt') return { account: cardAccount_(hay), to_account: '', category: r.category };
  if (r.source === 'E-wallet email') return { account: 'E-wallet', to_account: '', category: r.category };
  return { account: 'Bank', to_account: '', category: r.category };
}

// ---------------------------------------------------------------- forwarded mail

/** Forwarded emails ("FW: …") carry the original From/Subject in the body; use those. */
function unwrapForward_(e) {
  let subject = String(e.subject || '');
  let from = String(e.from || '');
  const text = String(e.text || '');
  if (/^\s*(fw|fwd)\s*:/i.test(subject) || /^\s*_{5,}\s*$/m.test(text.slice(0, 400))) {
    const head = text.slice(0, 1500);
    const f = head.match(/^\s*(?:From|Dari)\s*:\s*(.+)$/im);
    const s = head.match(/^\s*(?:Subject|Subjek|Perihal)\s*:\s*(.+)$/im);
    if (f) from = f[1].trim();
    if (s) subject = s[1].trim();
  }
  subject = subject.replace(/^\s*((fw|fwd|re)\s*:\s*)+/i, '').trim();
  return { subject: subject, from: from, text: text };
}

// ---------------------------------------------------------------- specific formats

/** "Key : Value" lines (BCA style). */
function fields_(text) {
  const out = {};
  text.split('\n').forEach(line => {
    const m = line.match(/^\s*([A-Za-z][A-Za-z /.()-]{1,40}?)\s*:\s*(.+?)\s*$/);
    if (m && !(m[1].toLowerCase() in out)) out[m[1].toLowerCase()] = m[2];
  });
  return out;
}

/** "Hello KALAKA RANGGA S," / "Hi Kalaka," — the account holder, for spotting transfers to yourself. */
function holder_(text) {
  const m = text.match(/^\s*(?:hello|hi|halo|dear|yth\.?)\s+([^,\n]{2,60}),/im);
  return m ? m[1].trim() : '';
}

const letters_ = s => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
const digits_ = s => String(s || '').replace(/\D/g, '');
const NAME_NOISE_ = /^(mr|mrs|ms|bp|bpk|ibu|sdr|sdri|pt|cv|tbk|bank|bca|blu|mandiri|bni|bri|cimb|permata|jenius|jago|seabank|superbank|danamon|ocbc|uob|hsbc|gopay|ovo|dana|shopeepay|linkaja|rekening|account|tabungan|bluaccount)$/;
const nameTokens_ = s =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(w => w && !NAME_NOISE_.test(w));

/**
 * True when a counterparty name (or destination account number) looks like the account holder:
 * - exact / prefix letter match ("KALAKA RANGGAS" vs "Kalaka Rangga, S")
 * - whole-word match for a single 4+ letter name ("Rangga" inside "KALAKA RANGGA S")
 * - multi-word overlap (2+ words ≥ 3 letters in any order, or first 4+ letter word + matching initial)
 * - optional 4+ digit account alias matched against `accountRef`
 */
function isSelf_(name, holderNames, accountRef) {
  const n = letters_(name);
  const nt = nameTokens_(name).filter(w => /^[a-z]+$/.test(w));
  const accDigits = digits_(accountRef || '');
  return (holderNames || []).some(h => {
    const raw = String(h || '').trim();
    if (!raw) return false;
    // Account number / last-4+ digit alias match when provided in Settings.
    const hd = digits_(raw);
    if (hd.length >= 4 && !/[a-z]/i.test(raw)) {
      return accDigits.length >= 4 && accDigits.indexOf(hd) >= 0;
    }
    if (n.length < 4) return false;
    const x = letters_(raw);
    if (x.length >= 4 && (n === x || n.indexOf(x) === 0 || x.indexOf(n) === 0)) return true;
    const ht = nameTokens_(raw).filter(w => /^[a-z]+$/.test(w));
    if (!ht.length || !nt.length) return false;
    // Single-word holder (e.g. "Rangga" from greeting or Settings): must match a whole token ≥ 4 letters.
    if (ht.length === 1) return ht[0].length >= 4 && nt.indexOf(ht[0]) >= 0;
    // Multi-word holder: either 2+ significant words match (any order) or a 4+ letter name + initial matches.
    const shared = ht.filter(w => w.length >= 3 && nt.indexOf(w) >= 0);
    if (shared.length >= 2) return true;
    if (shared.length === 1 && shared[0].length >= 4) {
      const restH = ht.filter(w => w !== shared[0]);
      const restN = nt.filter(w => w !== shared[0]);
      if (restH.some(w => restN.some(t => w[0] === t[0] && (w.length === 1 || t.length === 1 || t.indexOf(w) === 0 || w.indexOf(t) === 0)))) return true;
    }
    return false;
  });
}

function parseBcaJournal_(subject, text, ownerNames) {
  if (!/internet transaction journal|mybca|klikbca/i.test(subject + text.slice(0, 600)) || !/(transaction|transfer) type\s*:|type of transaction\s*:|jenis transaksi\s*:/i.test(text)) return null;
  const f = fields_(text);
  const type = f['transaction type'] || f['transfer type'] || f['type of transaction'] || f['jenis transaksi'] || '';
  const amt = money_(f['total payment'] || f['top up amount'] || f['transfer amount'] || f['amount'] || f['total'] || f['nominal'] || f['jumlah'] || '');
  if (!amt) return null;
  const to =
    f['payment to'] ||
    f['beneficiary name'] ||
    f['receiver name'] ||
    f['recipient name'] ||
    f['to account name'] ||
    f['account name'] ||
    f['nama penerima'] ||
    f['penerima'] ||
    f['nama tujuan'] ||
    f['merchant name'] ||
    '';
  const toAcc = f['beneficiary account'] || f['to account'] || f['rekening tujuan'] || f['nomor rekening tujuan'] || f['account number'] || '';
  const ref = f['reference no.'] || f['reference no'] || f['rrn'] || f['no. referensi'] || '';
  const holders = [holder_(text)].concat(ownerNames || []);
  const base = { amount: amt.amount, currency: amt.currency, source: 'Bank email', ref: 'bca:' + ref };
  if (/flazz|e-?money|tapcash|brizzi/i.test(type)) return Object.assign(base, { title: 'Flazz top-up', category: 'Transport' });
  if (/top ?up/i.test(type)) return Object.assign(base, { kind: 'transfer', title: (to || type).trim() });
  if (/virtual account/i.test(type)) {
    // e.g. "KLIRING KOMODITI INDONESIA PT / KKI-PLUANG" paid under your own name: money into your own
    // investment or e-wallet account, not spending. A VA in someone else's name is a bill.
    const company = f['company/product name'] || f['company name'] || f['product name'] || '';
    // Marketplaces put your own name on the VA too, but paying one is a purchase (or a bill), not a transfer.
    const self = !MARKETPLACES.test(company) && (isSelf_(f['name'] || f['nama'] || '', holders, toAcc) || INVESTING.test(company));
    return Object.assign(base, { kind: self ? 'transfer' : 'spend', title: vaTitle_(company) || type, category: self ? TRANSFER : categoryOfName_(company) });
  }
  if (/transfer|bi-?fast|skn|llg|rtgs|overbooking|pindah buku|pemindahbukuan/i.test(type)) {
    const self = isSelf_(to, holders, toAcc);
    return Object.assign(base, { kind: self ? 'transfer' : 'spend', title: to || type, category: self ? TRANSFER : categoryOfName_(to) });
  }
  if (/credit card|kartu kredit/i.test(type + to))
    return Object.assign(base, { kind: 'transfer', title: 'Credit card payment', category: CC_PAYMENT, account: 'Bank', to_account: cardAccount_(to || 'BCA') });
  return Object.assign(base, { title: to || type, category: categoryOfName_(to) });
}

/** Marketplaces paid by virtual account: a purchase even when the VA carries your name. */
const MARKETPLACES = /\b(tokopedia|shopee|lazada|blibli|bukalapak|zalora|traveloka|tiket\.com)\b/i;

/** Brokers and investment apps: money paid in goes to the Investing pocket. */
const BROKERS = /\b(pluang|bibit|ajaib|stockbit|ipot|indo ?premier|bareksa|tokocrypto|pintu|indodax|reku|mirae|sinarmas sekuritas|motion trade)\b/i;
/** Investment and e-wallet providers: paying into them moves your own money (e-wallet top-ups stay a Transfer). */
const INVESTING = /\b(pluang|bibit|ajaib|stockbit|ipot|indo ?premier|bareksa|tokocrypto|pintu|indodax|reku|mirae|sinarmas sekuritas|motion trade|gopay|ovo|dana|shopeepay|linkaja|flip)\b/i;

/**
 * A transfer to a broker is an investment. Used on new imports and on rows stored before the
 * Investment category existed (see transactionsSince_). Anything else keeps its category.
 */
function investmentCategory_(r) {
  return r.kind === 'transfer' && r.category === TRANSFER && BROKERS.test(String(r.title || '')) ? INVESTMENT : r.category;
}

/** "KLIRING KOMODITI INDONESIA PT / KKI-PLUANG" → "Pluang"; otherwise the company name in title case. */
function vaTitle_(company) {
  const known = company.match(INVESTING);
  if (known) return known[1].charAt(0).toUpperCase() + known[1].slice(1).toLowerCase();
  return merchantName_(company.split('/')[0]);
}

function parseBcaCard_(subject, text) {
  if (!/credit card .*notification|kartu ?kredit/i.test(subject + text.slice(0, 600)) || !/merchant\s*\/\s*atm\s*:/i.test(text)) return null;
  const f = fields_(text);
  const merchant = (f['merchant / atm'] || '').trim();
  const amt = money_(f['sejumlah'] || f['amount'] || '');
  if (!amt) return null;
  const booking = merchant.match(GRAB_CODE);
  const kind = /reversal|void/i.test(subject) ? 'reversal' : 'spend';
  return {
    kind: kind,
    amount: amt.amount,
    currency: amt.currency,
    title: merchantName_(merchant),
    category: /^grab\b/i.test(merchant) ? 'Transport' : categoryOfName_(merchant),
    source: 'Card receipt',
    account: 'CC BCA',
    ref: booking ? 'grab:' + booking[0] + ':' + amt.amount : 'card:' + letters_(merchant) + ':' + amt.amount + ':' + (f['pada tanggal'] || '').slice(0, 16),
  };
}

function parseBlu_(subject, text, ownerNames) {
  if (!/blu/i.test(subject) || !/bcadigital|#teamblu|bluaccount/i.test(text)) return null;
  const incoming = /incoming transaction/i.test(subject);
  const rawLines = text.split('\n');
  // Accept "Total\nRp 15.000,00", "Total\nRp\n15.000,00", "Amount Rp 15.000,00", and older "Total\nRp600.000,00".
  const amtMatch = text.match(/(?:^|\n)\s*(?:Total|Transfer Amount|Amount)\s*[:\-]?\s*(?:\n\s*)?(Rp\.?\s{0,6}[\d.,]+(?:\s*,\d{1,2})?)/i);
  const amt = money_(amtMatch ? amtMatch[1].replace(/(\d)\s+(,\d{1,2})\b/, '$1$2') : '') || findAmounts_(text)[0];
  if (!amt) return null;
  // Names appear as "<from name> / bluAccount → <to name> / <city or bank>"; the arrow image sits between them
  // in plain-text emails, while HTML-only emails may omit the image so we can also anchor on "bluAccount".
  const cleanLine = l => l.trim();
  const isContentLine = l => l && !/^\[.*\]$/.test(l) && !/^</.test(l) && !/^(→|->|➔|➜)$/.test(l);
  const isMetaLine = l =>
    /^(hi|hello|halo|there|thank|total|transfer amount|amount|rp\.?|acquirer name|mpan|terminal id|transaction type|blu ref|detail|here are|qris|bcadigital|bca digital|from:|sent:|to:|subject:|_+)/i.test(l);
  const arrow = rawLines.findIndex(l => /icon-arrow/i.test(l) || /^\s*(?:→|->|➔|➜)\s*$/.test(l));
  let before = [];
  let after = [];
  if (arrow > 0) {
    before = rawLines.slice(0, arrow).map(cleanLine).filter(isContentLine);
    after = rawLines.slice(arrow + 1).map(cleanLine).filter(isContentLine);
  } else {
    const bluIdx = rawLines.findIndex(l => /^\s*bluAccount\s*$/i.test(l));
    if (bluIdx > 0) {
      if (incoming) {
        const above = rawLines.slice(0, bluIdx).map(cleanLine).filter(isContentLine);
        before = above.slice(0, Math.max(0, above.length - 1));
        after = above.slice(-1);
      } else {
        const above = rawLines.slice(0, bluIdx).map(cleanLine).filter(isContentLine);
        const below = rawLines.slice(bluIdx + 1).map(cleanLine).filter(isContentLine);
        // Side-by-side HTML tables may place both names on the row above "bluAccount": "<own>\n<merchant>\nbluAccount".
        const aboveNames = above.filter(l => !isMetaLine(l));
        const greetCheck = holder_(text);
        if (aboveNames.length >= 2 && isSelf_(aboveNames[aboveNames.length - 2], [greetCheck].concat(ownerNames || [])) && !isSelf_(aboveNames[aboveNames.length - 1], [greetCheck].concat(ownerNames || []))) {
          before = [aboveNames[aboveNames.length - 2]];
          after = [aboveNames[aboveNames.length - 1]].concat(below);
        } else {
          before = above;
          after = below;
        }
      }
    }
  }
  const greet = holder_(text);
  const type = labelled_(text, ['transaction type', 'jenis transaksi']);
  const refVal = labelled_(text, ['blu ref. no.', 'ref. no.', 'reference no.', 'rrn']);
  const ref = refVal && refVal !== '-' ? 'blu:' + refVal.replace(/\s/g, '') : '';
  const base = { amount: amt.amount, currency: amt.currency, source: 'Bank email', ref: ref };
  if (incoming) {
    // "KALAKA RANGGA S / SUPERBANK → Kalaka Rangga, S / bluAccount": sender is the first name before the arrow.
    const senderName = before.filter(l => !isMetaLine(l)).slice(-2)[0] || '';
    const accountName = after[0] || greet;
    const self = isSelf_(senderName, [accountName, greet].concat(ownerNames || []));
    return Object.assign(base, { kind: self ? 'transfer' : 'income', title: senderName || 'Incoming transfer' });
  }
  const own = before.filter(l => !isMetaLine(l) && !/^bluaccount$/i.test(l)).slice(-1)[0] || greet;
  const to = after.find(l => !isMetaLine(l) && !/^bluaccount$/i.test(l)) || '';
  const self = isSelf_(to, [own, greet].concat(ownerNames || []));
  return Object.assign(base, { kind: self ? 'transfer' : 'spend', title: merchantName_(to) || type || 'blu payment', category: self ? TRANSFER : categoryOfName_(to) });
}

function parseGrab_(subject, from, text) {
  if (!/grab/i.test(from) || !/receipt/i.test(subject)) return null;
  // The amount actually charged, in order of preference (rides, food, mart, tips). The tax invoice further down
  // repeats a "Total" without delivery fees, so labelled totals come first.
  const amtRaw =
    (text.match(/Total harga\s*\n?\s*Rp\.?\s?([\d.,]+)/i) ||
      text.match(/Total \((?:incl\.?|including) tax\)\s*Rp\.?\s?([\d.,]+)/i) ||
      text.match(/Total(?: Paid)?\s*\n\s*(?:Rp\.?\s?)?([\d.,]+)/i) ||
      [])[1];
  const amt = money_(amtRaw ? 'Rp' + amtRaw : '');
  if (!amt) return null;
  // Grab booking/order codes look like A-9SNARFAGWUHIAV, whatever the label ("Booking ID", "Pesanan ID",
  // "No. Order (Pesanan)", "Kode Booking"). The card alert shows the same code as its merchant.
  const booking = text.match(GRAB_CODE);
  const vehicle = (text.match(/(?:Jenis Kendaraan|Dipesan dengan)\s*:?\s*\n?\s*([^\n]+)/i) || [])[1] || '';
  const shop = ((text.match(/(?:Pesanan Dari|Dipesan dari|Order(?:ed)? from)\s*:?\s*\n?\s*([^\n]{2,80})/i) || [])[1] || '').trim();
  const firstLine = text.split('\n').map(l => l.trim()).filter(l => l && !/^[_\[<]|^(from|sent|to|subject)\s*:/i.test(l))[0] || '';
  const tip = /\btip\b/i.test(text.slice(0, 1500)) && /tip darimu|your tip|tip for/i.test(text);
  let category = 'Transport';
  let title = 'Grab ' + (firstLine.match(/bike|car|taxi/i) ? firstLine : 'ride');
  if (/mart/i.test(vehicle) || (/grabmart/i.test(text.slice(0, 2000)) && !/enjoyed your ride/i.test(text))) {
    category = 'Groceries';
    title = shop || 'GrabMart';
  } else if (/food/i.test(vehicle) || /food/i.test(firstLine) || shop || (/grabfood|menikmati makanan|enjoy your (food|meal)/i.test(text.slice(0, 2000)) && !/enjoyed your ride/i.test(text))) {
    category = 'Take out';
    title = shop || 'GrabFood';
  } else if (/grabexpress|express|delivery/i.test(firstLine)) {
    category = 'Shopping';
    title = 'GrabExpress';
  }
  if (tip) title = 'Grab tip';
  // Ref includes the amount: a tip reuses the order's booking code but is a separate charge.
  return { amount: amt.amount, currency: amt.currency, title: title, category: category, source: 'Ride app email', ref: booking ? 'grab:' + booking[0].toUpperCase() + ':' + amt.amount : '' };
}

// ---------------------------------------------------------------- Tokopedia

/**
 * The value under or beside a label in a receipt table: "NAMA\nKRISTI MARLISA" (label line, value line) or
 * "NAMA : KRISTI MARLISA". First label that has a value wins.
 */
function labelled_(text, labels) {
  const lines = text.split('\n').map(l => l.trim());
  for (const label of labels) {
    const re = new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:?\\s*(.*)$', 'i');
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(re);
      if (!m) continue;
      if (m[1]) return m[1].trim();
      const next = lines.slice(i + 1).find(l => l);
      if (next) return next;
    }
  }
  return '';
}

const titleCase_ = s => String(s).toLowerCase().replace(/(^|[\s(/-])\S/g, c => c.toUpperCase());

/**
 * Tokopedia receipts ("Selamat, transaksi Tagihan Listrik kamu berhasil!"): the title says what was paid and
 * for whom, e.g. "Tokopedia | Tagihan Listrik · Kristi Marlisa", and the category follows what it was
 * (electricity → Utilities). Paying a credit card bill through Tokopedia is a card payment, not spending.
 */
function parseTokopedia_(subject, from, text) {
  if (!/tokopedia/i.test(from + ' ' + subject + ' ' + text.slice(0, 600))) return null;
  const what = (
    (text.match(/transaksi\s+(.{3,60}?)\s+(?:kamu|anda)\s+berhasil/i) || [])[1] ||
    (text.match(/pembayaran\s+(.{3,60}?)\s+(?:kamu|anda)?\s*berhasil/i) || [])[1] ||
    ''
  ).trim();
  const amt =
    money_(labelled_(text, ['total pembayaran', 'total bayar', 'total tagihan', 'total belanja', 'total harga', 'total'])) ||
    money_(labelled_(text, ['rp tag pln', 'jumlah pembayaran', 'jumlah tagihan', 'tagihan', 'nominal', 'harga']));
  if (!amt) return null;
  const who = labelled_(text, ['nama pelanggan', 'nama']);
  const invoice = (text.match(/\b(?:IVR|INV)\/[A-Z0-9/]+/i) || [])[0] || '';
  const detail = [what && titleCase_(what), who && !/^\d+$/.test(who) && titleCase_(who)].filter(Boolean).join(' · ');
  const base = { amount: amt.amount, currency: amt.currency, source: 'Marketplace email', ref: invoice ? 'tokopedia:' + invoice.toUpperCase() : '', title: detail ? 'Tokopedia | ' + detail : 'Tokopedia' };
  const hay = what + ' ' + labelled_(text, ['struk pembayaran', 'produk', 'nama produk']) + ' ' + (text.match(/struk pembayaran[^\n]*/i) || [''])[0];
  if (/kartu kredit|credit card/i.test(hay))
    return Object.assign(base, { kind: 'transfer', category: CC_PAYMENT, account: 'Bank', to_account: cardIssuer_(text) || cardAccount_(hay) });
  const cat = categoryOfName_(hay);
  return Object.assign(base, { kind: 'spend', category: cat === 'Buffer' ? 'Shopping' : cat });
}

// ---------------------------------------------------------------- generic fallback

const TRANSFER_MAIL = /\b(transfer|bi-?fast|skn|llg|rtgs|overbooking|pemindahbukuan|pindah buku|kirim uang|kirim dana|dana masuk|transfer masuk|uang masuk|incoming transfer|top ?up)\b/i;
const INCOMING_MAIL = /\b(incoming|dana masuk|transfer masuk|uang masuk|menerima transfer|received a transfer|telah diterima|kredit masuk)\b/i;

function parseGeneric_(subject, from, text, ownerNames) {
  const hits = findAmounts_(subject + '\n' + text);
  if (!hits.length) return null;
  // Prefer an amount labelled "total"/"jumlah"/"nominal"; the last labelled one is usually the grand total.
  const keyed = hits.filter(h => h.keyed);
  const pick = keyed.length ? keyed[keyed.length - 1] : hits[0];
  const hay = subject + '\n' + from + '\n' + text;
  if (/\b(credit card payment|pembayaran kartu kredit|bayar kartu kredit|payment to credit card)\b/i.test(hay))
    return { kind: 'transfer', amount: pick.amount, currency: pick.currency, title: 'Credit card payment', category: CC_PAYMENT, source: 'Bank email', account: 'Bank', to_account: cardAccount_(subject + ' ' + from) };

  const source = sourceOf_(hay);
  if ((source === 'Bank email' || source === 'E-wallet email') && TRANSFER_MAIL.test(hay)) {
    const incoming = INCOMING_MAIL.test(subject + '\n' + text.slice(0, 600));
    const holders = [holder_(text)].concat(ownerNames || []);
    const sender = labelled_(text, ['sender name', 'nama pengirim', 'pengirim', 'dari rekening', 'sumber dana', 'from account']);
    const recipient = labelled_(text, [
      'beneficiary name',
      'nama penerima',
      'penerima',
      'recipient name',
      'receiver name',
      'nama tujuan',
      'tujuan transfer',
      'transfer ke',
      'tujuan',
      'payment to',
      'to account name',
      'ke rekening',
    ]);
    const toAcc = labelled_(text, ['beneficiary account', 'rekening tujuan', 'nomor rekening tujuan', 'no. rekening tujuan', 'to account', 'account number', 'no. rekening', 'nomor rekening']);
    // If sender is known on an outgoing transfer, include it as an extra holder cue (e.g. Livin' by Mandiri).
    if (!incoming && sender) holders.push(sender);
    const counterparty = incoming ? sender : recipient;
    const isTopUpSelf = /\btop ?up\b/i.test(subject + '\n' + text.slice(0, 400)) && !MARKETPLACES.test(hay) && (isSelf_(counterparty, holders, toAcc) || INVESTING.test(counterparty || hay));
    const self = isTopUpSelf || (!MARKETPLACES.test(counterparty) && isSelf_(counterparty, holders, toAcc));
    if (self) {
      return {
        kind: 'transfer',
        amount: pick.amount,
        currency: pick.currency,
        title: (INVESTING.test(counterparty) ? vaTitle_(counterparty) : merchantName_(counterparty)) || titleFrom_(subject, from),
        category: TRANSFER,
        source: source,
      };
    }
    if (incoming) {
      return {
        kind: 'income',
        amount: pick.amount,
        currency: pick.currency,
        title: merchantName_(counterparty) || titleFrom_(subject, from),
        category: INCOME,
        source: source,
      };
    }
    if (counterparty) {
      return {
        kind: 'spend',
        amount: pick.amount,
        currency: pick.currency,
        title: merchantName_(counterparty),
        category: categoryOfName_(counterparty),
        source: source,
      };
    }
  }

  const kind = /\b(gaji|salary|payroll|payslip|slip gaji|thr)\b/i.test(hay) ? 'income' : 'spend';
  return { kind: kind, amount: pick.amount, currency: pick.currency, title: titleFrom_(subject, from) };
}

/** Parse "1.250.000", "1,250,000.00", "135.000,00", "36000" into a number. */
function parseNumber_(raw, idr) {
  let s = String(raw).replace(/\s/g, '');
  const m = s.match(/^(.*?)([.,])(\d{1,2})$/);
  let dec = '';
  if (m) {
    s = m[1];
    dec = m[3];
  }
  const int = s.replace(/[.,]/g, '');
  if (!/^\d+$/.test(int)) return NaN;
  const v = Number(int + (dec ? '.' + dec : ''));
  return idr ? Math.round(v) : v;
}

/** "IDR 50,000.00", "Rp600.000,00", "IDR 16.000", "$49.90" → { amount, currency } or null. */
function money_(s) {
  const h = findAmounts_(String(s))[0];
  return h ? { amount: h.amount, currency: h.currency } : null;
}

function findAmounts_(text) {
  const hits = [];
  const re = /(Rp\.?|IDR|USD|US\$|\$)\s{0,6}(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/gi;
  let m;
  while ((m = re.exec(text))) {
    const sym = m[1].toUpperCase();
    const idr = sym.indexOf('RP') === 0 || sym === 'IDR';
    const amount = parseNumber_(m[2], idr);
    if (!(amount > 0)) continue;
    const before = text.slice(Math.max(0, m.index - 40), m.index);
    hits.push({ amount: amount, currency: idr ? 'IDR' : 'USD', index: m.index, keyed: TOTAL_WORDS.test(before) });
  }
  return hits;
}

// ---------------------------------------------------------------- naming & categories

/** Category from a merchant or payee name only (bank emails are mostly boilerplate). */
function categoryOfName_(name) {
  const r = CATEGORY_RULES.filter(x => x[1].test(String(name || '')))[0];
  return r ? r[0] : 'Buffer';
}

function categoryOf_(kind, hay) {
  if (kind === 'transfer') return TRANSFER;
  if (kind === 'income') return INCOME;
  const r = CATEGORY_RULES.filter(x => x[1].test(hay))[0];
  return r ? r[0] : 'Buffer';
}

function sourceOf_(hay) {
  const r = SOURCE_RULES.filter(x => x[1].test(hay))[0];
  return r ? r[0] : 'Email receipt';
}

/** "Grab* A-9P7SEJAWX6SSAV" → "Grab"; "TUNAS TOYOTA BODYREPAI JA" → "Tunas Toyota Bodyrepai Ja". */
function merchantName_(m) {
  const s = String(m || '')
    .replace(/\*.*$/, '')
    .replace(/\bA-[A-Z0-9]{8,}\b/g, '')
    .trim();
  if (!s) return '';
  return s === s.toUpperCase() ? s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : s;
}

const GENERIC_SENDER = /\b(no-?reply|noreply|notifications?|info|support|hr|payroll|bank|bca|mandiri|bni|bri|cimb|permata|jenius|jago)\b/i;

/** The sender's display name is usually the merchant; banks and generic senders fall back to the subject. */
function titleFrom_(subject, from) {
  const sender = String(from).replace(/<.*>/, '').replace(/"/g, '').trim();
  if (sender && sender.indexOf('@') < 0 && !GENERIC_SENDER.test(sender)) return sender;
  const s = String(subject)
    .replace(/\b(your|e-?receipt|receipt|struk|bukti (pembayaran|transaksi)|invoice|tagihan|notifikasi|notification|transaksi berhasil|payment (confirmation|successful))\b[:\s-]*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length >= 3 ? s : sender || subject;
}

function clip_(s, n) {
  s = String(s || '').trim();
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
}

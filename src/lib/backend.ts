import { run } from './gas';
import { DEFAULT_SETTINGS, type Settings } from './settings';
import { addDays, startOfToday, toISO } from './format';
import type { Market, Prices, Snap, Trade, TradeUpdate } from '../screens/invest/model';
import type { CardStatement, InstallmentPlan, TxRow } from '../data/transactions';
import type { Subscription } from './subscriptions';
import type { SyncLog } from './syncState';

export type GmailConnection = {
  google_email: string | null;
  label_name: string | null;
  last_synced_at: string | null;
  last_sync_status: string | null;
  last_sync_count: number | null;
  last_sync_log?: SyncLog | null;
  paused?: boolean;
  /** Vercel only: whether this account has connected Google, granted scopes, and encrypted token status. */
  google_connected?: boolean;
  google_scopes?: string;
  google_has_drive?: boolean;
  google_encrypted?: boolean;
};

/** Everything the app stores (in the Apps Script's spreadsheet and script properties). */
export type UserData = {
  /** The Google account the web app runs as. */
  email: string | null;
  settings: Settings;
  recat: Record<string, string>;
  /** Reimbursements: { incomeId: expenseId }. */
  links: Record<string, string>;
  /** Your share of an expense as a fraction of its amount: { txId: 0–1 }. */
  shares: Record<string, number>;
  /** Your remarks on transactions: { txId: note }. */
  notes: Record<string, string>;
  /** Ids of transactions you removed by hand. */
  removed: string[];
  /** Card purchases paid in installments, by transaction id. */
  installments: Record<string, InstallmentPlan>;
  /** Category for every transaction from a merchant: { merchant as written in the category_rules tab: category }. */
  rules: Record<string, string>;
  /** Sub-category named by a rule: { merchant as written in the tab: sub-category }. */
  ruleSubs: Record<string, string>;
  /** Sub-category you picked for a transaction: { txId: sub-category }. */
  subs: Record<string, string>;
  /** Things you pay for on repeat, by id. */
  subscriptions: Record<string, Subscription>;
  /** Receipt file in your Drive receipts folder, by transaction id. */
  receipts: Record<string, Receipt>;
  journal: Trade[];
  /** Avg up / avg down buys and notes on journal entries. */
  updates: TradeUpdate[];
  prices: Prices;
  snaps: Snap[];
  /** Imported Gmail receipts from the start of the previous pay cycle. */
  txRows: TxRow[];
  /** Each credit card's latest statement email: due date and amount. */
  cardStatements?: CardStatement[];
  gmail: GmailConnection;
};

export type Receipt = { fileId: string; name: string };
export type ReceiptFile = { name: string; mime: string; data: string };

export type Backend = {
  load(since: Date): Promise<UserData>;
  /** Re-read imported transactions and Gmail status (after a sync). */
  loadImports(since: Date): Promise<Pick<UserData, 'txRows' | 'gmail' | 'cardStatements'>>;
  saveSettings(s: Settings): Promise<void>;
  /** `category: null` removes the override. */
  setOverride(txId: string, category: string | null): Promise<void>;
  /** `expenseId: null` removes the link. */
  setLink(incomeId: string, expenseId: string | null): Promise<void>;
  /** `ratio: null` counts the full amount again. */
  setShare(txId: string, ratio: number | null): Promise<void>;
  /** An empty note removes it. */
  setNote(txId: string, note: string): Promise<void>;
  /** Hide a transaction everywhere (`true`) or bring it back. */
  setRemoved(txId: string, removed: boolean): Promise<void>;
  /** Pay a purchase in installments; `null` makes it one purchase again. */
  setInstallment(txId: string, plan: InstallmentPlan | null): Promise<void>;
  /** { merchant: category, or null to drop the rule }. */
  setRules(rules: Record<string, string | null>, subs?: Record<string, string | null>): Promise<void>;
  /** `sub: null` clears it. */
  setSub(txId: string, sub: string | null): Promise<void>;
  /** `sub: null` deletes it. */
  setSubscription(id: string, sub: Subscription | null): Promise<void>;
  /** Upload a receipt (base64) for a transaction, replacing its earlier one. */
  attachReceipt(txId: string, file: { name: string; mime: string; data: string }): Promise<Receipt>;
  /** The receipt file itself, to show in the app. */
  getReceipt(txId: string): Promise<ReceiptFile>;
  /** Unlink a transaction's receipt and move the file to Drive's trash. */
  removeReceipt(txId: string): Promise<void>;
  saveTrade(t: Trade): Promise<void>;
  saveUpdate(u: TradeUpdate): Promise<void>;
  deleteUpdate(id: string): Promise<void>;
  savePrices(p: Prices): Promise<void>;
  saveSnapshot(s: Snap): Promise<void>;
};

const defaultPrices = (): Prices => ({ map: {}, at: toISO(addDays(startOfToday(), -4)) });

// ---------------------------------------------------------------- Apps Script

type TradeRow = {
  id: string;
  market: Trade['mk'];
  ticker: string;
  name: string;
  buy_date: string;
  price: number;
  quantity: number;
  fee: number | null;
  style: Trade['st'];
  conviction: Trade['cv'];
  target: number | null;
  stop: number | null;
  catalyst: string | null;
  catalyst_date: string | null;
  thesis: string;
  tags: string | null;
  leverage: number | null;
  direction: 'Long' | 'Short' | null;
  exit_price: number | null;
  exit_date: string | null;
  followed_plan: 'Yes' | 'Partly' | 'No' | null;
  rating: number | null;
  lesson: string | null;
  setup?: string | null;
  mistakes?: string | null;
};

const u = <T>(v: T | null) => (v == null ? undefined : v);

const toTrade = (r: TradeRow): Trade => ({
  id: r.id,
  mk: r.market,
  tk: r.ticker,
  nm: r.name,
  d: r.buy_date,
  px: r.price,
  q: r.quantity,
  fee: u(r.fee),
  st: r.style,
  cv: r.conviction,
  tg: u(r.target),
  sl: u(r.stop),
  cat: u(r.catalyst),
  cd: u(r.catalyst_date),
  th: r.thesis,
  tags: u(r.tags),
  lev: u(r.leverage),
  dir: u(r.direction),
  ex: r.exit_price != null && r.exit_date ? { px: r.exit_price, d: r.exit_date, fp: u(r.followed_plan), rt: u(r.rating), ls: u(r.lesson), su: r.setup || undefined, mi: r.mistakes || undefined } : undefined,
});

const toRow = (t: Trade): TradeRow => ({
  id: t.id,
  market: t.mk,
  ticker: t.tk,
  name: t.nm ?? '',
  buy_date: t.d,
  price: t.px,
  quantity: t.q,
  fee: t.fee ?? null,
  style: t.st,
  conviction: t.cv,
  target: t.tg ?? null,
  stop: t.sl ?? null,
  catalyst: t.cat || null,
  catalyst_date: t.cd || null,
  thesis: t.th ?? '',
  tags: t.tags || null,
  leverage: t.lev && t.lev > 1 ? t.lev : null,
  direction: t.lev && t.lev > 1 ? (t.dir ?? 'Long') : null,
  exit_price: t.ex?.px ?? null,
  exit_date: t.ex?.d ?? null,
  followed_plan: t.ex?.fp ?? null,
  rating: t.ex?.rt ?? null,
  lesson: t.ex?.ls ?? null,
  setup: t.ex?.su || null,
  mistakes: t.ex?.mi || null,
});

type UpdateRow = {
  id: string;
  trade_id: string;
  at: string;
  kind: TradeUpdate['kind'];
  price: number | null;
  quantity: number | null;
  fee: number | null;
  note: string | null;
};

const toUpdate = (r: UpdateRow): TradeUpdate => ({
  id: r.id,
  tradeId: r.trade_id,
  at: r.at,
  kind: r.kind,
  px: u(r.price),
  q: u(r.quantity),
  fee: u(r.fee),
  note: u(r.note),
});

const toUpdateRow = (x: TradeUpdate): UpdateRow => ({
  id: x.id,
  trade_id: x.tradeId,
  at: x.at,
  kind: x.kind,
  price: x.px ?? null,
  quantity: x.q ?? null,
  fee: x.fee ?? null,
  note: x.note || null,
});

/** Google Finance prices by ticker (see `quotes_` in apps-script/Code.js). Symbols it can't price are left out. */
export const fetchQuotes = (items: { tk: string; mk: Market }[]) => run<Record<string, { price: number; at: string }>>('quotes', { items });

type State = {
  email: string | null;
  settings: Settings | null;
  recat: Record<string, string>;
  links?: Record<string, string>;
  shares?: Record<string, number>;
  notes?: Record<string, string>;
  removed?: string[];
  installments?: Record<string, InstallmentPlan>;
  rules?: Record<string, string>;
  ruleSubs?: Record<string, string>;
  subs?: Record<string, string>;
  receipts?: Record<string, Receipt>;
  subscriptions?: Record<string, Subscription>;
  trades: TradeRow[];
  updates?: UpdateRow[];
  prices: Prices | null;
  snaps: { day: string; value: number; contributed: number }[];
  txRows: TxRow[];
  cardStatements?: CardStatement[];
  gmail: GmailConnection;
};

/** Server calls go to `api()` in apps-script/Code.js. */
export const backend: Backend = {
  async load(since) {
    const s = await run<State>('getState', { since: since.toISOString() });
    return {
      email: s.email,
      // Nothing saved yet: a new account, whose fixed bills start empty (older accounts keep their amounts).
      settings: { ...DEFAULT_SETTINGS, ...(s.settings ?? { fixedStart: 'empty' as const }) },
      recat: s.recat,
      links: s.links ?? {},
      shares: s.shares ?? {},
      notes: s.notes ?? {},
      removed: s.removed ?? [],
      installments: s.installments ?? {},
      rules: s.rules ?? {},
      ruleSubs: s.ruleSubs ?? {},
      subs: s.subs ?? {},
      receipts: s.receipts ?? {},
      subscriptions: s.subscriptions ?? {},
      journal: s.trades.map(toTrade).sort((a, b) => b.d.localeCompare(a.d)),
      updates: (s.updates ?? []).map(toUpdate),
      prices: s.prices ?? defaultPrices(),
      snaps: s.snaps.map(r => ({ d: r.day, v: r.value, c: r.contributed })).sort((a, b) => a.d.localeCompare(b.d)),
      txRows: s.txRows,
      cardStatements: s.cardStatements ?? [],
      gmail: s.gmail,
    };
  },
  loadImports: since => run('getImports', { since: since.toISOString() }),
  saveSettings: async settings => void (await run('saveSettings', { settings })),
  setOverride: async (txId, category) => void (await run('setOverride', { txId, category })),
  setLink: async (incomeId, expenseId) => void (await run('setLink', { incomeId, expenseId })),
  setShare: async (txId, ratio) => void (await run('setShare', { txId, ratio })),
  setNote: async (txId, note) => void (await run('setNote', { txId, note })),
  setRemoved: async (txId, removed) => void (await run('setRemoved', { txId, removed })),
  setInstallment: async (txId, plan) => void (await run('setInstallment', { txId, plan })),
  setRules: async (rules, subs) => void (await run('setRules', { rules, subs })),
  setSub: async (txId, sub) => void (await run('setSub', { txId, sub })),
  setSubscription: async (id, sub) => void (await run('setSubscription', { id, sub })),
  attachReceipt: (txId, file) => run('attachReceipt', { txId, ...file }),
  getReceipt: txId => run('getReceipt', { txId }),
  removeReceipt: async txId => void (await run('removeReceipt', { txId })),
  saveTrade: async t => void (await run('saveTrade', { trade: toRow(t) })),
  saveUpdate: async x => void (await run('saveTradeUpdate', { update: toUpdateRow(x) })),
  deleteUpdate: async id => void (await run('deleteTradeUpdate', { id })),
  savePrices: async prices => void (await run('savePrices', { prices })),
  saveSnapshot: async s => void (await run('saveSnapshot', { snap: { day: s.d, value: s.v, contributed: s.c } })),
};

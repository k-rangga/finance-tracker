/**
 * Calls the server: `/api/rpc` on Vercel, which runs the actions in apps-script/Code.js (see server/engine.ts).
 * In plain `npm run dev` a small browser-storage stand-in answers instead, so the UI can be worked on locally.
 * (The Google-hosted Apps Script web app was retired; the apps-script/*.js files are still the server code.)
 */

import { onVercel, rpc } from './supabase';

export function run<T>(action: string, payload: unknown = {}): Promise<T> {
  if (onVercel) return rpc<T>(action, payload);
  return devApi(action, payload) as Promise<T>;
}

// ---------------------------------------------------------------- local stand-in

const DEV_KEY = 'moneyTracker.dev';
type Dev = Record<string, unknown> & {
  overrides: Record<string, string>;
  links?: Record<string, string>;
  shares?: Record<string, number>;
  notes?: Record<string, string>;
  removed?: string[];
  installments?: Record<string, unknown>;
  subscriptions?: Record<string, unknown>;
  /** Hyperliquid stand-in: fills (load your export into this to try the Perps tab), notes, and an address. */
  perpFills?: unknown[];
  perpNotes?: Record<string, unknown>;
  perpAddress?: string;
  perpFunding?: unknown[];
  perpPositions?: unknown[];
  perpEquity?: number;
  journalMonths?: Record<string, string>;
  guesses?: Record<string, { category: string; sub: string; why: string; confidence: "high" | "medium" | "low" }>;
  rules?: Record<string, string>;
  ruleSubs?: Record<string, string>;
  subs?: Record<string, string>;
  /** Dev receipts keep the image itself (as a data URL), so View can show it. */
  receipts?: Record<string, { fileId: string; name: string; url?: string }>;
  trades: Record<string, unknown>[];
  updates?: { id: string }[];
  snapshots: { day: string }[];
  /** Sample imported rows for working on the UI locally (set by hand in localStorage). */
  txRows?: unknown[];
  /** Sample card statements (same shape as the server's cardStatements). */
  cardStatements?: unknown[];
};

/** Build realistic, date-relative preview data for local/AI Studio preview mode (never used on Vercel). */
function buildPreviewSeed(): Dev {
  const now = new Date();
  const atDaysAgo = (daysAgo: number, hour: number, minute: number) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour, minute, 0, 0);
    return d.toISOString();
  };
  const dueInDays = (daysAhead: number) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysAhead);
    return d.getDate();
  };
  const syncedAt = new Date(now.getTime() - 3 * 60_000).toISOString();

  const txRows = [
    // Today
    { id: 'demo-1', occurred_at: atDaysAgo(0, 8, 11), title: 'NUR HIDAYAT, Transportasi', category: 'Transport', amount: 15_000, currency: 'IDR', source: 'blu', account: 'blu' },
    { id: 'demo-2', occurred_at: atDaysAgo(0, 9, 25), title: 'Kopi Kenangan Pacific Place', category: 'Cafe', amount: 38_000, currency: 'IDR', source: 'blu', account: 'blu' },
    { id: 'demo-3', occurred_at: atDaysAgo(0, 12, 40), title: 'SaladStop Senopati', category: 'Dining', amount: 145_000, currency: 'IDR', source: 'CC BCA', account: 'CC BCA' },
    // Yesterday
    { id: 'demo-4', occurred_at: atDaysAgo(1, 19, 15), title: 'Grand Lucky SCBD', category: 'Groceries', amount: 485_000, currency: 'IDR', source: 'CC BCA', account: 'CC BCA' },
    { id: 'demo-5', occurred_at: atDaysAgo(1, 13, 5), title: 'GrabFood Bakmi GM', category: 'Take out', amount: 64_000, currency: 'IDR', source: 'GoPay', account: 'GoPay' },
    { id: 'demo-6', occurred_at: atDaysAgo(1, 10, 18), title: 'Pertamina SPBU Kemang', category: 'Transport', amount: 250_000, currency: 'IDR', source: 'BCA', account: 'BCA' },
    { id: 'demo-7', occurred_at: atDaysAgo(1, 9, 2), title: 'Tokopedia Nordic Desk Lamp', category: 'Buffer', amount: 215_000, currency: 'IDR', source: 'CC BCA', account: 'CC BCA' },
    // 2 days ago
    { id: 'demo-8', occurred_at: atDaysAgo(2, 20, 10), title: 'Sate Khas Senayan', category: 'Dining', amount: 260_000, currency: 'IDR', source: 'CC Mandiri', account: 'CC Mandiri' },
    { id: 'demo-9', occurred_at: atDaysAgo(2, 16, 45), title: 'Fore Coffee Kuningan', category: 'Cafe', amount: 42_000, currency: 'IDR', source: 'GoPay', account: 'GoPay' },
    { id: 'demo-10', occurred_at: atDaysAgo(2, 11, 20), title: 'Top up GoPay', category: 'Transfer', amount: 500_000, currency: 'IDR', source: 'BCA', account: 'BCA', to_account: 'GoPay' },
    // 3 days ago
    { id: 'demo-11', occurred_at: atDaysAgo(3, 18, 30), title: 'Uniqlo Grand Indonesia', category: 'Shopping', amount: 599_000, currency: 'IDR', source: 'CC BCA', account: 'CC BCA' },
    { id: 'demo-12', occurred_at: atDaysAgo(3, 14, 12), title: 'PLN Token Listrik', category: 'Utilities', amount: 410_000, currency: 'IDR', source: 'BCA', account: 'BCA' },
    { id: 'demo-13', occurred_at: atDaysAgo(3, 8, 50), title: 'Warung Bu Kris', category: 'Buffer', amount: 88_000, currency: 'IDR', source: 'blu', account: 'blu' },
    // 4 days ago
    { id: 'demo-14', occurred_at: atDaysAgo(4, 17, 5), title: 'Ranch Market Lotte', category: 'Groceries', amount: 360_000, currency: 'IDR', source: 'CC BCA', account: 'CC BCA' },
    { id: 'demo-15', occurred_at: atDaysAgo(4, 12, 15), title: 'Spotify Duo', category: 'Subscriptions', amount: 71_490, currency: 'IDR', source: 'CC BCA', account: 'CC BCA' },
    { id: 'demo-16', occurred_at: atDaysAgo(4, 10, 0), title: 'Pay CC BCA Statement', category: 'CC Payment', amount: 2_150_000, currency: 'IDR', source: 'BCA', account: 'BCA', to_account: 'CC BCA' },
    { id: 'demo-17', occurred_at: atDaysAgo(4, 9, 40), title: 'Transfer to bluSaving', category: 'Savings', amount: 6_000_000, currency: 'IDR', source: 'BCA', account: 'BCA', to_account: 'bluSaving' },
    { id: 'demo-18', occurred_at: atDaysAgo(4, 8, 5), title: 'Monthly Salary', category: 'Income', amount: 30_000_000, currency: 'IDR', source: 'BCA', account: 'BCA' },
    // Declined sample (shows in "removed transactions" toggle)
    { id: 'demo-failed-1', occurred_at: atDaysAgo(2, 15, 22), title: 'Apple.com Bill', category: 'Subscriptions', amount: 149_000, currency: 'IDR', source: 'CC BCA', account: 'CC BCA', status: 'failed' },
    // Previous cycle samples (for pace & last-cycle comparison)
    { id: 'demo-prev-1', occurred_at: atDaysAgo(28, 12, 30), title: 'Grand Lucky SCBD', category: 'Groceries', amount: 520_000, currency: 'IDR', source: 'CC BCA', account: 'CC BCA' },
    { id: 'demo-prev-2', occurred_at: atDaysAgo(27, 19, 10), title: 'Union Plaza Senayan', category: 'Dining', amount: 380_000, currency: 'IDR', source: 'CC Mandiri', account: 'CC Mandiri' },
    { id: 'demo-prev-3', occurred_at: atDaysAgo(26, 9, 15), title: 'Shell Super Senayan', category: 'Transport', amount: 280_000, currency: 'IDR', source: 'BCA', account: 'BCA' },
    { id: 'demo-prev-4', occurred_at: atDaysAgo(24, 14, 0), title: 'PLN Token Listrik', category: 'Utilities', amount: 420_000, currency: 'IDR', source: 'BCA', account: 'BCA' },
    { id: 'demo-prev-5', occurred_at: atDaysAgo(22, 18, 20), title: 'H&M Pondok Indah', category: 'Shopping', amount: 650_000, currency: 'IDR', source: 'CC BCA', account: 'CC BCA' },
  ];

  return {
    overrides: {},
    notes: {
      'demo-3': 'Team lunch after sprint review',
      'demo-8': 'Dinner with family',
    },
    shares: {
      'demo-8': 0.5,
    },
    trades: [],
    snapshots: [],
    txRows,
    label: '__auto__',
    lastSyncedAt: syncedAt,
    lastSyncStatus: 'no_new_data',
    lastSyncCount: 15,
    lastSyncLog: {
      at: syncedAt,
      outcome: 'no_new_data',
      durationMs: 210,
      matched: 15,
      scanned: 0,
      imported: 0,
      skipped: 0,
      duplicates: 0,
      reversed: 0,
      parseErrors: 0,
      apiError: null,
      errors: [],
    },
    settings: {
      name: 'Kalaka',
      onboardingDone: true,
      quickStartDismissed: true,
      fixedBills: [
        { id: 'demo-bill-1', name: 'Biznet Home Internet', category: 'Utilities', amount: 425_000, dueDay: dueInDays(4), frequency: 'monthly' },
        { id: 'demo-bill-2', name: 'Apartment Service Charge', category: 'Housing', amount: 1_250_000, dueDay: dueInDays(9), frequency: 'monthly' },
      ],
    },
  };
}

function devLoad(): Dev {
  try {
    const raw = localStorage.getItem(DEV_KEY);
    if (!raw) {
      const seed = buildPreviewSeed();
      try {
        localStorage.setItem(DEV_KEY, JSON.stringify(seed));
      } catch {
        /* ignore */
      }
      return seed;
    }
    const parsed = JSON.parse(raw) as Partial<Dev>;
    if (!Array.isArray(parsed.txRows) || parsed.txRows.length === 0) {
      const seed = buildPreviewSeed();
      const merged: Dev = {
        ...seed,
        ...parsed,
        txRows: seed.txRows,
        notes: { ...(seed.notes ?? {}), ...(parsed.notes ?? {}) },
        shares: { ...(seed.shares ?? {}), ...(parsed.shares ?? {}) },
        label: parsed.label ?? seed.label,
        lastSyncedAt: parsed.lastSyncedAt ?? seed.lastSyncedAt,
        lastSyncStatus: parsed.lastSyncStatus ?? seed.lastSyncStatus,
        lastSyncCount: parsed.lastSyncCount ?? seed.lastSyncCount,
        lastSyncLog: parsed.lastSyncLog ?? seed.lastSyncLog,
        settings: { ...(seed.settings as Record<string, unknown>), ...((parsed.settings as Record<string, unknown>) ?? {}) },
      };
      try {
        localStorage.setItem(DEV_KEY, JSON.stringify(merged));
      } catch {
        /* ignore */
      }
      return merged;
    }
    return { overrides: {}, trades: [], snapshots: [], ...parsed };
  } catch {
    return buildPreviewSeed();
  }
}

async function devApi(action: string, p: unknown): Promise<unknown> {
  const d = devLoad();
  const q = (p ?? {}) as Record<string, unknown>;
  const save = () => {
    try {
      localStorage.setItem(DEV_KEY, JSON.stringify(d));
    } catch {
      /* ignore */
    }
    return true;
  };
  const gmail = {
    google_email: 'kalakarangga@gmail.com',
    label_name: (d.label as string) ?? null,
    last_synced_at: (d.lastSyncedAt as string) ?? null,
    last_sync_status: (d.lastSyncStatus as string) ?? null,
    last_sync_count: (d.lastSyncCount as number) ?? null,
    last_sync_log: (d.lastSyncLog as Record<string, unknown>) ?? null,
    paused: !!d.gmailPaused,
  };
  switch (action) {
    case 'getState':
      return { email: 'dev@localhost', settings: d.settings ?? null, recat: d.overrides, links: d.links ?? {}, shares: d.shares ?? {}, notes: d.notes ?? {}, removed: d.removed ?? [], installments: d.installments ?? {}, rules: d.rules ?? {}, ruleSubs: d.ruleSubs ?? {}, subs: d.subs ?? {}, receipts: d.receipts ?? {}, subscriptions: d.subscriptions ?? {}, trades: d.trades, updates: d.updates ?? [], prices: d.prices ?? null, snaps: d.snapshots, txRows: d.txRows ?? [], cardStatements: d.cardStatements ?? [], gmail };
    case 'getImports':
      return { txRows: d.txRows ?? [], cardStatements: d.cardStatements ?? [], gmail };
    case 'saveSettings':
      d.settings = q.settings;
      return save();
    case 'setOverride':
      if (q.category == null) delete d.overrides[q.txId as string];
      else d.overrides[q.txId as string] = q.category as string;
      return save();
    case 'setLink': {
      const links = (d.links ??= {});
      if (q.expenseId == null) delete links[q.incomeId as string];
      else links[q.incomeId as string] = q.expenseId as string;
      return save();
    }
    case 'setShare': {
      const shares = (d.shares ??= {});
      if (q.ratio == null) delete shares[q.txId as string];
      else shares[q.txId as string] = q.ratio as number;
      return save();
    }
    case 'setNote': {
      const notes = (d.notes ??= {});
      const note = String(q.note ?? '').trim();
      if (note) notes[q.txId as string] = note;
      else delete notes[q.txId as string];
      return save();
    }
    case 'setPerpAddress':
      if (q.address && !/^0x[0-9a-fA-F]{40}$/.test(String(q.address))) throw new Error("That isn't a wallet address: it starts with 0x and has 42 characters.");
      d.perpAddress = String(q.address || '');
      return save();
    case 'getPerps':
    case 'syncPerps':
      await new Promise(r => setTimeout(r, action === 'syncPerps' ? 600 : 0));
      return {
        address: d.perpAddress ?? '',
        syncedAt: d.perpAddress ? Date.now() : null,
        fills: d.perpFills ?? [],
        funding: d.perpFunding ?? [],
        positions: d.perpPositions ?? [],
        equity: d.perpEquity ?? null,
        netDeposits: (d as { perpNetDeposits?: number | null }).perpNetDeposits ?? null,
        openTriggers: {},
        notes: d.perpNotes ?? {},
      };
    case 'skipPerpNotes': {
      const notes = (d.perpNotes ??= {});
      for (const id of q.ids as string[]) notes[id] ??= { setup: '', mistakes: '', rating: 0, note: '', skipped: true };
      return save();
    }
    case 'getJournalMonths':
      return d.journalMonths ?? {};
    case 'setJournalMonth': {
      const m = (d.journalMonths ??= {});
      if (String(q.note ?? '').trim()) m[q.key as string] = q.note as string;
      else delete m[q.key as string];
      return save();
    }
    case 'getGuesses':
      return d.guesses ?? {};
    case 'checkPlan': {
      // Stand-in for Maxie: trim the categories with the most room until the buffer goal is met.
      await new Promise(r => setTimeout(r, 700));
      const p = q as { mode?: string; left: number; bufferGoal: number; categories: { name: string; type: string; next: number; thisCycle: number }[] };
      if (p.mode === 'build') {
        const changes = p.categories
          .filter(c => c.type === 'variable' && c.thisCycle > 0)
          .map(c => ({ category: c.name, amount: Math.max(50_000, Math.round((c.thisCycle * 0.95) / 50_000) * 50_000), why: '(dev stand-in) A little under what you spent this cycle.' }));
        return {
          verdict: "(dev stand-in) I set each everyday category a little under what you spent this cycle. Dining is the one I'd watch.",
          changes,
          notes: ['(dev stand-in) Your fixed bills match last cycle, so I left them alone.', '(dev stand-in) Savings stays at its target on payday.'],
          searched: !!(q as { city?: string }).city,
        };
      }
      let short = p.bufferGoal - p.left;
      if (short <= 0) return { verdict: '(dev stand-in) Looks good: the buffer is covered.', changes: [] };
      const changes = [];
      for (const c of [...p.categories].filter(c => c.type === 'variable').sort((a, b) => b.next - b.thisCycle - (a.next - a.thisCycle))) {
        if (short <= 0 || changes.length >= 3) break;
        const cut = Math.min(short, Math.max(0, c.next - c.thisCycle));
        if (cut < 50_000) continue;
        const amount = Math.round((c.next - cut) / 50_000) * 50_000;
        changes.push({ category: c.name, amount, why: '(dev stand-in) Spent less than planned this cycle.' });
        short -= c.next - amount;
      }
      return { verdict: `(dev stand-in) The buffer is ${Math.round(p.bufferGoal - p.left).toLocaleString('id-ID')} short.`, changes };
    }
    case 'guessCategories': {
      // Stand-in for Gemini: food-sounding names to Take out, the rest to the first category offered.
      await new Promise(r => setTimeout(r, 800));
      const cats = q.categories as { name: string }[];
      const g = (d.guesses ??= {});
      for (const it of q.items as { id: string; merchant: string; amount: number }[]) {
        const food = /food|resto|bakmi|kopi|sate|ayam/i.test(it.merchant);
        g[it.id] = { category: food ? 'Take out' : cats[0].name, sub: '', why: food ? '(dev stand-in) Sounds like food.' : '(dev stand-in) A guess.', confidence: food ? 'medium' : 'low' };
      }
      save();
      return { guesses: Object.fromEntries((q.items as { id: string }[]).map(i => [i.id, g[i.id]])) };
    }
    case 'draftJournalMonth':
      // Stand-in for Gemini: a canned draft from the summary's first lines.
      await new Promise(r => setTimeout(r, 600));
      return { text: 'What worked\n- (dev stand-in) Waiting for the setup.\n\nWhat to change\n- Fewer FOMO entries.\n\nOne rule for next month\n- No trade without a stop.' };
    case 'setPerpNote': {
      const notes = (d.perpNotes ??= {});
      if (q.note) notes[q.tradeId as string] = q.note;
      else delete notes[q.tradeId as string];
      return save();
    }
    case 'setSubscription': {
      const list = (d.subscriptions ??= {});
      if (q.sub) list[q.id as string] = q.sub;
      else delete list[q.id as string];
      return save();
    }
    case 'setInstallment': {
      const plans = (d.installments ??= {});
      if (q.plan) plans[q.txId as string] = q.plan;
      else delete plans[q.txId as string];
      return save();
    }
    case 'setRules': {
      const rules = (d.rules ??= {});
      const ruleSubs = (d.ruleSubs ??= {});
      const subs = (q.subs ?? {}) as Record<string, string | null>;
      for (const [m, cat] of Object.entries(q.rules as Record<string, string | null>)) {
        const old = Object.keys(ruleSubs).find(k => k.toLowerCase() === m.toLowerCase());
        const sub = m in subs ? subs[m] : old ? ruleSubs[old] : null;
        for (const k of Object.keys(rules)) if (k.toLowerCase() === m.toLowerCase()) delete rules[k];
        for (const k of Object.keys(ruleSubs)) if (k.toLowerCase() === m.toLowerCase()) delete ruleSubs[k];
        if (cat) rules[m] = cat;
        if (cat && sub) ruleSubs[m] = sub;
      }
      return save();
    }
    case 'attachReceipt': {
      const settings = (d.settings ?? {}) as { receiptsFolder?: string };
      if (!settings.receiptsFolder) throw new Error('Set your receipts folder first: Settings → Receipts folder.');
      const r = { fileId: 'dev-' + Date.now(), name: q.name as string, url: `data:${q.mime};base64,${q.data}` };
      (d.receipts ??= {})[q.txId as string] = r;
      save();
      return { fileId: r.fileId, name: r.name };
    }
    case 'getReceipt': {
      const r = d.receipts?.[q.txId as string];
      if (!r?.url) throw new Error('No receipt for this transaction.');
      await new Promise(res => setTimeout(res, 400));
      const [, mime, data] = r.url.match(/^data:([^;]+);base64,(.*)$/) ?? [];
      return { name: r.name, mime, data };
    }
    case 'removeReceipt': {
      delete (d.receipts ??= {})[q.txId as string];
      return save();
    }
    case 'setSub': {
      const subs = (d.subs ??= {});
      if (q.sub) subs[q.txId as string] = q.sub as string;
      else delete subs[q.txId as string];
      return save();
    }
    case 'setRemoved': {
      const rest = (d.removed ?? []).filter(id => id !== q.txId);
      d.removed = q.removed ? [...rest, q.txId as string] : rest;
      return save();
    }
    case 'saveTrade': {
      const t = q.trade as { id: string };
      d.trades = [t, ...d.trades.filter(x => x.id !== t.id)];
      return save();
    }
    case 'saveTradeUpdate': {
      const x = q.update as { id: string };
      d.updates = [...(d.updates ?? []).filter(y => y.id !== x.id), x];
      return save();
    }
    case 'deleteTradeUpdate':
      d.updates = (d.updates ?? []).filter(y => y.id !== q.id);
      return save();
    case 'askGemini': {
      // Stand-in for Gemini: a canned answer built from the summary, so the chat and its cards can be tried
      // locally. Set `geminiError` in localStorage (e.g. "no_key") to see the error states, `geminiDelay` (ms) a slow answer.
      if (d.geminiError) return { error: d.geminiError, detail: 'dev' };
      await new Promise(r => setTimeout(r, (d.geminiDelay as number) ?? 700));
      type Cat = { name: string; type: string; limit: number; spent: number };
      const c = q.context as { spent: number; budget: number; perDayToFinishOnBudget: number; categories: Cat[]; transactions: { merchant: string; category: string }[] };
      const vari = c.categories.filter(x => x.type === 'variable');
      const worst = [...vari].sort((a, b) => b.spent - b.limit - (a.spent - a.limit))[0];
      const room = [...vari].sort((a, b) => b.limit - b.spent - (a.limit - a.spent))[0];
      const unsorted = c.transactions.find(t => t.category === 'Buffer');
      const actions: unknown[] = [];
      if (unsorted) actions.push({ type: 'rule', merchant: unsorted.merchant, category: 'Transfer', sub: null, why: 'Looks like an e-wallet top-up, not spending.' });
      if (worst && room && worst !== room && worst.spent > worst.limit)
        actions.push({ type: 'move_limit', from: room.name, to: worst.name, amount: Math.min(worst.spent - worst.limit, room.limit - room.spent), why: `${room.name} has the most room left.` });
      const n = (v: number) => 'Rp' + Math.round(v).toLocaleString('id-ID');
      return {
        reply: `(Dev stand-in, not Gemini) You've spent **${n(c.spent)}** of **${n(c.budget)}**.\n- ${worst?.name ?? 'Nothing'} is furthest over its limit.\n- To finish on budget, keep to about **${n(c.perDayToFinishOnBudget)}** a day.`,
        actions,
        model: 'gemini-3.5-flash-lite',
      };
    }
    case 'compactChat': {
      await new Promise(r => setTimeout(r, 250));
      const msgs = (q.messages as Array<{ role: string; text: string }>) ?? [];
      const prev = String(q.previousSummary ?? '').trim();
      const lines = msgs.slice(0, 6).map(m => `- ${m.role === 'user' ? 'User' : 'Maxie'}: ${String(m.text || '').replace(/\s+/g, ' ').slice(0, 100)}`);
      return {
        summary: [prev, ...lines].filter(Boolean).join('\n').slice(0, 1100),
        model: 'gemini-3.5-flash-lite',
      };
    }
    case 'quotes': {
      // Stand-in for Google Finance: prices from `quotes` in localStorage; anything missing acts like #N/A.
      const at = new Date().toISOString();
      const known = (d.quotes ?? {}) as Record<string, number>;
      const items = (q.items ?? []) as { tk: string }[];
      return Object.fromEntries(items.filter(i => known[i.tk] > 0).map(i => [i.tk, { price: known[i.tk], at }]));
    }
    case 'savePrices':
      d.prices = q.prices;
      return save();
    case 'saveSnapshot': {
      const s = q.snap as { day: string };
      d.snapshots = [...d.snapshots.filter(x => x.day !== s.day), s];
      return save();
    }
    case 'listLabels':
      // Set `googleMissing` in the stand-in data to try the Vercel "Connect Google" step.
      if (d.googleMissing) throw new Error('google_not_connected: Connect your Google account first (Settings → Gmail).');
      return ['Receipts'];
    case 'googleConnectUrl':
      delete d.googleMissing;
      save();
      return { url: '/?google=connected' };
    case 'previewGmail':
      return {
        count: 24,
        label: q.name || '__auto__',
        days: 62,
        samples: [
          { from: 'BCA', subject: 'Internet Transaction Journal — Grand Lucky', date: 'Sat, 28 Nov' },
          { from: 'Grab', subject: 'Your GrabFood E-Receipt — SaladStop', date: 'Fri, 27 Nov' },
          { from: 'Tokopedia', subject: 'Pembayaran Tagihan Listrik Berhasil', date: 'Thu, 26 Nov' },
        ],
      };
    case 'setGmailPaused':
      d.gmailPaused = !!q.paused;
      save();
      return { paused: d.gmailPaused };
    case 'deactivateAccount':
      return { status: 'inactive' };
    case 'chooseLabel': {
      d.label = q.name;
      const nowIso = new Date().toISOString();
      const log = { at: nowIso, outcome: 'no_new_data', durationMs: 220, matched: 12, scanned: 0, imported: 0, skipped: 0, duplicates: 0, reversed: 0, parseErrors: 0, apiError: null, errors: [] };
      d.lastSyncedAt = nowIso;
      d.lastSyncStatus = 'no_new_data';
      d.lastSyncCount = 12;
      d.lastSyncLog = log;
      save();
      return { outcome: 'no_new_data', imported: 0, skipped: 0, parseErrors: 0, scanned: 0, log };
    }
    case 'syncNow':
    case 'syncRange':
    case 'reimportGmail': {
      await new Promise(r => setTimeout(r, 250));
      const nowIso = new Date().toISOString();
      const demo = String(d.syncDemo || 'no_new_data');
      if (demo === 'api_error') {
        const apiError = { code: 'network_error', stage: 'api', message: 'Request to gmail.googleapis.com failed: network timeout (503)' };
        const log = { at: nowIso, outcome: 'api_error', durationMs: 410, matched: 0, scanned: 0, imported: 0, skipped: 0, duplicates: 0, reversed: 0, parseErrors: 0, apiError, errors: [apiError] };
        d.lastSyncStatus = 'api_error';
        d.lastSyncLog = log;
        save();
        throw new Error(apiError.message);
      }
      if (demo === 'parse_error') {
        const parseErr = { id: 'dev-msg-1', subject: 'FW: Your Transaction with blu Was Successful', from: 'Kalaka Rangga', stage: 'parse', code: 'no_amount', message: 'No transaction amount detected in email' };
        const log = { at: nowIso, outcome: 'parse_error', durationMs: 340, matched: 14, scanned: 2, imported: 1, skipped: 1, duplicates: 0, reversed: 0, parseErrors: 1, apiError: null, errors: [parseErr] };
        d.lastSyncedAt = nowIso;
        d.lastSyncStatus = 'parse_error';
        d.lastSyncCount = 14;
        d.lastSyncLog = log;
        save();
        return { outcome: 'parse_error', imported: 1, skipped: 1, parseErrors: 1, scanned: 2, log };
      }
      if (demo === 'ok') {
        const log = { at: nowIso, outcome: 'ok', durationMs: 280, matched: 15, scanned: 2, imported: 2, skipped: 0, duplicates: 0, reversed: 0, parseErrors: 0, apiError: null, errors: [] };
        d.lastSyncedAt = nowIso;
        d.lastSyncStatus = 'ok';
        d.lastSyncCount = 15;
        d.lastSyncLog = log;
        save();
        return { outcome: 'ok', imported: 2, skipped: 0, parseErrors: 0, scanned: 2, log };
      }
      const log = { at: nowIso, outcome: 'no_new_data', durationMs: 180, matched: 12, scanned: 0, imported: 0, skipped: 0, duplicates: 0, reversed: 0, parseErrors: 0, apiError: null, errors: [] };
      d.lastSyncedAt = nowIso;
      d.lastSyncStatus = 'no_new_data';
      d.lastSyncCount = 12;
      d.lastSyncLog = log;
      save();
      return { outcome: 'no_new_data', imported: 0, skipped: 0, parseErrors: 0, scanned: 0, log };
    }
    case 'disconnectGmail':
      delete d.label;
      delete d.lastSyncedAt;
      delete d.lastSyncStatus;
      delete d.lastSyncCount;
      delete d.lastSyncLog;
      return save();
    default:
      throw new Error('Unknown action: ' + action);
  }
}

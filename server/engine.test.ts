// Run: npm run test:server. The Apps Script backend through the Vercel engine, on an in-memory store
// (names and numbers are made up).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { bodyText, syncFetch } from './bridge.js';
import fs from 'node:fs';
import vm from 'node:vm';
import { load, runAction, runFunction, tableSpec, type RunContext } from './engine.js';
import { MemoryStore, SupabaseStore } from './store.js';

const spec = tableSpec();
const fresh = () => {
  const store = new MemoryStore(spec.tables, spec.numeric);
  const ctx: RunContext = { store, email: 'budi@example.com' };
  return { store, ctx };
};
let n = 0;
const ok = (name: string, fn: () => void | Promise<void>) =>
  Promise.resolve()
    .then(fn)
    .then(() => {
      n++;
      console.log('ok  ', name);
    });

const ME = 'Budi Santoso <budi@outlook.com>';
const fwd = (from: string, subject: string, body: string) => `________________________________\nFrom: ${from}\nSent: Sunday, August 30, 2026 8:23:20 AM\nTo: someone@outlook.com\nSubject: ${subject}\n\n${body}`;
const cardAlert = fwd(
  'KartuKreditBCA@klikbca.com',
  'Credit Card Transaction Notification',
  'Terima kasih telah bertransaksi menggunakan Kartu Kredit BCA:\nMerchant / ATM : Grab* A-9P7SEJAWX6SSAV\nJenis Transaksi : E-COMMERCE\nPada Tanggal : 30-08-2026 08:23:16 WIB\nSejumlah : IDR 16.000',
);

await ok('a new user loads: empty data, their email, the config row', () => {
  const { ctx, store } = fresh();
  runFunction(ctx, 'ensurePerpConfig_');
  const s = runAction(ctx, 'getState', { since: '2026-01-01' });
  assert.equal(s.email, 'budi@example.com');
  assert.deepEqual(s.txRows, []);
  assert.equal(s.settings, null);
  assert.equal(store.read('config')[0].key, 'hyperliquid_address');
  assert.equal(store.getProp('perpConfigV1'), 'true');
});

await ok('settings and a category fix are saved and read back', () => {
  const { ctx, store } = fresh();
  runAction(ctx, 'saveSettings', { settings: { name: 'Budi', income: 30000000 } });
  runAction(ctx, 'setOverride', { txId: 't1', category: 'Dining' });
  runAction(ctx, 'setRules', { rules: { 'Hero Kota Wisata': 'Groceries' } });
  const s = runAction(ctx, 'getState', {});
  assert.equal(s.settings.name, 'Budi');
  assert.deepEqual(s.recat, { t1: 'Dining' });
  assert.deepEqual(s.rules, { 'Hero Kota Wisata': 'Groceries' });
  runAction(ctx, 'setOverride', { txId: 't1', category: null });
  assert.equal(store.read('overrides').length, 0);
});

await ok('a card alert is parsed and stored once, numbers as numbers', () => {
  const { ctx, store } = fresh();
  const m = { id: 'm1', internalDate: String(Date.UTC(2026, 7, 30, 1, 23)), subject: 'FW: Credit Card Transaction Notification', from: ME, text: cardAlert };
  const p = runFunction(ctx, 'parseReceipt', { subject: m.subject, from: m.from, text: m.text });
  const r1 = runFunction(ctx, 'storeParsed_', [{ m, p }]);
  const r2 = runFunction(ctx, 'storeParsed_', [{ m, p }]);
  assert.equal(r1.imported, 1);
  assert.equal(r2.imported, 0);
  const tx = store.read('transactions');
  assert.equal(tx.length, 1);
  assert.equal(tx[0].amount, 16000);
  assert.equal(tx[0].account, 'CC BCA');
  const s = runAction(ctx, 'getState', { since: '2026-08-01' });
  assert.equal(s.txRows[0].title, 'Grab');
});

await ok('installments and notes round-trip', () => {
  const { ctx } = fresh();
  runAction(ctx, 'setInstallment', { txId: 'tv', plan: { start: '2026-12-18', amounts: [1050000, 1050000] } });
  runAction(ctx, 'setNote', { txId: 'tv', note: '  for the living room ' });
  const s = runAction(ctx, 'getState', {});
  assert.deepEqual(s.installments, { tv: { start: '2026-12-18', amounts: [1050000, 1050000] } });
  assert.equal(s.notes.tv, 'for the living room');
});

await ok('Hyperliquid address can be set from the app', () => {
  const { ctx, store } = fresh();
  assert.throws(() => runAction(ctx, 'setPerpAddress', { address: 'nope' }), /wallet address/);
  runAction(ctx, 'setPerpAddress', { address: '0x' + 'ab'.repeat(20) });
  assert.equal(store.read('config')[0].value, '0x' + 'ab'.repeat(20));
});

await ok('Gmail without a Google connection says so', () => {
  const { ctx, store } = fresh();
  store.setProp('gmail', JSON.stringify({ label: 'Receipts' }));
  assert.throws(() => runAction(ctx, 'syncNow', {}), /google_not_connected/);
});

await ok('Jakarta hour for the sync schedule', () => {
  const { ctx } = fresh();
  ctx.store.setProp('x', '1');
  // Every 2 hours in Asia/Jakarta: even hours sync, odd hours skip.
  assert.equal(runFunction(ctx, 'isSyncHour_', 0), true);
  assert.equal(runFunction(ctx, 'isSyncHour_', 6), true);
  assert.equal(runFunction(ctx, 'isSyncHour_', 22), true);
  assert.equal(runFunction(ctx, 'isSyncHour_', 1), false);
  assert.equal(runFunction(ctx, 'isSyncHour_', 7), false);
  assert.equal(runFunction(ctx, 'isSyncHour_', 23), false);
});

await ok('synchronous fetch reaches a server and returns its body', async () => {
  const srv = spawn(process.execPath, ['-e', "require('http').createServer((q,s)=>{let b='';q.on('data',c=>b+=c);q.on('end',()=>s.end(q.method+':'+b))}).listen(0,function(){console.log(this.address().port)})"]);
  const port = await new Promise<string>(r => srv.stdout.once('data', d => r(String(d).trim())));
  try {
    const r = syncFetch({ url: `http://127.0.0.1:${port}/`, method: 'POST', body: 'hello' });
    assert.equal(r.status, 200);
    assert.equal(bodyText(r), 'POST:hello');
  } finally {
    srv.kill();
  }
});

/** A tiny stand-in for Supabase's REST API (eq / in filters, paging, upsert on conflict, delete). */
const FAKE_REST = `
const http = require('http'); const db = {};
http.createServer((q, s) => { let b = ''; q.on('data', c => (b += c)); q.on('end', () => {
  const u = new URL(q.url, 'http://x'); const t = decodeURIComponent(u.pathname.replace('/rest/v1/', ''));
  if (q.headers.apikey !== 'k') { s.statusCode = 401; return s.end('no key'); }
  const rows = db[t] || (db[t] = []); const p = u.searchParams;
  const keep = r => { for (const [k, v] of p) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
    if (v.startsWith('eq.') && String(r[k]) !== v.slice(3)) return false;
    if (v.startsWith('in.') && !JSON.parse('[' + v.slice(4, -1) + ']').includes(String(r[k]))) return false;
  } return true; };
  if (q.method === 'GET') { const off = +(p.get('offset') || 0), lim = +(p.get('limit') || 1000);
    s.setHeader('content-type', 'application/json'); return s.end(JSON.stringify(rows.filter(keep).slice(off, off + lim))); }
  if (q.method === 'POST') { const keys = (p.get('on_conflict') || '').split(',');
    for (const r of JSON.parse(b)) { const i = rows.findIndex(x => keys.every(k => String(x[k]) === String(r[k])));
      if (i >= 0) rows[i] = { ...rows[i], ...r }; else rows.push({ seq: rows.length + 1, ...r }); }
    s.statusCode = 201; return s.end(); }
  if (q.method === 'DELETE') { db[t] = rows.filter(r => !keep(r)); s.statusCode = 204; return s.end(); }
}); }).listen(0, function () { console.log(this.address().port); });`;

await ok('Supabase store: per-user rows, paging past 1000, upsert and delete', async () => {
  const srv = spawn(process.execPath, ['-e', FAKE_REST]);
  const port = await new Promise<string>(r => srv.stdout.once('data', d => r(String(d).trim())));
  const url = `http://127.0.0.1:${port}`;
  const mk = (user: string) => new SupabaseStore(spec.tables, spec.numeric, url, 'k', user);
  try {
    const a = mk('u1');
    const ctx: RunContext = { store: a, email: 'a@example.com' };
    runAction(ctx, 'saveSettings', { settings: { name: 'A' } });
    runAction(ctx, 'setOverride', { txId: 'x"1', category: 'Dining' });
    const rows = Array.from({ length: 1500 }, (_, i) => ({ id: 'm' + i, occurred_at: '2026-08-30T01:00:00Z', title: 'Shop ' + i, category: 'Buffer', amount: i + 0.5, currency: 'IDR' }));
    assert.equal(a.appendNew('transactions', 'id', rows), 1500);

    const again = mk('u1');
    await again.prefetch(['transactions', 'overrides']);
    const s = runAction({ store: again, email: 'a@example.com' }, 'getState', {});
    assert.equal(s.settings.name, 'A');
    assert.equal(s.txRows.length, 1500);
    assert.equal(again.read('transactions').find(r => r.id === 'm7')!.amount, 7.5);
    assert.deepEqual(s.recat, { 'x"1': 'Dining' });
    runAction({ store: again, email: 'a@example.com' }, 'setOverride', { txId: 'x"1', category: null });
    assert.equal(mk('u1').read('overrides').length, 0);

    // The one-time copy from the Sheet (Export.js), run in the Apps Script sandbox with u3's Sheet in memory.
    const sheet = new MemoryStore(spec.tables, spec.numeric);
    const sheetCtx: RunContext = { store: sheet, email: 'c@example.com' };
    runAction(sheetCtx, 'saveSettings', { settings: { name: 'C' } });
    runAction(sheetCtx, 'setNote', { txId: 'n1', note: 'lunch' });
    // The same id twice in the Sheet (put in directly; the store itself never makes repeats): copied once, the first.
    sheet.db.set('transactions', [
      { id: 't9', occurred_at: '2026-08-30T01:00:00Z', title: 'Kopi', category: 'Cafe', amount: 25000, currency: 'IDR' },
      { id: 't9', occurred_at: '2026-08-31T01:00:00Z', title: 'Kopi again', category: 'Cafe', amount: 99, currency: 'IDR' },
    ]);
    sheet.setProp('SUPABASE_URL', url);
    sheet.setProp('SUPABASE_SERVICE_ROLE_KEY', 'k');
    sheet.setProp('SUPABASE_USER_ID', 'u3');
    sheet.setProp('GEMINI_KEY_LIKE', 'kept');
    const box = load(sheetCtx);
    vm.runInContext(fs.readFileSync('apps-script/Export.js', 'utf8'), box);
    // Apps Script's getProperties(), which the sandbox's stand-in doesn't need elsewhere.
    vm.runInContext('PropertiesService.getScriptProperties().getProperties = () => (' + JSON.stringify(Object.fromEntries(sheet.props)) + ')', box);
    const counts = JSON.parse(JSON.stringify(vm.runInContext('copyToSupabase()', box)));
    assert.equal(counts.transactions, 1);
    assert.equal(counts.notes, 1);
    const copied = mk('u3');
    await copied.prefetch(['transactions', 'notes']);
    const c = runAction({ store: copied, email: 'c@example.com' }, 'getState', {});
    assert.equal(c.settings.name, 'C');
    assert.equal(c.notes.n1, 'lunch');
    assert.equal(c.txRows.length, 1);
    assert.equal(c.txRows[0].amount, 25000);
    assert.equal(copied.getProp('SUPABASE_SERVICE_ROLE_KEY'), null);
    assert.equal(copied.getProp('GEMINI_KEY_LIKE'), 'kept');

    const other = mk('u2');
    await other.prefetch(['transactions']);
    assert.equal(other.read('transactions').length, 0);
    assert.equal(runAction({ store: other, email: 'b@example.com' }, 'getState', {}).settings, null);
  } finally {
    srv.kill();
  }
});

await ok('dropDuplicates_ migrates subs, receipts, and cat_guesses to kept transaction', () => {
  const { ctx, store } = fresh();
  store.upsert('transactions', 'id', { id: 'card1', occurred_at: '2026-08-30T01:00:00Z', title: 'Grab', category: 'Transport', amount: 50000, currency: 'IDR', source: 'Card receipt' });
  store.upsert('transactions', 'id', { id: 'rcpt1', occurred_at: '2026-08-30T01:05:00Z', title: 'GrabFood - Bakmi', category: 'Take out', amount: 50000, currency: 'IDR', source: 'Ride app email' });
  store.upsert('subs', 'tx_id', { tx_id: 'card1', sub: 'Lunch', updated_at: '2026-08-30T01:01:00Z' });
  store.upsert('receipts', 'tx_id', { tx_id: 'card1', file_id: 'f123', name: 'bill.jpg', mime: 'image/jpeg', uploaded_at: '2026-08-30T01:01:00Z' });
  store.upsert('cat_guesses', 'tx_id', { tx_id: 'card1', category: 'Take out', sub: 'Lunch', why: 'food', confidence: 'high', updated_at: '2026-08-30T01:01:00Z' });
  const dropped = runFunction(ctx, 'dropDuplicates_', [{ keep: store.read('transactions')[1], drop: store.read('transactions')[0] }]);
  assert.equal(dropped, 1);
  assert.equal(store.read('subs').find(r => r.tx_id === 'rcpt1')?.sub, 'Lunch');
  assert.equal(store.read('subs').some(r => r.tx_id === 'card1'), false);
  assert.equal(store.read('receipts').find(r => r.tx_id === 'rcpt1')?.file_id, 'f123');
  assert.equal(store.read('receipts').some(r => r.tx_id === 'card1'), false);
  assert.equal(store.read('cat_guesses').find(r => r.tx_id === 'rcpt1')?.why, 'food');
  assert.equal(store.read('cat_guesses').some(r => r.tx_id === 'card1'), false);
});

await ok('syncFunding_ keeps distinct funding events that share a zero hash', () => {
  const { ctx, store } = fresh();
  const box = load(ctx);
  vm.runInContext(
    `hlPost_ = () => [
      { hash: '0x0000000000000000000000000000000000000000000000000000000000000000', time: 1700000000000, delta: { coin: 'BTC', usdc: '-0.12' } },
      { hash: '0x0000000000000000000000000000000000000000000000000000000000000000', time: 1700003600000, delta: { coin: 'BTC', usdc: '-0.15' } }
    ];`,
    box,
  );
  vm.runInContext(`syncFunding_('0x${'ab'.repeat(20)}')`, box);
  assert.equal(store.read('perp_funding').length, 2);
});

await ok('setPerpNote persists recap fields in perpMeta prop and merges into getPerps without new table columns', () => {
  const { ctx } = fresh();
  runAction(ctx, 'setPerpNote', {
    tradeId: '1001',
    note: {
      setup: 'Shark',
      mistakes: '',
      rating: 0,
      note: 'Clean breakout',
      followed: 'Yes',
      tf: '1h',
      sl: 1601.58,
      stopSet: true,
      targetSet: true,
      chartUrl: 'https://www.tradingview.com/x/abc123',
    },
  });
  const state = runAction(ctx, 'getPerps', {});
  assert.equal(state.notes['1001'].setup, 'Shark');
  assert.equal(state.notes['1001'].tf, '1h');
  assert.equal(state.notes['1001'].sl, 1601.58);
  assert.equal(state.notes['1001'].stopSet, true);
  assert.equal(state.notes['1001'].targetSet, true);
  assert.equal(state.notes['1001'].chartUrl, 'https://www.tradingview.com/x/abc123');
});

await ok('Hyperliquid trigger orders and ledger net deposits auto-populate perpState', () => {
  const { ctx, store } = fresh();
  const addr = '0x' + 'cd'.repeat(20);
  runAction(ctx, 'setPerpAddress', { address: addr });
  store.upsert('perp_fills', 'tid', { tid: '501', time: 1700000000000, coin: 'BTC', dir: 'Open Long', px: 50000, sz: 0.2, fee: 2, closed_pnl: -2, start_position: 0, hash: 'h1' });
  const box = load(ctx);
  vm.runInContext(
    `hlPost_ = body => {
      if (body.type === 'frontendOpenOrders') return [{ coin: 'BTC', orderType: 'Stop Market', isTrigger: true, triggerPx: '49000', timestamp: 1700000010000 }];
      if (body.type === 'historicalOrders') return [{ status: 'open', order: { coin: 'BTC', orderType: 'Take Profit Market', isTrigger: true, triggerPx: '54000', timestamp: 1700000020000 } }];
      if (body.type === 'userNonFundingLedgerUpdates') return [
        { time: 1699990000000, hash: 'd1', delta: { type: 'deposit', usdc: '5000' } },
        { time: 1699995000000, hash: 'w1', delta: { type: 'withdraw', usdc: '1000' } }
      ];
      return [];
    };`,
    box,
  );
  vm.runInContext(`syncPerpOrdersMeta_('${addr}'); syncPerpLedger_('${addr}');`, box);
  const state = runAction(ctx, 'getPerps', {});
  assert.equal(state.netDeposits, 4000);
  assert.equal(state.notes['501'].autoSl, 49000);
  assert.equal(state.notes['501'].autoStopSet, true);
  assert.equal(state.notes['501'].autoTargetSet, true);
});

await ok('syncPerpOrdersMeta_ rejects wrong-side SL, isolates closed windows from openOrders, and clears stale invalid cache', () => {
  const { ctx, store } = fresh();
  const addr = '0x' + 'ef'.repeat(20);
  runAction(ctx, 'setPerpAddress', { address: addr });
  // Closed Short trade #612 (entry 44689, 17 Dec 08:07..08:15)
  store.upsert('perp_fills', 'tid', { tid: '612', time: 1700000000000, coin: 'BTC', dir: 'Open Short', px: 44689, sz: 0.04, fee: 0.1, closed_pnl: -0.1, start_position: 0, hash: 'h1' });
  store.upsert('perp_fills', 'tid', { tid: '612b', time: 1700000480000, coin: 'BTC', dir: 'Close Short', px: 44651, sz: 0.04, fee: 0.1, closed_pnl: 1.4, start_position: -0.04, hash: 'h2' });
  // Open Short trade #620 (entry 46300, 18 Dec)
  store.upsert('perp_fills', 'tid', { tid: '620', time: 1700050000000, coin: 'BTC', dir: 'Open Short', px: 46300, sz: 0.02, fee: 0.1, closed_pnl: -0.1, start_position: 0, hash: 'h3' });

  const box = load(ctx);
  // Seed stale corrupted cache on #612 and #620
  vm.runInContext(
    `savePerpMeta_({ '612': { autoSl: 49144, autoStopSet: true }, '620': { autoSl: 45527, autoStopSet: true } });
     hlPost_ = body => {
       // Live open stop at 49144 has no timestamp and must ONLY match open trade or later window, never closed #612
       if (body.type === 'frontendOpenOrders') return [
         { coin: 'BTC', orderType: 'Stop Market', isTrigger: true, triggerPx: '49144' },
         // Wrong-side "Stop Market" below Short entry 46300 must be ignored
         { coin: 'BTC', orderType: 'Stop Market', isTrigger: true, triggerPx: '45527' }
       ];
       if (body.type === 'historicalOrders') return [
         // Valid hist order inside window for #612
         { status: 'filled', order: { coin: 'BTC', orderType: 'Stop Market', isTrigger: true, triggerPx: '44900', timestamp: 1700000100000 } },
         // Unrelated hist order outside closed window
         { status: 'canceled', order: { coin: 'BTC', orderType: 'Stop Market', isTrigger: true, triggerPx: '49144', timestamp: 1700020000000 } }
       ];
       return [];
     };`,
    box,
  );
  vm.runInContext(`syncPerpOrdersMeta_('${addr}');`, box);
  const state = runAction(ctx, 'getPerps', {});
  assert.equal(state.notes['612'].autoSl, 44900);
  assert.equal(state.notes['612'].autoStopSet, true);
  assert.equal(state.notes['620'].autoSl, 49144);
  assert.equal(state.notes['620'].autoStopSet, true);

  // Also test stale invalid autoSl heals cleanly when orders are empty for an open trade
  vm.runInContext(
    `savePerpMeta_({ '620': { autoSl: 45527, autoStopSet: true } });
     hlPost_ = body => [];
     syncPerpOrdersMeta_('${addr}');`,
    box,
  );
  const cleared = runAction(ctx, 'getPerps', {});
  assert.equal(cleared.notes['620'], undefined);
});

await ok('perpPositions_ avoids double-counting unifiedAccount/dexAbstraction equity and snapshots open leverage', () => {
  const { ctx, store } = fresh();
  const addr = '0x' + '12'.repeat(20);
  runAction(ctx, 'setPerpAddress', { address: addr });
  store.upsert('perp_fills', 'tid', { tid: '701', time: 1700000000000, coin: 'BTC', dir: 'Open Short', px: 45644, sz: 0.03307, fee: 0.68, closed_pnl: -0.68, start_position: 0, hash: 'h7' });
  const box = load(ctx);

  // 1) unifiedAccount with spotStable === 23.20 (already net of unrealized) must use mainPerpEquity (23.20), NOT double-subtract unrealized (-6.80)
  vm.runInContext(
    `hlPost_ = body => {
       if (body.type === 'userAbstraction') return 'unifiedAccount';
       if (body.type === 'perpDexs') return [null, { name: 'xyz' }];
       if (body.type === 'spotClearinghouseState') return { balances: [{ coin: 'USDC', total: '23.20' }, { coin: 'PURR', total: '100' }] };
       return [];
     };
     UrlFetchApp.fetchAll = reqs => reqs.map(r => {
       const b = JSON.parse(r.payload);
       if (b.dex === 'xyz') {
         return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ marginSummary: { accountValue: '23.20' }, assetPositions: [] }) };
       }
       return {
         getResponseCode: () => 200,
         getContentText: () => JSON.stringify({
           marginSummary: { accountValue: '23.20' },
           assetPositions: [{
             position: {
               coin: 'BTC',
               szi: '-0.03307',
               entryPx: '45644',
               positionValue: '1515.10',
               unrealizedPnl: '-6.80',
               returnOnEquity: '-0.15',
               leverage: { type: 'cross', value: 40 },
               marginUsed: '37.88',
               liquidationPx: '46188',
             }
           }]
         })
       };
     });`,
    box,
  );
  const stUnified = vm.runInContext(`perpState_();`, box);
  assert.ok(Math.abs(stUnified.equity - 23.2) < 0.01, `expected 23.20, got ${stUnified.equity}`);
  assert.equal(stUnified.positions[0].leverage, 40);
  assert.equal(stUnified.positions[0].leverageType, 'cross');
  assert.equal(stUnified.positions[0].marginUsed, 37.88);
  assert.equal(stUnified.positions[0].liquidationPx, 46188);
  assert.equal(stUnified.positions[0].positionValue, 1515.1);
  assert.ok(Math.abs(stUnified.positions[0].roe - -15) < 0.001);
  assert.ok(Math.abs(stUnified.positions[0].markPx - 1515.1 / 0.03307) < 0.1);
  assert.equal(stUnified.notes['701'].autoLev, 40);
  assert.equal(stUnified.notes['701'].autoLevType, 'cross');
  assert.equal(stUnified.notes['701'].autoMargin, 37.88);

  // Saving review notes with manual lev override must persist lev AND preserve snapshotted autoLev / autoLevType / autoMargin
  runAction(ctx, 'setPerpNote', { tradeId: '701', note: { setup: 'Reversal', mistakes: '', rating: 0, note: 'held', lev: 40 } });
  const afterNote = vm.runInContext(`perpState_();`, box);
  assert.equal(afterNote.notes['701'].lev, 40);
  assert.equal(afterNote.notes['701'].autoLev, 40);
  assert.equal(afterNote.notes['701'].autoLevType, 'cross');
  assert.equal(afterNote.notes['701'].autoMargin, 37.88);

  // sendAsset transfers in syncPerpLedger_ must store timestamped flows and ignore self-transfers
  vm.runInContext(
    `hlPost_ = body => {
       if (body.type === 'userNonFundingLedgerUpdates') return [
         { time: 1700000000000, delta: { type: 'sendAsset', token: 'USDC', amount: '40', destination: '${addr}' } },
         { time: 1700000050000, delta: { type: 'sendAsset', token: 'USDC', amount: '99', user: '${addr}', destination: '${addr}' } },
         { time: 1700000100000, delta: { type: 'sendAsset', token: 'USDC', amount: '10', user: '${addr}' } },
       ];
       return [];
     };
     syncPerpLedger_('${addr}');`,
    box,
  );
  const afterLedger = vm.runInContext(`perpState_();`, box);
  assert.equal(afterLedger.netDeposits, 30);
  assert.deepEqual(JSON.parse(JSON.stringify(afterLedger.flows)), [
    { t: 1700000000000, a: 40 },
    { t: 1700000100000, a: -10 },
  ]);

  // 2) dexAbstraction must add builderUnrealized + spotStable + mainPerpEquity (never builderPerpEquity)
  vm.runInContext(
    `hlPost_ = body => {
       if (body.type === 'userAbstraction') return 'dexAbstraction';
       if (body.type === 'perpDexs') return [null, { name: 'xyz' }];
       if (body.type === 'spotClearinghouseState') return { balances: [{ coin: 'USDC', total: '10.00' }] };
       return [];
     };
     UrlFetchApp.fetchAll = reqs => reqs.map(r => {
       const b = JSON.parse(r.payload);
       if (b.dex === 'xyz') {
         return {
           getResponseCode: () => 200,
           getContentText: () => JSON.stringify({
             marginSummary: { accountValue: '50.00' },
             assetPositions: [{ position: { coin: 'xyz:TSLA', szi: '1', entryPx: '300', unrealizedPnl: '2.50', leverage: { type: 'isolated', value: 10 }, marginUsed: '30' } }]
           })
         };
       }
       return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ marginSummary: { accountValue: '17.50' }, assetPositions: [] }) };
     });`,
    box,
  );
  const stDex = vm.runInContext(`perpPositions_('${addr}');`, box);
  assert.ok(Math.abs(stDex.equity - 30.0) < 0.01, `expected 30.00, got ${stDex.equity}`);

  // 3) syncPerpCoinLeverage_ fetches activeAssetData (including builder dex NBIS (xyz) -> xyz:NBIS) and perpState_ returns coinLeverage
  const queriedCoins: string[] = [];
  vm.runInContext(
    `appendNew_('perp_fills', 'tid', [
       { tid: '9001', time: 1700000200000, coin: 'BTC', dir: 'Open Long', px: 45000, sz: 0.03, fee: 0.5, closed_pnl: -0.5 },
       { tid: '9002', time: 1700000300000, coin: 'NBIS (xyz)', dir: 'Open Long', px: 100, sz: 1, fee: 0.1, closed_pnl: -0.1 },
     ]);
     setProps_('perpCoinLev', null);
     UrlFetchApp.fetchAll = reqs => reqs.map(r => {
       const b = JSON.parse(r.payload);
       if (b.type === 'activeAssetData') {
         globalThis.__queriedCoins.push(b.coin);
         if (b.coin === 'BTC') return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ leverage: { type: 'cross', value: 40 } }) };
         if (b.coin === 'xyz:NBIS') return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ leverage: { type: 'isolated', value: 5 } }) };
       }
       return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ marginSummary: { accountValue: '0' }, assetPositions: [] }) };
     });`,
    Object.assign(box, { __queriedCoins: queriedCoins }),
  );
  const stCoinLev = vm.runInContext(`perpState_();`, box);
  assert.ok(queriedCoins.includes('BTC'), 'expected BTC activeAssetData query');
  assert.ok(queriedCoins.includes('xyz:NBIS'), 'expected xyz:NBIS activeAssetData query');
  assert.deepEqual(JSON.parse(JSON.stringify(stCoinLev.coinLeverage.BTC)), { lev: 40, type: 'cross' });
  assert.deepEqual(JSON.parse(JSON.stringify(stCoinLev.coinLeverage['NBIS (xyz)'])), { lev: 5, type: 'isolated' });
});

console.log(`\nall passed (${n})`);
process.exit(0);

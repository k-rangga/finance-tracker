/**
 * Hyperliquid trading journal: your fills, read from Hyperliquid's public info API by wallet address (no key, no
 * login, read-only), kept in the perp_fills tab. The app merges them into trades.
 *
 * The address goes in the config tab of the data sheet (key `hyperliquid_address`). The API keeps your 10,000 most
 * recent fills and returns up to 2,000 per request, so a sync pages forward from the newest fill already saved.
 */

const HL_API = 'https://api.hyperliquid.xyz/info';
const HL_ADDRESS_KEY = 'hyperliquid_address';
const HL_PLACEHOLDER = '0xPASTE_YOUR_WALLET_ADDRESS_HERE';
/** Hourly runs sync at most this often. */
const HL_EVERY_MS = 6 * 60 * 60 * 1000;
/** Fill directions that move a position; anything else (settlements, prediction outcomes) isn't kept. */
const HL_DIRS = [
  'Open Long', 'Close Long', 'Open Short', 'Close Short', 'Long > Short', 'Short > Long', 'Buy', 'Sell',
  'Market Order Liquidation: Close Long', 'Market Order Liquidation: Close Short',
];

/** Once: the config tab gets a row for the wallet address, with a placeholder to replace. */
function ensurePerpConfig_() {
  if (props_('perpConfigV1', false)) return;
  if (!readTable_('config').some(r => r.key === HL_ADDRESS_KEY))
    upsertRow_('config', 'key', { key: HL_ADDRESS_KEY, value: HL_PLACEHOLDER, note: 'Your Hyperliquid wallet address (0x…, 42 characters). Read-only: it can only see your trades.' });
  setProps_('perpConfigV1', true);
}

/** Set the wallet address from the app (the config tab, where it can also be typed by hand). '' clears it. */
function setPerpAddress_(address) {
  const v = String(address || '').trim();
  if (v && !/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Error('That isn\'t a wallet address: it starts with 0x and has 42 characters.');
  upsertRow_('config', 'key', { key: HL_ADDRESS_KEY, value: v || HL_PLACEHOLDER, note: 'Your Hyperliquid wallet address (0x…, 42 characters). Read-only: it can only see your trades.' });
  return true;
}

/** The address from the config tab, or '' while it's still the placeholder (or not an address). */
function perpAddress_() {
  const row = readTable_('config').filter(r => r.key === HL_ADDRESS_KEY)[0];
  const v = String((row && row.value) || '').trim();
  return /^0x[0-9a-fA-F]{40}$/.test(v) ? v.toLowerCase() : '';
}

function hlPost_(body) {
  const res = UrlFetchApp.fetch(HL_API, { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('Hyperliquid: HTTP ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 200));
  return JSON.parse(res.getContentText());
}

/** Spot fills name their pair by index ("@107"): the pair's base token ("HYPE") reads better. */
function spotNames_() {
  const meta = hlPost_({ type: 'spotMeta' });
  const tokens = {};
  (meta.tokens || []).forEach(t => (tokens[t.index] = t.name));
  const out = {};
  (meta.universe || []).forEach(u => (out['@' + u.index] = tokens[u.tokens[0]] || u.name));
  return out;
}

/** "xyz:NBIS" (a builder-deployed market) → "NBIS (xyz)", as Hyperliquid's own export writes it. */
function perpCoin_(coin, spot) {
  if (coin.charAt(0) === '@') return (spot && spot[coin]) || coin;
  const m = coin.match(/^([a-z0-9]+):(.+)$/i);
  return m ? m[2] + ' (' + m[1] + ')' : coin;
}

/** New fills and funding since the newest saved. Returns { added, address }. */
function syncPerps_() {
  const address = perpAddress_();
  if (!address) return { added: 0, address: '' };
  // Once: fills saved before closed PnL was stored after fees are read again (the API still has them all).
  if (!props_('perpNetV1', false)) {
    clearTable_('perp_fills');
    setProps_('perpNetV1', true);
  }
  const maxOf_ = arr => arr.reduce((a, b) => (b > a ? b : a), 0);
  const saved = readColumn_('perp_fills', 'time').map(Number);
  let start = saved.length ? maxOf_(saved) : 0;
  let spot = null;
  let added = 0;
  // 2,000 per page; 10,000 is all the API keeps, so 6 pages is plenty.
  for (let page = 0; page < 6; page++) {
    const fills = hlPost_({ type: 'userFillsByTime', user: address, startTime: start, aggregateByTime: false });
    if (!fills.length) break;
    if (!spot && fills.some(f => String(f.coin).charAt(0) === '@')) spot = spotNames_();
    const rows = fills
      // Prediction-market outcomes ("BTC above … ? - Yes", or "#…" ids) aren't positions.
      .filter(f => HL_DIRS.indexOf(f.dir) >= 0 && !/\?| - (Yes|No)$|^#/.test(String(f.coin)))
      .map(f => ({
        tid: f.tid,
        time: f.time,
        coin: perpCoin_(String(f.coin), spot),
        dir: f.dir,
        px: f.px,
        sz: f.sz,
        fee: f.fee,
        // The API's closed PnL is before the fill's fee; the export's (and the app's) is after.
        closed_pnl: Number(f.closedPnl) - Number(f.fee),
        start_position: f.startPosition,
        hash: f.hash,
      }));
    added += appendNew_('perp_fills', 'tid', rows);
    const last = maxOf_(fills.map(f => f.time));
    if (fills.length < 2000 || last <= start) break;
    start = last;
  }
  syncFunding_(address);
  setProps_('perpSyncedAt', Date.now());
  return { added: added, address: address };
}

/** Funding payments since the newest saved (500 per page). Part of what a position cost or earned. */
function syncFunding_(address) {
  const maxOf_ = arr => arr.reduce((a, b) => (b > a ? b : a), 0);
  const saved = readColumn_('perp_funding', 'time').map(Number);
  let start = saved.length ? maxOf_(saved) : 0;
  for (let page = 0; page < 40; page++) {
    const rows = hlPost_({ type: 'userFunding', user: address, startTime: start });
    if (!rows.length) break;
    appendNew_(
      'perp_funding',
      'key',
      rows.map(r => ({ key: r.hash + '|' + r.time + '|' + r.delta.coin, time: r.time, coin: perpCoin_(String(r.delta.coin), null), usdc: r.delta.usdc })),
    );
    const last = maxOf_(rows.map(r => r.time));
    if (rows.length < 500 || last <= start) break;
    start = last;
  }
}

/**
 * Open positions on every perp market (Hyperliquid's own and builder ones like xyz), with unrealized PnL, and the
 * account's value across them: { positions, equity }.
 */
function perpPositions_(address) {
  const dexes = [''].concat((hlPost_({ type: 'perpDexs' }) || []).filter(Boolean).map(d => d.name));
  const res = UrlFetchApp.fetchAll(
    dexes.map(dex => ({
      url: HL_API,
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(dex ? { type: 'clearinghouseState', user: address, dex: dex } : { type: 'clearinghouseState', user: address }),
      muteHttpExceptions: true,
    })),
  );
  const out = [];
  let equity = 0;
  res.forEach(r => {
    if (r.getResponseCode() !== 200) return;
    const st = JSON.parse(r.getContentText());
    equity += Number((st.marginSummary && st.marginSummary.accountValue) || 0);
    (st.assetPositions || []).forEach(a => {
      const p = a.position;
      if (!p || !Number(p.szi)) return;
      out.push({ coin: perpCoin_(String(p.coin), null), size: Number(p.szi), entry: Number(p.entryPx), unrealized: Number(p.unrealizedPnl) });
    });
  });
  // Spot balances (USDC and tokens) aren't in these: the spot account's USDC is added; tokens are left out.
  try {
    const spot = hlPost_({ type: 'spotClearinghouseState', user: address });
    (spot.balances || []).forEach(b => {
      if (b.coin === 'USDC') equity += Number(b.total) || 0;
    });
  } catch (e) {
    console.log('Hyperliquid spot balance failed: ' + e);
  }
  return { positions: out, equity: equity };
}

/** From the hourly run: a sync when the last one is a few hours old. Never stops the Gmail sync. */
function scheduledPerpSync_() {
  try {
    if (Date.now() - Number(props_('perpSyncedAt', 0)) >= HL_EVERY_MS) syncPerps_();
  } catch (e) {
    console.log('Hyperliquid sync failed: ' + e);
  }
}

/** Everything the Perps tab shows: fills, your notes, the address state and the last sync. */
function perpState_() {
  const notes = {};
  readTable_('perp_notes').forEach(r => {
    notes[r.trade_id] = { setup: r.setup || '', mistakes: r.mistakes || '', rating: r.rating || 0, note: r.note || '', followed: r.followed || '', skipped: r.skipped === '1' };
  });
  const address = perpAddress_();
  let positions = [];
  let equity = null;
  try {
    if (address) {
      const p = perpPositions_(address);
      positions = p.positions;
      equity = p.equity;
    }
  } catch (e) {
    console.log('Hyperliquid positions failed: ' + e);
  }
  return {
    address: address,
    syncedAt: Number(props_('perpSyncedAt', 0)) || null,
    funding: readTable_('perp_funding').map(r => ({ time: r.time, coin: r.coin, usdc: r.usdc })),
    positions: positions,
    equity: equity,
    fills: readTable_('perp_fills').map(r => ({
      tid: r.tid, time: r.time, coin: r.coin, dir: r.dir, px: r.px, sz: r.sz, fee: r.fee, pnl: r.closed_pnl,
    })),
    notes: notes,
  };
}

/** Old trades you won't review one by one: marked reviewed with nothing written (those with a review keep it). */
function skipPerpNotes_(p) {
  const at = new Date().toISOString();
  return appendNew_('perp_notes', 'trade_id', (p.ids || []).map(id => ({ trade_id: id, updated_at: at, skipped: '1' })));
}

function setPerpNote_(p) {
  const n = p.note;
  if (!n || (!n.setup && !n.mistakes && !n.rating && !n.note && !n.followed)) deleteRow_('perp_notes', 'trade_id', p.tradeId);
  else
    upsertRow_('perp_notes', 'trade_id', {
      trade_id: p.tradeId, setup: n.setup || '', mistakes: n.mistakes || '', rating: n.rating || '', note: n.note || '', updated_at: new Date().toISOString(),
      followed: n.followed || '',
    });
  return true;
}

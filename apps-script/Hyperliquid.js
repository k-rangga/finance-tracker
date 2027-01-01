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

/** Inverse of perpCoin_ for Hyperliquid API queries ("NBIS (xyz)" -> "xyz:NBIS"; returns '' for spot/outcome ids). */
function rawPerpCoin_(displayCoin) {
  const c = String(displayCoin || '').trim();
  if (!c || c.charAt(0) === '@' || c.charAt(0) === '#' || c.indexOf('/') >= 0 || /\?| - (Yes|No)$/.test(c)) return '';
  const m = c.match(/^(.+?)\s+\(([a-z0-9]+)\)$/i);
  return m ? m[2] + ':' + m[1] : c;
}

const HL_SIGN = {
  'Open Long': 1, 'Close Short': 1, 'Short > Long': 1, Buy: 1,
  'Market Order Liquidation: Close Short': 1, 'Open Long (Price Improved)': 1,
  'Open Short': -1, 'Close Long': -1, 'Long > Short': -1, Sell: -1,
  'Market Order Liquidation: Close Long': -1,
};

function perpMeta_() {
  return props_('perpMeta', {});
}

function savePerpMeta_(meta) {
  setProps_('perpMeta', meta);
}

/** Reconstructs trade time windows and entry prices from saved fills so historical trigger orders can match. */
function buildPerpWindows_(fills) {
  const sorted = fills
    .filter(f => HL_SIGN[f.dir] && !/\?| - (Yes|No)$|^#/.test(String(f.coin || '')))
    .sort((a, b) => Number(a.time) - Number(b.time) || Number(a.tid) - Number(b.tid));
  const pos = {};
  const open = {};
  const out = [];
  const start = (f, side) => ({
    id: String(f.tid), coin: String(f.coin), side: side, openedMs: Number(f.time), closedMs: null,
    inQty: 0, inCost: 0, entry: 0,
  });
  for (let i = 0; i < sorted.length; i++) {
    const f = sorted[i];
    const c = String(f.coin);
    const prev = pos[c] || 0;
    const d = HL_SIGN[f.dir] * Number(f.sz);
    const next = Math.abs(prev + d) < 1e-9 ? 0 : prev + d;
    if (!open[c]) open[c] = start(f, d > 0 ? 'Long' : 'Short');
    const tr = open[c];
    if (prev !== 0 && prev * next < 0) {
      const part = Math.abs(prev);
      tr.closedMs = Number(f.time);
      tr.entry = tr.inQty ? tr.inCost / tr.inQty : Number(f.px);
      out.push(tr);
      const rest = Math.abs(next);
      const nt = start(f, next > 0 ? 'Long' : 'Short');
      nt.inQty = rest;
      nt.inCost = rest * Number(f.px);
      nt.entry = Number(f.px);
      open[c] = nt;
    } else {
      const into = prev === 0 || prev * d > 0;
      if (into) {
        tr.inQty += Number(f.sz);
        tr.inCost += Number(f.sz) * Number(f.px);
        tr.entry = tr.inQty ? tr.inCost / tr.inQty : Number(f.px);
      }
      if (next === 0) {
        tr.closedMs = Number(f.time);
        out.push(tr);
        delete open[c];
      }
    }
    pos[c] = next;
  }
  Object.keys(open).forEach(k => out.push(open[k]));
  return out;
}

/** Returns true if an auto-detected trigger price lies on the losing side of entry within a 35% sanity cap. */
function isValidAutoSl_(sl, entryPx, side) {
  if (!(sl > 0) || !(entryPx > 0)) return false;
  const isStopSide = side === 'Long' ? sl < entryPx : sl > entryPx;
  if (!isStopSide) return false;
  return Math.abs(sl - entryPx) / entryPx <= 0.35;
}

/** Returns true if an auto-detected take-profit price lies on the winning side of entry. */
function isValidAutoTp_(tp, entryPx, side) {
  if (!(tp > 0) || !(entryPx > 0)) return false;
  return side === 'Long' ? tp > entryPx : tp < entryPx;
}

/** Classifies trigger/SL/TP orders for one coin against an entry price and side. */
function classifyTriggers_(orders, entryPx, side) {
  let sl = null;
  let tp = null;
  let stopSet = false;
  let targetSet = false;
  const pickSl = pxVal => {
    if (!(pxVal > 0)) return;
    if (sl == null || (entryPx > 0 && Math.abs(pxVal - entryPx) < Math.abs(sl - entryPx))) {
      sl = pxVal;
    }
  };
  for (let i = 0; i < orders.length; i++) {
    const raw = orders[i];
    const o = raw && raw.order ? raw.order : raw;
    if (!o) continue;
    const type = String(o.orderType || '');
    const isTrig = !!o.isTrigger || /stop|take profit/i.test(type);
    const trigPx = Number(o.triggerPx || 0);
    if (!isTrig && !/stop|take profit/i.test(type)) continue;
    const pxVal = trigPx > 0 ? trigPx : Number(o.limitPx || 0);
    const isStopSide = entryPx > 0 && pxVal > 0 ? (side === 'Long' ? pxVal < entryPx : pxVal > entryPx) : false;
    const isTpSide = entryPx > 0 && pxVal > 0 ? (side === 'Long' ? pxVal > entryPx : pxVal < entryPx) : false;
    const withinCap = entryPx > 0 && pxVal > 0 ? Math.abs(pxVal - entryPx) / entryPx <= 0.35 : false;

    if (/stop/i.test(type)) {
      if (entryPx > 0) {
        if (pxVal > 0 && isStopSide && withinCap) {
          stopSet = true;
          pickSl(pxVal);
        }
      } else {
        stopSet = true;
        if (pxVal > 0 && sl == null) sl = pxVal;
      }
    } else if (/take profit/i.test(type)) {
      if (entryPx > 0) {
        if (pxVal <= 0 || isTpSide) {
          targetSet = true;
          if (pxVal > 0 && tp == null) tp = pxVal;
        }
      } else {
        targetSet = true;
        if (pxVal > 0 && tp == null) tp = pxVal;
      }
    } else if (pxVal > 0 && entryPx > 0) {
      if (isStopSide && withinCap) {
        stopSet = true;
        pickSl(pxVal);
      } else if (isTpSide) {
        targetSet = true;
        if (tp == null) tp = pxVal;
      }
    }
    // Check nested bracket children (e.g. normal TP/SL attached to an order).
    const kids = o.children || (raw && raw.children) || [];
    if (kids && kids.length) {
      const sub = classifyTriggers_(kids, entryPx, side);
      if (sub.stopSet) stopSet = true;
      if (sub.targetSet) targetSet = true;
      if (sub.sl != null) pickSl(sub.sl);
      if (tp == null && sub.tp != null) tp = sub.tp;
    }
  }
  return { sl: sl, tp: tp, stopSet: stopSet, targetSet: targetSet };
}

function perpOpenTriggers_(address, positions) {
  const out = {};
  const open = hlPost_({ type: 'frontendOpenOrders', user: address }) || [];
  const posByCoin = {};
  (positions || []).forEach(p => {
    posByCoin[p.coin] = { entry: Number(p.entry || 0), side: Number(p.size) >= 0 ? 'Long' : 'Short' };
  });
  const byCoin = {};
  for (let i = 0; i < open.length; i++) {
    const o = open[i];
    const c = perpCoin_(String(o.coin || ''), null);
    if (!byCoin[c]) byCoin[c] = [];
    byCoin[c].push(o);
  }
  Object.keys(byCoin).forEach(c => {
    const info = posByCoin[c] || { entry: 0, side: 'Long' };
    const res = classifyTriggers_(byCoin[c], info.entry, info.side);
    if (res.stopSet || res.targetSet) out[c] = res;
  });
  return out;
}

/** Matches historical & open trigger orders against synced trades to auto-populate Stop Loss, Stop set, and Target set. */
function syncPerpOrdersMeta_(address) {
  const fills = readTable_('perp_fills');
  if (!fills.length) return;
  const windows = buildPerpWindows_(fills);
  if (!windows.length) return;
  const openOrders = hlPost_({ type: 'frontendOpenOrders', user: address }) || [];
  const histOrders = hlPost_({ type: 'historicalOrders', user: address }) || [];

  const openByCoin = {};
  for (let i = 0; i < openOrders.length; i++) {
    const item = openOrders[i];
    const o = item && item.order ? item.order : item;
    if (!o) continue;
    const status = String(item.status || 'open');
    if (status === 'rejected' || status === 'marginCanceled' || status === 'reduceOnlyRejected') continue;
    const coin = perpCoin_(String(o.coin || ''), null);
    if (!openByCoin[coin]) openByCoin[coin] = [];
    openByCoin[coin].push(item);
  }

  const histByCoin = {};
  let minHistTs = Infinity;
  for (let i = 0; i < histOrders.length; i++) {
    const item = histOrders[i];
    const o = item && item.order ? item.order : item;
    if (!o) continue;
    const status = String(item.status || 'open');
    if (status === 'rejected' || status === 'marginCanceled' || status === 'reduceOnlyRejected') continue;
    const ts = Number(o.timestamp || item.statusTimestamp || 0);
    if (!(ts > 0)) continue;
    if (ts < minHistTs) minHistTs = ts;
    const coin = perpCoin_(String(o.coin || ''), null);
    if (!histByCoin[coin]) histByCoin[coin] = [];
    histByCoin[coin].push({ item: item, ts: ts });
  }

  const meta = perpMeta_();
  let changed = false;
  for (let i = 0; i < windows.length; i++) {
    const w = windows[i];
    const from = w.openedMs - 30000;
    const histList = histByCoin[w.coin] || [];
    const matched = [];
    if (w.closedMs == null) {
      const openList = openByCoin[w.coin] || [];
      for (let j = 0; j < openList.length; j++) matched.push(openList[j]);
      for (let j = 0; j < histList.length; j++) {
        if (histList[j].ts >= from) matched.push(histList[j].item);
      }
    } else {
      const to = w.closedMs + 5000;
      for (let j = 0; j < histList.length; j++) {
        const x = histList[j];
        if (x.ts >= from && x.ts <= to) matched.push(x.item);
      }
    }

    const res = matched.length
      ? classifyTriggers_(matched, w.entry, w.side)
      : { sl: null, tp: null, stopSet: false, targetSet: false };
    const cur = meta[w.id] || {};
    const next = Object.assign({}, cur);

    if (cur.autoSl != null && !isValidAutoSl_(Number(cur.autoSl), w.entry, w.side)) {
      delete next.autoSl;
      if (!res.stopSet) delete next.autoStopSet;
    }
    if (cur.autoTp != null && !isValidAutoTp_(Number(cur.autoTp), w.entry, w.side)) {
      delete next.autoTp;
      if (!res.targetSet) delete next.autoTargetSet;
    }

    const covered = w.closedMs == null || (minHistTs < Infinity && w.openedMs >= minHistTs);
    if (covered) {
      if (res.sl != null) next.autoSl = res.sl;
      else delete next.autoSl;
      if (res.tp != null && isValidAutoTp_(Number(res.tp), w.entry, w.side)) next.autoTp = res.tp;
      else delete next.autoTp;
      if (res.stopSet) next.autoStopSet = true;
      else delete next.autoStopSet;
      if (res.targetSet) next.autoTargetSet = true;
      else delete next.autoTargetSet;
    } else {
      if (res.sl != null) next.autoSl = res.sl;
      if (res.tp != null && isValidAutoTp_(Number(res.tp), w.entry, w.side)) next.autoTp = res.tp;
      if (res.stopSet) next.autoStopSet = true;
      if (res.targetSet) next.autoTargetSet = true;
    }

    if (Object.keys(next).length === 0) {
      if (Object.prototype.hasOwnProperty.call(meta, w.id)) {
        delete meta[w.id];
        changed = true;
      }
    } else if (JSON.stringify(cur) !== JSON.stringify(next)) {
      meta[w.id] = next;
      changed = true;
    }
  }
  if (changed) savePerpMeta_(meta);
}

/** Computes net USDC cash flows and timestamped deposit/withdrawal/transfer events from Hyperliquid ledger updates. */
function syncPerpLedger_(address) {
  let start = 0;
  let net = 0;
  let count = 0;
  const flows = [];
  const seen = {};
  const me = address.toLowerCase();
  const STABLES = { USDC: true, USDH: true, USDE: true, USDT0: true };
  for (let page = 0; page < 10; page++) {
    const rows = hlPost_({ type: 'userNonFundingLedgerUpdates', user: address, startTime: start }) || [];
    if (!rows.length) break;
    let maxT = start;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const t = Number(r && r.time);
      if (t > maxT) maxT = t;
      const d = r && r.delta;
      if (!d) continue;
      const key = (r.hash || '') + '|' + t + '|' + (d.type || '') + '|' + (d.usdc || d.amount || d.netWithdrawnUsd || '');
      if (seen[key]) continue;
      seen[key] = true;
      count++;
      let delta = 0;
      const toMe = String(d.destination || '').toLowerCase() === me;
      const fromMe = String(d.user || '').toLowerCase() === me;
      if (d.type === 'deposit') {
        delta = Number(d.usdc || 0);
      } else if (d.type === 'withdraw') {
        delta = -Number(d.usdc || 0);
      } else if (d.type === 'subAccountTransfer' || d.type === 'internalTransfer') {
        if (!(toMe && fromMe)) {
          const amt = Number(d.usdc || 0);
          if (toMe) delta = amt;
          else if (fromMe) delta = -(amt + Number(d.fee || 0));
        }
      } else if (d.type === 'spotTransfer' && STABLES[String(d.token || '').toUpperCase()]) {
        if (!(toMe && fromMe)) {
          const amt = Number(d.amount || 0);
          if (toMe) delta = amt;
          else if (fromMe) delta = -amt;
        }
      } else if (d.type === 'sendAsset' && (!d.token || STABLES[String(d.token).toUpperCase()])) {
        if (!(toMe && fromMe)) {
          const amt = Number(d.amount || d.usdc || 0);
          if (toMe) delta = amt;
          else if (fromMe) delta = -amt;
        }
      } else if (d.type === 'vaultDeposit') {
        delta = -Number(d.usdc || 0);
      } else if (d.type === 'vaultWithdraw') {
        delta = Number(d.netWithdrawnUsd || d.usdc || 0);
      } else if (d.type === 'rewardsClaim') {
        delta = Number(d.amount || d.usdc || 0);
      }
      if (Math.abs(delta) >= 1e-6) {
        net += delta;
        flows.push({ t: t, a: Math.round(delta * 10000) / 10000 });
      }
    }
    if (rows.length < 500 || maxT <= start) break;
    start = maxT + 1;
  }
  flows.sort((a, b) => a.t - b.t);
  if (count > 0 || !props_('perpLedger', null)) {
    setProps_('perpLedger', { netDeposits: net, flows: flows, updatedAt: Date.now() });
  }
}

/** Incrementally fetches fills newer than the latest saved fill. */
function syncRecentFills_(address) {
  const maxOf_ = arr => arr.reduce((a, b) => (b > a ? b : a), 0);
  const saved = readColumn_('perp_fills', 'time').map(Number);
  let start = saved.length ? maxOf_(saved) : 0;
  let spot = null;
  let added = 0;
  // 2,000 per page; 10,000 is all the API keeps, so 6 pages is plenty.
  for (let page = 0; page < 6; page++) {
    const fills = hlPost_({ type: 'userFillsByTime', user: address, startTime: start, aggregateByTime: false });
    if (!fills || !fills.length) break;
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
  return added;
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
  const added = syncRecentFills_(address);
  syncFunding_(address);
  try { syncPerpOrdersMeta_(address); } catch (e) { console.log('Hyperliquid orders meta failed: ' + e); }
  try { syncPerpLedger_(address); } catch (e) { console.log('Hyperliquid ledger failed: ' + e); }
  try { syncPerpCoinLeverage_(address, []); } catch (e) { console.log('Hyperliquid coin leverage failed: ' + e); }
  setProps_('perpSyncedAt', Date.now());
  return { added: added, address: address };
}

/** Fetches and caches each traded coin's configured Hyperliquid leverage setting via activeAssetData. */
function syncPerpCoinLeverage_(address, positions) {
  const existing = props_('perpCoinLev', null);
  const map = existing && existing.map ? Object.assign({}, existing.map) : {};
  const recent = [];
  const seenCoin = {};

  if (positions && positions.length) {
    for (let i = 0; i < positions.length; i++) {
      const p = positions[i];
      if (!p || !p.coin) continue;
      if (p.leverage > 0) {
        map[p.coin] = { lev: Number(p.leverage), type: p.leverageType ? String(p.leverageType) : null };
      }
      if (!seenCoin[p.coin] && rawPerpCoin_(p.coin)) {
        seenCoin[p.coin] = true;
        recent.push(p.coin);
      }
    }
  }

  const fills = readTable_('perp_fills')
    .slice()
    .sort((a, b) => Number(b.time) - Number(a.time));
  for (let i = 0; i < fills.length && recent.length < 20; i++) {
    const coin = String(fills[i].coin || '');
    if (!coin || seenCoin[coin] || !rawPerpCoin_(coin)) continue;
    seenCoin[coin] = true;
    recent.push(coin);
  }

  const queries = recent.map(coin => ({ coin: coin, raw: rawPerpCoin_(coin) })).filter(q => !!q.raw);
  if (queries.length) {
    const res = UrlFetchApp.fetchAll(
      queries.map(q => ({
        url: HL_API,
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify({ type: 'activeAssetData', user: address, coin: q.raw }),
        muteHttpExceptions: true,
      })),
    );
    for (let i = 0; i < res.length; i++) {
      if (res[i].getResponseCode() !== 200) continue;
      try {
        const d = JSON.parse(res[i].getContentText());
        if (d && d.leverage && Number(d.leverage.value) > 0) {
          map[queries[i].coin] = {
            lev: Number(d.leverage.value),
            type: d.leverage.type ? String(d.leverage.type) : null,
          };
        }
      } catch (e) {
        console.log('Hyperliquid activeAssetData parse failed for ' + queries[i].coin + ': ' + e);
      }
    }
  }
  setProps_('perpCoinLev', { map: map, updatedAt: Date.now() });
  return map;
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
 * Open positions on every perp market (Hyperliquid's own and builder ones like xyz), with unrealized PnL, leverage,
 * margin, and liquidation price, plus non-double-counted total account equity across abstraction modes.
 */
function perpPositions_(address) {
  let abstraction = 'default';
  try {
    const ab = hlPost_({ type: 'userAbstraction', user: address });
    if (typeof ab === 'string' && ab) abstraction = ab;
  } catch (e) {
    console.log('Hyperliquid userAbstraction failed: ' + e);
  }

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
  let mainPerpEquity = 0;
  let builderPerpEquity = 0;
  let totalUnrealized = 0;
  let builderUnrealized = 0;
  res.forEach((r, idx) => {
    if (r.getResponseCode() !== 200) return;
    const isMain = dexes[idx] === '';
    const st = JSON.parse(r.getContentText());
    const acctVal = Number((st.marginSummary && st.marginSummary.accountValue) || 0);
    if (isMain) mainPerpEquity += acctVal;
    else builderPerpEquity += acctVal;
    (st.assetPositions || []).forEach(a => {
      const p = a.position;
      if (!p || !Number(p.szi)) return;
      const uPnl = Number(p.unrealizedPnl || 0);
      totalUnrealized += uPnl;
      if (!isMain) builderUnrealized += uPnl;
      const lev = p.leverage && p.leverage.value != null ? Number(p.leverage.value) : null;
      const levType = p.leverage && p.leverage.type ? String(p.leverage.type) : null;
      const marginUsed = p.marginUsed != null ? Number(p.marginUsed) : null;
      const liqPx = p.liquidationPx != null && Number(p.liquidationPx) > 0 ? Number(p.liquidationPx) : null;
      const posVal = p.positionValue != null ? Math.abs(Number(p.positionValue)) : null;
      const roe = p.returnOnEquity != null ? Number(p.returnOnEquity) * 100 : null;
      const markPx = posVal != null && Number(p.szi) ? posVal / Math.abs(Number(p.szi)) : null;
      out.push({
        coin: perpCoin_(String(p.coin), null),
        size: Number(p.szi),
        entry: Number(p.entryPx),
        unrealized: uPnl,
        leverage: lev,
        leverageType: levType,
        marginUsed: marginUsed,
        liquidationPx: liqPx,
        positionValue: posVal,
        roe: roe,
        markPx: markPx,
      });
    });
  });

  // Spot collateral balances: only sum USD-pegged stables to match cash equity.
  let spotStable = 0;
  const STABLES = { USDC: true, USDH: true, USDE: true, USDT0: true };
  try {
    const spot = hlPost_({ type: 'spotClearinghouseState', user: address });
    (spot.balances || []).forEach(b => {
      if (STABLES[String(b.coin || '').toUpperCase()]) spotStable += Number(b.total) || 0;
    });
  } catch (e) {
    console.log('Hyperliquid spot balance failed: ' + e);
  }

  let equity = 0;
  if (abstraction === 'unifiedAccount' || abstraction === 'portfolioMargin') {
    equity = mainPerpEquity > 0 ? mainPerpEquity + builderUnrealized : spotStable + totalUnrealized;
  } else if (abstraction === 'dexAbstraction') {
    equity = mainPerpEquity + builderUnrealized + spotStable;
  } else {
    equity = mainPerpEquity + builderPerpEquity + spotStable;
  }
  return { positions: out, equity: equity };
}

/** Snapshots live open-position leverage and margin into perpMeta so closed trades keep exact leverage after closing. */
function snapshotOpenLeverage_(positions) {
  if (!positions || !positions.length) return;
  const fills = readTable_('perp_fills');
  if (!fills.length) return;
  const windows = buildPerpWindows_(fills);
  const posByCoin = {};
  positions.forEach(p => {
    if (p && p.coin && p.leverage > 0) posByCoin[p.coin] = p;
  });
  if (!Object.keys(posByCoin).length) return;
  const meta = perpMeta_();
  let changed = false;
  for (let i = 0; i < windows.length; i++) {
    const w = windows[i];
    if (w.closedMs != null) continue;
    const pos = posByCoin[w.coin];
    if (!pos) continue;
    const cur = meta[w.id] || {};
    const next = Object.assign({}, cur);
    next.autoLev = Number(pos.leverage);
    if (pos.leverageType) next.autoLevType = String(pos.leverageType);
    if (pos.marginUsed != null && pos.marginUsed > 0) next.autoMargin = Number(pos.marginUsed);
    if (JSON.stringify(cur) !== JSON.stringify(next)) {
      meta[w.id] = next;
      changed = true;
    }
  }
  if (changed) savePerpMeta_(meta);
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
  const meta = perpMeta_();
  Object.keys(meta).forEach(id => {
    const m = meta[id];
    if (!m) return;
    const base = notes[id] || { setup: '', mistakes: '', rating: 0, note: '', followed: '' };
    notes[id] = Object.assign({}, base, m);
  });
  const address = perpAddress_();
  let positions = [];
  let equity = null;
  let openTriggers = {};
  try {
    if (address) {
      const p = perpPositions_(address);
      positions = p.positions;
      equity = p.equity;
      try {
        const savedOpen = buildPerpWindows_(readTable_('perp_fills')).filter(w => w.closedMs == null).map(w => w.coin).sort().join(',');
        const liveOpen = positions.map(pos => pos.coin).sort().join(',');
        if (savedOpen !== liveOpen) {
          const addedFills = syncRecentFills_(address);
          if (addedFills > 0) {
            try { syncFunding_(address); } catch (ef) { console.log('Hyperliquid funding catch-up failed: ' + ef); }
          }
        }
      } catch (efill) {
        console.log('Hyperliquid recent fills catch-up failed: ' + efill);
      }
      try {
        snapshotOpenLeverage_(positions);
      } catch (e1) {
        console.log('Hyperliquid leverage snapshot failed: ' + e1);
      }
      try {
        openTriggers = perpOpenTriggers_(address, positions);
      } catch (e2) {
        console.log('Hyperliquid open triggers failed: ' + e2);
      }
    }
  } catch (e) {
    console.log('Hyperliquid positions failed: ' + e);
  }
  // Re-read meta after snapshotOpenLeverage_ so newly snapshotted leverage is returned immediately.
  const freshMeta = perpMeta_();
  Object.keys(freshMeta).forEach(id => {
    const m = freshMeta[id];
    if (!m) return;
    const base = notes[id] || { setup: '', mistakes: '', rating: 0, note: '', followed: '' };
    notes[id] = Object.assign({}, base, m);
  });
  let ledger = props_('perpLedger', null);
  if (address && (!ledger || !Array.isArray(ledger.flows) || Date.now() - Number(ledger.updatedAt || 0) > 2 * 60 * 1000)) {
    try {
      syncPerpLedger_(address);
      ledger = props_('perpLedger', null);
    } catch (el) {
      console.log('Hyperliquid ledger refresh failed: ' + el);
    }
  }
  let coinLevCache = props_('perpCoinLev', null);
  if (address && (!coinLevCache || !coinLevCache.map || Date.now() - Number(coinLevCache.updatedAt || 0) > 10 * 60 * 1000)) {
    try {
      syncPerpCoinLeverage_(address, positions);
      coinLevCache = props_('perpCoinLev', null);
    } catch (ec) {
      console.log('Hyperliquid coin leverage refresh failed: ' + ec);
    }
  }
  const coinLevMap = coinLevCache && coinLevCache.map ? Object.assign({}, coinLevCache.map) : {};
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i];
    if (p && p.coin && p.leverage > 0) {
      coinLevMap[p.coin] = { lev: Number(p.leverage), type: p.leverageType ? String(p.leverageType) : null };
    }
  }
  return {
    address: address,
    syncedAt: Number(props_('perpSyncedAt', 0)) || null,
    funding: readTable_('perp_funding').map(r => ({ time: r.time, coin: r.coin, usdc: r.usdc })),
    positions: positions,
    equity: equity,
    netDeposits: ledger && ledger.netDeposits != null ? Number(ledger.netDeposits) : null,
    flows: ledger && Array.isArray(ledger.flows) ? ledger.flows : [],
    coinLeverage: coinLevMap,
    openTriggers: openTriggers,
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

  // Save recap fields (tf, sl, riskPct, stopSet, targetSet, chartUrl) in props without requiring new SQL columns.
  const meta = perpMeta_();
  const prev = meta[p.tradeId] || {};
  const next = {};
  if (prev.autoSl != null) next.autoSl = prev.autoSl;
  if (prev.autoTp != null) next.autoTp = prev.autoTp;
  if (prev.autoStopSet) next.autoStopSet = true;
  if (prev.autoTargetSet) next.autoTargetSet = true;
  if (prev.autoLev != null) next.autoLev = prev.autoLev;
  if (prev.autoLevType) next.autoLevType = prev.autoLevType;
  if (prev.autoMargin != null) next.autoMargin = prev.autoMargin;
  if (n) {
    if (n.tf) next.tf = String(n.tf);
    if (n.sl != null && Number(n.sl) > 0) next.sl = Number(n.sl);
    if (n.tp != null && Number(n.tp) > 0) next.tp = Number(n.tp);
    if (n.lev != null && Number(n.lev) > 0) next.lev = Number(n.lev);
    if (n.riskPct != null && Number(n.riskPct) > 0) next.riskPct = Number(n.riskPct);
    if (n.stopSet != null) next.stopSet = !!n.stopSet;
    if (n.targetSet != null) next.targetSet = !!n.targetSet;
    if (n.chartUrl && String(n.chartUrl).trim()) next.chartUrl = String(n.chartUrl).trim();
  }
  if (Object.keys(next).length) meta[p.tradeId] = next;
  else delete meta[p.tradeId];
  savePerpMeta_(meta);
  return true;
}

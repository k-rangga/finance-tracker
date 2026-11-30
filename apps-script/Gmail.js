/**
 * Gmail receipt import. Reads (never changes) one label chosen in the app.
 * Status lives in the `gmail` script property: { label, lastSyncedAt, lastStatus, lastCount, rangeSince }.
 * `rangeSince` is set while a "Sync last 2 months" scan is still being read, so continuations keep its window.
 */

const FIRST_SYNC_DAYS = 62; // first import covers this pay cycle and the previous one
const RANGE_SYNC_DAYS = 62; // "Sync last 2 months"
const OVERLAP_DAYS = 2;
/** Special label value meaning "scan bank & receipt emails directly via Gmail search — no label required". */
const AUTO_LABEL = '__auto__';
/** Read-only Gmail search matching Indonesian banks, e-wallets, ride apps, marketplaces, brokers, and receipt subjects. */
const SMART_RECEIPT_QUERY =
  '(from:(bca.co.id OR klikbca.com OR blubybcadigital.id OR bankmandiri.co.id OR superbank.id OR jago.com OR seabank.co.id OR bni.co.id OR bri.co.id OR cimbniaga.co.id OR permatabank.com OR jenius.com OR ocbc.id OR danamon.co.id OR grab.com OR gojek.com OR gopay.co.id OR ovo.id OR dana.id OR flip.id OR tokopedia.com OR shopee.co.id OR blibli.com OR traveloka.com OR tiket.com OR pluang.com OR bibit.id OR ajaib.co.id OR stockbit.com) OR subject:("Internet Transaction Journal" OR "Credit Card Transaction" OR "Transaksi Berhasil" OR "Bukti Transaksi" OR "E-Receipt" OR "Incoming Transaction" OR "Transaction with blu" OR "blu Transaction")) -category:promotions -category:social -subject:(promo OR promosi OR cashback OR diskon OR discount OR voucher OR kupon OR coupon OR newsletter OR webinar OR "special offer" OR "flash sale" OR "gratis ongkir")';
/** Automatic sync hours, Asia/Jakarta (TZ): every 2 hours (00:00, 02:00, …, 22:00). The trigger fires hourly; other hours do nothing. */
const SYNC_HOURS = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22];

function gmailState_() {
  return props_('gmail', {});
}

function gmailStatus_() {
  const g = gmailState_();
  return {
    google_email: Session.getEffectiveUser().getEmail(),
    label_name: g.label || null,
    last_synced_at: g.lastSyncedAt || null,
    last_sync_status: g.lastStatus || null,
    last_sync_count: g.lastCount == null ? null : g.lastCount,
    last_sync_log: g.lastLog || null,
    paused: !!g.paused,
  };
}

function listLabels_() {
  return GmailApp.getUserLabels()
    .map(l => l.getName())
    .sort((a, b) => a.localeCompare(b));
}

function cleanSender_(from) {
  const raw = String(from || '').trim();
  const angle = raw.match(/^"?([^"<]+)"?\s*<([^>]+)>/);
  if (angle) return angle[1].trim() || angle[2].trim();
  return raw.replace(/[<>]/g, '').trim();
}

/** Fast dry-run count + metadata-only sample headers (up to 4 newest, never reading email bodies) for preview. */
function previewGmail_(name) {
  const target = name || AUTO_LABEL;
  const token = canFetch_() ? ScriptApp.getOAuthToken() : null;
  const labelId = target === AUTO_LABEL ? null : labelIdByName_(token, target);
  const since = Math.floor((Date.now() - FIRST_SYNC_DAYS * 864e5) / 1000);
  const ids = listMessageIds_(token, labelId, since);
  const samples = [];
  const sampleIds = ids.slice(0, 4);
  if (sampleIds.length) {
    try {
      const msgs = token
        ? UrlFetchApp.fetchAll(
            sampleIds.map(id => ({
              url: GMAIL_API + 'messages/' + id + '?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date',
              headers: { Authorization: 'Bearer ' + token },
              muteHttpExceptions: true,
            })),
          )
            .filter(r => r.getResponseCode() === 200)
            .map(r => JSON.parse(r.getContentText()))
        : sampleIds.map(id =>
            Gmail.Users.Messages.get('me', id, { format: 'metadata', metadataHeaders: ['From', 'Subject', 'Date'] }),
          );
      msgs.forEach(m => {
        const headers = (m.payload && m.payload.headers) || [];
        const h = k => (headers.filter(x => String(x.name || '').toLowerCase() === k)[0] || {}).value || '';
        const subj = String(h('subject') || m.snippet || '').replace(/\s+/g, ' ').trim();
        const from = cleanSender_(h('from'));
        if (subj || from) samples.push({ from: from.slice(0, 50), subject: subj.slice(0, 90), date: h('date').slice(0, 16) });
      });
    } catch (e) {
      // Sample header fetch is best-effort; never fail preview count.
    }
  }
  return { count: ids.length, label: target, days: FIRST_SYNC_DAYS, samples: samples };
}

function setGmailPaused_(paused) {
  const g = gmailState_();
  setProps_('gmail', Object.assign({}, g, { paused: !!paused }));
  return gmailStatus_();
}

/** Choose a label (or Smart Receipt Scan '__auto__') and import its last 62 days right away. */
function chooseLabel_(name) {
  if (!name) throw new Error('Choose a Gmail label or Smart Receipt Scan first.');
  if (name !== AUTO_LABEL && !GmailApp.getUserLabelByName(name)) throw new Error('Gmail label "' + name + '" not found.');
  setProps_('gmail', { label: name, paused: false });
  return syncGmail_();
}

function disconnectGmail_() {
  setProps_('gmail', {});
  return true;
}

/** True for an hour (0–23, Jakarta time) when the automatic sync runs. */
function isSyncHour_(hour) {
  return SYNC_HOURS.indexOf(hour) >= 0;
}

/**
 * Hourly trigger target. Apps Script can't pin a trigger to exact hours, so this runs every hour
 * and only syncs at SYNC_HOURS, unless an import is already running or waiting to continue.
 */
function scheduledSync() {
  scheduledPerpSync_();
  const g = gmailState_();
  if (!g.label || g.paused) return;
  if (!isSyncHour_(Number(Utilities.formatDate(new Date(), TZ, 'H')))) return;
  const running = Number(PropertiesService.getScriptProperties().getProperty(RUN_FLAG) || 0);
  if (running && Date.now() - running < 6 * 60 * 1000) return;
  if (ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'continueSync')) return;
  syncGmail_();
}

/** Old daily trigger target: swap in the hourly trigger, then run as one. */
function dailySync() {
  ensureSyncTrigger_();
  scheduledSync();
}

/** Re-read the label's last 2 months; adds receipts not imported yet (and retries previously unparsed ones). */
function syncRange_() {
  return syncGmail_({ since: Date.now() - RANGE_SYNC_DAYS * 864e5, retrySkipped: true });
}

const FETCH_BATCH = 25; // Gmail API requests per round (parallel when allowed)
const TIME_BUDGET_MS = 270 * 1000; // stop well before Apps Script's 6-minute limit
// messages.get costs 5 quota units; Gmail caps units per user per minute. ~200 messages a minute
// stays well under it, and a "quota exceeded" answer pauses the run instead of failing it.
const MS_PER_MESSAGE = 300;
const CONTINUE_AFTER_MS = 2 * 60 * 1000;
const RUN_FLAG = 'gmailSyncRunning';

const isQuota_ = e => /quota|rate ?limit|user-rate|too many requests|429/i.test(String(e && e.message ? e.message : e));

/** Categorize a Gmail/network/OAuth failure for structured logging and UI badges. */
function classifySyncApiError_(e, stage) {
  const msg = String(e && e.message ? e.message : e).slice(0, 240);
  if (/google_not_connected|invalid_grant|unauthorized|unauthenticated|auth|permission|401|403/i.test(msg)) {
    return { code: 'auth_error', stage: 'auth', message: msg };
  }
  if (isQuota_(e)) {
    return { code: 'rate_limit', stage: stage || 'api', message: msg };
  }
  if (/label .*not found|choose a gmail label/i.test(msg)) {
    return { code: 'label_missing', stage: 'api', message: msg };
  }
  if (/failed:|timed? ?out|econn|enotfound|network|fetch|socket|gmail api 5\d\d|returned code 5\d\d|google 5\d\d/i.test(msg)) {
    return { code: 'network_error', stage: stage || 'api', message: msg };
  }
  return { code: 'api_error', stage: stage || 'api', message: msg };
}

/** Emit structured JSON sync logs to server/Apps Script logs without leaking email bodies. */
function logSync_(level, payload) {
  const line = '[gmail-sync] ' + JSON.stringify(payload);
  try {
    if (typeof console !== 'undefined') {
      if (level === 'error' && console.error) console.error(line);
      else if (level === 'warn' && console.warn) console.warn(line);
      else if (console.log) console.log(line);
    } else if (typeof Logger !== 'undefined' && Logger.log) {
      Logger.log(line);
    }
  } catch (_) {}
}

/**
 * Import receipts under the chosen label since the last sync, or since `opts.since` (ms) when given.
 * Returns { outcome, imported, skipped, duplicates, reversed, parseErrors, scanned, more, remaining, paused, busy, log }.
 * Distinguishes API connection failures, parsing errors, new imports, and successful syncs with no new data.
 */
function syncGmail_(opts) {
  const started = Date.now();
  const g = gmailState_();
  if (!g.label) throw new Error('Choose a Gmail label first.');

  // One sync at a time (a background continuation may be running).
  const running = Number(PropertiesService.getScriptProperties().getProperty(RUN_FLAG) || 0);
  if (running && Date.now() - running < 6 * 60 * 1000) return { busy: true, outcome: 'partial', imported: 0, skipped: 0, parseErrors: 0, scanned: 0, more: true };
  PropertiesService.getScriptProperties().setProperty(RUN_FLAG, String(started));

  let parsed = [];
  const parseErrors = [];
  let stage = 'auth';
  let matchedCount = 0;
  let done = 0;
  try {
    const token = canFetch_() ? ScriptApp.getOAuthToken() : null;
    stage = 'api';
    const labelId = g.label === AUTO_LABEL ? null : labelIdByName_(token, g.label);
    // An explicit window, or an unfinished one (continueSync), wins over "since the last sync".
    const range = (opts && opts.since) || (g.rangeSince ? new Date(g.rangeSince).getTime() : 0);
    const since = range || (g.lastSyncedAt ? new Date(g.lastSyncedAt).getTime() - OVERLAP_DAYS * 864e5 : Date.now() - FIRST_SYNC_DAYS * 864e5);

    const ids = listMessageIds_(token, labelId, Math.floor(since / 1000));
    matchedCount = ids.length;
    const retrySkipped = !!(opts && opts.retrySkipped);
    const have = {};
    readColumn_('transactions', 'id').forEach(id => (have[id] = true));
    if (retrySkipped) {
      readTable_('skipped').forEach(r => {
        const reason = String(r.reason || '');
        if (r.id && reason !== 'no amount' && reason.indexOf('parse error') !== 0) have[r.id] = true;
      });
    } else {
      readColumn_('skipped', 'id').forEach(id => (have[id] = true));
    }
    const todo = ids.filter(id => !have[id]);

    const ownerNames = ownerNames_();
    let paused = false;
    while (done < todo.length && Date.now() - started < TIME_BUDGET_MS) {
      const t0 = Date.now();
      const batch = todo.slice(done, done + FETCH_BATCH);
      let msgs;
      stage = 'fetch';
      try {
        msgs = fetchMessages_(token, batch);
      } catch (e) {
        if (!isQuota_(e)) throw e;
        paused = true; // Gmail asked us to slow down: keep what we have and continue later.
        break;
      }
      stage = 'parse';
      msgs.forEach(m => {
        const snippetText = String(m.text || '').slice(0, 20000);
        try {
          const p = parseReceipt({ subject: m.subject, from: m.from, text: snippetText, ownerNames: ownerNames });
          if (p) {
            parsed.push({ m: m, p: p });
            return;
          }
          const fwd = typeof unwrapForward_ === 'function' ? unwrapForward_({ subject: m.subject, from: m.from, text: snippetText }) : { subject: m.subject, text: snippetText };
          const promo = typeof isPromotional_ === 'function' && isPromotional_(fwd.subject, fwd.text);
          if (promo) {
            parsed.push({ m: m, p: null, skipReason: 'promotional' });
          } else {
            parseErrors.push({
              id: m.id,
              subject: String(m.subject || '(no subject)').slice(0, 120),
              from: cleanSender_(m.from).slice(0, 60),
              stage: 'parse',
              code: 'no_amount',
              message: 'No transaction amount detected in email',
            });
            parsed.push({ m: m, p: null, skipReason: 'no amount' });
          }
        } catch (parseErr) {
          const em = String(parseErr && parseErr.message ? parseErr.message : parseErr).slice(0, 160);
          parseErrors.push({
            id: m.id,
            subject: String(m.subject || '(no subject)').slice(0, 120),
            from: cleanSender_(m.from).slice(0, 60),
            stage: 'parse',
            code: 'exception',
            message: em,
          });
          parsed.push({ m: m, p: null, skipReason: 'parse error: ' + em.slice(0, 120) });
        }
      });
      done += batch.length;
      const wait = batch.length * MS_PER_MESSAGE - (Date.now() - t0);
      if (wait > 0 && done < todo.length) Utilities.sleep(wait);
    }

    stage = 'store';
    const r = storeParsed_(parsed);
    parsed = [];
    const more = done < todo.length;
    const outcome = more ? 'partial' : parseErrors.length > 0 ? 'parse_error' : r.imported > 0 ? 'ok' : 'no_new_data';
    const nowIso = new Date().toISOString();
    const syncLog = {
      at: nowIso,
      outcome: outcome,
      durationMs: Date.now() - started,
      matched: matchedCount,
      scanned: done,
      imported: r.imported,
      skipped: r.skipped,
      duplicates: r.duplicates,
      reversed: r.reversed,
      parseErrors: parseErrors.length,
      apiError: null,
      errors: parseErrors.slice(0, 5),
    };
    logSync_(outcome === 'parse_error' ? 'warn' : 'info', syncLog);
    // Only move the sync window forward once everything in it has been read.
    setProps_('gmail', {
      label: g.label,
      paused: !!g.paused,
      lastSyncedAt: more ? g.lastSyncedAt || null : nowIso,
      lastStatus: outcome,
      lastCount: ids.length,
      lastLog: syncLog,
      // Keep an unfinished window so the continuation reads the rest of it.
      rangeSince: more && range ? new Date(range).toISOString() : undefined,
    });
    if (more) scheduleContinue_();
    return {
      outcome: outcome,
      imported: r.imported,
      skipped: r.skipped,
      duplicates: r.duplicates,
      reversed: r.reversed,
      parseErrors: parseErrors.length,
      scanned: done,
      more: more,
      remaining: todo.length - done,
      paused: paused,
      log: syncLog,
    };
  } catch (e) {
    // Never lose emails already read in this run.
    let saved = { imported: 0, skipped: 0, duplicates: 0, reversed: 0 };
    if (parsed.length) saved = storeParsed_(parsed);
    const apiErr = classifySyncApiError_(e, stage === 'parse' || stage === 'store' ? 'api' : stage);
    const nowIso = new Date().toISOString();
    if (isQuota_(e)) {
      const rateLog = {
        at: nowIso,
        outcome: 'partial',
        durationMs: Date.now() - started,
        matched: matchedCount,
        scanned: done,
        imported: saved.imported,
        skipped: saved.skipped,
        duplicates: saved.duplicates,
        reversed: saved.reversed,
        parseErrors: parseErrors.length,
        apiError: apiErr,
        errors: [apiErr].concat(parseErrors.slice(0, 4)),
      };
      logSync_('warn', rateLog);
      setProps_('gmail', Object.assign({}, g, { lastStatus: 'partial', lastLog: rateLog }, opts && opts.since ? { rangeSince: new Date(opts.since).toISOString() } : {}));
      scheduleContinue_();
      return { outcome: 'partial', imported: saved.imported, skipped: saved.skipped, parseErrors: parseErrors.length, scanned: done, more: true, paused: true, log: rateLog };
    }
    const failLog = {
      at: nowIso,
      outcome: 'api_error',
      durationMs: Date.now() - started,
      matched: matchedCount,
      scanned: done,
      imported: saved.imported,
      skipped: saved.skipped,
      duplicates: saved.duplicates,
      reversed: saved.reversed,
      parseErrors: parseErrors.length,
      apiError: apiErr,
      errors: [apiErr].concat(parseErrors.slice(0, 4)),
    };
    logSync_('error', failLog);
    setProps_('gmail', Object.assign({}, g, { lastStatus: 'api_error', lastLog: failLog }));
    throw new Error(apiErr.message);
  } finally {
    PropertiesService.getScriptProperties().deleteProperty(RUN_FLAG);
  }
}

/** One-off trigger target: carry on an unfinished import. */
function continueSync() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'continueSync')
    .forEach(t => ScriptApp.deleteTrigger(t));
  if (gmailState_().label) syncGmail_();
}

function scheduleContinue_() {
  const pending = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'continueSync');
  if (!pending) ScriptApp.newTrigger('continueSync').timeBased().after(CONTINUE_AFTER_MS).create();
}

/** Receipts from the merchant beat card or bank alerts for the same purchase. */
const SOURCE_RANK = { 'Ride app email': 3, 'Marketplace email': 3, 'Billing email': 3, 'Bank email': 2, 'E-wallet email': 2, 'Card receipt': 1 };
const rank_ = s => SOURCE_RANK[s] || 2;

/**
 * Save parsed messages: one transaction per purchase (shared `ref` = same purchase, best source kept),
 * reversals remove the charge they cancel, and everything else is noted in `skipped` so it isn't read again.
 */
function storeParsed_(parsed) {
  const now = new Date().toISOString();
  const existing = readTable_('transactions');
  const byRef = {};
  existing.forEach(r => {
    if (r.ref) byRef[r.ref] = { id: r.id, source: r.source, account: r.account, stored: true };
  });
  const rows = {};
  const skipped = [];
  const replaced = [];
  const reversals = [];
  let duplicates = 0;
  parsed
    .slice()
    .sort((a, b) => Number(a.m.internalDate) - Number(b.m.internalDate))
    .forEach(x => {
      const m = x.m;
      const p = x.p;
      const skip = reason => skipped.push({ id: m.id, subject: m.subject.slice(0, 300), seen_at: now, reason: reason });
      if (!p) return skip(x.skipReason || 'no amount');
      if (p.kind === 'statement') return skip(['card statement', p.account, p.due || '', p.statementDate || '', p.amount || 0].join('|'));
      if (p.kind === 'reversal') {
        reversals.push(p.ref);
        return skip('reversal of ' + (p.ref || 'unknown charge'));
      }
      const row = {
        id: m.id,
        occurred_at: new Date(Number(m.internalDate)).toISOString(),
        title: p.title,
        category: p.category,
        amount: p.amount,
        currency: p.currency,
        source: p.source,
        sender: m.from.slice(0, 200),
        subject: m.subject.slice(0, 300),
        imported_at: now,
        ref: p.ref,
        // A failed transaction is kept (so a re-sync doesn't add it again) but marked: the app files it under removed.
        kind: p.status === 'failed' ? 'failed' : p.kind,
        account: p.account,
        to_account: p.to_account,
      };
      const prev = p.ref && byRef[p.ref];
      if (prev) {
        duplicates++;
        if (rank_(row.source) <= rank_(prev.source)) return skip('duplicate of ' + prev.id);
        // This email describes the purchase better (e.g. the Grab receipt after the card alert): swap it in,
        // on the card if the alert was a card charge, so it still counts on the card.
        if (prev.source === 'Card receipt' && prev.account) row.account = prev.account;
        if (prev.stored) replaced.push(prev.id);
        else delete rows[prev.id];
        skipped.push({ id: prev.id, subject: '', seen_at: now, reason: 'duplicate of ' + row.id });
      }
      if (p.ref) byRef[p.ref] = { id: row.id, source: row.source, account: row.account, stored: false };
      rows[row.id] = row;
    });

  // A reversal cancels the charge with the same reference, whether stored before or in this batch.
  let reversed = 0;
  reversals.filter(Boolean).forEach(ref => {
    const hit = byRef[ref];
    if (!hit) return;
    reversed++;
    if (hit.stored) replaced.push(hit.id);
    else delete rows[hit.id];
    skipped.push({ id: hit.id, subject: '', seen_at: now, reason: 'reversed' });
    delete byRef[ref];
  });

  if (replaced.length) deleteWhere_('transactions', 'id', replaced);
  const list = Object.keys(rows).map(k => rows[k]);
  const imported = appendNew_('transactions', 'id', list);
  if (list.length) deleteWhere_('skipped', 'id', list.map(r => r.id));
  appendNew_('skipped', 'id', skipped);
  // Card alerts and merchant receipts for the same purchase carry different codes, so refs don't catch them.
  const merged = mergeCardDuplicates_() + mergeTransferDuplicates_();
  return { imported: imported, skipped: skipped.length, duplicates: duplicates + merged, reversed: reversed };
}

// ---- card alert + merchant receipt for the same purchase ----

/** The merchant's receipt comes this long after the card alert (or a little before). */
const CARD_MATCH_AFTER_MS = 2 * 3600e3;
const CARD_MATCH_BEFORE_MS = 30 * 60e3;

/** A merchant receipt may show the price before the admin fee the bank charged on top (e.g. Tokopedia bills). */
const FEE_MAX_IDR = 10000;

/**
 * Pairs of { card, receipt } rows that describe one purchase: an alert from the card or bank ("Grab",
 * "Tokopedia") and the merchant's own receipt ("Tianlala – Oregon Square", "Tokopedia | Tagihan Listrik · …")
 * with the same amount (or the receipt up to an admin fee less), the receipt within the window around the
 * alert, and the alert's merchant named in the receipt. Nearest pairs win; each row pairs once.
 */
function pairCardDuplicates_(rows) {
  const at = r => new Date(r.occurred_at).getTime();
  const brand = r => (String(r.title).toLowerCase().match(/[a-z0-9]+/) || [''])[0];
  const cards = rows.filter(r => (r.source === 'Card receipt' || r.source === 'Bank email' || r.source === 'E-wallet email') && brand(r).length >= 3);
  // Card alerts only pair with purchases; a bank alert can also be a bill paid through the merchant (a card payment).
  const receipts = rows.filter(r => rank_(r.source) === 3);
  const pairs = [];
  cards.forEach(c => {
    const b = brand(c);
    receipts.forEach(r => {
      if (c.source === 'Card receipt' && (c.kind === 'transfer' || r.kind === 'transfer')) return;
      const dt = at(r) - at(c);
      if (dt < -CARD_MATCH_BEFORE_MS || dt > CARD_MATCH_AFTER_MS) return;
      const fee = Number(c.amount) - Number(r.amount);
      const feeOk = c.source === 'Bank email' && r.currency === 'IDR' && fee > 0 && fee <= FEE_MAX_IDR;
      if ((Math.abs(fee) > 0.005 && !feeOk) || r.currency !== c.currency) return;
      if ([r.sender, r.title, r.ref].join(' ').toLowerCase().indexOf(b) < 0) return;
      pairs.push({ card: c, receipt: r, gap: Math.abs(dt) });
    });
  });
  pairs.sort((x, y) => x.gap - y.gap);
  const used = {};
  return pairs.filter(p => {
    if (used[p.card.id] || used[p.receipt.id]) return false;
    used[p.card.id] = used[p.receipt.id] = true;
    return true;
  });
}

/**
 * Keep the merchant's receipt for each card + receipt pair, on the card's account (so it still counts on the
 * card), and drop the card alert. Your category fix, reimbursement link or share on the alert moves to the
 * receipt. Returns how many alerts were merged.
 */
function mergeCardDuplicates_() {
  const pairs = pairCardDuplicates_(readTable_('transactions'));
  pairs.forEach(p => {
    // The receipt keeps its detail, on the alert's account and at the amount that actually left (fee included).
    const fix = {};
    if (p.receipt.account !== p.card.account && p.receipt.kind !== 'transfer') fix.account = p.card.account;
    if (Number(p.receipt.amount) !== Number(p.card.amount)) fix.amount = p.card.amount;
    if (Object.keys(fix).length) upsertRow_('transactions', 'id', Object.assign({}, p.receipt, fix));
  });
  return dropDuplicates_(pairs.map(p => ({ keep: p.receipt, drop: p.card })));
}

/**
 * Drop each pair's `drop` row and keep `keep`. Your category fix (unless `keepCategory`), reimbursement link or
 * share or note on the dropped row moves to the kept one, and the dropped email is noted in `skipped` so it isn't imported again.
 */
function dropDuplicates_(pairs) {
  if (!pairs.length) return 0;
  const now = new Date().toISOString();
  const overrides = readTable_('overrides');
  const shares = readTable_('shares');
  const notes = readTable_('notes');
  const links = readTable_('links');
  const removed = readTable_('removed');
  const installments = readTable_('installments');
  const subs = readTable_('subs');
  const receipts = readTable_('receipts');
  const catGuesses = readTable_('cat_guesses');
  pairs.forEach(p => {
    const from = p.drop.id;
    const to = p.keep.id;
    const ov = overrides.filter(o => o.tx_id === from)[0];
    if (ov && !p.keepCategory && !overrides.some(o => o.tx_id === to)) upsertRow_('overrides', 'tx_id', { tx_id: to, category: ov.category, updated_at: now });
    const sh = shares.filter(x => x.tx_id === from)[0];
    if (sh && !shares.some(x => x.tx_id === to)) upsertRow_('shares', 'tx_id', { tx_id: to, ratio: sh.ratio, updated_at: now });
    const note = notes.filter(x => x.tx_id === from)[0];
    if (note && !notes.some(x => x.tx_id === to)) upsertRow_('notes', 'tx_id', { tx_id: to, note: note.note, updated_at: now });
    links.filter(l => l.expense_id === from).forEach(l => upsertRow_('links', 'income_id', { income_id: l.income_id, expense_id: to, updated_at: now }));
    links.filter(l => l.income_id === from).forEach(l => upsertRow_('links', 'income_id', { income_id: to, expense_id: l.expense_id, updated_at: now }));
    if (removed.some(x => x.tx_id === from) && !removed.some(x => x.tx_id === to)) upsertRow_('removed', 'tx_id', { tx_id: to, removed_at: now });
    const plan = installments.filter(x => x.tx_id === from)[0];
    if (plan && !installments.some(x => x.tx_id === to)) upsertRow_('installments', 'tx_id', Object.assign({}, plan, { tx_id: to, updated_at: now }));
    const sub = subs.filter(x => x.tx_id === from)[0];
    if (sub && !subs.some(x => x.tx_id === to)) upsertRow_('subs', 'tx_id', { tx_id: to, sub: sub.sub, updated_at: now });
    const rcpt = receipts.filter(x => x.tx_id === from)[0];
    if (rcpt && !receipts.some(x => x.tx_id === to)) upsertRow_('receipts', 'tx_id', Object.assign({}, rcpt, { tx_id: to }));
    const guess = catGuesses.filter(x => x.tx_id === from)[0];
    if (guess && !p.keepCategory && !catGuesses.some(x => x.tx_id === to)) upsertRow_('cat_guesses', 'tx_id', Object.assign({}, guess, { tx_id: to, updated_at: now }));
  });
  const gone = pairs.map(p => p.drop.id);
  deleteWhere_('transactions', 'id', gone);
  deleteWhere_('overrides', 'tx_id', gone);
  deleteWhere_('shares', 'tx_id', gone);
  deleteWhere_('notes', 'tx_id', gone);
  deleteWhere_('links', 'income_id', gone);
  deleteWhere_('removed', 'tx_id', gone);
  deleteWhere_('installments', 'tx_id', gone);
  deleteWhere_('subs', 'tx_id', gone);
  deleteWhere_('receipts', 'tx_id', gone);
  deleteWhere_('cat_guesses', 'tx_id', gone);
  appendNew_('skipped', 'id', pairs.map(p => ({ id: p.drop.id, subject: String(p.drop.subject || '').slice(0, 300), seen_at: now, reason: 'duplicate of ' + p.keep.id })));
  return pairs.length;
}

// ---- both sides of one move between your own accounts ----

/** Names/aliases the user configured in Settings (`name` + comma-separated `ownAccountNames`). */
function ownerNames_() {
  let s = null;
  try {
    if (typeof PropertiesService !== 'undefined' && typeof props_ === 'function') s = props_('settings', null);
  } catch (_) {}
  if (!s) return [];
  const out = [];
  if (s.name) out.push(String(s.name).trim());
  if (s.ownAccountNames) {
    String(s.ownAccountNames)
      .split(/[,;\n]+/)
      .map(x => x.trim())
      .filter(Boolean)
      .forEach(x => out.push(x));
  }
  return out;
}

/** The sending and receiving banks' emails for one transfer arrive this close together. */
const TRANSFER_MATCH_MS = 15 * 60e3;
/** A name with punctuation and spacing ignored: "KALAKA RANGGA, S" and "Kalaka Rangga S" match. */
const nameKey_ = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** Which bank/parser produced the email ("bca", "blu", or sender domain like "bankmandiri.co.id"): the two sides of a transfer come from different ones. */
function refSource_(r) {
  const prefix = String(r.ref || '').split(':')[0];
  if (prefix) return prefix;
  const dom = String(r.sender || '').toLowerCase().match(/@([a-z0-9.-]+)/);
  return dom ? dom[1] : '';
}

/** A card bill payment and the same money told again as a transfer arrive this close together. */
const CC_MATCH_MS = 10 * 60e3;

/**
 * Pairs of { keep, drop, markTransfer? } rows that are one transfer told twice:
 * - the bank it left and the bank it reached: same amount and matching/self name, minutes apart,
 *   from different banks/parsers (two BCA journals are two transfers, never merged); the earlier one is kept;
 * - an outgoing bank/e-wallet spend or transfer paired with an incoming bank/e-wallet credit of the exact same
 *   amount minutes apart from a different bank: auto-detected as one own-account move (kept row becomes Transfer);
 * - a card bill payment and a transfer of the same amount minutes apart (e.g. "Credit card payment" and a
 *   "Tokopedia" journal for paying the card): the card payment is kept, since it's what moves the card's bill.
 * A row counts as a transfer when it was imported as one or you moved it to Transfer (`cats`: your fixes).
 * Nearest pairs win; each row pairs once.
 */
function pairTransferDuplicates_(rows, cats, ownerNames) {
  const at = r => new Date(r.occurred_at).getTime();
  const catOf = r => (cats && cats[r.id]) || r.category;
  const isCc = r => catOf(r) === CC_PAYMENT;
  const isMove = r => r.kind === 'transfer' || catOf(r) === TRANSFER || isCc(r);
  const isBankEmail = r => r.source === 'Bank email' || r.source === 'E-wallet email';
  const owners = ownerNames || [];
  const xs = rows
    .filter(r => isMove(r) || isBankEmail(r))
    .sort((a, b) => at(a) - at(b));
  const pairs = [];
  xs.forEach((a, i) => {
    for (let j = i + 1; j < xs.length; j++) {
      const b = xs[j];
      const gap = at(b) - at(a);
      if (gap > Math.max(TRANSFER_MATCH_MS, CC_MATCH_MS)) break;
      if (Math.abs(Number(a.amount) - Number(b.amount)) > 0.005 || a.currency !== b.currency) continue;
      if (isCc(a) !== isCc(b)) {
        // Only pair a card payment with a transfer/move row (never an unrelated store purchase).
        if ((isMove(a) && isMove(b)) && gap <= CC_MATCH_MS) {
          pairs.push(Object.assign(isCc(a) ? { keep: a, drop: b } : { keep: b, drop: a }, { gap: gap, keepCategory: true }));
        }
        continue;
      }
      if (gap > TRANSFER_MATCH_MS || isCc(a)) continue;
      const srcA = refSource_(a);
      const srcB = refSource_(b);
      if (!srcA || !srcB || srcA === srcB) continue;

      if (isMove(a) && isMove(b)) {
        const na = nameKey_(a.title);
        const nb = nameKey_(b.title);
        const sameName = na.length >= 3 && na === nb;
        const fuzzySelf =
          (na.length >= 4 && isSelf_(a.title, [b.title].concat(owners))) ||
          (nb.length >= 4 && isSelf_(b.title, [a.title].concat(owners)));
        if (sameName || fuzzySelf) pairs.push({ keep: a, drop: b, gap: gap });
        continue;
      }

      // Opposing-side auto-detection: one bank sent it out (spend/transfer) and another bank received it (income/transfer)
      // within 15 minutes for the exact same amount → money moved between your own accounts.
      if (isBankEmail(a) && isBankEmail(b)) {
        const aOut = a.kind === 'spend' || isMove(a);
        const aIn = a.kind === 'income' || isMove(a);
        const bOut = b.kind === 'spend' || isMove(b);
        const bIn = b.kind === 'income' || isMove(b);
        const opposite = (a.kind === 'spend' && b.kind === 'income') || (a.kind === 'income' && b.kind === 'spend');
        const halfDetected =
          (isMove(a) && (b.kind === 'spend' || b.kind === 'income')) ||
          (isMove(b) && (a.kind === 'spend' || a.kind === 'income'));
        if (opposite || (halfDetected && ((aOut && bIn) || (aIn && bOut)))) {
          // Prefer keeping the row already marked as transfer if one of them is.
          const keep = isMove(b) && !isMove(a) ? b : a;
          const drop = keep === a ? b : a;
          pairs.push({ keep: keep, drop: drop, gap: gap, markTransfer: true });
        }
      }
    }
  });
  pairs.sort((x, y) => x.gap - y.gap);
  const used = {};
  return pairs.filter(p => {
    if (used[p.keep.id] || used[p.drop.id]) return false;
    used[p.keep.id] = used[p.drop.id] = true;
    return true;
  });
}

/** Merge transfers between your own accounts that were imported from both banks' emails. Returns how many. */
function mergeTransferDuplicates_() {
  const cats = {};
  readTable_('overrides').forEach(o => {
    cats[o.tx_id] = o.category;
  });
  const pairs = pairTransferDuplicates_(readTable_('transactions'), cats, ownerNames_());
  pairs.forEach(p => {
    if (p.markTransfer && (p.keep.kind !== 'transfer' || p.keep.category !== TRANSFER)) {
      upsertRow_('transactions', 'id', Object.assign({}, p.keep, { kind: 'transfer', category: TRANSFER }));
    }
  });
  return dropDuplicates_(pairs);
}

/**
 * Receipts that replaced a card alert by booking code before accounts were carried over lost the card.
 * The `skipped` log still says which receipt replaced which alert (alert subject blank, or a card subject),
 * so put those receipts back on the card. Repeat forwards of the same receipt keep their own subject and are left alone.
 */
function restoreCardAccounts_() {
  const fromCard = {};
  readTable_('skipped').forEach(k => {
    const m = String(k.reason || '').match(/^duplicate of (.+)$/);
    const subj = String(k.subject || '');
    if (m && (subj === '' || /credit card|kartu kredit/i.test(subj))) fromCard[m[1]] = subj;
  });
  let n = 0;
  readTable_('transactions').forEach(r => {
    if (!(r.id in fromCard) || rank_(r.source) !== 3 || r.kind === 'transfer' || /^CC /.test(r.account || '')) return;
    // A blank subject only ever comes from a swap, and only card alerts share a booking code with a receipt.
    if (fromCard[r.id] === '' && !/^grab:/.test(r.ref || '')) return;
    upsertRow_('transactions', 'id', Object.assign({}, r, { account: cardAccount_(fromCard[r.id] || 'BCA') }));
    n++;
  });
  return n;
}

/** Rebuild the transactions tab from Gmail with the current rules. Category fixes (overrides) are kept. */
function reimportGmail_() {
  const g = gmailState_();
  if (!g.label) throw new Error('Choose a Gmail label first.');
  clearTable_('transactions');
  clearTable_('skipped');
  setProps_('gmail', { label: g.label });
  return syncGmail_();
}

// ---- Gmail API ----
// With the script.external_request permission approved, messages are downloaded in parallel through
// UrlFetchApp (fast). Until then (token = null) the Gmail advanced service fetches them one by one,
// which only needs the gmail.readonly permission.

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me/';

/** True once the owner has approved script.external_request (UrlFetchApp). */
function canFetch_() {
  try {
    return ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL).getAuthorizationStatus() === ScriptApp.AuthorizationStatus.NOT_REQUIRED;
  } catch (e) {
    return false;
  }
}

/** Run once from the editor to approve the permission that makes imports fast. */
function authorize() {
  UrlFetchApp.fetch('https://www.google.com/generate_204', { muteHttpExceptions: true });
  Logger.log('Fast Gmail import is enabled.');
}

function gmailGet_(token, path) {
  const r = UrlFetchApp.fetch(GMAIL_API + path, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('Gmail API ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 200));
  return JSON.parse(r.getContentText());
}

function labelIdByName_(token, name) {
  const labels = token ? gmailGet_(token, 'labels').labels : Gmail.Users.Labels.list('me').labels;
  const l = (labels || []).filter(x => x.name === name)[0];
  if (!l) throw new Error('Gmail label "' + name + '" not found. Choose another label.');
  return l.id;
}

function listMessageIds_(token, labelId, afterEpoch) {
  const ids = [];
  let page = '';
  const q = labelId ? 'after:' + afterEpoch : 'after:' + afterEpoch + ' ' + SMART_RECEIPT_QUERY;
  do {
    const r = token
      ? gmailGet_(
          token,
          'messages?maxResults=500' +
            (labelId ? '&labelIds=' + encodeURIComponent(labelId) : '') +
            '&q=' +
            encodeURIComponent(q) +
            (page ? '&pageToken=' + page : ''),
        )
      : Gmail.Users.Messages.list('me', Object.assign({ q: q, maxResults: 500, pageToken: page || undefined }, labelId ? { labelIds: [labelId] } : {}));
    (r.messages || []).forEach(m => ids.push(m.id));
    page = r.nextPageToken || '';
  } while (page && ids.length < 5000);
  return ids;
}

/** Download messages: in parallel when allowed (rate-limited ones retried once), else one by one. */
function fetchMessages_(token, ids) {
  if (!token) return ids.map(id => toMessage_(Gmail.Users.Messages.get('me', id, { format: 'full' })));
  const req = id => ({ url: GMAIL_API + 'messages/' + id + '?format=full', headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  const out = [];
  let pending = ids;
  for (let attempt = 0; attempt < 2 && pending.length; attempt++) {
    if (attempt) Utilities.sleep(1500);
    const res = UrlFetchApp.fetchAll(pending.map(req));
    const retry = [];
    res.forEach((r, i) => {
      const code = r.getResponseCode();
      if (code === 200) out.push(toMessage_(JSON.parse(r.getContentText())));
      else if (code === 429 || code >= 500) retry.push(pending[i]);
      else if (code !== 404) throw new Error('Gmail API ' + code + ': ' + r.getContentText().slice(0, 200));
    });
    pending = retry;
  }
  if (pending.length) throw new Error('Gmail is rate-limiting requests. Try Sync now again in a minute.');
  return out;
}

function toMessage_(m) {
  const headers = (m.payload && m.payload.headers) || [];
  const header = n => (headers.filter(h => h.name.toLowerCase() === n)[0] || {}).value || '';
  const plain = [];
  const html = [];
  const walk = p => {
    if (!p) return;
    if (p.body && p.body.data) {
      if (p.mimeType === 'text/plain') plain.push(decode_(p.body.data));
      else if (p.mimeType === 'text/html') html.push(decode_(p.body.data));
    }
    (p.parts || []).forEach(walk);
  };
  walk(m.payload);
  const plainText = plain.join('\n').trim();
  const htmlText = html.length ? htmlToText_(html.join('\n')).trim() : '';
  const hasMoney = s => /(Rp\.?|IDR|USD|US\$|\$)\s{0,6}\d/i.test(s);
  const text = plainText && (hasMoney(plainText) || !htmlText) ? plainText : htmlText || plainText;
  return { id: m.id, internalDate: m.internalDate, subject: header('subject'), from: header('from'), text: text || m.snippet || '' };
}

/** Body data is a base64url string from the REST API and a byte array from the advanced service. */
function decode_(data) {
  const bytes = typeof data === 'string' ? Utilities.base64DecodeWebSafe(data) : data;
  return Utilities.newBlob(bytes).getDataAsString('UTF-8');
}

function htmlToText_(h) {
  return h
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(head|style|script|xml)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<img\b[^>]*icon-arrow[^>]*>/gi, '\n[icon-arrow]\n')
    .replace(/<br\s*\/?>|<\/(p|div|tr|td|th|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/(\d)\s+(,\d{1,2})(?!\d)/g, '$1$2')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
}

/** One hourly `scheduledSync` trigger (idempotent; runs on every page load). Replaces the old daily trigger. */
function ensureSyncTrigger_() {
  const triggers = ScriptApp.getProjectTriggers();
  triggers.filter(t => t.getHandlerFunction() === 'dailySync').forEach(t => ScriptApp.deleteTrigger(t));
  const hourly = triggers.filter(t => t.getHandlerFunction() === 'scheduledSync');
  hourly.slice(1).forEach(t => ScriptApp.deleteTrigger(t));
  if (!hourly.length) ScriptApp.newTrigger('scheduledSync').timeBased().everyHours(1).create();
}

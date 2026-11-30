// Run: npm test. Loads the Apps Script files into a sandbox (names and numbers below are made up).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const dir = new URL('..', import.meta.url).pathname;
const sheets = {};
const ctx = {
  console,
  Utilities: { base64DecodeWebSafe: d => Buffer.from(d, 'base64url'), newBlob: b => ({ getDataAsString: () => Buffer.from(b).toString('utf8') }) },
  // Minimal stand-ins for Sheets.js so storeParsed_ can run.
  readTable_: n => (sheets[n] || []).slice(),
  deleteWhere_: (n, k, vals) => (sheets[n] = (sheets[n] || []).filter(r => !vals.includes(r[k]))),
  upsertRow_: (n, k, obj) => {
    const list = sheets[n] || [];
    const i = list.findIndex(r => r[k] === obj[k]);
    sheets[n] = i >= 0 ? list.map((r, j) => (j === i ? obj : r)) : [...list, obj];
  },
  appendNew_: (n, k, objs) => {
    const have = new Set((sheets[n] || []).map(r => r[k]));
    const add = objs.filter(o => !have.has(o[k]));
    sheets[n] = [...(sheets[n] || []), ...add];
    return add.length;
  },
};
vm.createContext(ctx);
for (const f of ['Parse.js', 'Gmail.js', 'Code.js']) vm.runInContext(fs.readFileSync(dir + f, 'utf8'), ctx, { filename: f });
const parse = (subject, from, text) => vm.runInContext('parseReceipt', ctx)({ subject, from, text });

const fwd = (from, subject, body) => `________________________________\nFrom: ${from}\nSent: Thursday, October 15, 2026 10:47:50 AM\nTo: someone@outlook.com\nSubject: ${subject}\n\n${body}`;
const ME = 'Budi Santoso <budi@outlook.com>';

const cases = [
  [
    'BCA journal QRIS → merchant',
    parse('FW: Internet Transaction Journal', ME, fwd('BCA <bca@bca.co.id>', 'Internet Transaction Journal', 'Hello BUDI SANTOSO,\nTransaction Type : QRIS Payment\nPayment to : Pentol Pak Joko\nTotal Payment : IDR 15,000.00\nReference No. : ABC123')),
    { kind: 'spend', amount: 15000, title: 'Pentol Pak Joko', category: 'Dining', source: 'Bank email' },
  ],
  [
    'BCA journal Flazz top-up → Transport',
    parse('FW: Internet Transaction Journal', ME, fwd('BCA <bca@bca.co.id>', 'Internet Transaction Journal', 'Hello BUDI SANTOSO,\nTransaction Type : Flazz Top Up\nTop Up Amount : IDR 50,000.00\nReference No. : X1')),
    { kind: 'spend', amount: 50000, category: 'Transport', title: 'Flazz top-up' },
  ],
  [
    'BCA journal transfer to self → Transfer',
    parse('FW: Internet Transaction Journal', ME, fwd('BCA <bca@bca.co.id>', 'Internet Transaction Journal', 'Hello BUDI SANTOSO,\nTransaction Type : Transfer to BCA Account\nBeneficiary Name : BUDI SANTOSO\nTransfer Amount : IDR 500,000.00\nReference No. : T9')),
    { kind: 'transfer', amount: 500000, category: 'Transfer' },
  ],
  [
    'BCA card alert for Grab → ref from booking id',
    parse('FW: Credit Card Transaction Notification', ME, fwd('KartuKreditBCA@klikbca.com', 'Credit Card Transaction Notification', 'Terima kasih telah bertransaksi menggunakan Kartu Kredit BCA:\nMerchant / ATM : Grab* A-9P7SEJAWX6SSAV\nJenis Transaksi : E-COMMERCE\nPada Tanggal : 30-08-2026 08:23:16 WIB\nSejumlah : IDR 16.000')),
    { kind: 'spend', amount: 16000, title: 'Grab', source: 'Card receipt', account: 'CC BCA', ref: 'grab:A-9P7SEJAWX6SSAV:16000' },
  ],
  [
    'BCA card reversal',
    parse('FW: Credit Card Reversal/Void Transaction Notification', ME, fwd('KartuKreditBCA@klikbca.com', 'Credit Card Reversal/Void Transaction Notification', 'Kami informasikan adanya transaksi reversal/void:\nMerchant / ATM : Grab* A-9QXN92HGWH3BAV\nSejumlah : IDR 9.000')),
    { kind: 'reversal', amount: 9000, ref: 'grab:A-9QXN92HGWH3BAV:9000' },
  ],
  [
    'Grab ride receipt',
    parse('FW: Your Grab E-Receipt', ME, fwd('Grab <no-reply@grab.com>', 'Your Grab E-Receipt', 'Bike Standard\n[Grab]\nHope you enjoyed your ride!\nBooking ID: A-9P7SEJAWX6SSAV\nTotal Paid\nRp16.000\nBreakdown\nFare\n12.000')),
    { kind: 'spend', amount: 16000, title: 'Grab Bike Standard', category: 'Transport', source: 'Ride app email', ref: 'grab:A-9P7SEJAWX6SSAV:16000' },
  ],
  [
    'blu debit card at a shop → spend',
    parse('FW: Your Transaction with blu Was Successful', ME, fwd('blu <receipts@blubybcadigital.id>', 'Your Transaction with blu Was Successful', '[Blu]\nHi Budi,\nThank you for using blu for your transaction.\nTotal\nRp600.000,00\n\n[https://bcadigital.co.id/email_/bank_/1-BCADigital.jpg]\nBudi Santoso\nbluAccount\n[https://bcadigital.co.id/email_/icon-arrow-grey-1.png]\n[https://bcadigital.co.id/email_/bank_/default_bank.jpg]\nTUNAS TOYOTA BODYREPAIR\nbluDebit Card\nTransaction Type\nEDC Debit\nblu Ref. No.\n000000000105\n#teamblu')),
    { kind: 'spend', amount: 600000, title: 'Tunas Toyota Bodyrepair', category: 'Maintenance' },
  ],
  [
    'blu transfer to own Mandiri → Transfer',
    parse('FW: Your blu Transaction was Successful', ME, fwd('blu <receipts@blubybcadigital.id>', 'Your blu Transaction was Successful', 'Hi Budi,\nThank you for using blu for your transaction.\nAmount\nRp100.000,00\n\n[img]\nBudi Santoso, S\nbluAccount\n[https://bcadigital.co.id/email_/icon-arrow-grey-1.png]\n[mandiri]\nBUDI SANTOSOS\nMANDIRI\nTransaction Type\nBI-FAST\nblu Ref. No.\n1787 6331\n#teamblu')),
    { kind: 'transfer', amount: 100000, category: 'Transfer' },
  ],
  [
    'blu incoming from own other bank → Transfer',
    parse('FW: Incoming Transaction to Your blu 💸', ME, fwd('blu <receipts@blubybcadigital.id>', 'Incoming Transaction to Your blu 💸', "[Blu]\nHi Budi,\nThere's an incoming transaction to your bluAccount. Here are the details:\nTransfer Amount\nRp600.000,00\n\n[logo]\nBUDI SANTOSO S\nSUPERBANK\n[https://bcadigital.co.id/email_/icon-arrow-grey-1.png]\n[img]\nBudi Santoso, S\nbluAccount\n#teamblu")),
    { kind: 'transfer', amount: 600000, category: 'Transfer' },
  ],
  [
    'blu incoming from someone else → Income',
    parse('FW: Incoming Transaction to Your blu 💸', ME, fwd('blu <receipts@blubybcadigital.id>', 'Incoming Transaction to Your blu 💸', "Hi Budi,\nThere's an incoming transaction to your bluAccount.\nTransfer Amount\nRp75.000,00\n\n[logo]\nSITI AMINAH\nBCA\n[https://bcadigital.co.id/email_/icon-arrow-grey-1.png]\n[img]\nBudi Santoso, S\nbluAccount\n#teamblu")),
    { kind: 'income', amount: 75000, category: 'Income', title: 'SITI AMINAH' },
  ],
  [
    'BCA journal transfer (Transfer Type) to own blu → Transfer',
    parse('FW: Internet Transaction Journal', ME, fwd('BCA <bca@bca.co.id>', 'Internet Transaction Journal', 'Hello BUDI SANTOSO,\nStatus : Successful\nTransfer Type : Transfer to BLU BY BCA DIGITAL\nBeneficiary Account\n  Beneficiary Name : BUDI SANTOSO, S\n  Beneficiary Bank : BLU BY BCA DIGITAL\nAmount : IDR 10,000,000.00\nFee : IDR 2,500.00\nReference No. : 20260925X')),
    { kind: 'transfer', amount: 10000000, category: 'Transfer' },
  ],
  [
    'BCA journal transfer to someone else → spend titled with their name',
    parse('FW: Internet Transaction Journal', ME, fwd('BCA <bca@bca.co.id>', 'Internet Transaction Journal', 'Hi BUDI SANTOSO,\nTransfer Type : Transfer to BCA Account\nBeneficiary Name : SITI AMINAH\nTransfer Amount : IDR 36,000.00\nReference No. : 95271')),
    { kind: 'spend', amount: 36000, title: 'SITI AMINAH' },
  ],
  [
    'GrabFood receipt (Indonesian) → Take out, restaurant + order id ref',
    parse('FW: Your Grab E-Receipt', ME, fwd('Grab <no-reply@grab.com>', 'Your Grab E-Receipt', '[E-receipt]\nSelamat menikmati makanan Anda!\nTOTAL\nRp 172000 TANGGAL | WAKTU\n26 Sep 26 09:47 +0700\nDetail Pesanan\nJenis Kendaraan:\nGrabFood\n\nPesanan ID\nA-9SNARFAGWUHIAV\n\nPesanan Dari:\nBakmi Kun - Kota Wisata\nRuko Fresh Market 5\nSubtotal Rp 336000\nTOTAL (INCL. TAX) Rp 172000')),
    { kind: 'spend', amount: 172000, title: 'Bakmi Kun - Kota Wisata', category: 'Take out', ref: 'grab:A-9SNARFAGWUHIAV:172000' },
  ],
  [
    'GrabMart (Indonesian) → charged total, not the tax-invoice total',
    parse('FW: Your Grab E-Receipt', ME, fwd('Grab <no-reply@grab.com>', 'Your Grab E-Receipt', '[E-receipt]\nTerima kasih sudah memesan dari kami!\nTotal harga\nRp 186100 Diantar pada\n13 Oct 26 09:44 +0700\nDetail Pesanan\nDipesan dengan:\nGrabMart\n\nNo. Order (Pesanan)\nA-9UTCL4GWWM8SAV\n\nDipesan dari:\nAEON Store - Kota Wisata\nSubtotal Rp 171100\nOngkos kirim Rp 15000\nTotal (Including tax) Rp 186100*\nFaktur PPN\nNomor faktur\nA-9UTCL4GWWM8SAV-1\nTotal Rp 176100\nPPN Rp 17451')),
    { amount: 186100, title: 'AEON Store - Kota Wisata', category: 'Groceries', ref: 'grab:A-9UTCL4GWWM8SAV:186100' },
  ],
  [
    'Grab tip → separate charge from the order',
    parse('FW: Your Grab E-Receipt', ME, fwd('Grab <no-reply@grab.com>', 'Your Grab E-Receipt', 'GrabFood\n[Grab]\nTerima kasih! Tip darimu sudah disalurkan ke pengemudimu.\nTotal\nRP 10000\nTip\nKode Booking: A-9U5HT82GWLW5AV\n10000')),
    { amount: 10000, title: 'Grab tip', category: 'Take out', ref: 'grab:A-9U5HT82GWLW5AV:10000' },
  ],
  [
    'BCA Virtual Account to own Pluang → Investment',
    parse('FW: Internet Transaction Journal', ME, fwd('BCA <bca@bca.co.id>', 'Internet Transaction Journal', 'Hello BUDI SANTOSO,\n\nTransfer Type : Transfer to BCA Virtual Account\nBCA Virtual Account No. : 1526\nName : BUDI SANTOSO\nCompany/Product Name : KLIRING KOMODITI INDONESIA PT / KKI-PLUANG\nPay Amount : IDR 3,000,000.00\nTotal Payment : IDR 3,000,000.00\nReference No. : 95271TVA')),
    { kind: 'transfer', amount: 3000000, title: 'Pluang', category: 'Investment' },
  ],
  [
    'BCA Virtual Account GoPay top-up in own name → stays Transfer',
    parse('FW: Internet Transaction Journal', ME, fwd('BCA <bca@bca.co.id>', 'Internet Transaction Journal', 'Hello BUDI SANTOSO,\n\nTransfer Type : Transfer to BCA Virtual Account\nBCA Virtual Account No. : 7001\nName : BUDI SANTOSO\nCompany/Product Name : GOPAY\nTotal Payment : IDR 200,000.00\nReference No. : 95271GPY')),
    { kind: 'transfer', amount: 200000, title: 'Gopay', category: 'Transfer' },
  ],
  [
    'Older stored row: transfer to Bibit saved as Transfer → Investment',
    { category: vm.runInContext('investmentCategory_', ctx)({ kind: 'transfer', category: 'Transfer', title: 'Bibit' }) },
    { category: 'Investment' },
  ],
  [
    'Older stored row: transfer to own account stays Transfer; Bibit spend is left alone',
    {
      own: vm.runInContext('investmentCategory_', ctx)({ kind: 'transfer', category: 'Transfer', title: 'BUDI SANTOSO' }),
      spend: vm.runInContext('investmentCategory_', ctx)({ kind: 'spend', category: 'Buffer', title: 'Bibit' }),
    },
    { own: 'Transfer', spend: 'Buffer' },
  ],
  [
    'BCA QRIS Transfer (Type of Transaction) to a person',
    parse('FW: Internet Transaction Journal', ME, fwd('BCA <bca@bca.co.id>', 'Internet Transaction Journal', 'Hello BUDI SANTOSO,\nType of Transaction : QRIS Transfer\nBeneficiary Name : SITI AMINAH\nSender Name : BUDI SANTOSO\nAmount : IDR 50,000.00\nFee : -\nReference No. : 95271QRS')),
    { kind: 'spend', amount: 50000, title: 'SITI AMINAH', category: 'Buffer' },
  ],
  [
    'QRIS at a feeder bus → Transport (category from the merchant name only)',
    parse('FW: Internet Transaction Journal', ME, fwd('BCA <bca@bca.co.id>', 'Internet Transaction Journal', 'Hello BUDI SANTOSO,\nTransaction Type : QRIS Payment\nPayment to : RMD SINAR JAYA FEEDER BUS\nAcquirer : DANA\nTotal Payment : IDR 15,000.00\nReference No. : Q1')),
    { amount: 15000, category: 'Transport' },
  ],
  [
    'BCA journal credit card bill → CC Payment transfer to the card',
    parse('FW: Internet Transaction Journal', ME, fwd('BCA <bca@bca.co.id>', 'Internet Transaction Journal', 'Hello BUDI SANTOSO,\nTransaction Type : Credit Card Payment\nPayment to : KARTU KREDIT BCA\nTotal Payment : IDR 1,830,000.00\nReference No. : CC1')),
    { kind: 'transfer', amount: 1830000, category: 'CC Payment', account: 'Bank', to_account: 'CC BCA' },
  ],
  [
    'Mandiri credit card payment email → CC Payment to CC Mandiri',
    parse('Pembayaran Kartu Kredit Berhasil', 'Livin by Mandiri <noreply.livin@bankmandiri.co.id>', 'Pembayaran kartu kredit Mandiri\nNominal : Rp 2.000.000'),
    { kind: 'transfer', amount: 2000000, category: 'CC Payment', account: 'Bank', to_account: 'CC Mandiri' },
  ],
  [
    'Older stored row: credit card payment saved as Transfer → CC Payment',
    vm.runInContext('accounts_', ctx)({ kind: 'transfer', category: 'Transfer', source: 'Bank email' }, 'bca@bca.co.id\nInternet Transaction Journal\nCredit card payment'),
    { category: 'CC Payment', account: 'Bank', to_account: 'CC BCA' },
  ],
  [
    'Older stored row: card receipt → card account',
    vm.runInContext('accounts_', ctx)({ kind: 'spend', category: 'Dining', source: 'Card receipt' }, 'KartuKreditBCA@klikbca.com\nCredit Card Transaction Notification\nTuku'),
    { category: 'Dining', account: 'CC BCA', to_account: '' },
  ],
  [
    'Coffee shop, restaurant and delivery names → Cafe, Dining, Take out',
    { cats: ['Kopi Kenangan', 'Starbucks Kota Wisata', 'Tuku Kota Wisata', 'Ayam Gepuk Pak Gembus', 'GoFood'].map(n => vm.runInContext('categoryOfName_', ctx)(n)).join() },
    { cats: 'Cafe,Cafe,Cafe,Dining,Take out' },
  ],
  ['Newsletter → null', parse('Newsletter', 'News <n@x.com>', 'No amounts here'), null],
  ['Bank promo cashback with Rp amount → null', parse('Promo Spesial Akhir Bulan! Cashback Rp500.000', 'BCA <promo@bca.co.id>', 'Nikmati diskon Rp 50.000 dengan minimal transaksi Rp 200.000 menggunakan Kartu Kredit BCA.\nSyarat & ketentuan berlaku.'), null],
  ['Marketplace flash sale with Rp amount → null', parse('Flash Sale 12.12 — Diskon hingga Rp1.000.000', 'Tokopedia <info@tokopedia.com>', 'Pakai kode promo HEMAT12 untuk potongan Rp 100.000! Berhenti berlangganan.'), null],
  ['Plain Netflix (not forwarded)', parse('Your Netflix bill', 'Netflix <info@netflix.com>', 'Amount charged: Rp 186.000\nPlan: Premium'), { amount: 186000, title: 'Netflix', category: 'Subscriptions' }],
];

let failed = 0;
for (const [name, got, want] of cases) {
  try {
    if (want === null) assert.equal(got, null);
    else for (const [k, v] of Object.entries(want)) assert.equal(got?.[k], v, `${k}: got ${JSON.stringify(got?.[k])}`);
    console.log('ok  ', name);
  } catch (e) {
    failed++;
    console.log('FAIL', name, '—', e.message, '\n     ', JSON.stringify(got));
  }
}

// Google Finance symbols and quote cells.
{
  const sym = vm.runInContext('financeSymbol_', ctx);
  assert.equal(sym('IDX', 'sini'), 'IDX:SINI');
  assert.equal(sym('US', 'AAPL'), 'AAPL');
  assert.equal(sym('US', 'NASDAQ:GOOGL'), 'NASDAQ:GOOGL');
  assert.equal(sym('Crypto', 'BTC'), 'CURRENCY:BTCUSD');
  const price = vm.runInContext('quotePrice_', ctx);
  assert.equal(price(7900), 7900);
  assert.equal(price('#N/A'), null);
  assert.equal(price(''), null);
  assert.equal(price('Loading...'), null);
  console.log('ok   Google Finance symbols (IDX:, CURRENCY:…USD) and #N/A / blank quotes are skipped');
}

// Automatic sync (Asia/Jakarta): every 2 hours (00:00, 02:00, …, 22:00).
{
  const isSyncHour = vm.runInContext('isSyncHour_', ctx);
  const on = [...Array(24).keys()].filter(isSyncHour);
  assert.deepEqual(on, [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22]);
  console.log('ok   automatic sync runs every 2 hours (Asia/Jakarta)');
}

// De-duplication: card alert then Grab receipt for the same booking, a repeat forward, and a reversal.
const msg = (id, t, subject, from, body) => ({ m: { id, internalDate: String(Date.parse(t)), subject, from, text: body }, p: parse(subject, from, body) });
const card = b => fwd('KartuKreditBCA@klikbca.com', 'Credit Card Transaction Notification', `Kartu Kredit BCA\nMerchant / ATM : Grab* ${b}\nSejumlah : IDR 16.000`);
const grab = b => fwd('Grab <no-reply@grab.com>', 'Your Grab E-Receipt', `Bike Standard\nHope you enjoyed your ride!\nBooking ID: ${b}\nTotal Paid\nRp16.000`);
const store = vm.runInContext('storeParsed_', ctx);
const r1 = store([
  msg('c1', '2026-08-30T01:23:45Z', 'FW: Credit Card Transaction Notification', ME, card('A-AAAAAAAAAA1')),
  msg('g1', '2026-08-30T01:35:33Z', 'FW: Your Grab E-Receipt', ME, grab('A-AAAAAAAAAA1')),
  msg('g1b', '2026-08-30T01:35:33Z', 'FW: Your Grab E-Receipt', ME, grab('A-AAAAAAAAAA1')),
  msg('c2', '2026-09-05T08:00:00Z', 'FW: Credit Card Transaction Notification', ME, card('A-BBBBBBBBBB2')),
]);
// Next sync: the reversal for c2 arrives.
const r2 = store([
  msg('v2', '2026-09-05T08:41:57Z', 'FW: Credit Card Reversal/Void Transaction Notification', ME, fwd('KartuKreditBCA@klikbca.com', 'Credit Card Reversal/Void Transaction Notification', 'Kartu Kredit BCA reversal\nMerchant / ATM : Grab* A-BBBBBBBBBB2\nSejumlah : IDR 16.000')),
]);
try {
  assert.deepEqual(sheets.transactions.map(r => r.id), ['g1']);
  assert.equal(r1.duplicates, 2);
  assert.equal(r2.reversed, 1);
  assert.equal(sheets.transactions[0].account, 'CC BCA', 'receipt that replaced the card alert stays on the card');
  console.log('ok   dedupe keeps the Grab receipt (on the card), drops card alert + repeat, reversal removes its charge');
} catch (e) {
  failed++;
  console.log('FAIL dedupe —', e.message, JSON.stringify(sheets.transactions?.map(r => r.id)));
}

// Card alert and Grab receipt with different codes: matched by amount, time and merchant instead.
for (const k of Object.keys(sheets)) delete sheets[k];
sheets.overrides = [{ tx_id: 'c3', category: 'Dining', updated_at: 'x' }];
sheets.links = [{ income_id: 'in1', expense_id: 'c3', updated_at: 'x' }];
const r3 = store([
  msg('c3', '2026-09-10T05:29:00Z', 'FW: Credit Card Transaction Notification', ME, card('A-CCCCCCCCCC3')),
  msg('g3', '2026-09-10T05:48:00Z', 'FW: Your Grab E-Receipt', ME, grab('A-DDDDDDDDDD4')),
  // Same amount, five hours later: a different ride.
  msg('g5', '2026-09-10T10:30:00Z', 'FW: Your Grab E-Receipt', ME, grab('A-EEEEEEEEEE5')),
]);
try {
  assert.deepEqual(sheets.transactions.map(r => r.id).sort(), ['g3', 'g5']);
  assert.equal(sheets.transactions.find(r => r.id === 'g3').account, 'CC BCA');
  assert.equal(sheets.transactions.find(r => r.id === 'g5').account, 'Bank');
  assert.deepEqual(sheets.overrides.map(o => o.tx_id), ['g3'], 'category fix moves to the receipt');
  assert.equal(sheets.links[0].expense_id, 'g3', 'reimbursement link moves to the receipt');
  assert.ok(sheets.skipped.some(k => k.id === 'c3' && k.reason === 'duplicate of g3'), 'alert is not imported again');
  assert.equal(r3.duplicates, 1);
  console.log('ok   card alert + merchant receipt with different codes merge onto the card; a later same-amount ride stays');
} catch (e) {
  failed++;
  console.log('FAIL card merge —', e.message, JSON.stringify(sheets.transactions));
}

// One transfer between your own accounts, told by both banks: names match ignoring punctuation.
for (const k of Object.keys(sheets)) delete sheets[k];
{
  const tx = (id, at, title, ref, amount = 8500000) => ({ id, occurred_at: at, title, ref, amount, currency: 'IDR', kind: 'transfer', category: 'Transfer', source: 'Bank email', account: 'Bank' });
  sheets.transactions = [
    tx('t1', '2026-10-27T13:01:00Z', 'KALAKA RANGGA S', 'bca:111'),
    tx('t2', '2026-10-27T13:01:30Z', 'KALAKA RANGGA, S', 'blu:222'),
    // Two separate BCA transfers of the same amount: both stay.
    tx('t3', '2026-10-27T14:00:00Z', 'SITI AMINAH', 'bca:333', 50000),
    tx('t4', '2026-10-27T14:05:00Z', 'SITI AMINAH', 'bca:444', 50000),
    // Same name and amount, an hour later: a second transfer.
    tx('t5', '2026-10-27T14:10:00Z', 'KALAKA RANGGA S', 'blu:555'),
  ];
  // A card bill payment told twice: the BCA journal and a Tokopedia purchase you moved to Transfer.
  sheets.transactions.push(
    { ...tx('cc1', '2026-10-26T16:30:00Z', 'Credit card payment', 'bca:666', 9127000), category: 'CC Payment', to_account: 'CC BCA' },
    { ...tx('tk1', '2026-10-26T16:30:40Z', 'Tokopedia', 'bca:777', 9127000), kind: 'spend', category: 'Shopping' },
  );
  sheets.overrides = [
    { tx_id: 't2', category: 'Savings', updated_at: 'x' },
    { tx_id: 'tk1', category: 'Transfer', updated_at: 'x' },
  ];
  const n = vm.runInContext('mergeTransferDuplicates_', ctx)();
  try {
    assert.equal(n, 2);
    assert.deepEqual(sheets.transactions.map(r => r.id).sort(), ['cc1', 't1', 't3', 't4', 't5']);
    assert.ok(sheets.skipped.some(k => k.id === 'tk1' && k.reason === 'duplicate of cc1'), 'the card payment is kept');
    assert.deepEqual(sheets.overrides.map(o => [o.tx_id, o.category]), [['t1', 'Savings']], 'category fix moves to the kept row; the dropped one goes');
    assert.ok(sheets.skipped.some(k => k.id === 't2' && k.reason === 'duplicate of t1'), 'dropped email is not imported again');
    console.log('ok   both banks\' emails for one own transfer merge (punctuation ignored); card payment + same-amount transfer merge; separate transfers stay');
  } catch (e) {
    failed++;
    console.log('FAIL transfer merge —', e.message, JSON.stringify(sheets.transactions?.map(r => r.id)));
  }
}

// Tokopedia: the BCA virtual-account alert says only "Tokopedia"; Tokopedia's receipt says what it was.
for (const k of Object.keys(sheets)) delete sheets[k];
{
  const va = (id, total) => msg(id, '2026-09-28T06:30:00Z', 'FW: Internet Transaction Journal', ME, fwd('BCA <bca@bca.co.id>', 'Internet Transaction Journal', `Hello BUDI SANTOSO,\n\nTransfer Type : Transfer to BCA Virtual Account\nBCA Virtual Account No. : 8077\nName : BUDI SANTOSO\nCompany/Product Name : TOKOPEDIA\nTotal Payment : IDR ${total}\nReference No. : 95271TKP${id}`));
  const toped = (id, lines) => msg(id, '2026-09-28T06:31:00Z', 'FW: Transaksi Tagihan Listrik Berhasil', ME, fwd('Tokopedia <noreply@tokopedia.com>', 'Transaksi Tagihan Listrik Berhasil', `Halo Budi,\n\nSelamat, transaksi Tagihan Listrik kamu berhasil!\n\nDetail Transaksi\nNo. Invoice\nIVR/20260928/XXVI/IX/${id}\nSTRUK PEMBAYARAN TAGIHAN LISTRIK\nIDPEL\n538655489642\nNAMA\nKRISTI MARLISA\nTARIF/DAYA\nR2/000004400VA\n${lines}`));
  const p = parse('FW: Transaksi Tagihan Listrik Berhasil', ME, fwd('Tokopedia <noreply@tokopedia.com>', 'Transaksi Tagihan Listrik Berhasil', 'Selamat, transaksi Tagihan Listrik kamu berhasil!\nNAMA\nKRISTI MARLISA\nRP TAG PLN\nRp1.807.739\nTotal Pembayaran\nRp1.812.000'));
  const own = vm.runInContext('parseReceipt', ctx)({ subject: 'Internet Transaction Journal', from: 'BCA <bca@bca.co.id>', text: 'Hello BUDI SANTOSO,\nTransfer Type : Transfer to BCA Virtual Account\nName : BUDI SANTOSO\nCompany/Product Name : TOKOPEDIA\nTotal Payment : IDR 50,000.00\nReference No. : 1' });
  // Total paid shown: exact match. Only the bill shown (Rp 1.807.739 of Rp 1.812.000 charged): matched as an admin fee.
  store([va('v1', '1,812,000.00'), toped('r1', 'RP TAG PLN\nRp1.807.739\nBiaya Admin\nRp4.261\nTotal Pembayaran\nRp1.812.000')]);
  store([{ ...va('v2', '1,737,000.00'), m: { ...va('v2', '1').m, internalDate: String(Date.parse('2026-10-18T06:30:00Z')) } }, { ...toped('r2', 'RP TAG PLN\nRp1.732.500'), m: { ...toped('r2', '').m, internalDate: String(Date.parse('2026-10-18T06:33:00Z')) } }]);
  try {
    assert.equal(p.title, 'Tokopedia | Tagihan Listrik · Kristi Marlisa');
    assert.equal(p.category, 'Utilities');
    assert.equal(p.amount, 1812000, 'total paid, not the bill before the admin fee');
    assert.equal(own.kind, 'spend', 'a Tokopedia VA in your own name is a purchase, not a transfer to yourself');
    assert.deepEqual(sheets.transactions.map(r => [r.id, r.title, r.amount, r.account]).sort(), [
      ['r1', 'Tokopedia | Tagihan Listrik · Kristi Marlisa', 1812000, 'Bank'],
      ['r2', 'Tokopedia | Tagihan Listrik · Kristi Marlisa', 1737000, 'Bank'],
    ]);
    console.log('ok   Tokopedia receipts name the bill and merge with the BCA virtual-account alert (admin fee included)');
  } catch (e) {
    failed++;
    console.log('FAIL Tokopedia —', e.message, JSON.stringify(sheets.transactions?.map(r => [r.id, r.title, r.amount, r.account])));
  }
}

// Receipts that replaced a card alert before accounts were carried over go back on the card; repeat forwards don't count.
for (const k of Object.keys(sheets)) delete sheets[k];
sheets.transactions = [
  { id: 'g6', source: 'Ride app email', kind: 'spend', ref: 'grab:A-FFFFFFFFFF6:16000', account: 'Bank', amount: 16000 },
  { id: 'g7', source: 'Ride app email', kind: 'spend', ref: 'grab:A-GGGGGGGGGG7:16000', account: 'Bank', amount: 16000 },
];
sheets.skipped = [
  { id: 'c6', subject: '', reason: 'duplicate of g6' },
  { id: 'g7b', subject: 'FW: Your Grab E-Receipt', reason: 'duplicate of g7' },
];
try {
  assert.equal(vm.runInContext('restoreCardAccounts_', ctx)(), 1);
  assert.equal(sheets.transactions.find(r => r.id === 'g6').account, 'CC BCA');
  assert.equal(sheets.transactions.find(r => r.id === 'g7').account, 'Bank');
  console.log('ok   receipts that replaced a card alert earlier go back on the card');
} catch (e) {
  failed++;
  console.log('FAIL restore card accounts —', e.message, JSON.stringify(sheets.transactions));
}

// Enhanced own-account transfer detection: Mandiri/Superbank/Jago generic emails, BI-FAST, Settings ownerNames, and opposing-side merge.
{
  const parseWith = (subject, from, text, ownerNames) => vm.runInContext('parseReceipt', ctx)({ subject, from, text, ownerNames });
  try {
    // 1. Greeting with middle/nickname ("Hi Rangga,") matches full beneficiary ("KALAKA RANGGA S")
    const r1 = parseWith(
      'Internet Transaction Journal',
      'BCA <bca@bca.co.id>',
      'Hi Rangga,\nJenis Transaksi : BI-FAST\nNama Penerima : KALAKA RANGGA S\nNominal : IDR 1,500,000.00\nNo. Referensi : BF123',
      [],
    );
    assert.equal(r1.kind, 'transfer');
    assert.equal(r1.category, 'Transfer');

    // 2. Livin' by Mandiri outgoing transfer to own account via Settings ownerNames (no greeting in email)
    const r2 = parseWith(
      'Bukti Transaksi Transfer Livin by Mandiri',
      'Mandiri <noreply@bankmandiri.co.id>',
      'Transfer Berhasil\nNama Penerima\nKALAKA RANGGA SAPUTRA\nNominal\nRp 2.000.000',
      ['Rangga'],
    );
    assert.equal(r2.kind, 'transfer');
    assert.equal(r2.category, 'Transfer');

    // 3. Superbank incoming transfer from own account via account alias digits or Settings name
    const r3 = parseWith(
      'Dana Masuk ke Rekening Superbank',
      'Superbank <info@superbank.id>',
      'Transfer Masuk Berhasil\nNama Pengirim : KALAKA RANGGA S\nJumlah : Rp 750.000',
      ['Kalaka Rangga'],
    );
    assert.equal(r3.kind, 'transfer');
    assert.equal(r3.category, 'Transfer');

    // 4. Transfer to someone else on Mandiri stays spend (no false positive!)
    const r4 = parseWith(
      'Bukti Transaksi Transfer Livin by Mandiri',
      'Mandiri <noreply@bankmandiri.co.id>',
      'Transfer Berhasil\nNama Penerima\nSITI AMINAH\nNominal\nRp 350.000',
      ['Kalaka Rangga', 'Rangga'],
    );
    assert.equal(r4.kind, 'spend');
    assert.equal(r4.title, 'Siti Aminah');

    // 5. Account number last-4 alias match on BCA journal
    const r5 = parseWith(
      'Internet Transaction Journal',
      'BCA <bca@bca.co.id>',
      'Hello Nasabah,\nTransfer Type : Transfer to Other Bank\nBeneficiary Name : REKENING TABUNGAN\nBeneficiary Account : 8801005210\nAmount : IDR 500,000.00\nReference No. : ACC9',
      ['5210'],
    );
    assert.equal(r5.kind, 'transfer');
    assert.equal(r5.category, 'Transfer');

    // 6. Opposing-side auto-merge: Bank A outgoing spend + Bank B incoming income of exact same amount within 15 min → 1 Transfer row
    for (const k of Object.keys(sheets)) delete sheets[k];
    sheets.transactions = [
      { id: 'm1', occurred_at: '2026-10-20T04:00:00Z', amount: 1200000, currency: 'IDR', kind: 'spend', category: 'Buffer', source: 'Bank email', sender: 'noreply@bankmandiri.co.id', title: 'Transfer Keluar', ref: '' },
      { id: 's1', occurred_at: '2026-10-20T04:02:00Z', amount: 1200000, currency: 'IDR', kind: 'income', category: 'Income', source: 'Bank email', sender: 'info@superbank.id', title: 'Dana Masuk', ref: '' },
    ];
    sheets.overrides = [];
    sheets.skipped = [];
    const merged = vm.runInContext('mergeTransferDuplicates_', ctx)();
    assert.equal(merged, 1);
    assert.equal(sheets.transactions.length, 1);
    assert.equal(sheets.transactions[0].kind, 'transfer');
    assert.equal(sheets.transactions[0].category, 'Transfer');
    console.log('ok   own-account transfers auto-detected across banks, BI-FAST, Settings aliases, and opposing-side merge');
  } catch (e) {
    failed++;
    console.log('FAIL enhanced own-transfer detection —', e.message);
  }
}

// A card bill paid through Tokopedia names the card in the body: Tokopedia Card, not the BCA default.
{
  try {
    const body = 'Halo Rangga,\nSelamat, pembayaran tagihan Kartu Kredit Anda BERHASIL\nNo. Invoice\nIVR/20261125/XXVI/XI/3268093850\nTanggal\n25 Nov 2026 19:11\nBank\nTokopedia Card\nNomor Kartu Kredit\n4359-72**-****-2108\nNama\nKALAKA\nJumlah Pembayaran\nRp2.783.864';
    const p = parse('Pembayaran Tagihan Kartu Kredit Berhasil', 'Tokopedia <noreply@tokopedia.com>', body);
    assert.equal(p.category, 'CC Payment');
    assert.equal(p.to_account, 'CC Tokopedia');
    assert.equal(p.amount, 2783864);
    const mandiri = parse('Pembayaran Tagihan Kartu Kredit Berhasil', 'Tokopedia <noreply@tokopedia.com>', body.replace('Tokopedia Card', 'Bank Mandiri'));
    assert.equal(mandiri.to_account, 'CC Mandiri');
    const unknown = parse('Pembayaran Tagihan Kartu Kredit Berhasil', 'Tokopedia <noreply@tokopedia.com>', body.replace('Bank\nTokopedia Card\n', ''));
    assert.equal(unknown.to_account, 'CC ••2108');
    const alert = parse('Transaksi Tokopedia Card', 'BNI <bni@bni.co.id>', 'Transaksi kartu kredit Tokopedia Card Anda\nMerchant : Kopi Tuku\nJumlah : Rp38.000');
    assert.ok(!alert || alert.account !== 'CC BCA', 'a co-branded card alert is not filed under BCA');
    console.log('ok   card bill payments name the card from the email body (co-brand, bank, or last 4 digits)');
  } catch (e) {
    failed++;
    console.log('FAIL card issuer —', e.message);
  }
}

// Failed / declined transactions are kept but marked, so the app files them under removed.
{
  const isFailed = vm.runInContext('isFailed_', ctx);
  try {
    const p1 = parse('FW: Transaksi Gagal', ME, fwd('BCA <bca@bca.co.id>', 'Transaksi Gagal', 'Hello BUDI SANTOSO,\nTransaction Type : QRIS Payment\nPayment to : Kopi Tuku\nTotal Payment : IDR 38,000.00\nStatus : Gagal'));
    assert.equal(p1?.status, 'failed');
    const p2 = parse('FW: Internet Transaction Journal', ME, fwd('BCA <bca@bca.co.id>', 'Internet Transaction Journal', 'Hello BUDI SANTOSO,\nTransaction Type : QRIS Payment\nPayment to : Kopi Tuku\nTotal Payment : IDR 38,000.00\nStatus : Failed'));
    assert.equal(p2?.status, 'failed');
    const ok = parse('FW: Internet Transaction Journal', ME, fwd('BCA <bca@bca.co.id>', 'Internet Transaction Journal', 'Hello BUDI SANTOSO,\nTransaction Type : QRIS Payment\nPayment to : Kopi Tuku\nTotal Payment : IDR 38,000.00\nStatus : Berhasil'));
    assert.equal(ok?.status, undefined);
    // A footer line far down the email doesn't make a successful payment "failed".
    assert.equal(isFailed('Pembayaran Berhasil', 'Terima kasih.\n' + 'x'.repeat(900) + '\nJika transaksi gagal, hubungi kami.'), false);
    assert.equal(isFailed('Your card was declined', ''), true);
    for (const k of Object.keys(sheets)) delete sheets[k];
    store([{ m: { id: 'f1', internalDate: String(Date.parse('2026-11-20T03:00:00Z')), subject: 'FW: Transaksi Gagal', from: ME, text: '' }, p: p1 }]);
    assert.equal(sheets.transactions[0].kind, 'failed');
    const served = vm.runInContext('transactionsSince_', ctx)(null);
    assert.equal(served[0].status, 'failed');
    console.log('ok   failed and declined transactions are marked failed (status line, subject), successful ones are not');
  } catch (e) {
    failed++;
    console.log('FAIL failed transactions —', e.message);
  }
}

// Forwarded blu QRIS receipt with space after Rp, HTML split spans, missing arrow image, and stub text/plain.
{
  try {
    const qrisPlain = fwd(
      'blu <receipts@blubybcadigital.id>',
      'Your Transaction with blu Was Successful',
      'Hi Kalaka,\nThank you for using blu for your transaction. Here are the details:\n\nTotal\nRp 15.000,00\n\nKalaka Rangga, S\nbluAccount\nNUR HIDAYAT, Transportasi\nBEKASI\n\nAmount\nRp 15.000,00\nAcquirer Name\n-\nMPAN\n9360091437957110318\nTerminal ID (TID)\n-',
    );
    const pPlain = parse('FW: Your Transaction with blu Was Successful', ME, qrisPlain);
    assert.equal(pPlain?.kind, 'spend');
    assert.equal(pPlain?.amount, 15000);
    assert.equal(pPlain?.currency, 'IDR');
    assert.equal(pPlain?.title, 'NUR HIDAYAT, Transportasi');
    assert.equal(pPlain?.category, 'Transport');
    assert.equal(pPlain?.source, 'Bank email');

    const b64 = s => Buffer.from(s, 'utf8').toString('base64url');
    const qrisHtml = `<html><head><style>body{color:#111}</style><!--[if mso]><xml>junk</xml><![endif]--></head><body>
      <hr><div><b>From:</b> blu &lt;receipts@blubybcadigital.id&gt;<br><b>Sent:</b> Monday, November 30, 2026 8:11:03 AM<br><b>To:</b> kalakarangga@outlook.com<br><b>Subject:</b> Your Transaction with blu Was Successful</div>
      <p>Hi <b>Kalaka</b>,<br>Thank you for using blu for your transaction. Here are the details:</p>
      <div>Total</div>
      <div><span>Rp</span> <span>15.000</span><span>,00</span></div>
      <table><tr><td>Kalaka Rangga, S</td><td><img src="cid:arrow.png"></td><td>NUR HIDAYAT, Transportasi</td></tr>
      <tr><td>bluAccount</td><td></td><td>BEKASI</td></tr></table>
      <table><tr><td>Amount</td><td>Rp 15.000,00</td></tr><tr><td>Acquirer Name</td><td>-</td></tr><tr><td>MPAN</td><td>9360091437957110318</td></tr></table>
    </body></html>`;
    const toMessage = vm.runInContext('toMessage_', ctx);
    const extracted = toMessage({
      id: 'blu-qris-1',
      internalDate: String(Date.parse('2026-11-30T01:11:03Z')),
      payload: {
        headers: [
          { name: 'Subject', value: 'FW: Your Transaction with blu Was Successful' },
          { name: 'From', value: 'Kalaka Rangga <kalakarangga@outlook.com>' },
        ],
        parts: [
          // Stub text/plain with no amount (common in Outlook forwards): must fall back to HTML body.
          { mimeType: 'text/plain', body: { data: b64('From: blu\nSubject: Your Transaction with blu Was Successful\n') } },
          { mimeType: 'text/html', body: { data: b64(qrisHtml) } },
        ],
      },
    });
    const pHtml = parse(extracted.subject, extracted.from, extracted.text);
    assert.equal(pHtml?.kind, 'spend');
    assert.equal(pHtml?.amount, 15000);
    assert.equal(pHtml?.title, 'NUR HIDAYAT, Transportasi');
    assert.equal(pHtml?.category, 'Transport');

    // Smart Receipt Scan query covers forwarded blu subjects even when outer From is the user's own address.
    const smartQuery = vm.runInContext('SMART_RECEIPT_QUERY', ctx);
    assert.match(smartQuery, /"Transaction with blu"/);
    assert.match(smartQuery, /"blu Transaction"/);

    // Retrying a previously skipped 'no amount' email removes its stale skipped row when imported.
    for (const k of Object.keys(sheets)) delete sheets[k];
    sheets.skipped = [{ id: 'blu-qris-1', subject: 'FW: Your Transaction with blu Was Successful', seen_at: 'x', reason: 'no amount' }];
    const res = store([{ m: extracted, p: pHtml }]);
    assert.equal(res.imported, 1);
    assert.equal(sheets.transactions.length, 1);
    assert.equal(sheets.skipped.some(r => r.id === 'blu-qris-1'), false);
    console.log('ok   forwarded blu QRIS receipts (spaced Rp, HTML split spans, stub plain fallback, Smart Scan query, skipped retry)');
  } catch (e) {
    failed++;
    console.log('FAIL blu QRIS —', e.message);
  }
}

// Detailed sync error logging: distinguish API connection failures, parsing errors, promos, and no-new-data syncs.
{
  try {
    const classify = vm.runInContext('classifySyncApiError_', ctx);
    assert.equal(classify(new Error('google_not_connected: Connect Google'), 'auth').code, 'auth_error');
    assert.equal(classify(new Error('Gmail API 429: Rate Limit Exceeded'), 'fetch').code, 'rate_limit');
    assert.equal(classify(new Error('Request to gmail failed: ECONNRESET'), 'api').code, 'network_error');
    assert.equal(classify(new Error('Gmail label "Missing" not found.'), 'api').code, 'label_missing');

    // Run syncGmail_ in-sandbox across: no_new_data, parse_error (unparseable non-promo), promo-only no_new_data, and api_error.
    const propMap = { gmail: JSON.stringify({ label: '__auto__' }) };
    const syncLogs = [];
    const origLogSync = ctx.logSync_;
    ctx.PropertiesService = {
      getScriptProperties: () => ({
        getProperty: k => (k in propMap ? propMap[k] : null),
        setProperty: (k, v) => {
          propMap[k] = String(v);
        },
        deleteProperty: k => {
          delete propMap[k];
        },
      }),
    };
    ctx.ScriptApp = { getOAuthToken: () => 'tok', getProjectTriggers: () => [] };
    ctx.canFetch_ = () => true;
    ctx.readColumn_ = (n, k) => (sheets[n] || []).map(r => r[k]).filter(Boolean);
    ctx.logSync_ = (level, payload) => syncLogs.push({ level, payload });

    // 1. Successful sync with no new data
    for (const k of Object.keys(sheets)) delete sheets[k];
    ctx.listMessageIds_ = () => [];
    const rNoNew = vm.runInContext('syncGmail_', ctx)();
    assert.equal(rNoNew.outcome, 'no_new_data');
    assert.equal(rNoNew.imported, 0);
    assert.equal(rNoNew.parseErrors, 0);
    assert.equal(JSON.parse(propMap.gmail).lastStatus, 'no_new_data');
    assert.equal(syncLogs[syncLogs.length - 1].payload.outcome, 'no_new_data');

    // 2. Promotional email is skipped cleanly (no_new_data, NOT parse_error)
    for (const k of Object.keys(sheets)) delete sheets[k];
    ctx.listMessageIds_ = () => ['promo1'];
    ctx.fetchMessages_ = () => [
      { id: 'promo1', internalDate: String(Date.parse('2026-11-30T02:00:00Z')), subject: 'Promo Flash Sale! Cashback Rp500.000', from: 'BCA <promo@bca.co.id>', text: 'Syarat & ketentuan berlaku. Diskon Rp 50.000' },
    ];
    const rPromo = vm.runInContext('syncGmail_', ctx)();
    assert.equal(rPromo.outcome, 'no_new_data');
    assert.equal(rPromo.parseErrors, 0);
    assert.equal(sheets.skipped[0].reason, 'promotional');

    // 3. Unparseable non-promotional email records structured parse_error
    for (const k of Object.keys(sheets)) delete sheets[k];
    ctx.listMessageIds_ = () => ['bad1'];
    ctx.fetchMessages_ = () => [
      { id: 'bad1', internalDate: String(Date.parse('2026-11-30T03:00:00Z')), subject: 'Your Transaction Receipt', from: 'Mystery Bank <receipt@bank.id>', text: 'Thank you for your payment. Details attached as PDF.' },
    ];
    const rParseErr = vm.runInContext('syncGmail_', ctx)();
    assert.equal(rParseErr.outcome, 'parse_error');
    assert.equal(rParseErr.parseErrors, 1);
    assert.equal(rParseErr.log.errors[0].stage, 'parse');
    assert.equal(rParseErr.log.errors[0].subject, 'Your Transaction Receipt');
    assert.equal(JSON.parse(propMap.gmail).lastStatus, 'parse_error');

    // 4. API connection failure logs structured api_error and saves lastStatus = 'api_error'
    ctx.listMessageIds_ = () => {
      throw new Error('Request to https://gmail.googleapis.com failed: ETIMEDOUT');
    };
    assert.throws(() => vm.runInContext('syncGmail_', ctx)(), /ETIMEDOUT/);
    const savedState = JSON.parse(propMap.gmail);
    assert.equal(savedState.lastStatus, 'api_error');
    assert.equal(savedState.lastLog.outcome, 'api_error');
    assert.equal(savedState.lastLog.apiError.code, 'network_error');
    assert.equal(syncLogs[syncLogs.length - 1].level, 'error');

    ctx.logSync_ = origLogSync;
    console.log('ok   syncGmail_ detailed logging distinguishes api_error, parse_error, promotional skips, and no_new_data');
  } catch (e) {
    failed++;
    console.log('FAIL syncGmail_ logging —', e.message);
  }
}

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall passed');

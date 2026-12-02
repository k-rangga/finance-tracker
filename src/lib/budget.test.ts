/**
 * Unit tests for budget computation: status thresholds, own-account transfer detection, reimbursements,
 * shares, card cycle views, fixedBillLimits, and cash-out math.
 * Run with `npm run test:budget`.
 */
import assert from 'node:assert/strict';
import { CC_PAYMENT_CATEGORY, INCOME_CATEGORY, INVESTMENT_CATEGORY, SAVINGS_CATEGORY, TRANSFER_CATEGORY } from '../data/categories';
import type { Bill, Transaction } from '../data/transactions';
import { categoryStatus, changeBadge, computeBudget, dayAmount, inDayTotal, isEverydaySpend, isOwnAccountName, todayRoom, txViews } from './budget';
import { getCycle } from './cycle';

const day = (y: number, m: number, d: number) => new Date(y, m, d);

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log('ok  ', name);
};

const cycle = getCycle(day(2026, 10, 10)); // 2026-10-23 .. 2026-11-24
const prevCycle = getCycle(day(2026, 9, 10)); // 2026-09-25 .. 2026-10-22

const tx = (over: Partial<Transaction> & Pick<Transaction, 'id' | 'date' | 'title' | 'category' | 'amount'>): Transaction => ({
  time: '12:00',
  source: 'Bank email',
  account: 'Bank',
  type: over.type ?? 'expense',
  ...over,
});

test('categoryStatus distinguishes over, near, fixed on-plan/paid, and ok', () => {
  assert.equal(categoryStatus(101, { type: 'variable', color: '#000' }, 80).key, 'over');
  assert.equal(categoryStatus(82, { type: 'variable', color: '#000' }, 80).key, 'near');
  assert.equal(categoryStatus(75, { type: 'variable', color: '#000' }, 80).key, 'ok');
  assert.equal(categoryStatus(99.5, { type: 'fixed', color: '#000' }, 80).label, 'Bill paid');
  assert.equal(categoryStatus(50, { type: 'fixed', color: '#000' }, 80).label, 'On plan');
});

test('isOwnAccountName matches self-transfers while ignoring banks and merchants', () => {
  const own = ['Rangga Kalaka', 'Kala'];
  assert.equal(isOwnAccountName('Transfer ke RANGGA KALAKA', own), true);
  assert.equal(isOwnAccountName('BLU BPK RANGGA K', own), true);
  assert.equal(isOwnAccountName('Warung Kopi Rangga', own), false);
  assert.equal(isOwnAccountName('Tokopedia Rangga', own), false);
  assert.equal(isOwnAccountName('BCA', own), false);
});

test('txViews applies recat, locks CC payments, detects own-account transfers, reimbursements, and shares', () => {
  const expense = tx({ id: 'e1', date: day(2026, 9, 26), title: 'Dinner team', category: 'Dining', amount: 1_000_000 });
  const splitExpense = tx({ id: 'e2', date: day(2026, 9, 27), title: 'Ranch Market', category: 'Groceries', amount: 400_000 });
  const friendBack = tx({ id: 'i1', date: day(2026, 9, 28), title: 'Transfer from Budi', category: INCOME_CATEGORY, amount: 300_000, type: 'income' });
  const salary = tx({ id: 'sal', date: day(2026, 9, 25), title: 'Salary October', category: INCOME_CATEGORY, amount: 25_000_000, source: 'Payroll email', type: 'income' });
  const selfBuffer = tx({ id: 't1', date: day(2026, 9, 29), title: 'Transfer ke RANGGA KALAKA', category: 'Buffer', amount: 500_000 });
  const ccPay = tx({ id: 'cc1', date: day(2026, 9, 30), title: 'Bayar Kartu Kredit', category: CC_PAYMENT_CATEGORY, amount: 2_000_000, type: 'transfer', toAccount: 'CC BCA' });

  const { txs } = txViews([expense, splitExpense, friendBack, salary, selfBuffer, ccPay], [expense, splitExpense, friendBack, salary], {
    recat: { e1: 'Dining', cc1: 'Shopping' },
    links: { i1: 'e1', sal: 'e2' }, // salary must never act as reimbursement
    shares: { e2: 0.5 },
    cycle,
    ownNames: ['Rangga Kalaka'],
  });

  const byId = new Map(txs.map(x => [x.id, x]));
  assert.equal(byId.get('e1')?.net, 700_000);
  assert.deepEqual(byId.get('e1')?.paidBackBy, ['Budi']);
  assert.equal(byId.get('e2')?.net, 200_000);
  assert.equal(byId.get('i1')?.reimbursesId, 'e1');
  assert.equal(byId.get('sal')?.reimbursesId, undefined);
  assert.equal(byId.get('t1')?.cat, TRANSFER_CATEGORY);
  assert.equal(byId.get('t1')?.isTransfer, true);
  assert.equal(byId.get('cc1')?.cat, CC_PAYMENT_CATEGORY);
  assert.equal(byId.get('cc1')?.isCcPayment, true);
  assert.equal(dayAmount(byId.get('e1')!), -700_000);
  assert.equal(dayAmount(byId.get('sal')!), 25_000_000);
  assert.equal(inDayTotal(byId.get('i1')!), false);
  assert.equal(inDayTotal(byId.get('t1')!), false);
});

test('computeBudget totals spending, fixedBillLimits, savings, investments, card cycle views, and cashOut', () => {
  const transactions: Transaction[] = [
    tx({ id: 's1', date: day(2026, 9, 25), title: 'Payroll', category: INCOME_CATEGORY, amount: 20_000_000, source: 'Payroll email', type: 'income' }),
    tx({ id: 'f1', date: day(2026, 9, 26), title: 'Apartment rent', category: 'Housing', amount: 3_500_000 }),
    tx({ id: 'v1', date: day(2026, 9, 28), title: 'Supermarket', category: 'Groceries', amount: 600_000, account: 'CC BCA' }),
    tx({ id: 'v2', date: day(2026, 10, 2), title: 'Cafe coffee', category: 'Cafe', amount: 150_000, account: 'E-wallet' }),
    tx({ id: 'sav1', date: day(2026, 9, 26), title: 'Auto save', category: SAVINGS_CATEGORY, amount: 5_000_000, type: 'transfer' }),
    tx({ id: 'inv1', date: day(2026, 9, 27), title: 'Bibit topup', category: INVESTMENT_CATEGORY, amount: 2_500_000, type: 'transfer' }),
    tx({ id: 'ccp1', date: day(2026, 9, 29), title: 'CC BCA payment', category: CC_PAYMENT_CATEGORY, amount: 1_200_000, type: 'transfer', toAccount: 'CC BCA' }),
  ];
  const prevTransactions: Transaction[] = [
    tx({ id: 'pv1', date: day(2026, 9, 1), title: 'Last cycle shop', category: 'Shopping', amount: 1_500_000, account: 'CC BCA' }),
  ];
  const bills: Bill[] = [
    { id: 'b1', name: 'Internet', category: 'Utilities', amount: 450_000, date: day(2026, 10, 15), source: 'Fixed bill' },
  ];

  const b = computeBudget({
    transactions,
    prevTransactions,
    prevCycle,
    bills,
    recat: {},
    links: {},
    shares: {},
    cycle,
    income: 20_000_000,
    warnAt: 80,
    fixedBillLimits: { Housing: 4_000_000 },
    billTxIds: new Set(['v1']),
  });

  assert.equal(b.incomeReceived, 20_000_000);
  assert.equal(b.fixedSpent, 3_500_000);
  assert.equal(b.varSpent, 750_000);
  assert.equal(b.spent, 4_250_000);
  assert.equal(b.fixedDue, 450_000);
  assert.equal(b.saved, 5_000_000);
  assert.equal(b.savedPct, 25);
  assert.equal(b.invested, 2_500_000);
  assert.equal(b.cats.find(c => c.name === 'Housing')?.limit, 4_000_000);
  // billTxIds marks matched everyday txs as bills (excluded from everyday spend)
  const v1 = b.txs.find(t => t.id === 'v1')!;
  const v2 = b.txs.find(t => t.id === 'v2')!;
  assert.equal(v1.isBill, true);
  assert.equal(isEverydaySpend(v1), false);
  assert.equal(isEverydaySpend(v2), true);
  assert.ok(todayRoom(b, cycle).cap >= 0);
  // Non-card spending (Housing 3.5M + Cafe 150k) + CC payment (1.2M) = 4.85M
  assert.equal(b.nonCardSpent, 3_650_000);
  assert.equal(b.cardBillsPaid, 1_200_000);
  assert.equal(b.cashOut, 4_850_000);

  const bca = b.cards.find(c => c.account === 'CC BCA');
  assert.ok(bca);
  assert.equal(bca.lastBill, 1_500_000);
  assert.equal(bca.paid, 1_200_000);
  assert.equal(bca.carriedOver, 300_000);
  assert.equal(bca.spent, 600_000);
  assert.equal(bca.owed, 900_000);
  assert.equal(bca.paidInFull, false);

  assert.equal(changeBadge(80, 100).label, '↓ 20%');
  assert.equal(changeBadge(125, 100).label, '↑ 25%');
  assert.equal(changeBadge(100, 100).label, '0%');
});

console.log(`\nall passed (${passed})`);

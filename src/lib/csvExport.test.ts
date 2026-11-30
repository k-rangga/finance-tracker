import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTransactionsCsv, csvEscape } from './csvExport';
import type { TxView } from './budget';

test('csvEscape quotes fields containing commas, quotes, or newlines', () => {
  assert.equal(csvEscape('Kopi Kenangan'), 'Kopi Kenangan');
  assert.equal(csvEscape('NUR HIDAYAT, Transportasi'), '"NUR HIDAYAT, Transportasi"');
  assert.equal(csvEscape('He said "hi"'), '"He said ""hi"""');
  assert.equal(csvEscape('Line 1\nLine 2'), '"Line 1\nLine 2"');
  assert.equal(csvEscape(null), '');
});

test('buildTransactionsCsv formats header and rows cleanly with notes and net amounts', () => {
  const sample: TxView[] = [
    {
      id: 'tx-1',
      date: new Date(2026, 10, 30),
      time: '08:11',
      title: 'NUR HIDAYAT, Transportasi',
      category: 'Transport',
      cat: 'Transport',
      sub: 'Rides & transit',
      amount: 15000,
      net: 15000,
      source: 'blu',
      account: 'blu',
      type: 'expense',
      offset: 5,
      isIncome: false,
      isSalary: false,
      isTransfer: false,
      isCcPayment: false,
      isInvestment: false,
      isSavings: false,
      isInstallment: false,
      isBill: false,
      edited: false,
      reimbursed: 0,
      paidBackBy: [],
      share: null,
    },
    {
      id: 'tx-2',
      date: new Date(2026, 10, 29),
      time: '19:30',
      title: 'SaladStop',
      category: 'Dining',
      cat: 'Dining',
      amount: 200000,
      net: 100000,
      source: 'CC BCA',
      account: 'CC BCA',
      type: 'expense',
      offset: 4,
      isIncome: false,
      isSalary: false,
      isTransfer: false,
      isCcPayment: false,
      isInvestment: false,
      isSavings: false,
      isInstallment: false,
      isBill: false,
      edited: false,
      reimbursed: 0,
      paidBackBy: [],
      share: 100000,
    },
  ];
  const csv = buildTransactionsCsv(sample, { currency: 'IDR', notes: { 'tx-2': 'Dinner, split with Raka' } });
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], 'Date,Time,Merchant,Category,Sub-category,Type,Account,To account,Amount,Net amount,Currency,Note');
  assert.equal(lines[1], '2026-11-30,08:11,"NUR HIDAYAT, Transportasi",Transport,Rides & transit,Expense,blu,,15000,15000,IDR,');
  assert.equal(lines[2], '2026-11-29,19:30,SaladStop,Dining,,Expense,CC BCA,,200000,100000,IDR,"Dinner, split with Raka"');
});

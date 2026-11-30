import type { TxView } from './budget';
import { toISO, type Currency } from './format';

/** Escape a single RFC-4180 CSV field. */
export function csvEscape(value: string | number | null | undefined): string {
  const str = value == null ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

/** Build an RFC-4180 CSV string for a filtered list of transactions. */
export function buildTransactionsCsv(
  txs: TxView[],
  opts: { currency: Currency; notes?: Record<string, string> },
): string {
  const header = [
    'Date',
    'Time',
    'Merchant',
    'Category',
    'Sub-category',
    'Type',
    'Account',
    'To account',
    'Amount',
    'Net amount',
    'Currency',
    'Note',
  ];
  const rows = txs.map(t => [
    toISO(t.date),
    t.time,
    t.title,
    t.cat,
    t.sub ?? '',
    t.isCcPayment ? 'CC Payment' : t.isIncome ? 'Income' : t.isTransfer ? 'Transfer' : 'Expense',
    t.account,
    t.toAccount ?? '',
    t.amount,
    t.isIncome ? t.amount : t.net,
    opts.currency,
    opts.notes?.[t.id] ?? '',
  ]);
  return [header, ...rows].map(row => row.map(csvEscape).join(',')).join('\r\n');
}

/** Trigger a client-side CSV file download with UTF-8 BOM for clean Excel/Numbers opening. */
export function downloadCsv(csv: string, filename: string): void {
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

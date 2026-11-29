/**
 * The Bills list: everything you pay on repeat this cycle in one place — fixed bills you track, subscriptions
 * billed in a fixed category, and installments — each saying plainly whether it's counted yet.
 */
import { categoryByName } from '../data/categories';
import { merchantKey, type Bill, type Transaction } from '../data/transactions';
import type { Cycle } from './cycle';
import { sum } from './format';
import { subscriptionBills, type SubState, type Subscription } from './subscriptions';

export type SubBill = {
  id: string;
  name: string;
  category: string;
  /** Charged this cycle so far (already counted in spending). */
  charged: number;
  chargedOn: Date | null;
  /** This cycle's charges (their transaction ids), so the category's own row doesn't show them again. */
  chargeIds: string[];
  /** Still to come this cycle (set aside from what's left). */
  due: Bill[];
  /** charged + still due: what it costs this cycle. */
  amount: number;
  /** Its usual price (shown for a late one, which costs nothing this cycle until it charges). */
  price: number;
  /**
   * paid: charged, nothing more due · held: a charge is coming, so it's set aside (taken off what's left to spend)
   * · late: its date passed with no charge, so nothing's set aside until it shows up.
   */
  state: 'paid' | 'held' | 'late';
  lateSince?: Date;
};

/**
 * Subscriptions billed in a fixed category (Subscriptions, Phone & internet…), as rows of the Bills list. Ones in an
 * everyday category are set aside in that category instead (see CatView.due).
 */
export function subscriptionBillRows(
  subs: Record<string, Subscription>,
  states: Record<string, SubState>,
  charges: Map<string, Transaction[]>,
  cycle: Cycle,
  catOf: (id: string) => string,
): SubBill[] {
  const out: SubBill[] = [];
  for (const [id, sub] of Object.entries(subs)) {
    const st = states[id];
    if (sub.status === 'cancelled' || !st) continue;
    const category = catOf(id);
    const c = categoryByName(category);
    if (!c || c.type !== 'fixed' || c.auto) continue;
    const inCycle = (charges.get(id) ?? []).filter(t => t.date >= cycle.start && t.date <= cycle.end);
    const charged = sum(inCycle.map(t => t.amount));
    const due = subscriptionBills({ [id]: sub }, { [id]: st }, cycle, () => category);
    const late = st.state === 'late' && charged === 0;
    if (!charged && !due.length && !late) continue;
    out.push({
      id,
      name: sub.name,
      category,
      charged,
      chargedOn: inCycle[0]?.date ?? null,
      chargeIds: inCycle.map(t => t.id),
      due,
      amount: charged + sum(due.map(b => b.amount)),
      price: sub.amount,
      state: due.length ? 'held' : charged ? 'paid' : 'late',
      ...(late && st.next ? { lateSince: st.next } : {}),
    });
  }
  const rank = { late: 0, held: 1, paid: 2 } as const;
  return out.sort((a, z) => rank[a.state] - rank[z.state] || (a.due[0]?.date.getTime() ?? 0) - (z.due[0]?.date.getTime() ?? 0) || a.name.localeCompare(z.name));
}

/** Two names for the same merchant ("X" and "x corp"), as receipts would show them. */
export const sameMerchant = (a: string, b: string) => {
  const x = merchantKey(a);
  const y = merchantKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  // Containment only for names long enough not to match by accident (a one-letter "X" must match exactly).
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 3 && ` ${long} `.includes(` ${short} `);
};

/**
 * Unit tests for pay cycle calculation, weekend payday shifts, month-end clamping, and week indices.
 * Run with `npm run test:paycycle`.
 */
import assert from 'node:assert/strict';
import { DEFAULT_PAYDAY, getCycle, nextPaydayFor, paydayFor, paydaysFrom, paydayShiftInfo, setPaydayRule, weekOf } from './cycle';
import { toISO } from './format';

const day = (y: number, m: number, d: number) => new Date(y, m, d);

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log('ok  ', name);
};

test('paydayFor shifts weekend paydays before, after, or leaves them on same day', () => {
  // 25 Oct 2026 is a Sunday; 25 Jul 2026 is a Saturday.
  assert.equal(toISO(paydayFor({ day: 25, weekend: 'before' }, 2026, 9)), '2026-10-23');
  assert.equal(toISO(paydayFor({ day: 25, weekend: 'after' }, 2026, 9)), '2026-10-26');
  assert.equal(toISO(paydayFor({ day: 25, weekend: 'same' }, 2026, 9)), '2026-10-25');

  assert.equal(toISO(paydayFor({ day: 25, weekend: 'before' }, 2026, 6)), '2026-07-24');
  assert.equal(toISO(paydayFor({ day: 25, weekend: 'after' }, 2026, 6)), '2026-07-27');
});

test('paydayFor clamps day 31 to month end including leap February', () => {
  // Feb 2026 has 28 days (28 Feb 2026 is Saturday → Fri 27 with 'before').
  assert.equal(toISO(paydayFor({ day: 31, weekend: 'same' }, 2026, 1)), '2026-02-28');
  assert.equal(toISO(paydayFor({ day: 31, weekend: 'before' }, 2026, 1)), '2026-02-27');
  // Feb 2028 is leap year (29 Feb 2028 is Tuesday).
  assert.equal(toISO(paydayFor({ day: 31, weekend: 'before' }, 2028, 1)), '2028-02-29');
});

test('weekOf maps cycle day offsets into 0..3', () => {
  assert.equal(weekOf(0), 0);
  assert.equal(weekOf(6), 0);
  assert.equal(weekOf(7), 1);
  assert.equal(weekOf(14), 2);
  assert.equal(weekOf(21), 3);
  assert.equal(weekOf(30), 3);
});

test('getCycle computes exact boundaries on payday and day before payday', () => {
  setPaydayRule(DEFAULT_PAYDAY);
  try {
    // Oct 2026 payday is Fri 2026-10-23 (since 25th is Sunday); Nov 2026 payday is Wed 2026-11-25.
    const opening = getCycle(day(2026, 9, 23));
    assert.equal(toISO(opening.start), '2026-10-23');
    assert.equal(toISO(opening.next), '2026-11-25');
    assert.equal(toISO(opening.end), '2026-11-24');
    assert.equal(opening.dayN, 1);
    assert.equal(opening.dayIdx, 0);
    assert.equal(opening.cycleDays, 33);
    assert.equal(opening.daysLeft, 32);
    assert.equal(toISO(opening.dateOf(5)), '2026-10-28');
    assert.equal(opening.offsetOf(day(2026, 10, 24)), 32);

    const lastDay = getCycle(day(2026, 10, 24));
    assert.equal(toISO(lastDay.start), '2026-10-23');
    assert.equal(lastDay.dayN, 33);
    assert.equal(lastDay.daysLeft, 0);
    assert.equal(lastDay.weekIdx, 3);
  } finally {
    setPaydayRule(DEFAULT_PAYDAY);
  }
});

test('nextPaydayFor, paydaysFrom, and setPaydayRule handle year rollovers and input bounds', () => {
  assert.equal(toISO(nextPaydayFor({ day: 25, weekend: 'same' }, day(2026, 11, 25))), '2027-01-25');
  assert.equal(toISO(nextPaydayFor({ day: 25, weekend: 'same' }, day(2026, 11, 24))), '2026-12-25');

  setPaydayRule({ day: 99, weekend: 'after' });
  try {
    // Under day=31 + weekend='after', Oct 31 (Sat) shifts to Mon Nov 2, so Nov 1 sits inside Sep 30's cycle.
    assert.deepEqual(paydaysFrom(day(2026, 10, 1), 3).map(toISO), ['2026-09-30', '2026-11-02', '2026-11-30']);
    // Starting on Nov 30 advances cleanly across Dec 31 (Thu) and Jan 31 (Sun -> Mon Feb 1).
    assert.deepEqual(paydaysFrom(day(2026, 10, 30), 3).map(toISO), ['2026-11-30', '2026-12-31', '2027-02-01']);

    setPaydayRule({ day: -5 });
    assert.equal(toISO(paydayFor({ day: 1, weekend: 'before' }, 2026, 10)), '2026-10-30');
    const shift = paydayShiftInfo(day(2026, 9, 30), { day: 1, weekend: 'before' });
    assert.equal(shift.shifted, true);
    assert.equal(toISO(shift.rawDate), '2026-11-01');
  } finally {
    setPaydayRule(DEFAULT_PAYDAY);
  }
});

console.log(`\nall passed (${passed})`);

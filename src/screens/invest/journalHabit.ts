import type { JournalEntry } from '../../lib/journal';
import { localIsoDate } from './tradeFilter';

export type HabitLevel = 0 | 1 | 2 | 3;

export type HabitDay = {
  iso: string;
  label: string;
  digitalCount: number;
  paper: boolean;
  level: HabitLevel;
  future: boolean;
};

export type JournalHabitGrid = {
  weeks: HabitDay[][];
  months: { label: string; col: number }[];
  currentStreak: number;
  bestStreak: number;
  totalActiveDays: number;
  todayIso: string;
  todayLoggedDigital: boolean;
  todayLoggedPaper: boolean;
  last7Days: HabitDay[];
  last14Days: HabitDay[];
};

/** Toggle a YYYY-MM-DD date in the synced paper-journal list, keeping sorted unique order. */
export function togglePaperDate(dates: readonly string[] | undefined, iso: string): string[] {
  const clean = iso.trim();
  if (!clean) return [...(dates ?? [])];
  const set = new Set(dates ?? []);
  if (set.has(clean)) set.delete(clean);
  else set.add(clean);
  return Array.from(set).sort();
}

const fmtFullDay = (d: Date): string =>
  d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

const fmtMonthShort = (d: Date): string =>
  d.toLocaleDateString('en-GB', { month: 'short' });

const startOfIsoWeek = (d: Date): Date => {
  const day = d.getDay(); // 0=Sun..6=Sat
  const diffToMon = (day + 6) % 7;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - diffToMon);
};

const addDays = (d: Date, n: number): Date =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/**
 * Builds a Monday–Sunday GitHub-style daily investing habit grid combining digital Journal entries
 * and physical "Logged on paper" check-ins.
 */
export function buildJournalHabitGrid(
  entries: readonly JournalEntry[],
  paperDates: readonly string[],
  opts?: { weeks?: number; now?: Date },
): JournalHabitGrid {
  const numWeeks = Math.max(4, opts?.weeks ?? 52);
  const now = opts?.now ?? new Date();
  const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayIso = localIsoDate(todayMid);

  const digitalByIso = new Map<string, number>();
  for (const e of entries) {
    const dt = new Date(e.createdAt);
    if (Number.isNaN(dt.getTime())) continue;
    const iso = localIsoDate(dt);
    digitalByIso.set(iso, (digitalByIso.get(iso) ?? 0) + 1);
  }
  const paperSet = new Set(paperDates);

  const curWeekStart = startOfIsoWeek(todayMid);
  const firstWeekStart = addDays(curWeekStart, -(numWeeks - 1) * 7);

  const weeks: HabitDay[][] = [];
  const flatActive: HabitDay[] = [];
  const months: { label: string; col: number }[] = [];
  let prevMonth = -1;
  let lastMonthCol = -99;

  for (let w = 0; w < numWeeks; w++) {
    const weekStart = addDays(firstWeekStart, w * 7);
    const col: HabitDay[] = [];
    for (let r = 0; r < 7; r++) {
      const d = addDays(weekStart, r);
      const iso = localIsoDate(d);
      const future = iso > todayIso;
      const digitalCount = future ? 0 : (digitalByIso.get(iso) ?? 0);
      const paper = future ? false : paperSet.has(iso);
      let level: HabitLevel = 0;
      if (!future) {
        if (digitalCount >= 2 || (digitalCount >= 1 && paper)) level = 3;
        else if (digitalCount >= 1) level = 2;
        else if (paper) level = 1;
      }
      const cell: HabitDay = {
        iso,
        label: fmtFullDay(d),
        digitalCount,
        paper,
        level,
        future,
      };
      col.push(cell);
      if (!future) flatActive.push(cell);
    }
    weeks.push(col);

    // Emit month labels cleanly even when the 1st of a month (e.g. Dec 1) lands mid-week.
    if (w === 0) {
      months.push({ label: fmtMonthShort(weekStart), col: 0 });
      prevMonth = weekStart.getMonth();
      lastMonthCol = 0;
    } else {
      for (let r = 0; r < 7; r++) {
        const day = addDays(weekStart, r);
        if (localIsoDate(day) > todayIso) break;
        const m = day.getMonth();
        if (m !== prevMonth) {
          prevMonth = m;
          const label = fmtMonthShort(day);
          if (months.length === 1 && months[0].col === 0 && w <= 2) {
            months[0] = { label, col: w };
            lastMonthCol = w;
          } else if (w - lastMonthCol >= 2) {
            months.push({ label, col: w });
            lastMonthCol = w;
          }
          break;
        }
      }
    }
  }

  let totalActiveDays = 0;
  let bestStreak = 0;
  let running = 0;
  for (const d of flatActive) {
    if (d.level > 0) {
      totalActiveDays++;
      running++;
      if (running > bestStreak) bestStreak = running;
    } else {
      running = 0;
    }
  }

  // Current streak: count backwards from today (or from yesterday if today hasn't been logged yet).
  let currentStreak = 0;
  if (flatActive.length > 0) {
    let idx = flatActive.length - 1;
    if (flatActive[idx].iso === todayIso && flatActive[idx].level === 0) {
      idx--;
    }
    while (idx >= 0 && flatActive[idx].level > 0) {
      currentStreak++;
      idx--;
    }
  }

  const todayCell = flatActive.find(d => d.iso === todayIso);
  return {
    weeks,
    months,
    currentStreak,
    bestStreak,
    totalActiveDays,
    todayIso,
    todayLoggedDigital: (todayCell?.digitalCount ?? 0) > 0,
    todayLoggedPaper: !!todayCell?.paper,
    last7Days: flatActive.slice(-7),
    last14Days: flatActive.slice(-14),
  };
}

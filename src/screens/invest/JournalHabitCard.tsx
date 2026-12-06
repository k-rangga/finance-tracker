import { memo, useState } from 'react';
import s from '../../styles/ui.module.css';
import { IC, Icon } from '../../components/Icon';
import { C, plInk } from '../../lib/tokens';
import type { HabitDay, JournalHabitGrid } from './journalHabit';

/**
 * Isolated, memoized Daily Journal Habit Card + Today's Unjournaled Nudge.
 * Owns `hoveredDay` locally so hovering across the 238 squares never re-renders the entry list.
 */
export const JournalHabitCard = memo(function JournalHabitCard({
  habit,
  todayUnjournaledCount,
  todayTickers,
  todayPnlText,
  todayPnlValue,
  onTogglePaper,
  onJournalToday,
  onPreloadEditor,
}: {
  habit: JournalHabitGrid;
  todayUnjournaledCount: number;
  todayTickers: string;
  todayPnlText: string;
  todayPnlValue: number;
  onTogglePaper: (iso: string) => void;
  onJournalToday: () => void;
  onPreloadEditor?: () => void;
}) {
  const [hoveredDay, setHoveredDay] = useState<HabitDay | null>(null);

  return (
    <section className={s.subHabitCard} aria-label="Daily investing journal habit">
      <div className={s.subHabitHead}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 13.5 }}>Daily journal habit</strong>
          <span className={s.caption} style={{ fontVariantNumeric: 'tabular-nums' }}>
            {habit.currentStreak > 0 ? `${habit.currentStreak}d streak · ` : ''}
            {habit.totalActiveDays} {habit.totalActiveDays === 1 ? 'day' : 'days'} logged
          </span>
        </div>
        <button
          type="button"
          className={s.subPaperBtn}
          data-on={habit.todayLoggedPaper || undefined}
          aria-pressed={habit.todayLoggedPaper}
          onClick={() => onTogglePaper(habit.todayIso)}
        >
          {habit.todayLoggedPaper && <Icon d={IC.check} size={12} strokeWidth={2.3} />}
          <span>{habit.todayLoggedPaper ? 'Paper logged today' : 'Logged on paper'}</span>
        </button>
      </div>

      <div className={s.subHabitScroll}>
        <div className={s.subHabitInner}>
          <div className={s.subHabitMonths} style={{ gridTemplateColumns: `repeat(${habit.weeks.length}, minmax(11px, 1fr))` }}>
            {habit.months.map(m => (
              <span key={`${m.label}-${m.col}`} className={s.subHabitMonthLbl} style={{ gridColumnStart: m.col + 1 }}>
                {m.label}
              </span>
            ))}
          </div>
          <div
            className={s.subHabitGrid}
            style={{ gridTemplateColumns: `repeat(${habit.weeks.length}, minmax(11px, 1fr))` }}
            role="grid"
            aria-label="Journal activity heatmap"
          >
            {habit.weeks.map((week, wi) => (
              <div key={wi} className={s.subHabitCol}>
                {week.map(day => {
                  const summaryText = day.future
                    ? `${day.label} (upcoming)`
                    : day.digitalCount > 0 && day.paper
                      ? `${day.label}: ${day.digitalCount} ${day.digitalCount === 1 ? 'entry' : 'entries'} + paper`
                      : day.digitalCount > 0
                        ? `${day.label}: ${day.digitalCount} ${day.digitalCount === 1 ? 'entry' : 'entries'}`
                        : day.paper
                          ? `${day.label}: Logged on paper`
                          : `${day.label}: No log`;
                  return (
                    <button
                      key={day.iso}
                      type="button"
                      disabled={day.future}
                      aria-label={summaryText}
                      title={day.future ? undefined : `${summaryText} (click to toggle paper)`}
                      className={s.subHabitCell}
                      data-level={day.level}
                      data-today={day.iso === habit.todayIso || undefined}
                      onMouseEnter={() => setHoveredDay(day)}
                      onMouseLeave={() => setHoveredDay(cur => (cur?.iso === day.iso ? null : cur))}
                      onFocus={() => setHoveredDay(day)}
                      onBlur={() => setHoveredDay(cur => (cur?.iso === day.iso ? null : cur))}
                      onClick={() => onTogglePaper(day.iso)}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className={s.subHabitFoot}>
        {hoveredDay && !hoveredDay.future ? (
          <span>
            <strong style={{ color: C.text }}>{hoveredDay.label}</strong>
            {' · '}
            {hoveredDay.digitalCount > 0 && hoveredDay.paper
              ? `${hoveredDay.digitalCount} ${hoveredDay.digitalCount === 1 ? 'entry' : 'entries'} + paper`
              : hoveredDay.digitalCount > 0
                ? `${hoveredDay.digitalCount} ${hoveredDay.digitalCount === 1 ? 'entry' : 'entries'}`
                : hoveredDay.paper
                  ? 'Logged on paper'
                  : 'No log — click to mark paper'}
          </span>
        ) : (
          <>
            <span className={s.subHabitLegend}>
              <span>Less</span>
              <span className={s.subHabitLegendSq} data-level={0} />
              <span className={s.subHabitLegendSq} data-level={1} />
              <span className={s.subHabitLegendSq} data-level={2} />
              <span className={s.subHabitLegendSq} data-level={3} />
              <span>More</span>
            </span>
            <span>Click any square for paper check-in</span>
          </>
        )}
      </div>

      {todayUnjournaledCount > 0 && (
        <div className={s.subHabitTodayRow}>
          <span className={s.subTodayMeta}>
            <strong>
              {todayUnjournaledCount} unjournaled {todayUnjournaledCount === 1 ? 'trade' : 'trades'} today
            </strong>
            <span className={s.caption}>
              {todayTickers}
              {' · '}
              <strong style={{ color: plInk(todayPnlValue), fontVariantNumeric: 'tabular-nums' }}>
                {todayPnlText}
              </strong>
            </span>
          </span>
          <button
            type="button"
            className={s.btnPrimarySm}
            onMouseEnter={onPreloadEditor}
            onFocus={onPreloadEditor}
            onClick={onJournalToday}
          >
            <Icon d={IC.edit} size={13} /> Journal today
          </button>
        </div>
      )}
    </section>
  );
});

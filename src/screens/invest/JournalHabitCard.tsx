import { memo, useState } from 'react';
import s from '../../styles/ui.module.css';
import { IC, Icon } from '../../components/Icon';
import { storage } from '../../lib/storage';
import { C, plInk } from '../../lib/tokens';
import type { HabitDay, JournalHabitGrid } from './journalHabit';

const HABIT_EXPANDED_KEY = 'maxie.journalHabitExpanded';

/**
 * Isolated, memoized Daily Journal Habit Strip + Expandable Heatmap + Today's Unjournaled Nudge.
 * Defaults to a sleek 1-line strip above the Substack feed and expands into a crisp 12px GitHub grid.
 */
export const JournalHabitCard = memo(function JournalHabitCard({
  habit,
  todayUnjournaledCount,
  todayTickers,
  todayPnlText,
  todayPnlValue,
  todayPnlNeutral = false,
  rangeWeeks,
  onRangeWeeksChange,
  selectedDate,
  onSelectDate,
  onTogglePaper,
  onJournalToday,
  onPreloadEditor,
}: {
  habit: JournalHabitGrid;
  todayUnjournaledCount: number;
  todayTickers: string;
  todayPnlText: string;
  todayPnlValue: number;
  todayPnlNeutral?: boolean;
  rangeWeeks: 20 | 34;
  onRangeWeeksChange: (weeks: 20 | 34) => void;
  selectedDate: string | null;
  onSelectDate: (iso: string | null) => void;
  onTogglePaper: (iso: string) => void;
  onJournalToday: () => void;
  onPreloadEditor?: () => void;
}) {
  const [hoveredDay, setHoveredDay] = useState<HabitDay | null>(null);
  const [expanded, setExpanded] = useState(() => storage.getRaw(HABIT_EXPANDED_KEY) === '1');

  const toggleExpanded = () => {
    setExpanded(prev => {
      const next = !prev;
      storage.setRaw(HABIT_EXPANDED_KEY, next ? '1' : '0');
      return next;
    });
  };

  return (
    <section className={s.subHabitCard} aria-label="Daily investing journal habit">
      <div className={s.subHabitHead}>
        <div className={s.subHabitTitleGroup}>
          <button
            type="button"
            className={s.subHabitTitleBtn}
            aria-expanded={expanded}
            onClick={toggleExpanded}
          >
            <strong>Daily habit</strong>
            <Icon
              d={IC.chevDown}
              size={13}
              color={C.textMuted}
              style={{ transform: expanded ? 'none' : 'rotate(-90deg)', transition: 'transform 140ms ease' }}
            />
          </button>
          <span className={s.caption} style={{ fontVariantNumeric: 'tabular-nums' }}>
            {habit.currentStreak > 0 ? `${habit.currentStreak}d streak · ` : ''}
            {habit.totalActiveDays} {habit.totalActiveDays === 1 ? 'day' : 'days'}
          </span>
          {!expanded && habit.last7Days.length > 0 && (
            <span className={s.subHabitMiniDots} aria-label="Last 7 days journal activity">
              {habit.last7Days.map(day => (
                <button
                  key={day.iso}
                  type="button"
                  disabled={day.future}
                  className={s.subHabitMiniDotBtn}
                  data-level={day.level}
                  data-today={day.iso === habit.todayIso || undefined}
                  data-selected={selectedDate === day.iso || undefined}
                  aria-label={`${day.label}: ${
                    day.digitalCount > 0
                      ? `${day.digitalCount} ${day.digitalCount === 1 ? 'entry' : 'entries'}`
                      : day.paper
                        ? 'Logged on paper'
                        : 'No log'
                  }`}
                  title={`${day.label}: ${
                    day.digitalCount > 0
                      ? `${day.digitalCount} ${day.digitalCount === 1 ? 'entry' : 'entries'} (click to filter)`
                      : day.paper
                        ? 'Logged on paper (click to unmark)'
                        : 'No log (click to mark paper)'
                  }`}
                  onClick={() => {
                    if (day.digitalCount > 0) onSelectDate(selectedDate === day.iso ? null : day.iso);
                    else onTogglePaper(day.iso);
                  }}
                />
              ))}
            </span>
          )}
        </div>

        <div className={s.subHabitControls}>
          {expanded && (
            <div className={s.sxMiniSeg} role="group" aria-label="Habit history range">
              <button type="button" aria-pressed={rangeWeeks === 20} onClick={() => onRangeWeeksChange(20)}>
                4M
              </button>
              <button type="button" aria-pressed={rangeWeeks === 34} onClick={() => onRangeWeeksChange(34)}>
                8M
              </button>
            </div>
          )}
          <button
            type="button"
            className={s.subPaperBtn}
            data-on={habit.todayLoggedPaper || undefined}
            aria-pressed={habit.todayLoggedPaper}
            onClick={() => onTogglePaper(habit.todayIso)}
          >
            {habit.todayLoggedPaper && <Icon d={IC.check} size={12} strokeWidth={2.3} />}
            <span>{habit.todayLoggedPaper ? 'Logged on paper' : 'Paper check-in'}</span>
          </button>
        </div>
      </div>

      {expanded && (
        <>
          <div className={s.subHabitBody}>
            <div className={s.subHabitWeekdays} aria-hidden="true">
              <span style={{ gridRow: 1 }}>M</span>
              <span style={{ gridRow: 3 }}>W</span>
              <span style={{ gridRow: 5 }}>F</span>
            </div>
            <div className={s.subHabitScroll}>
              <div className={s.subHabitInner}>
                <div
                  className={s.subHabitMonths}
                  style={{ gridTemplateColumns: `repeat(${habit.weeks.length}, 12px)` }}
                >
                  {habit.months.map(m => (
                    <span
                      key={`${m.label}-${m.col}`}
                      className={s.subHabitMonthLbl}
                      style={{ gridColumnStart: m.col + 1 }}
                    >
                      {m.label}
                    </span>
                  ))}
                </div>
                <div
                  className={s.subHabitGrid}
                  style={{ gridTemplateColumns: `repeat(${habit.weeks.length}, 12px)` }}
                  role="grid"
                  aria-label="Journal activity heatmap"
                >
                  {habit.weeks.map((week, wi) => (
                    <div key={wi} className={s.subHabitCol}>
                      {week.map(day => {
                        const isDigital = day.digitalCount > 0;
                        const isSelected = selectedDate === day.iso;
                        const summaryText = day.future
                          ? `${day.label} (upcoming)`
                          : isDigital && day.paper
                            ? `${day.label}: ${day.digitalCount} ${day.digitalCount === 1 ? 'entry' : 'entries'} + paper`
                            : isDigital
                              ? `${day.label}: ${day.digitalCount} ${day.digitalCount === 1 ? 'entry' : 'entries'}`
                              : day.paper
                                ? `${day.label}: Logged on paper`
                                : `${day.label}: No log`;
                        const hintText = isDigital
                          ? isSelected
                            ? 'click to clear filter'
                            : 'click to filter entries'
                          : 'click to toggle paper';
                        return (
                          <button
                            key={day.iso}
                            type="button"
                            disabled={day.future}
                            aria-label={summaryText}
                            aria-pressed={isDigital ? isSelected : day.paper}
                            title={day.future ? undefined : `${summaryText} (${hintText})`}
                            className={s.subHabitCell}
                            data-level={day.level}
                            data-today={day.iso === habit.todayIso || undefined}
                            data-selected={isSelected || undefined}
                            onMouseEnter={() => setHoveredDay(day)}
                            onMouseLeave={() => setHoveredDay(cur => (cur?.iso === day.iso ? null : cur))}
                            onFocus={() => setHoveredDay(day)}
                            onBlur={() => setHoveredDay(cur => (cur?.iso === day.iso ? null : cur))}
                            onClick={() => {
                              if (isDigital) onSelectDate(isSelected ? null : day.iso);
                              else onTogglePaper(day.iso);
                            }}
                          />
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className={s.subHabitFoot}>
            {hoveredDay && !hoveredDay.future ? (
              <span>
                <strong style={{ color: C.text }}>{hoveredDay.label}</strong>
                {' · '}
                {hoveredDay.digitalCount > 0 && hoveredDay.paper
                  ? `${hoveredDay.digitalCount} ${hoveredDay.digitalCount === 1 ? 'entry' : 'entries'} + paper · click to ${selectedDate === hoveredDay.iso ? 'clear filter' : 'filter'}`
                  : hoveredDay.digitalCount > 0
                    ? `${hoveredDay.digitalCount} ${hoveredDay.digitalCount === 1 ? 'entry' : 'entries'} · click to ${selectedDate === hoveredDay.iso ? 'clear filter' : 'filter'}`
                    : hoveredDay.paper
                      ? 'Logged on paper · click to unmark'
                      : 'No log · click to mark paper'}
              </span>
            ) : (
              <span className={s.subHabitLegend}>
                <span>Less</span>
                <span className={s.subHabitLegendSq} data-level={0} />
                <span className={s.subHabitLegendSq} data-level={1} />
                <span className={s.subHabitLegendSq} data-level={2} />
                <span className={s.subHabitLegendSq} data-level={3} />
                <span>More</span>
              </span>
            )}
          </div>
        </>
      )}

      {todayUnjournaledCount > 0 && (
        <div className={s.subHabitTodayRow}>
          <span className={s.subTodayMeta}>
            <strong>
              {todayUnjournaledCount} unjournaled {todayUnjournaledCount === 1 ? 'trade' : 'trades'} today
            </strong>
            <span className={s.caption}>
              {todayTickers}
              {' · '}
              <strong
                style={{
                  color: todayPnlNeutral ? C.textMuted : plInk(todayPnlValue),
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {todayPnlText}
              </strong>
            </span>
          </span>
          <button
            type="button"
            className={s.subTodayBtn}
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

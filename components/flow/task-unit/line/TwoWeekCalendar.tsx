'use client';
// r4-calendar-same-place: shared 2-week calendar strip (this week + next week) with 오늘·내일 chips above
// and in-place month calendar switching ('달력에서 더 먼 날' ↔ '2주로 돌아가기'). Used by both '언제' and '⋯'.
import { useState } from 'react';
import { addDays } from '../../../../lib/flow/task-unit/compute/dates';
import {
  calendarDayAria,
  isCalendarDayDisabled,
  monthGridDays,
  shiftMonthStart,
  twoWeekDays,
  twoWeekRangeLabel,
} from '../../../../lib/flow/task-unit/compute/when-direct';
import s from './TwoWeekCalendar.module.css';

const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'] as const;

export type CalendarExtraChip = {
  key: string;
  label: string;
  on?: boolean;
  disabled?: boolean;
  run: () => void;
};

export type TwoWeekCalendarProps = {
  today: string;
  selectedDay: string | null;
  /** Past dates are tappable only for undone tasks (true when status !== 'done'). */
  allowPast?: boolean;
  maxDay?: string | null;
  /** Keep 오늘·내일 chips above the 2-week calendar (default true). */
  showQuickChips?: boolean;
  extraChips?: readonly CalendarExtraChip[];
  initialMonthOpen?: boolean;
  onPickDay: (day: string) => void;
  disabled?: boolean;
};

export function TwoWeekCalendar({
  today,
  selectedDay,
  allowPast = true,
  maxDay = null,
  showQuickChips = true,
  extraChips,
  initialMonthOpen = false,
  onPickDay,
  disabled = false,
}: TwoWeekCalendarProps) {
  const [monthOpen, setMonthOpen] = useState(initialMonthOpen);
  const defaultMonth = (selectedDay ?? today).slice(0, 7) + '-01';
  const [month, setMonth] = useState(defaultMonth);

  const tomorrow = addDays(today, 1);
  const days14 = twoWeekDays(today);
  const grid = monthOpen ? monthGridDays(month) : null;

  const renderDay = (day: string) => {
    const isToday = day === today;
    const off = disabled || isCalendarDayDisabled(day, today, { allowPast, maxDay });
    const cls = [s.day, isToday && s.today].filter(Boolean).join(' ') || undefined;
    return (
      <button
        key={day}
        type="button"
        className={cls}
        data-when-day={day}
        aria-label={calendarDayAria(day)}
        aria-current={isToday ? 'date' : undefined}
        aria-pressed={selectedDay === day ? 'true' : 'false'}
        disabled={off}
        onClick={() => onPickDay(day)}
      >
        {Number(day.slice(8, 10))}
      </button>
    );
  };

  return (
    <div className={s.wrap} data-when-cal={monthOpen ? 'month' : '2week'}>
      {showQuickChips && (
        <div className={s.quick} role="group" aria-label="빠른 날짜">
          <button
            type="button"
            className={s.chip}
            data-when-chip="today"
            aria-pressed={selectedDay === today ? 'true' : 'false'}
            disabled={disabled || (!!maxDay && today > maxDay)}
            onClick={() => onPickDay(today)}
          >
            오늘
          </button>
          <button
            type="button"
            className={s.chip}
            data-when-chip="tomorrow"
            aria-pressed={selectedDay === tomorrow ? 'true' : 'false'}
            disabled={disabled || (!!maxDay && tomorrow > maxDay)}
            onClick={() => onPickDay(tomorrow)}
          >
            내일
          </button>
        </div>
      )}

      {monthOpen && grid ? (
        <div className={s.monthBox} data-when-cal-month-view="">
          <div className={s.monHead}>
            <button
              type="button"
              className={s.monNav}
              aria-label="지난달 보기"
              onClick={() => setMonth(m => shiftMonthStart(m, -1))}
            >
              ‹
            </button>
            <b data-when-cal-month="">{grid.label}</b>
            <button
              type="button"
              className={s.monNav}
              aria-label="다음 달 보기"
              onClick={() => setMonth(m => shiftMonthStart(m, 1))}
            >
              ›
            </button>
          </div>
          <div className={s.grid} role="group" aria-label={grid.label + ' 달력'}>
            {WEEKDAYS.map(wd => (
              <span key={wd} className={s.wd} aria-hidden="true">
                {wd}
              </span>
            ))}
            {Array.from({ length: grid.leadingBlanks }, (_, i) => (
              <span key={'b' + i} aria-hidden="true" />
            ))}
            {grid.days.map(renderDay)}
          </div>
          <div className={s.foot}>
            <button
              type="button"
              className={s.link}
              data-when-chip="two-week"
              onClick={() => setMonthOpen(false)}
            >
              2주로 돌아가기
            </button>
            {extraChips?.map(c => (
              <button
                key={c.key}
                type="button"
                className={s.link}
                data-when-chip={c.key}
                aria-pressed={c.on !== undefined ? (c.on ? 'true' : 'false') : undefined}
                disabled={disabled || c.disabled}
                onClick={c.run}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className={s.stripBox} data-when-cal-two-week="">
          <p className={s.range} data-when-cal-range="">
            {twoWeekRangeLabel(today)}
          </p>
          <div className={s.grid} role="group" aria-label="2주 달력">
            {WEEKDAYS.map(wd => (
              <span key={wd} className={s.wd} aria-hidden="true">
                {wd}
              </span>
            ))}
            {days14.map(renderDay)}
          </div>
          <div className={s.foot}>
            <button
              type="button"
              className={s.link}
              data-when-chip="pick"
              aria-expanded="false"
              onClick={() => {
                setMonth(defaultMonth);
                setMonthOpen(true);
              }}
            >
              달력에서 더 먼 날 ▾
            </button>
            {extraChips?.map(c => (
              <button
                key={c.key}
                type="button"
                className={s.link}
                data-when-chip={c.key}
                aria-pressed={c.on !== undefined ? (c.on ? 'true' : 'false') : undefined}
                disabled={disabled || c.disabled}
                onClick={c.run}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

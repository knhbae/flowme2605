'use client';
// 년 보기 tiles: a month per tile with what is left or finished, and its small calendar. Loaded when 년 is first opened, not
// with the first page (Codex 4차 FIX 5, G-02); CalendarV12 draws them inside its 년 보기.
import { useMemo } from 'react';
import { yearMonthLabel, yearMonths, type YearMonth } from '../../../../lib/flow/task-unit/compute/calendar-year';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { calendarDayTone } from './CalendarV12';
import cal from './CalendarV12.module.css';

/** 년 보기 month tile's small calendar (next12 r1 FIX 1): one bar per day, edged in the month grid's day colour (no names, no
 * numbers: the bars are 5px tall). */
export function YearMini({ m }: { m: YearMonth }) {
  return <span className={cal.mini} aria-hidden="true">{Array.from({ length: m.lead }, (_, i) => <i key={'x' + i} data-c="x"/>)}
    {m.days.map((c, i) => <i key={i} data-c={c ?? undefined} data-day-tone={calendarDayTone(m.month + '-' + String(i + 1).padStart(2, '0'))}/>)}</span>;
}

export function YearMonths({ year, tasks, scope, today, missed, pick }: {
  year: string; tasks: readonly TuTask[]; scope: string | null; today: string;
  missed: readonly { day: string; folderId: string | null }[];
  /** A tile picked: the day to show (today in this month, else the 1st), back to the month. */
  pick: (day: string) => void;
}) {
  const months = useMemo(() => yearMonths(year, tasks, scope, today, missed), [year, tasks, scope, today, missed]);
  return <>
    <div className={cal.months}>{months.map(m => {
      const label = yearMonthLabel(m);
      return <button type="button" key={m.month} data-current={m.current} data-past={m.past}
        aria-label={Number(m.month.slice(5)) + '월' + (label ? ' · ' + label : '') + (m.late ? ' · 밀림 ' + m.late : '')}
        onClick={() => pick(m.current ? today : m.month + '-01')}>
        <strong>{Number(m.month.slice(5))}월</strong>
        <small>{label}{m.late > 0 && <>{label ? ' · ' : ''}<i>밀림 {m.late}</i></>}</small>
        <YearMini m={m} />
      </button>;
    })}</div>
    <ul className={cal.yearKeys} aria-label="년 보기 표시의 뜻"><li><i style={{ background: 'var(--v4-acc)' }}/>남은 일</li>
      <li><i style={{ background: '#b9c3c0' }}/>끝낸 날</li><li><i style={{ background: '#c2853a' }}/>밀린 일이 있는 날</li></ul>
  </>;
}

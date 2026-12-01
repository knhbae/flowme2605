'use client';
// today-v5 #7 (12/1, preview accounts): picking a far date. The month title '2027년 3월 ▾' opens this year/month grid (a year
// row with ‹ › and 12 month buttons), so a date a year away takes two or three taps instead of paging month by month; and the
// quick chips 오늘 · 내일 · 다음 주 · 다음 달 where a picker had none. Lives in the v4 parts chunk (PhoneCalendarSheet imports it;
// DateSheet, on the first load, reaches it through v4Part). Selected = light background + outline + ✓ (parts rules v1.3).
import { useState } from 'react';
import { dateQuickChips, monthStart, YEAR_SPAN, yearRowStart, type DateQuickKey } from '../../../../lib/flow/task-unit/compute/date-pick';
import s from './DatePick.module.css';

/** The class for the month title button '2027년 3월 ▾' that opens the grid (kept here so its look lives with the grid). */
export const ymTitleClass = s.title;

export function YearMonthGrid({ month, today, onPick }: {
  /** The month on show ('YYYY-MM-…'); its year is picked first and its month is marked. */
  month: string; today: string;
  /** A month button: 'YYYY-MM-01'. */
  onPick: (month: string) => void;
}) {
  const viewYear = Number(month.slice(0, 4)), viewMonth = Number(month.slice(5, 7));
  const thisYear = Number(today.slice(0, 4)), thisMonth = Number(today.slice(5, 7));
  const [year, setYear] = useState(viewYear);
  const [start, setStart] = useState(() => yearRowStart(viewYear, thisYear));
  const years = Array.from({ length: YEAR_SPAN }, (_, i) => start + i);
  return <div className={s.grid} role="group" aria-label="해와 달 고르기" data-dp-ym="">
    <p className={s.gl}>해</p>
    <div className={s.yrow}>
      <button type="button" className={s.arw} aria-label="앞 해들" disabled={start - YEAR_SPAN < 1}
        onClick={() => setStart(start - YEAR_SPAN)}>‹</button>
      {years.map(y => <button type="button" key={y} className={s.chip} data-dp-year={y} aria-pressed={y === year}
        aria-current={y === thisYear ? 'date' : undefined} onClick={() => setYear(y)}>{y}</button>)}
      <button type="button" className={s.arw} aria-label="뒤 해들" disabled={start + YEAR_SPAN > 9999 - YEAR_SPAN}
        onClick={() => setStart(start + YEAR_SPAN)}>›</button>
    </div>
    <p className={s.gl}>달</p>
    <div className={s.mgrid}>
      {Array.from({ length: 12 }, (_, i) => i + 1).map(m => <button type="button" key={m} className={s.chip} data-dp-month={monthStart(year, m)}
        aria-pressed={year === viewYear && m === viewMonth} aria-current={year === thisYear && m === thisMonth ? 'date' : undefined}
        aria-label={year + '년 ' + m + '월 보기'} onClick={() => onPick(monthStart(year, m))}>{m}월</button>)}
    </div>
  </div>;
}

export function DateQuickChips({ today, value, onPick, keys, maxDay }: {
  today: string;
  /** The day now chosen (its chip shows ✓). */
  value: string | null;
  onPick: (day: string) => void;
  /** Which chips (default all four). */
  keys?: readonly DateQuickKey[];
  maxDay?: string | null;
}) {
  const chips = dateQuickChips(today).filter(chip => !keys || keys.includes(chip.key));
  return <div className={s.quick} role="group" aria-label="빠른 날짜" data-dp-quick="">
    {chips.map(chip => <button type="button" key={chip.key} className={s.chip} data-dp-chip={chip.key} aria-pressed={value === chip.date}
      disabled={!!maxDay && chip.date > maxDay} onClick={() => onPick(chip.date)}>{chip.label}</button>)}
  </div>;
}

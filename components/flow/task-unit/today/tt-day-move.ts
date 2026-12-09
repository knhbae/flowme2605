// 시간표 다른 날로 v1.1 (12/9, timetable-move-mockup v1.1 장면 a): what the block sheet's '다른 날로' sheet shows and says.
// The move itself is the lifted block's other-day drop (ttMoveDay / ttDetachOnce) at the block's own time, so its saves,
// 되돌리기 and the follow-move question are the ones already in use; this file only words the days and the notice.
import { addDays, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { hm } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { euroRo, monthDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import { monthGrid, monthOf } from '../../../../lib/flow/task-unit/compute/workspace';

const WD = '월화수목금토일';
/** "목". */
export const ttWeekday = (date: string) => WD[weekday(date) - 1];
/** "12.10 목". */
export const ttDotDay = (date: string) => `${Number(date.slice(5, 7))}.${Number(date.slice(8))} ${ttWeekday(date)}`;

export type TtDayChip = { key: 'tomorrow' | 'after' | 'next-week'; label: string; sub: string; date: string };

/** 내일 · 모레 (from today) · 다음 주 같은 요일 (from the block's day). A chip on the block's own day is not offered. */
export function ttDayChips(today: string, fromDay: string): TtDayChip[] {
  const next = addDays(fromDay, 7);
  const chips: TtDayChip[] = [
    { key: 'tomorrow', label: '내일', sub: ttDotDay(addDays(today, 1)), date: addDays(today, 1) },
    { key: 'after', label: '모레', sub: ttDotDay(addDays(today, 2)), date: addDays(today, 2) },
    { key: 'next-week', label: `다음 주 ${ttWeekday(next)}`, sub: `${Number(next.slice(5, 7))}.${Number(next.slice(8))}`, date: next },
  ];
  return chips.filter((c, i) => c.date !== fromDay && chips.findIndex(o => o.date === c.date) === i);
}

/** A day the sheet can move to: today or later, and not the day the block is on. */
export const ttDayPickable = (date: string, today: string, fromDay: string) => date >= today && date !== fromDay;

/** The month's weeks (Monday first) for the sheet's calendar; days of the next or previous month are null. */
export function ttMonthWeeks(month: string): (string | null)[][] {
  const m = monthOf(month);
  const days = monthGrid(m).map(d => (monthOf(d) === m ? d : null));
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}

/** "2026년 12월". */
export const ttMonthTitle = (month: string) => `${month.slice(0, 4)}년 ${Number(month.slice(5, 7))}월`;

/** The notice: "12월 17일 (목) 14:00으로 옮겼어요" (the day and the time in words, as the mockup's toast). */
export function ttMovedText(date: string, minute: number): string {
  const time = hm(minute);
  return `${monthDay(date)} (${ttWeekday(date)}) ${time}${euroRo(time)} 옮겼어요`;
}

/** "12월 17일 목요일" for a calendar day's label. */
export const ttDayAria = (date: string) => `${monthDay(date)} ${ttWeekday(date)}요일`;

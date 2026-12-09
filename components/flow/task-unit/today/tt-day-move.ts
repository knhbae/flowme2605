// 시간표 다른 날로 v1.1 (12/9, timetable-move-mockup v1.1 장면 a): what the block sheet's '다른 날로' sheet shows and says.
// The move itself is the lifted block's other-day drop (ttMoveDay / ttDetachOnce) at the block's own time, so its saves,
// 되돌리기 and the follow-move question are the ones already in use; this file only words the days and the notice.
import { addDays, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { hm } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { euroRo, monthDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import { monthGrid, monthOf } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuOccurrence, TuRepeat, TuRepeatRule } from '../../../../lib/flow/task-unit/model/stage3';
import { buildOccurrenceEditOp } from '../../../../lib/flow/task-unit/repeat/edit-model';
import { occurrencesBetween } from '../../../../lib/flow/task-unit/repeat/engine';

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
  return `${ttAtWords(date, minute)} 옮겼어요`;
}
/** "12월 17일 (목) 14:00으로". */
function ttAtWords(date: string, minute: number): string {
  const time = hm(minute);
  return `${monthDay(date)} (${ttWeekday(date)}) ${time}${euroRo(time)}`;
}

/**
 * 반복 이번만 확인 (TIMETABLE-MOVE v1.1 '반복 확인 문장'): "12월 10일 (목) 10:00으로 이번만 옮겨요. 다음 주부터는 원래대로
 * 수요일이에요." A weekly rule (every week) names the occurrence's weekday; any other rule says the next one is as before.
 */
export function ttOnceText(to: string, minute: number, rule: Pick<TuRepeatRule, 'freq' | 'interval'>, fromDay: string): string {
  const back = rule.freq === 'weekly' && (rule.interval ?? 1) === 1
    ? `다음 주부터는 원래대로 ${ttWeekday(fromDay)}요일이에요.` : '다음 회차부터는 원래대로예요.';
  return `${ttAtWords(to, minute)} 이번만 옮겨요. ${back}`;
}
/** v1.1 질문 1: the same repeat is on that day too, so the day shows it twice. */
export const TT_ONCE_TWICE = '그날에도 이 반복이 있어서 그날은 두 번 보여요.';
export const ttOnceTwice = (series: Pick<TuRepeat, 'rule' | 'start_date' | 'ends' | 'stopped_on' | 'deleted_at'>, to: string) =>
  occurrencesBetween(series, to, to).length > 0;

/** The percent steps of a repeat's 기록하기 (the repeat row's 진행률 sheet). */
export const TT_PROGRESS_STEPS = [0, 20, 40, 60, 80, 100] as const;
/**
 * 반복 블록의 기록하기: the repeat row's 진행률 save (RepeatRowV4 'progress') — this occurrence's percent; 100 ends it that day.
 * `base` is the occurrence's seq when the sheet opened, so a change made meanwhile on another device is not overwritten.
 */
export function ttRepeatProgressOp(repeat: Pick<TuRepeat, 'id'>, day: string, occurrence: TuOccurrence | undefined, base: number, percent: number, today: string): TuOp {
  return buildOccurrenceEditOp(repeat, day, { percent, status: percent === 100 ? 'done' : 'open', done_on: percent === 100 ? today : null }, occurrence, base);
}
export const ttProgressSavedText = (percent: number) => `진행률 ${percent}%를 저장했어요`;

/** "12월 17일 목요일" for a calendar day's label. */
export const ttDayAria = (date: string) => `${monthDay(date)} ${ttWeekday(date)}요일`;

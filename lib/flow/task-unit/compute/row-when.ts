// 핵심 줄 A (12/9 사용자 승인, 시안 ux-eval/core-row v3.3): what a row's [언제] 알약 at the right end says.
// One rule for every list: the pill holds only the time, or the date when the list does not already say it. Repeat and
// alarm are separate icons beside it (not in it). A row with no date shows a faint '달력 +' that opens 언제; a row whose
// date the list already says (오늘 화면의 날짜만 있는 줄) leaves the place empty (12/9 총괄 rule, Codex FIX 5).
// 마감 (12/9 총괄 rule, Codex FIX 4): the pill shows the time; a near or late due goes left of it as red '~12/11'. With
// nothing else to show, the due is the pill itself (red).
// Pure, and small: the line on the first load (line/TuLine) reads it.
import { addDays, daysBetween, isTuDate, startOfWeek } from './dates';
import { DUE_SOON_DAYS } from './overdue';

export type RowWhenTone = 'plain' | 'once' | 'due' | 'empty' | 'event';
export type RowWhenView = { label: string; tone: RowWhenTone; aria: string; due?: { label: string; aria: string } };
/** event: the row is an 일정 (model/event-read), with the last day of a 여러 날 일정 (null for one day). */
type Row = { do_unit: string; do_date: string | null; do_time: string | null; due_date?: string | null; status: string; event?: { end: string | null } | null };
/** The list the row sits in: its unit and date (a day block, a period block); null date for folder or undated lists. */
export type RowWhenList = { unit?: string | null; date?: string | null };

const slash = (d: string) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));
/** '오늘', '내일', or '12/18'. */
export function rowDayWord(day: string, today: string): string {
  return day === today ? '오늘' : day === addDays(today, 1) ? '내일' : slash(day);
}
function periodWord(unit: string, date: string, today: string): string | null {
  if (unit === 'week') { const w = startOfWeek(today); return date === w ? '이번 주' : date === addDays(w, 7) ? '다음 주' : slash(date) + ' 주'; }
  if (unit === 'month') return Number(date.slice(5, 7)) + '월';
  if (unit === 'year') return date.slice(0, 4) + '년';
  return null;
}
/**
 * `time`: the row's time as the list already shows it (formatTaskListTimeLabel or the 하위 할 일's time pieces), null if none.
 * A row on the list's own day (or period) shows that time only; elsewhere the day word goes before it.
 */
export function rowWhen(row: Row, list: RowWhenList | null, time: string | null, today: string): RowWhenView | null {
  if (row.event) return eventWhen(row, row.event.end, list, time, today);
  const open = row.status === 'open';
  let label: string | null = time;
  if (row.do_date && row.do_unit !== 'none') {
    const listUnit = list?.unit || 'day';
    // No list given (a lone line): the row's own day is taken as the list's, as the time-only label was before.
    const same = !list || (!!list.date && list.date === row.do_date && listUnit === row.do_unit);
    // Elsewhere a day row reads '12/18 15:00' (its own time); a period row its block today ('오늘 20:00') or the period.
    if (!same) label = row.do_unit === 'day' ? rowDayWord(row.do_date, today) + (row.do_time ? ' ' + row.do_time.slice(0, 5) : '')
      : time ?? periodWord(row.do_unit, row.do_date, today);
  }
  const due = open && isTuDate(row.due_date) ? row.due_date : null;
  if (due) {
    const late = due < today, left = Math.round(daysBetween(today, due));
    const aria = '마감 ' + slash(due) + (late ? ' · ' + -left + '일 지남' : left === 0 ? ' · 오늘' : ' · ' + left + '일 남음');
    if (!label) return { label: '~' + slash(due), tone: 'due', aria };
    if (late || left <= DUE_SOON_DAYS) return { label, tone: 'plain', aria: '언제 ' + label, due: { label: '~' + slash(due), aria } };
  }
  if (label) return { label, tone: 'plain', aria: '언제 ' + label };
  const dated = !!row.do_date && row.do_unit !== 'none';
  return open && !dated ? { label: '', tone: 'empty', aria: '언제 정하기' } : null;
}

/**
 * 일정 줄 2a: an 일정's pill, light purple (#efe7fb / #5b34a3). The same words as a task's (time on the list's day, else the
 * day), a 여러 날 일정 its span ('12/24~27', '12/30~1/2'), and never a 마감 or a '달력 +': a 일정 with no day is a 소제목 (no pill).
 */
function eventWhen(row: Row, end: string | null, list: RowWhenList | null, time: string | null, today: string): RowWhenView | null {
  if (!row.do_date || row.do_unit === 'none') return null;
  if (end && row.do_unit === 'day' && end > row.do_date) {
    const sameMonth = end.slice(0, 7) === row.do_date.slice(0, 7);
    const label = slash(row.do_date) + '~' + (sameMonth ? String(Number(end.slice(8, 10))) : slash(end));
    return { label, tone: 'event', aria: '일정 ' + slash(row.do_date) + '부터 ' + slash(end) + '까지' };
  }
  const plain = rowWhen({ ...row, event: null, due_date: null, status: 'open' }, list, time, today);
  return plain && plain.tone !== 'empty' ? { label: plain.label, tone: 'event', aria: '일정 ' + plain.label } : null;
}

export type RowIcon = 'repeat' | 'alarm' | 'alarm-off';
/** 핵심 줄 A: 알림 icons on rows. One switch for every row kind (today, folder, repeat). */
export const ROW_ALARM_ICON = true;
/** 12/9 총괄 rule: only an exception gets an icon, so a timed row that rings as usual stays quiet.
 * - account 시각 알림 off: nothing (matches what really rings).
 * - a timed open row muted on its own (notify_off): '알림 끔' (bell with a slash).
 * - an alarm set on the row itself (minutes ahead, a chosen moment, a date-only row): '알림' — no such field is stored
 *   yet (rows only carry notify_off), so `custom` is always false today. */
export function rowAlarmIcon(o: { open: boolean; timed: boolean; muted: boolean; accountOn: boolean; custom?: boolean }): RowIcon | null {
  if (!ROW_ALARM_ICON || !o.accountOn || !o.open) return null;
  if (o.timed && o.muted) return 'alarm-off';
  return o.custom && !o.muted ? 'alarm' : null;
}

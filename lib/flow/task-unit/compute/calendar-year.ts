// 년 보기 (calendar-v1, 11/22): per month what is left or finished, and a bar per day. Not on the first load (Codex 4차 FIX 5,
// G-02): components/flow/task-unit/calendar/CalendarYear.tsx reads it, and loads when 년 is first opened.
import { addDays, daysBetween, weekday } from './dates';
import { ownDatedSubtasks } from './subtask-own';
import { isLate } from './workspace';
import type { TuTask } from '../model/types';
import { rowShow } from '../model/event-read';
import { eventsOn } from './event-day';

export type MonthCell = 'today' | 'late' | 'open' | 'done' | 'event' | null;
export type YearMonth = { month: string; done: number; open: number; late: number; past: boolean; current: boolean;
  /** Monday-first: blanks before the 1st, then one entry per day. */ lead: number; days: MonthCell[] };

/** Year view: per month the finished count (past months) or what is left, late work, and a bar per day. */
export function yearMonths(year: string, tasks: readonly TuTask[], folderId: string | null, today: string,
  missed: readonly { day: string; folderId: string | null }[] = []): YearMonth[] {
  const byDay = new Map<string, { open: number; done: number; late: number; event?: boolean }>();
  const months = Array.from({ length: 12 }, (_, i) => {
    const month = year + '-' + String(i + 1).padStart(2, '0'), first = month + '-01';
    const length = Math.round(daysBetween(first, addDays(first, 32).slice(0, 7) + '-01'));
    return { month, done: 0, open: 0, late: 0, past: month < today.slice(0, 7), current: month === today.slice(0, 7),
      lead: weekday(first) - 1, days: [] as MonthCell[], length };
  });
  const record = (task: TuTask) => {
    // 일정 줄: an 일정 is no month count; its days come from eventsOn below (Codex 4차 4).
    if (!rowShow(task).counts) return;
    const m = months[Number(task.do_date!.slice(5, 7)) - 1];
    const late = task.status === 'open' && isLate(task, today);
    if (task.status === 'done') m.done++;
    else if (task.status === 'open') { m.open++; if (late) m.late++; }
    if (task.do_unit !== 'day') return;
    const d = byDay.get(task.do_date!) ?? { open: 0, done: 0, late: 0 };
    if (task.status === 'open') { d.open++; if (late) d.late++; } else if (task.status === 'done') d.done++;
    byDay.set(task.do_date!, d);
  };
  for (const task of tasks) {
    if (task.parent_id || task.deleted_at || !task.do_date?.startsWith(year + '-') || (folderId && task.folder_id !== folderId)) continue;
    if (task.do_unit !== 'day' && task.do_unit !== 'week' && task.do_unit !== 'month') continue;
    record(task);
  }
  // Rule A (12/4): live non-skipped own-dated subtasks join the year view (undated, skipped, or orphaned subtasks stay out).
  for (const s of ownDatedSubtasks(tasks)) {
    const task = s.task;
    const effFolder = s.root.folder_id ?? task.folder_id;
    if (!task.do_date?.startsWith(year + '-') || (folderId && effFolder !== folderId)) continue;
    if (task.do_unit !== 'day' && task.do_unit !== 'week' && task.do_unit !== 'month') continue;
    record(task);
  }
  // Codex 4차 4: every 일정 whose span overlaps the year marks its days in it (12/31~1/2 shows on 1/1 and 1/2 too).
  for (const d of eventsOn(tasks, year + '-01-01', year + '-12-31', folderId).keys()) byDay.set(d, { open: 0, done: 0, late: 0, ...byDay.get(d), event: true });
  for (const row of missed) {
    if (!row.day.startsWith(year + '-') || (folderId && row.folderId !== folderId)) continue;
    const m = months[Number(row.day.slice(5, 7)) - 1]; m.open++; m.late++;
    const d = byDay.get(row.day) ?? { open: 0, done: 0, late: 0 }; d.open++; d.late++; byDay.set(row.day, d);
  }
  return months.map(({ length, ...m }) => ({ ...m, days: Array.from({ length }, (_, i) => {
    const date = m.month + '-' + String(i + 1).padStart(2, '0'), d = byDay.get(date);
    if (!d) return null;
    if (!(d.open + d.done)) return d.event ? 'event' : null;
    if (date === today) return 'today';
    return d.late ? 'late' : d.open ? 'open' : 'done';
  }) }));
}

/** "끝냄 9" for a past month, "남은 일 9" otherwise; late work is added by the caller in its own colour. */
export function yearMonthLabel(m: YearMonth): string {
  if (m.past) return m.done ? '끝냄 ' + m.done : '';
  return m.open ? '남은 일 ' + m.open : m.done ? '끝냄 ' + m.done : '';
}


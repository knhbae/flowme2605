// A subtask's own date or the task above it (자세히·옮기기 v1 5절), the two tests only. Kept apart from subtask-date.ts so the
// first-load move commands (actions/commands.ts) do not carry the subtask-date screens' helpers (G-02, Codex combined r4).
// subRowWhenLabel lives here too: DayBlock (first load) reads it, so subtask-date.ts stays in the lazy parts (G-02, today2 r1).
import type { TuTask, TuWhen } from '../model/types';
import { addDays, startOfWeek } from './dates';

type Placed = Pick<TuTask, 'parent_id' | 'do_unit' | 'do_date' | 'do_time'>;

/** A subtask that follows the task above it (the default). */
export function followsParent(row: Placed): boolean {
  return !!row.parent_id && row.do_unit === 'none';
}
/** A subtask with a date of its own ('따로 정한 날짜'). */
export function ownDated(row: Placed): boolean {
  return !!row.parent_id && row.do_unit !== 'none' && !!row.do_date;
}
type When = Pick<TuTask, 'do_unit' | 'do_date' | 'do_time'>;
/**
 * 12/4 rule A (research/SUBTASK-RULE-A): the date a task keeps when it becomes a 하위 할 일 under `parent` — its own day and
 * time, unless it has none or is on the parent's day with no other time; then it follows the parent (null).
 */
export function keptUnder(row: When, parent: When): TuWhen | null {
  if (row.do_unit === 'none' || !row.do_date) return null;
  // A picked '09:00' is the stored '09:00:00'.
  if (row.do_unit === parent.do_unit && row.do_date === parent.do_date && (row.do_time === null || row.do_time.slice(0, 5) === parent.do_time?.slice(0, 5))) return null;
  return { do_unit: row.do_unit, do_date: row.do_date, do_time: row.do_time };
}
/**
 * D3: a subtask row under its task, when the subtask has its own date: on today's list the words of today ('오늘 14:00',
 * '내일 09:00'), elsewhere the date itself ('12/4 14:00', mockup today2-v3 s3next) so a task moved away still says where its
 * subtask stayed. Null when it follows the task above.
 */
export function subRowWhenLabel(task: Placed, today: string, onToday: boolean): string | null {
  if (!task.parent_id || !ownDated(task) || !task.do_date) return null;
  const time = task.do_time ? ' ' + task.do_time.slice(0, 5) : '';
  const slash = (d: string) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));
  if (task.do_unit === 'day') {
    if (onToday && task.do_date === today) return '오늘' + time;
    if (onToday && task.do_date === addDays(today, 1)) return '내일' + time;
    return slash(task.do_date) + time;
  }
  if (task.do_unit === 'week') {
    const week = startOfWeek(today);
    if (onToday && task.do_date === week) return '이번 주';
    if (onToday && task.do_date === addDays(week, 7)) return '다음 주';
    return slash(task.do_date) + ' 주';
  }
  if (task.do_unit === 'month') return Number(task.do_date.slice(5, 7)) + '월';
  if (task.do_unit === 'year') return task.do_date.slice(0, 4) + '년';
  return null;
}

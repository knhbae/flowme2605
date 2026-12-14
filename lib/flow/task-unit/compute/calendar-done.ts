// 메뉴 나무 v2 ②b (12/14): '끝낸 기록' moves to the 캘린더 — a past day shows its done items, and the week, month and board
// heads say how many were finished in that span.
// Codex ② r1 P1-4 + r2 1: ONE function says which rows the 캘린더 lists in a block (a day, or a week / month period row),
// and every count is read from it, so a count always has its rows where it says. The rows are the same sources the list
// draws: the block's top lines (blocks built from calendarListTasks: a finished 하는 중 is on the day it was finished),
// the stand-alone 하위 and time-block rows (SubDayRows), and the repeat rows of that unit (RepeatList / calRepeats).
import { addDays, endOfMonth, startOfWeek } from './dates';
import { getBlock, periodStart, type TaskBlocks } from './workspace';
import { ownDatedOn } from './subtask-date';
import { blockRowsOn } from '../model/time-block-ops';
import { projectRepeats } from '../repeat/projection';
import type { TuTask } from '../model/types';
import type { TuOccurrence, TuRepeat } from '../model/stage3';
import type { TuTimeBlock } from '../model/time-blocks';

export type CalendarListInput = {
  /** The blocks the 캘린더's list draws (calendarListTasks → buildTaskBlocks). */
  blocks: TaskBlocks;
  /** The store's tasks and time blocks, as SubDayRows reads them. */
  storeTasks: readonly TuTask[];
  timeBlocks: readonly TuTimeBlock[];
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  folderId: string | null;
  today: string;
  /** Folders whose open rows are hidden (paused); done rows always show. */
  hidden?: ReadonlySet<string>;
};
export type CalendarRow = { kind: 'task' | 'sub' | 'repeat'; id: string; done: boolean };

/** The rows the 캘린더 lists in one block: a day (unit 'day') or a period row (its first day). */
export function calendarBlockRows(input: CalendarListInput, unit: 'day' | 'week' | 'month', date: string): CalendarRow[] {
  const { blocks, storeTasks, timeBlocks, repeats, occurrences, folderId, today, hidden } = input;
  const block = getBlock(blocks, unit, date, folderId);
  const lines = [...block.unfiled, ...block.folders.flatMap(group => group.lines)];
  const rows: CalendarRow[] = lines.filter(line => !line.depth).map(line => ({ kind: 'task', id: line.task.id, done: line.task.status === 'done' }));
  const shown = new Set(lines.map(line => line.task.id)), seen = new Set<string>();
  const subs = [...ownDatedOn(storeTasks, unit, date, shown), ...(unit === 'day' ? blockRowsOn(storeTasks, timeBlocks, date, shown) : [])];
  for (const sub of subs) {
    if (seen.has(sub.task.id) || (folderId && (sub.root.folder_id ?? sub.task.folder_id) !== folderId)) continue;
    seen.add(sub.task.id);
    rows.push({ kind: 'sub', id: sub.task.id, done: sub.task.status === 'done' });
  }
  for (const row of projectRepeats(repeats, occurrences, date, date, today)) {
    if (row.unit !== unit || row.status === 'detached' || row.status === 'skipped') continue;
    if (folderId && row.repeat.folder_id !== folderId) continue;
    if (row.status === 'open' && row.repeat.folder_id && hidden?.has(row.repeat.folder_id)) continue;
    rows.push({ kind: 'repeat', id: row.repeat.id + '|' + row.day, done: row.status === 'done' });
  }
  return rows;
}

/**
 * Done rows the 캘린더 lists in [from, to]: every day in it, and every week / month period row whose whole period lies in it
 * (a week's '이번 주 안에' counts in that week and in a month holding all of it; never in a 3일 span or a part of it).
 */
export function calendarDoneCount(input: CalendarListInput, from: string, to: string): number {
  let count = 0;
  const add = (unit: 'day' | 'week' | 'month', date: string) => { for (const row of calendarBlockRows(input, unit, date)) if (row.done) count++; };
  for (let d = from; d <= to; d = addDays(d, 1)) {
    add('day', d);
    if (startOfWeek(d) === d && addDays(d, 6) <= to) add('week', d);
    if (periodStart('month', d) === d && endOfMonth(d) <= to) add('month', d);
  }
  return count;
}

/** The head's words: 'N개 끝냄', or nothing when none were finished. */
export function doneCountLabel(count: number): string {
  return count > 0 ? count + '개 끝냄' : '';
}

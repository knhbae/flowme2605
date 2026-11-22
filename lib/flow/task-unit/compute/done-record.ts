import { daysBetween, isTuDate } from './dates';
import type { TuTask } from '../model/types';

/**
 * today-v4 (V12-4) 끝낸 기록 for one folder, counted from fields the tasks already have. Nothing is stored.
 * Tasks are the folder's rows plus their sub-tasks (at any depth); deleted rows do not count.
 * start: the earliest of first_date, do_date and done_on (a migrated row may have no first_date); end: the last done_on.
 */
export type DoneRecord = {
  total: number; open: number; done: number; skipped: number;
  start: string | null; end: string | null; days: number | null;
};

export function folderTasks(tasks: readonly TuTask[], folderId: string): TuTask[] {
  const live = tasks.filter(task => !task.deleted_at);
  const ids = new Set(live.filter(task => task.folder_id === folderId).map(task => task.id));
  // Sub-tasks may carry no folder_id of their own; they belong to the folder through their parent.
  for (let grew = true; grew;) {
    grew = false;
    for (const task of live) if (!ids.has(task.id) && task.parent_id && ids.has(task.parent_id) && (!task.folder_id || task.folder_id === folderId)) {
      ids.add(task.id); grew = true;
    }
  }
  return live.filter(task => ids.has(task.id));
}

export function doneRecord(tasks: readonly TuTask[], folderId: string): DoneRecord {
  const rows = folderTasks(tasks, folderId);
  let open = 0, done = 0, skipped = 0, end: string | null = null, start: string | null = null;
  for (const row of rows) {
    if (row.status === 'open') open++; else if (row.status === 'done') done++; else skipped++;
    if (row.status === 'done' && isTuDate(row.done_on) && (!end || row.done_on > end)) end = row.done_on;
  }
  if (end) {
    for (const row of rows) for (const date of [row.first_date, row.do_date, row.done_on])
      if (isTuDate(date) && date <= end && (!start || date < start)) start = date;
    start ??= end;
  }
  return { total: rows.length, open, done, skipped, start, end, days: start && end ? Math.round(daysBetween(start, end)) + 1 : null };
}

/** The card shows when everything in the folder is done or skipped (and there is something to count). */
export const showsDoneRecord = (record: DoneRecord) => record.total > 0 && record.open === 0;

function longDay(date: string, year: boolean) {
  return (year ? Number(date.slice(0, 4)) + '년 ' : '') + Number(date.slice(5, 7)) + '월 ' + Number(date.slice(8, 10)) + '일';
}
const shortDay = (date: string) => Number(date.slice(5, 7)) + '/' + Number(date.slice(8, 10));

/** "9월 28일부터 10월 18일까지, 21일 동안 했어요." or null when nothing was finished (all skipped). */
export function periodLine(record: DoneRecord): string | null {
  if (!record.start || !record.end || record.days === null) return null;
  const year = record.start.slice(0, 4) !== record.end.slice(0, 4);
  if (record.start === record.end) return longDay(record.end, false) + ' 하루 동안 했어요.';
  return longDay(record.start, year) + '부터 ' + longDay(record.end, year) + '까지, ' + record.days + '일 동안 했어요.';
}

/** ["14개 중 13개", "를 끝냈어요. 1개는 안 하기로 했어요."] so the count can be bold. */
export function doneLine(record: DoneRecord): [string, string] {
  return [record.total + '개 중 ' + record.done + '개', '를 끝냈어요.' + (record.skipped ? ' ' + record.skipped + '개는 안 하기로 했어요.' : '')];
}

/** Folded: "9/28~10/18 · 14개 중 13개 끝냄". */
export function foldedLine(record: DoneRecord): string {
  const range = record.start && record.end ? (record.start === record.end ? shortDay(record.end) : shortDay(record.start) + '~' + shortDay(record.end)) + ' · ' : '';
  return range + record.total + '개 중 ' + record.done + '개 끝냄';
}

/** A fold is remembered for this record only; when the folder is counted again with other numbers, the card opens. */
export const recordKey = (record: DoneRecord) => [record.start, record.end, record.total, record.done, record.skipped].join('|');

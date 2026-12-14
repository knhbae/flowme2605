import { isOpenOngoing } from '../model/ongoing-read';
import { isEventRow } from '../model/event-read';
import { compareOrder } from '../model/sort-key';
import { minutesClock, type TuTimeBlock } from '../model/time-blocks';
import type { TuFolder, TuTask, TuUnit } from '../model/types';
import { addDays, daysBetween, periodEnd } from './dates';
import { ownDated } from './subtask-own';

export type TuDateWindow = { from: string; to: string };
export type TuTaskLine = {
  task: TuTask;
  depth: number;
  /** Rule A: count of live non-skipped own-dated subtasks placed on another day/period (folded out of this parent block). */
  otherDaySubtasks?: number;
  /** Rule A: live non-skipped subtask progress under this parent ({ done, total }), set when otherDaySubtasks > 0. */
  subtaskCount?: { done: number; total: number };
};
export type TuFolderGroup = { folder: TuFolder; lines: TuTaskLine[] };
export type TuDayBlock = { unit?: TuUnit; date: string | null; unfiled: TuTaskLine[]; folders: TuFolderGroup[] };
export function emptyBlock(unit:TuUnit,date:string|null):TuDayBlock {
  return {unit,date,unfiled:[],folders:[]};
}
export function blockKey(unit:TuUnit,date:string|null) { return unit + '/' + (date ?? ''); }

export function todayWindow(today: string): TuDateWindow {
  return {from: addDays(today, -14), to: addDays(today, 28)};
}
export function extendWindow(range: TuDateWindow, side: 'before' | 'after'): TuDateWindow {
  return side === 'before' ? {...range, from: addDays(range.from, -14)} : {...range, to: addDays(range.to, 14)};
}
type PeriodTaskUnit = 'week' | 'month' | 'year';
const isPeriodUnit = (unit: TuUnit): unit is PeriodTaskUnit => unit === 'week' || unit === 'month' || unit === 'year';
/**
 * 오늘 화면 정리 2 — D3 (TODAY2-PLAN-v3 §2, 규칙 가): a 이번 주 · 이번 달 · 올해 안에 task with a live time block today is
 * today's task. Today's list shows it once (its block's time, a '이번 주 안에' tail) and the folded period row stops
 * counting it; the next day it is back in its period. Its own unit and date never change (no DB change). Open ones, and
 * ones finished today (so 끝냄 취소 stays in reach); a 하는 중 keeps its own section.
 */
export function placedTodayIds(tasks: readonly TuTask[], blocks: readonly TuTimeBlock[], today: string): Set<string> {
  const onToday = new Set<string>();
  for (const b of blocks) if (!b.deleted_at && b.target_type === 'task' && b.day === today) onToday.add(b.target_id);
  const ids = new Set<string>();
  if (!onToday.size) return ids;
  for (const t of tasks) {
    if (!onToday.has(t.id) || t.deleted_at || t.parent_id || !isPeriodUnit(t.do_unit) || !t.do_date) continue;
    if (!(t.status === 'open' || t.status === 'done' && t.done_on === today) || isOpenOngoing(t)) continue;
    const end = periodEnd(t.do_unit, t.do_date);
    if (t.do_date <= today && !!end && end >= today) ids.add(t.id);
  }
  return ids;
}
/** The tail on today's list for a period task placed today: '이번 주 안에' · '12월 안에' (the folded row's words) · '올해 안에'. */
export function periodTail(unit: TuUnit, today: string): string | null {
  if (unit === 'week') return '이번 주 안에';
  if (unit === 'month') return Number(today.slice(5, 7)) + '월 안에';
  if (unit === 'year') return '올해 안에';
  return null;
}
/**
 * The same tail on a timetable block (mockup today2-v3 s3tt: '15:00–16:30 · 이번 주 안에'): a period task's block on a day
 * inside its period, while that period is the current one. Null for any other block.
 */
export function blockPeriodTail(task: Pick<TuTask, 'do_unit' | 'do_date' | 'parent_id'>, day: string, today: string): string | null {
  if (task.parent_id || !isPeriodUnit(task.do_unit) || !task.do_date) return null;
  const end = periodEnd(task.do_unit, task.do_date);
  if (!end || task.do_date > today || end < today || day < task.do_date || day > end) return null;
  return periodTail(task.do_unit, today);
}
/** On the opened period row: the task's last time block before today inside its period, '어제 15:00 칸' / '12/2 15:00 칸' (a record). */
export function pastBlockTail(task: Pick<TuTask, 'id' | 'do_unit' | 'do_date'>, blocks: readonly TuTimeBlock[], today: string): string | null {
  if (!isPeriodUnit(task.do_unit) || !task.do_date) return null;
  let last: TuTimeBlock | null = null;
  for (const b of blocks) {
    if (b.deleted_at || b.target_type !== 'task' || b.target_id !== task.id || b.day >= today || b.day < task.do_date) continue;
    if (!last || b.day > last.day || b.day === last.day && b.start_min > last.start_min) last = b;
  }
  if (!last) return null;
  const day = last.day === addDays(today, -1) ? '어제' : Number(last.day.slice(5, 7)) + '/' + Number(last.day.slice(8));
  return day + ' ' + minutesClock(last.start_min) + ' 칸';
}
export function buildTaskBlocks(tasks:readonly TuTask[], folders:readonly TuFolder[], dueToday?:string, placedToday?:ReadonlySet<string>) {
  const blocks = new Map<string,TuDayBlock>();
  const folderMap = new Map(folders.filter(f => f.deleted_at === null).map(f => [f.id, f]));
  const occurrences = new Map<TuDayBlock, Map<string, TuFolderGroup>>();
  const children = new Map<string, TuTask[]>();
  const roots: TuTask[] = [];
  for (const row of tasks.slice().sort(compareOrder)) {
    if (row.deleted_at !== null) continue;
    if (row.parent_id === null) roots.push(row);
    else {
      const siblings = children.get(row.parent_id);
      if (siblings) siblings.push(row);
      else children.set(row.parent_id, [row]);
    }
  }
  // Only traverse reachable roots. An omitted/tombstoned ancestor hides its entire subtree.
  for (const task of roots) {
    const dueOnly = task.do_unit === 'none' && task.status === 'open' && !!dueToday && task.due_date === dueToday;
    // D3: a period task with a time block today is listed on today (placedTodayIds), its own place unchanged.
    const placed = !!dueToday && !!placedToday?.has(task.id);
    const unit = dueOnly || placed ? 'day' : task.do_unit;
    const date = dueOnly || placed ? dueToday! : task.do_date;
    const key = blockKey(unit,date);
    let block = blocks.get(key);
    if (!block) {
      block = emptyBlock(unit,date);
      blocks.set(key,block);
      occurrences.set(block,new Map());
    }
    const folder = task.folder_id === null ? undefined : folderMap.get(task.folder_id);
    let lines = block.unfiled;
    if (folder) {
      const index = occurrences.get(block)!;
      let group = index.get(folder.id);
      if (!group) {
        group = {folder, lines: []};
        index.set(folder.id, group);
        block.folders.push(group);
      }
      lines = group.lines;
    }
    const rootLine: TuTaskLine = { task, depth: 0 };
    let otherDay = 0, subDone = 0, subTotal = 0;
    const stack: TuTaskLine[] = [rootLine];
    while (stack.length) {
      const line = stack.pop()!;
      lines.push(line);
      const sub = children.get(line.task.id);
      if (!sub) continue;
      for (let i = sub.length - 1; i >= 0; i--) {
        const child = sub[i];
        // 일정 줄 (event-fix P2): an 일정 under a task is shown but never counted (rowShow counts: 할 일 only).
        const counted = child.status !== 'skipped' && !isEventRow(child);
        if (counted) {
          subTotal++;
          if (child.status === 'done') subDone++;
        }
        // Rule A (12/4): under the parent block, show only undated subtasks and subtasks on this same block (unit + date).
        // Own-dated subtasks on another day/period are folded out and counted into otherDaySubtasks.
        if (!ownDated(child) || (child.do_unit === unit && child.do_date === date)) {
          stack.push({ task: child, depth: line.depth + 1 });
        } else if (counted) {
          otherDay++;
        }
      }
    }
    if (otherDay > 0) {
      rootLine.otherDaySubtasks = otherDay;
      rootLine.subtaskCount = { done: subDone, total: subTotal };
    }
  }
  for (const block of blocks.values()) block.folders.sort((a, b) => compareOrder(a.folder, b.folder));
  return blocks;
}
export function buildTodayWindow(tasks:readonly TuTask[], folders:readonly TuFolder[], range:TuDateWindow, today?:string) {
  const blocks = buildTaskBlocks(tasks,folders,today);
  const span = daysBetween(range.from, range.to);
  if (span < 0) throw new RangeError('date window');
  const days = Array.from({length:span+1},(_,i) => {
    const date=addDays(range.from,i);
    return blocks.get(blockKey('day',date)) ?? emptyBlock('day',date);
  });
  const undated = blocks.get(blockKey('none',null)) ?? emptyBlock('none',null);
  return {days, undated};
}

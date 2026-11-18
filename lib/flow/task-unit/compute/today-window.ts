import { compareOrder } from '../model/sort-key';
import type { TuFolder, TuTask, TuUnit } from '../model/types';
import { addDays, daysBetween } from './dates';

export type TuDateWindow = { from: string; to: string };
export type TuTaskLine = { task: TuTask; depth: number };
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
export function buildTaskBlocks(tasks:readonly TuTask[], folders:readonly TuFolder[], dueToday?:string) {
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
    const unit = dueOnly ? 'day' : task.do_unit;
    const date = dueOnly ? dueToday : task.do_date;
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
    const stack = [{task, depth: 0}];
    while (stack.length) {
      const line = stack.pop()!;
      lines.push(line);
      const sub = children.get(line.task.id);
      if (sub) for (let i = sub.length - 1; i >= 0; i--) stack.push({task: sub[i], depth: line.depth + 1});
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

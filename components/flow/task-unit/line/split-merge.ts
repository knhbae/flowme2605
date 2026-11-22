import { newBatchId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { insertionKeys } from '../../../../lib/flow/task-unit/actions/insertion';
import { newTaskPlace } from '../../../../lib/flow/task-unit/actions/placement';
export { insertionKeys };
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuPlace } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

export function cleanInput(text: string) {
  return text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '');
}

export function titleOp(id: string, row: TuTask | undefined, title: string, place: TuPlace, base: number): TuOp | undefined {
  const head = {id, opId: newOpId(), at: Date.now()};
  if (row) {
    if (row.title === title) return;
    return {...head, kind: 'task.set', group: 'title', value: {title}, base};
  }
  if (title) return {...head, kind: 'task.put', row: {...newTaskPlace(place), title}};
}

export function deleteOp(row: TuTask): TuOp {
  return {kind: 'task.delete', id: row.id, base: row.seq, deleteBatch: newBatchId(), opId: newOpId(), at: Date.now()};
}

/** The deadline-only source keeps its stored placement. New siblings belong to the day where Enter was pressed. */
export function splitSiblingPlace(source:TuPlace,visibleDay?:string|null):TuPlace {
  const projected=visibleDay && !source.parent_id && source.do_unit==='none' && !source.do_date && source.due_date===visibleDay;
  const next=newTaskPlace(projected?{...source,do_unit:'day',do_date:visibleDay,do_time:null}:{...source,do_time:null});
  delete next.due_date;
  if(!next.parent_id)delete next.do_time;
  return next;
}

export function splitPlan(id: string, row: TuTask | undefined, parts: string[], place: TuPlace,
  following: readonly TuTask[], suffix: string, base: number, nextPlace=splitSiblingPlace(place)) {
  const edited = titleOp(id, row, parts[0], place, base);
  const tail = parts.slice(1);
  const lastBlank = tail.at(-1) === '';
  const titles = tail.filter(Boolean);
  const {keys, reorder} = insertionKeys(titles.length + Number(lastBlank), place.sort_key, following, suffix);
  const ops: TuOp[] = [...reorder];
  if (edited) ops.push(edited);
  let after = id;
  for (const [index, title] of titles.entries()) {
    const next = newTaskId();
    ops.push({kind: 'task.put', id: next, row: {...nextPlace, title, sort_key: keys[index]}, opId: newOpId(), at: Date.now()});
    after = next;
  }
  const blank = lastBlank ? {id: newTaskId(), after, place: {...nextPlace, sort_key: keys.at(-1)!}} : null;
  return {ops, focusId: blank?.id ?? after, blank};
}

/**
 * today-v4 "아래에 할 일 추가": an unsaved line right under a task, in the same place Enter at its end would use
 * (same day, folder and parent). Nothing is written for the task itself (title, deleted state); only neighbours
 * may be renumbered when there is no room in the order. The line is saved once something is typed into it.
 */
export function belowPlan(row: TuTask, following: readonly TuTask[], suffix: string, visibleDay?: string | null, keepDue = false) {
  const place: TuPlace = {parent_id: row.parent_id, folder_id: row.folder_id, do_date: row.do_date, do_unit: row.do_unit,
    do_time: row.do_time, due_date: row.due_date, sort_key: row.sort_key};
  const next = splitSiblingPlace(place, visibleDay);
  // Under a row of a due list (이번 주 마감), the new line shares its due date so it stays in that list.
  if (keepDue && row.due_date) next.due_date = row.due_date;
  const {keys, reorder} = insertionKeys(1, row.sort_key, following.filter(other => other.id !== row.id), suffix);
  return {ops: reorder, draft: {id: newTaskId(), after: row.id, place: {...next, sort_key: keys[0]}}};
}

export function mergePlan(above: TuTask, below: TuTask | undefined, text: string, protectedBelow: boolean) {
  if (protectedBelow || Array.from(above.title + text).length > 2000) return {ops: [], join: above.title.length};
  const ops: TuOp[] = [];
  if (text) ops.push({kind: 'task.set', id: above.id, group: 'title', value: {title: above.title + text},
    base: above.seq, at: Date.now(), opId: newOpId()});
  if (below) ops.push(deleteOp(below));
  return {ops, join: above.title.length};
}

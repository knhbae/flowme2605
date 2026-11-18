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

export function mergePlan(above: TuTask, below: TuTask | undefined, text: string, protectedBelow: boolean) {
  if (protectedBelow || Array.from(above.title + text).length > 2000) return {ops: [], join: above.title.length};
  const ops: TuOp[] = [];
  if (text) ops.push({kind: 'task.set', id: above.id, group: 'title', value: {title: above.title + text},
    base: above.seq, at: Date.now(), opId: newOpId()});
  if (below) ops.push(deleteOp(below));
  return {ops, join: above.title.length};
}

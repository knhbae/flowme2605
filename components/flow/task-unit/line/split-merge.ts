import { newBatchId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { keyBetween } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuPlace } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

export function cleanInput(text: string) {
  return text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '');
}

/** Allocate from the middle outward so a large paste does not exhaust short keys. */
function keysInside(count: number, before: string | null, after: string | null, suffix: string): string[] | null {
  if (!count) return [];
  const middle = keyBetween(before, after, suffix);
  if (middle === null) return null;
  const half = Math.floor(count / 2);
  const left = keysInside(half, before, middle, suffix);
  const right = keysInside(count - half - 1, middle, after, suffix);
  return left && right ? [...left, middle, ...right] : null;
}

export function insertionKeys(count: number, before: string | null, following: readonly TuTask[], suffix: string) {
  // Equal keys can be produced concurrently. Move only as many following neighbors as necessary.
  let displaced = 0;
  for (;;) {
    const keys = keysInside(count + displaced, before, following[displaced]?.sort_key ?? null, suffix);
    if (keys) {
      const reorder: TuOp[] = following.slice(0, displaced).map((row, i) => ({
        kind: 'task.set', group: 'order', id: row.id, base: row.seq, at: Date.now(), opId: newOpId(),
        value: {sort_key: keys[count + i]},
      }));
      return {keys: keys.slice(0, count), reorder};
    }
    if (displaced === following.length) throw new RangeError('이 자리에 줄을 더 넣을 수 없습니다.');
    displaced++;
  }
}

export function titleOp(id: string, row: TuTask | undefined, title: string, place: TuPlace, base: number): TuOp | undefined {
  const head = {id, opId: newOpId(), at: Date.now()};
  if (row) {
    if (row.title === title) return;
    return {...head, kind: 'task.set', group: 'title', value: {title}, base};
  }
  if (title) return {...head, kind: 'task.put', row: {...place, title}};
}

export function deleteOp(row: TuTask): TuOp {
  return {kind: 'task.delete', id: row.id, base: row.seq, deleteBatch: newBatchId(), opId: newOpId(), at: Date.now()};
}

export function splitPlan(id: string, row: TuTask | undefined, parts: string[], place: TuPlace,
  following: readonly TuTask[], suffix: string, base: number) {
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
    ops.push({kind: 'task.put', id: next, row: {...place, title, sort_key: keys[index]}, opId: newOpId(), at: Date.now()});
    after = next;
  }
  const blank = lastBlank ? {id: newTaskId(), after, place: {...place, sort_key: keys.at(-1)!}} : null;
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

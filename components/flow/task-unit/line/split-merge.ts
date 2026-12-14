import { newBatchId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { insertionKeys, keysInside } from '../../../../lib/flow/task-unit/actions/insertion';
import { newTaskPlace } from '../../../../lib/flow/task-unit/actions/placement';
export { insertionKeys };
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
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

/**
 * The deadline-only source keeps its stored placement. New siblings belong to the day where Enter was pressed. So do those
 * of a 이번 주 · 이번 달 · 올해 안에 task listed on a day by its time block there (오늘 화면 정리 2 — D3): a period task is
 * on a day's list only that way.
 */
export function splitSiblingPlace(source:TuPlace,visibleDay?:string|null,defaultTime?:string|null):TuPlace {
  const period=source.do_unit==='week' || source.do_unit==='month' || source.do_unit==='year';
  const projected=visibleDay && !source.parent_id && (source.do_unit==='none' && !source.do_date && source.due_date===visibleDay || period);
  const next=newTaskPlace(projected?{...source,do_unit:'day',do_date:visibleDay,do_time:null}:{...source,do_time:null});
  delete next.due_date;
  if(!next.parent_id){
    if(defaultTime && next.do_unit==='day' && (!visibleDay || next.do_date===visibleDay))next.do_time=defaultTime;
    else delete next.do_time;
  }
  return next;
}

/** A frozen pair may run backwards. Use the same open interval without moving
 * either endpoint (the upper one can still be an unsaved draft). */
function lineKeys(count: number, before: string, following: readonly TuTask[], suffix: string, keep: boolean) {
  const next = following[0];
  if (!keep && next && next.sort_key < before) {
    const keys = keysInside(count, next.sort_key, before, suffix);
    if (!keys) throw new RangeError('이 자리에 줄을 더 넣을 수 없습니다.');
    return { keys, reorder: [], passed: 0 };
  }
  return insertionKeys(count, before, following, suffix, keep);
}

export function splitPlan(id: string, row: TuTask | undefined, parts: string[], place: TuPlace,
  following: readonly TuTask[], suffix: string, base: number, nextPlace=splitSiblingPlace(place), keep = false) {
  const edited = titleOp(id, row, parts[0], place, base);
  const tail = parts.slice(1);
  const lastBlank = tail.at(-1) === '';
  const titles = tail.filter(Boolean);
  const {keys, reorder, passed} = lineKeys(titles.length + Number(lastBlank), place.sort_key, following, suffix, keep);
  const ops: TuOp[] = [...reorder];
  if (edited) ops.push(edited);
  let after = id;
  for (const [index, title] of titles.entries()) {
    const next = newTaskId();
    ops.push({kind: 'task.put', id: next, row: {...nextPlace, title, sort_key: keys[index]}, opId: newOpId(), at: Date.now()});
    after = next;
  }
  const blank = lastBlank ? {id: newTaskId(), after, place: {...nextPlace, sort_key: keys.at(-1)!}} : null;
  // `passed` (keep, 12/8 QA r2 P2-3): the rows of `following` the new lines went past (TuLineList shows them there).
  return {ops, focusId: blank?.id ?? after, blank, passed};
}

/**
 * today-v4 "아래에 할 일 추가": an unsaved line right under a task, in the same place Enter at its end would use
 * (same day, folder and parent). Nothing is written for the task itself (title, deleted state); only neighbours
 * may be renumbered when there is no room in the order. The line is saved once something is typed into it.
 */
export function belowPlan(row: TuTask, following: readonly TuTask[], suffix: string, visibleDay?: string | null, keepDue = false,
  defaultTime?: string | null, keep = false) {
  const place: TuPlace = {parent_id: row.parent_id, folder_id: row.folder_id, do_date: row.do_date, do_unit: row.do_unit,
    do_time: row.do_time, due_date: row.due_date, sort_key: row.sort_key};
  const next = splitSiblingPlace(place, visibleDay, defaultTime);
  // Under a row of a due list (이번 주 마감), the new line shares its due date so it stays in that list.
  if (keepDue && row.due_date) next.due_date = row.due_date;
  const {keys, reorder} = lineKeys(1, row.sort_key, following.filter(other => other.id !== row.id), suffix, keep);
  return {ops: reorder, draft: {id: newTaskId(), after: row.id, place: {...next, sort_key: keys[0]}}};
}

/**
 * Backspace at the start of a line may fold the lower task into the line above only when the lower one is a plain line:
 * the same place (day / period / folder) and level as the line above, open at 0%, never moved, and holding nothing but
 * its title (no memo, due date, time or own values). Children and day records are checked by the caller (they need the
 * store). Anything else is never merged or deleted; the caret only moves to the end of the line above.
 */
/** What a line keeps that only the store knows: a memo, a day record (progress or move history) or a child task. */
export function protectedBelow(store: Pick<TuStore, 'getDayRecords' | 'getTasks'>, id: string, row: TuTask | undefined): boolean {
  return !!row && (Boolean(row.memo) || store.getDayRecords(id).some(record => !record.deleted_at)
    || store.getTasks().some(task => task.parent_id === id && !task.deleted_at));
}
export function plainForMerge(above: TuTask, below: TuTask): boolean {
  const own = below.own_values;
  return below.do_unit === above.do_unit && below.do_date === above.do_date && below.folder_id === above.folder_id
    && below.parent_id === above.parent_id
    && below.status === 'open' && below.percent === 0
    && below.postpone_count === 0 && (!below.first_date || below.first_date === below.do_date)
    && !below.memo && !below.due_date && !below.do_time
    && (own === null || own === undefined || (typeof own === 'object' && !Array.isArray(own) && Object.keys(own).length === 0));
}
export function mergePlan(above: TuTask, below: TuTask | undefined, text: string, protectedBelow: boolean) {
  if (protectedBelow || (below && !plainForMerge(above, below)) || Array.from(above.title + text).length > 2000) return {ops: [], join: above.title.length};
  const ops: TuOp[] = [];
  if (text) ops.push({kind: 'task.set', id: above.id, group: 'title', value: {title: above.title + text},
    base: above.seq, at: Date.now(), opId: newOpId()});
  if (below) ops.push(deleteOp(below));
  return {ops, join: above.title.length};
}
/**
 * Backspace at the start of a line: what is committed and whether the line goes. A line not saved yet goes only when
 * its text went into the line above or it was empty. When the merge is refused (it would pass 2,000 characters, or the
 * line is not plain) nothing is committed and the line stays with its text; only the caret moves up (Codex r5: the 24
 * characters typed under a 2,000-character title were dropped with the line).
 */
export function backPlan(above: TuTask, below: TuTask | undefined, text: string, protectedBelow: boolean) {
  const plan = mergePlan(above, below, text, protectedBelow);
  return { ...plan, discard: plan.ops.length > 0 || (!below && !text) };
}

/** V12-7: the tasks a commit creates (written on a past day they are then marked done on that day). */
export function createdTaskIds(ops: readonly TuOp[]): string[] {
  return ops.filter(op => op.kind === 'task.put').map(op => op.id);
}
/**
 * Marks the created tasks done on the past day. If that second step fails (or never gets to run), the task simply stays
 * open on its past day, which is 밀린 일: it is never lost.
 */
export async function markCreatedDone(store: Pick<TuStore, 'getTask' | 'setDone'>, ids: readonly string[], day: string) {
  for (const id of ids) {
    if (store.getTask(id)?.status !== 'open') continue;
    try { await store.setDone(id, true, day); } catch { /* stays open: shown in 밀린 일 */ }
  }
}
/**
 * V12-7: a past day's write line (`tail`, saved through the input journal) is marked done on that day once, as soon as its
 * task exists — while the list is shown (TuLineList's layout effect) and when the list goes away before that effect ran
 * (폰 달력 리뷰 FIX 1: a press on another day blurs the line and changes the day in one render). Null: nothing to mark.
 */
export function markPastWriteLine(store: Pick<TuStore, 'getTask' | 'setDone'>, tail: string, day: string | undefined,
  marked: Set<string>): Promise<void> | null {
  if (!day || marked.has(tail) || store.getTask(tail)?.status !== 'open') return null;
  marked.add(tail);
  return markCreatedDone(store, [tail], day);
}

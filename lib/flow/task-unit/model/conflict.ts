import { addDays, daysBetween, periodEnd } from '../compute/dates';
import { groupValue, isAskGroup } from './groups';
import { newConflictId } from './ids';
import type { TuMoveOp, TuOp, TuOutcome, TuPutOp, TuRejectReason } from './ops';
import type { TuAskGroup, TuConflict, TuConflictValue, TuDayRecord, TuFolder, TuGroup, TuGroups, TuMark, TuTask, TuWhen } from './types';
import { isTuOp } from './wire';

export type TuMoveEffect = {
  prev: TuWhen & Pick<TuTask, 'sort_key' | 'first_date'>;
  postponed: boolean;
  record_prev: TuDayRecord | null;
  undone_by?: string;
};
export type TuPriorMove = { id: string; result: TuOutcome; effect: TuMoveEffect };
export type TuDecisionContext = {
  seq?: number;
  getTask?: (id: string) => TuTask | undefined;
  getFolder?: (id: string) => TuFolder | undefined;
  getRecord?: (id: string, day: string) => TuDayRecord | undefined;
  getMove?: (opId: string) => TuPriorMove | undefined;
  taskCount?: number;
  folderCount?: number;
  conflictId?: () => string;
};
/** A runner commits these replacements together with the op receipt, or discards the command. */
export type TuDecision = {
  result: TuOutcome; reason?: TuRejectReason; row?: TuTask; folder?: TuFolder;
  ancestors?: TuTask[]; conflict?: TuConflict; conflictId?: string; record?: TuDayRecord;
  effect?: TuMoveEffect; undoneOpId?: string;
};
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const taskId = new RegExp('^task-' + uuid + '$');
const folderId = new RegExp('^folder-' + uuid + '$');
const rejected = (reason: TuRejectReason): TuDecision => ({ result: 'rejected', reason });

export function normalizeTuTime(v:string | null): string | null {
  if (v === null) return null;
  const [h, m, raw = '00'] = v.split(':');
  const [s, fraction = ''] = raw.split('.');
  const decimal=fraction.replace(/0+$/,'');
  return h + ':' + m + ':' + s + (decimal ? '.'+decimal : '');
}
function sameFields(a: object, b: object): boolean {
  return Object.entries(b).every(([key, val]) => {
    const old = Reflect.get(a, key);
    return key === 'do_time' ? normalizeTuTime(old) === normalizeTuTime(val) : old === val;
  });
}
function changedByOther(mark: TuMark | undefined, base: number, device: string): boolean {
  return mark !== undefined && mark.s > base && mark.d !== device;
}
function checkParent(id: string, parent: string | null, ctx: TuDecisionContext): TuRejectReason | undefined {
  const seen = new Set([id]);
  while (parent !== null) {
    if (seen.has(parent) || seen.size > 64) return 'parent-cycle';
    seen.add(parent);
    const row = ctx.getTask?.(parent);
    if (!row) return 'parent-missing';
    parent = row.parent_id;
  }
}
function taskFromPut(op: TuPutOp, mark: TuMark, stamp: string): TuTask {
  const r = op.row;
  const groups: TuGroups = { title: mark, when: mark, order: mark };
  if (r.memo != null) groups.memo = mark;
  if (r.due_date != null) groups.due = mark;
  if (r.folder_id != null) groups.folder = mark;
  if (r.parent_id != null) groups.parent = mark;
  return { id: op.id, title: r.title, memo: r.memo ?? null, folder_id: r.folder_id ?? null, parent_id: r.parent_id ?? null,
    status: 'open', percent: 0, done_on: null, do_unit: r.do_unit, do_date: r.do_date ?? null, do_time: r.do_time ?? null,
    sort_key: r.sort_key, first_date: r.do_date ?? null, due_date: r.due_date ?? null, wait_since: null, postpone_count: 0,
    moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, ext: {}, groups,
    deleted_at: null, delete_batch: null, seq: mark.s, created_at: stamp, updated_at: stamp };
}
function previousPlacement(row: TuTask): TuMoveEffect {
  return {prev: {...groupValue(row,'when'), sort_key: row.sort_key, first_date: row.first_date}, postponed: false, record_prev: null};
}
function moveRecord(row: TuTask, op: TuMoveOp, mark: TuMark, stamp: string, ctx: TuDecisionContext, effect: TuMoveEffect): TuDayRecord | undefined {
  if (!row.do_date || row.do_date > op.today || (row.do_date === op.to.do_date && row.do_unit === op.to.do_unit)) return;
  const old = ctx.getRecord?.(row.id, row.do_date);
  effect.postponed = true;
  effect.record_prev = old ?? null;
  const end = periodEnd(row.do_unit, row.do_date)!;
  return { percent: null, memo: null, do_time: null, done_subtask_ids: null, source: 'user', ext: {}, created_at: stamp,
    ...old, task_id: row.id, day: row.do_date, moved_to: op.to.do_date, moved_unit: op.to.do_unit,
    late_days: end < op.today ? daysBetween(end, op.today) : null, at_ms: mark.t, device_id: mark.d,
    deleted_at: null, seq: mark.s, updated_at: stamp };
}
/** For resolve, row is the conflict's entity and openConflict may be a resolved conflict (idempotent noop).
 * For folder.put, the row argument is unused; getFolder checks for an existing ID.
 * The optional context supplies the account's next seq and rows referenced by a relational op.
 */
export function decide(row: TuTask | undefined | null, op: TuOp, deviceId: string, nowMs: number,
  openConflict: TuConflict | null | undefined, ctx: TuDecisionContext = {}): TuDecision {
  if (!isTuOp(op)) return rejected('shape');
  if(op.kind==='task.put')op={...op,row:{...op.row,do_time:normalizeTuTime(op.row.do_time ?? null)}};
  else if(op.kind==='task.move')op={...op,to:{...op.to,do_time:normalizeTuTime(op.to.do_time)}};
  const seq = ctx.seq ?? (row?.seq ?? 0) + 1;
  const mark = { s: seq, t: Math.min(op.at, nowMs), d: deviceId };
  const stamp = new Date(nowMs).toISOString();
  const update = {seq, updated_at: stamp};
  if (op.kind === 'task.put') {
    if (!taskId.test(op.id)) return rejected('id');
    if (row || ctx.getTask?.(op.id)) return rejected('exists');
    const badParent = checkParent(op.id, op.row.parent_id ?? null, ctx);
    if (badParent) return rejected(badParent);
    if (op.row.folder_id && !ctx.getFolder?.(op.row.folder_id)) return rejected('folder-missing');
    if ((ctx.taskCount ?? 0) >= 50_000) return rejected('limit');
    return {result: 'applied', row: taskFromPut(op, mark, stamp)};
  }
  if (op.kind === 'folder.put') {
    if (!folderId.test(op.id)) return rejected('id');
    if (ctx.getFolder?.(op.id)) return rejected('exists');
    if ((ctx.folderCount ?? 0) >= 1_000) return rejected('limit');
    return {result: 'applied', folder: {id: op.id, ...op.row, parent_id: null, color: null, icon: null,
      end_date: null, pinned: false, closed_on: null, source: null, ext: {}, groups: {title: mark, order: mark},
      ...update, created_at: stamp, deleted_at: null, delete_batch: null}};
  }
  if (op.kind === 'conflict.resolve') {
    if (!openConflict || openConflict.id !== op.id) return rejected('conflict-missing');
    if (openConflict.resolved_at !== null) return {result: 'noop'};
    if (!row || row.id !== openConflict.entity_id) return rejected('missing');
    let resolved = {...row, ...update};
    if (op.choose === 'other') {
      const other = openConflict.other.find(v => v.d === op.otherDevice)
        ?? openConflict.other.reduce<typeof openConflict.other[number] | undefined>((latest,v) => !latest || v.t > latest.t ? v : latest, undefined);
      if (!other) return rejected('conflict-missing');
      resolved = {...resolved, ...other.v, groups: {...row.groups, [openConflict.grp]: mark}};
    }
    return {result: 'applied', row: resolved, conflict: {...openConflict, ...update, resolved_at: stamp, resolution: op.choose, resolved_by: deviceId}};
  }
  if (!row) return rejected('missing');
  if (op.kind === 'task.delete') {
    if (row.deleted_at !== null) return {result: 'noop'};
    if (Object.values(row.groups).some(g => changedByOther(g, op.base, deviceId))) return {result: 'kept-other'};
    return {result: 'applied', row: {...row, deleted_at: stamp, delete_batch: op.deleteBatch, ...update}};
  }
  if (op.kind === 'task.restore' && row.deleted_at === null) return {result: 'noop'};
  if (op.kind === 'task.set' && op.group === 'parent') {
    const reason = checkParent(op.id, op.value.parent_id, ctx);
    if (reason) return rejected(reason);
  }
  if (op.kind === 'task.set' && op.group === 'folder' && op.value.folder_id && !ctx.getFolder?.(op.value.folder_id)) return rejected('folder-missing');
  if (op.kind === 'task.move' && op.today > addDays(stamp.slice(0,10), 1)) return rejected('today');

  const revive = (t: TuTask): TuTask => ({...t, deleted_at: null, delete_batch: null, ...update});
  const ancestors: TuTask[] = [];
  let ancestor = row.parent_id ? ctx.getTask?.(row.parent_id) : undefined;
  const seen = new Set([row.id]);
  while (ancestor && !seen.has(ancestor.id)) {
    seen.add(ancestor.id);
    if (ancestor.deleted_at !== null) ancestors.push(revive(ancestor));
    ancestor = ancestor.parent_id ? ctx.getTask?.(ancestor.parent_id) : undefined;
  }
  const revived = row.deleted_at !== null || ancestors.length > 0;
  const current = row.deleted_at !== null ? revive(row) : row;
  const revival: Partial<TuDecision> = { ...(current !== row ? {row: current} : {}), ...(ancestors.length ? {ancestors} : {}) };
  if (op.kind === 'task.restore') return {result: 'applied', row: current, ...revival};

  const group = op.kind === 'task.move' ? 'when' : op.group;
  const value = op.kind === 'task.move' ? op.to : op.value;
  const groupMark = current.groups[group];
  const foreign = changedByOther(groupMark, op.base, deviceId);
  const conflict = openConflict?.resolved_at === null && openConflict.entity_id === row.id && openConflict.grp === group ? openConflict : undefined;
  function recordConflict(g: TuAskGroup, proposed: TuConflictValue): TuDecision {
    const other = {d: deviceId, t: mark.t, v: proposed};
    const next: TuConflict = conflict ? {...conflict, ...update, other: [...conflict.other.filter(v => v.d !== deviceId), other]}
      : {id: (ctx.conflictId ?? newConflictId)(), entity: 'task', entity_id: current.id, grp: g, kept: groupValue(current, g),
        other: [other], ext: {}, ...update, created_at: stamp, resolved_at: null, resolution: null, resolved_by: null};
    return {result: 'conflict', ...revival, conflict: next, conflictId: next.id};
  }
  const outcome = revived ? 'revived' : 'applied';
  function write(group: TuGroup, patch: Partial<TuTask>, order = false): TuDecision {
    const next = {...current, ...patch, ...update, groups: {...current.groups, [group]: mark, ...(order ? {order: mark} : {})}};
    return {result: outcome, ...revival, row: next,
      ...(conflict ? {conflict: {...conflict, ...update, kept: groupValue(next, conflict.grp)}} : {})};
  }
  if (op.kind === 'task.move' && op.undoOf !== undefined) {
    const original = ctx.getMove?.(op.undoOf);
    if (!original || original.id !== op.id || (original.result !== 'applied' && original.result !== 'revived') || original.effect.undone_by) return rejected('undo-missing');
    const effect = original.effect;
    const prev = effect.prev;
    if (foreign || (conflict && groupMark?.d !== deviceId)) {
      return recordConflict('when', {do_unit: prev.do_unit, do_date: prev.do_date, do_time: prev.do_time});
    }
    const decision = write('when', {...prev, postpone_count: Math.max(0,current.postpone_count - Number(effect.postponed))}, true);
    decision.undoneOpId = op.undoOf;
    if (effect.postponed && prev.do_date !== null) {
      const record = ctx.getRecord?.(op.id, prev.do_date);
      if (effect.record_prev) decision.record = {...effect.record_prev, ...update};
      else if (record) decision.record = {...record, deleted_at: stamp, ...update};
    }
    return decision;
  }
  if (sameFields(current, value) && (op.kind !== 'task.move' || current.sort_key === op.sort_key)) {
    if (!revived) return {result: 'noop'};
    return {result: 'revived', ...revival, ...(op.kind === 'task.move' ? {effect: previousPlacement(current)} : {})};
  }
  if (isAskGroup(group) && ((conflict && groupMark?.d !== deviceId) || foreign)) return recordConflict(group, value as TuConflictValue);
  if (op.kind === 'task.set') {
    if (foreign && groupMark && mark.t < groupMark.t) return {result: 'kept-other', ...revival};
    return write(group, op.value, group === 'parent');
  }
  const effect = previousPlacement(current);
  const record = moveRecord(current, op, mark, stamp, ctx, effect);
  return {...write('when', {...op.to, sort_key: op.sort_key, first_date: current.first_date ?? op.to.do_date,
    postpone_count: current.postpone_count + Number(effect.postponed)}, true), effect, ...(record ? {record} : {})};
}

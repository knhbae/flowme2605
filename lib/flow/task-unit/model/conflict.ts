import { addDays, daysBetween, periodEnd } from '../compute/dates';
import { isStage3,type S3Effect,type S3Change } from './stage3';
import { stage3Decision,type Stage3Context } from './stage3-decision';
import { groupValue, isAskGroup } from './groups';
import { newConflictId } from './ids';
import { decideFolder } from './folders';
import { decideProgress, type ProgressEffect } from './progress';
import { TU_MEMO_LIMIT } from './limits';
import { reopenConflict, type ResolutionEffect } from './resolution';
import type { TuMoveOp, TuOp, TuOutcome, TuPutOp, TuRejectReason } from './ops';
import type { TuAskGroup, TuConflict, TuConflictValue, TuDayRecord, TuFolder, TuGroup, TuGroups, TuJson, TuMark, TuTask, TuWhen } from './types';
import { dayHasRecord, recordVersion } from './version';
import { isTuOp } from './wire';
import { keepOngoingOpen, readOngoing, type TuOngoing, type TuOngoingEffect } from './ongoing-read';
import { laterDecide } from './op-registry';
import { eventMarker } from './event-read';
import { isMilestone } from './task-base';

export type TuMoveEffect = {
  prev: TuWhen & Pick<TuTask, 'sort_key' | 'first_date'>;
  /** Only I3 moves record ownership of the order field. */
  orderChanged?: boolean;
  postponed: boolean;
  record_prev: TuDayRecord | null;
  undone_by?: string;
  /** '하는 중' 1단계 only: that move had ended 하는 중; its undo puts this state back (SQL: effect.ongoingBefore). Moves under
   *  모델 v2 (20261201120000) keep the marker and leave this out; receipts written before still carry it. */
  ongoing?: TuOngoing;
};
export type TuPriorMove = { id: string; result: TuOutcome; effect: TuMoveEffect; device?:string };
export type TuDecisionContext = Stage3Context & {
  seq?: number;
  getTask?: (id: string) => TuTask | undefined;
  getFolder?: (id: string) => TuFolder | undefined;
  folders?:()=>Iterable<TuFolder>;
  tasks?:()=>Iterable<TuTask>;
  /** seq: the op's own seq (its receipt), which names it in the task's done mark when its effect has no s (before v3). */
  getProgress?:(opId:string)=>{id:string;device:string;effect:ProgressEffect;undone?:boolean;seq?:number;result?:string}|undefined;
  getResolution?:(opId:string)=>{effect:ResolutionEffect;undone?:boolean}|undefined;
  getConflict?:(id:string)=>TuConflict|undefined;
  getOpenConflict?:(id:string,group:TuAskGroup)=>TuConflict|undefined;
  optimistic?:boolean;
  i3?:boolean;
  getRecord?: (id: string, day: string) => TuDayRecord | undefined;
  /** 기록 종류 v3: the latest record of this task on or before the day that holds a number (a one-off task carries it). */
  getLastRecord?: (id: string, day: string) => TuDayRecord | undefined;
  /** 기록 종류 v3: this task's live records after the day that hold a number, oldest first (they move with an earlier day). */
  getLaterRecords?: (id: string, day: string) => TuDayRecord[];
  /** Every day row of a task, deleted ones included (기록 종류 v3, r6: an undo reads their versions). */
  getRecords?: (id: string) => TuDayRecord[];
  getMove?: (opId: string) => TuPriorMove | undefined;
  /** '하는 중' 1단계: a task.ongoing receipt (its undo reads it). */
  getOngoing?: (opId: string) => {id:string;device?:string;result:TuOutcome;effect:TuOngoingEffect;undone?:boolean}|undefined;
  /** 일정 줄 (event-fix 20261215): a task.kind receipt (its undo reads it, model/event.ts). */
  getKind?: (opId: string) => import('./event').TuKindReceipt | undefined;
  /** Server only: false when the account may not write 하는 중 (not a today-v4 preview account). */
  ongoingAllowed?: boolean;
  taskCount?: number;
  folderCount?: number;
  conflictId?: () => string;
};
/** A runner commits these replacements together with the op receipt, or discards the command. */
export type TuDecision = {
  result: TuOutcome; reason?: TuRejectReason; row?: TuTask; folder?: TuFolder;
  ancestors?: TuTask[]; conflict?: TuConflict; conflictId?: string; record?: TuDayRecord;
  /** 기록 종류 v3: later day records of the same task whose number moved with this one (a one-off task's number runs on). */
  laterRecords?: TuDayRecord[];
  s3?:S3Change[];s3Effect?:S3Effect;undoneS3?:string;
  effect?: TuMoveEffect; undoneOpId?: string;
  progressEffect?:ProgressEffect; undoneProgress?:string;
  resolutionEffect?:ResolutionEffect; undoneResolution?:string;
  ongoingEffect?:TuOngoingEffect; undoneOngoing?:string;
  kindEffect?:import('./event').TuKindEffect; undoneKind?:string;
};
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const taskId = new RegExp('^task-' + uuid + '$');
const rejected = (reason: TuRejectReason): TuDecision => ({ result: 'rejected', reason });
/** SQL 20261215100000 (tu_operation_internal_v1): 끝냄 or 진행률 on an 일정 (not a 기준 날) is refused. */
export function eventDoneRefused(op: TuOp, row: TuTask): boolean {
  if (!eventMarker(row.ext) || isMilestone(row.own_values)) return false;
  if (op.kind === 'record.put') return op.end !== 'open';
  if (op.kind !== 'task.set' || op.group !== 'done') return false;
  return op.value.status !== 'open' || !!op.value.percent || op.value.done_on !== null;
}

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
function descendants(id:string,ctx:TuDecisionContext):TuTask[]{
  const children=new Map<string,TuTask[]>();
  for(const task of ctx.tasks?.()??[]){if(task.parent_id){const group=children.get(task.parent_id)??[];group.push(task);children.set(task.parent_id,group);}}
  const out:TuTask[]=[],seen=new Set([id]),pending=[id];
  for(let i=0;i<pending.length;i++)for(const child of children.get(pending[i])??[]){
    if(!seen.has(child.id)){seen.add(child.id);out.push(child);pending.push(child.id);}
  }
  return out;
}
function taskFromPut(op: TuPutOp, mark: TuMark, stamp: string): TuTask {
  const r=op.row.parent_id ? {...op.row,do_unit:'none' as const,do_date:null,do_time:null,folder_id:null} : op.row;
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
  // 기록 종류 v3 r7 (Neon audit P2-4): a move is no record write — the day row keeps its writer, time and record version (a row
  // the move makes has record version 0), so a record.put made offline before it is not turned away by it.
  return { percent: null, memo: null, do_time: null, done_subtask_ids: null, source: 'user', created_at: stamp,
    at_ms: mark.t, device_id: mark.d, ...old, task_id: row.id, day: row.do_date, moved_to: op.to.do_date, moved_unit: op.to.do_unit,
    late_days: end < op.today ? daysBetween(end, op.today) : null, deleted_at: null, seq: mark.s, updated_at: stamp,
    // The row's own record version, carried (Neon r6e P2-3): one from before 20261124140000 gets the seq it had.
    // A deleted row the move brings back is a new row (20261125160000, Neon r6g P2): 0, or the move's seq when it holds a record.
    ext: old ? { ...old.ext, recVer: old.deleted_at ? (dayHasRecord(old) ? mark.s : 0) : recordVersion(old) } : { recVer: 0 } };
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
  else if(op.kind==='task.ongoing' && op.action==='return')op={...op,to:{...op.to,do_time:normalizeTuTime(op.to.do_time)}};
  const seq = ctx.seq ?? (row?.seq ?? 0) + 1;
  const mark = { s: seq, t: Math.min(op.at, nowMs), d: deviceId };
  const stamp = new Date(nowMs).toISOString();
  const update = {seq, updated_at: stamp};
  if(isStage3(op))return stage3Decision(op,mark,stamp,ctx);
  if(op.kind==='conflict.reopen')return reopenConflict(op,mark,stamp,ctx);
  // Decided by model/ongoing.ts once loaded (G-02); before that the device's copy waits for the server's answer.
  if(op.kind==='task.ongoing'){const ongoing=laterDecide(op.kind);return ongoing?ongoing(row,op,mark,stamp,ctx):{result:'noop'};}
  // 일정 줄 2a: decided by model/event.ts once loaded; before that the server decides.
  if(op.kind==='task.kind'){const kind=laterDecide(op.kind);return kind?kind(row,op,mark,stamp,ctx):{result:'noop'};}
  if (op.kind === 'task.put') {
    if (!taskId.test(op.id)) return rejected('id');
    if (row || ctx.getTask?.(op.id)) return rejected('exists');
    const badParent = checkParent(op.id, op.row.parent_id ?? null, ctx);
    if (badParent) return rejected(badParent);
    if (!op.row.parent_id && op.row.folder_id && ctx.getFolder?.(op.row.folder_id)?.deleted_at!==null) return rejected('folder-missing');
    if ((ctx.taskCount ?? 0) >= 50_000) return rejected('limit');
    return {result: 'applied', row: taskFromPut(op, mark, stamp)};
  }
  if (op.kind === 'folder.put' || op.kind==='folder.set' || op.kind==='folder.delete' || op.kind==='folder.restore')
    return decideFolder(op,mark,stamp,ctx);
  if (op.kind === 'conflict.resolve') {
    if (!openConflict || openConflict.id !== op.id) return rejected('conflict-missing');
    if (openConflict.resolved_at !== null) return {result: 'noop'};
    if (!row || row.id !== openConflict.entity_id) return rejected('missing');
    let resolved = {...row,...openConflict.kept,...update};
    let copy:TuTask|undefined;
    if (op.choose !== 'kept') {
      const other = openConflict.other.find(v => v.d === op.otherDevice)
        ?? openConflict.other.reduce<typeof openConflict.other[number] | undefined>((latest,v) => !latest || v.t > latest.t ? v : latest, undefined);
      if (!other) return rejected('conflict-missing');
      if(op.otherDevice && other.d!==op.otherDevice)return rejected('conflict-missing');
      if(op.choose==='other')resolved = {...resolved, ...other.v, groups: {...row.groups, [openConflict.grp]: mark}};
      else if(openConflict.grp==='memo' && 'memo' in other.v){
        const memo=[resolved.memo,other.v.memo].filter(v=>v!==null && v!=='').join('\n\n')||null;
        if(memo && [...memo].length>TU_MEMO_LIMIT)return rejected('limit');
        resolved={...resolved,memo,groups:{...row.groups,memo:mark}};
      } else {
        if(!op.copyId || !taskId.test(op.copyId))return rejected('id');
        if(ctx.getTask?.(op.copyId))return rejected('exists');
        if((ctx.taskCount??0)>=50_000)return rejected('limit');
        const source={...resolved,...other.v};
        const parent_id=openConflict.grp==='when'?null:source.parent_id;
        const copied=decide(null,{kind:'task.put',id:op.copyId,opId:op.opId,at:op.at,row:{title:source.title,memo:source.memo,parent_id,
          folder_id:source.folder_id,do_unit:source.do_unit,do_date:source.do_date,do_time:source.do_time,due_date:source.due_date,sort_key:source.sort_key}},deviceId,nowMs,null,ctx);
        if(!copied.row)return copied;
        copy=copied.row;
      }
    }
    const remaining=op.choose==='both' && op.otherDevice ? openConflict.other.filter(o=>o.d!==op.otherDevice) : [];
    const conflict=remaining.length?{...openConflict,other:remaining,kept:groupValue(resolved,openConflict.grp),...update}:
      {...openConflict,...update,resolved_at:stamp,resolution:op.choose,resolved_by:deviceId};
    return {result:'applied',row:resolved,...(copy?{ancestors:[copy]}:{}),conflict,
      resolutionEffect:{before:openConflict,seq,device:deviceId,...(copy?{copyId:copy.id}:{})}};
  }
  if (!row) return rejected('missing');
  if (op.kind === 'task.delete') {
    if (row.deleted_at !== null) return {result: 'noop'};
    if (Object.values(row.groups).some(g => changedByOther(g, op.base, deviceId))) return {result: 'kept-other'};
    const members=descendants(row.id,ctx).filter(r=>!r.deleted_at);
    if(members.some(r=>Object.values(r.groups).some(g=>changedByOther(g,op.base,deviceId))))return {result:'kept-other'};
    const remove=(r:TuTask)=>({...r,deleted_at:stamp,delete_batch:op.deleteBatch,...update});
    return {result:'applied',row:remove(row),ancestors:members.map(remove)};
  }
  if (op.kind === 'task.restore' && row.deleted_at === null) return {result: 'noop'};
  // 일정 줄 (Codex 3차 FIX 2, 원칙 A): an 일정 has no 마감 (SQL: the same refusal in tu_operation_internal_v1).
  if (op.kind === 'task.set' && op.group === 'due' && op.value.due_date && eventMarker(row.ext)) return rejected('shape');
  // event-fix 20261215 (Codex P1, SQL 20261215100000): nor 끝냄 or 진행률. A device that still shows it as a 할 일 (it has not
  // read the switch yet) is refused here; only the open, 0 % value (a switch's own op) goes through. A 기준 날 keeps its rule.
  if (eventDoneRefused(op, row)) return rejected('shape');
  if (op.kind === 'task.set' && op.group === 'parent') {
    const reason = checkParent(op.id, op.value.parent_id, ctx);
    if (reason) return rejected(reason);
  }
  if (op.kind === 'task.set' && op.group === 'folder' && op.value.folder_id && ctx.getFolder?.(op.value.folder_id)?.deleted_at!==null) return rejected('folder-missing');
  if (op.kind === 'task.move' && op.today > addDays(stamp.slice(0,10), 1)) return rejected('today');

  const revive = (t: TuTask): TuTask => ({...t, deleted_at:null,delete_batch:null,
    folder_id:t.folder_id && ctx.getFolder?.(t.folder_id)?.deleted_at!==null ? null:t.folder_id,...update});
  const ancestors: TuTask[] = [];
  let ancestor = row.parent_id ? ctx.getTask?.(row.parent_id) : undefined;
  const seen = new Set([row.id]);
  while (ancestor && !seen.has(ancestor.id)) {
    seen.add(ancestor.id);
    if (ancestor.deleted_at !== null) ancestors.push(revive(ancestor));
    ancestor = ancestor.parent_id ? ctx.getTask?.(ancestor.parent_id) : undefined;
  }
  // A date operation made against an earlier version must not restore a tombstone.
  // This also covers the linked-date fields of the same command and its inverse.
  if (ctx.i3 && (op.kind === 'task.move' || op.kind === 'task.set' && (op.group === 'due' || op.group === 'extra')) &&
      ((row.deleted_at && row.seq > op.base) || ancestors.some(t => (ctx.getTask?.(t.id)?.seq ?? 0) > op.base))) {
    return {result: 'kept-other'};
  }
  const revived = row.deleted_at !== null || ancestors.length > 0;
  const current = row.deleted_at !== null ? revive(row) : row;
  const revival: Partial<TuDecision> = { ...(current !== row ? {row: current} : {}), ...(ancestors.length ? {ancestors} : {}) };
  if(op.kind==='record.put'){
    // An undo is decided on the task as it is (Neon r6e P2-1): a deleted task is not revived first, as in SQL.
    const progress=keepOngoingOpen(current,op,decideProgress(op.undoOf?row:current,op,mark,stamp,ctx));
    if(progress.result!=='applied' && progress.result!=='revived')return progress;
    return {...revival,...progress,result:revived?'revived':'applied',ancestors};
  }
  if (op.kind === 'task.restore'){
    const members=descendants(row.id,ctx).filter(t=>t.deleted_at && row.delete_batch && t.delete_batch===row.delete_batch);
    return {result:'applied',row:current,ancestors:[...ancestors,...members.map(revive)]};
  }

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
    if(group==='folder' && current.ext.detachedFolder){
      const {detachedFolder:_,...ext}=current.ext;next.ext=ext;
    }
    return {result: outcome, ...revival, row: next,
      ...(conflict ? {conflict: {...conflict, ...update, kept: groupValue(next, conflict.grp)}} : {})};
  }
  if (op.kind === 'task.move' && op.undoOf !== undefined) {
    const original = ctx.getMove?.(op.undoOf);
    if (!original || original.id !== op.id || (original.device && original.device!==deviceId) ||
      (original.result !== 'applied' && original.result !== 'revived') || original.effect.undone_by) return rejected('undo-missing');
    const effect = original.effect;
    const prev = effect.prev;
    if (foreign || (conflict && groupMark?.d !== deviceId)) {
      return recordConflict('when', {do_unit: prev.do_unit, do_date: prev.do_date, do_time: prev.do_time});
    }
    const sameBucket = current.do_unit === prev.do_unit && current.do_date === prev.do_date;
    const keepOrder = sameBucket && changedByOther(current.groups.order, op.base, deviceId);
    let nextPrev = keepOrder ? {...prev, sort_key: current.sort_key} : prev;
    let writeOrder = !sameBucket || (!keepOrder && nextPrev.sort_key !== current.sort_key);
    if (ctx.i3) {
      // Only the I3 inverse can opt out of restoring the original order across buckets.
      writeOrder = !!effect.orderChanged && !changedByOther(current.groups.order, op.base, deviceId)
        && prev.sort_key !== current.sort_key;
      if (!writeOrder) nextPrev = {...prev, sort_key: current.sort_key};
    }
    const decision = write('when', {...nextPrev, postpone_count: Math.max(0,current.postpone_count - Number(effect.postponed))}, writeOrder);
    decision.undoneOpId = op.undoOf;
    // A move made before 모델 v2 had ended 하는 중; its undo makes it 하는 중 again (unless it already is). A v2 move keeps
    // the marker, so its undo leaves it as it is (SQL: the same rule in tu_operation_internal_v1, 20261201120000).
    if (effect.ongoing && decision.row && !readOngoing(decision.row.ext))
      decision.row = {...decision.row, ext: {...decision.row.ext, ongoing: effect.ongoing as unknown as TuJson}};
    if (effect.postponed && prev.do_date !== null) {
      const record = ctx.getRecord?.(op.id, prev.do_date);
      const before=effect.record_prev;
      if(record){
        // 기록 종류 v3 (Codex r5b) + progress notes: a number, timer, ending, or rec_values is the day's own record too; the row stays.
        const hasRecValues=!!(record.ext.rec_values && typeof record.ext.rec_values==='object' && !Array.isArray(record.ext.rec_values) && Object.keys(record.ext.rec_values).length>0);
        const independent=record.percent!==null||record.memo!==null||record.do_time!==null||record.done_subtask_ids!==null||
          record.amount!=null||record.started_at!=null||record.done_kind!=null||hasRecValues;
        decision.record={...record,moved_to:before?.moved_to??null,moved_unit:before?.moved_unit??null,late_days:before?.late_days??null,
          // A row someone deleted since stays deleted (Neon audit P2-3): the move undo puts back only the placement.
          deleted_at:(!before||before.deleted_at)&&!independent?stamp:record.deleted_at,...update};
      }
    }
    return decision;
  }
  const sameMoveBucket = op.kind === 'task.move' && current.do_unit === op.to.do_unit && current.do_date === op.to.do_date;
  const keepMoveOrder = sameMoveBucket && changedByOther(current.groups.order, op.base, deviceId);
  const moveSortKey = op.kind === 'task.move' ? (keepMoveOrder ? current.sort_key : op.sort_key) : undefined;
  if (sameFields(current, value) && (op.kind !== 'task.move' || current.sort_key === moveSortKey)) {
    // 기록 종류 v3 (Neon review of 17819716, 총괄 11/25): a check with the value the task already has still writes the done mark,
    // the record version an undo reads, so another device's undo leaves this device's 완료. A resent opId never gets here.
    if (op.kind === 'task.set' && group === 'done' && !revived) return write('done', {});
    if (!revived) return {result: 'noop'};
    return {result: 'revived', ...revival, ...(op.kind === 'task.move' ? {effect: previousPlacement(current)} : {})};
  }
  if (isAskGroup(group) && ((conflict && groupMark?.d !== deviceId) || foreign)) return recordConflict(group, value as TuConflictValue);
  if (op.kind === 'task.set') {
    if (foreign && groupMark && (group === 'extra' || mark.t < groupMark.t)) return {result: 'kept-other', ...revival};
    return write(group, op.value, group === 'parent');
  }
  const effect = previousPlacement(current);
  if (ctx.i3) effect.orderChanged = moveSortKey !== current.sort_key;
  const record = moveRecord(current, op, mark, stamp, ctx, effect);
  const writeOrder = !sameMoveBucket || (!keepMoveOrder && moveSortKey !== current.sort_key);
  const moved = write('when', {...op.to, sort_key: moveSortKey!, first_date: current.first_date ?? op.to.do_date,
    postpone_count: current.postpone_count + Number(effect.postponed)}, writeOrder);
  // 하는 중 모델 v2 (12/1): a move keeps the marker (ext is carried by write); a 하는 중 on a day or a time stays 하는 중.
  return {...moved, effect, ...(record ? {record} : {})};
}

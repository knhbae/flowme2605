import { redirectedTaskFolder } from './folder-recovery';
import { noteKey, type RecordNote, occurrenceKey,preferences, type Stage3Tables,type S3Kind,type TuRepeat,type TuOccurrence,type TuDayMemo,type TuPreferenceRow } from '../model/stage3';
import { decide, type TuDecisionContext } from '../model/conflict';
import { gateRecordOpForSend } from '../model/record-extra';
import type { TuDecision, TuMoveEffect } from '../model/conflict';
import { groupValue } from '../model/groups';
import type { TuOp } from '../model/ops';
import { activeHeldOps } from '../model/store-port';
import type { TuConflict, TuDayRecord, TuFolder, TuRows, TuTask } from '../model/types';
import { rowKey, type Inverse, type Kind, type RowValue, type Snapshot, type StoredRow } from './idb';
import type { TuTimeBlock } from '../model/time-blocks';
import { isSeriesOp, type TuAnchorSeries } from '../model/anchor-series';
import { holdsRecord, type RecordRow } from '../repeat/stop-day';

const previewRepeatSplits = new Set<string>();
export function markPreviewRepeatSplit(opId: string) { previewRepeatSplits.add(opId); }
export function unmarkPreviewRepeatSplit(opId: string) { previewRepeatSplits.delete(opId); }
/** 시각 알림 r4 원칙 4 (Codex r3 P1-2): a held (refused) command stays recoverable, but the screen shows only what the
 * server confirmed. A held command that carries the account's notifications is left out whole. Any op counts, superseded or
 * not: the command is undone as one. (r5 원칙 6: v1 has no per-round mute, so no round command carries an alarm field.) */
const carriesAlarm = (op: TuOp) => op.kind === 'settings.set' && Object.hasOwn(op.value, 'notifications');
/**
 * r5 원칙 2 (Codex r4 P0-2, P1-4): the server version under each round copy this device shows. A round this device changed and
 * has not heard back about shows seq 0 (its own copy); an edit made on that copy goes with the version the server last gave
 * for the round when the copy was drawn. An editor reads it when it opens and keeps it: a later answer draws a new copy and
 * leaves the open editor's number alone, so a change made elsewhere meanwhile is judged stale on the server, never written over.
 */
const seenRounds = new WeakMap<object, number>();
export const seenSeq = (row: { seq: number } | null | undefined): number => row ? seenRounds.get(row) ?? row.seq : 0;

export function value<R extends RowValue>(s:Snapshot,kind:Kind,id:string): R | undefined {
  return s.rows.get(rowKey(kind,id))?.value as R | undefined;
}
export function putValue(s:Snapshot,kind:Kind,id:string,row:RowValue,local:boolean) {
  const key = rowKey(kind,id);
  const old = s.rows.get(key);
  const server = old?.local ? old.local.server : old?.value ?? null;
  s.rows.set(key,{kind,id,value:row,local:local ? {server} : null});
}
export function localOp(s:Snapshot,op:TuOp,now:number,undoContext?:Inverse,i3=false): TuDecision {
  // Disk queues can predate note.put. A bundled snapshot must never enter the value overlay on reopen.
  if (!gateRecordOpForSend(op,true)) return {result:'noop'};
  op=redirectedTaskFolder(op,s.meta.folderRedirects);
  const getTask = (id:string)=>value<TuTask>(s,'task',id);
  const conflict = op.kind==='conflict.resolve' ? value<TuConflict>(s,'conflict',op.id) : undefined;
  const row = getTask(conflict?.entity_id ?? op.id);
  const ctx: TuDecisionContext = {
    seq: row?.seq ?? 0,getTask,getFolder:id=>value<TuFolder>(s,'folder',id),
    getS3:<K extends S3Kind>(k:K,id:string)=>value<Stage3Tables[K]>(s,k,id),
    getOccurrences:function*(id){for(const r of s.rows.values())if(r.kind==='occurrence'){
      const occ=r.value as TuOccurrence;if(occ.repeat_id===id)yield occ;
    }},
    getTimeBlocks:function*(id){for(const r of s.rows.values())if(r.kind==='timeBlock'){
      const block=r.value as TuTimeBlock;if(block.target_id===id)yield block;
    }},
    hasRepeatRecords:id=>holdsRecord(id,Array.from(s.rows.values(),r=>r.value as RecordRow)),
    getS3Effect:id=>(undoContext?[...s.meta.undo,undoContext]:s.meta.undo).flatMap(u=>u.s3??[]).findLast(r=>r.opId===id),
    getRecord:(id,day)=>value<TuDayRecord>(s,'record',id+'|'+day),
    getLastRecord:(id,day)=>{let best;for(const r of Array.from(s.rows.values()).flatMap(r=>r.kind==='record'?[r.value as TuDayRecord]:[]))if(r.task_id===id&&!r.deleted_at&&r.day<=day&&r.amount!=null&&(!best||r.day>best.day))best=r;return best;},
    getLaterRecords:(id,day)=>Array.from(s.rows.values()).flatMap(r=>r.kind==='record'?[r.value as TuDayRecord]:[])
      .filter(r=>r.task_id===id&&!r.deleted_at&&r.day>day&&r.amount!=null).sort((x,y)=>x.day.localeCompare(y.day)),
    tasks:()=>Array.from(s.rows.values()).flatMap(r=>r.kind==='task'?[r.value as TuTask]:[]),
    folders:()=>Array.from(s.rows.values()).flatMap(r=>r.kind==='folder'?[r.value as TuFolder]:[]),
    optimistic:true,i3,getConflict:id=>value<TuConflict>(s,'conflict',id),
    getOpenConflict:(id,grp)=>Array.from(s.rows.values()).flatMap(r=>r.kind==='conflict'?[r.value as TuConflict]:[]).find(c=>c.entity_id===id && c.grp===grp && !c.resolved_at),
    getResolution:id=>(undoContext?[...s.meta.undo,undoContext]:s.meta.undo).flatMap(e=>e.resolutions??[]).findLast(r=>r.opId===id),
    getProgress:opId=>(undoContext?[...s.meta.undo,undoContext]:s.meta.undo).flatMap(e=>e.progress??[]).findLast(p=>p.opId===opId),
    getOngoing:opId=>{const e=(undoContext?[...s.meta.undo,undoContext]:s.meta.undo).flatMap(u=>u.ongoing??[]).findLast(r=>r.opId===opId);
      return e?{id:e.id,device:s.meta.deviceId,result:'applied',effect:e.effect}:undefined;},
    getKind:opId=>{const e=(undoContext?[...s.meta.undo,undoContext]:s.meta.undo).flatMap(u=>u.kinds??[]).findLast(r=>r.opId===opId);
      return e?{id:e.id,device:s.meta.deviceId,result:'applied',effect:e.effect}:undefined;},
    getMove:id=>{
      const move = (undoContext?[...s.meta.undo,undoContext]:s.meta.undo).flatMap(e=>e.moves??(e.move?[e.move]:[])).findLast(m=>m.id===id);
      return move ? {id:op.id,result:'applied',effect:move.effect} : undefined;
    },
  };
  // Pending changes are overlaid on the most recent server values; stale base checks run on the server.
  // A block.delete's base is the slot it saw (fix1 P0-2), checked here too: a block another device moved stays in view.
  const local = 'base' in op && typeof op.base==='number' ? {...op,base:Number.MAX_SAFE_INTEGER} as TuOp : op;
  const result = decide(row,local,s.meta.deviceId,now,conflict,ctx);
  // A rejected command is still the user's local draft, including text over a server limit.
  if(result.result==='rejected' && op.kind==='task.set' && row)putValue(s,'task',row.id,{...row,...op.value},true);
  if((result.result==='rejected' || result.reason==='exists') && op.kind==='task.put'){
    const shell=decide(null,{...op,row:{title:'',do_unit:'none',sort_key:'K'}},s.meta.deviceId,now,null,{seq:row?.seq??0}).row;
    if(shell)putValue(s,'task',op.id,{...shell,...op.row,do_date:op.row.do_date ?? null,do_time:op.row.do_time ?? null},true);
  }
  if (op.kind==='task.move' && op.undoOf && result.reason==='undo-missing' && row) {
    putValue(s,'task',row.id,{...row,...op.to,sort_key:op.sort_key},true);
  }
  for(const c of result.s3??[])putValue(s,c.kind,c.key,c.row,true);
  if (result.row) putValue(s,'task',result.row.id,result.row,true);
  for (const parent of result.ancestors ?? []) putValue(s,'task',parent.id,parent,true);
  if (result.folder) putValue(s,'folder',result.folder.id,result.folder,true);
  if (result.record) putValue(s,'record',result.record.task_id+'|'+result.record.day,result.record,true);
  for (const later of result.laterRecords ?? []) putValue(s,'record',later.task_id+'|'+later.day,later,true);
  if (result.conflict && result.conflict.resolved_at) s.rows.delete(rowKey('conflict',result.conflict.id));
  else if(result.conflict && (op.kind==='conflict.resolve'||op.kind==='conflict.reopen'))putValue(s,'conflict',result.conflict.id,result.conflict,true);
  return result;
}
export function rebuild(s:Snapshot, rows:TuRows, conflicts:readonly TuConflict[], now:number) {
  for (const [key,r] of s.rows) {
    if (r.kind==='conflict' || (r.local && !r.local.server)) s.rows.delete(key);
    else if (r.local?.server) s.rows.set(key,{...r,value:r.local.server,local:null});
  }
  for(const r of rows.repeats??[])putValue(s,'repeat',r.id,r,false);
  for(const r of rows.occurrences??[])putValue(s,'occurrence',occurrenceKey(r.repeat_id,r.day),r,false);
  for(const r of rows.recordNotes??[])putValue(s,'recordNote',noteKey(r.target_type,r.target_id,r.day),r,false);
  for(const r of rows.timeBlocks??[])putValue(s,'timeBlock',r.id,r,false);
  for(const r of rows.anchorSeries??[])putValue(s,'anchorSeries',r.id,r,false);
  for(const r of rows.dayMemos??[])putValue(s,'dayMemo',r.id,r,false);
  for(const r of rows.preferences??[])putValue(s,'preferences',r.id,r,false);
  for (const task of rows.tasks) putValue(s,'task',task.id,task,false);
  for (const f of rows.folders) putValue(s,'folder',f.id,f,false);
  for (const r of rows.dayRecords) putValue(s,'record',r.task_id+'|'+r.day,r,false);
  if (s.meta.keptDates?.length) {
    const open = new Set(conflicts.filter(c => c.grp === 'when' && !c.resolved_at).map(c => c.id));
    s.meta.keptDates = s.meta.keptDates.filter(id => open.has(id));
  }
  for (const c of conflicts) {
    putValue(s,'conflict',c.id,c,false);
    const other = c.other.find(o=>o.d===s.meta.deviceId);
    const task = value<TuTask>(s,'task',c.entity_id);
    if (task && other && !(c.grp === 'when' && s.meta.keptDates?.includes(c.id))) putValue(s,'task',task.id,{...task,...other.v},true);
  }
  // r4 rule 2 (Codex r3 P1-09): a held command on a series (Held.series, read when it was refused) is not shown here (its
  // rounds would show next to the ones the server kept); it waits in 저장 못 한 변경, whole.
  // Keep refused moves copyable in 저장 상태 without laying their dates or dependent fields over the server rows.
  // A refused folder assignment is also only a draft if another device deleted the task:
  // replaying task.set on a tombstone would make it appear live again.
  // Other edits in the same card (for example a memo) are still local drafts.
  const refused = new Map<string, number>();
  const held = [...s.held.values()].filter(q=>!q.previousEpoch && !q.trackReceipt && !q.series && q.reason!=='move-rejected' && !q.ops.some(isSeriesOp) && !q.ops.some(carriesAlarm)).map(q=>{
    const moved = new Set(q.ops.flatMap(op=>op.kind==='task.move'?[op.id]:[]));
    const active = activeHeldOps(q);
    for (const op of active) if (op.kind === 'task.move') refused.set(op.id, Math.min(q.key, refused.get(op.id) ?? Infinity));
    return {...q,ops:active.filter(op=>
      !(op.kind==='task.set' && op.group==='folder' && value<TuTask>(s,'task',op.id)?.deleted_at) &&
      op.kind!=='task.move' && !(moved.size && (s.meta.ruleOps?.includes(op.opId) || op.kind.startsWith('block.') ||
        op.kind==='task.set' && op.group==='extra' && moved.has(op.id))) &&
      !op.kind.startsWith('note.') &&
    !(q.reason==='exists' && (op.kind==='repeat.split' && previewRepeatSplits.has(op.opId) ||
      op.kind==='occ.put' && ('title_snapshot' in op.value || 'memo' in op.value || 'time' in op.value))))};
  });
  // A second move may have captured the rejected placement as its starting point.
  // Replay gives its actual prior date, order and record, even for an already queued undo.
  const effects = new Map<string, TuMoveEffect>();
  const refresh = (entry: Inverse): Inverse => entry.moves?.some(m => effects.has(m.id))
    ? {...entry, moves: entry.moves.map(m => ({...m, effect: effects.get(m.id) ?? m.effect}))}
    : entry;
  const pending = [...s.outbox.values(),...held].sort((a,b)=>a.key-b.key);
  for (const cmd of pending) for (const op of cmd.ops) {
    if ('dateGuard' in cmd && cmd.dateGuard && op.kind.startsWith('task.')) {
      const t = value<TuTask>(s, 'task', op.id);
      if (!t || t.deleted_at || t.parent_id && value<TuTask>(s, 'task', t.parent_id)?.deleted_at) continue;
    }
    const undo = cmd.undoContext && effects.size ? refresh(cmd.undoContext) : cmd.undoContext;
    const result = localOp(s,op,now,undo,'dateGuard' in cmd && !!cmd.dateGuard);
    if (op.kind !== 'task.move' || op.undoOf || cmd.key <= (refused.get(op.id) ?? Infinity)
        || s.outbox.get(cmd.key)?.batchId) continue;
    if (result.effect) effects.set(op.opId, result.effect);
    else if (result.result === 'noop') {
      // A return to the confirmed day has no effect to replay. Until the
      // receipt retires its inverse, undo must leave that placement intact.
      const row = value<TuTask>(s, 'task', op.id);
      if (row) effects.set(op.opId, {prev: {...groupValue(row, 'when'), sort_key: row.sort_key, first_date: row.first_date},
        postponed: false, record_prev: null});
    }
  }
  if (effects.size) {
    s.meta.undo = s.meta.undo.map(refresh);
    for (const [key,q] of s.outbox) if (!q.batchId && q.undoContext) {
      const undoContext = refresh(q.undoContext);
      if (undoContext !== q.undoContext) s.outbox.set(key, {...q, undoContext});
    }
  }
}
export function reapplyPending(s:Snapshot,now:number) {
  const conflicts = [...s.rows.values()].flatMap(r=>r.kind==='conflict' ? [r.value as TuConflict] : []);
  rebuild(s,{tasks:[],folders:[],dayRecords:[]},conflicts,now);
}
const emptyRecords: readonly TuDayRecord[] = [];
const same = (a: unknown,b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const structuralFields = ['id','sort_key','parent_id','folder_id','do_unit','do_date','deleted_at'] as const;
const textAndBookkeeping = new Set<keyof TuTask>(['title','memo','groups','seq','created_at','updated_at']);
function sameTaskDetails(before:TuTask,after:TuTask) {
  return (Object.keys(after) as (keyof TuTask)[]).every(field=>
    textAndBookkeeping.has(field) || same(before[field],after[field]));
}
type Listener = () => void;
function subscribe(list: Set<Listener>, fn: Listener) { list.add(fn); return ()=>{list.delete(fn);}; }

export class MemoryRows {
  private rows = new Map<string,StoredRow>();
  private tasks = new Map<string,TuTask>();
  private taskList: readonly TuTask[] = [];
  private metadataChanged = false;
  private folders: readonly TuFolder[] = [];
  private conflicts: readonly TuConflict[] = [];
  private repeats:readonly TuRepeat[]=[];
  private occurrences:readonly TuOccurrence[]=[];
  private recordNotes:readonly RecordNote[]=[];
  getRecordNotes=()=>this.recordNotes;
  private timeBlocks:readonly TuTimeBlock[]=[];
  /** 시간 조각 rows as stored (deleted ones included); readers use liveTimeBlocks (model/time-blocks.ts). */
  getTimeBlocks=()=>this.timeBlocks;
  private anchorSeries:readonly TuAnchorSeries[]=[];
  /** 날짜 미정 일정 보관 rows as stored (deleted ones included; model/anchor-series.ts). */
  getAnchorSeries=()=>this.anchorSeries;
  private dayMemos:readonly TuDayMemo[]=[];
  private settings=preferences();
  /** r4 원칙 4 (Codex r3 P1-10): the account settings as the server last answered them, this device's unsent change not laid over. */
  private confirmedSettings=preferences();
  getConfirmedSettings=()=>this.confirmedSettings;
  getRepeats=()=>this.repeats;
  getOccurrences=()=>this.occurrences;
  getDayMemos=()=>this.dayMemos;
  getSettings=()=>this.settings;
  private records = new Map<string,readonly TuDayRecord[]>();
  private listeners = new Set<Listener>();
  private rowListeners = new Map<string,Set<Listener>>();
  private pinned = new Set<string>();
  private waiting = new Map<string,StoredRow | undefined>();
  private editing: string | null = null;
  private finishing = new Map<string,Promise<void>>();
  // Each list keeps its last published text while the editor reads the live task.
  private listedBeforeEdit = new Map<string,TuTask>();
  private generation?: number;
  readonly byDate = new Map<string,Set<string>>();
  readonly byFolder = new Map<string,Set<string>>();
  readonly byParent = new Map<string,Set<string>>();
  getTask = (id:string)=>this.tasks.get(id);
  getTasks = ()=>{
    // Commands also read the list for their base sequence. A bookkeeping-only
    // ACK must be available on the next read without notifying every view.
    if(this.metadataChanged)this.refreshTaskList();
    return this.taskList;
  };
  private refreshTaskList() {
    this.taskList=Array.from(this.tasks.values(),row=>this.listedBeforeEdit.get(row.id) ?? row);
    this.metadataChanged=false;
  }
  getFolders = ()=>this.folders;
  getConflicts = ()=>this.conflicts;
  getDayRecords = (id:string)=>this.records.get(id) ?? emptyRecords;
  subscribe = (fn:Listener)=>subscribe(this.listeners,fn);
  /** The rows did not change but how repeats project did (the lunar table loaded): views reading getRepeats draw again. */
  republishRepeats(){
    if(!this.repeats.length)return;
    this.repeats=[...this.repeats];
    this.listeners.forEach(fn=>fn());
  }
  subscribeTask = (id:string,fn:Listener)=>{
    const list = this.rowListeners.get(id) ?? new Set<Listener>();
    this.rowListeners.set(id,list);
    const off=subscribe(list,fn);
    return ()=>{off();if(!list.size)this.rowListeners.delete(id);};
  };
  begin(id:string) {
    this.editing=id;
    this.pinned.clear();
    let key: string | null = id;
    while (key && !this.pinned.has(key)) { this.pinned.add(key); key=this.tasks.get(key)?.parent_id ?? null; }
  }
  end(lastWrite?:Promise<void>) {
    const id=this.editing;
    this.editing=null;
    if(id && lastWrite) {
      this.finishing.set(id,lastWrite);
      const release=()=>{
        if(this.finishing.get(id)!==lastWrite)return;
        this.finishing.delete(id);
        if(this.listedBeforeEdit.has(id))this.publish(new Map(),false);
      };
      void lastWrite.then(release,release);
    }
    this.pinned.clear();
    const changes = this.waiting;
    this.waiting = new Map();
    this.publish(changes,false);
  }
  replace(s:Snapshot,remote:boolean,owned?:ReadonlySet<string>) {
    if(this.generation!==s.meta.generation) {
      this.editing=null;
      this.pinned.clear();
      this.waiting.clear();
      this.finishing.clear();
      this.generation=s.meta.generation;
    }
    const changes = new Map<string,StoredRow | undefined>(s.rows);
    for (const k of this.rows.keys()) if (!s.rows.has(k)) changes.set(k,undefined);
    this.publish(changes,remote,owned);
  }
  private publish(changes:Map<string,StoredRow|undefined>,remote:boolean,owned?:ReadonlySet<string>) {
    const notify = new Set<Listener>();
    const extra=new Set<S3Kind>();
    let tasks=false, folders=false, conflicts=false, records=false;
    for (const [key,r] of changes) {
      const old = this.rows.get(key);
      const kind = r?.kind ?? old?.kind, id = r?.id ?? old?.id;
      if (!kind || !id) continue;
      if ((remote || (owned && !owned.has(id))) && kind==='task' && this.pinned.has(id)) {
        if (!same(old?.value,r?.value)) this.waiting.set(key,r);
        else this.waiting.delete(key);
        continue;
      }
      if(kind==='task' && owned?.has(id))this.waiting.delete(key);
      // The settings row also tells what the server holds under a change on the way (local.server).
      if (same(old?.value,r?.value) && (kind!=='preferences' || same(old?.local,r?.local))) continue;
      if (r) this.rows.set(key,r); else this.rows.delete(key);
      if (r?.local && kind==='occurrence') seenRounds.set(r.value,(r.local.server as TuOccurrence|null)?.seq ?? 0);
      if (kind==='task') {
        const before = old?.value as TuTask | undefined, after = r?.value as TuTask | undefined;
        if (after) this.tasks.set(id,after); else this.tasks.delete(id);
        if(!before || !after || !sameTaskDetails(before,after)) {
          tasks=true;
          this.listedBeforeEdit.delete(id);
        } else if(this.editing===id || this.finishing.has(id)) {
          if(!this.listedBeforeEdit.has(id))this.listedBeforeEdit.set(id,before);
        } else if(before.title!==after.title || before.memo!==after.memo) tasks=true;
        else this.metadataChanged=true;
        if (!before || !after || structuralFields.some(k=>before[k]!==after[k])) {
          for (const [index,field] of [[this.byDate,'do_date'],[this.byFolder,'folder_id'],[this.byParent,'parent_id']] as const) {
            const prev=before?.[field] ?? '', next=after?.[field] ?? '';
            if (before) { const ids=index.get(prev); ids?.delete(id); if (!ids?.size) index.delete(prev); }
            if (after && !after.deleted_at) { const ids=index.get(next) ?? new Set<string>(); ids.add(id); index.set(next,ids); }
          }
        }
        this.rowListeners.get(id)?.forEach(fn=>notify.add(fn));
      } else if(kind==='folder') folders=true;
      else if(kind==='conflict') conflicts=true;
      else if(kind==='record')records=true;
      else {
        extra.add(kind);
        if (kind === 'timeBlock') {
          const prevTarget = (old?.value as TuTimeBlock | undefined)?.target_id;
          const nextTarget = (r?.value as TuTimeBlock | undefined)?.target_id;
          if (prevTarget) this.rowListeners.get(prevTarget)?.forEach(fn => notify.add(fn));
          if (nextTarget && nextTarget !== prevTarget) this.rowListeners.get(nextTarget)?.forEach(fn => notify.add(fn));
        }
      }
    }
    const entries=()=>[...this.rows.values()];
    if(extra.has('repeat'))this.repeats=entries().flatMap(r=>r.kind==='repeat'?[r.value as TuRepeat]:[]);
    if(extra.has('occurrence'))this.occurrences=entries().flatMap(r=>r.kind==='occurrence'?[r.value as TuOccurrence]:[]);
    if(extra.has('recordNote'))this.recordNotes=entries().flatMap(r=>r.kind==='recordNote'?[r.value as RecordNote]:[]);
    if(extra.has('timeBlock'))this.timeBlocks=entries().flatMap(r=>r.kind==='timeBlock'?[r.value as TuTimeBlock]:[]);
    if(extra.has('anchorSeries'))this.anchorSeries=entries().flatMap(r=>r.kind==='anchorSeries'?[r.value as TuAnchorSeries]:[]);
    if(extra.has('dayMemo'))this.dayMemos=entries().flatMap(r=>r.kind==='dayMemo'?[r.value as TuDayMemo]:[]);
    if(extra.has('preferences')){
      const row=this.rows.get(rowKey('preferences','account'));
      this.settings=preferences(row?.value as TuPreferenceRow|undefined);
      this.confirmedSettings=preferences(((row?.local ? row.local.server : row?.value) ?? undefined) as TuPreferenceRow|undefined);
    }
    for(const [id,listed] of this.listedBeforeEdit) {
      if(this.editing===id || this.finishing.has(id))continue;
      this.listedBeforeEdit.delete(id);
      const live=this.tasks.get(id);
      if(listed.title!==live?.title || listed.memo!==live?.memo)tasks=true;
      else if(listed!==live)this.metadataChanged=true;
    }
    if (tasks || records || extra.size) this.refreshTaskList();
    if (folders) this.folders=[...this.rows.values()].filter(r=>r.kind==='folder').map(r=>r.value as TuFolder);
    if (conflicts) this.conflicts=[...this.rows.values()].filter(r=>r.kind==='conflict').map(r=>r.value as TuConflict);
    if (records) {
      const grouped = new Map<string,TuDayRecord[]>();
      for (const r of this.rows.values()) if (r.kind==='record') {
        const v=r.value as TuDayRecord; if(v.deleted_at) continue;
        const bucket=grouped.get(v.task_id) ?? []; bucket.push(v); grouped.set(v.task_id,bucket);
      }
      this.records=grouped;
    }
    if (tasks||folders||conflicts||records||extra.size) this.listeners.forEach(fn=>notify.add(fn));
    notify.forEach(fn=>fn());
  }
}

import {createHash,randomBytes} from 'node:crypto';
import { trashExpired } from '../compute/trash';
import {authoredImport,erasedSource} from './account-source';
import {ASK_DONE_DAY_MAX,type AskDoneCount,type AskPressReply} from '../flow/ask-done';
import {FlowError,askProjected,blankRows,fixedHeadRefusal,type FlowHead,type ImportRow,type Plan,type Snapshot,type Version} from './flow-state';
import type {FlowOutcome} from '../flow/api';
import { noteKey, occurrenceKey, isStage3,type S3Effect,type S3Kind,type Stage3Tables,type S3Row,type TuPreferenceRow } from '../model/stage3';
import { canonicalJson } from '../../integrated-poc/alpha-persistence/json';
import { I3_COMMAND_PREFIX } from '../model/ids';
import { decide, type TuDecision, type TuMoveEffect } from '../model/conflict';
import type { ProgressEffect } from '../model/progress';
import type { ResolutionEffect } from '../model/resolution';
import type { TuBatch, TuOpResult, TuRejectReason } from '../model/ops';
import type { TuConflict, TuDayRecord, TuFolder, TuJsonObject, TuRows, TuTask } from '../model/types';
import type { TuApplyResult, TuLookupResult, TuOpenResult, TuOpenValue, TuPullResult, TuPullValue, TuRequest } from '../model/wire';
import type { TuServerOp } from './validate-batch';
import { newOccurrenceRecordVersion, withDayRecordVersion, withOccurrenceRecordVersion, withRecordVersion } from '../model/version';
import { sameValue } from '../model/goal';
import { touchesDateLink } from '../model/task-base';
import type { TuAnchorSeries } from '../model/anchor-series';
import type { TuOngoingEffect } from '../model/ongoing-read';
// Registers task.ongoing (the server always knows it; SQL: tu_task_ongoing_op_v1).
import '../model/ongoing';
// Registers task.kind (일정 줄 2a; SQL: tu_task_kind_op_v1).
import '../model/event';
// Registers the series decision (SQL: tu_anchor_series_op_v1); one active-rule count with the imports (r3 rule 7).
import { activeRuleCount, seriesPast } from '../model/anchor-series-ops';
import type { TuRepeat } from '../model/stage3';
import { flowTaskBatch, holdsRecord, seoulDay, stopInstead, taskTree, type RecordRow } from '../repeat/stop-day';
import { unseenRecord, type UnseenRows } from './unseen-record';

type Receipt = {
  flowOutcome?:FlowOutcome; manualBefore?:boolean;
  payload: string; batchId: string; seq: number; answer: TuOpResult; entity: string;
  cmdId:string;epoch:number;serverAt:string;undoneBy?:string;
  effect?: TuMoveEffect;
  progressEffect?:ProgressEffect;device?:string;undone?:boolean;
  resolutionEffect?:ResolutionEffect;s3Effect?:S3Effect;
  ongoingEffect?:TuOngoingEffect;
  kindEffect?:import('../model/event').TuKindEffect;
};
type Account = {
  erasedImportRows?:Record<string,unknown>[];flowHeads?:FlowHead[];flowVersions?:Version[];flowImports?:ImportRow[];flowReceipts?:Map<string,{hash:string;outcome:FlowOutcome}>;
  createdAt:string;updatedAt:string;
  floor:number;s3:Map<string,S3Row>;
  seq: number; tasks: Map<string, TuTask>; folders: Map<string, TuFolder>;
  records: Map<string, TuDayRecord>; conflicts: Map<string, TuConflict>; ops: Map<string, Receipt>;
  /** '하는 중' 1단계: false when the account may not write task.ongoing (SQL: settings.ui_preview is not today-v4). */
  ongoingAllowed?: boolean;
};
type MemoryMode={state:'moved'|'returned';epoch:number};
const recordKey = (id: string, day: string) => JSON.stringify([id, day]);
const textOrder = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const fixtures = ['000000000001', '000000000002'].map(suffix => '00000000-0000-4000-8000-' + suffix);
const ok = <T>(value: T) => ({ ok: true as const, value });
const openConflicts = (a: Account) => [...a.conflicts.values()].filter(c => c.resolved_at === null)
  .sort((x, y) => x.seq - y.seq || textOrder(x.id, y.id));
function copy(a: Account): Account {
  // decide returns replacement rows; shared row objects are never mutated.
  return { ...a,createdAt:a.createdAt,updatedAt:a.updatedAt,floor:a.floor,s3:new Map(a.s3),seq: a.seq, tasks: new Map(a.tasks), folders: new Map(a.folders), records: new Map(a.records),
    conflicts: new Map(a.conflicts), ops: new Map(a.ops) };
}
const s3Key=(kind:S3Kind,key:string)=>kind+':'+key;
type Live={deleted_at:string|null};
/**
 * 날짜 미정 일정 보관 (FLOW-A2-SPEC 2-1 규칙 10; SQL tu_apply_v2): a save that changes an 이정표's date carries every live series
 * of it (with the seq the device read, which anchorSeriesDecision checks). A device that does not know them (an old screen,
 * or one that has not read them yet) is refused whole, so no series keeps rounds placed from another date. An op already
 * stored answers as stored (a replay is never refused here).
 */
function seriesUnknown(a:Account,ops:readonly TuServerOp[]):boolean{
  const carried=new Set(ops.filter(op=>op.kind.startsWith('series.')).map(op=>op.id));
  for(const op of ops){
    if(op.kind!=='task.move'||a.ops.has(op.opId))continue;
    const to=(op as {to:{do_unit:string;do_date?:string|null}}).to,t=a.tasks.get(op.id);
    if(!t||t.do_unit===to.do_unit&&t.do_date===(to.do_date??null))continue;
    for(const [k,row] of a.s3)if(k.startsWith('anchorSeries:')){
      const s=row as TuAnchorSeries;
      if(!s.deleted_at&&s.anchor_task_id===op.id&&!carried.has(s.id))return true;
    }
  }
  return false;
}
/**
 * r3 (Codex r2 P1; SQL tu_apply_internal_v1, 20261208150000): an 이정표 move never cuts a round of today a record is on. A
 * command that stops a live series' projection on or before today (Seoul) and lets go of it in a series.put, while one of
 * the series' repeats (its past list and that projection, as compute/anchor-series-rule cutDay reads them) holds a record on
 * today, comes from a device that had not read that record (reading it, the move stops it tomorrow): refused whole, as
 * seriesUnknown; the device holds it, reads the records and places it again. Ops already stored answer as stored.
 */
function seriesCutsToday(a:Account,ops:readonly TuServerOp[],now:number):boolean{
  const today=seoulDay(now);
  for(const op of ops){
    if(op.kind!=='repeat.stop'||a.ops.has(op.opId)||!(op.day<=today))continue;
    for(const [k,row] of a.s3)if(k.startsWith('anchorSeries:')){
      const s=row as TuAnchorSeries;
      if(s.deleted_at||s.projection_id!==op.id||!ops.some(x=>x.kind==='series.put'&&x.id===s.id&&x.row.projection_id!==op.id))continue;
      if(holdsRecord([...seriesPast(s),op.id],a.s3.values() as Iterable<RecordRow>,'repeat',today))return true;
    }
  }
  return false;
}
/**
 * r3 (Codex r2 P0), r4 (Codex r3): a task or any task under it now, at any depth (repeat/stop-day taskTree: as far as its
 * trash and 휴지통 비우기 reach), holds a record: a day record, record note or time block (holdsRecord).
 */
const treeHolds=(a:Account,id:string)=>holdsRecord(taskTree(id,a.tasks.values()),[...a.records.values(),...a.s3.values()] as RecordRow[],'task');
/**
 * r5 rule A (Codex r4), r6 (Codex r5): one who deletes deletes only the records they saw, read by one judgment on every
 * path that deletes a task (unseenRecord; SQL the one unseen statement, 20261208150000): a delete a user sends
 * (keptByRecords: kept whole, kept-other), a Flow plan's 빼기 (commitFlow) and 휴지통 비우기 (purgeExpired: what an older
 * server trashed so comes back). What the account holds for it: tasks, day records, record notes and time blocks, receipts.
 */
function accountRows(a:Account):UnseenRows{
  return {tasks:a.tasks.values(),dayRecords:a.records.values(),records:[...a.s3].flatMap(([k,r])=>k.startsWith('timeBlock:')||k.startsWith('recordNote:')?[r]:[]),
    receipts:[...a.ops.values()].map(r=>({seq:r.seq,device:r.device??null,batch:r.batchId,entity:r.entity,result:r.answer.result,payload:r.payload,prior:r.progressEffect}))};
}
/**
 * r6 (Codex r5): the read and device of the delete that put a task in the trash, from its receipt: 할 일 지우기 and the
 * folder's '할 일도 같이 지우기' (its batch; the read it was sent from), 충돌 사본 되돌리기 (the copy's resolve, undone by
 * the reopen whose op id is the copy's batch; the resolve's read). None for any other trash (a Flow write's has no read).
 */
function deleteReads(a:Account,t:TuTask):{read:number;device:string|null;batch?:string}[]{
  if(!t.delete_batch)return [];
  const out:{read:number;device:string|null;batch?:string}[]=[];
  for(const r of a.ops.values())if(r.answer.result==='applied'){
    // P2 (Codex r6 closure): and the batch that sent a delete, whose own ops are the deleting tab's (a reopen has no read of
    // its own: its device's, as before).
    if(r.resolutionEffect?.copyId===t.id&&r.undoneBy===t.delete_batch){out.push({read:r.resolutionEffect.seq,device:r.device??null});continue;}
    if(!r.payload.includes(t.delete_batch))continue;
    const op=JSON.parse(r.payload) as {kind?:string;deleteBatch?:string;base?:number};
    if((op.kind==='task.delete'||op.kind==='folder.delete')&&op.deleteBatch===t.delete_batch&&typeof op.base==='number')out.push({read:op.base,device:r.device??null,batch:r.batchId});
  }
  return out;
}
/**
 * r5 rule B: the folder a task stands in, read from it or the first task above it with one (a sub-task has none of its own),
 * while that folder is live; else none. Where a task coming off a parent in the trash goes.
 */
function liveFolderAbove(a:Account,id:string):string|null{
  const seen=new Set<string>();
  for(let t=a.tasks.get(id);t&&!seen.has(t.id)&&seen.size<64;t=t.parent_id?a.tasks.get(t.parent_id):undefined){
    seen.add(t.id);
    if(t.folder_id)return a.folders.get(t.folder_id)?.deleted_at===null?t.folder_id:null;
  }
  return null;
}
/**
 * r5 rule 1 (SQL: the tu_anchor_series_guard_v1 triggers, op by op on every path): a live series points only at a live
 * folder and a live 이정표. The live series that do not, in this account: an op that adds one (a folder or task deleted under
 * a live series, a series written live onto a deleted or gone one) refuses its command whole ('exists').
 */
function seriesGuard(a:Account):Set<string>{
  const out=new Set<string>(),live=(row:Live|undefined)=>!!row&&!row.deleted_at;
  for(const [k,r] of a.s3)if(k.startsWith('anchorSeries:')){
    const s=r as TuAnchorSeries;
    if(!s.deleted_at&&(!!s.folder_id&&!live(a.folders.get(s.folder_id))||!!s.anchor_task_id&&!live(a.tasks.get(s.anchor_task_id))))out.add(s.id);
  }
  return out;
}
function purgeExpired(a:Account,now:number,mark:{t:number;d:string}){
  const expired=(r:{deleted_at:string|null})=>r.deleted_at!==null&&trashExpired(r.deleted_at,now);
  // r2 P0-2 (Codex FIX 9; SQL tu_apply_internal_v1 before tu_purge_stage3): a trashed repeat 휴지통 비우기 would take while it
  // holds a record (an older server or app put it there) comes back stopped from the day it was deleted, out of a folder that
  // is not live, each with its own seq.
  const kept=[...a.s3].flatMap(([k,r])=>k.startsWith('repeat:')&&expired(r as TuRepeat)&&repeatHasRecords(a,(r as TuRepeat).id)?[r as TuRepeat]:[])
    .sort((x,y)=>textOrder(x.id,y.id));
  for(const row of kept){
    const folder=row.folder_id&&a.folders.get(row.folder_id)?.deleted_at===null?row.folder_id:null;
    a.s3.set(s3Key('repeat',row.id),{...stopInstead(row,seoulDay(Date.parse(row.deleted_at!))),folder_id:folder,seq:++a.seq,updated_at:new Date(now).toISOString()});
  }
  // r3 (Codex r2 P0), r4 (Codex r3; SQL the same place): the same for a task a Flow plan sent to the trash (flow-omit-,
  // flow-promote-) while its tree held a record (an older server did so): it comes back live, the same id, out of a folder
  // that is not live, each with its own seq. r6 (Codex r5): and for one a delete sent to the trash past what another device
  // wrote in its tree after the delete's read (rule A's judgment, unseenRecord, read from the delete's receipt: deleteReads),
  // as an older server's delete did.
  const keptTasks=[...a.tasks.values()].filter(t=>expired(t)&&(flowTaskBatch(t.delete_batch)&&treeHolds(a,t.id)
    ||deleteReads(a,t).some(d=>unseenRecord(accountRows(a),[t.id],d.read,d.device,d.batch))))
    .sort((x,y)=>textOrder(x.id,y.id));
  for(const t of keptTasks){
    const folder=t.folder_id&&a.folders.get(t.folder_id)?.deleted_at===null?t.folder_id:null;
    a.tasks.set(t.id,withRecordVersion(t,{...t,deleted_at:null,delete_batch:null,folder_id:folder,seq:++a.seq,updated_at:new Date(now).toISOString()}));
  }
  // Detach live children and younger trash families before an expired parent cascades.
  // Keep younger descendants in their family. Each detached root gets its own sequence.
  const kids=()=>{const m=new Map<string,string[]>();for(const t of a.tasks.values())if(t.parent_id){const list=m.get(t.parent_id)??[];list.push(t.id);m.set(t.parent_id,list);}return m;};
  const tasks=new Set([...a.tasks.values()].filter(expired).map(t=>t.id));
  const under=kids(),doomed=[...tasks],seen=new Set(doomed),loose:TuTask[]=[];
  for(let i=0;i<doomed.length;i++)for(const id of under.get(doomed[i])??[]){
    const t=a.tasks.get(id)!;
    if(!t.deleted_at || (tasks.has(doomed[i])&&!tasks.has(id)))loose.push(t);
    if(t.deleted_at&&!seen.has(id)){seen.add(id);doomed.push(id);}
  }
  const freed=loose.sort((x,y)=>textOrder(x.id,y.id)).map(t=>({t,folder:liveFolderAbove(a,t.id)}));
  for(const {t,folder} of freed){
    const seq=++a.seq,m={s:seq,t:mark.t,d:mark.d};
    a.tasks.set(t.id,withRecordVersion(t,{...t,parent_id:null,folder_id:folder,groups:{...t.groups,parent:m,folder:m},seq,updated_at:new Date(now).toISOString()}));
  }
  let changed=false;
  for(const id of tasks){a.tasks.delete(id);changed=true;}
  for(const [k,r] of a.records)if(tasks.has(r.task_id)||expired(r)){a.records.delete(k);changed=true;}
  for(const [k,f] of a.folders)if(expired(f)){a.folders.delete(k);changed=true;}
  for(const [k,r] of a.s3)if('deleted_at' in r && !('target_type' in r) && expired(r)){a.s3.delete(k);changed=true;}
  for(const [k,r] of a.s3)if('target_type' in r && (r.target_type==='task'?tasks.has(r.target_id):
    !a.s3.has(s3Key('repeat',r.target_id)) && !a.s3.has(s3Key('occurrence',occurrenceKey(r.target_id,r.day))))){
    a.s3.delete(k);changed=true;
  }
  for(const [k,c] of a.conflicts)if(tasks.has(c.entity_id)){a.conflicts.delete(k);changed=true;}
  if(changed)a.floor=a.seq;
  return changed||kept.length>0||keptTasks.length>0||freed.length>0;
}
function changes(a: Account, cursor: number): TuRows {
  const included = (row: {seq: number}) => row.seq > cursor && row.seq <= a.seq;
  const ordered = (x: TuTask | TuFolder, y: TuTask | TuFolder) => x.seq - y.seq || textOrder(x.id,y.id);
  const extras:Partial<TuRows>={};
  for(const [kind,name] of [['repeat','repeats'],['occurrence','occurrences'],['dayMemo','dayMemos'],['recordNote','recordNotes'],['timeBlock','timeBlocks'],['anchorSeries','anchorSeries'],['preferences','preferences']] as const){
    const list=[...a.s3].filter(([k,r])=>k.startsWith(kind+':')&&included(r)).sort((x,y)=>x[1].seq-y[1].seq||textOrder(x[0],y[0])).map(([,r])=>r);
    if(list.length)Object.assign(extras,{[name]:list});
  }
  return { ...extras,tasks: [...a.tasks.values()].filter(included).sort(ordered), folders: [...a.folders.values()].filter(included).sort(ordered),
    dayRecords: [...a.records.values()].filter(included).sort((x,y) => x.seq - y.seq || textOrder(x.task_id,y.task_id) || textOrder(x.day,y.day)) };
}
// The one record condition (repeat/stop-day holdsRecord; SQL flowme_private.tu_repeat_holds_v1).
const repeatHasRecords=(a:Account,id:string)=>holdsRecord(id,a.s3.values() as Iterable<RecordRow>);
/**
 * Two record guards on the server only (G-02: not in the app's model/conflict and model/stage3-decision; SQL
 * tu_operation_internal_v2, 20261207130000). r3 rule 1 (Codex r2 #1): a time block or record note another device put on a
 * task (or under it) since this device read it keeps the task from a delete (an undo of a create reads 0). Codex r1 FIX 1
 * (날짜 미정 일정 보관): a repeat a command made stays while it holds a record from any device (a round row, a record note or
 * a time block); undoing that command would hide those, then purge them. 12/8 (반복 지울지 멈출지, the server's rule): the
 * same for a repeat a command brought back from the trash (its undo would trash it again); SQL tu_apply_internal_v1 reads
 * both for v1 and v2 (20261208150000).
 */
function keptByRecords(a:Account,op:TuServerOp,decided:TuDecision,deviceId:string,batchId:string):boolean{
  // r5 rule A (Codex r4): every delete a user sends reads one judgment (unseenRecord) wherever it reaches, from the read it
  // was sent from: 할 일 지우기 (its base), 폴더의 '할 일도 같이 지우기' (its base; the folder's live tasks) and 충돌 사본
  // 되돌리기 (the resolve that made the copy). P2 (Codex r6 closure): a delete's base is the sending tab's read; its batch's
  // own ops are its own, another batch of the same device is another tab (a reopen has no read of its own: its device's).
  if(op.kind==='task.delete')return unseenRecord(accountRows(a),[op.id],op.base,deviceId,batchId);
  if(op.kind==='folder.delete')return op.withTasks&&unseenRecord(accountRows(a),[...a.tasks.values()].filter(t=>!t.deleted_at&&t.folder_id===op.id).map(t=>t.id),op.base,deviceId,batchId);
  if(op.kind==='conflict.reopen'){const made=a.ops.get(op.undoOf)?.resolutionEffect;return !!made?.copyId&&unseenRecord(accountRows(a),[made.copyId],made.seq,deviceId);}
  if(op.kind!=='stage3.undo')return false;
  return !!a.ops.get(op.undoOf)?.s3Effect?.entries.some(e=>e.kind==='repeat'&&(!e.before||!!(e.before as {deleted_at?:string|null}).deleted_at)
    &&repeatHasRecords(a,e.key));
}
function operation(a: Account, op: TuServerOp, batch: TuBatch<TuServerOp>, now: number,cmdId:string): TuOpResult {
  const payload = canonicalJson(op);
  const prior = a.ops.get(op.opId);
  if (prior) return prior.payload === payload ? prior.answer : { opId: op.opId, result: 'rejected', reason: 'idempotency-conflict' };
  if (op.kind === 'invalid') return {opId: op.opId, result: 'rejected', reason: 'shape'};
  // r5 rule B (Codex r4; SQL tu_apply_internal_v1): a task in the trash takes no new task under it (휴지통 비우기 would take it
  // along). A move under one is refused; a put under one goes in at the top, in the folder that task stood in while live
  // (liveFolderAbove). The receipt keeps the op as sent.
  const trashed=(id:string|null|undefined)=>!!id&&!!a.tasks.get(id)?.deleted_at;
  if(op.kind==='task.set'&&op.group==='parent'&&trashed(op.value.parent_id))return {opId:op.opId,result:'rejected',reason:'parent-missing'};
  const run=op.kind==='task.put'&&trashed(op.row.parent_id)?{...op,row:{...op.row,parent_id:null,folder_id:liveFolderAbove(a,op.row.parent_id!)}}:op;
  const group = op.kind === 'task.move' ? 'when' : op.kind === 'task.set' ? op.group : undefined;
  const conflict = op.kind === 'conflict.resolve' ? a.conflicts.get(op.id) : group ?
    [...a.conflicts.values()].find(c => c.entity_id === op.id && c.grp === group && c.resolved_at === null) : undefined;
  const decided = decide(a.tasks.get(op.kind === 'conflict.resolve' && conflict ? conflict.entity_id : op.id),
    run, batch.deviceId, now, conflict, {
      i3: cmdId.startsWith(I3_COMMAND_PREFIX),
      seq: ++a.seq, taskCount: a.tasks.size, folderCount: a.folders.size,
      getS3:<K extends S3Kind>(kind:K,key:string)=>a.s3.get(s3Key(kind,key)) as Stage3Tables[K]|undefined,
      getOccurrences:function*(id){for(const row of a.s3.values())if('repeat_id' in row && row.repeat_id===id)yield row;},
      getTimeBlocks:function*(id){for(const [k,row] of a.s3)if(k.startsWith('timeBlock:') && 'start_min' in row && row.target_id===id)yield row;},
      hasRepeatRecords:id=>repeatHasRecords(a,id),
      activeRuleCount:()=>{const rows=(kind:string)=>[...a.s3].flatMap(([k,r])=>k.startsWith(kind+':')?[r as Live&{id:string;projection_id:string|null}]:[]);
        return activeRuleCount(rows('repeat'),rows('anchorSeries'));},
      seriesDone:ids=>[...a.s3.values()].filter(r=>'repeat_id' in r&&!r.deleted_at&&ids.includes(r.repeat_id)&&(r.status==='done'||r.status==='skipped')).length,
      getS3Effect:id=>{const r=a.ops.get(id);return r?.s3Effect?{effect:r.s3Effect,undone:r.undone}:undefined;},
      getTask: id => a.tasks.get(id), getFolder: id => a.folders.get(id), getRecord: (id, day) => a.records.get(recordKey(id, day)),
      getLastRecord:(id,day)=>{let best;for(const r of a.records.values())if(r.task_id===id&&!r.deleted_at&&r.day<=day&&r.amount!=null&&(!best||r.day>best.day))best=r;return best;},
      getRecords:id=>[...a.records.values()].filter(r=>r.task_id===id),
      getLaterRecords:(id,day)=>[...a.records.values()].filter(r=>r.task_id===id&&!r.deleted_at&&r.day>day&&r.amount!=null).sort((x,y)=>x.day.localeCompare(y.day)),
      folders:()=>a.folders.values(),tasks:()=>a.tasks.values(),
      getConflict:id=>a.conflicts.get(id),getOpenConflict:(id,grp)=>openConflicts(a).find(c=>c.entity_id===id && c.grp===grp),
      getResolution:id=>{const p=a.ops.get(id);return p?.resolutionEffect?{effect:p.resolutionEffect,undone:p.undone}:undefined;},
      getProgress:id=>{
        const r=a.ops.get(id);
        return r?.progressEffect && r.device ? {id:r.entity,device:r.device,effect:r.progressEffect,undone:r.undone,seq:r.seq,result:r.answer.result}:undefined;
      },
      getOngoing:id=>{const r=a.ops.get(id);return r?.ongoingEffect?{id:r.entity,device:r.device,result:r.answer.result,effect:r.ongoingEffect,undone:r.undone}:undefined;},
      getKind:id=>{const r=a.ops.get(id);return r?.kindEffect?{id:r.entity,device:r.device,result:r.answer.result,effect:r.kindEffect,undone:r.undone}:undefined;},
      ongoingAllowed:a.ongoingAllowed!==false,
      getMove: id => {
        const r = a.ops.get(id);
        return r?.effect ? { id: r.entity, result: r.answer.result, effect: r.effect,device:r.device } : undefined;
      },
    });
  const decision:typeof decided=decided.result==='applied' && keptByRecords(a,op,decided,batch.deviceId,batch.batchId)?{result:'kept-other'}:decided;
  let manualBefore:boolean|undefined;
  if((op.kind==='task.move'||op.kind==='conflict.resolve'&&conflict?.grp==='when')&&decision.row){
    const row=decision.row,old=a.tasks.get(row.id),imported=a.flowImports?.find(i=>!i.flow_ref.undone&&i.items.some(m=>m.id===row.id));
    if(imported&&old&&(row.do_date!==old.do_date||row.do_time!==old.do_time||row.do_unit!==old.do_unit)){
      manualBefore=old.moved_by_hand;
      row.moved_by_hand=op.kind==='task.move'&&op.undoOf?(a.ops.get(op.undoOf)?.manualBefore??true):true;
    }
  }
  const answer: TuOpResult = { opId: op.opId, result: decision.result, ...(decision.reason ? {reason: decision.reason} : {}),
    ...(decision.conflictId ? {conflictId: decision.conflictId} : {}) };
  if (decision.result === 'rejected') return answer;
  if(op.kind==='trash.purge' && !purgeExpired(a,now,{t:Math.min(op.at,now),d:batch.deviceId}))answer.result='noop';
  for(const [i,change] of (decision.s3??[]).entries()){
    const seq=i===0 && !decision.row?a.seq:++a.seq;
    const ext=(change.row as {ext?:TuJsonObject}).ext,version=ext?.version as {s:number;row:number}|undefined;
    const row=version && version.row===change.row.seq && seq!==change.row.seq?{...change.row,ext:{...ext,version:{...version,row:seq}}}:change.row;
    // 기록 종류 v3 r9–r10: a round's record version moves or carries as a day row's does (the SQL trigger does the same); a new
    // round starts at 0 or its seq (SQL: the write loop); an undo keeps what it puts back.
    const k=s3Key(change.kind,change.key),stored={...row,seq} as typeof row,prev=a.s3.get(k);
    const final=change.kind!=='occurrence'?stored:prev?withOccurrenceRecordVersion(prev as never,stored as never):newOccurrenceRecordVersion(stored as never);
    a.s3.set(k,final);
    // The undo reads the row as stored (its seq tells whether anything wrote it since). A round's receipt keeps its ext as it
    // was when this write changed it — the record version included (r10, Neon r6f P1; SQL compares the row as written).
    const entry=decision.s3Effect?.entries[i];if(entry)entry.after={...entry.after,seq};
    if(change.kind==='occurrence' && prev && entry?.before && !Object.hasOwn(entry.before,'ext')
      && !sameValue((prev as {ext?:unknown}).ext??null,(final as {ext?:unknown}).ext??null))entry.before={...entry.before,ext:(prev as {ext?:TuJsonObject}).ext} as typeof entry.before;
  }
  // 기록 종류 v3 r6: every task write moves or carries its record version (model/version.ts; the SQL trigger does the same).
  const putTask=(row:TuTask)=>a.tasks.set(row.id,withRecordVersion(a.tasks.get(row.id),row));
  if (decision.row) putTask(decision.row);
  const related=decision.ancestors??[];
  if(op.kind==='task.delete'||op.kind==='task.restore'||op.kind==='folder.delete'||op.kind==='folder.restore'||op.kind==='folder.set'){
    for(const member of related.slice().sort((x,y)=>textOrder(x.id,y.id)))putTask({...member,seq:++a.seq});
  } else for (const parent of related) putTask(parent);
  if (decision.folder) a.folders.set(decision.folder.id, decision.folder);
  // 기록 종류 v3 r8: every day-row write moves or carries its record version (model/version.ts; the SQL trigger does the same).
  const putRecord=(r:TuDayRecord)=>{const k=recordKey(r.task_id,r.day);a.records.set(k,withDayRecordVersion(a.records.get(k),r));};
  if (decision.record) putRecord(decision.record);
  for (const later of decision.laterRecords ?? []) putRecord(later);
  if (decision.conflict) a.conflicts.set(decision.conflict.id, decision.conflict);
  if (decision.undoneOpId) {
    const original = a.ops.get(decision.undoneOpId)!;
    a.ops.set(decision.undoneOpId, { ...original, effect: {...original.effect!, undone_by: op.opId} });
  }
  const undone=decision.undoneProgress??decision.undoneResolution??decision.undoneS3??decision.undoneOngoing??decision.undoneKind;
  if(undone){
    const prior=a.ops.get(undone)!;
    a.ops.set(undone,{...prior,undone:true,undoneBy:op.opId});
  }
  a.updatedAt=new Date(now).toISOString();
  a.ops.set(op.opId, {payload,batchId:batch.batchId,cmdId,epoch:batch.epoch,serverAt:a.updatedAt,seq:a.seq,answer,entity:op.id,effect:decision.effect,manualBefore,
    s3Effect:decision.s3Effect,progressEffect:decision.progressEffect,resolutionEffect:decision.resolutionEffect,ongoingEffect:decision.ongoingEffect,kindEffect:decision.kindEffect,device:batch.deviceId});
  return answer;
}

export class TuMemoryBackend {
  readonly firstCut = { enabled: false, ai: false, makers: new Set<string>() };
  private readonly accounts = new Map<string, Account>();
  private readonly modes=new Map<string,MemoryMode>();

  private readonly erasedFixtureAccounts=new Set<string>();
  accountErased(owner:string){return this.erasedFixtureAccounts.has(owner);}
  /** '하는 중' 1단계: synthetic accounts may write task.ongoing unless a test turns it off (SQL reads settings.ui_preview). */
  setOngoingAllowed(owner:string,allowed:boolean){const a=this.accounts.get(owner);if(a)a.ongoingAllowed=allowed;}
  erasedImportRows(owner:string){return this.accounts.get(owner)?.erasedImportRows??[];}
  eraseFixtureAccount(owner:string,stamp:string){
    const ids=new Set(this.accounts.get(owner)?.flowHeads?.map(h=>h.id));
    const replacements=new Map<string,Account>();
    for(const [peer,a] of this.accounts){
      if(owner===peer)continue;
      const linked=(a.flowImports??[]).filter(i=>authoredImport(i,ids));
      if(!linked.length)continue;
      const draft=copy(a);
      draft.flowImports=(a.flowImports??[]).filter(i=>!linked.includes(i));
      const hidden=[...(a.erasedImportRows??[])];
      for(const i of linked){
        const f=draft.folders.get(i.folder_id);
        if(f)draft.folders.set(f.id,{...f,source:erasedSource(),ext:{...f.ext,flow_paused_at:null},seq:++draft.seq,updated_at:stamp});
        hidden.push({...i,flow_ref:erasedSource(),items:[],paused_at:null,push_choice:null,seq:++draft.seq,updated_at:stamp});
      }
      draft.erasedImportRows=hidden;draft.updatedAt=stamp;replacements.set(peer,draft);
    }
    for(const [peer,data] of replacements)this.accounts.set(peer,data);
    this.accounts.delete(owner);this.modes.delete(owner);this.erasedFixtureAccounts.add(owner);
  }
  flowSnapshot(owner:string):Snapshot {
    const a=this.accounts.get(owner),head=this.migrationHead(owner),r=a?changes(a,-1):null;
    const imported=new Set(a?.flowImports?.map(i=>i.flow_ref.flow?.flowId).filter(Boolean));
    const repeatableFlows=[...imported].filter(id=>this.publishedFlow(id));
    // As flowme_tu_flow_read_v2 (20261207130000): the account's series, and the tasks and repeats a live record note or time
    // block is written on (가져오기 되돌리기 keeps them, Codex r1 FIX 1).
    const holders=[...new Set([...(r?.recordNotes??[]),...(r?.timeBlocks??[])].filter(x=>!x.deleted_at).map(x=>x.target_id))].sort();
    return {...blankRows(),state:head.state,epoch:head.epoch,cursor:head.seq,repeatableFlows,dayMemos:r?.dayMemos??[],dayRecords:r?.dayRecords??[],tasks:r?.tasks??[],folders:r?.folders??[],repeats:r?.repeats??[],
      occurrences:r?.occurrences??[],heads:a?.flowHeads??[],versions:a?.flowVersions??[],imports:a?.flowImports??[],anchorSeries:r?.anchorSeries??[],recordHolders:holders};
  }
  /** As flowme_private.tu_flow_public_v1 → tu_flow_project_v1 (20261210130000 included): an ask past its last day reads as gone. */
  publishedFlow(id:string,version?:string|null){
    for(const a of this.accounts.values()){
      const h=a.flowHeads?.find(h=>h.id===id&&!h.archived&&h.current_version_id);
      if(h&&(version==null||version===h.current_version_id))return askProjected(a.flowVersions?.find(v=>v.flow_id===id&&v.id===h.current_version_id));
    }
    return null;
  }
  /** 따라 하기 고리 A (local only): the account whose Flow this is, or null. */
  flowAuthor(id:string):string|null{return [...this.accounts.entries()].find(([,a])=>a.flowHeads?.some(h=>h.id===id))?.[0]??null;}
  /** As flowme_private.tu_flow_importers_v1 (20261123190000): accounts other than the author that imported this readable
   *  Flow and did not undo it; null when the Flow is not readable. The public reader hides fewer than 3. */
  flowImporters(id:string):number|null{
    const author=[...this.accounts.entries()].find(([,a])=>a.flowHeads?.some(h=>h.id===id))?.[0];
    if(!author||!this.publishedFlow(id))return null;
    return [...this.accounts.entries()].filter(([owner,a])=>owner!==author&&a.flowImports?.some(i=>i.flow_ref.flow?.flowId===id&&!i.flow_ref.undone)).length;
  }
  /** [했어요] presses (as flowme_private.tu_ask_done_v1, 20261210120000): per link, the time and the undo token's sha-256. */
  private readonly askPresses=new Map<string,{at:string;hash:string}[]>();
  /** As tu_ask_live_v1: the head is on, its current version is a published unlisted ask not past its last day. */
  private askLive(id:string){
    for(const a of this.accounts.values()){
      const h=a.flowHeads?.find(h=>h.id===id&&!h.archived&&h.current_version_id);
      const v=h&&a.flowVersions?.find(v=>v.flow_id===id&&v.id===h.current_version_id);
      if(v)return v.ext?.visibility==='unlisted'&&(askProjected(v) as {ask?:unknown}|null)?.ask!==undefined;
    }
    return false;
  }
  /** As public.flowme_tu_ask_done_v1 for the local fixture route: 'done' adds one press and answers its undo token once;
   *  'undo' removes the one press of that token. The day cap is kept; the request limits live in the database only. */
  askPress(flowId:string,action:'done'|'undo',undo:string|null):AskPressReply{
    if(!this.askLive(flowId))return {ok:false,reason:'not-found'};
    const list=this.askPresses.get(flowId)??[];
    const digest=(t:string)=>createHash('sha256').update(t,'utf8').digest('hex');
    if(action==='undo'){
      const kept=list.filter(p=>p.hash!==digest(undo??''));
      this.askPresses.set(flowId,kept);
      return {ok:true,undone:kept.length<list.length};
    }
    const now=new Date(this.now()).toISOString(),today=seoulDay(this.now());
    if(list.filter(p=>seoulDay(Date.parse(p.at))===today).length>=ASK_DONE_DAY_MAX)return {ok:false,reason:'full'};
    const token=randomBytes(32).toString('hex');
    this.askPresses.set(flowId,[...list,{at:now,hash:digest(token)}]);
    return {ok:true,undo:token,at:now};
  }
  /** As public.flowme_tu_ask_done_mine_v1: the owner's links that were pressed, how many and the last time. */
  askDoneCounts(owner:string):Map<string,AskDoneCount>{
    const out=new Map<string,AskDoneCount>();
    for(const h of this.accounts.get(owner)?.flowHeads??[]){
      const list=this.askPresses.get(h.id);
      if(list?.length)out.set(h.id,{count:list.length,last:list.reduce((m,p)=>p.at>m?p.at:m,list[0].at)});
    }
    return out;
  }
  flowReceipt(owner:string,key:string){return this.accounts.get(owner)?.flowReceipts?.get(key)??null;}
  commitFlow(owner:string,p:Plan,id:string,hash:string,kind:string){
    const a=this.accounts.get(owner),head=this.migrationHead(owner);
    if(!a||head.state!=='moved'||head.epoch!==p.epoch||a.seq!==p.from)throw new FlowError('stale');
    if(p.publication&&!this.publishedFlow(p.publication.id,p.publication.version))throw new FlowError('not-found');
    // As flowme_private.tu_flow_publish_v1 (20261205120000): a withdrawn Flow stays down, a link's 판 stays fixed.
    const fixed=fixedHeadRefusal(a.flowHeads??[],a.flowVersions??[],p.rows.heads,{kind,versions:p.rows.versions});
    if(fixed)throw new FlowError(fixed);
    const draft=copy(a),stamp=new Date(this.now()).toISOString(),key='flow-action-'+id;
    if(draft.ops.has(key))throw new FlowError('idempotency-conflict');
    const upsert=<T extends {id:string}>(prior:T[]|undefined,fresh:T[])=>[...(prior??[]).filter(x=>!fresh.some(r=>r.id===x.id)),...fresh];
    draft.flowHeads=upsert(a.flowHeads,p.rows.heads);
    draft.flowVersions=upsert(a.flowVersions?.filter(v=>!p.removedDrafts.includes(v.id)),p.rows.versions);
    draft.flowImports=upsert(a.flowImports,p.rows.imports);
    // r3 P0 (Codex r2), r4 (Codex r3; SQL tu_flow_publish_v1/v2): a plan that sends a live task to the trash (빼기 or its
    // step made a repeat again, planned from a read without recordHolders) keeps it live, same id, while its tree holds a
    // record. r6 (Codex r5): or while rule A's judgment (unseenRecord) finds something written in its tree after the read the
    // request was sent from (p.read, the import row's seq when the 기준 날 choice opened) by any writer but the Flow.
    const keep=(r:TuTask)=>!!r.deleted_at&&flowTaskBatch(r.delete_batch)&&a.tasks.get(r.id)?.deleted_at===null
      &&(treeHolds(a,r.id)||p.read!==undefined&&unseenRecord(accountRows(a),[r.id],p.read,'flow'));
    for(const r of p.rows.tasks)draft.tasks.set(r.id,withRecordVersion(draft.tasks.get(r.id),keep(r)?{...r,deleted_at:null,delete_batch:null}:r));
    for(const r of p.rows.dayRecords){const k=recordKey(r.task_id,r.day);draft.records.set(k,withDayRecordVersion(draft.records.get(k),r));}
    for(const r of p.rows.folders)draft.folders.set(r.id,r);
    // r2 P0-1 (Codex FIX 9; SQL tu_flow_publish_v1/v2): a plan that sends a live repeat holding a record to the trash (one
    // read without recordHolders, tu_flow_read_v1) has it stopped from today instead.
    for(const r of p.rows.repeats){
      const before=a.s3.get(s3Key('repeat',r.id)) as TuRepeat|undefined;
      draft.s3.set(s3Key('repeat',r.id),r.deleted_at&&before&&!before.deleted_at&&repeatHasRecords(a,r.id)?stopInstead(r,seoulDay(this.now())):r);
    }
    for(const r of p.rows.anchorSeries??[])draft.s3.set(s3Key('anchorSeries',r.id),r);
    for(const r of p.rows.occurrences){const k=s3Key('occurrence',r.repeat_id+'|'+r.day);draft.s3.set(k,withOccurrenceRecordVersion(draft.s3.get(k) as never,r as never));}
    draft.seq=p.to;draft.updatedAt=stamp;
    draft.flowReceipts=new Map(a.flowReceipts).set(id,{hash,outcome:p.outcome});
    draft.ops.set(key,{payload:JSON.stringify({kind,hash}),batchId:key,cmdId:key,epoch:p.epoch,seq:p.to,entity:p.outcome.flowId??p.outcome.importId??id,
      device:'flow',serverAt:stamp,answer:{opId:key,result:'applied'},flowOutcome:p.outcome});
    this.accounts.set(owner,draft);
  }
  migrationHead(owner:string){
    const a=this.accounts.get(owner),mode=this.modes.get(owner);
    return {state:mode?.state??(a?'moved':'legacy') as 'legacy'|'moved'|'returned',epoch:mode?.epoch??(a?1:0),seq:a?.seq??0};
  }
  advanceMigration(owner:string){
    const a=this.accounts.get(owner);
    if(!a)throw new Error('migration-account-missing');
    a.updatedAt=new Date(this.now()).toISOString();
    return ++a.seq;
  }
  inspectMigration(owner:string){
    const a=this.accounts.get(owner);
    return {...this.migrationHead(owner),
      rows:a?changes(a,-1):{tasks:[],folders:[],dayRecords:[]} as TuRows,
      operations:[...(a?.ops.values()??[])].sort((x,y)=>x.seq-y.seq).map(r=>({seq:r.seq,operation:JSON.parse(r.payload),result:r.answer.result}))};
  }
  inspectBackup(owner:string){
    const a=this.accounts.get(owner),head=this.migrationHead(owner);
    const preferences=a?.s3.get('preferences:account') as TuPreferenceRow|undefined;
    return {head,account:a?{state:head.state,epoch:head.epoch,seq:head.seq,purge_floor:a.floor,schema_version:1,
      settings:preferences?.settings??{},settings_seq:preferences?.seq??0,settings_at:preferences?.updated_at??null,created_at:a.createdAt,updated_at:a.updatedAt}:null,
      rows:a?changes(a,-1):{tasks:[],folders:[],dayRecords:[]} as TuRows,
      conflicts:[...(a?.conflicts.values()??[])].sort((x,y)=>x.seq-y.seq||textOrder(x.id,y.id)),
      operations:[...(a?.ops.values()??[])].sort((x,y)=>x.seq-y.seq||textOrder(x.answer.opId,y.answer.opId)).map(r=>{
        const payload=JSON.parse(r.payload);
        const resolution=r.resolutionEffect;
        const noteBefore=r.s3Effect?.entries.find(e=>e.kind==='recordNote')?.before as import('../model/stage3').RecordNote|undefined;
        const effect=r.kindEffect?{action:'set',before:r.kindEffect.before,after:r.kindEffect.after}:r.ongoingEffect?{...r.ongoingEffect}:noteBefore?{before:noteBefore.fields,priorVersion:noteBefore.version}:r.s3Effect?{stage3:r.s3Effect.entries,v3:true,
          ...(r.s3Effect.stopped?{stopped:r.s3Effect.stopped}:{})}:resolution?{before:resolution.before,s:resolution.seq,copyId:resolution.copyId??null}
          :r.progressEffect??r.effect??(r.answer.conflictId?{conflictId:r.answer.conflictId}:null);
        return {op_id:r.answer.opId,cmd_id:r.cmdId,batch_id:r.batchId,epoch:r.epoch,seq:r.seq,device_id:r.device,kind:payload.kind,entity_id:r.entity,payload,
          result:r.answer.result,effect:r.flowOutcome??(r.manualBefore!==undefined?{...effect,manualBefore:r.manualBefore}:r.answer.reason?{reason:r.answer.reason}:r.undoneBy?{...effect,undone_by:r.undoneBy}:effect??null),
          client_at:Number.isFinite(payload.at)?new Date(payload.at).toISOString():null,server_at:r.serverAt};
      })};
  }
  installMigration(owner:string,rows:TuRows,seq:number,epoch:number){
    const s3=new Map<string,S3Row>();
    for(const r of rows.repeats??[])s3.set(s3Key('repeat',r.id),r);
    for(const r of rows.occurrences??[])s3.set(s3Key('occurrence',r.repeat_id+'|'+r.day),r);
    for(const r of rows.recordNotes??[])s3.set(s3Key('recordNote',noteKey(r.target_type,r.target_id,r.day)),r);
    for(const r of rows.timeBlocks??[])s3.set(s3Key('timeBlock',r.id),r);
    for(const r of rows.anchorSeries??[])s3.set(s3Key('anchorSeries',r.id),r);
    for(const r of rows.dayMemos??[])s3.set(s3Key('dayMemo',r.id),r);
    for(const r of rows.preferences??[])s3.set(s3Key('preferences',r.id),r);
    const stamp=new Date(this.now()).toISOString();
    this.accounts.set(owner,{flowHeads:this.accounts.get(owner)?.flowHeads,flowVersions:this.accounts.get(owner)?.flowVersions,createdAt:this.accounts.get(owner)?.createdAt??stamp,updatedAt:stamp,floor:0,seq,s3,folders:new Map(rows.folders.map(r=>[r.id,r])),tasks:new Map(rows.tasks.map(r=>[r.id,r])),
      records:new Map(rows.dayRecords.map(r=>[recordKey(r.task_id,r.day),r])),ops:new Map(),conflicts:new Map()});
    this.modes.set(owner,{state:'moved',epoch});
  }
  returnMigration(owner:string){
    const mode=this.modes.get(owner),a=this.accounts.get(owner);
    if(mode&&a){this.modes.set(owner,{...mode,state:'returned'});a.updatedAt=new Date(this.now()).toISOString();}
  }

  constructor(owners: readonly string[] = fixtures, private readonly now = Date.now) {
    const stamp=new Date(now()).toISOString();
    for (const owner of owners) this.accounts.set(owner, this.emptyAccount(stamp));
  }
  private emptyAccount(stamp:string):Account{
    return {createdAt:stamp,updatedAt:stamp,floor:0,s3:new Map(),seq: 0, tasks: new Map(), folders: new Map(), records: new Map(), conflicts: new Map(), ops: new Map()};
  }
  /** Owners that have an old-screen account here (the synthetic migration sources): start leaves them to the move. */
  private legacyOwners=new Set<string>();
  noteLegacy(owner:string){this.legacyOwners.add(owner);}

  handle(owner: string, req: TuRequest<TuServerOp>): TuOpenResult | TuPullResult | TuLookupResult | TuApplyResult {
    if(this.accountErased(owner))return {ok:false,reason:'unauthenticated'};
    let account = this.accounts.get(owner);
    const mode=this.modes.get(owner),epoch=mode?.epoch??1;
    // Same rule as flowme_tu_start_v1 (20261123200000): only an owner with no account anywhere gets one; the server maps
    // its has-legacy answer to not-enabled, as here.
    if (req.kind === 'start' && !account) {
      if (this.legacyOwners.has(owner) || mode) return {ok:false, reason:'not-enabled'};
      account = this.emptyAccount(new Date(this.now()).toISOString());this.accounts.set(owner, account);
    }
    if (req.kind === 'open' || req.kind === 'start') return ok<TuOpenValue>({ exists: !!account, state: mode?.state??(account ? 'moved' : 'legacy'),
      epoch: account ? epoch : 0, seq: account?.seq ?? 0, purgeFloor:account?.floor??0,schemaVersion:1,settings:(account?.s3.get('preferences:account') as TuPreferenceRow|undefined)?.settings??{} });
    if (req.kind === 'lookup') {
      const receipts = [...(account?.ops.values() ?? [])].filter(r => r.batchId === req.batchId)
        .sort((a,b) => a.seq - b.seq || textOrder(a.answer.opId,b.answer.opId))
        .map(({answer}) => ({opId: answer.opId, result: answer.result, ...(answer.reason ? {reason: answer.reason} : {})}));
      return ok(receipts.length ? {results: receipts} : null);
    }
    if (!account || mode?.state==='returned') return {ok:false, reason:'not-enabled'};
    if (req.kind === 'pull') {
      const rows = changes(account, req.cursor);
      const ordered = Object.values(rows).flat().map(r => r.seq).sort((a,b) => a-b);
      const next = ordered[req.max - 1] ?? account.seq;
      return ok<TuPullValue>({ state: 'moved', epoch, seq: account.seq, next, done: next === account.seq, purgeFloor:account.floor,
        rows:Object.fromEntries(Object.entries(rows).map(([k,list])=>[k,list.filter((r:{seq:number})=>r.seq<=next)])) as TuRows, conflicts: openConflicts(account) });
    }
    const { batch } = req;
    if (batch.epoch !== epoch) return {ok:false, reason:'epoch-mismatch'};
    const results: TuOpResult[] = [];
    const now = this.now();
    for (const cmd of batch.commands) {
      const draft = copy(account);
      const answers: TuOpResult[] = [];
      let reason: TuRejectReason | undefined;
      // SQL: phase3_compound matches ^(repeat|occ|memo|settings|stage3|trash)\. — notes and 시간 조각 are not in it — or
      // (20261204100000) a task op on a row holding base, due_base or milestone: 이어진 날짜 land whole or not at all — or
      // (20261208120000, fix1 P1-1) an op carrying undoOf: one 되돌리기 of several changes (store undoGroup) lands whole. A
      // 날짜 되돌리기 (task.move undoOf) keeps its own rule: a lost one is a 'when' conflict card beside the rest (organize.test).
      // 20261210100000 (일정 줄 2a, Codex FIX 5): a command holding task.kind (할 일 → 일정: 끝냄 풀기, 마감 비우기, the kind; or
      // its 되돌리기) lands whole, so a stale screen never leaves a 마감 on an 일정 or a reopened task that stayed a task.
      const compound=cmd.ops.length>1 && (cmd.ops.some(op=>isStage3(op) && !op.kind.startsWith('note.') && !op.kind.startsWith('block.'))
        || touchesDateLink(cmd.ops,id=>account!.tasks.get(id)?.own_values)
        || cmd.ops.some(op=>op.kind!=='task.move' && 'undoOf' in op && op.undoOf!==undefined)
        || cmd.ops.some(op=>op.kind==='task.kind'));
      for (const op of cmd.ops) {
        const stranded=seriesGuard(draft);
        const answer = operation(draft, op, batch, now,cmd.cmdId);
        if (answer.result === 'rejected') {
          reason = answer.reason ?? 'internal';
          break;
        }
        // fix4 (Codex fix3 closure P1, reply17): a block op's kept-other is no failure (the block stays, quietly: fix1/fix3), so
        // it never refuses the rest of a command (a goal's 끝냄 취소 beside a restore that was not this device's to make).
        if(compound && (answer.result==='conflict'||answer.result==='kept-other' && !op.kind.startsWith('block.'))){reason='exists';break;}
        if([...seriesGuard(draft)].some(id=>!stranded.has(id)||op.kind.startsWith('series.')&&op.id===id)){reason='exists';break;}
        answers.push(answer);
      }
      if(!reason && (seriesUnknown(account,cmd.ops)||seriesCutsToday(account,cmd.ops,now)))reason='exists';
      if (reason) {
        for (const op of cmd.ops) {
          const answer: TuOpResult = {opId: op.opId, result:'rejected', reason};
          if (!account.ops.has(op.opId)) account.ops.set(op.opId, {
            payload: canonicalJson(op),batchId:batch.batchId,cmdId:cmd.cmdId,epoch:batch.epoch,serverAt:new Date(now).toISOString(),
            device:batch.deviceId,seq:account.seq,answer,entity:op.id,
          });
          results.push(answer);
        }
      } else {
        account = draft;
        results.push(...answers);
      }
    }
    this.accounts.set(owner, account);
    const rows = changes(account, batch.cursor);
    const pullNeeded = batch.cursor<account.floor || Object.values(rows).reduce((sum,v)=>sum+v.length,0)>500;
    return ok({epoch, seq: account.seq, results, changed: pullNeeded ? null : rows, pullNeeded, conflicts: openConflicts(account)});
  }
}

// This module is dynamically loaded only after the request passes the local fixture boundary.
const localCache=globalThis as typeof globalThis & {flowmeTuSyntheticBackend?:TuMemoryBackend};
export const localTuBackend=localCache.flowmeTuSyntheticBackend??=new TuMemoryBackend();

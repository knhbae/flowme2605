import { isStage3, preferences, type TuPreferenceRow, type TuSettingsPatch } from '../model/stage3';
import { detachedUndoBatch } from '../compute/trash';
import { groupValue } from '../model/groups';
import { folderField } from '../model/folders';
import { newCmdId, newOpId } from '../model/ids';
import type { TuFolderPatch, TuOp, TuSetGroup } from '../model/ops';
import type { TuFolder, TuTask } from '../model/types';
import type { Inverse, Snapshot } from './idb';
import { localOp, value } from './memory-store';
import { activeHeldOps,type TuCommandUndoTarget } from '../model/store-port';
import { localToday } from '../compute/dates';
import { ongoingUndoOp } from '../model/ongoing-wire';
import { isTimeBlockOp, timeBlockInverse, type TuTimeBlock } from '../model/time-blocks';
import { isSeriesOp, seriesOps, type TuAnchorSeries } from '../model/anchor-series';

/** Task set groups that do not touch record state (ext.recVer) or day records. */
const RECORD_SAFE_SET_GROUPS = new Set<TuSetGroup>(['title', 'memo', 'due', 'order', 'notify']);

function hasAncestor(s: Snapshot, id: string, ancestorId: string): boolean {
  let parent = value<TuTask>(s, 'task', id)?.parent_id ?? null;
  const seen = new Set([id]);
  while (parent && !seen.has(parent)) {
    if (parent === ancestorId) return true;
    seen.add(parent);
    parent = value<TuTask>(s, 'task', parent)?.parent_id ?? null;
  }
  return false;
}

function isFieldOnlyTaskOp(op: TuOp): boolean {
  return op.kind === 'record.put' || (op.kind === 'task.set' && op.group !== 'parent');
}

function opsConflict(s: Snapshot, targetOp: TuOp, laterOp: TuOp): boolean {
  if (targetOp.kind === 'note.undo' || laterOp.kind === 'note.undo') {
    return targetOp.kind === 'note.undo' && laterOp.kind === 'note.undo' && targetOp.id === laterOp.id &&
      targetOp.target === laterOp.target && targetOp.day === laterOp.day;
  }
  if (laterOp.id !== targetOp.id) {
    if ((laterOp.kind === 'task.restore' || laterOp.kind === 'task.delete') && hasAncestor(s, targetOp.id, laterOp.id)) return true;
    // r3 rule 1: a time block put on a task later keeps that task from an older undo that deletes it.
    if (targetOp.kind === 'task.delete' && laterOp.kind.startsWith('block.') && value<TuTimeBlock>(s, 'timeBlock', laterOp.id)?.target_id === targetOp.id) return true;
    if (isFieldOnlyTaskOp(targetOp)) return false;
    return (value<TuTask>(s, 'task', laterOp.id)?.parent_id ?? '') === targetOp.id;
  }
  if (targetOp.kind === 'record.put') {
    return !(laterOp.kind === 'task.set' && RECORD_SAFE_SET_GROUPS.has(laterOp.group));
  }
  if (targetOp.kind === 'task.set') {
    const g = targetOp.group;
    if (laterOp.kind === 'task.set') {
      return laterOp.group === g || (g === 'order' && laterOp.group === 'parent') || (g === 'parent' && laterOp.group === 'order');
    }
    if (laterOp.kind === 'record.put') {
      return !RECORD_SAFE_SET_GROUPS.has(g);
    }
    if (laterOp.kind === 'task.move') {
      return g === 'order' || g === 'parent';
    }
    return true;
  }
  return true;
}

/**
 * A delayed button can undo an older command if newer work did not touch overlapping rows or field groups. `together`: newer
 * entries taken back in the same 되돌리기 (store undoGroup), which are no later work (fix2 reply71: a record window that saved
 * the same memo twice takes both back).
 */
export function commandUndoIndex(s:Snapshot,target:TuCommandUndoTarget,together?:ReadonlySet<Inverse>){
  const index=s.meta.undo.findLastIndex(entry=>entry.firstOpId===target.firstOpId);
  if(index<0 || [...s.held.values()].some(cmd=>activeHeldOps(cmd).some(op=>op.opId===target.firstOpId)))return -1;
  const targetOps=s.meta.undo[index].ops;
  const later=s.meta.undo.slice(index+1).filter(entry=>!together?.has(entry));
  if(later.some(entry=>entry.ops.some(laterOp=>targetOps.some(targetOp=>opsConflict(s,targetOp,laterOp)))))return -1;
  return index;
}

/**
 * r5 원칙 2 (Codex r4 P1-5): undoing an account settings change is a new change of its own — the values the screen showed
 * before it, with the base the change itself was made on. It never puts back an older mark, so a change another device made
 * since (a newer mark) keeps the undo out (kept-other) instead of letting a stale write through afterwards.
 */
/**
 * r6 (Codex r5 3): a settings undo kept on this device from before r5 is the old form (stage3.undo of the account's
 * settings.set: the server puts the older mark back). It is dropped when the store opens; only the new form above is kept.
 */
export function forgetOldSettingsUndo(s:Snapshot){
  const old=(e:Inverse)=>e.ops.some(op=>op.kind==='stage3.undo' && op.id==='account');
  if(s.meta.undo.some(old))s.meta.undo=s.meta.undo.filter(e=>!old(e));
}
function settingsInverse(op:Extract<TuOp,{kind:'settings.set'}>, row:TuPreferenceRow|undefined, h:{id:string;at:number;opId:string}):TuOp{
  const shown=preferences(row),value:TuSettingsPatch={};
  if(Object.hasOwn(op.value,'displayName'))value.displayName=shown.displayName;
  if(op.value.notifications)value.notifications=Object.fromEntries(Object.keys(op.value.notifications).map(k=>
    [k,shown.notifications[k as keyof typeof shown.notifications]])) as TuSettingsPatch['notifications'];
  return {...h,kind:'settings.set',base:op.base,value};
}
function inverseFor(op:TuOp, row:TuTask | undefined, folder:TuFolder|undefined, now:number, s?:Snapshot): TuOp | undefined {
  const h = {id:op.id,at:now,opId:newOpId()};
  if(op.kind==='note.undo')return;
  if(op.kind==='settings.set')return settingsInverse(op,s && value<TuPreferenceRow>(s,'preferences','account'),h);
  if(op.kind==='note.put'||op.kind==='note.delete')return {...h,kind:'note.undo',target:op.target,day:op.day,undoOf:op.opId};
  if(isStage3(op) && op.kind!=='trash.purge' && op.kind!=='stage3.undo')return {...h,kind:'stage3.undo',undoOf:op.opId};
  if (op.kind==='task.put') return {...h,kind:'task.delete',deleteBatch:newCmdId(),base:0};
  if(op.kind==='conflict.resolve')return {...h,kind:'conflict.reopen',undoOf:op.opId};
  if(op.kind==='folder.put'||op.kind==='folder.restore')return {...h,kind:'folder.delete',deleteBatch:newCmdId(),base:folder?.seq??0,withTasks:false};
  if(op.kind==='folder.delete')return {...h,kind:'folder.restore',deleteBatch:op.deleteBatch};
  if(op.kind==='folder.set' && folder){
    const prior=Object.fromEntries((Object.keys(op.value) as (keyof TuFolderPatch)[]).map(k=>[k,folderField(folder,k)]));
    return {...h,kind:'folder.set',base:folder.seq,value:prior};
  }
  if (!row) return;
  if(op.kind==='task.ongoing')return ongoingUndoOp(op,row,now,h.opId,localToday());
  // 일정 줄 (event-fix 20261215, Codex P0): the undo of 할 일 ↔ 일정 (or of an end) is the kind's receipt undo. It lands only
  // while the switch is on the server and the kind is what it left; its command is all or nothing, so the 마감 and 끝냄 it
  // carries back never land over another device's newer change.
  if(op.kind==='task.kind')return op.action==='set'?{...h,kind:'task.kind',base:row.seq,action:'undo',undoOf:op.opId}:undefined;
  switch(op.kind) {
    case 'record.put':return {...h,kind:'record.put',base:op.base,day:op.day,percent:row.percent,undoOf:op.opId};
    case 'task.set': return {...h,kind:'task.set',group:op.group,value:groupValue(row,op.group),base:row.seq} as TuOp;
    case 'task.move': return {...h,kind:'task.move',to:groupValue(row,'when'),sort_key:row.sort_key,base:row.seq,today:op.today,undoOf:op.opId};
    case 'task.delete': return {...h,kind:'task.restore'};
    case 'task.restore': return {...h,kind:'task.delete',deleteBatch:newCmdId(),base:row.seq};
  }
}
/**
 * 저장 믿음 (12/1, Codex r2): a command the server turned down leaves the undo history (Ctrl/⌘+Z, 되돌리기 in a notice,
 * 보기 › 최근 변경 되돌리기, canUndoCommand): undoing it would send a new command for a change the server never took. Its
 * entry is the one that starts with one of its ops (an entry starts with its command's first op), or with an op of an earlier
 * queued edit it absorbed (enqueue merges a task.set).
 */
export function forgetRejectedUndo(s:Snapshot,cmd:{ops:readonly {opId:string}[];absorbed?:readonly string[]}) {
  const ids=new Set([...cmd.ops.map(op=>op.opId),...(cmd.absorbed ?? [])]);
  if(s.meta.undo.some(e=>e.firstOpId!==undefined && ids.has(e.firstOpId)))
    s.meta.undo=s.meta.undo.filter(e=>e.firstOpId===undefined || !ids.has(e.firstOpId));
}
/** The ops of commands the server turned down (held, this generation), with what they absorbed. */
export function rejectedOpIds(s:Snapshot):Set<string> {
  const ids=new Set<string>();
  for(const h of s.held.values())if(!h.previousEpoch){for(const op of h.ops)ids.add(op.opId);for(const id of h.absorbed ?? [])ids.add(id);}
  return ids;
}
export function applyLocal(s:Snapshot,ops:readonly TuOp[],now:number,logUndo:boolean,edit?:string,i3=false) {
  const inverse:Inverse = {ops:[],...(logUndo?{firstOpId:ops[0]?.opId}:{}),...(edit?{edit}:{})};
  const detached=new Map<string,string>();
  for(const op of ops)if(op.kind==='occ.put'&&op.value.status==='detached'&&op.value.detached_task_id)
    detached.set(op.value.detached_task_id,detachedUndoBatch(op.opId));
  // 기록 종류 v3 r7 (Neon audit P1-6): a task this command makes goes back by its delete alone. Undoing what the same command
  // then wrote on it (a record, a check) is not needed, and the server would count those writes as later changes.
  const created=new Set<string>();
  // 날짜 미정 일정 보관: series ops go back after the command's other ops have gone back (a put checks the projection then;
  // a series.delete still goes first on the wire, outbox enqueue).
  const last:TuOp[]=[],kindFirst:TuOp[]=[];
  for (const op of ops) {
    const row = value<TuTask>(s,'task',op.id);
    const madeHere=op.kind!=='task.put' && created.has(op.id);
    if(op.kind==='task.put' && !row)created.add(op.id);
    // 시간 조각: undone by the opposite put/delete (the server keeps no block undo).
    const back = madeHere ? undefined : isTimeBlockOp(op) ? timeBlockInverse(op,value<TuTimeBlock>(s,'timeBlock',op.id),now)
      : isSeriesOp(op) ? seriesOps()?.inverse(op,value<TuAnchorSeries>(s,'anchorSeries',op.id),now)
      : inverseFor(op,row,value<TuFolder>(s,'folder',op.id),now,s);
    if(op.kind==='task.put'&&back?.kind==='task.delete'){
      const batch=detached.get(op.id)??(op.row.parent_id?detached.get(op.row.parent_id):undefined);
      if(batch)back.deleteBatch=batch;
    }
    const result=localOp(s,op,now,undefined,i3);
    // A series put the save carried unchanged (its seq stands for the read, 규칙 10) goes back as the same row too: the undo of
    // that 이정표's date must name the series again, or the server refuses it whole (Codex r1 FIX 6).
    const keep=result.result!=='noop' || op.kind==='series.put' && back?.kind==='series.put';
    if (back && keep && result.result!=='rejected'){
      if(isSeriesOp(back))last.unshift(back);
      // 일정 줄 (Codex 3차 FIX 1): the kind goes back first, so a 마감 the same undo puts back lands on a 할 일, and a refused
      // kind undo refuses the rest before it is read.
      else if(back.kind==='task.kind')kindFirst.unshift(back);
      else inverse.ops.unshift(back);
      // fix3: which op each undo op takes back (outbox keepOthers, by op id).
      (inverse.sources??={})[op.opId]=back.opId;
    }
    if(result.s3Effect)(inverse.s3??=[]).push({opId:op.opId,effect:result.s3Effect});
    if(op.kind==='task.move' && result.effect)(inverse.moves??=[]).push({id:op.opId,effect:result.effect});
    if(op.kind==='record.put' && result.progressEffect)(inverse.progress??=[]).push({opId:op.opId,id:op.id,device:s.meta.deviceId,effect:result.progressEffect});
    if(op.kind==='conflict.resolve' && result.resolutionEffect)(inverse.resolutions??=[]).push({opId:op.opId,effect:result.resolutionEffect});
    if(op.kind==='task.ongoing' && result.ongoingEffect)(inverse.ongoing??=[]).push({opId:op.opId,id:op.id,effect:result.ongoingEffect});
    if(op.kind==='task.kind' && result.kindEffect)(inverse.kinds??=[]).push({opId:op.opId,id:op.id,effect:result.kindEffect});
  }
  inverse.ops.unshift(...kindFirst);
  inverse.ops.push(...last);
  if (logUndo && inverse.ops.length && (!edit || s.meta.undo.at(-1)?.edit!==edit)) s.meta.undo=[...s.meta.undo,inverse].slice(-100);
}

import { addDays } from '../compute/dates';
import type { TuDecision, TuDecisionContext } from './conflict';
import { addAmount, goalPercent, meetsGoal, sameValue, timerCap, type TuDoneKind } from './goal';
import type { TuRecordOp } from './ops';
import { readGoal } from './task-extra';
import type { TuDayRecord, TuGroupValues, TuJsonObject, TuMark, TuTask } from './types';
import { recordVersion, rowVersion, taskVersion, withVersion, withoutVersion } from './version';

/**
 * What an undo puts back (기록 종류 v3; Codex int-g r4, 총괄 11/25): the task's record state exactly as the command found it —
 * the done group and its mark (the record version), the day record's percent · number · timer · ending, and every later day
 * the command moved (their number and percent before it).
 *
 * An undo runs only while nobody has changed the task's record state since the command — the task's done mark (written by
 * every record.put, every check and every undo) is still the command's own (s). Then it puts that state back exactly, the done
 * mark included, so the command before it can be undone next. Otherwise it changes nothing and answers kept-other (no data
 * touched; a device, the reading app included, then shows the server's state). A resent undo (same opId) does nothing again.
 * Effects written before 20261124140000 (a percent-only command) carry the day, the done group and the day's percent only.
 *
 * Neon review of 17819716: the state goes back with its metadata — a task that had no done mark has none again, and the day
 * record (and each later day) gets back its writer (at, dev) and its version (ver, see model/version.ts) — so a device that
 * wrote before the command, offline, is judged against what the undo put back. A deleted record never makes a write stale.
 * The effect keeps record fields only; later days as [day, amount, percent, version], only the days the command moved.
 *
 * Codex r5b · 총괄 11/25 (r6): "nobody changed the record state" reads versions kept in one place (model/version.ts): a day
 * row's version is its seq (every write of it is a record write), or right after an undo the version it put back; a task's
 * is ext.recVer, set on every write of its record state (ending, done mark, deletion, placement, folder, goal) and left alone
 * by other writes (withRecordVersion; in SQL the trigger tu_record_version_v1). The undo runs only while the task is live and
 * its version is still the command's (a delete, restore, move, folder move, check or goal change since moves it) and no day
 * row of the task has a newer version (a move, its undo, a timer, a memo on the day). The task gets back its version too
 * (tver); a day row the command made goes with version 0.
 */
export type NoteVersionMark = { s: number; d: string; t: number | null };
export type ProgressEffect={day:string;done:TuGroupValues['done'];percent:number|null;hadRecord:boolean;
  amount?:number|null;startedAt?:string|null;doneKind?:TuDoneKind|null;
  recValues?:import('./record-extra').TuRecordValues|null;noteVer?:NoteVersionMark|null;
  recValuesMark?:{s:number;d:string}|null;noteOnly?:boolean;noteS?:number|null;
  s?:number;mark?:TuMark|null;
  at?:number|null;dev?:string|null;ver?:number;rver?:number;tver?:number;later?:[string,number|null,number|null,number,number?][]};

const progressFields=(op:TuRecordOp)=>op.amount!==undefined||op.add!==undefined||op.started!==undefined||op.end!==undefined||op.rec_values!==undefined;
const round2=(x:number)=>Math.round(x*100)/100;
function readRecValues(ext:Record<string,unknown>|null|undefined):import('./record-extra').TuRecordValues|null{
  const v=ext?.rec_values;
  if(!v || typeof v!=='object' || Array.isArray(v))return null;
  return Object.keys(v).length?{...(v as import('./record-extra').TuRecordValues)}:null;
}
function readNoteVer(old:TuDayRecord|undefined, prevRv:import('./record-extra').TuRecordValues|null):NoteVersionMark|null{
  if(!old || old.deleted_at)return null;
  const nv=old.ext?.noteVer;
  if(nv && typeof nv==='object' && !Array.isArray(nv) && typeof nv.s==='number' && typeof nv.d==='string')
    return {s:nv.s,d:nv.d,t:typeof nv.t==='number'?nv.t:null};
  const legacy=old.ext?.recValuesMark;
  if(legacy && typeof legacy==='object' && !Array.isArray(legacy) && typeof legacy.s==='number' && typeof legacy.d==='string')
    return {s:legacy.s,d:legacy.d,t:old.at_ms??null};
  return prevRv && old.device_id ? {s:rowVersion(old),d:old.device_id,t:old.at_ms??null} : null;
}

export function decideProgress(task:TuTask, op:TuRecordOp, mark:TuMark, stamp:string, ctx:TuDecisionContext):TuDecision {
  if(op.day>addDays(stamp.slice(0,10),1))return {result:'rejected',reason:'today'};
  const old=ctx.getRecord?.(task.id,op.day);
  const current=task.groups.done;
  const prior=op.undoOf ? ctx.getProgress?.(op.undoOf) : undefined;
  const live=old && !old.deleted_at ? old : undefined;
  const goalAny=readGoal(task.own_values),goal=goalAny && goalAny.unit!=='%'?goalAny:null;
  const additive=op.add!==undefined && op.amount===undefined;
  const hasRv=op.rec_values!==undefined;
  const hasPercent=op.percent!==undefined;
  const prevRecValues=readRecValues(live?.ext);
  const prevNoteVer=readNoteVer(live,prevRecValues);
  const incomingRv=hasRv && op.rec_values && Object.keys(op.rec_values).length ? {...op.rec_values} : null;
  const noteStale=!!(prevNoteVer && prevNoteVer.s>op.base && prevNoteVer.d!==mark.d);
  const pureNoteShape=!op.undoOf && hasRv && !hasPercent && op.amount===undefined && op.add===undefined && op.started===undefined && op.end===undefined;
  const unchangedAmountWithNote=hasRv && op.amount!==undefined && !!live && live.amount!=null && op.amount===live.amount
    && op.end===undefined && op.started===undefined;
  const noteOnly=pureNoteShape || (
    !op.undoOf && hasRv && op.end===undefined && op.add===undefined && op.started===undefined
    && (op.amount===undefined || unchangedAmountWithNote)
    && (goal!==null || op.percent===task.percent || (!!live && (op.percent===live.percent || (live.amount!=null && op.percent===live.amount))))
  );
  const stale=!!((current && current.s>op.base && current.d!==mark.d && current.t>mark.t) ||
     (old && !old.deleted_at && recordVersion(old)>op.base && old.device_id!==mark.d && (old.at_ms??0)>mark.t));
  // The note is its own field: a note-only write is judged against ext.noteVer alone and never updates value version/device/time;
  // a numeric add still lands over a stale base while keeping any newer stored ending and any newer stored note.
  if(!op.undoOf){
    if(noteOnly){
      if(noteStale)return {result:'kept-other'};
    }else if(stale && !additive){
      return {result:'kept-other'};
    }
  }
  const end=!op.undoOf && !noteOnly && stale && additive ? undefined : op.end;
  if(op.undoOf && (!prior || prior.id!==task.id || prior.effect.day!==op.day || prior.device!==mark.d || prior.undone))
    return {result:'rejected',reason:'undo-missing'};
  if(prior){
    const e=prior.effect;
    // Only while nobody has changed the task's record state since: the done mark is still the command's. The device's own store
    // has no server seq, so it applies the undo and the server's answer settles it.
    const at=e.s??prior.seq??-1;
    // A record that revived a deleted task is not undone (r10, 총괄 11/25): the task stays live; deleting it is the user's own
    // step. So no undo deletes anything again, and nothing it revived needs checking.
    if(!ctx.optimistic && prior.result==='revived')return {result:'kept-other'};
    if(e.noteOnly){
      const expectedNoteS=e.noteS!==undefined?e.noteS:at;
      if(!ctx.optimistic && (!!task.deleted_at || (prevNoteVer?.s??null)!==expectedNoteS))return {result:'kept-other'};
      const record:TuDayRecord={moved_to:null,moved_unit:null,late_days:null,memo:null,do_time:null,done_subtask_ids:null,source:'user',ext:{},
        created_at:stamp,...old,task_id:task.id,day:op.day,percent:live?.percent??null,seq:mark.s,
        at_ms:live?.at_ms??null,device_id:live?.device_id??null,updated_at:stamp,deleted_at:null};
      const {rec_values:_oldRv,recValuesMark:_oldRvMark,noteVer:_oldNv,...baseUndoExt}=withoutVersion(record.ext);
      const undoRv='recValues' in e
        ? (e.recValues && Object.keys(e.recValues).length ? {...e.recValues} : null)
        : prevRecValues;
      const undoNoteVer='noteVer' in e
        ? (e.noteVer && typeof e.noteVer==='object' ? {...e.noteVer} : null)
        : ('recValuesMark' in e ? (e.recValuesMark ? {s:e.recValuesMark.s,d:e.recValuesMark.d,t:null} : null) : prevNoteVer);
      const tombstone=!e.hadRecord && !record.moved_unit && record.memo===null && record.do_time===null && record.done_subtask_ids===null &&
        record.percent==null && record.amount==null && record.started_at==null && record.done_kind==null && !undoRv;
      let ext:TuJsonObject={...baseUndoExt,recVer:live?recordVersion(live):0,...(undoRv?{rec_values:undoRv}:{}),...(!tombstone && undoNoteVer?{noteVer:undoNoteVer}:{})};
      if(tombstone){
        record.deleted_at=stamp;
        if(e.s!==undefined && e.ver===undefined)ext=withVersion(ext,0,mark.s);
      }else if(old && rowVersion(old)===at && e.ver!==undefined){
        ext=withVersion(ext,e.ver,mark.s);
      }
      record.ext=ext;
      return {result:'applied',record,undoneProgress:op.undoOf};
    }
    if(!ctx.optimistic && (!!task.deleted_at || taskVersion(task)!==at || (ctx.getRecords?.(task.id)??[]).some(r=>rowVersion(r)>at)))return {result:'kept-other'};
    const laterRecords=(e.later??[]).flatMap(([day,amount,percent,ver,rver])=>{const r=ctx.getRecord?.(task.id,day);
      return r?[{...r,amount,percent,seq:mark.s,updated_at:stamp,ext:{...withVersion(r.ext,ver,mark.s),...(rver!==undefined?{recVer:rver}:{})}}]:[];});
    const record:TuDayRecord={moved_to:null,moved_unit:null,late_days:null,memo:null,do_time:null,done_subtask_ids:null,source:'user',ext:{},
      created_at:stamp,...old,task_id:task.id,day:op.day,percent:e.percent,seq:mark.s,at_ms:mark.t,device_id:mark.d,updated_at:stamp,deleted_at:null};
    if('amount' in e||'startedAt' in e||'doneKind' in e){record.amount=e.amount??null;record.started_at=e.startedAt??null;record.done_kind=e.doneKind??null;}
    // The record's writer and version as the command found them (effects from before Neon's review have none).
    if(e.ver!==undefined){record.at_ms=e.at??null;record.device_id=e.dev??null;record.ext=withVersion(record.ext,e.ver,mark.s);}
    else record.ext=withoutVersion(record.ext);
    // The record version too (r7): back to the command's before, or this undo's own for an effect that has none.
    const {rec_values:_oldRv,recValuesMark:_oldRvMark,noteVer:_oldNv,...baseUndoExt}=record.ext;
    const undoRv='recValues' in e
      ? (e.recValues && Object.keys(e.recValues).length ? {...e.recValues} : null)
      : prevRecValues;
    const undoNoteVer='noteVer' in e
      ? (e.noteVer && typeof e.noteVer==='object' ? {...e.noteVer} : null)
      : ('recValuesMark' in e ? (e.recValuesMark ? {s:e.recValuesMark.s,d:e.recValuesMark.d,t:null} : null) : prevNoteVer);
    const tombstone=!e.hadRecord && !record.moved_unit && record.memo===null && record.do_time===null && record.done_subtask_ids===null &&
       record.amount==null && record.started_at==null && record.done_kind==null && !undoRv;
    record.ext={...baseUndoExt,recVer:e.rver??mark.s,...(undoRv?{rec_values:undoRv}:{}),...(!tombstone && undoNoteVer?{noteVer:undoNoteVer}:{})};
    if(tombstone){
      record.deleted_at=stamp;
      // A day row the command made goes with version 0 ("none"), so the command before it can still be undone.
      if(e.s!==undefined && e.ver===undefined)record.ext=withVersion(record.ext,0,mark.s);
    }
    // The done mark goes back too (the record version before the command); a task that had none has none again. An effect
    // from before this migration names no mark: the undo writes its own.
    const {done:_done,...unmarked}=task.groups;
    const groups='mark' in e && !e.mark?unmarked:{...task.groups,done:e.mark??mark};
    const row={...task,...e.done,deleted_at:null,delete_batch:null,seq:mark.s,updated_at:stamp,groups,
      ...(e.tver!==undefined?{ext:{...task.ext,recVer:e.tver}}:{})};
    return {result:task.deleted_at?'revived':'applied',row,record,...(laterRecords.length?{laterRecords}:{}),undoneProgress:op.undoOf};
  }
  // A timer starts or stops only while the stored start is still what this device saw (two devices stopping it count once).
  if(op.started && (live?.started_at??null)!==op.started.from)return {result:'kept-other'};

  let done:TuGroupValues['done']={status:task.status,percent:task.percent,done_on:task.done_on}, percent:number|null=live?.percent??null;
  let amount:number|null=live?.amount??null, startedAt:string|null=live?.started_at??null, doneKind:TuDoneKind|null=live?.done_kind??null;
  const laterRecords:TuDayRecord[]=[],laterBefore:NonNullable<ProgressEffect['later']>=[];
  // writesEnding: the command decides the ending (a percent, 끝냄 · 여기까지 · 완료 풀기, a number); a timer or note alone leaves it.
  let writesEnding=!noteOnly;
  if(!noteOnly){
    const opPercent=op.percent!;
    // A one-off task's records are cumulative: the first record of a day starts from the last one before it, and a change to
    // one day's number moves the later days (below).
    const earlier=ctx.getLastRecord?.(task.id,addDays(op.day,-1))?.amount ?? null;
    const carried=live?.amount ?? earlier;
    const later=ctx.getLaterRecords?.(task.id,op.day)??[];
    if(!progressFields(op)){
      done={percent:opPercent,status:opPercent===100?'done':'open',done_on:opPercent===100?op.day:null};
      percent=opPercent;
    }else{
      if(op.amount!==undefined)amount=op.amount;
      // A stopped timer adds at most 12 hours (720분, 12시간).
      else if(op.add!==undefined)amount=addAmount(carried,op.started?.from && op.started.to===null?timerCap(op.add,goal):op.add);
      else amount=carried;
      if(op.started)startedAt=op.started.to;
      const percentChanged=!goal && op.started===undefined && opPercent!==task.percent;
      writesEnding=end!==undefined||op.amount!==undefined||op.add!==undefined||percentChanged;
    }
    // Later days move with this day's change, each by what the day before it actually moved (after the 0 … 1,000,000 bounds);
    // the ending reads the last day's number. What they held before goes into the effect.
    const dayChange=round2((amount??earlier??0)-(carried??0));
    let carry=dayChange,total=amount??earlier;
    for(const r of later){
      const next=dayChange?addAmount(r.amount??null,carry):r.amount!;
      carry=round2(next-(r.amount??0));
      const pct=goal?goalPercent(next,goal)!:r.percent;
      if(next!==r.amount||pct!==r.percent){
        laterRecords.push({...r,amount:next,percent:pct,seq:mark.s,updated_at:stamp,ext:withoutVersion(r.ext)});
        laterBefore.push([r.day,r.amount??null,r.percent,rowVersion(r),recordVersion(r)]);
      }
      total=next;
    }
    if(progressFields(op) && writesEnding){
      const wasDone=task.status==='done';
      let status:TuTask['status'];
      if(end==='open')status='open';
      else if(end==='full'||end==='partial')status='done';
      // A timer start or stop never reopens it (Neon audit P1-5, 총괄 11/25); a number reaching the goal still ends it.
      else if(goal)status=meetsGoal(total,goal)?'done':wasDone && (doneKind==='partial'||!!op.started)?'done':'open';
      // An add without such a goal leaves the ending as it is.
      else if(additive)status=task.status;
      else status=opPercent===100?'done':'open';
      // How it ended: the goal met (or the circle) is full; 여기까지 below the goal is partial (at or over the goal it is full,
      // Gemini 3차); a number change that keeps it done keeps how it ended.
      if(status!=='done')doneKind=null;
      else if(end==='full'||meetsGoal(total,goal))doneKind='full';
      else if(end==='partial')doneKind='partial';
      else doneKind=doneKind??'full';
      percent=status==='done'?100:additive && !goal ? task.percent : opPercent;
      done={percent,status,done_on:status==='done'?(wasDone&&task.done_on?task.done_on:op.day):null};
    }
    // With a goal (not %), percent is the number over the goal, at most 100: the task's from the last day's number (100 when
    // done), each day's from that day's own cumulative number (0 with none yet; a percent-only command with no number keeps its
    // own) — the same whatever order the commands came in.
    if(writesEnding && done.status!=='done')doneKind=null;
    if(goal && writesEnding)done={...done,percent:done.status==='done'?100:total!==null?goalPercent(total,goal)!:done.percent};
    if(goal){const n=amount??earlier;percent=n!==null?goalPercent(n,goal)!:progressFields(op)?0:percent;}
    else if(writesEnding && progressFields(op))percent=done.percent;
  }
  let nextRecValues=prevRecValues;
  let nextNoteVer=prevNoteVer;
  if(hasRv && !noteStale && !sameValue(incomingRv,prevRecValues)){
    nextRecValues=incomingRv;
    nextNoteVer={s:mark.s,d:mark.d,t:mark.t};
  }
  const progressEffect:ProgressEffect={day:op.day,done:{status:task.status,percent:task.percent,done_on:task.done_on},
    percent:old?.deleted_at?null:old?.percent??null,hadRecord:!!live,amount:live?.amount??null,startedAt:live?.started_at??null,
    doneKind:live?.done_kind??null,recValues:prevRecValues,noteVer:prevNoteVer,
    ...(noteOnly?{noteOnly:true,noteS:nextNoteVer?.s??null}:{}),
    s:mark.s,mark:current??null,tver:taskVersion(task),
    ...(old?{at:old.at_ms??null,dev:old.device_id??null,ver:rowVersion(old),rver:recordVersion(old)}:{}),...(laterBefore.length?{later:laterBefore}:{})};
  const record:TuDayRecord={moved_to:null,moved_unit:null,late_days:null,memo:null,do_time:null,done_subtask_ids:null,source:'user',ext:{},
    created_at:stamp,...old,task_id:task.id,day:op.day,percent,seq:mark.s,
    at_ms:noteOnly ? (live?.at_ms ?? null) : mark.t,
    device_id:noteOnly ? (live?.device_id ?? null) : mark.d,
    updated_at:stamp,deleted_at:null};
  const {rec_values:_prevRv,recValuesMark:_prevRvMark,noteVer:_prevNv,...cleanExt}=withoutVersion(record.ext);
  const nextRecVer=noteOnly ? (live ? recordVersion(live) : 0) : mark.s;
  record.ext={...cleanExt,recVer:nextRecVer,...(nextRecValues?{rec_values:nextRecValues}:{}),...(nextNoteVer?{noteVer:nextNoteVer}:{})};
  // Rows written by older devices keep their older shape: the new columns appear only once a number, timer or ending is used.
  if((!noteOnly && progressFields(op))||amount!==null||startedAt!==null||doneKind!==null||(old && 'amount' in old)){record.amount=amount;record.started_at=startedAt;record.done_kind=doneKind;}
  // A note-only write leaves task status/done/groups.done/ext.recVer completely untouched; value writes update the done group.
  if(noteOnly){
    return {result:task.deleted_at?'revived':'applied',record,progressEffect};
  }
  const row:TuTask={...task,...done,deleted_at:null,delete_batch:null,seq:mark.s,updated_at:stamp,groups:{...task.groups,done:mark}};
  return {result:task.deleted_at?'revived':'applied',row,record,progressEffect,...(laterRecords.length?{laterRecords}:{})};
}

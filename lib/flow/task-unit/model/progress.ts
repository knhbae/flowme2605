import { addDays } from '../compute/dates';
import type { TuDecision, TuDecisionContext } from './conflict';
import { addAmount, goalPercent, meetsGoal, sameValue as same, timerCap, type TuDoneKind, type TuGoal } from './goal';
import type { TuRecordOp } from './ops';
import { readGoal } from './task-extra';
import type { TuDayRecord, TuGroupValues, TuMark, TuTask } from './types';

/** The task's ending and the day record's progress fields, as a command found them or left them. */
export type ProgressFields={done:TuGroupValues['done'];percent:number|null;amount:number|null;startedAt:string|null;doneKind:TuDoneKind|null};
/**
 * What an undo needs: the task's done group and the day record as the command found them (기록 종류 v3: its number, timer,
 * ending), and since Codex int-g r2 what the command left (after), the number it counted from (from: a one-off task carries
 * the last day's number) and the seq it wrote (s). An undo puts back only what its command changed: a field nobody changed
 * since goes back, a field changed since stays, and the number takes off only that command's change. Effects written before
 * 20261124140000 (a percent-only command) have no after: they changed the ending and the day's percent only.
 */
export type ProgressEffect={day:string;done:TuGroupValues['done'];percent:number|null;hadRecord:boolean;
  amount?:number|null;startedAt?:string|null;doneKind?:TuDoneKind|null;after?:ProgressFields;from?:number|null;s?:number};

const progressFields=(op:TuRecordOp)=>op.amount!==undefined||op.add!==undefined||op.started!==undefined||op.end!==undefined;
/** before → after by this command, now current: back to before if nobody changed it since, else what is there now. */
const putBack=<T,>(before:T,after:T,current:T):T=>same(before,after)?current:same(current,after)?before:current;

/**
 * The ending a goal (not %) gives a number: met ends it (full), 여기까지 (partial) stays, a done one below it opens again;
 * percent is 100 when done, else the number over the goal. Used after an add and after an undo that changed the number.
 */
function endByGoal(done:TuGroupValues['done'],doneKind:TuDoneKind|null,amount:number,goal:TuGoal,day:string){
  let status=done.status;
  if(meetsGoal(amount,goal)){status='done';doneKind='full';}
  else if(status==='done' && doneKind!=='partial')status='open';
  return {done:{status,percent:status==='done'?100:status==='open'?goalPercent(amount,goal)!:done.percent,
    done_on:status==='done'?done.done_on??day:null},doneKind:status==='done'?doneKind:null};
}

export function decideProgress(task:TuTask, op:TuRecordOp, mark:TuMark, stamp:string, ctx:TuDecisionContext):TuDecision {
  if(op.day>addDays(stamp.slice(0,10),1))return {result:'rejected',reason:'today'};
  const old=ctx.getRecord?.(task.id,op.day);
  const current=task.groups.done;
  const prior=op.undoOf ? ctx.getProgress?.(op.undoOf) : undefined;
  const additive=op.add!==undefined && op.amount===undefined;
  const stale=!!((current && current.s>op.base && current.d!==mark.d && current.t>mark.t) ||
     (old && old.seq>op.base && old.device_id!==mark.d && (old.at_ms??0)>mark.t));
  // 기록 종류 v3: an add (+1, a stopped timer) lands on whatever the task holds now; with a newer change elsewhere that change
  // keeps its ending (Codex int-g r2: every field of a command applies, the add always). An undo puts back field by field
  // (below), so neither is kept against base as a whole.
  if(stale && !additive && !op.undoOf)return {result:'kept-other'};
  const end=stale && additive ? undefined : op.end;
  if(op.undoOf && (!prior || prior.id!==task.id || prior.effect.day!==op.day || prior.device!==mark.d || prior.undone))
    return {result:'rejected',reason:'undo-missing'};
  const live=old && !old.deleted_at ? old : undefined;
  // A timer starts or stops only while the stored start is still what this device saw (two devices stopping it count once).
  if(op.started && (live?.started_at??null)!==op.started.from)return {result:'kept-other'};

  const goalAny=readGoal(task.own_values),goal=goalAny && goalAny.unit!=='%'?goalAny:null;
  // A one-off task carries its number from day to day, like percent: the first record of a day starts from the last one.
  // The records stay cumulative: a change to one day's number moves every later day's number by the same amount (a timer
  // past midnight stopped late, a +1 that synced late, their undo), and the ending reads the last day's number.
  const earlier=ctx.getLastRecord?.(task.id,addDays(op.day,-1))?.amount ?? null;
  const carried=live?.amount ?? earlier;
  const later=ctx.getLaterRecords?.(task.id,op.day)??[];
  const shiftOf=(next:number|null)=>Math.round(((next??earlier??0)-(carried??0))*100)/100;
  const totalOf=(next:number|null)=>later.length?addAmount(later.at(-1)!.amount??null,shiftOf(next)):next??earlier;
  const now:ProgressFields={done:{status:task.status,percent:task.percent,done_on:task.done_on},percent:live?.percent??null,
    amount:live?.amount??null,startedAt:live?.started_at??null,doneKind:live?.done_kind??null};
  let done:TuGroupValues['done']=now.done, percent:number|null=now.percent;
  let amount:number|null=now.amount, startedAt:string|null=now.startedAt, doneKind:TuDoneKind|null=now.doneKind;
  let tombstone=false;
  if(prior && !prior.effect.after){
    // A percent-only command from before 20261124140000: it changed the ending and the day's percent only.
    const e=prior.effect;done=e.done;percent=e.percent;
    tombstone=!e.hadRecord && amount===null && startedAt===null && doneKind===null;
  }else if(prior){
    const e=prior.effect,a=e.after!;
    const before:ProgressFields={done:e.done,percent:e.percent,amount:e.amount??null,startedAt:e.startedAt??null,doneKind:e.doneKind??null};
    done=putBack(before.done,a.done,now.done);percent=putBack(before.percent,a.percent,now.percent);
    startedAt=putBack(before.startedAt,a.startedAt,now.startedAt);doneKind=putBack(before.doneKind,a.doneKind,now.doneKind);
    const changed=!same(before.amount,a.amount);
    // The number: back to what it was if nobody changed it since, else only this command's change comes off.
    if(changed)amount=same(now.amount,a.amount)?before.amount:addAmount(carried,-((a.amount??0)-(e.from??0)));
    const total=totalOf(amount);
    if(changed && goal && total!==null){({done,doneKind}=endByGoal(done,doneKind,total,goal,op.day));percent=done.percent;}
    if(done.status!=='done')doneKind=null;
    tombstone=!e.hadRecord && !!old && old.seq===e.s;
  }else if(!progressFields(op)){
    done={percent:op.percent,status:op.percent===100?'done':'open',done_on:op.percent===100?op.day:null};
    percent=op.percent;
  }else{
    if(op.amount!==undefined)amount=op.amount;
    // A stopped timer adds at most 12 hours (720분, 12시간).
    else if(op.add!==undefined)amount=addAmount(carried,op.started?.from && op.started.to===null?timerCap(op.add,goal):op.add);
    else amount=carried;
    if(op.started)startedAt=op.started.to;
    const total=totalOf(amount);
    const wasDone=task.status==='done';
    let status:TuTask['status'];
    if(end==='open')status='open';
    else if(end==='full'||end==='partial')status='done';
    else if(goal)status=meetsGoal(total,goal)?'done':wasDone && doneKind==='partial'?'done':'open';
    // An add without such a goal leaves the ending as it is.
    else if(additive)status=task.status;
    else status=op.percent===100?'done':'open';
    // How it ended: the goal met (or the circle) is full; 여기까지 below the goal is partial (at or over the goal it is full,
    // Gemini 3차); a number change that keeps it done keeps how it ended.
    if(status!=='done')doneKind=null;
    else if(end==='full'||meetsGoal(total,goal))doneKind='full';
    else if(end==='partial')doneKind='partial';
    else doneKind=doneKind??'full';
    // The older screens and the folder ring read percent: 100 when done, else the number over the goal (at most 100).
    percent=status==='done'?100:goal && total!==null ? goalPercent(total,goal)! : additive ? task.percent : op.percent;
    done={percent,status,done_on:status==='done'?(wasDone&&task.done_on?task.done_on:op.day):null};
  }
  const progressEffect:ProgressEffect={day:op.day,done:now.done,percent:old?.deleted_at?null:old?.percent??null,hadRecord:!!live,
    amount:now.amount,startedAt:now.startedAt,doneKind:now.doneKind,after:{done,percent,amount,startedAt,doneKind},from:carried,s:mark.s};
  const record:TuDayRecord={moved_to:null,moved_unit:null,late_days:null,memo:null,do_time:null,done_subtask_ids:null,
    source:'user',ext:{},created_at:stamp,...old,task_id:task.id,day:op.day,percent,seq:mark.s,at_ms:mark.t,
    device_id:mark.d,updated_at:stamp,deleted_at:null};
  // Rows written by older devices keep their older shape: the new columns appear only once a number, timer or ending is used.
  if(progressFields(op)||amount!==null||startedAt!==null||doneKind!==null||(old && 'amount' in old)){record.amount=amount;record.started_at=startedAt;record.done_kind=doneKind;}
  if(tombstone && !record.moved_unit && record.memo===null && record.do_time===null && record.done_subtask_ids===null)record.deleted_at=stamp;
  const shift=shiftOf(amount);
  const laterRecords=shift?later.map(r=>({...r,amount:addAmount(r.amount??null,shift),seq:mark.s,updated_at:stamp})):[];
  return {result:task.deleted_at?'revived':'applied',row:{...task,...done,deleted_at:null,delete_batch:null,seq:mark.s,updated_at:stamp,
    groups:{...task.groups,done:mark}},record,progressEffect,...(laterRecords.length?{laterRecords}:{}),...(op.undoOf?{undoneProgress:op.undoOf}:{})};
}

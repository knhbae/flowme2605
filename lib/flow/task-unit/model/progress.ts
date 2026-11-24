import { addDays } from '../compute/dates';
import type { TuDecision, TuDecisionContext } from './conflict';
import { addAmount, goalPercent, meetsGoal, timerCap, type TuDoneKind } from './goal';
import type { TuRecordOp } from './ops';
import { readGoal } from './task-extra';
import type { TuDayRecord, TuGroupValues, TuMark, TuTask } from './types';

/**
 * What an undo puts back: the task's done group and the day record as it was (기록 종류 v3: its number, timer, ending).
 * added (an add, Codex int-g P1): what it put on the number; its undo takes back only that much, so adds from other devices
 * stay, and the goal decides the ending again. timerFrom: the start of the timer the add stopped (its undo runs it again).
 */
export type ProgressEffect={day:string;done:TuGroupValues['done'];percent:number|null;hadRecord:boolean;
  amount?:number|null;startedAt?:string|null;doneKind?:TuDoneKind|null;added?:number;timerFrom?:string};

const progressFields=(op:TuRecordOp)=>op.amount!==undefined||op.add!==undefined||op.started!==undefined||op.end!==undefined;

export function decideProgress(task:TuTask, op:TuRecordOp, mark:TuMark, stamp:string, ctx:TuDecisionContext):TuDecision {
  if(op.day>addDays(stamp.slice(0,10),1))return {result:'rejected',reason:'today'};
  const old=ctx.getRecord?.(task.id,op.day);
  const current=task.groups.done;
  // 기록 종류 v3: an add (+1, a stopped timer) lands on whatever the task holds now, so a newer change elsewhere does not
  // make it lose; a timer move is guarded by its own start instead (below).
  const prior=op.undoOf ? ctx.getProgress?.(op.undoOf) : undefined;
  // Undoing an add takes back only that add (Codex int-g P1), so it is not kept against base either.
  const undoAdd=prior?.effect.added!==undefined;
  const additive=op.add!==undefined && op.amount===undefined && op.end===undefined;
  if(!additive && !undoAdd && ((current && current.s>op.base && current.d!==mark.d && current.t>mark.t) ||
     (old && old.seq>op.base && old.device_id!==mark.d && (old.at_ms??0)>mark.t)))return {result:'kept-other'};
  if(op.undoOf && (!prior || prior.id!==task.id || prior.effect.day!==op.day || prior.device!==mark.d || prior.undone))
    return {result:'rejected',reason:'undo-missing'};
  const live=old && !old.deleted_at ? old : undefined;
  // A timer starts or stops only while the stored start is still what this device saw (two devices stopping it count once).
  if(op.started && (live?.started_at??null)!==op.started.from)return {result:'kept-other'};

  let done:TuGroupValues['done'];
  let percent:number|null;
  let amount:number|null=live?.amount??null, startedAt:string|null=live?.started_at??null, doneKind:TuDoneKind|null=live?.done_kind??null;
  let added:number|undefined, timerFrom:string|undefined;
  if(prior && !undoAdd){
    done=prior.effect.done;percent=prior.effect.percent;
    amount=prior.effect.amount??null;startedAt=prior.effect.startedAt??null;doneKind=prior.effect.doneKind??null;
  }else if(!progressFields(op) && !undoAdd){
    done={percent:op.percent,status:op.percent===100?'done':'open',done_on:op.percent===100?op.day:null};
    percent=op.percent;
  }else{
    const goal=readGoal(task.own_values);
    // A one-off task carries its number from day to day, like percent: the first record of a day starts from the last one.
    const carried=live?.amount ?? ctx.getLastRecord?.(task.id,op.day)?.amount ?? null;
    if(prior){
      amount=addAmount(carried,-prior.effect.added!);
      if(prior.effect.timerFrom && startedAt===null)startedAt=prior.effect.timerFrom;
    }else if(op.amount!==undefined)amount=op.amount;
    else if(op.add!==undefined){
      // A stopped timer adds at most 12 hours (720분, 12시간).
      const stops=!!op.started?.from && op.started.to===null;
      amount=addAmount(carried,stops?timerCap(op.add,goal):op.add);
      added=Math.round((amount-(carried??0))*100)/100;
      if(stops)timerFrom=op.started!.from!;
    }else amount=carried;
    if(op.started)startedAt=op.started.to;
    const wasDone=task.status==='done';
    let status:TuTask['status'];
    if(op.end==='open')status='open';
    else if(op.end==='full'||op.end==='partial')status='done';
    else if(goal && goal.unit!=='%')status=meetsGoal(amount,goal)?'done':wasDone && doneKind==='partial'?'done':'open';
    // An add without such a goal (or undoing one) leaves the ending as it is.
    else if(additive||undoAdd)status=task.status;
    else status=op.percent===100?'done':'open';
    // How it ended: the goal met (or the circle) is full; 여기까지 below the goal is partial (at or over the goal it is full,
    // Gemini 3차); a number change that keeps it done keeps how it ended.
    if(status!=='done')doneKind=null;
    else if(op.end==='full'||meetsGoal(amount,goal))doneKind='full';
    else if(op.end==='partial')doneKind='partial';
    else doneKind=doneKind??'full';
    // The older screens and the folder ring read percent: 100 when done, else the number over the goal (at most 100).
    percent=status==='done'?100:goal && goal.unit!=='%' && amount!==null ? goalPercent(amount,goal)! : additive||undoAdd ? task.percent : op.percent;
    done={percent,status,done_on:status==='done'?(wasDone&&task.done_on?task.done_on:op.day):null};
  }
  const progressEffect:ProgressEffect={day:op.day,done:{status:task.status,percent:task.percent,done_on:task.done_on},
    percent:old?.deleted_at?null:old?.percent??null,hadRecord:!!live,amount:live?.amount??null,startedAt:live?.started_at??null,doneKind:live?.done_kind??null,
    ...(added!==undefined?{added}:{}),...(timerFrom?{timerFrom}:{})};
  const record:TuDayRecord={moved_to:null,moved_unit:null,late_days:null,memo:null,do_time:null,done_subtask_ids:null,
    source:'user',ext:{},created_at:stamp,...old,task_id:task.id,day:op.day,percent,seq:mark.s,at_ms:mark.t,
    device_id:mark.d,updated_at:stamp,deleted_at:null};
  // Rows written by older devices keep their older shape: the new columns appear only once a number, timer or ending is used.
  if(progressFields(op)||amount!==null||startedAt!==null||doneKind!==null||(old && 'amount' in old)){record.amount=amount;record.started_at=startedAt;record.done_kind=doneKind;}
  if(prior && !undoAdd && !prior.effect.hadRecord && !record.moved_unit && record.memo===null && record.do_time===null && record.done_subtask_ids===null)record.deleted_at=stamp;
  return {result:task.deleted_at?'revived':'applied',row:{...task,...done,deleted_at:null,delete_batch:null,seq:mark.s,updated_at:stamp,
    groups:{...task.groups,done:mark}},record,progressEffect,...(op.undoOf?{undoneProgress:op.undoOf}:{})};
}

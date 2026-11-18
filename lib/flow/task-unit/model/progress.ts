import { addDays } from '../compute/dates';
import type { TuDecision, TuDecisionContext } from './conflict';
import type { TuRecordOp } from './ops';
import type { TuDayRecord, TuGroupValues, TuMark, TuTask } from './types';

export type ProgressEffect={day:string;done:TuGroupValues['done'];percent:number|null;hadRecord:boolean};
export function decideProgress(task:TuTask, op:TuRecordOp, mark:TuMark, stamp:string, ctx:TuDecisionContext):TuDecision {
  if(op.day>addDays(stamp.slice(0,10),1))return {result:'rejected',reason:'today'};
  const old=ctx.getRecord?.(task.id,op.day);
  const current=task.groups.done;
  if((current && current.s>op.base && current.d!==mark.d && current.t>mark.t) ||
     (old && old.seq>op.base && old.device_id!==mark.d && (old.at_ms??0)>mark.t))return {result:'kept-other'};
  const prior=op.undoOf ? ctx.getProgress?.(op.undoOf) : undefined;
  if(op.undoOf && (!prior || prior.id!==task.id || prior.effect.day!==op.day || prior.device!==mark.d || prior.undone))
    return {result:'rejected',reason:'undo-missing'};
  const done:TuGroupValues['done']=prior?.effect.done??{percent:op.percent,status:op.percent===100?'done':'open',done_on:op.percent===100?op.day:null};
  const percent=prior ? prior.effect.percent : op.percent;
  const progressEffect:ProgressEffect={day:op.day,done:{status:task.status,percent:task.percent,done_on:task.done_on},
    percent:old?.deleted_at?null:old?.percent??null,hadRecord:!!old && !old.deleted_at};
  const record:TuDayRecord={moved_to:null,moved_unit:null,late_days:null,memo:null,do_time:null,done_subtask_ids:null,
    source:'user',ext:{},created_at:stamp,...old,task_id:task.id,day:op.day,percent,seq:mark.s,at_ms:mark.t,
    device_id:mark.d,updated_at:stamp,deleted_at:null};
  if(prior && !prior.effect.hadRecord && !record.moved_unit && record.memo===null && record.do_time===null && record.done_subtask_ids===null)record.deleted_at=stamp;
  return {result:task.deleted_at?'revived':'applied',row:{...task,...done,deleted_at:null,delete_batch:null,seq:mark.s,updated_at:stamp,
    groups:{...task.groups,done:mark}},record,progressEffect,...(op.undoOf?{undoneProgress:op.undoOf}:{})};
}

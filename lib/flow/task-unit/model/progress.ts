import { addDays } from '../compute/dates';
import type { TuDecision, TuDecisionContext } from './conflict';
import { addAmount, goalPercent, meetsGoal, sameValue as same, timerCap, type TuDoneKind, type TuGoal } from './goal';
import type { TuRecordOp } from './ops';
import { readGoal } from './task-extra';
import type { TuDayRecord, TuGroupValues, TuJsonObject, TuMark, TuTask } from './types';

/** The task's ending and the day record's progress fields, as a command found them or left them. */
export type ProgressFields={done:TuGroupValues['done'];percent:number|null;amount:number|null;startedAt:string|null;doneKind:TuDoneKind|null};
/**
 * What an undo needs (기록 종류 v3; Codex int-g r2·r3): the task's done group and the day record as the command found them,
 * what it left (after), the number it counted from (from: a one-off task carries the last day's number), the seq it wrote
 * (s), and the later days it moved with how much each actually moved after the 0 … 1,000,000 bounds (moved).
 *
 * An undo puts back only what its command wrote, and only while no other command has written it since — whatever the
 * values: the ending (done group, done_kind, the day's percent) while the task's done mark is still this command's, the
 * timer while the record's startedBy is, the number by this command's own change (or exactly back while the record is still
 * this command's). Later days move back by exactly what they moved; days made after it follow the day before them. Effects
 * written before 20261124140000 (a percent-only command) have no after: their undo puts back the ending the same way.
 *
 * Only a command that sets the ending itself takes the done mark (a percent, 끝냄, 여기까지, 완료 풀기, the undo that puts an
 * ending back); an ending the goal gives a number (an add, a number set) is written without taking it, since nobody chose it.
 * The ending is put back while the mark is still the one the command left (endS: its own, or the earlier one when the goal
 * derived it). Then the goal decides again when the number does not match the ending: an ending put back belongs to the last
 * day's number before the command (totalBefore), one kept to the number before the undo (none counts as 0).
 */
export type ProgressEffect={day:string;done:TuGroupValues['done'];percent:number|null;hadRecord:boolean;
  amount?:number|null;startedAt?:string|null;doneKind?:TuDoneKind|null;after?:ProgressFields;from?:number|null;s?:number;
  moved?:{day:string;by:number}[];total?:number|null;endS?:number|null;totalBefore?:number|null};

const progressFields=(op:TuRecordOp)=>op.amount!==undefined||op.add!==undefined||op.started!==undefined||op.end!==undefined;
const round2=(x:number)=>Math.round(x*100)/100;
/** Who last set the record's timer start (record ext), so an undo leaves a timer another command started or stopped. */
const startedBy=(r:TuDayRecord|undefined)=>{const v=r?.ext?.startedBy;return typeof v==='number'?v:null;};

/**
 * The ending a goal (not %) gives a number: met ends it (full), 여기까지 (partial) stays, a done one below it opens again.
 * Used after an undo that changed the number (a forward command decides it below, the same way).
 */
function endByGoal(done:TuGroupValues['done'],doneKind:TuDoneKind|null,total:number,goal:TuGoal,day:string){
  let status=done.status;
  if(meetsGoal(total,goal)){status='done';doneKind='full';}
  else if(status==='done' && doneKind!=='partial')status='open';
  return {done:{...done,status,done_on:status==='done'?done.done_on??day:null},doneKind:status==='done'?doneKind:null};
}

export function decideProgress(task:TuTask, op:TuRecordOp, mark:TuMark, stamp:string, ctx:TuDecisionContext):TuDecision {
  if(op.day>addDays(stamp.slice(0,10),1))return {result:'rejected',reason:'today'};
  const old=ctx.getRecord?.(task.id,op.day);
  const current=task.groups.done;
  const prior=op.undoOf ? ctx.getProgress?.(op.undoOf) : undefined;
  const additive=op.add!==undefined && op.amount===undefined;
  const stale=!!((current && current.s>op.base && current.d!==mark.d && current.t>mark.t) ||
     (old && old.seq>op.base && old.device_id!==mark.d && (old.at_ms??0)>mark.t));
  // An add lands on whatever the task holds now; with a newer change elsewhere that change keeps its ending (every field of a
  // command applies, the add always). An undo puts back field by field (below), so neither is kept against base as a whole.
  if(stale && !additive && !op.undoOf)return {result:'kept-other'};
  const end=stale && additive ? undefined : op.end;
  if(op.undoOf && (!prior || prior.id!==task.id || prior.effect.day!==op.day || prior.device!==mark.d || prior.undone))
    return {result:'rejected',reason:'undo-missing'};
  const live=old && !old.deleted_at ? old : undefined;
  // A timer starts or stops only while the stored start is still what this device saw (two devices stopping it count once).
  if(op.started && (live?.started_at??null)!==op.started.from)return {result:'kept-other'};

  const goalAny=readGoal(task.own_values),goal=goalAny && goalAny.unit!=='%'?goalAny:null;
  // A one-off task's records are cumulative: the first record of a day starts from the last one before it, and a change to
  // one day's number moves the later days (below).
  const earlier=ctx.getLastRecord?.(task.id,addDays(op.day,-1))?.amount ?? null;
  const carried=live?.amount ?? earlier;
  const later=ctx.getLaterRecords?.(task.id,op.day)??[];
  const now:ProgressFields={done:{status:task.status,percent:task.percent,done_on:task.done_on},percent:live?.percent??null,
    amount:live?.amount??null,startedAt:live?.started_at??null,doneKind:live?.done_kind??null};
  let done:TuGroupValues['done']=now.done, percent:number|null=now.percent;
  let amount:number|null=now.amount, startedAt:string|null=now.startedAt, doneKind:TuDoneKind|null=now.doneKind;
  // writesEnding: the done group's values are written; setsEnding: this command chose the ending, so it takes the done mark.
  let writesEnding=false, setsEnding=false, writesStart=false, tombstone=false, numberChanged=false, endingBack=false;
  if(prior){
    const e=prior.effect,a=e.after,s=e.s??prior.seq;
    // On the server the marks say who wrote last; the device's own store has no server seq, so it reads the values there and
    // the server's answer settles it.
    const opt=!!ctx.optimistic;
    const endS=a?Object.hasOwn(e,'endS')?e.endS??null:s:s,endingChanged=!a||!same([e.done,e.doneKind??null],[a.done,a.doneKind]);
    const ownsEnding=endingChanged && (opt?!!a && same(now.done,a.done) && same(now.doneKind,a.doneKind):(current?.s??null)===endS);
    endingBack=ownsEnding;
    const ownsRecord=!!old && (opt?!!a && same([now.amount,now.startedAt,now.percent],[a.amount,a.startedAt,a.percent]):old.seq===s);
    if(ownsEnding){done=e.done;percent=e.percent;writesEnding=setsEnding=true;if(a)doneKind=e.doneKind??null;}
    if(a){
      if(opt?same(now.startedAt,a.startedAt):startedBy(old)===s){startedAt=e.startedAt??null;writesStart=true;}
      // The number: exactly back while the day still holds what this command left (the same number the change would give, but
      // "no number" stays none), else only this command's change comes off.
      if(!same(e.amount??null,a.amount)){
        amount=same(now.amount,a.amount)?e.amount??null:addAmount(carried,-((a.amount??0)-(e.from??0)));numberChanged=true;
      }
    }
    tombstone=!e.hadRecord && ownsRecord && (!!a || amount===null && startedAt===null && doneKind===null);
  }else if(!progressFields(op)){
    done={percent:op.percent,status:op.percent===100?'done':'open',done_on:op.percent===100?op.day:null};
    percent=op.percent;writesEnding=setsEnding=true;
  }else{
    if(op.amount!==undefined)amount=op.amount;
    // A stopped timer adds at most 12 hours (720분, 12시간).
    else if(op.add!==undefined)amount=addAmount(carried,op.started?.from && op.started.to===null?timerCap(op.add,goal):op.add);
    else amount=carried;
    numberChanged=op.amount!==undefined||op.add!==undefined;
    if(op.started){startedAt=op.started.to;writesStart=true;}
    writesEnding=end!==undefined||numberChanged;setsEnding=end!==undefined;
  }
  // Later days move with this day's change, each by what the day before it actually moved (an undo moves the days its command
  // moved back by exactly that); the ending reads the last day's number.
  const dayChange=round2((amount??earlier??0)-(carried??0));
  const undoMoved=prior?.effect.moved;
  const totalNow=later.length?later.at(-1)!.amount:now.amount??earlier;
  let carry=dayChange,total=amount??earlier;
  const moved:{day:string;by:number}[]=[],laterRecords:TuDayRecord[]=[];
  for(const r of later){
    const back=undoMoved?.find(m=>m.day===r.day);
    const next=dayChange||back?addAmount(r.amount??null,back?-back.by:carry):r.amount!,by=round2(next-(r.amount??0));
    if(dayChange||back){moved.push({day:r.day,by});carry=by;}
    const pct=goal?goalPercent(next,goal)!:r.percent;
    if(by||pct!==r.percent)laterRecords.push({...r,amount:next,percent:pct,seq:mark.s,updated_at:stamp});
    total=next;
  }
  if(!prior && progressFields(op) && writesEnding){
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
    percent=status==='done'?100:additive && !goal ? task.percent : op.percent;
    done={percent,status,done_on:status==='done'?(wasDone&&task.done_on?task.done_on:op.day):null};
  }
  // After an undo the goal decides the ending again when the last day's number is not what the undone command left (it
  // changed since, or this undo changed it) — an ending put back from before a number came in follows the number.
  // After an undo the goal decides again when the number does not match the ending: one put back belongs to the number
  // before the command, one kept to the number before this undo (no number counts as 0).
  if(prior && numberChanged && total===null)total=0;
  const matched=endingBack?prior?.effect.totalBefore??(prior?.effect.after?prior.effect.from??null:null):totalNow;
  if(prior && goal && (total??0)!==(matched??0)){total=total??0;({done,doneKind}=endByGoal(done,doneKind,total,goal,op.day));writesEnding=true;}
  if(done.status!=='done')doneKind=null;
  // With a goal (not %), percent is the number over the goal, at most 100: the task's from the last day's number (100 when
  // done), each day's from that day's own number — the same whatever order the commands came in (Codex int-g r3).
  if(goal && writesEnding)done={...done,percent:done.status==='done'?100:total!==null?goalPercent(total,goal)!:done.percent};
  // A day's percent is that day's cumulative number over the goal; with no number yet, 0 (a percent-only command on a goal task
  // with no number keeps its own).
  if(goal){const n=amount??earlier;if(n!==null)percent=goalPercent(n,goal)!;else if(prior||progressFields(op))percent=0;}
  else if(writesEnding && !prior && progressFields(op))percent=done.percent;
  const progressEffect:ProgressEffect={day:op.day,done:now.done,percent:old?.deleted_at?null:old?.percent??null,hadRecord:!!live,
    amount:now.amount,startedAt:now.startedAt,doneKind:now.doneKind,after:{done,percent,amount,startedAt,doneKind},from:carried,s:mark.s,
    total,endS:setsEnding?mark.s:current?.s??null,totalBefore:totalNow,...(moved.length?{moved}:{})};
  const ext:TuJsonObject={...(old?.ext??{}),...(writesStart?{startedBy:mark.s}:{})};
  const record:TuDayRecord={moved_to:null,moved_unit:null,late_days:null,memo:null,do_time:null,done_subtask_ids:null,
    source:'user',created_at:stamp,...old,ext,task_id:task.id,day:op.day,percent,seq:mark.s,at_ms:mark.t,
    device_id:mark.d,updated_at:stamp,deleted_at:null};
  // Rows written by older devices keep their older shape: the new columns appear only once a number, timer or ending is used.
  if(progressFields(op)||amount!==null||startedAt!==null||doneKind!==null||(old && 'amount' in old)){record.amount=amount;record.started_at=startedAt;record.done_kind=doneKind;}
  if(tombstone && !record.moved_unit && record.memo===null && record.do_time===null && record.done_subtask_ids===null)record.deleted_at=stamp;
  // The done mark names the last command that chose the ending; an ending the goal derived keeps it.
  const row=writesEnding?{...task,...done,deleted_at:null,delete_batch:null,seq:mark.s,updated_at:stamp,groups:setsEnding?{...task.groups,done:mark}:task.groups}
    :task.deleted_at?{...task,deleted_at:null,delete_batch:null,seq:mark.s,updated_at:stamp}:undefined;
  return {result:task.deleted_at?'revived':'applied',...(row?{row}:{}),record,progressEffect,...(laterRecords.length?{laterRecords}:{}),
    ...(op.undoOf?{undoneProgress:op.undoOf}:{})};
}

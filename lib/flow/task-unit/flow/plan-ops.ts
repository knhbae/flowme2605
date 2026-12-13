// "내 달력에 넣기" for a plan that is not published (11/23, 개발-C's authoring screen). The server's import.create needs a
// published version, so this builds the same placement as createImport (server/flow-import.ts) out of ordinary
// task/folder/repeat operations and sends them through the store like any other edit. No DB change.
// Differences from a published import: there is no import row, so the folder is an ordinary folder (no 기준일 바꾸기,
// 가져오기 취소 or 함께 밀기), and tasks carry no Flow origin.
import type {FlowDraft,TakeChoice} from './types';
import type {TuOp} from '../model/ops';
import type {TuFolder,TuTask} from '../model/types';
import type {TuRepeat,TuRepeatDraft} from '../model/stage3';
import {datelessMemo,flowTaskUnit,offsetDate,resolveFlowSelection,stepStart,weekSpan} from './projection';
import {addDays,isTuDate,startOfWeek,weekday} from '../compute/dates';
import {normalizedFolderTitle} from '../model/folders';
import {newFolderId,newOpId,newRepeatId,newTaskId} from '../model/ids';
import {nextOccurrence,occurrencesBetween} from '../repeat/engine';
import {movedSeries} from './moved-series';
import {isGoal} from '../model/goal';
import {EXTRA_KEYS,nextExtra,nextExtraTexts,nextGoal} from '../model/task-extra';
import {validDraft} from '../server/flow-wire';

/** keep (개발-C, 계획 시작을 이번 주로): steps that stay on the day the plan gives them even when it is already over — the
 * plan starts this Monday, so what falls between Monday and today stays there instead of moving to today (Codex 24e P2). */
export type PlanPut={draft:FlowDraft;choice:TakeChoice;folderName:string;today:string;keep?:readonly string[];editingPlan?:boolean};
/** firstOpId (개발-C): the command's first op, so the screen's 되돌리기 can undo exactly this put with store.undo({firstOpId})
 * — the folder, its tasks and its repeats (deleting the folder alone keeps the repeats). placed: the plan's items that went
 * in and show up — each top task, and each repeat with at least one day (the screen's "N개 넣었어요"). */
export type PlanPutResult={folderId:string;firstOpId:string;affected:number;placed:number;tasks:number;repeats:number;doneSkipped:number};
/** too-big: more than one command holds (flow/put-v14, Codex next1 r1 FIX 1); nothing is written. */
export type PlanPutReason='invalid'|'folder-name'|'empty'|'limit'|'too-big'|'supplies-too-long'|'series-off';
export class PlanPutError extends Error{constructor(readonly reason:PlanPutReason){super(reason);}}
type Current={folders:readonly TuFolder[];tasks:readonly TuTask[];repeats:readonly TuRepeat[]};
type Ids={folder:()=>string;task:()=>string;repeat:()=>string;op:()=>string};
const defaultIds:Ids={folder:newFolderId,task:newTaskId,repeat:newRepeatId,op:newOpId};
// Same keys as createImport: folders after the existing ones, steps in plan order.
const rank=(n:number)=>n.toString(36).padStart(8,'0');
/** The plan's "걸리는 시간: 30분" detail as the step description writes it (authoring/to-flow-draft: label: value, one line). */
const DURATION_LINE=/^걸리는 시간:[ \t]*\S.*$/gm;
/**
 * 기록 종류 v3 (Codex 24g P2): a step's 걸리는 시간 ("30분"), or null. A task keeps it in own_values.duration; a repeat has
 * no such field and keeps the line in its memo, where the record sheet can read it the same way (first such line).
 */
export function stepDuration(description:string|null|undefined):string|null{
  const m=/^걸리는 시간:[ \t]*(\S.*?)[ \t]*$/m.exec(description??'');
  return m?m[1]:null;
}
/**
 * flow-a1 #5: the plan's "준비물: 배번, 시계, 젤 2개" goes into the task's or repeat's own 준비물 (own_values.supplies) and
 * leaves the memo, so Flow 보내기 sends it by default (a memo goes only when asked).
 * An oversized list stays intact in an existing draft's memo. A plan being edited can be corrected before the put.
 */
const SUPPLIES_LINE=/^준비물:[ \t]*(\S.*?)[ \t]*$/gm;
export function stepSupplies(description:string|null|undefined,editingPlan=false):string|null{
  const value=Array.from((description??'').matchAll(SUPPLIES_LINE),match=>match[1]).join(', ');
  if([...value].length<=EXTRA_KEYS.supplies.max)return value||null;
  if(editingPlan)throw new PlanPutError('supplies-too-long');
  return null;
}
const withoutLine=(words:string,line:RegExp)=>words.replace(line,'').replace(/^\n+|\n+$/g,'').replace(/\n{2,}/g,'\n');
export function stepMemo(words:string,duration:string|null):string{
  return duration?withoutLine(words,DURATION_LINE):words;
}

// movedSeries lives in ./moved-series (shared with 가져오기, server/flow-import.ts); re-exported here for the authoring
// screen and its tests. authoring/to-flow-draft.ts movedRepeat mirrors it for the sheet (authoring/preview/past-repeat.test.ts).
export {movedSeries};

/**
 * flow-a1 #3: an every-N-weeks or every-N-months rule holds the day it starts on (its one weekday, its day of the month; the
 * engine counts from the start), so it is fitted to the day the series starts here.
 */
function fitRule(rule:TuRepeatDraft['rule'],start:string):TuRepeatDraft['rule']{
  if(!rule.interval)return rule;
  if(rule.freq==='weekly')return {...rule,weekdays:[weekday(start)]};
  if(rule.freq==='monthly')return {...rule,month_day:Number(start.slice(8,10))};
  return rule;
}

/** The operations for one plan, checked the way createImport checks an import (same folder-name, empty and size rules). */
export function planPutOps(current:Current,r:PlanPut,at=Date.now(),ids:Ids=defaultIds):{ops:TuOp[]}&PlanPutResult{
  const name=r.folderName.trim();
  // flow-a1 #3: the plan's own rules may say "정해진 날부터" (from: 'plan'), which the store takes; a Flow link still may not.
  if(!validDraft(r.draft,true)||!isTuDate(r.today)||!name||name.length>100||/[\r\n]/.test(name)||(r.choice.anchor!==null&&!isTuDate(r.choice.anchor))
    ||!Array.isArray(r.choice.selected)||!r.choice.selected.length||r.choice.selected.length>500)throw new PlanPutError('invalid');
  if(current.folders.some(f=>!f.deleted_at&&!f.parent_id&&normalizedFolderTitle(f.title)===normalizedFolderTitle(name)))throw new PlanPutError('folder-name');
  if(current.folders.length>=1000)throw new PlanPutError('limit');
  const selected=resolveFlowSelection(r.draft,r.choice,r.today,{followDates:false});
  if(!selected.steps.length)throw new PlanPutError('empty');
  const head=(id:string)=>({id,opId:ids.op(),at});
  const folderId=ids.folder();
  const ops:TuOp[]=[{...head(folderId),kind:'folder.put',row:{title:name,sort_key:rank(current.folders.length)}}];
  let tasks=0,repeats=0,doneSkipped=0,placed=0;
  const keep=new Set(Array.isArray(r.keep)?r.keep.filter(id=>typeof id==='string'):[]);
  // 했어요 on a past step: done on its own day, done_on = the date it is stored on (server/flow-import, Codex int-v14 r2 FIX 2).
  const done=(id:string,on:string|null)=>ops.push({...head(id),kind:'task.set',group:'done',base:0,value:{status:'done',percent:100,done_on:on??r.today}});
  for(const [index,picked] of selected.steps.entries()){
    const {step,done:isDone}=picked;
    let {date,dueDate,wasPast}=picked;
    if(wasPast&&!isDone&&keep.has(step.id)&&r.choice.anchor){date=stepStart(step,r.choice.anchor)??date;wasPast=false;}
    // A step moved to a later day keeps no due date before that day (Codex 24e P1: do 12/16, due 12/15).
    if(wasPast&&date&&dueDate&&dueDate<date)dueDate=date;
    // flow-a1 #3: a repeat with no date (a 순서만 plan's "2주마다") starts today, with no end unless it has a count.
    const undated=!!step.repeat&&step.when.unit==='none'&&!date;
    if(step.repeat&&(undated||date&&r.choice.anchor)){
      const rule=step.repeat,anchor=undated?null:r.choice.anchor,weeks=anchor?weekSpan(step,anchor):null;
      let start=date??r.today,end=!anchor||rule.untilOffset===null||weeks?null:offsetDate(anchor,rule.untilOffset);
      // 12/1 flow-dates r5: a "매주 안에" span runs in as many weeks as it holds from this anchor (flow-import series).
      if(weeks){if(wasPast&&!isDone)start=startOfWeek(start);}
      else if(wasPast&&!isDone&&anchor){
        const cap=r.draft.anchor==='last'?(end!==null&&end>anchor?end:anchor):null;
        ({start,end}=movedSeries(rule.rule,stepStart(step,anchor)??start,end,start,cap));
      }
      const supplies=stepSupplies(step.description,r.editingPlan);
      const words=supplies?withoutLine(step.description,SUPPLIES_LINE):step.description;
      const row:TuRepeatDraft={title:step.title,memo:words||null,folder_id:folderId,time:step.time,
        checklist:step.subchecks.map(c=>({id:c.id,title:c.title})),rule:fitRule(rule.rule,start),start_date:start,
        ends:weeks?{kind:'count',count:Math.max(1,weeks.length)}:end?{kind:'until',date:end}:rule.count?{kind:'count',count:rule.count}:{kind:'none'},
        ...(step.goal&&isGoal(step.goal)?{goal:{target:step.goal.target,unit:step.goal.unit}}:{}),
        ...(supplies?{own_values:nextExtraTexts(null,'supplies',supplies)}:{})};
      const id=ids.repeat();ops.push({...head(id),kind:'repeat.put',row});repeats++;
      const schedule={rule:row.rule,start_date:start,ends:row.ends,stopped_on:null,deleted_at:null};
      if(nextOccurrence(schedule,start)!==null)placed++;
      if(isDone){
        // 했어요: the first day is done, for every rule (an every-N-days series included). The store refuses a done mark on
        // a day the rule does not schedule; such a day is left open instead (doneSkipped).
        if(occurrencesBetween(schedule,start,start).length)ops.push({...head(id),kind:'occ.put',day:start,base:0,value:{status:'done',percent:100,done_on:start,title_snapshot:step.title}});
        else doneSkipped++;
      }
      continue;
    }
    const unit=date?(wasPast&&!isDone?'day':flowTaskUnit(step.when.unit)):'none',rootId=ids.task();
    // 기록 종류 v3 (Codex 24g P2): a "걸리는 시간:" line becomes the task's own 걸리는 시간 (the record sheet's helper timer)
    // and leaves the memo; a repeat has no such field, so it keeps the line in its memo (stepDuration reads it back).
    // 12/1 r6: a series with no day in its span goes in as a task with no date (projection emptySeries); its time joins the note.
    const words=step.repeat&&!date?datelessMemo(step):step.description;
    const duration=stepDuration(words),supplies=stepSupplies(words,r.editingPlan);
    let memo=stepMemo(words,duration);
    if(supplies)memo=withoutLine(memo,SUPPLIES_LINE);
    ops.push({...head(rootId),kind:'task.put',row:{title:step.title,memo:memo||null,folder_id:folderId,parent_id:null,
      do_unit:unit,do_date:date,do_time:unit==='day'?step.time:null,due_date:dueDate,sort_key:rank(index)}});tasks++;placed++;
    // 기록 종류 v3: the step's goal (and 걸리는 시간) in the new task's own_values (task-extra), as the edit sheet would set them.
    let own=step.goal&&isGoal(step.goal)?nextGoal(null,step.goal):null;
    if(duration)own=nextExtra(own,'duration',duration);
    if(supplies)own=nextExtra(own,'supplies',supplies);
    if(own)ops.push({...head(rootId),kind:'task.set',group:'extra',base:0,value:{own_values:own}});
    if(isDone)done(rootId,date);
    for(const [n,child] of step.subchecks.entries()){
      const childId=ids.task();
      ops.push({...head(childId),kind:'task.put',row:{title:child.title,memo:null,folder_id:null,parent_id:rootId,do_unit:'none',do_date:null,
        do_time:null,due_date:null,sort_key:rank(n)}});tasks++;
      if(isDone)done(childId,date);
    }
  }
  if(current.tasks.length+tasks>50000||current.repeats.length+repeats>5000)throw new PlanPutError('limit');
  return {ops,folderId,firstOpId:ops[0].opId,affected:selected.steps.length,placed,tasks,repeats,doneSkipped};
}

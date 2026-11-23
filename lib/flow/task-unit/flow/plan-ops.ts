// "내 달력에 넣기" for a plan that is not published (11/23, 개발-C's authoring screen). The server's import.create needs a
// published version, so this builds the same placement as createImport (server/flow-import.ts) out of ordinary
// task/folder/repeat operations and sends them through the store like any other edit. No DB change.
// Differences from a published import: there is no import row, so the folder is an ordinary folder (no 기준일 바꾸기,
// 가져오기 취소 or 함께 밀기), and tasks carry no Flow origin.
import type {FlowDraft,TakeChoice} from './types';
import type {TuOp} from '../model/ops';
import type {TuFolder,TuTask} from '../model/types';
import type {TuRepeat,TuRepeatDraft,TuRepeatRule} from '../model/stage3';
import {resolveFlowSelection,stepDate} from './projection';
import {addDays,daysBetween,isTuDate,startOfWeek} from '../compute/dates';
import {normalizedFolderTitle} from '../model/folders';
import {newFolderId,newOpId,newRepeatId,newTaskId} from '../model/ids';
import {nextOccurrence,occurrencesBetween} from '../repeat/engine';
import {validDraft} from '../server/flow-wire';

export type PlanPut={draft:FlowDraft;choice:TakeChoice;folderName:string;today:string};
/** firstOpId (개발-C): the command's first op, so the screen's 되돌리기 can undo exactly this put with store.undo({firstOpId})
 * — the folder, its tasks and its repeats (deleting the folder alone keeps the repeats). placed: the plan's items that went
 * in and show up — each top task, and each repeat with at least one day (the screen's "N개 넣었어요"). */
export type PlanPutResult={folderId:string;firstOpId:string;affected:number;placed:number;tasks:number;repeats:number;doneSkipped:number};
export type PlanPutReason='invalid'|'folder-name'|'empty'|'limit';
export class PlanPutError extends Error{constructor(readonly reason:PlanPutReason){super(reason);}}
type Current={folders:readonly TuFolder[];tasks:readonly TuTask[];repeats:readonly TuRepeat[]};
type Ids={folder:()=>string;task:()=>string;repeat:()=>string;op:()=>string};
const defaultIds:Ids={folder:newFolderId,task:newTaskId,repeat:newRepeatId,op:newOpId};
// Same keys as createImport: folders after the existing ones, steps in plan order.
const rank=(n:number)=>n.toString(36).padStart(8,'0');

/**
 * A repeat whose first day is over, put on a later day by 오늘로 or 날짜 고르기 (Codex QA int-20261124b P1). It starts that
 * day — a "매주 안에" or "매달 안에" series in the week or month holding it — with its own rule, and keeps its length (6주
 * stays 6주). In a plan counted back from its date (cap) it does not run past that date, or past its own end when that was
 * later. It always keeps its first day on or after the picked one. authoring/to-flow-draft.ts movedRepeat mirrors this for
 * the sheet, which shows that first day; authoring/preview/past-repeat.test.ts checks the two agree.
 */
export function movedSeries(rule:TuRepeatRule,from:string,until:string|null,day:string,cap:string|null){
  const start=rule.period_only?(rule.freq==='monthly'?day.slice(0,8)+'01':startOfWeek(day)):day;
  let end=until===null?null:addDays(start,Math.max(0,daysBetween(from,until)));
  if(end!==null&&cap!==null&&end>cap)end=cap;
  const first=nextOccurrence({rule,start_date:start,ends:{kind:'none'},stopped_on:null,deleted_at:null},start);
  if(end!==null&&first!==null&&end<first)end=first;
  return {start,end,first};
}

/** The operations for one plan, checked the way createImport checks an import (same folder-name, empty and size rules). */
export function planPutOps(current:Current,r:PlanPut,at=Date.now(),ids:Ids=defaultIds):{ops:TuOp[]}&PlanPutResult{
  const name=r.folderName.trim();
  if(!validDraft(r.draft)||!isTuDate(r.today)||!name||name.length>100||/[\r\n]/.test(name)||(r.choice.anchor!==null&&!isTuDate(r.choice.anchor))
    ||!Array.isArray(r.choice.selected)||!r.choice.selected.length||r.choice.selected.length>500)throw new PlanPutError('invalid');
  if(current.folders.some(f=>!f.deleted_at&&!f.parent_id&&normalizedFolderTitle(f.title)===normalizedFolderTitle(name)))throw new PlanPutError('folder-name');
  if(current.folders.length>=1000)throw new PlanPutError('limit');
  const selected=resolveFlowSelection(r.draft,r.choice,r.today);
  if(!selected.steps.length)throw new PlanPutError('empty');
  const head=(id:string)=>({id,opId:ids.op(),at});
  const folderId=ids.folder();
  const ops:TuOp[]=[{...head(folderId),kind:'folder.put',row:{title:name,sort_key:rank(current.folders.length)}}];
  let tasks=0,repeats=0,doneSkipped=0,placed=0;
  const done=(id:string)=>ops.push({...head(id),kind:'task.set',group:'done',base:0,value:{status:'done',percent:100,done_on:r.today}});
  for(const [index,{step,date,done:isDone,dueDate,wasPast}] of selected.steps.entries()){
    if(step.repeat&&date&&r.choice.anchor){
      const rule=step.repeat,anchor=r.choice.anchor;
      let start=date,end=rule.untilOffset===null?null:addDays(anchor,rule.untilOffset);
      if(wasPast&&!isDone){
        const cap=r.draft.anchor==='last'?(end!==null&&end>anchor?end:anchor):null;
        ({start,end}=movedSeries(rule.rule,stepDate(step,anchor)??date,end,date,cap));
      }else if(end!==null&&end<start)end=start;
      const row:TuRepeatDraft={title:step.title,memo:step.description||null,folder_id:folderId,time:step.time,
        checklist:step.subchecks.map(c=>({id:c.id,title:c.title})),rule:rule.rule,start_date:start,
        ends:end?{kind:'until',date:end}:rule.count?{kind:'count',count:rule.count}:{kind:'none'}};
      const id=ids.repeat();ops.push({...head(id),kind:'repeat.put',row});repeats++;
      const schedule={rule:row.rule,start_date:start,ends:row.ends,stopped_on:null,deleted_at:null};
      if(nextOccurrence(schedule,start)!==null)placed++;
      if(isDone){
        // 했어요: the first day is done, for every rule (an every-N-days series included). The store refuses a done mark on
        // a day the rule does not schedule; such a day is left open instead (doneSkipped).
        if(occurrencesBetween(schedule,start,start).length)ops.push({...head(id),kind:'occ.put',day:start,base:0,value:{status:'done',percent:100,done_on:r.today,title_snapshot:step.title}});
        else doneSkipped++;
      }
      continue;
    }
    const unit=date?(wasPast&&!isDone?'day':step.when.unit):'none',rootId=ids.task();
    ops.push({...head(rootId),kind:'task.put',row:{title:step.title,memo:step.description||null,folder_id:folderId,parent_id:null,
      do_unit:unit,do_date:date,do_time:unit==='day'?step.time:null,due_date:dueDate,sort_key:rank(index)}});tasks++;placed++;
    if(isDone)done(rootId);
    for(const [n,child] of step.subchecks.entries()){
      const childId=ids.task();
      ops.push({...head(childId),kind:'task.put',row:{title:child.title,memo:null,folder_id:null,parent_id:rootId,do_unit:'none',do_date:null,
        do_time:null,due_date:null,sort_key:rank(n)}});tasks++;
      if(isDone)done(childId);
    }
  }
  if(current.tasks.length+tasks>50000||current.repeats.length+repeats>5000)throw new PlanPutError('limit');
  return {ops,folderId,firstOpId:ops[0].opId,affected:selected.steps.length,placed,tasks,repeats,doneSkipped};
}

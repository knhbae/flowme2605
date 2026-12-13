import {addDays,daysBetween,periodEnd} from '../../../../lib/flow/task-unit/compute/dates';
import {flowTaskUnit,shiftedPlacement,projectFlowSteps} from '../../../../lib/flow/task-unit/flow/projection';
import type {FlowImport} from '../../../../lib/flow/task-unit/flow/api';
import type {FlowStep} from '../../../../lib/flow/task-unit/flow/types';
import type {TuFolder,TuTask,TuRepeat,TuUnit} from '../../../../lib/flow/task-unit/model/types';
import {projectRepeats} from '../../../../lib/flow/task-unit/repeat/projection';
import {noCheck} from '../../../../lib/flow/task-unit/model/event-read';
import type {TuOccurrence} from '../../../../lib/flow/task-unit/model/types';

export function originalWhen(when:FlowStep['when']){
  if(when.unit==='none')return '날짜 없음';
  if(!when.offset)return when.unit==='day'||when.unit==='monthday'?'기준일':when.unit==='week'?'기준일이 든 주':'기준일이 든 달';
  const unit={day:'일',week:'주',month:'개월',monthday:'개월'}[when.unit];
  return Math.abs(when.offset)+unit+(when.offset<0?' 전':' 뒤');
}
export function pausedFolders(folders:readonly TuFolder[],imports:readonly FlowImport[]){
  const result=new Set(folders.filter(f=>!!f.ext?.flow_paused_at).map(f=>f.id));
  for(const item of imports)if(item.pausedAt&&!item.undone)result.add(item.folderId);
  return result;
}
export function visibleTasks(rows:readonly TuTask[],paused:ReadonlySet<string>){
  return paused.size?rows.filter(r=>r.status!=='open'||!r.folder_id||!paused.has(r.folder_id)):rows;
}
export function importLines(item:FlowImport,tasks:readonly TuTask[],repeats:readonly TuRepeat[]){
  const steps=new Map(item.flow.steps.map((step,order)=>[step.id,{step,order}]));
  const byTask=new Map(tasks.map(row=>[row.id,row])),byRepeat=new Map(repeats.map(row=>[row.id,row]));
  return item.items.flatMap(link=>{
    if(link.parentId)return [];
    const definition=steps.get(link.stepId);
    if(!definition)return [];
    const t=byTask.get(link.id),r=byRepeat.get(link.id);
    if(t&&!t.deleted_at&&!t.parent_id&&t.folder_id===item.folderId)return [{...definition,id:t.id,title:t.title,day:t.do_date,unit:t.do_unit,open:t.status==='open',manual:t.moved_by_hand,kind:link.kind,seq:t.seq,createdSeq:link.createdSeq}];
    if(r&&!r.deleted_at&&r.folder_id===item.folderId)return [{...definition,id:r.id,title:r.title,day:r.start_date,unit:flowTaskUnit(definition.step.when.unit),open:!r.stopped_on,manual:r.ext.moved_by_hand===true,kind:link.kind,seq:r.seq,createdSeq:link.createdSeq}];
    return [];
  });
}
type ImportLines=ReturnType<typeof importLines>;
export function anchorPreview(lines:ImportLines,anchor:string,today:string,resume:boolean,flow:FlowImport['flow']){
  const placed=projectFlowSteps(flow,anchor,today);
  return lines.filter(l=>l.open&&(resume||!l.manual)).map(line=>{
    const {date:next,past:clamped}=placed[line.order];
    return {...line,next:clamped?today:next,clamped};
  });
}
export function pushPreview(item:FlowImport,lines:ImportLines,id:string,day:string){
  const target=lines.find(l=>l.id===id);
  if(!target?.day||day<=target.day)return null;
  const delta=daysBetween(target.day,day);
  const later=lines.filter(l=>l.open&&l.day&&l.order>target.order);
  if(!later.some(l=>l.day!<=day))return null;
  const shifted=later.map(l=>{
    const {date:next,clamped}=shiftedPlacement(l.unit,l.day!,delta,item.flow.anchor==='last'?item.anchor:null);
    return {...l,next,clamped};
  });
  return {delta,shifted};
}
/** late (12/1 flow-dates): an open step of that Flow whose day is already over — the one to do first; due: its 마감. */
export type NextFlow={id:string;folderId:string;folderTitle:string;title:string;day:string;unit:TuUnit;kind:'task'|'repeat';late?:true;due?:string|null};
export function upcomingFlows(folders:readonly TuFolder[],tasks:readonly TuTask[],repeats:readonly TuRepeat[],occ:readonly TuOccurrence[],today:string,paused:ReadonlySet<string>){
  const last=addDays(today,3),byFolder=new Map(folders.filter(f=>!f.deleted_at&&!paused.has(f.id)&&!!f.source&&typeof f.source==='object'&&!Array.isArray(f.source)&&typeof f.source.import_id==='string').map(f=>[f.id,f.title]));
  if(!byFolder.size)return [];
  const active=new Set<string>(),next=new Map<string,NextFlow>(),late=new Map<string,NextFlow>();
  function collect(folderId:string|null,id:string,title:string,date:string|null,unit:TuUnit,kind:NextFlow['kind'],due:string|null=null){
    const folderTitle=folderId&&byFolder.get(folderId);
    if(!folderId||!folderTitle||!date||date>last)return;
    if(date<=today){
      if((periodEnd(unit,date)??date)>=today)active.add(folderId);
      else{
        // 12/1 flow-dates (평가 B 3번): with two Flows fallen behind, each one's earliest open step already over is what to
        // do first in it, before anything coming up; a Flow with nothing coming up in three days still shows.
        const old=late.get(folderId);
        if(!old||date<old.day)late.set(folderId,{id,folderId,title,folderTitle,day:date,unit,kind,late:true,due});
      }
      return;
    }
    const old=next.get(folderId);
    if(!old||date<old.day)next.set(folderId,{id,folderId,title,folderTitle,day:date,unit,kind});
  }
  // An 이정표 / 기준 날 (or 일정) has no check and is never late (noCheck, as overdueList): once its day is over it is no
  // hint at all (Codex sim-loopa 12/11 P0 2: a finished Flow showed '밀린 일: 12월 11일 금 첫날').
  const pastNoCheck=(row:TuTask)=>noCheck(row)&&!!row.do_date&&(periodEnd(row.do_unit,row.do_date)??row.do_date)<today;
  for(const row of tasks)if(!row.deleted_at&&!row.parent_id&&row.status==='open'&&!pastNoCheck(row))collect(row.folder_id,row.id,row.title,row.do_date,row.do_unit,'task',row.due_date);
  const eligible=repeats.filter(r=>r.folder_id&&byFolder.has(r.folder_id));
  for(const row of projectRepeats(eligible,occ,today,last,today))if(row.status==='open')collect(row.repeat.folder_id,row.repeat.id,row.title,row.day,row.unit,'repeat');
  return [...byFolder.keys()].flatMap(id=>{const row=late.get(id)??next.get(id);return row?[row]:[];}).filter(row=>!active.has(row.folderId)).sort((a,b)=>a.day.localeCompare(b.day)||a.folderTitle.localeCompare(b.folderTitle,'ko'));
}


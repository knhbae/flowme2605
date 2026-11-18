import {addDays,daysBetween,periodEnd} from '../../../../lib/flow/task-unit/compute/dates';
import {stepDate} from '../../../../lib/flow/task-unit/flow/projection';
import type {FlowImport} from '../../../../lib/flow/task-unit/flow/api';
import type {FlowStep} from '../../../../lib/flow/task-unit/flow/types';
import type {TuFolder,TuTask,TuRepeat,TuUnit} from '../../../../lib/flow/task-unit/model/types';
import {projectRepeats} from '../../../../lib/flow/task-unit/repeat/projection';
import type {TuOccurrence} from '../../../../lib/flow/task-unit/model/types';

export function originalWhen(when:FlowStep['when']){
  if(when.unit==='none')return '날짜 없음';
  if(!when.offset)return when.unit==='day'?'기준일':when.unit==='week'?'기준일이 든 주':'기준일이 든 달';
  const unit={day:'일',week:'주',month:'개월'}[when.unit];
  return Math.abs(when.offset)+unit+(when.offset<0?' 전':' 뒤');
}
export function pausedFolders(folders:readonly TuFolder[],imports:readonly FlowImport[]){
  const result=new Set(folders.filter(f=>!!f.ext.flow_paused_at).map(f=>f.id));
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
    if(t&&!t.deleted_at&&!t.parent_id&&t.folder_id===item.folderId)return [{...definition,id:t.id,title:t.title,day:t.do_date,open:t.status==='open',manual:t.moved_by_hand,kind:link.kind,seq:t.seq,createdSeq:link.createdSeq}];
    if(r&&!r.deleted_at&&r.folder_id===item.folderId)return [{...definition,id:r.id,title:r.title,day:r.start_date,open:!r.stopped_on,manual:r.ext.moved_by_hand===true,kind:link.kind,seq:r.seq,createdSeq:link.createdSeq}];
    return [];
  });
}
type ImportLines=ReturnType<typeof importLines>;
export function anchorPreview(lines:ImportLines,anchor:string,today:string,resume:boolean){
  return lines.filter(l=>l.open&&(resume||!l.manual)).map(line=>{
    const next=stepDate(line.step,anchor);
    const clamped=!!next && next<today;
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
    const next=addDays(l.day!,delta);
    return {...l,next:item.flow.anchor==='last'&&item.anchor&&next>item.anchor?item.anchor:next,clamped:!!(item.flow.anchor==='last'&&item.anchor&&next>item.anchor)};
  });
  return {delta,shifted};
}
export type NextFlow={id:string;folderId:string;folderTitle:string;title:string;day:string;unit:TuUnit;kind:'task'|'repeat'};
export function upcomingFlows(folders:readonly TuFolder[],tasks:readonly TuTask[],repeats:readonly TuRepeat[],occ:readonly TuOccurrence[],today:string,paused:ReadonlySet<string>){
  const last=addDays(today,3),byFolder=new Map(folders.filter(f=>!f.deleted_at&&!paused.has(f.id)&&!!f.source&&typeof f.source==='object'&&!Array.isArray(f.source)&&typeof f.source.import_id==='string').map(f=>[f.id,f.title]));
  if(!byFolder.size)return [];
  const active=new Set<string>(),next=new Map<string,NextFlow>();
  function collect(folderId:string|null,id:string,title:string,date:string|null,unit:TuUnit,kind:NextFlow['kind']){
    const folderTitle=folderId&&byFolder.get(folderId);
    if(!folderId||!folderTitle||!date||date>last)return;
    if(date<=today){if((periodEnd(unit,date)??date)>=today)active.add(folderId);return;}
    const old=next.get(folderId);
    if(!old||date<old.day)next.set(folderId,{id,folderId,title,folderTitle,day:date,unit,kind});
  }
  for(const row of tasks)if(!row.deleted_at&&!row.parent_id&&row.status==='open')collect(row.folder_id,row.id,row.title,row.do_date,row.do_unit,'task');
  const eligible=repeats.filter(r=>r.folder_id&&byFolder.has(r.folder_id));
  for(const row of projectRepeats(eligible,occ,today,last,today))if(row.status==='open')collect(row.repeat.folder_id,row.repeat.id,row.title,row.day,row.unit,'repeat');
  return [...next.values()].filter(row=>!active.has(row.folderId)).sort((a,b)=>a.day.localeCompare(b.day)||a.folderTitle.localeCompare(b.folderTitle,'ko'));
}


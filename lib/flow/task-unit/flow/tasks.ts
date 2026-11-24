import {daysBetween,isTuDate,startOfWeek} from '../compute/dates';
import {compareOrder} from '../model/sort-key';
import type {TuRepeat,TuRows,TuTask} from '../model/types';
import {isMigratedRepeatSource} from '../repeat/source';
import type {FlowDraft,FlowStep} from './types';
import {readGoal} from '../model/task-extra';
import type {TuGoal} from '../model/goal';

type Item={goal:TuGoal|null;title:string;unit:FlowStep['when']['unit'];day:string|null;time:string|null;due:string|null;
  checks:string[];repeat:TuRepeat|null};

function relative(unit:Item['unit'],base:string|null,day:string|null):FlowStep['when']{
  if(!base||!day||unit==='none')return {unit:'none',offset:0};
  if(unit==='month')return {unit,offset:(Number(day.slice(0,4))-Number(base.slice(0,4)))*12+Number(day.slice(5,7))-Number(base.slice(5,7))};
  const offset=unit==='week'?daysBetween(startOfWeek(base),startOfWeek(day))/7:daysBetween(base,day);
  return {unit,offset};
}

/** Only explicitly shareable fields cross the authoring boundary. New step ids have no private row id. */
export function folderDraft(rows:TuRows,folderId:string,anchor:'first'|'last'):FlowDraft{
  const folder=rows.folders.find(f=>f.id===folderId&&!f.deleted_at);
  if(!folder)throw RangeError('unknown folder');
  const tasks=rows.tasks.filter(t=>!t.deleted_at&&!isMigratedRepeatSource(t)).sort(compareOrder);
  const children=new Map<string,TuTask[]>();
  for(const t of tasks){
    if(!t.parent_id)continue;
    const group=children.get(t.parent_id);
    if(group)group.push(t);else children.set(t.parent_id,[t]);
  }
  const visited=new Set<string>();
  function collectChecks(id:string,result:string[]){
    for(const child of children.get(id)??[]){
      if(visited.has(child.id))throw RangeError('cyclic task tree');
      visited.add(child.id);result.push(child.title);collectChecks(child.id,result);
    }
  }
  const items:Item[]=[];
  for(const t of tasks){
    if(t.parent_id||t.folder_id!==folderId)continue;
    visited.add(t.id);const checks:string[]=[];collectChecks(t.id,checks);
    const unit=t.do_unit==='year'?'none':t.do_unit;
    items.push({title:t.title,unit,day:unit==='none'?null:t.do_date,time:t.do_time?.slice(0,5)??null,
      due:t.due_date,checks,repeat:null,goal:readGoal(t.own_values)});
  }
  for(const r of (rows.repeats??[]).filter(r=>r.folder_id===folderId&&!r.deleted_at&&!r.stopped_on).sort((a,b)=>a.start_date.localeCompare(b.start_date)||a.id.localeCompare(b.id))){
    items.push({title:r.title,unit:'day',day:r.start_date,time:r.time?.slice(0,5)??null,due:null,checks:r.checklist.map(c=>c.title),repeat:r,goal:r.goal??null});
  }
  let days=items.map(i=>i.day).filter(isTuDate).sort();
  if(!days.length)days=items.map(i=>i.due).filter(isTuDate).sort();
  const base=(anchor==='first'?days[0]:days.at(-1))??null;
  const steps=items.map((item,index):FlowStep=>{
    const r=item.repeat;
    return {id:'step-'+(index+1),title:item.title,description:'',completion:'',sourceUrl:'',caution:'',
      when:relative(item.unit,base,item.day),time:item.time,dueOffset:item.due&&base?daysBetween(base,item.due):null,
      subchecks:item.checks.map((title,i)=>({id:'check-'+(index+1)+'-'+(i+1),title})),
      repeat:r?{rule:structuredClone(r.rule),untilOffset:r.ends.kind==='until'&&base?daysBetween(base,r.ends.date):null,
        count:r.ends.kind==='count'?r.ends.count:null}:null,...(item.goal?{goal:item.goal}:{})};
  });
  return {title:folder.title,summary:'',authorLabel:'',source:{kind:'mine',label:'',url:''},anchor,steps};
}

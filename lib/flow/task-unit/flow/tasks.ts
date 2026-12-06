import {daysBetween,isTuDate,startOfWeek} from '../compute/dates';
import {compareOrder} from '../model/sort-key';
import type {TuRepeat,TuRows,TuTask} from '../model/types';
import {isMigratedRepeatSource} from '../repeat/source';
import type {FlowDraft,FlowStep} from './types';
import type {FlowImport} from './api';
import {planAnchorName} from './plan-anchor-name';
import {flowTaskUnit,offsetDate,stepDate,weekSpan} from './projection';
import {readGoal} from '../model/task-extra';
import type {TuGoal} from '../model/goal';

type Item={id:string;goal:TuGoal|null;title:string;unit:FlowStep['when']['unit'];day:string|null;time:string|null;due:string|null;
  checks:string[];repeat:TuRepeat|null};

/** The words a step carries besides its title and dates (shareable: they come from a Flow or a plan's own text). */
export type StepWords=Pick<FlowStep,'description'|'completion'|'sourceUrl'|'caution'>;
/** A step as it went into a folder: its words and its timing (its due and last repeat day too, when known). */
export type OriginStep=StepWords&Pick<FlowStep,'when'>&{dueOffset?:FlowStep['dueOffset'];repeat?:{untilOffset:FlowStep['dueOffset']}|null;
  /** flow-a1 (12/7): words of a plan's step that go out with it by default (authoring/to-flow-draft PlanImport.shared). */
  shared?:string};
/**
 * 12/1 flow-dates: where a folder came from, so 'Flow로 만들기' keeps what it counted from. anchor and date: the Flow's or
 * the plan's own (대회 날 · 생일 · 이사 날), not the folder's first or last task. steps: by task or repeat id, the step it was
 * made from (a Flow taken into the folder); byTitle: by top title, in plan order, the steps of a plan put in from 계획
 * 만들기 on this device (authoring/plan-source planOrigin; the k-th task of a title is the k-th step of it). Their
 * words (설명, 주의, 완료 기준, 출처) go into the draft; a task's own memo never does (it is private).
 */
export type FolderOrigin={anchor:'first'|'last';date:string|null;label?:string|null;steps?:ReadonlyMap<string,OriginStep>;byTitle?:ReadonlyMap<string,readonly OriginStep[]>;
  /** flow-a1 #2 (12/7): put in from a 매년 달력 plan: its days are calendar days, never counted from one date. */
  calendar?:boolean};

/** The Flow a folder was taken from (not undone): its anchor, date and the step behind each task and repeat. */
export function importOrigin(imports:readonly FlowImport[],folderId:string):FolderOrigin|null{
  const item=imports.find(i=>i.folderId===folderId&&!i.undone);
  if(!item)return null;
  const byStep=new Map(item.flow.steps.map(step=>[step.id,step]));
  const steps=new Map<string,OriginStep>();
  for(const link of item.items){const step=byStep.get(link.stepId);if(step&&!link.parentId)steps.set(link.id,step);}
  const label=planAnchorName(item.flow.planText);
  return {anchor:item.flow.anchor,date:item.anchor,...(label?{label}:{}),steps};
}

function relative(unit:Item['unit'],base:string|null,day:string|null):FlowStep['when']{
  if(!base||!day||unit==='none')return {unit:'none',offset:0};
  if(unit==='month')return {unit,offset:(Number(day.slice(0,4))-Number(base.slice(0,4)))*12+Number(day.slice(5,7))-Number(base.slice(5,7))};
  const offset=unit==='week'?daysBetween(startOfWeek(base),startOfWeek(day))/7:daysBetween(base,day);
  return {unit,offset};
}

/**
 * Only explicitly shareable fields cross the authoring boundary. New step ids have no private row id. With an origin
 * (12/1 flow-dates) the dates count from its anchor and date, a task still on the day its step gives keeps that step's
 * timing (생후 2개월 stays 2 months, not 61 days), and the step's words come along; without one, from the first or last
 * dated item as `anchor` says.
 */
export function folderDraft(rows:TuRows,folderId:string,anchor:'first'|'last',origin:FolderOrigin|null=null):FlowDraft{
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
    items.push({id:t.id,title:t.title,unit,day:unit==='none'?null:t.do_date,time:t.do_time?.slice(0,5)??null,
      due:t.due_date,checks,repeat:null,goal:readGoal(t.own_values)});
  }
  for(const r of (rows.repeats??[]).filter(r=>r.folder_id===folderId&&!r.deleted_at&&!r.stopped_on).sort((a,b)=>a.start_date.localeCompare(b.start_date)||a.id.localeCompare(b.id))){
    // 12/1 flow-dates (Codex review P2): a "매주 안에" / "매달 안에" series stays a week or month step (6주 달리기's 1~2주차
    // is the week of 11/30, not the day 11/30, which is over by 12/1 and lands on the next phase's week when moved).
    const unit=r.rule.period_only?(r.rule.freq==='monthly'?'month':'week'):'day';
    items.push({id:r.id,title:r.title,unit,day:r.start_date,time:r.time?.slice(0,5)??null,due:null,checks:r.checklist.map(c=>c.title),repeat:r,goal:r.goal??null});
  }
  let days=items.map(i=>i.day).filter(isTuDate).sort();
  if(!days.length)days=items.map(i=>i.due).filter(isTuDate).sort();
  const kind=origin?.anchor??anchor;
  const base=(origin?.date&&isTuDate(origin.date)?origin.date:kind==='first'?days[0]:days.at(-1))??null;
  const seen=new Map<string,number>();
  const steps=items.map((item,index):FlowStep=>{
    const r=item.repeat,nth=seen.get(item.title)??0;
    seen.set(item.title,nth+1);
    const from=origin?.steps?.get(item.id)??origin?.byTitle?.get(item.title)?.[nth];
    const words:StepWords=from??{description:'',completion:'',sourceUrl:'',caution:''};
    let when=relative(item.unit,base,item.day);
    // A task still where its step put it keeps the step's own timing (a 'monthday' step, a week or a month).
    if(from&&base&&from.when.unit!=='none'&&(r||flowTaskUnit(from.when.unit)===item.unit)&&stepDate({when:from.when},base)===item.day)when={...from.when};
    // 12/1 r5: a "매주 안에" series still in the weeks its step's span gives from here keeps that span (not a count).
    const fromSpan=r&&base&&r.ends.kind==='count'&&from&&from.repeat?.untilOffset!=null?{when:from.when,repeat:{rule:r.rule,untilOffset:from.repeat.untilOffset,count:null}}:null;
    const weeks=fromSpan?weekSpan(fromSpan,base):null;
    const keepSpan=!!fromSpan&&!!weeks?.length&&weeks[0]===item.day&&r?.ends.kind==='count'&&weeks.length===r.ends.count;
    if(keepSpan)when={...fromSpan.when};
    // A due or last repeat day still where the step put it keeps the step's own count (months, 12/1 Codex r3).
    let dueOffset:FlowStep['dueOffset']=item.due&&base?daysBetween(base,item.due):null;
    if(from?.dueOffset!=null&&base&&offsetDate(base,from.dueOffset)===item.due)dueOffset=from.dueOffset;
    const fromUntil=from?.repeat?.untilOffset;
    const until=keepSpan?fromSpan.repeat.untilOffset:r&&r.ends.kind==='until'&&base?(fromUntil!=null&&offsetDate(base,fromUntil)===r.ends.date?fromUntil:daysBetween(base,r.ends.date)):null;
    return {id:'step-'+(index+1),title:item.title,description:words.description,completion:words.completion,sourceUrl:words.sourceUrl,caution:words.caution,
      when,time:item.unit==='day'?item.time:null,dueOffset,
      subchecks:item.checks.map((title,i)=>({id:'check-'+(index+1)+'-'+(i+1),title})),
      repeat:r?{rule:structuredClone(r.rule),untilOffset:until,
        count:r.ends.kind==='count'&&!keepSpan?r.ends.count:null}:null,...(item.goal?{goal:item.goal}:{})};
  });
  // A Flow published before 12/1 with every step on or after its date (생일) was saved as counted back; its folder's draft
  // counts forward (authoring/to-flow-draft countsForward).
  const dated=steps.filter(st=>st.when.unit!=='none');
  const forward=!!origin&&dated.some(st=>st.when.offset>0)&&dated.every(st=>st.when.offset>=0);
  return {title:folder.title,summary:'',authorLabel:'',source:{kind:'mine',label:'',url:''},anchor:forward?'first':kind,steps};
}

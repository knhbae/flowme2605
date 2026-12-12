import {randomUUID} from 'node:crypto';
import type {FlowItem,FlowWrite} from '../flow/api';
import type {FlowPublic,FlowPublicV14,FlowStep,TakeChoice,TakeChoiceV14} from '../flow/types';
import {takeOwnValues,takeSeriesDraft as seriesDraftOf,takeV14,TakeV14Error,type TakeV14} from '../flow/take-v14';
import {datelessMemo,flowTaskUnit,offsetDate,resolveFlowSelection,shiftedPlacement,stepDate,stepPlacement,stepDue,stepStart,weekSpan} from '../flow/projection';
import {placeFollowDates} from '../flow/follow-dates';
import {movedSeries} from '../flow/moved-series';
import {addDays,daysBetween,isTuDate,startOfWeek} from '../compute/dates';
import {decide} from '../model/conflict';
import {normalizedFolderTitle} from '../model/folders';
import type {TuRepeatRule} from '../model/stage3';
import {REPEAT_EXTRAS_WRITE} from '../model/task-extra';
import type {TuFolder,TuRepeat,TuTask} from '../model/types';
import {SERIES_LIMIT} from '../model/anchor-series';
import {activeRuleCount} from '../model/anchor-series-ops';
import {holdsRecord,seoulDay,stopFrom,taskTree,type RecordTarget} from '../repeat/stop-day';
import {FlowError,demand,importCopy,importPlacedV14,type ImportRow,type Snapshot,type Plan} from './flow-state';
import {unseenRecord} from './unseen-record';
import {baseDayExt,baseDayWrite,isEventStored} from '../model/event-read';

/** FLOW-A2-SPEC 2-1 규칙 12 (r3 rule 7, Codex r2 #17): the account's active rules once the plan is written, counted as the
 *  series op and the SQL count them (deleted rows left out); past SERIES_LIMIT the import or restore is refused. */
function overLimit(s:Snapshot,p:Plan){
  const after=<T extends {id:string}>(a:readonly T[],b:readonly T[]|undefined)=>[...new Map([...a,...(b??[])].map(x=>[x.id,x])).values()];
  return activeRuleCount(after(s.repeats,p.rows.repeats),after(s.anchorSeries??[],p.rows.anchorSeries))>SERIES_LIMIT;
}

type Take={choice:TakeChoice;folderName:string;today:string};
const rank=(n:number)=>n.toString(36).padStart(8,'0');
const mark=(seq:number,stamp:string)=>({s:seq,d:'flow',t:Date.parse(stamp)});
/** A date counted back from (정해진 날) caps a moved series there, or at its own end when that was later. */
const capOf=(flow:FlowPublic,anchor:string|null,end:string|null)=>flow.anchor==='last'&&anchor?(end!==null&&end>anchor?end:anchor):null;
/**
 * The days of a repeat step placed on `date` from `anchor`. One whose first day is over and goes to a later day (오늘로,
 * 날짜 고르기, a date change) keeps its rule and length from there and always has a day (movedSeries, as 계획 만들기
 * does, 11/24). Before, its end was cut to that day: one day, and none when the rule skipped it.
 */
function series(flow:FlowPublic,step:FlowStep,rule:TuRepeatRule,anchor:string,date:string,moved:boolean){
  const r=step.repeat!,weeks=weekSpan(step,anchor);
  // 12/1 flow-dates r5: a "매주 안에" span runs in as many weeks as it holds from this anchor, moved or not.
  if(weeks)return {start:moved?startOfWeek(date):date,ends:{kind:'count',count:Math.max(1,weeks.length)} as const};
  let start=date,end=r.untilOffset===null?null:offsetDate(anchor,r.untilOffset);
  // 12/1 r6: an end before the start is not stretched to it; such a series is never made (projection emptySeries).
  if(moved)({start,end}=movedSeries(rule,stepStart(step,anchor)??date,end,date,capOf(flow,anchor,end)));
  return {start,ends:end?{kind:'until',date:end} as const:r.count?{kind:'count',count:r.count} as const:{kind:'none'} as const};
}
function repeatRow(p:Plan,flow:FlowPublic,step:FlowStep,folderId:string,anchor:string,date:string,moved:boolean,origin:TuTask['origin'],stamp:string,writeExtras=REPEAT_EXTRAS_WRITE):TuRepeat{
  const rule=step.repeat!,{start,ends}=series(flow,step,rule.rule,anchor,date,moved);
  const seq=++p.to;
  return {id:'repeat-'+randomUUID(),folder_id:folderId,title:step.title,memo:step.description||null,time:step.time,checklist:step.subchecks,rule:rule.rule,start_date:start,
    ends,stopped_on:null,prev_repeat_id:null,notify_off:false,...(step.goal?{goal:{target:step.goal.target,unit:step.goal.unit}}:{}),...(writeExtras?{own_values:{}}:{}),
    origin,ext:{},groups:{definition:mark(seq,stamp)},seq,created_at:stamp,updated_at:stamp,deleted_at:null,delete_batch:null};
}
// 지난 일로 접어 둬요 (Codex int-v14 r2 FIX 2), one rule for every past step taken as done (import.create, import.anchor, a
// task or a repeat's round): it is done on its own day, so done_on is the date it is stored on (do_date; a week or month
// step's stored date), not the day of the import.
/** series: the series gate is open (server/read-gate seriesWriteOpen): a v1.4 repeat counted from a named 이정표 is kept as a
 *  series (take-v14 TakeV14Series), as flow/put-v14 does. */
export function createImport(s:Snapshot,p:Plan,flow:FlowPublic,r:Take,stamp:string,writeExtras=REPEAT_EXTRAS_WRITE,series=false){
  const name=r.folderName.trim();
  demand(!s.folders.some(f=>!f.deleted_at&&!f.parent_id&&normalizedFolderTitle(f.title)===normalizedFolderTitle(name)),'folder-name');
  demand(s.folders.length<1000,'limit');
  // Flow 보내기 F3: a Flow with 이정표, 묶음, calendar days or a repeat with no day is placed by the v1.4 rules.
  if(importPlacedV14(flow)){createImportV14(s,p,flow as unknown as FlowPublicV14,r,stamp,writeExtras,series);return;}
  const selected=resolveFlowSelection(flow,r.choice,r.today);
  demand(selected.steps.length,'empty');
  const id='import-'+randomUUID(),folderId='folder-'+randomUUID();
  const folder:TuFolder={id:folderId,title:name,sort_key:rank(s.folders.length),parent_id:null,color:null,icon:null,end_date:null,pinned:false,closed_on:null,
    source:{import_id:id,flow_id:flow.flowId,version_id:flow.versionId},ext:{},groups:{},seq:++p.to,created_at:stamp,updated_at:stamp,deleted_at:null,delete_batch:null};
  p.rows.folders.push(folder);
  const items:FlowItem[]=[];
  for(const [index,res] of selected.steps.entries()){
    const {step,date,done,dueDate,wasPast}=res,origin={import_id:id,step_id:step.id,offset:step.when.offset};
    if(step.repeat&&date&&r.choice.anchor){
      const row=repeatRow(p,flow,step,folderId,r.choice.anchor,date,wasPast&&!done,origin,stamp,writeExtras);p.rows.repeats.push(row);
      if(done)p.rows.occurrences.push({repeat_id:row.id,day:date,status:'done',percent:100,time:step.time,title_snapshot:step.title,done_on:date,
        done_item_ids:[],detached_task_id:null,memo:null,ext:{},at_ms:Date.parse(stamp),device_id:'flow',seq:++p.to,created_at:stamp,updated_at:stamp,deleted_at:null});
      items.push({id:row.id,kind:'repeat',stepId:step.id,createdSeq:row.seq});continue;
    }
    const unit=date?(wasPast&&!done||step.when.unit==='none'?'day':flowTaskUnit(step.when.unit)):'none',seq=++p.to;
    const memo=step.repeat&&!date?datelessMemo(step):step.description;
    const root:TuTask={id:'task-'+randomUUID(),folder_id:folderId,parent_id:null,title:step.title,memo:memo||null,status:done?'done':'open',percent:done?100:0,
      done_on:done?date??r.today:null,do_unit:unit,do_date:date,do_time:unit==='day'?step.time:null,due_date:dueDate,wait_since:null,sort_key:rank(index),first_date:date,
      postpone_count:0,moved_by_hand:false,notify_off:false,repeat_from:null,origin,own_values:step.goal?{goal:{target:step.goal.target,unit:step.goal.unit}}:null,ext:{},groups:{when:mark(seq,stamp)},
      seq,created_at:stamp,updated_at:stamp,deleted_at:null,delete_batch:null};
    p.rows.tasks.push(root);items.push({id:root.id,kind:'task',stepId:step.id,createdSeq:seq});
    for(const [n,child] of step.subchecks.entries()){
      // A sub-check has no goal of its own (Codex int-g P2: the step's goal stays on its task).
      const row:TuTask={...root,id:'task-'+randomUUID(),parent_id:root.id,folder_id:null,title:child.title,memo:null,do_unit:'none',do_date:null,do_time:null,
        first_date:null,due_date:null,sort_key:rank(n),own_values:null,groups:{},seq:++p.to};
      p.rows.tasks.push(row);items.push({id:row.id,kind:'task',stepId:step.id,createdSeq:row.seq,parentId:root.id});
    }
  }
  demand(s.tasks.length+p.rows.tasks.length<=50000&&!overLimit(s,p),'limit');
  p.rows.imports.push({id,folder_id:folderId,flow_ref:{flow:importCopy(flow),undone:false,folderSeq:folder.seq},anchor_date:r.choice.anchor,items,paused_at:null,push_choice:null,
    seq:++p.to,created_at:stamp,updated_at:stamp});
  p.outcome={importId:id,folderId,affected:selected.steps.length};
}

/**
 * Flow 보내기 F3 (12/4): a v1.4 Flow into one new folder, as flow/take-v14 places it (the preview's placement): its 이정표 as
 * tasks (own_values.milestone), linked steps with own_values.base / due_base to them, 박힌 날짜 on their day, 묶음 as
 * own_values.section, repeats as series. Every own_values goes through isValidOwnValues (takeOwnValues). The rows are the
 * ones a legacy import writes (an import row with its items, the folder's source, origin on each task and repeat), so
 * 다시 살리기 / 멈춤 work as they do (no 가져오기 되돌리기 since r5 rule 4); the anchor moves with the 이정표 task, not through the import.
 */
function createImportV14(s:Snapshot,p:Plan,flow:FlowPublicV14,r:Take,stamp:string,writeExtras:boolean,series=false,baseDay=baseDayWrite()){
  let take:TakeV14;
  try{
    take=takeV14(flow,r.choice as TakeChoiceV14,r.today,{series:true});
    // r5 rule 7 (Codex r4 P1-11): series writes closed, a Flow with date rules is refused whole, dated or not ('지금은 날짜
    // 규칙이 있는 Flow를 받을 수 없어요 · 잠시 뒤 다시'); it never goes in with its rules dropped.
    if(!series)demand(!take.rows.some(row=>row.kind==='series'),'series-off');
  }
  catch(e){if(e instanceof TakeV14Error)throw new FlowError(e.reason);throw e;}
  const id='import-'+randomUUID(),folderId='folder-'+randomUUID();
  const folder:TuFolder={id:folderId,title:r.folderName.trim(),sort_key:rank(s.folders.length),parent_id:null,color:null,icon:null,end_date:null,pinned:false,closed_on:null,
    source:{import_id:id,flow_id:flow.flowId,version_id:flow.versionId},ext:{},groups:{},seq:++p.to,created_at:stamp,updated_at:stamp,deleted_at:null,delete_batch:null};
  p.rows.folders.push(folder);
  const ids=new Map(take.rows.map(row=>[row.ref,(row.kind==='repeat'?'repeat-':row.kind==='series'?'series-':'task-')+randomUUID()]));
  const idOf=(ref:string)=>{const v=ids.get(ref);demand(v,'invalid');return v;};
  const items:FlowItem[]=[];
  for(const row of take.rows){
    const rowId=idOf(row.ref),stepId=row.kind==='task'&&row.stepId===null?'#'+row.anchorKey:row.stepId!;
    const origin={import_id:id,step_id:stepId,offset:row.offset};
    // 날짜 미정 일정 보관: the series row (not an item).
    if(row.kind==='series'){
      (p.rows.anchorSeries??=[]).push({...seriesDraftOf(row,folderId,idOf,origin),id:rowId,seq:++p.to,at_ms:Date.parse(stamp),device_id:'flow',
        created_at:stamp,updated_at:stamp,deleted_at:null,delete_batch:null});
      continue;
    }
    if(row.kind==='repeat'){
      const seq=++p.to;
      p.rows.repeats.push({id:rowId,folder_id:folderId,title:row.title,memo:row.memo,time:row.time,checklist:row.checklist,rule:row.rule,start_date:row.start_date,
        ends:row.ends,stopped_on:null,prev_repeat_id:null,notify_off:false,...(row.goal?{goal:{target:row.goal.target,unit:row.goal.unit}}:{}),...(writeExtras?{own_values:{}}:{}),
        origin,ext:{},groups:{definition:mark(seq,stamp)},seq,created_at:stamp,updated_at:stamp,deleted_at:null,delete_batch:null});
      if(row.doneFirst)p.rows.occurrences.push({repeat_id:rowId,day:row.start_date,status:'done',percent:100,time:row.time,title_snapshot:row.title,done_on:row.start_date,
        done_item_ids:[],detached_task_id:null,memo:null,ext:{},at_ms:Date.parse(stamp),device_id:'flow',seq:++p.to,created_at:stamp,updated_at:stamp,deleted_at:null});
      items.push({id:rowId,kind:'repeat',stepId,createdSeq:seq});continue;
    }
    const seq=++p.to,parent=row.parentRef?idOf(row.parentRef):null;
    let own:TuTask['own_values'];
    try{own=takeOwnValues(row,idOf) as TuTask['own_values'];}
    catch(e){if(e instanceof TakeV14Error)throw new FlowError(e.reason);throw e;}
    p.rows.tasks.push({id:rowId,folder_id:parent?null:folderId,parent_id:parent,title:row.title,memo:row.memo,status:row.done?'done':'open',percent:row.done?100:0,
      done_on:row.done_on,do_unit:row.do_unit,do_date:row.do_date,do_time:row.do_time,due_date:row.due_date,wait_since:null,sort_key:rank(row.sort),first_date:row.do_date,
      // 기준 날 합치기 (model/event-read BASEDATE_WRITE): with the switch on an 이정표 lands as a 기준 일정 줄.
      postpone_count:0,moved_by_hand:false,notify_off:false,repeat_from:null,origin,own_values:own,ext:baseDayExt(row.milestone,baseDay),groups:parent?{}:{when:mark(seq,stamp)},
      seq,created_at:stamp,updated_at:stamp,deleted_at:null,delete_batch:null});
    items.push({id:rowId,kind:'task',stepId,createdSeq:seq,...(parent?{parentId:parent}:{})});
  }
  demand(s.tasks.length+p.rows.tasks.length<=50000&&!overLimit(s,p),'limit');
  p.rows.imports.push({id,folder_id:folderId,flow_ref:{flow:importCopy(flow as unknown as FlowPublic),undone:false,folderSeq:folder.seq},anchor_date:r.choice.anchor,items,
    paused_at:null,push_choice:null,seq:++p.to,created_at:stamp,updated_at:stamp});
  p.outcome={importId:id,folderId,affected:take.steps};
}

/** r5 rule 4 (Codex r4 P0-02): 가져오기 되돌리기 is gone; an older screen's import.undo is refused 'gone' (flow-plan). */
type Edit=Extract<FlowWrite,{importId:string}> extends infer T?Exclude<T,{kind:'import.again'|'import.undo'}>:never;
export function editImport(s:Snapshot,p:Plan,old:ImportRow,r:Edit,stamp:string,writeExtras=REPEAT_EXTRAS_WRITE){
  const i:ImportRow={...old,items:old.items.map(m=>({...m})),flow_ref:{...old.flow_ref}};
  const f=s.folders.find(f=>f.id===i.folder_id);
  demand(f,'folder-missing');
  const flow=i.flow_ref.flow,batch='flow-undo-'+i.id;
  const tasks=new Map(s.tasks.map(t=>[t.id,t])),repeats=new Map(s.repeats.map(t=>[t.id,t]));
  const members=new Map(i.items.map(m=>[m.id,m])),steps=new Map(flow.steps.map(s=>[s.id,s]));
  // kept: always 0 (no import undo since r5 rule 4); the outcome keeps the field for the apps that read it.
  let affected=0,clamped=0;const kept=0;
  const folder=(patch:Partial<TuFolder>)=>p.rows.folders.push({...f,...patch,seq:++p.to,updated_at:stamp});
  const writeTask=(t:TuTask,patch:Partial<TuTask>,auto=false)=>{
    const seq=++p.to,m=members.get(t.id);
    p.rows.tasks.push({...t,...patch,seq,updated_at:stamp});
    if(auto&&m?.createdSeq===t.seq)m.createdSeq=seq;
  };
  // Codex r5 P1-1: migrated SQL tu_flow_publish_v1 writes coalesce(r.own_values,'{}'::jsonb) on conflict do update,
  // so omitting or emptying own_values overwrites stored extras. Always carry an existing repeat's own_values.
  const writeRepeat=(t:TuRepeat,patch:Partial<TuRepeat>,auto=false)=>{
    const seq=++p.to,m=members.get(t.id);
    const rawOwn=t.own_values&&typeof t.own_values==='object'&&!Array.isArray(t.own_values)?t.own_values:null;
    const preservedOwn=rawOwn&&Object.keys(rawOwn).length>0?{...rawOwn}:null;
    const {own_values:_patchOwn,...safePatch}=patch;
    const merged:TuRepeat={...t,...safePatch,seq,updated_at:stamp};
    if(preservedOwn){
      merged.own_values=preservedOwn;
    }else if(writeExtras){
      merged.own_values={};
    }else if(Object.hasOwn(merged,'own_values')){
      delete merged.own_values;
    }
    p.rows.repeats.push(merged);
    if(auto&&m?.createdSeq===t.seq)m.createdSeq=seq;
  };
  demand(i.flow_ref.undone===(r.kind==='import.restore'),'state');
  // F3: a v1.4 import's dates follow its 이정표 tasks (compute/linked-dates); the projection's anchor change, resume and
  // push would place them the old way, so they are refused ('state'). 다시 살리기 (an import undone before r5) · 멈춤 work on its items.
  if(r.kind==='import.anchor'||r.kind==='import.resume'||r.kind==='import.move')demand(!importPlacedV14(flow),'state');
  if(r.kind!=='import.restore')demand(!f.deleted_at,'folder-missing');
  if(r.kind==='import.restore'){
    demand(!f.deleted_at||f.delete_batch===batch,'folder-missing');
    if(f.deleted_at){
      demand(!s.folders.some(o=>o.id!==f.id&&!o.deleted_at&&normalizedFolderTitle(o.title)===normalizedFolderTitle(f.title)),'folder-name');
      folder({deleted_at:null,delete_batch:null});
    }
    for(const m of i.items){
      const patch={deleted_at:null,delete_batch:null};
      if(m.kind==='task'){
        const t=tasks.get(m.id);if(!t||t.delete_batch!==batch)continue;
        if(t.parent_id&&(!tasks.has(t.parent_id)||tasks.get(t.parent_id)!.deleted_at&&tasks.get(t.parent_id)!.delete_batch!==batch))continue;
        writeTask(t,patch);m.createdSeq=p.to;
      }else{const t=repeats.get(m.id);if(!t||t.delete_batch!==batch)continue;writeRepeat(t,patch);m.createdSeq=p.to;}
      affected++;
    }
    // r3 rule 7 (Codex r2 #17): a restore counts against the active-rule limit too.
    demand(!overLimit(s,p),'limit');
    i.flow_ref.undone=false;
  }else if(r.kind==='import.pause'){
    demand(!i.paused_at,'state');i.paused_at=stamp;folder({ext:{...f.ext,flow_paused_at:stamp}});
  }else if(r.kind==='import.resetPush'){i.push_choice=null;}
  else if(r.kind==='import.move'){
    const t=tasks.get(r.taskId),start=i.items.findIndex(m=>m.id===r.taskId);
    demand(t&&t.folder_id===i.folder_id&&start>=0&&!t.parent_id&&!t.deleted_at&&t.status==='open'&&t.do_date,'not-found');
    demand(flow.anchor!=='last'||!i.anchor_date||r.day<=i.anchor_date,'anchor-limit');
    const delta=daysBetween(t.do_date,r.day);
    const push=i.push_choice??r.push;
    if(r.remember)i.push_choice=push;
    for(const [n,m] of i.items.entries()){
      if(n<start||m.parentId||n>start&&(push!=='all'||delta<=0))continue;
      const task=tasks.get(m.id),rep=repeats.get(m.id);
      const current=task?.do_date??rep?.start_date;
      if(!current||task&&(task.folder_id!==i.folder_id||task.deleted_at||task.status!=='open')||rep&&(rep.folder_id!==i.folder_id||rep.deleted_at||rep.stopped_on))continue;
      const stepUnit=steps.get(m.stepId)?.when.unit,unit=n===start?'day':task?.do_unit??(stepUnit?flowTaskUnit(stepUnit):'day');
      const {date:day,clamped:cap}=shiftedPlacement(unit,current,delta,flow.anchor==='last'?i.anchor_date:null);
      if(cap)clamped++;
      if(task){
        const op={kind:'task.move' as const,id:task.id,opId:'flow-move-'+task.id,at:Date.parse(stamp),today:r.today,base:task.seq,
          to:{do_unit:unit,do_date:day,do_time:unit!=='day'?null:n===start&&r.time!==undefined?r.time:task.do_time},sort_key:task.sort_key};
        const decision=decide(task,op,'flow',Date.parse(stamp),null,{seq:p.to+1,getRecord:(id,date)=>s.dayRecords.find(dr=>dr.task_id===id&&dr.day===date)});
        demand(decision.result!=='rejected',decision.reason??'invalid');
        if(decision.row)writeTask(task,{...decision.row,moved_by_hand:true,ext:{...task.ext,flow_capped:cap}});
        else if(cap)writeTask(task,{moved_by_hand:true,ext:{...task.ext,flow_capped:true}});
        if(decision.record)p.rows.dayRecords.push({...decision.record,seq:++p.to});
      }
      if(rep){
        // Its end moves with it (same length, never no day); it used to stay, so a series pushed past it had no day.
        const until=rep.ends.kind==='until'?rep.ends.date:null,moved=movedSeries(rep.rule,current,until,day,capOf(flow,i.anchor_date,until));
        writeRepeat(rep,{start_date:moved.start,...(moved.end!==null?{ends:{kind:'until',date:moved.end} as const}:{}),ext:{...rep.ext,moved_by_hand:true,flow_capped:cap}});
      }
      affected++;
    }
  }else if(r.kind==='import.anchor'||r.kind==='import.resume'){
    if(r.kind==='import.resume'){demand(i.paused_at,'state');i.paused_at=null;folder({ext:{...f.ext,flow_paused_at:null}});}
    // flow-import-v1: the first date after an undated import gets the same past-step choices as a normal import
    // (default 오늘로; 했어요 · 다른 날 · 빼기). Only then: once dated, the anchor change keeps its plain rules.
    const choices=r.kind==='import.anchor'?r.past:undefined;
    demand(!choices||old.anchor_date===null,'state');
    const limit=flow.anchor==='last'?r.anchor:null;
    i.anchor_date=r.anchor;
    // flow-import-v1: changing the anchor keeps hand-moved tasks by default; "모두 다시 계산" (all) re-places them too.
    const everything=r.kind==='import.resume'||r.all===true;
    // r3 (Codex r2 P0): one record condition for repeats and tasks (repeat/stop-day holdsRecord): a round row or day record,
    // or a record note or time block (recordHolders, tu_flow_read_v2; the server's write reads a plan without them again).
    const heldBy=(ids:string[],target:RecordTarget)=>holdsRecord(ids,target==='task'?s.dayRecords:s.occurrences,target)||ids.some(id=>!!s.recordHolders?.includes(id));
    // r4 (Codex r3 P0): a task's trash reaches it and every task under it as the parent links are now (repeat/stop-day
    // taskTree; 휴지통 비우기 takes them all), never as the import wrote them down; its records are read over the same tasks.
    const tree=(id:string)=>taskTree(id,s.tasks),treeHeld=(id:string)=>heldBy(tree(id),'task');
    // r6 (Codex r5): rule A's one judgment (unseenRecord) too: something written in the tree after the read the request was
    // sent from (p.read, the import row's seq when the 기준 날 choice opened) by any writer but the Flow, a mark on a task's
    // memo or a task made under it included. The write (commitFlow, tu_flow_publish_v1/v2) reads it again with all it holds.
    const unseen=(id:string)=>p.read!==undefined&&unseenRecord({tasks:s.tasks,dayRecords:s.dayRecords},[id],p.read,'flow');
    const followById=flow.anchor!=='last'?new Map(placeFollowDates(flow.steps,{
      date:r.anchor,today:r.today,anchor:flow.anchor,resolveCounted:(st,a)=>stepStart(st as FlowStep,a),
    }).map(x=>[x.id,x.date])):null;
    for(const m of [...i.items]){
      if(m.parentId)continue;
      const step=steps.get(m.stepId);if(!step)continue;
      const task=tasks.get(m.id),rep=repeats.get(m.id);
      let {date:raw,past}=stepPlacement(step,r.anchor,r.today);
      if(raw===null&&step.when.unit==='none'&&followById){
        const filled=followById.get(step.id)??null;
        if(filled){
          const due=stepDue(step,r.anchor);
          raw=filled;
          past=filled<r.today&&!(due!==null&&due>=filled&&due>=r.today);
        }
      }
      const pick=past&&task?choices?.[step.id]:undefined;
      if(pick?.action==='date')demand(isTuDate(pick.day)&&pick.day>=r.today&&(!limit||pick.day<=limit),'invalid');
      // 일정 줄 (12/9): an 일정 is never late, so a past one keeps its own day (no pull to today, no 했어요 that ends it). Only a
      // day picked by hand moves it. The stored marker decides, whatever the screen flag says.
      const ev=!!task&&isEventStored(task);
      const date=past?(pick?.action==='date'?pick.day!:pick?.action==='done'||ev?raw:r.today):raw;
      if(task&&pick&&(pick.action==='omit'||(pick.action==='done'&&!ev))&&task.folder_id===i.folder_id&&!task.deleted_at&&task.status==='open'){
        if(pick.action==='omit'){
          // r4 P0-1 (Codex r3): 빼기 takes the step out of the plan, never a record. It reaches the step's task and the tasks
          // under it now (one taken out of it, 따로 떼어 내기, is not); each goes to the trash only while nothing in its own
          // tree holds a record, and stays in the folder otherwise. r6: nor while its tree holds what was written after the read.
          for(const id of tree(task.id)){const t=tasks.get(id);if(t&&!t.deleted_at&&!treeHeld(id)&&!unseen(id))writeTask(t,{deleted_at:stamp,delete_batch:'flow-omit-'+task.id});}
          i.items=i.items.filter(c=>c.id!==task.id&&c.parentId!==task.id);
        }else{
          writeTask(task,{status:'done',percent:100,done_on:date,do_unit:'day',do_date:date,do_time:null,first_date:date,
            groups:{...task.groups,when:mark(p.to+1,stamp),done:mark(p.to+1,stamp)}},true);
        }
        affected++;continue;
      }
      if(task&&task.folder_id===i.folder_id&&!task.deleted_at&&task.status==='open'&&(everything||!task.moved_by_hand)){
        // r3 P0 (Codex r2), r4 P0-2 (Codex r3): the task becomes a repeat (and goes to the trash with every task under it now)
        // only while nothing in its tree holds a record (a day record, or a record note or time block: recordHolders) and
        // every live task in it is the import's own; otherwise it is placed as a task, same id.
        const under=tree(task.id).slice(1).map(id=>tasks.get(id)).filter((c):c is TuTask=>!!c);
        // 일정 줄: an 일정 does not become a repeat here (반복 일정 is 2b); it stays the same row, placed on its day.
        if(step.repeat&&date&&!ev&&task.seq===m.createdSeq&&!treeHeld(task.id)&&!under.some(c=>!c.deleted_at&&!members.has(c.id))&&!i.items.some(c=>c.parentId===task.id&&tasks.get(c.id)?.seq!==c.createdSeq)){
          const row=repeatRow(p,flow,step,i.folder_id,r.anchor,date,past,task.origin,stamp,writeExtras);
          p.rows.repeats.push(row);writeTask(task,{deleted_at:stamp,delete_batch:'flow-promote-'+task.id});
          for(const child of under)if(!child.deleted_at)writeTask(child,{deleted_at:stamp,delete_batch:'flow-promote-'+task.id});
          i.items=i.items.filter(c=>c.parentId!==task.id);m.id=row.id;m.kind='repeat';m.createdSeq=row.seq;
        }else{
          const unit=date?(past||step.when.unit==='none'?'day':flowTaskUnit(step.when.unit)):'none';
          // Codex FIX 11: an 일정 has no 마감 (the switch cleared it); a 기준 날 계산 never brings one back.
          writeTask(task,{do_unit:unit,do_date:date,do_time:unit==='day'?step.time:null,due_date:ev?null:stepDue(step,r.anchor),
            moved_by_hand:false,ext:{...task.ext,flow_today:past&&date===r.today?r.today:null,flow_capped:false},groups:{...task.groups,when:mark(p.to+1,stamp)}},true);
        }
      }else if(rep&&step.repeat&&rep.folder_id===i.folder_id&&!rep.stopped_on&&!rep.deleted_at&&date&&(everything||!rep.ext.moved_by_hand)){
        const {start,ends}=series(flow,step,rep.rule,r.anchor,date,past);
        // 12/1 r5: a count is written too (a "매주 안에" span holds another number of weeks from another date).
        writeRepeat(rep,{start_date:start,...(ends.kind!=='none'?{ends}:{}),ext:{...rep.ext,moved_by_hand:false,flow_today:past?r.today:null}},true);
      }else if(rep&&step.repeat&&!date&&rep.folder_id===i.folder_id&&!rep.stopped_on&&!rep.deleted_at&&(everything||!rep.ext.moved_by_hand)
        &&rep.seq===m.createdSeq){
        // 12/1 r6: no day of its rule in its span from this date — no series; one task with no date, as the plan text gives
        // (a series nobody has touched; it becomes a series again, by the promote path above, on a date that has its days).
        // r2 P0-1 (Codex FIX 9): a repeat holding a record (a round row, or a record note or time block: recordHolders, read
        // by tu_flow_read_v2) stops from today instead of going to the trash (repeat/stop-day; the server's write, commitFlow
        // and tu_flow_publish, does the same for a plan read without them).
        const held=heldBy([rep.id],'repeat');
        writeRepeat(rep,held?{stopped_on:stopFrom(rep.start_date,seoulDay(Date.parse(stamp)))}:{deleted_at:stamp,delete_batch:'flow-demote-'+rep.id});
        const index=Math.max(0,flow.steps.findIndex(x=>x.id===step.id)),seq=++p.to;
        const root:TuTask={id:'task-'+randomUUID(),folder_id:i.folder_id,parent_id:null,title:step.title,memo:datelessMemo(step)||null,status:'open',percent:0,
          done_on:null,do_unit:'none',do_date:null,do_time:null,due_date:stepDue(step,r.anchor),wait_since:null,sort_key:rank(index),first_date:null,
          postpone_count:0,moved_by_hand:false,notify_off:false,repeat_from:null,origin:rep.origin as TuTask['origin'],own_values:step.goal?{goal:{target:step.goal.target,unit:step.goal.unit}}:null,
          ext:{},groups:{when:mark(seq,stamp)},seq,created_at:stamp,updated_at:stamp,deleted_at:null,delete_batch:null};
        p.rows.tasks.push(root);m.id=root.id;m.kind='task';m.createdSeq=seq;
        for(const [n,child] of step.subchecks.entries()){
          const row:TuTask={...root,id:'task-'+randomUUID(),parent_id:root.id,folder_id:null,title:child.title,memo:null,due_date:null,sort_key:rank(n),own_values:null,groups:{},seq:++p.to};
          p.rows.tasks.push(row);i.items.push({id:row.id,kind:'task',stepId:step.id,createdSeq:row.seq,parentId:root.id});
        }
      }else continue;
      affected++;if(past&&date===r.today)clamped++;
    }
  }
  if(p.rows.folders.length&&f.seq===old.flow_ref.folderSeq)i.flow_ref.folderSeq=p.rows.folders[0].seq;
  i.seq=++p.to;i.updated_at=stamp;p.rows.imports.push(i);p.outcome={importId:i.id,folderId:i.folder_id,affected,kept,clamped};
}

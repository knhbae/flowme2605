import type { MigrationPlan, Repeat } from './types';
import { REPEAT_EXTRAS_WRITE } from '../model/task-extra';
import type { TuRows, TuRepeatRule } from '../model/types';
import { weekday } from '../compute/dates';

function nativeRule(entry:Repeat,start:string):TuRepeatRule {
  const r=entry.rule;
  switch(r.kind){
    case 'daily': return {freq:'daily'};
    case 'weekdays': return {freq:'weekly',weekdays:r.days.map(d=>d||7).sort((a,b)=>a-b)};
    case 'days': return {freq:'daily',interval:r.every};
    case 'weeks': return {freq:'weekly',weekdays:[weekday(start)],interval:r.every};
    case 'months': return {freq:'monthly',month_day:Number(start.slice(8)),interval:r.every};
    case 'month-day': return {freq:'monthly',month_day:r.day==='last'?31:r.day};
    case 'yearly': return {freq:'yearly',month:r.month,month_day:r.day};
  }
}
/** The database assigns the sequence under the owner lock. The synthetic backend uses the same order. */
export function migrationRows(plan:MigrationPlan,base:number,stamp:string,writeExtras=REPEAT_EXTRAS_WRITE):{rows:TuRows;seq:number} {
  let seq=base;
  const ver=()=>({seq:++seq,created_at:stamp,updated_at:stamp,deleted_at:null});
  const entity=()=>({...ver(),groups:{},delete_batch:null,ext:{}});
  const rows:TuRows={tasks:[],folders:[],dayRecords:[],repeats:[],occurrences:[],dayMemos:[]};
  const copies=new Map(plan.imports.map(copy=>[copy.folder_id,copy]));
  for(const folder of plan.folders){
    const copy=copies.get(folder.id);
    rows.folders.push({...folder,...entity(),end_date:null,pinned:false,closed_on:null,
      source:copy?{legacy:copy.flow_ref.legacy,anchor_date:copy.anchor_date,import_id:copy.id}:null});
  }
  const tasks=new Map(plan.tasks.map(t=>[t.id,t]));
  const repeatIds=new Set(plan.repeats.map(r=>r.id));
  for(const task of plan.tasks)rows.tasks.push({...task,...entity(),own_values:{},moved_by_hand:false,notify_off:false,
    repeat_from:repeatIds.has(task.id)?{migration_series:task.id}:null});
  for(const record of plan.dayRecords)rows.dayRecords.push({...record,...ver(),moved_to:null,moved_unit:null,late_days:null,at_ms:null,device_id:null,ext:{}});
  for(const [index,memo] of plan.dayMemos.entries())rows.dayMemos!.push({...entity(),id:memo.id,origin:null,day:memo.day,body:memo.text,folder_id:memo.folder_id,sort_key:index.toString(36).padStart(8,'0')});
  for(const entry of plan.repeats){
    const task=tasks.get(entry.id);
    // Legacy settles its first date before storing an active recurring task. Never invent a date for an unsettled draft.
    const start=entry.next_date;if(!start)throw new Error('repeat-start-unknown');
    rows.repeats!.push({...entity(),id:entry.id,title:entry.title,rule:nativeRule(entry,start),start_date:start,ends:{kind:'none'},memo:task?.memo??null,
      folder_id:task?.folder_id??null,time:task?.do_time??null,checklist:[],notify_off:false,origin:task?.origin??null,stopped_on:null,prev_repeat_id:null,
      ...(writeExtras?{own_values:{}}:{})});
    for(const occurrence of entry.occurrences)rows.occurrences!.push({...ver(),repeat_id:entry.id,day:occurrence.day,status:'done',percent:100,
      time:null,done_on:occurrence.day,title_snapshot:occurrence.title_snapshot,done_item_ids:[],detached_task_id:null,memo:null,ext:{},at_ms:0,device_id:'migration'});
  }
  return {rows,seq};
}

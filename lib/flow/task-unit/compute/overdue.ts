import { daysBetween, periodEnd } from './dates';
import { periodStart } from './workspace';
import type { TuTask, TuUnit, TuWhen } from '../model/types';
import type { TuOp } from '../model/ops';
import { newOpId } from '../model/ids';
import { isOpenOngoing } from '../model/ongoing-read';
import { blocksLeftByMove, type TuTimeBlock } from '../model/time-blocks';

export const OVERDUE_LIMITS={suggestUndatedAfterDays:7,suggestUndatedAfterMoves:3,foldAfterDays:14} as const;
export type OverdueItem={id:string;title:string;kind:'task'|'repeat';date:string|null;unit:TuUnit;deadlineLate:boolean;
  lateDays:number;age:number;postponed:number;suggestUndated:boolean;older:boolean};
export function overdueItem(row:Pick<TuTask,'id'|'title'|'do_date'|'do_unit'|'due_date'|'postpone_count'>,today:string,kind:'task'|'repeat'='task'):OverdueItem|null {
  const end=periodEnd(row.do_unit,row.do_date);
  const deadlineLate=!!row.due_date && row.due_date<today;
  const lateDays=end && end<today?daysBetween(end,today):0;
  if(!deadlineLate && !lateDays)return null;
  const age=lateDays || daysBetween(row.due_date!,today);
  return {id:row.id,title:row.title,kind,date:row.do_date,unit:row.do_unit,deadlineLate,lateDays,age,postponed:row.postpone_count,
    suggestUndated:age>OVERDUE_LIMITS.suggestUndatedAfterDays || row.postpone_count>OVERDUE_LIMITS.suggestUndatedAfterMoves,
    older:!deadlineLate && age>OVERDUE_LIMITS.foldAfterDays};
}
export function overdueList(rows:readonly TuTask[],today:string,missed:readonly OverdueItem[]=[]) {
  const all:OverdueItem[]=[...missed];
  // '하는 중' 1단계: an open 하는 중 has no date to be late on and its deadline is shown on its own row, not here.
  for(const row of rows)if(!row.parent_id && !row.deleted_at && row.status==='open' && !isOpenOngoing(row)){
    const item=overdueItem(row,today);if(item)all.push(item);
  }
  all.sort((a,b)=>Number(b.deadlineLate)-Number(a.deadlineLate)||a.age-b.age||a.id.localeCompare(b.id));
  return {items:all.filter(row=>!row.older),older:all.filter(row=>row.older),total:all.length};
}
export function nextOverdueWhen(item:OverdueItem,today:string):TuWhen {
  if(item.suggestUndated)return {do_unit:'none',do_date:null,do_time:null};
  const unit=item.unit==='none'?'day':item.unit;
  return {do_unit:unit,do_date:unit==='day'?today:periodStart(unit,today),do_time:null};
}
export function overdueMoveOps(row:TuTask,when:TuWhen,today:string,blocks?:readonly TuTimeBlock[]):TuOp[] {
  if(row.do_unit===when.do_unit && row.do_date===when.do_date && row.do_time===when.do_time)return [];
  const at=Date.now();
  const dropped=blocks?.length?blocksLeftByMove(row,blocks,when,{now:at}):[];
  return [{id:row.id,at,opId:newOpId(),base:row.seq,kind:'task.move',today,to:when,sort_key:row.sort_key},...dropped];
}

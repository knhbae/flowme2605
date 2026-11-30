import { isOpenOngoing } from '../model/ongoing-read';
import { addDays, daysBetween, endOfMonth, periodEnd, startOfWeek, weekday } from './dates';
import { blockKey, emptyBlock, type TuDayBlock } from './today-window';
import { compareOrder } from '../model/sort-key';
import type { TuFolder, TuTask, TuUnit } from '../model/types';

export type PeriodUnit = 'week'|'month'|'year';
export type TaskBlocks = ReadonlyMap<string, TuDayBlock>;
export function monthOf(day:string) { return day.slice(0,7)+'-01'; }
export function periodStart(unit:PeriodUnit, day:string) {
  if (unit === 'week') return startOfWeek(day);
  if (unit === 'month') return monthOf(day);
  return day.slice(0,4)+'-01-01';
}
export function shiftMonth(day:string, step:number) {
  const first = new Date(monthOf(day)+'T12:00:00Z');
  first.setUTCMonth(first.getUTCMonth()+step);
  const month = first.toISOString().slice(0,10);
  return month.slice(0,8) + String(Math.min(Number(day.slice(8)),Number(endOfMonth(month).slice(8)))).padStart(2,'0');
}
export function todayPeriodLabel(unit:PeriodUnit, day:string, today:string, compact=false) {
  const start=periodStart(unit,day),current=periodStart(unit,today);
  let name:string;
  if(unit==='week') {
    if(start===current)name='이번 주';
    else if(start===addDays(current,7))name='다음 주';
    else if(compact)name=start===addDays(current,-7)?'지난주':Number(start.slice(5,7))+'/'+Number(start.slice(8))+' 주';
    else {
      const end=addDays(start,6);
      name=shortDay(start)+' ~ '+(start.slice(0,7)===end.slice(0,7)?Number(end.slice(8))+'일':shortDay(end));
    }
  } else if(unit==='month') {
    if(start===current)name='이번 달';
    else if(!compact && start===shiftMonth(current,1))name='다음 달';
    else name=(start.slice(0,4)===current.slice(0,4)?'':start.slice(0,4)+'년 ')+Number(start.slice(5,7))+'월';
  } else {
    const year=Number(start.slice(0,4)),thisYear=Number(today.slice(0,4));
    name=year===thisYear?'올해':year===thisYear+1?'내년':year+'년';
  }
  return compact?name:name+' 안에';
}
export function monthGrid(day:string) {
  const month = monthOf(day);
  const start = startOfWeek(month);
  const count = Math.ceil((weekday(month)-1+Number(endOfMonth(month).slice(8)))/7)*7;
  return Array.from({length:count},(_,i)=>addDays(start,i));
}
export function getBlock(blocks:TaskBlocks, unit:TuUnit, date:string|null, folderId?:string|null):TuDayBlock {
  const block = blocks.get(blockKey(unit,date)) ?? emptyBlock(unit,date);
  if (!folderId) return block;
  return {...block,unfiled:block.folders.find(group=>group.folder.id===folderId)?.lines ?? [],folders:[]};
}
export function rootCount(block:TuDayBlock) {
  return block.unfiled.filter(line=>!line.depth).length+block.folders.reduce((n,group)=>n+group.lines.filter(line=>!line.depth).length,0);
}
export function shortDay(day:string) { return Number(day.slice(5,7))+'월 '+Number(day.slice(8))+'일'; }
export function shortDayWithWeekday(day:string) { return shortDay(day)+' '+'월화수목금토일'[weekday(day)-1]; }
export function groupTitle(unit:TuUnit, day:string|null) {
  if (!day) return '날짜 없음';
  if (unit==='week') return shortDay(day)+' ~ '+shortDay(addDays(day,6))+' 안에';
  if (unit==='month') return day.slice(0,4)+'년 '+Number(day.slice(5,7))+'월 안에';
  if (unit==='year') return day.slice(0,4)+'년 안에';
  return shortDayWithWeekday(day)+'요일';
}
export function isLate(task:TuTask, today:string) {
  // '하는 중' 1단계: an open 하는 중 is never 밀림, not even past its deadline (the deadline stays on the row).
  if (task.status!=='open' || isOpenOngoing(task)) return false;
  const end=periodEnd(task.do_unit,task.do_date);
  return !!((task.due_date && task.due_date<today) || (end && end<today));
}
/** Today's remaining count from the calendar index (repeats are added by the caller); an open 하는 중 never counts. */
export function openTodayCount(calendar:{days:ReadonlyMap<string,readonly TuTask[]>},today:string) {
  return calendar.days.get(today)?.filter(row=>row.status==='open' && !!row.title.trim() && !isOpenOngoing(row)).length??0;
}
export function calendarIndex(tasks:readonly TuTask[],today:string,folderId:string|null) {
  const days=new Map<string,TuTask[]>(), due=new Set<string>();
  for (const task of tasks) {
    if (task.deleted_at || task.parent_id || (folderId && task.folder_id!==folderId)) continue;
    if (task.due_date && task.status==='open') due.add(task.due_date);
    // '하는 중' 1단계: an open 하는 중 keeps its deadline mark (due) but is not projected onto today's list or count.
    const date=task.do_unit==='day' ? task.do_date :
      task.do_unit==='none' && task.status==='open' && task.due_date===today && !isOpenOngoing(task) ? today : null;
    if (date) {
      const list=days.get(date);
      if (list) list.push(task); else days.set(date,[task]);
    }
  }
  const order=(task:TuTask)=>isLate(task,today)?0:task.status==='open'?1:2;
  for(const rows of days.values()) rows.sort((a,b)=>order(a)-order(b)||compareOrder(a,b));
  return {days,due};
}
export function folderSummary(folder:TuFolder, tasks:readonly TuTask[],today:string) {
  const rows=tasks.filter(row=>!row.deleted_at && !row.parent_id && row.folder_id===folder.id);
  const open=rows.filter(row=>row.status==='open').sort((a,b)=>(a.do_date??'9999').localeCompare(b.do_date??'9999')||compareOrder(a,b));
  const ended=folder.closed_on ?? (rows.length && !open.length ? rows.reduce<string|null>((last,row)=>row.done_on && (!last || row.done_on>last)?row.done_on:last,null) : null);
  const monday=startOfWeek(today), sunday=addDays(monday,6);
  return {rows,open,ended,finished:rows.length>0 && !open.length,done:rows.filter(row=>row.status==='done').length,
    late:open.filter(row=>isLate(row,today)).length,week:open.filter(row=>row.do_date && row.do_date<=sunday && (periodEnd(row.do_unit,row.do_date)??'')>=monday).length,
    remainingDays:folder.end_date?daysBetween(today,folder.end_date):null};
}

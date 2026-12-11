import { isOpenOngoing } from '../model/ongoing-read';
import { isEventRow, noCheck, rowShow } from '../model/event-read';
import { addDays, daysBetween, endOfMonth, periodEnd, startOfWeek, weekday } from './dates';
import { liveParentAndRoot, ownDatedSubtasks } from './subtask-own';
import { blockKey, emptyBlock, type TuDayBlock } from './today-window';
import { compareOrder } from '../model/sort-key';
import { eventsOn } from './event-day';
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
  // 일정 줄 2a (Codex FIX 15): an 일정 is never 밀림 (calendar month and year counts, folder lists).
  // An 이정표 / 기준 날 is never 밀림 either: noCheck, the rule overdueList follows (isEventRow steps aside for a 기준 날;
  // Codex sim-loopa 12/11 P0 2: a finished Flow's past 첫날 showed '밀린 일 1').
  if (task.status!=='open' || isOpenOngoing(task) || noCheck(task)) return false;
  const end=periodEnd(task.do_unit,task.do_date);
  return !!((task.due_date && task.due_date<today) || (end && end<today));
}
/** Today's remaining count from the calendar index (repeats are added by the caller); an open 하는 중 never counts. */
export function openTodayCount(calendar:{days:ReadonlyMap<string,readonly TuTask[]>},today:string) {
  return calendar.days.get(today)?.filter(row=>row.status==='open' && !!row.title.trim() && !isOpenOngoing(row) && rowShow(row).counts).length??0;
}
export function calendarIndex(tasks:readonly TuTask[],today:string,folderId:string|null,withEvents=true) {
  const days=new Map<string,TuTask[]>(), due=new Set<string>();
  const addDay=(date:string,task:TuTask)=>{const list=days.get(date);if(list)list.push(task);else days.set(date,[task]);};
  // 일정 줄 (Codex 4차 2–4, 5차 1): 일정 are placed by eventsOn alone (every day of the span, below). The V12 calendar asks for
  // 할 일 only (withEvents false) and reads eventsOn itself.
  const span=(task:TuTask)=>isEventRow(task);
  for (const task of tasks) {
    if (task.deleted_at || task.parent_id || (folderId && task.folder_id!==folderId) || span(task)) continue;
    if (task.due_date && task.status==='open') due.add(task.due_date);
    // '하는 중' 1단계: an open 하는 중 keeps its deadline mark (due) but is not projected onto today's list or count.
    const date=task.do_unit==='day' ? task.do_date :
      task.do_unit==='none' && task.status==='open' && task.due_date===today && !isOpenOngoing(task) ? today : null;
    if (date) addDay(date,task);
  }
  // Rule A (12/4): live non-skipped own-dated subtasks join the month calendar (undated subtasks stay out).
  for (const s of ownDatedSubtasks(tasks)) {
    const effFolder=s.root.folder_id ?? s.task.folder_id;
    if (folderId && effFolder!==folderId) continue;
    if (span(s.task)) continue;
    if (s.task.due_date && s.task.status==='open') due.add(s.task.due_date);
    if (s.task.do_unit==='day' && s.task.do_date) addDay(s.task.do_date,s.task);
  }
  if(withEvents)for(const [date,list] of eventsOn(tasks,'0000-01-01','9999-12-31',folderId))for(const task of list)addDay(date,task);
  const order=(task:TuTask)=>isLate(task,today)?0:task.status==='open'?1:2;
  for(const rows of days.values()) rows.sort((a,b)=>order(a)-order(b)||compareOrder(a,b));
  return {days,due};
}
/**
 * Rule A (12/4): open tasks (including live subtasks with a due_date) due this week / later this month for the folded
 * today row (`foldDue`). A task whose own place is already on the list from today on stays there; with `v14Ui` on,
 * past-due rows sit in LateDueRows instead.
 */
export function foldDueTasks(tasks:readonly TuTask[],today:string,v14Ui=false):{week:TuTask[];month:TuTask[]} {
  const ws=startOfWeek(today),we=addDays(ws,6),ms=monthOf(today),me=endOfMonth(ms);
  const byId=new Map(tasks.map(t=>[t.id,t]));
  const ownPlaceShown=(row:TuTask)=>!!row.do_date && (row.do_unit==='day' ? row.do_date>=today
    : (row.do_unit==='week'||row.do_unit==='month') && row.do_date>=periodStart(row.do_unit,today));
  const open=tasks.filter(row=>{
    if(row.deleted_at || row.status!=='open' || !row.due_date)return false;
    if(row.parent_id && !liveParentAndRoot(byId,row))return false;
    if(!row.parent_id && row.do_unit==='none' && row.due_date===today)return false;
    if(ownPlaceShown(row))return false;
    if(v14Ui && row.due_date<today)return false;
    return true;
  });
  return {
    week:open.filter(row=>row.due_date!>=ws && row.due_date!<=we && !(row.do_unit==='week' && row.do_date===ws)),
    month:open.filter(row=>row.due_date!>we && row.due_date!>=ms && row.due_date!<=me && !(row.do_unit==='month' && row.do_date===ms)),
  };
}
/** Rule A (12/4): open tasks (including live subtasks with a due_date) due in `viewDay`'s week for the classic week panel. */
export function weekDueTasks(tasks:readonly TuTask[],viewDay:string,today:string):TuTask[] {
  const start=startOfWeek(viewDay),end=addDays(start,6);
  const byId=new Map(tasks.map(t=>[t.id,t]));
  return tasks.filter(row=>{
    if(row.deleted_at || row.status!=='open' || !row.due_date)return false;
    if(row.parent_id && !liveParentAndRoot(byId,row))return false;
    if(row.due_date<start || row.due_date>end)return false;
    if(!row.parent_id && row.do_unit==='none' && row.due_date===today)return false;
    if(row.do_unit==='week' && row.do_date===start)return false;
    return true;
  });
}
export function folderSummary(folder:TuFolder, tasks:readonly TuTask[],today:string) {
  const rows=tasks.filter(row=>!row.deleted_at && !row.parent_id && row.folder_id===folder.id);
  // 일정 줄 2a: an 일정 is shown and deleted with the folder (rows), but it is not a task to finish: it never keeps the
  // folder open, nor counts in 남은 일 / 끝낸 일 / the ring (work, total).
  const work=rows.filter(row=>!isEventRow(row));
  const open=work.filter(row=>row.status==='open').sort((a,b)=>(a.do_date??'9999').localeCompare(b.do_date??'9999')||compareOrder(a,b));
  const ended=folder.closed_on ?? (work.length && !open.length ? work.reduce<string|null>((last,row)=>row.done_on && (!last || row.done_on>last)?row.done_on:last,null) : null);
  const monday=startOfWeek(today), sunday=addDays(monday,6);
  return {rows,total:work.length,open,ended,finished:work.length>0 && !open.length,done:work.filter(row=>row.status==='done').length,
    late:open.filter(row=>isLate(row,today)).length,week:open.filter(row=>row.do_date && row.do_date<=sunday && (periodEnd(row.do_unit,row.do_date)??'')>=monday).length,
    remainingDays:folder.end_date?daysBetween(today,folder.end_date):null};
}

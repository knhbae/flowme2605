import type { TuTask } from '../model/types';
import { ownDatedSubtasks } from './subtask-own';
export type MonthSummary={month:string;days:Set<string>;open:number;period:string[]};
export function yearCalendar(year:string,tasks:readonly TuTask[],folderId:string|null,missed:readonly {day:string;folderId:string|null}[]=[]) {
  const months:MonthSummary[]=Array.from({length:12},(_,i)=>({month:year+'-'+String(i+1).padStart(2,'0'),days:new Set<string>(),open:0,period:[]}));
  for(const task of tasks){
    if(task.parent_id || task.deleted_at || task.status!=='open' || !task.do_date?.startsWith(year+'-') || (folderId&&task.folder_id!==folderId))continue;
    const month=months[Number(task.do_date.slice(5,7))-1];
    if(task.do_unit==='day'){month.days.add(task.do_date);month.open++;}
    if(task.do_unit==='month'){month.period.push(task.title);month.open++;}
    if(task.do_unit==='week')month.open++;
  }
  // Rule A (12/4): live non-skipped own-dated subtasks join the year calendar (undated/orphaned/skipped stay out).
  for(const s of ownDatedSubtasks(tasks)){
    const task=s.task;
    const effFolder=s.root.folder_id ?? task.folder_id;
    if(task.status!=='open' || !task.do_date?.startsWith(year+'-') || (folderId && effFolder!==folderId))continue;
    const month=months[Number(task.do_date.slice(5,7))-1];
    if(task.do_unit==='day'){month.days.add(task.do_date);month.open++;}
    if(task.do_unit==='month'){month.period.push('↳ '+(task.title.trim()||'제목 없음'));month.open++;}
    if(task.do_unit==='week')month.open++;
  }
  for(const row of missed){
    if(!row.day.startsWith(year+'-') || (folderId&&row.folderId!==folderId))continue;
    const month=months[Number(row.day.slice(5,7))-1];month.days.add(row.day);month.open++;
  }
  return months;
}

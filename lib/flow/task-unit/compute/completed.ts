import { endOfMonth, startOfWeek, addDays } from './dates';
import { isEventRow } from '../model/event-read';
import { monthOf } from './workspace';
import type { TuTask } from '../model/types';
import { taskDailyTarget, type DailyTarget } from './search';

export type FinishedItem={target:DailyTarget;title:string;doneDay:string|null;repeatLabel?:string};
export function finishedTasks(tasks:readonly TuTask[]):FinishedItem[] {
  const byId=new Map(tasks.map(task=>[task.id,task]));
  const result:FinishedItem[]=[];
  for(const task of tasks){
    if(task.deleted_at || task.status!=='done' || isEventRow(task))continue;
    let root:TuTask|undefined=task;
    const visited=new Set<string>();
    while(root?.parent_id && !root.deleted_at && !visited.has(root.id)){visited.add(root.id);root=byId.get(root.parent_id);}
    if(!root || root.deleted_at || root.parent_id)continue;
    result.push({title:task.title,doneDay:task.done_on,target:taskDailyTarget(task,root)});
  }
  return result;
}
export function completedGroups(items:readonly FinishedItem[],period:'all'|'week'|'month',folderId:string|null,today:string) {
  const start=period==='week'?startOfWeek(today):monthOf(today);
  const end=period==='week'?addDays(start,6):endOfMonth(today);
  const groups=new Map<string|null,FinishedItem[]>();
  for(const item of items){
    if(folderId && item.target.folderId!==folderId)continue;
    if(period!=='all' && (!item.doneDay || item.doneDay<start || item.doneDay>end))continue;
    const rows=groups.get(item.doneDay)??[];rows.push(item);groups.set(item.doneDay,rows);
  }
  return [...groups.entries()].sort(([a],[b])=>(b??'').localeCompare(a??''));
}

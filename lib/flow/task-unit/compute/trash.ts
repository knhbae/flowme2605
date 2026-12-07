import { daysBetween, localToday } from './dates';
import type { TuFolder, TuTask } from '../model/types';

export const TRASH_DAYS=30;
const detachedUndoPrefix='undo-detach:';
export const detachedUndoBatch=(opId:string)=>detachedUndoPrefix+opId;
// Explicit repeat.delete always supplies a batch. Undo of repeat.put/split tombstones the new row without one.
// 날짜 미정 일정 보관: a projection the rule took away (model/anchor-series SERIES_BATCH_PREFIX) is not the user's delete.
export const showDeletedRepeat=(row:{deleted_at:string|null;delete_batch:string|null})=>!!(row.deleted_at&&row.delete_batch&&!row.delete_batch.startsWith('series-redo:'));
/** r5c: a repeat trashed with its folder (폴더 지우기 → 할 일도 같이 지우기, same batch) is listed and restored with the folder. */
export const deletedWithFolder=(row:{folder_id:string|null;delete_batch:string|null},folders:readonly TuFolder[])=>
  !!row.delete_batch && folders.some(f=>f.id===row.folder_id && !!f.deleted_at && f.delete_batch===row.delete_batch);
export type TrashItem={id:string;kind:'folder'|'task'|'repeat';title:string;deleted:string;remaining:number;family:string[]};
export function retentionDays(deleted:string,today:string) {
  const instant=new Date(deleted);
  if(!Number.isFinite(instant.getTime()))return 0;
  const age=daysBetween(localToday(instant),today);
  return age>=0?Math.max(0,TRASH_DAYS-age):0;
}
export function trashRows(tasks:readonly TuTask[],folders:readonly TuFolder[],today:string):TrashItem[] {
  const result:TrashItem[]=[];
  const deleted=new Map(tasks.filter(t=>t.deleted_at&&!t.delete_batch?.startsWith(detachedUndoPrefix)).map(t=>[t.id,t]));
  const deletedFolders=new Map(folders.filter(f=>f.deleted_at).map(f=>[f.id,f]));
  const members=new Map<string,string[]>();
  for(const task of deleted.values()){
    const folder=typeof task.ext.deletedFolder==='string'?deletedFolders.get(task.ext.deletedFolder):undefined;
    if(folder && task.delete_batch && task.delete_batch===folder.delete_batch){
      const group=members.get(folder.id)??[];group.push(task.id);members.set(folder.id,group);
    }
  }
  for(const item of deletedFolders.values()){
    const remaining=retentionDays(item.deleted_at!,today);
    if(remaining)result.push({kind:'folder',id:item.id,title:item.title,deleted:item.deleted_at!,remaining,
      family:members.get(item.id)??[]});
  }
  const children=new Map<string,TuTask[]>();
  for(const task of deleted.values())if(task.parent_id && task.delete_batch && deleted.get(task.parent_id)?.delete_batch===task.delete_batch){
    const list=children.get(task.parent_id)??[];list.push(task);children.set(task.parent_id,list);
  }
  for(const row of deleted.values()){
    const remaining=retentionDays(row.deleted_at!,today);
    if(!remaining || row.delete_batch && row.parent_id && deleted.get(row.parent_id)?.delete_batch===row.delete_batch)continue;
    const folder=typeof row.ext.deletedFolder==='string'?deletedFolders.get(row.ext.deletedFolder):undefined;
    if(folder && folder.delete_batch && folder.delete_batch===row.delete_batch)continue;
    const family=[row.id];
    for(const id of family)for(const child of children.get(id)??[])family.push(child.id);
    result.push({kind:'task',id:row.id,title:row.title,deleted:row.deleted_at!,remaining,family});
  }
  return result.sort((a,b)=>b.deleted.localeCompare(a.deleted)||a.id.localeCompare(b.id));
}

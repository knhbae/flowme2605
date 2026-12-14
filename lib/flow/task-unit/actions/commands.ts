import { addDays, daysBetween, localToday } from '../compute/dates';
import { newCmdId, newFolderId, newOpId, newTaskId } from '../model/ids';
import { TU_BATCH_TARGET_BYTES } from '../model/limits';
import { normalizedFolderTitle } from '../model/folders';
import { eventMarker, isEventStored, noCheckStored } from '../model/event-read';
import { isMilestone } from '../model/task-base';
import type { TuOp } from '../model/ops';
import type { TuStore } from '../model/store-port';
import { compareOrder, keyBetween } from '../model/sort-key';
import type { TuTask, TuWhen } from '../model/types';
import { insertionKeys } from './insertion';
import { newTaskPlace } from './placement';
import { keptUnder, ownDated } from '../compute/subtask-own';
import { PROGRESS_STAGE } from '../model/progress-stage';
import { readGoal, readOwnValues, withoutTaskOnlyKeys, type TuExtraValues } from '../model/task-extra';
import { blocksLeftByMove } from '../model/time-blocks';

export type Destination = {rowId?:string; rowEdge?:'before'|'after'; folderId?:string|null; parentId?:string|null;
  when?:Omit<TuWhen,'do_time'> & {do_time?:string|null}};
export type TransferMode = 'move'|'copy';
export type Data = Pick<TuStore,'getTask'|'getTasks'|'getFolders'|'deviceId'> & Partial<Pick<TuStore,'getTimeBlocks'>>;
export const head=(id:string)=>({id,opId:newOpId(),at:Date.now()});
const sameWhen=(a:TuWhen,b:TuWhen)=>a.do_unit===b.do_unit && a.do_date===b.do_date && a.do_time===b.do_time;
const whenOf=(r:TuTask):TuWhen=>({do_unit:r.do_unit,do_date:r.do_date,do_time:r.do_time});
export const visible=(row:TuTask)=>!row.deleted_at;
export function checkCommand(ops:TuOp[]):TuOp[] {
  if(ops.length>500)throw new RangeError('한 번에 처리할 수 있는 줄 수를 넘었습니다. 더 적은 줄을 골라 주세요.');
  // Include the enclosing single-command request, using the longest valid cursor and epoch.
  const token='00000000-0000-4000-8000-000000000000';
  const batch={schema:'flowme-tu-batch/1',epoch:Number.MAX_SAFE_INTEGER,deviceId:'device-'+token,
    batchId:'batch-'+token,cursor:Number.MAX_SAFE_INTEGER,commands:[{cmdId:'cmd-'+token,ops}]};
  if(new TextEncoder().encode(JSON.stringify({kind:'apply',batch})).byteLength>TU_BATCH_TARGET_BYTES)
    throw new RangeError('한 번에 보낼 수 있는 글의 양을 넘었습니다. 더 적은 줄을 골라 주세요.');
  return ops;
}
export function children(rows:readonly TuTask[],parent:string){return rows.filter(row=>row.parent_id===parent && visible(row)).sort(compareOrder);}
export function between(data:Data,peerRows:TuTask[],after?:TuTask,count=1){
  peerRows.sort(compareOrder);
  const start=after?peerRows.findIndex(row=>row.id===after.id)+1:0;
  return insertionKeys(count,after?.sort_key??null,peerRows.slice(start),data.deviceId.slice(-2));
}
export function effective(data:Data,row:TuTask){
  const seen=new Set<string>();
  let root=row;
  while(root.parent_id){if(seen.has(root.id))throw new RangeError('하위 할 일의 위치를 확인해 주세요.');
    seen.add(root.id);const parent=data.getTask(root.parent_id);if(!parent || parent.deleted_at)throw new RangeError('원래 할 일을 찾을 수 없습니다.');root=parent;}
  return root;
}
function copiedOwnValues(own: unknown): TuExtraValues | null {
  const extras = withoutTaskOnlyKeys(readOwnValues(own));
  delete extras.item_memos;
  const goal = PROGRESS_STAGE >= 2 ? readGoal(own) : null;
  const values = { ...extras, ...(goal ? { goal } : {}) };
  return Object.keys(values).length ? (values as TuExtraValues) : null;
}
function copyTree(data:Data,row:TuTask,folder_id:string|null,when:TuWhen,sort_key:string,ops:TuOp[],today:string){
  const stack=[{row,parent_id:row.parent_id,sort_key}];
  const seen=new Set<string>();
  while(stack.length){
    const current=stack.pop()!;
    if(seen.has(current.row.id))throw new RangeError('하위 할 일의 위치를 확인해 주세요.');
    seen.add(current.row.id);
    const id=newTaskId();
    const place=newTaskPlace({parent_id:current.parent_id,folder_id,...when,sort_key:current.sort_key});
    ops.push({...head(id),kind:'task.put',row:{...place,title:current.row.title,memo:current.row.memo,due_date:current.row.due_date}});
    // A child put always inherits placement. Restore its own day and time in the same undoable command.
    if(row.parent_id && ownDated(current.row))ops.push({...head(id),kind:'task.move',base:0,today,to:whenOf(current.row),sort_key:current.sort_key});
    const own_values=copiedOwnValues(current.row.own_values);
    if(own_values)ops.push({...head(id),kind:'task.set',group:'extra',base:0,value:{own_values}});
    // 일정 줄 (event-fix P1-6): a copied 일정 stays an 일정, a 여러 날 one keeping its length from the copy's start.
    const ev=isMilestone(current.row.own_values)?null:eventMarker(current.row.ext);
    if(ev){
      const at=row.parent_id && ownDated(current.row)?whenOf(current.row):when;
      const len=ev.end && current.row.do_unit==='day' && current.row.do_date && ev.end>current.row.do_date?daysBetween(current.row.do_date,ev.end):0;
      const end=len>0 && at.do_unit==='day' && at.do_date?addDays(at.do_date,len):undefined;
      ops.push({...head(id),kind:'task.kind',base:0,action:'set',to:'event',...(end?{end}:{})});
    }
    if(ops.length>500)throw new RangeError('한 번에 복사할 수 있는 줄 수를 넘었습니다.');
    for(const child of children(data.getTasks(),current.row.id).reverse())stack.push({row:child,parent_id:id,sort_key:child.sort_key});
  }
}

/** Duplicate immediately after the original, never moving the source or giving its copy a separate folder. */
export function copySubtask(data:Data,id:string,today=localToday()):TuOp[]{
  const row=data.getTask(id);
  if(!row?.parent_id || row.deleted_at)throw new RangeError('하위 할 일을 찾을 수 없어요.');
  effective(data,row);
  const {keys:[sort],reorder}=between(data,children(data.getTasks(),row.parent_id),row);
  const ops=[...reorder];
  copyTree(data,row,null,whenOf(row),sort,ops,today);
  return checkCommand(ops);
}

export function transferTasks(data:Data,ids:readonly string[],destination:Destination,mode:TransferMode,today=localToday()):TuOp[]{
  const all=data.getTasks().filter(visible), moving=new Set(ids);
  const target=destination.rowId?data.getTask(destination.rowId):undefined;
  if(destination.rowId && (!target || target.deleted_at))throw new RangeError('놓을 줄이 사라졌습니다.');
  if(target && moving.has(target.id))return [];
  const anchor=target && effective(data,target);
  if(anchor && moving.has(anchor.id))return [];
  const groups=new Map<string,{rows:TuTask[];when:TuWhen;folder:string|null;parent:string|null}>();
  const parentId=target?target.parent_id:destination.parentId??null;
  // 12/4 rule A: a day (a date place, or a top-level line on one) is where a 하위 할 일 can take a date of its own.
  const day=destination.when ?? (target && !parentId?{do_unit:target.do_unit,do_date:target.do_date}:undefined);
  const ownMoves:TuTask[]=[];
  for(const id of moving){
    const row=data.getTask(id);if(!row || row.deleted_at)throw new RangeError('고른 할 일을 찾을 수 없습니다.');
    const original=effective(data,row);
    if(row.parent_id && mode==='move' && !parentId && day){ownMoves.push(row);continue;}
    if(row.parent_id && moving.has(original.id))continue;
    if(row.parent_id!==parentId || (parentId && mode==='copy'))throw new RangeError('하위 할 일은 같은 할 일 안에서만 옮길 수 있습니다.');
    const requested=destination.when ?? (anchor?{do_unit:anchor.do_unit,do_date:anchor.do_date}:whenOf(original));
    const when:TuWhen={do_unit:requested.do_unit,do_date:requested.do_date,
      do_time:requested.do_unit!=='day'?null:requested.do_time===undefined?original.do_time:requested.do_time};
    const folder=anchor?anchor.folder_id:destination.folderId===undefined?original.folder_id:destination.folderId;
    const key=JSON.stringify([parentId,folder,when.do_unit,when.do_date]);
    let group=groups.get(key);if(!group){group={rows:[],when,folder,parent:parentId};groups.set(key,group);}
    group.rows.push(row);
  }
  const ops:TuOp[]=[];
  for(const group of groups.values()){
    group.rows.sort(compareOrder);
    // D-07: a date/time edit keeps the line's one manual key, even while it appears in another date group.
    const keepOrder=mode==='move' && destination.when && !target && group.rows.every(row=>row.folder_id===group.folder);
    let keys:string[]|undefined;
    if(!keepOrder){
      const sameGroup=(row:TuTask)=>row.parent_id===group.parent &&
        (group.parent!==null || (row.folder_id===group.folder && row.do_unit===group.when.do_unit && row.do_date===group.when.do_date));
      const peers=all.filter(row=>(mode==='copy'||!moving.has(row.id)) && sameGroup(row)).sort(compareOrder);
      const index=target?peers.findIndex(row=>row.id===target.id):-1;
      if(target && index<0)throw new RangeError('놓을 줄이 사라졌습니다.');
      const slot=target && destination.rowEdge==='before'?index:index+1;
      const left=peers[slot-1], right=peers[slot];
      // Already between these neighbors: no new key, undo entry or success message.
      if(target && !group.parent && mode==='move' && group.rows.every(sameGroup) &&
        (!left || compareOrder(left,group.rows[0])<0) && (!right || compareOrder(group.rows.at(-1)!,right)<0))continue;
      const insert=insertionKeys(group.rows.length,left?.sort_key??null,peers.slice(slot),data.deviceId.slice(-2));
      keys=insert.keys;
      ops.push(...insert.reorder);
    }
    for(const [index,row] of group.rows.entries()){
      const original=effective(data,row), sort_key=keys?.[index]??row.sort_key;
      const when={...group.when,do_time:group.when.do_unit==='day'?(destination.when?.do_time===undefined?original.do_time:destination.when.do_time):null};
      if(mode==='copy'){copyTree(data,row,group.folder,when,sort_key,ops,today);continue;}
      if(!row.parent_id && row.folder_id!==group.folder)ops.push({...head(row.id),kind:'task.set',base:row.seq,group:'folder',value:{folder_id:group.folder}});
      if(!row.parent_id && !sameWhen(when,row)){
        ops.push({...head(row.id),kind:'task.move',base:row.seq,today,to:when,sort_key});
        const blocks=data.getTimeBlocks?.();
        if(blocks?.length)ops.push(...blocksLeftByMove(row,blocks,when));
      }
      else if(row.sort_key!==sort_key)ops.push({...head(row.id),kind:'task.set',base:row.seq,group:'order',value:{sort_key}});
    }
  }
  for(const row of ownMoves)ops.push(...ownDayMove(data,row,day!,destination.when?.do_time,moving,today));
  return checkCommand(ops);
}
const FOLLOW:TuWhen={do_unit:'none',do_date:null,do_time:null};
/**
 * 12/4 rule A: a 하위 할 일 put on a day keeps its task and its place under it and takes that day as its own date (its time
 * stays unless one was picked; the '따로 정하기' move, subtask-date ownDateOp). On the day (and time) its task will have
 * after this command, or on no date, it follows its task instead (keptUnder).
 * E116 (12/9): a time taken away (시간 없음 · 시간 빼기, time null) on the day it already has as its own only takes the
 * time — that day stays its own, as 자세히 does; only '위를 따르기' (no date) or a move onto its task's day lets it follow.
 */
function ownDayMove(data:Data,row:TuTask,day:Omit<TuWhen,'do_time'>,time:string|null|undefined,moving:ReadonlySet<string>,today:string):TuOp[]{
  const root=effective(data,row);
  const rootTo:TuWhen=moving.has(root.id)?{do_unit:day.do_unit,do_date:day.do_date,
    do_time:day.do_unit!=='day'?null:time===undefined?root.do_time:time}:whenOf(root);
  const want:TuWhen={do_unit:day.do_unit,do_date:day.do_date,do_time:day.do_unit!=='day'?null:time===undefined?row.do_time:time};
  const timeOff=time===null && ownDated(row) && want.do_unit===row.do_unit && want.do_date===row.do_date;
  const to=want.do_unit==='none' || !want.do_date?FOLLOW:timeOff?want:keptUnder(want,rootTo)??FOLLOW;
  if(sameWhen(to,row))return [];
  return [{...head(row.id),kind:'task.move',base:row.seq,today,to,sort_key:row.sort_key}];
}
/**
 * 따로 떼어 내기 / 위로 빼기: a 하위 할 일 becomes a task of its own in its task's folder. One that follows its task lands right
 * after it on that task's date; one with its own date (compute/subtask-date ownDated) keeps that date and time and lands last
 * on its own day (Codex detail-move P1 2: it never takes the task's date over its own).
 */
export function detachTask(data:Data,row:TuTask,today=localToday()):TuOp[]{
  if(!row.parent_id)return [];
  const root=effective(data,row);
  const own=ownDated(row),at=own?row:root;
  const peers=data.getTasks().filter(item=>visible(item) && !item.parent_id && item.folder_id===root.folder_id &&
    item.do_unit===at.do_unit && item.do_date===at.do_date).sort(compareOrder);
  const {keys:[sort_key],reorder}=between(data,peers,own?peers.at(-1):root);
  const ops:TuOp[]=[...reorder,{...head(row.id),kind:'task.set',base:row.seq,group:'parent',value:{parent_id:null,sort_key}}];
  if(row.folder_id!==root.folder_id)ops.push({...head(row.id),kind:'task.set',base:row.seq,group:'folder',value:{folder_id:root.folder_id}});
  if(!own && !sameWhen(row,root)){
    const to=whenOf(root);
    ops.push({...head(row.id),kind:'task.move',base:row.seq,today,to,sort_key});
    const blocks=data.getTimeBlocks?.();
    if(blocks?.length)ops.push(...blocksLeftByMove({...row,parent_id:null},blocks,to));
  }
  return checkCommand(ops);
}
export function convertToFolder(data:Data,row:TuTask,today=localToday()):TuOp[]{
  if(row.origin || row.parent_id || data.getFolders().find(f=>f.id===row.folder_id)?.source)throw new RangeError('이 할 일은 폴더로 만들 수 없습니다.');
  if([...row.title].length>100)throw new RangeError('폴더 이름은 100자까지 쓸 수 있습니다. 할 일 이름을 줄여 주세요.');
  const folders=data.getFolders().filter(f=>!f.deleted_at);
  if(!row.title.trim() || folders.some(f=>normalizedFolderTitle(f.title)===normalizedFolderTitle(row.title)))
    throw new RangeError('새 폴더로 쓸 다른 이름을 할 일에 적어 주세요.');
  const id=newFolderId(),last=[...folders].sort(compareOrder).at(-1);
  const sort_key=keyBetween(last?.sort_key??null,null,data.deviceId.slice(-2));
  if(!sort_key)throw new RangeError('폴더를 더 놓을 자리가 없습니다.');
  // 12/4 rule A (research/SUBTASK-RULE-A): the task's deadline becomes the folder's end; a 하위 할 일 with its own date keeps
  // it (its time, deadline and memo too); one that followed the task takes the task's day, not its time.
  const ops:TuOp[]=[{...head(id),kind:'folder.put',row:{title:row.title,sort_key,memo:row.memo,...(row.due_date?{end_date:row.due_date}:{})}}];
  const day:TuWhen|null=row.do_unit!=='none' && row.do_date?{do_unit:row.do_unit,do_date:row.do_date,do_time:null}:null;
  for(const child of children(data.getTasks(),row.id)){
    const h={id:child.id,base:child.seq};
    ops.push({...head(h.id),...h,kind:'task.set',group:'parent',value:{parent_id:null,sort_key:child.sort_key}},
      {...head(h.id),...h,kind:'task.set',group:'folder',value:{folder_id:id}});
    if(day && !ownDated(child) && !sameWhen(child,day))ops.push({...head(h.id),...h,kind:'task.move',today,to:day,sort_key:child.sort_key});
  }
  ops.push({...head(row.id),kind:'task.delete',base:row.seq,deleteBatch:newCmdId()});
  return checkCommand(ops);
}
/**
 * 일정 줄 2a (Codex FIX 10; 3차 FIX 3, 원칙 C): the topmost 일정 under the tasks being deleted that are not chosen themselves
 * (an 일정's own 하위 go with it). One id (a line's 지우기) or the chosen ones (고르기).
 */
export function subEventRoots(rows:readonly TuTask[],ids:string|readonly string[]):TuTask[]{
  const chosen=new Set(typeof ids==='string'?[ids]:ids),out:TuTask[]=[],seen=new Set<string>();
  const walk=(p:string)=>{for(const c of children(rows,p)){
    if(seen.has(c.id) || chosen.has(c.id))continue;seen.add(c.id);
    if(isEventStored(c))out.push(c);else walk(c.id);}};
  for(const id of chosen)walk(id);
  return out;
}
export function batchTasks(data:Data,ids:readonly string[],action:'done'|'delete',today=localToday()):TuOp[]{
  const deleteBatch=newCmdId();
  // P2: 끝냄 leaves an 이정표 or an 일정 out (no done check; the stored marker, flag or not); 지우기 takes it.
  return checkCommand([...new Set(ids)].filter(id=>action==='delete' || !noCheckStored(data.getTask(id))).map((id):TuOp=>{
    const row=data.getTask(id);if(!row || row.deleted_at)throw new RangeError('고른 할 일을 찾을 수 없습니다.');
    if(action==='delete')return {...head(id),base:row.seq,kind:'task.delete',deleteBatch};
    return {...head(id),base:row.seq,kind:'task.set',group:'done',value:{status:'done',percent:100,done_on:today}};
  }));
}

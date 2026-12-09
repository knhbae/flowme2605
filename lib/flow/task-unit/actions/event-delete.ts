// 일정 줄 (Codex FIX 10; 3차 FIX 3; 4차 FIX 1·5): 지우기 [일정은 남기기]. Not on the first load (G-02): the sheet that offers it
// (components/flow/task-unit/actions/EventDeleteSheet.tsx) re-exports it, and both load when that sheet first opens.
import { localToday } from '../compute/dates';
import { compareOrder } from '../model/sort-key';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';
import { batchTasks, between, checkCommand, children, head, subEventRoots, visible, type Data } from './commands';

/**
 * 지우기 '일정은 남기기' (one line or the chosen ones): each kept 일정 moves up to where the highest task being deleted above it
 * was — under that task's parent right after it, or out to the top of its folder — and keeps its own date and time (3차 FIX 3:
 * no move, so a 소제목 stays without a date). Then the tasks go with the rest. One command, so one 되돌리기 puts all back.
 */
export function deleteKeepingEvents(data:Data,ids:string|readonly string[],today=localToday()):TuOp[]{
  const list=[...new Set(typeof ids==='string'?[ids]:ids)],chosen=new Set(list),rows=data.getTasks();
  for(const id of list){const row=data.getTask(id);if(!row || row.deleted_at)throw new RangeError('고른 할 일을 찾을 수 없습니다.');}
  const groups=new Map<string,{parent:string|null;folder:string|null;peers:TuTask[];after?:TuTask;events:TuTask[]}>();
  for(const e of subEventRoots(rows,list)){
    // The highest chosen task above it: everything below that one goes.
    let top:TuTask|undefined,p=e.parent_id?data.getTask(e.parent_id):undefined;const seen=new Set<string>();
    while(p && !seen.has(p.id)){seen.add(p.id);if(chosen.has(p.id))top=p;p=p.parent_id?data.getTask(p.parent_id):undefined;}
    if(!top)continue;
    const parent=top.parent_id,sameDay=top.do_unit===e.do_unit && top.do_date===e.do_date;
    const peers=parent?children(rows,parent):rows.filter(r=>visible(r) && !r.parent_id && r.folder_id===top!.folder_id &&
      r.do_unit===e.do_unit && r.do_date===e.do_date).sort(compareOrder);
    const after=parent || sameDay?top:peers.at(-1);
    const key=(parent??'~'+(top.folder_id??''))+'|'+e.do_unit+'|'+(e.do_date??'')+'|'+(after?.id??'');
    const g=groups.get(key)??{parent,folder:top.folder_id,peers,after,events:[]};g.events.push(e);groups.set(key,g);
  }
  const ops:TuOp[]=[];
  for(const g of groups.values()){
    const {keys,reorder}=between(data,g.peers,g.after,g.events.length);
    ops.push(...reorder);
    g.events.forEach((e,i)=>{
      ops.push({...head(e.id),kind:'task.set',base:e.seq,group:'parent',value:{parent_id:g.parent,sort_key:keys[i]}});
      // Codex 4차 FIX 1: out at the top it takes the folder of the task that is going, whatever line it is placed after
      // (a day with no other top line has none to read it from).
      if(!g.parent && e.folder_id!==g.folder)ops.push({...head(e.id),kind:'task.set',base:e.seq,group:'folder',value:{folder_id:g.folder}});
    });
  }
  return checkCommand([...ops,...batchTasks(data,list,'delete',today)]);
}

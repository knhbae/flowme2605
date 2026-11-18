import { groupValue } from '../model/groups';
import { newCmdId, newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';
import type { Inverse, Snapshot } from './idb';
import { localOp, value } from './memory-store';

function inverseFor(op:TuOp, row:TuTask | undefined, now:number): TuOp | undefined {
  const h = {id:op.id,at:now,opId:newOpId()};
  if (op.kind==='task.put') return {...h,kind:'task.delete',deleteBatch:newCmdId(),base:0};
  if (!row) return;
  switch(op.kind) {
    case 'task.set': return {...h,kind:'task.set',group:op.group,value:groupValue(row,op.group),base:row.seq} as TuOp;
    case 'task.move': return {...h,kind:'task.move',to:groupValue(row,'when'),sort_key:row.sort_key,base:row.seq,today:op.today,undoOf:op.opId};
    case 'task.delete': return {...h,kind:'task.restore'};
    case 'task.restore': return {...h,kind:'task.delete',deleteBatch:newCmdId(),base:row.seq};
  }
}
export function applyLocal(s:Snapshot,ops:readonly TuOp[],now:number,logUndo:boolean,edit?:string) {
  const inverse:Inverse = {ops:[],...(edit?{edit}:{})};
  for (const op of ops) {
    const row = value<TuTask>(s,'task',op.id);
    const back = inverseFor(op,row,now);
    const result=localOp(s,op,now);
    if (back && result.result!=='noop' && result.result!=='rejected') inverse.ops.unshift(back);
    if (op.kind==='task.move' && result.effect) inverse.move={id:op.opId,effect:result.effect};
  }
  if (logUndo && inverse.ops.length && (!edit || s.meta.undo.at(-1)?.edit!==edit)) s.meta.undo=[...s.meta.undo,inverse].slice(-100);
}

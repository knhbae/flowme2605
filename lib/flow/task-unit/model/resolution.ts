import type { TuDecision, TuDecisionContext } from './conflict';
import type { TuReopenOp } from './ops';
import type { TuConflict, TuMark } from './types';

export type ResolutionEffect={before:TuConflict;seq:number;device:string;copyId?:string};
export function reopenConflict(op:TuReopenOp,mark:TuMark,stamp:string,ctx:TuDecisionContext):TuDecision{
  const receipt=ctx.getResolution?.(op.undoOf);
  if(!receipt||receipt.undone||receipt.effect.device!==mark.d||receipt.effect.before.id!==op.id)return {result:'rejected',reason:'undo-missing'};
  const {before,copyId,seq}=receipt.effect;
  const row=ctx.getTask?.(before.entity_id);
  if(!row)return {result:'rejected',reason:'missing'};
  const competing=ctx.getOpenConflict?.(before.entity_id,before.grp);
  const current=ctx.getConflict?.(before.id);
  const copy=copyId?ctx.getTask?.(copyId):undefined;
  // Reopening must never erase a later resolution, later field edit or an edited copy.
  const field=row.groups[before.grp];
  if(row.deleted_at || (competing && competing.id!==before.id) ||
    (field && field.d!==mark.d && field.s>Math.max(seq,before.seq)) ||
    (copy && (copy.deleted_at || Object.values(copy.groups).some(m=>m.d!==mark.d) ||
      Array.from(ctx.tasks?.()??[]).some(t=>t.parent_id===copy.id && !t.deleted_at))) ||
    (!ctx.optimistic && (current?.seq!==seq || (field?.s??0)>seq || (copyId && copy?.seq!==seq))))return {result:'kept-other'};
  const update={seq:mark.s,updated_at:stamp};
  return {result:'applied',row:{...row,...before.kept,...update,groups:{...row.groups,[before.grp]:mark}},
    conflict:{...before,...update,resolved_at:null,resolution:null,resolved_by:null},
    ancestors:copy?[{...copy,...update,deleted_at:stamp,delete_batch:op.opId}]:[],undoneResolution:op.undoOf};
}

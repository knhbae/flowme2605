import type { TuOp } from '../model/ops';

/** The user's submitted text can differ from the version held by the server. */
export function submittedDetail(op:TuOp):string|undefined {
  switch(op.kind){
    case 'memo.put': return op.row.body;
    case 'memo.set': return op.value.body;
    case 'repeat.put':
    case 'repeat.split':
      return [op.row.title,op.row.memo,...(op.row.checklist??[]).map(item=>item.title)].filter(Boolean).join('\n');
    case 'occ.put': return [op.value.title_snapshot,op.value.memo].filter(Boolean).join('\n');
    case 'settings.set': return op.value.displayName;
    default: return undefined;
  }
}

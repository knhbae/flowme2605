import type { TuOp } from '../model/ops';
import { activeHeldOps, type TuJournalEntry } from '../model/store-port';
import { rowKey, type Snapshot } from './idb';

type Place = {folder_id?:string|null; parent_id?:string|null};

/** Only a known folder can narrow the publish guard. A move affects both the
 * server's previous folder and the local destination, including through a parent. */
export function folderHasUnsent(folder:string,s:Snapshot,journal:ReadonlyMap<string,TuJournalEntry>,
  pending:Iterable<{ops:readonly TuOp[]}>,staged:readonly TuOp[]):boolean {
  const source=s.rows.get(rowKey('folder',folder));
  if(!source || source.local || s.meta.state!=='moved')return true;
  function touches(place:Place):boolean {
    return place.folder_id===folder || !!place.parent_id && task(place.parent_id);
  }
  const visiting=new Set<string>();
  function task(id:string,creating=false):boolean {
    const entry=s.rows.get(rowKey('task',id));
    if(!entry)return !creating;
    if(visiting.has(id))return true;
    visiting.add(id);
    const result=touches(entry.value as Place) || !!entry.local?.server && touches(entry.local.server as Place);
    visiting.delete(id);
    return result;
  }
  function row(kind:'repeat'|'anchorSeries'|'dayMemo',id:string,creating=false){
    const entry=s.rows.get(rowKey(kind,id));
    return entry ? touches(entry.value as Place) || !!entry.local?.server && touches(entry.local.server as Place) : !creating;
  }
  function affects(op:TuOp):boolean {
    if(op.kind==='task.put')return touches(op.row)||task(op.id,true);
    if(op.kind==='task.set' && (op.group==='folder'||op.group==='parent') && touches(op.value))return true;
    // All other task edits use the position of the same task, regardless of its state.
    if(op.kind.startsWith('task.') || op.kind==='record.put')return task(op.id);
    switch(op.kind){
      case 'folder.put':case 'folder.set':case 'folder.delete':case 'folder.restore':return op.id===folder;
      case 'note.put':case 'note.undo':case 'note.delete':return op.target==='task'?task(op.id):row('repeat',op.id);
      case 'repeat.put':case 'repeat.split':return touches(op.row)||row('repeat',op.id,op.kind==='repeat.put');
      case 'repeat.stop':case 'repeat.delete':case 'repeat.restore':case 'occ.put':return row('repeat',op.id);
      case 'series.put':return touches(op.row)||row('anchorSeries',op.id,op.base===0);
      case 'series.delete':case 'series.restore':return row('anchorSeries',op.id);
      case 'memo.put':return touches(op.row)||row('dayMemo',op.id,true);
      case 'memo.set':return touches(op.value)||row('dayMemo',op.id);
      case 'memo.delete':case 'memo.restore':return row('dayMemo',op.id);
      case 'block.put':return task(op.targetId);
      case 'settings.set':return false;
      default:return true; // unknown scope (purge, conflict resolution, undo…)
    }
  }
  for(const [id,e] of journal)if(touches(e.place)||task(id,true))return true;
  for(const q of pending)if(q.ops.some(affects))return true;
  for(const q of s.outbox.values())if(q.ops.some(affects))return true;
  for(const h of s.held.values())if(h.source || h.previousEpoch || activeHeldOps(h).some(affects))return true;
  return staged.some(affects);
}

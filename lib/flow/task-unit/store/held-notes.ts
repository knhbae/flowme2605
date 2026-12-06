import type {TuOp} from '../model/ops';
import {legacyRecordNote, noteFields} from '../model/record-extra';
import {noteKey, occurrenceKey, type NoteTarget, type RecordNote} from '../model/stage3';
import type {TuHeldCommand} from '../model/store-port';
import {rowKey, type Snapshot} from './idb';

export const NOTE_DRAFT_LIMIT = 10;

export function noteDraft(command: Pick<TuHeldCommand,'ops'|'recoveryNote'>) {
  if(command.ops.length!==1)return;
  const op=command.ops[0];
  if(op.kind==='note.put' || op.kind==='note.delete' || op.kind==='note.undo')
    return {key:noteKey(op.target,op.id,op.day),text:op.kind==='note.put'?op.values.note??'':command.recoveryNote??''};
  const text=legacyRecordNote(op);
  if(text!==undefined && (op.kind==='record.put'||op.kind==='occ.put'))
    return {key:noteKey(op.kind==='record.put'?'task':'repeat',op.id,op.day),text};
}

/** Reconcile old IndexedDB entries too. Overflow stays copyable until the user releases it. */
export function organizeHeldNotes(s:Snapshot) {
  const groups=new Map<string,Set<string>>();
  for(const h of [...s.held.values()].sort((a,b)=>b.key-a.key)){
    const draft=noteDraft(h);
    if(!draft)continue;
    let group=groups.get(draft.key);
    if(!group){group=new Set();groups.set(draft.key,group);}
    if(group.has(draft.text)){s.held.delete(h.cmdId);continue;}
    group.add(draft.text);
    const overflow=group.size>NOTE_DRAFT_LIMIT;
    if(!!h.copyBeforeDiscard!==overflow)s.held.set(h.cmdId,{...h,copyBeforeDiscard:overflow});
  }
}

export function checkNoteCapacity(s:Snapshot,ops:readonly TuOp[]) {
  if(!s.held.size)return;
  for(const op of ops){
    if(op.kind!=='note.put' && op.kind!=='note.delete')continue;
    const draft=noteDraft({ops:[op]})!;
    const originals=new Set<string>();
    for(const h of s.held.values()){
      const saved=noteDraft(h);
      if(saved?.key===draft.key)originals.add(saved.text);
    }
    if(!originals.size)continue;
    for(const q of s.outbox.values()){
      const pending=noteDraft(q);
      if(pending?.key===draft.key)originals.add(pending.text);
    }
    if(originals.size>NOTE_DRAFT_LIMIT && !originals.has(draft.text))throw Error('note-draft-limit');
  }
}

export function hasPendingHeldNote(s: Pick<Snapshot, 'outbox'>, cmdId: string): boolean {
  for (const q of s.outbox.values()) if (q.resolvesHeld === cmdId) return true;
  return false;
}

export function savedNote(s:Snapshot,target:NoteTarget,id:string,day:string) {
  const confirmed=(key:string)=>{
    const row=s.rows.get(key);
    return row?.local?row.local.server:row?.value;
  };
  const note=confirmed(rowKey('recordNote',noteKey(target,id,day))) as RecordNote|undefined;
  const record=confirmed(rowKey(target==='task'?'record':'occurrence',occurrenceKey(id,day)));
  const legacy=record && 'deleted_at' in record && !record.deleted_at && 'ext' in record ? record.ext : undefined;
  const fields=noteFields(note,legacy);
  // fields: every confirmed field of that version (feel…), so a held-card save can keep what the person did not change (r4).
  return {expected:note?.version??null,text:fields.note??'',fields};
}

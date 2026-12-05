import { readRecordNoteFromExt, recordNoteLine } from '../model/record-extra';
import { noteKey, occurrenceKey, type NoteTarget, type RecordNote, type TuOccurrence } from '../model/stage3';
import type { TuDayRecord, TuRows } from '../model/types';
import type { TuExportScope } from './types';

type ExportedNote = { key:string; day:string; title:string; text:string };
/** One day's progress note after the merge: feel is true when the note carries 수월·적당·힘듦. */
export type MergedProgressNote = { key:string; target:NoteTarget; id:string; day:string; text:string; feel:boolean };

/**
 * The progress notes as they stand: the old one-line note kept in a day record's or an occurrence's ext, then the
 * independent record_notes row on top of it (a deleted row removes the old value too). 내보내기 and 찾기 read the same.
 */
export function mergeProgressNotes(rows:{ dayRecords:readonly TuDayRecord[]; occurrences?:readonly TuOccurrence[]; recordNotes?:readonly RecordNote[] }) {
  const notes = new Map<string,MergedProgressNote>();
  function add(target:NoteTarget, id:string, day:string, text:string|null|undefined, feel = false) {
    const key = noteKey(target,id,day);
    if (!text) { notes.delete(key); return; }
    notes.set(key,{key,target,id,day,text,feel});
  }
  for (const row of rows.dayRecords) add('task',row.task_id,row.day,readRecordNoteFromExt(row.ext));
  for (const row of rows.occurrences ?? []) add('repeat',row.repeat_id,row.day,readRecordNoteFromExt(row.ext));
  // An independent row supersedes the old value, including an explicit deletion.
  for (const row of rows.recordNotes ?? []) add(row.target_type,row.target_id,row.day,row.deleted_at ? null : recordNoteLine(row.fields),!!row.fields.feel);
  return notes;
}

export function progressNotesForText(rows:TuRows, scope:TuExportScope = {kind:'all'}) {
  const tasks = new Map(rows.tasks.map(t => [t.id,t]));
  const repeats = new Map(rows.repeats?.map(r => [r.id,r]));
  const occurrences = new Map(rows.occurrences?.map(o => [occurrenceKey(o.repeat_id,o.day),o]));
  const notes:ExportedNote[] = [];
  for (const {key,target,id,day,text} of mergeProgressNotes({dayRecords:rows.dayRecords,occurrences:[...occurrences.values()],recordNotes:rows.recordNotes}).values()) {
    const parent = target === 'task' ? tasks.get(id) : repeats.get(id);
    if (scope.kind === 'folder' && parent?.folder_id !== scope.folderId) continue;
    if (scope.kind === 'range' && (day < scope.from || day > scope.to)) continue;
    const title = parent?.title || (target === 'repeat' && occurrences.get(occurrenceKey(id,day))?.title_snapshot) || id;
    notes.push({key,day,title,text});
  }
  return notes.sort((a,b) => a.day.localeCompare(b.day) || a.key.localeCompare(b.key));
}

export function progressNoteLine(note:ExportedNote) {
  return '- '+note.day+' · '+note.title+' · '+note.text;
}

import { readRecordNoteFromExt, recordNoteLine } from '../model/record-extra';
import { noteKey, occurrenceKey, type NoteTarget } from '../model/stage3';
import type { TuRows } from '../model/types';
import type { TuExportScope } from './types';

type ExportedNote = { key:string; day:string; title:string; text:string };

export function progressNotesForText(rows:TuRows, scope:TuExportScope = {kind:'all'}) {
  const tasks = new Map(rows.tasks.map(t => [t.id,t]));
  const repeats = new Map(rows.repeats?.map(r => [r.id,r]));
  const occurrences = new Map(rows.occurrences?.map(o => [occurrenceKey(o.repeat_id,o.day),o]));
  const notes = new Map<string,ExportedNote>();
  function add(target:NoteTarget, id:string, day:string, text:string|null|undefined) {
    const key = noteKey(target,id,day);
    if (!text) { notes.delete(key); return; }
    const parent = target === 'task' ? tasks.get(id) : repeats.get(id);
    if (scope.kind === 'folder' && parent?.folder_id !== scope.folderId) return;
    if (scope.kind === 'range' && (day < scope.from || day > scope.to)) return;
    const title = parent?.title || (target === 'repeat' && occurrences.get(occurrenceKey(id,day))?.title_snapshot) || id;
    notes.set(key,{key,day,title,text});
  }
  for (const row of rows.dayRecords) add('task',row.task_id,row.day,readRecordNoteFromExt(row.ext));
  for (const row of occurrences.values()) add('repeat',row.repeat_id,row.day,readRecordNoteFromExt(row.ext));
  // An independent row supersedes the old value, including an explicit deletion.
  for (const row of rows.recordNotes ?? []) add(row.target_type,row.target_id,row.day,row.deleted_at ? null : recordNoteLine(row.fields));
  return [...notes.values()].sort((a,b) => a.day.localeCompare(b.day) || a.key.localeCompare(b.key));
}

export function progressNoteLine(note:ExportedNote) {
  return '- '+note.day+' · '+note.title+' · '+note.text;
}

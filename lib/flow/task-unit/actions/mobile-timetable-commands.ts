// 모바일 시간표 (11/30, mockup v8): the write sheet's '+ 새 할 일 쓰기' saves one line of the chosen folder on that day with
// the slot's time — an ordinary task.put, the same row a line written in the list makes (no new op kind, no server change).
import { newOpId, newTaskId } from '../model/ids';
import { clipTuText, TU_TITLE_LIMIT } from '../model/limits';
import type { TuOp } from '../model/ops';
import { compareOrder, keyBetween } from '../model/sort-key';
import type { TuStore } from '../model/store-port';
import { checkCommand } from './commands';

export type TimetableWriteResult = { ok: true; id: string; title: string; ops: TuOp[] } | { ok: false; reason: 'empty' | 'full' | 'folder' };

/** One line: the text on one row (pasted line breaks become spaces), clipped to the title limit. */
export function writeTitle(text: string): string {
  return clipTuText(text.replace(/\s*[\r\n]+\s*/g, ' ').trim(), TU_TITLE_LIMIT).trim();
}

/** The new line goes last among that folder's lines of that day, as a line added at the end of the folder group. */
export function buildTimetableWrite(
  data: Pick<TuStore, 'getTasks' | 'deviceId'> & Partial<Pick<TuStore, 'getFolders'>>,
  input: { text: string; folderId: string | null; day: string; time: string },
): TimetableWriteResult {
  const title = writeTitle(input.text);
  if (!title) return { ok: false, reason: 'empty' };
  // A folder gone meanwhile (a new folder's 되돌리기, Codex 12/1 FIX 2): no task.put names it.
  if (input.folderId && data.getFolders && !data.getFolders().some(f => f.id === input.folderId && !f.deleted_at)) return { ok: false, reason: 'folder' };
  const peers = data.getTasks().filter(t => !t.deleted_at && !t.parent_id && t.folder_id === input.folderId
    && t.do_unit === 'day' && t.do_date === input.day).sort(compareOrder);
  const sort_key = keyBetween(peers.at(-1)?.sort_key ?? null, null, data.deviceId.slice(-2));
  if (!sort_key) return { ok: false, reason: 'full' };
  const id = newTaskId();
  const ops = checkCommand([{
    kind: 'task.put', id, opId: newOpId(), at: Date.now(),
    row: { title, folder_id: input.folderId, parent_id: null, do_unit: 'day', do_date: input.day, do_time: input.time, due_date: null, sort_key },
  }]);
  return { ok: true, id, title, ops };
}

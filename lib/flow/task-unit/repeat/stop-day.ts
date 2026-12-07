// What a repeat taken away with its 묶음 or its folder becomes (r4 rule 4, Codex r3 P0-05; r5c, Codex r5b browser P1 1): one
// holding a record stops, one with none goes to the trash in the same delete batch. Used by 묶음 빼기 (FolderV2Detail) and by
// 폴더 지우기 → 할 일도 같이 지우기 (store deleteFolder), so both take a repeat away the same way. The ordinary 반복 그만두기
// (repeat/commands stopSeries) picks its own day and does not use this.
import type { TuOp } from '../model/ops';
import type { TuOccurrence, TuRepeat } from '../model/types';

type Notes = readonly { target_type: string; target_id: string; day: string; deleted_at: string | null }[];

/**
 * The day a repeat holding a record (a live round row or record note, any day) stops on instead of being deleted: always today
 * (r5d, Codex r5c: a round of today holding only a memo stayed a to-do under '폴더 없음' when it stopped tomorrow), never
 * before its start. Its rows stay on it; from that day it has no round to do (repeat/projection). Null: it holds none.
 */
export function repeatStopDay(r: Pick<TuRepeat, 'id' | 'start_date'>, occurrences: readonly Pick<TuOccurrence, 'repeat_id' | 'day' | 'deleted_at'>[],
  notes: Notes, today: string): string | null {
  const held = occurrences.some(o => o.repeat_id === r.id && !o.deleted_at)
    || notes.some(n => n.target_type === 'repeat' && n.target_id === r.id && !n.deleted_at);
  if (!held) return null;
  return today > r.start_date ? today : r.start_date;
}

/** The ops taking a folder's running repeats away with it: stopped (repeatStopDay) or deleted in `deleteBatch`. */
export function folderRepeatOps(repeats: readonly TuRepeat[], occurrences: readonly Pick<TuOccurrence, 'repeat_id' | 'day' | 'deleted_at'>[], notes: Notes,
  folderId: string, deleteBatch: string, today: string, head: (id: string) => { id: string; opId: string; at: number }): TuOp[] {
  return repeats.filter(r => r.folder_id === folderId && !r.deleted_at && !r.stopped_on).map(r => {
    const day = repeatStopDay(r, occurrences, notes, today);
    return (day ? { ...head(r.id), kind: 'repeat.stop', base: r.seq, day } : { ...head(r.id), kind: 'repeat.delete', base: r.seq, deleteBatch }) as TuOp;
  });
}

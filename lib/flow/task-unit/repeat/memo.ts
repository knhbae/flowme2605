// 반복 메모 두 가지 (답 8, 12/1): the series memo is '모든 회차' (tu_repeats_v1.memo) and a round's own memo is '이번만'
// (tu_occurrences_v1.memo), shown under it. Until 12/1 a round's memo replaced the series memo for that round; production had
// no round with a memo when the meaning changed (총괄 read, 12/1), so no data moves.
import { clipTuText, TU_MEMO_LIMIT } from '../model/limits';
import type { TuOccurrence, TuRepeat } from '../model/types';

const clean = (text: string | null | undefined): string | null => {
  const t = (text ?? '').trim();
  return t ? t : null;
};

/** Both memos of a round: '모든 회차' and '이번만' (a detached or deleted round has no 이번만). */
export function roundMemos(series: Pick<TuRepeat, 'memo'>, occurrence?: Pick<TuOccurrence, 'memo' | 'status' | 'deleted_at'> | null): { all: string | null; once: string | null } {
  const live = occurrence && !occurrence.deleted_at && occurrence.status !== 'detached';
  const all = clean(series.memo), once = live ? clean(occurrence.memo) : null;
  // A round memo written under the old meaning as a copy of the series memo is not a second note.
  return { all, once: once === all ? null : once };
}

/**
 * A round moved off as its own task keeps both memos, the series one first. When the two together pass the memo limit, the
 * round's own memo is kept whole and only the copied series memo is shortened (Codex detail-move P1 4): the series memo stays
 * on the repeat, while the round's memo has no other place to be read.
 */
export function detachedMemo(series: Pick<TuRepeat, 'memo'>, occurrence?: Pick<TuOccurrence, 'memo'> | null): string | null {
  const all = clean(series.memo), own = clean(occurrence?.memo), once = own === all ? null : own;
  if (!all || !once) {
    const one = all ?? once;
    return one ? clipTuText(one, TU_MEMO_LIMIT) : null;
  }
  const joined = all + '\n' + once;
  if (clipTuText(joined, TU_MEMO_LIMIT) === joined) return joined;
  const room = TU_MEMO_LIMIT - [...once].length - 1;
  if (room <= 0) return clipTuText(once, TU_MEMO_LIMIT);
  const head = clipTuText(all, room).trim();
  return head ? head + '\n' + once : once;
}

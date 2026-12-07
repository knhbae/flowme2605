// 반복 메모 두 가지 (답 8, 12/1): the series memo is '모든 회차' (tu_repeats_v1.memo) and a round's own memo is '이번만'
// (tu_occurrences_v1.memo), shown under it. Until 12/1 a round's memo replaced the series memo for that round; production had
// no round with a memo when the meaning changed (총괄 read, 12/1), so no data moves.
import { clipTuText, TU_MEMO_LIMIT } from '../model/limits';
import type { TuOccurrence, TuRepeat } from '../model/types';

/**
 * 시각 알림 r4 원칙 5 (Codex r3 P1-3): the characters a memo is trimmed of at both ends — exactly what String.prototype.trim
 * removes (25, U+3000 included). 01 tu_alarm_rounds_v1 btrims the same set (alarm-sql-static.test.ts holds them equal), so the
 * app and the server pick the same round after a split.
 */
export const MEMO_TRIM_CHARS = '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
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

export const DETACH_MEMO_TOO_LONG = '모든 회차 메모와 이번만 메모를 합치면 20,000자가 넘어서 이 회차를 따로 옮길 수 없어요. 메모를 조금 줄인 뒤 다시 옮겨 주세요.';

/**
 * A round moved off as its own task keeps both memos whole, the series one first. No text is ever dropped (Codex a2a38062
 * FIX 3): when the two together pass a task memo's limit (20,000, the DB check on flowme_private.tu_tasks_v1.memo), the move is refused
 * with DETACH_MEMO_TOO_LONG and nothing changes. Each memo alone always fits.
 */
export function detachedMemo(series: Pick<TuRepeat, 'memo'>, occurrence?: Pick<TuOccurrence, 'memo'> | null): string | null {
  const all = clean(series.memo), own = clean(occurrence?.memo), once = own === all ? null : own;
  const joined = all && once ? all + '\n' + once : all ?? once;
  if (joined && clipTuText(joined, TU_MEMO_LIMIT) !== joined) throw new RangeError(DETACH_MEMO_TOO_LONG);
  return joined;
}

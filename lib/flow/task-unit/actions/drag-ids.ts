// 오늘 화면 정리 2 — D5: the parts of the phone drag → timetable rules that the first load reads — the drag ids and lift
// rule (gestures.ts), the switch event and band words (TuToday), and the '그대로예요' note of a move (TaskActions). The
// rest (the rest timer, the cell under the finger, what a drop on a cell commits) is in drag-timetable.ts, which only the
// lazy drag view and timetables read (G-02, today2 r1). drag-timetable.ts re-exports these.
import { ownDated } from '../compute/subtask-own';
import type { TuTask, TuUnit } from '../model/types';

/** The window event the drag view sends when the finger has rested long enough (TuToday switches to [시간표]). */
export const TT_SWITCH_EVENT = 'flowme:tt-drag-switch';
/** The bottom thumb band's words (mockup s5a). */
export const DWELL_BAND_TEXT = '여기 잠깐 두면 시간표로';

/** A repeat row's drag id: this occurrence (the series id and the day). Task lines keep their task id. */
export function repeatDragId(repeatId: string, day: string): string {
  return 'rep|' + repeatId + '|' + day;
}
export type DragSubject = { kind: 'task'; id: string } | { kind: 'repeat'; repeatId: string; day: string };
export function readDragId(id: string): DragSubject {
  const m = /^rep\|(.+)\|(\d{4}-\d{2}-\d{2})$/.exec(id);
  return m ? { kind: 'repeat', repeatId: m[1], day: m[2] } : { kind: 'task', id };
}

/**
 * A repeat row lifts after the same 0.45 s press as a line (the old '끌기 잠금' is gone): an open occurrence, not while its
 * title is being written or a Korean syllable is composed, not on its buttons (끝냄, the time), never read-only.
 */
export function canLiftRepeat(s: { status: string | null | undefined; editing: boolean; composing: boolean; readOnly: boolean; onControl: boolean }): boolean {
  return (s.status ?? 'open') === 'open' && !s.editing && !s.composing && !s.readOnly && !s.onControl;
}

/**
 * 규칙 3 (질문 5, decided 12/4: they stay) and 12/4 rule A: the subtasks with a date of their own that stay where they are
 * when the tasks `ids` move to `to` — open, own-dated (with or without a time), under one of the moved tasks (at any depth),
 * not moved themselves, and not already on that same date.
 */
export function ownSubsLeft(tasks: readonly TuTask[], ids: readonly string[], to: { do_unit: TuUnit; do_date: string | null } | undefined): number {
  if (!to || !ids.length) return 0;
  const moved = new Set(ids), byId = new Map(tasks.map(t => [t.id, t]));
  const under = (t: TuTask) => {
    const seen = new Set<string>();
    for (let at = t.parent_id; at && !seen.has(at); at = byId.get(at)?.parent_id ?? null) {
      if (moved.has(at)) return true;
      seen.add(at);
    }
    return false;
  };
  let n = 0;
  for (const t of tasks) {
    if (t.deleted_at || t.status !== 'open' || moved.has(t.id) || !ownDated(t)) continue;
    if (to.do_unit === t.do_unit && to.do_date === t.do_date) continue;
    if (under(t)) n++;
  }
  return n;
}
/** The older name (PcTimePanel); the same count. */
export const timedSubsLeft = ownSubsLeft;
/** The toast's note: '날짜를 따로 정한 하위 2개는 그대로예요' (mockup subtask-rule-a-v2 s6), or null. */
export function staysNote(n: number): string | null {
  return n > 0 ? '날짜를 따로 정한 하위 ' + n + '개는 그대로예요' : null;
}

// 끝이 있는 폴더 §3 (12/10): a folder card's D-n. Its own file, no CSS (tests read it) and no compute/base-snap (G-02: the
// folder list is on the first load).
import { isBaseDay } from '../../../../lib/flow/task-unit/model/event-read';
import { daysBetween } from '../../../../lib/flow/task-unit/compute/dates';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

/** 끝이 있는 폴더 §3: a folder card's short D-n for its next 기준 날 ("D-24", "오늘", after the last "3일 지남"). */
export function cardBadges(tasks: readonly Pick<TuTask, 'deleted_at' | 'parent_id' | 'folder_id' | 'do_unit' | 'do_date' | 'own_values'>[], today: string): Map<string, string> {
  const days = new Map<string, string[]>();
  for (const t of tasks) if (!t.deleted_at && !t.parent_id && t.folder_id && t.do_unit === 'day' && t.do_date && isBaseDay(t)) days.set(t.folder_id, [...days.get(t.folder_id) ?? [], t.do_date]);
  const out = new Map<string, string>();
  for (const [id, list] of days) {
    const next = list.filter(d => d >= today).sort()[0], last = list.sort().at(-1)!;
    out.set(id, next ? (next === today ? '오늘' : 'D-' + daysBetween(today, next)) : daysBetween(last, today) + '일 지남');
  }
  return out;
}

// 메뉴 나무 v2 ②b (12/14): '끝낸 기록' moves to the 캘린더 — a past day shows its done items, and the week, month and board
// heads say how many were finished in that span.
// Codex ② r1 P1-4: one day key for both. A done item is counted on the day the 캘린더 lists it (its day mark and the day's
// list: a task's 할 날 incl. own-dated sub-tasks, a repeat occurrence's day), never on a done day the list does not show, so
// a 12/1 count always has rows on 12/1.
import { projectRepeats } from '../repeat/projection';
import type { TuTask } from '../model/types';
import type { TuOccurrence, TuRepeat } from '../model/stage3';

/**
 * Done rows the 캘린더 lists on days in [from, to]. `days` is the 캘린더's own index (calendarIndex(tasks, today, folderId,
 * false).days, the rows behind its day marks and lists); repeats use the same folder filter.
 */
export function calendarDoneCount(days: ReadonlyMap<string, readonly TuTask[]>, repeats: readonly TuRepeat[], occurrences: readonly TuOccurrence[],
  from: string, to: string, folderId: string | null, today: string): number {
  let count = 0;
  for (const [date, rows] of days) {
    if (date < from || date > to) continue;
    for (const row of rows) if (row.status === 'done') count++;
  }
  for (const row of projectRepeats(repeats, occurrences, from, to, today)) {
    if (row.unit !== 'day' || row.status !== 'done' || row.day < from || row.day > to) continue;
    if (folderId && row.repeat.folder_id !== folderId) continue;
    count++;
  }
  return count;
}

/** The head's words: 'N개 끝냄', or nothing when none were finished. */
export function doneCountLabel(count: number): string {
  return count > 0 ? count + '개 끝냄' : '';
}

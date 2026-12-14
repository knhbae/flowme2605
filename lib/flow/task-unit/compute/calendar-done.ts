// 메뉴 나무 v2 ②b (12/14): '끝낸 기록' moves to the 캘린더 — a past day shows its done items, and the week and month heads
// say how many were finished in that span. Counted from the same items as 끝낸 기록 (completedHistoryItems), by done day.
import type { FinishedItem } from './completed';

/** Finished items whose done day falls in [from, to]; with a folder, only that folder's. Items without a done day are not counted. */
export function doneCountBetween(items: readonly FinishedItem[], from: string, to: string, folderId?: string | null): number {
  let count = 0;
  for (const item of items) {
    if (!item.doneDay || item.doneDay < from || item.doneDay > to) continue;
    if (folderId && item.target.folderId !== folderId) continue;
    count++;
  }
  return count;
}

/** The head's words: 'N개 끝냄', or nothing when none were finished. */
export function doneCountLabel(count: number): string {
  return count > 0 ? count + '개 끝냄' : '';
}

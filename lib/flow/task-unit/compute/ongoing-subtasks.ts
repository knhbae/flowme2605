// 오늘 화면 정리 2 — D1(하는 중 할 일의 하위): pure helpers for subtask listing, 3-row folding, own date/time labels,
// and subtask creation through the existing task.put command path (newTaskPlace + insertionKeys + checkCommand).
import { checkCommand } from '../actions/commands';
import { insertionKeys } from '../actions/insertion';
import { newTaskPlace } from '../actions/placement';
import { addDays, isTuDate, startOfWeek } from './dates';
import { isImeComposing, type ImeEventLike } from './line-input';
import { ownDated } from './subtask-own';
import { slashDay } from './today-d4';
import { newOpId, newTaskId } from '../model/ids';
import { clipTuText, TU_TITLE_LIMIT } from '../model/limits';
import type { TuOp } from '../model/ops';
import { compareOrder } from '../model/sort-key';
import type { TuStore } from '../model/store-port';
import type { TuTask } from '../model/types';

/** Today '하는 중' section shows up to 3 subtask rows under an ongoing item; more fold behind 'n개 더'. */
export const ONGOING_SUBTASK_LIMIT = 3;

/** Subtitle on the ongoing sheet's full-width '자세히 보기' row (mockup today2-v2.html s4sheet). */
export const ONGOING_DETAIL_SUB = '날짜 · 폴더 · 기록 · 링크';

/** Live subtasks directly under `parentId`, in list order. */
export function ongoingSubtasks(all: readonly TuTask[], parentId: string): TuTask[] {
  return all.filter(t => t.parent_id === parentId && !t.deleted_at).sort(compareOrder);
}

/** Done/total count for a subtask list; label is '' when there are no subtasks. */
export function ongoingSubtaskProgress(subtasks: readonly Pick<TuTask, 'status'>[]): {
  done: number;
  total: number;
  label: string;
} {
  const total = subtasks.length;
  const done = subtasks.filter(t => t.status === 'done').length;
  return { done, total, label: total ? `${done}/${total}` : '' };
}

/** Slice subtasks for the Today ongoing row (3 visible by default, rest behind 'n개 더'). */
export function visibleOngoingSubtasks<T>(
  subtasks: readonly T[],
  expanded: boolean,
  limit = ONGOING_SUBTASK_LIMIT,
): { shown: readonly T[]; hiddenCount: number; canCollapse: boolean } {
  if (subtasks.length <= limit) return { shown: subtasks, hiddenCount: 0, canCollapse: false };
  if (expanded) return { shown: subtasks, hiddenCount: 0, canCollapse: true };
  return { shown: subtasks.slice(0, limit), hiddenCount: subtasks.length - limit, canCollapse: false };
}

/**
 * 오늘 화면 정리 3 (12/5, 하위는 한 화면에 한 번): a subtask with its own later day ('따로 정하기', after today) is listed on
 * that day's list (SubDayRows), so the 하는 중 row keeps only the others (no own date, today, earlier) and sums the rest up.
 */
export function splitOngoingSubtasks<T extends Pick<TuTask, 'parent_id' | 'do_unit' | 'do_date'>>(subtasks: readonly T[], today: string): { here: T[]; later: T[] } {
  const here: T[] = [], later: T[] = [];
  for (const s of subtasks) (ownDated(s) && s.do_unit === 'day' && isTuDate(s.do_date ?? '') && s.do_date! > today ? later : here).push(s);
  return { here, later };
}

/** The one line in their place: '하위 1/2 · 다음 12/7 책 B' (all subtasks counted; the next open later one by day and time). */
export function ongoingLaterSummary(
  all: readonly Pick<TuTask, 'status'>[],
  later: readonly Pick<TuTask, 'status' | 'do_date' | 'do_time' | 'title' | 'sort_key' | 'id'>[],
): string {
  const progress = ongoingSubtaskProgress(all);
  const next = later.filter(t => t.status !== 'done' && t.do_date)
    .sort((a, b) => a.do_date!.localeCompare(b.do_date!) || (a.do_time ?? '99').localeCompare(b.do_time ?? '99') || compareOrder(a, b))[0];
  return '하위 ' + progress.label + (next ? ' · 다음 ' + slashDay(next.do_date!) + ' ' + (next.title.trim() || '제목 없음') : '');
}

/** Label for collapsed subtasks under an ongoing row: '2개 더', or null when none are hidden. */
export function ongoingSubtaskMoreLabel(hiddenCount: number): string | null {
  return hiddenCount > 0 ? `${hiddenCount}개 더` : null;
}

/**
 * Small date/time label under a subtask row when it has its own date ('따로 정하기'):
 * e.g. '오늘 14:00', '내일 09:30', '12/4 14:00', '이번 주', '다음 주', '12월'. Null when following its parent.
 */
export function subtaskOwnWhenLabel(
  task: Pick<TuTask, 'parent_id' | 'do_unit' | 'do_date' | 'do_time'>,
  today: string,
): string | null {
  if (!ownDated(task) || !task.do_date || !isTuDate(task.do_date)) return null;
  const time = task.do_time ? ' ' + task.do_time.slice(0, 5) : '';
  if (task.do_unit === 'day') {
    if (task.do_date === today) return '오늘' + time;
    if (task.do_date === addDays(today, 1)) return '내일' + time;
    return slashDay(task.do_date) + time;
  }
  if (task.do_unit === 'week') {
    const week = startOfWeek(today);
    if (task.do_date === week) return '이번 주';
    if (task.do_date === addDays(week, 7)) return '다음 주';
    return slashDay(task.do_date) + ' 주';
  }
  if (task.do_unit === 'month') return Number(task.do_date.slice(5, 7)) + '월';
  if (task.do_unit === 'year') return task.do_date.slice(0, 4) + '년';
  return null;
}

/** Single-line cleaning matching TuLine's title cleaning + 2,000-char limit. */
export function cleanSubtaskDraft(raw: string): string {
  const cleaned = raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '');
  return clipTuText(cleaned, TU_TITLE_LIMIT);
}

/**
 * Builds the exact same task.put (+ optional reorder) ops as normal subtask creation (newTaskPlace + insertionKeys).
 * Returns null when the cleaned title is empty.
 */
export function buildOngoingSubtaskCreateOps(
  data: Pick<TuStore, 'getTasks' | 'deviceId'>,
  parentId: string,
  rawTitle: string,
  at = Date.now(),
): { id: string; title: string; ops: TuOp[] } | null {
  const title = cleanSubtaskDraft(rawTitle).trim();
  if (!title) return null;
  const siblings = ongoingSubtasks(data.getTasks(), parentId);
  const { keys, reorder } = insertionKeys(1, siblings.at(-1)?.sort_key ?? null, [], data.deviceId.slice(-2));
  const place = newTaskPlace({
    parent_id: parentId,
    folder_id: null,
    do_unit: 'none',
    do_date: null,
    do_time: null,
    sort_key: keys[0],
  });
  const id = newTaskId();
  const putOp: TuOp = { kind: 'task.put', id, opId: newOpId(), at, row: { ...place, title } };
  return { id, title, ops: checkCommand([...reorder, putOp]) };
}

/** True only for a plain Enter key outside Korean/IME composition (same guard as use-line-keys). */
export function shouldSubmitSubtaskKey(
  event: ImeEventLike & { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean },
  composing: boolean,
): boolean {
  if (isImeComposing(event, composing)) return false;
  return event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
}

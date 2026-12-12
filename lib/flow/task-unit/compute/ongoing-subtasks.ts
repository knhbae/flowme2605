// 오늘 화면 정리 2 — D1(하는 중 할 일의 하위): pure helpers for subtask listing, 3-row folding, own date/time labels,
// and subtask creation through the existing task.put command path (newTaskPlace + insertionKeys + checkCommand).
import { checkCommand } from '../actions/commands';
import { isEventRow } from '../model/event-read';
import { insertionKeys } from '../actions/insertion';
import { newTaskPlace } from '../actions/placement';
import { addDays, isTuDate, startOfWeek } from './dates';
import { isImeComposing, type ImeEventLike } from './line-input';
import { formatSlotStarts } from './line-time';
import { isOpenOngoing } from '../model/ongoing-read';
import { clockMinutes, type TuTimeBlock } from '../model/time-blocks';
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
  const counted = subtasks.filter(t => !isEventRow(t)); // 일정 줄 2a: an 일정 is not counted
  const total = counted.length;
  const done = counted.filter(t => t.status === 'done').length;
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
export function splitOngoingSubtasks<T extends SlotSub>(subtasks: readonly T[], today: string, blocks: readonly TuTimeBlock[] = []): { here: T[]; later: T[] } {
  const here: T[] = [], later: T[] = [];
  // fix1 P1-4: by all its slot days (own day and time blocks), as a task: later only when every one is after today.
  for (const s of subtasks) { const first = subtaskSlots(s, blocks)[0]; (first && first.day > today ? later : here).push(s); }
  return { here, later };
}

/** The one line in their place: '하위 1/2 · 다음 12/7 책 B' (all subtasks counted; the next open later one by day and time). */
export function ongoingLaterSummary(
  all: readonly Pick<TuTask, 'status'>[],
  later: readonly (SlotSub & Pick<TuTask, 'status' | 'title' | 'sort_key'>)[],
  blocks: readonly TuTimeBlock[] = [],
): string {
  const progress = ongoingSubtaskProgress(all);
  const next = nextLaterSubtask(later, blocks);
  return '하위 ' + progress.label + (next ? ' · 다음 ' + slashDay(next.s.day) + ' ' + (next.t.title.trim() || '제목 없음') : '');
}

export function nextLaterSubtask(later: readonly (SlotSub & Pick<TuTask, 'status' | 'title' | 'sort_key'>)[], blocks: readonly TuTimeBlock[]) {
  return later.flatMap(t => { const s = t.status !== 'done' ? subtaskSlots(t, blocks)[0] : undefined; return s ? [{ t, s }] : []; })
    .sort((a, b) => a.s.day.localeCompare(b.s.day) || (a.s.start ?? 9999) - (b.s.start ?? 9999) || compareOrder(a.t, b.t))[0];
}

type SlotSub = Pick<TuTask, 'id' | 'parent_id' | 'do_unit' | 'do_date' | 'do_time'>;
/**
 * fix1 P1-4: the days a 하위 할 일 is planned on — its own day ('따로 정하기', with its time) and its live time blocks — read
 * the way a task's are (blockRowsOn, plannedAheadIds), not its representative date alone. Earliest first.
 */
export function subtaskSlots(sub: SlotSub, blocks: readonly TuTimeBlock[]): { day: string; start: number | null }[] {
  const out: { day: string; start: number | null }[] = [];
  if (ownDated(sub) && sub.do_unit === 'day' && isTuDate(sub.do_date ?? '')) out.push({ day: sub.do_date!, start: clockMinutes(sub.do_time) });
  for (const b of blocks) if (!b.deleted_at && b.target_type === 'task' && b.target_id === sub.id) out.push({ day: b.day, start: b.start_min });
  return out.sort((a, b) => a.day.localeCompare(b.day) || (a.start ?? -1) - (b.start ?? -1));
}
/**
 * fix1 P1-4: the small when of a 하위 row under a 하는 중 — its slots today first ('오늘 19:00', '오늘 09:00 · 19:00'), else
 * its next day ahead ('내일 19:00', '12/12 19:00'), else its own date as before (subtaskOwnWhenLabel: '12/8 09:00', '이번 주').
 */
export function subtaskWhenLabel(sub: SlotSub, blocks: readonly TuTimeBlock[], today: string): string | null {
  const slots = subtaskSlots(sub, blocks);
  const on = slots.filter(s => s.day === today);
  const ahead = on.length ? on : slots.filter(s => s.day > today).filter((s, _i, all) => s.day === all[0].day);
  if (!ahead.length) return subtaskOwnWhenLabel(sub, today);
  const day = ahead[0].day, starts = ahead.flatMap(s => s.start === null ? [] : [s.start]);
  const word = day === today ? '오늘' : day === addDays(today, 1) ? '내일' : slashDay(day);
  return starts.length ? word + ' ' + formatSlotStarts(starts) : word;
}
/**
 * fix1 P1-5: whether 기록하기 on this task's timetable block opens a 하는 중's record window — a 하는 중 itself, or a 하위 할 일
 * whose task above is one (the window above opens with it chosen, as the 하위 menu's 기록하기 does). Phone sheet and PC menu.
 */
type OngoingPart = Pick<TuTask, 'parent_id' | 'status' | 'deleted_at' | 'ext'>;
export function recordsInOngoing(task: OngoingPart, getTask: (id: string) => OngoingPart | undefined): boolean {
  if (task.deleted_at || task.status !== 'open') return false;
  if (isOpenOngoing(task)) return true;
  const above = task.parent_id ? getTask(task.parent_id) : undefined;
  return !!above && isOpenOngoing(above);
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

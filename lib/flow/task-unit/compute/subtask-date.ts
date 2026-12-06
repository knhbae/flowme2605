// 자세히·옮기기 v1 (묶음 5, 12/1 밤) 5절 & 규칙 A (12/4): a subtask's date. By default it follows the task above it ('위를 따라요');
// only 자세히 sets it apart ('따로 정하기') or puts it back ('위를 따르기'). No new field: a subtask follows when its own placement is
// the inherited one (do_unit 'none', no date, no time), and has its own date otherwise. Moving the task above (transferTasks) never
// moves its subtasks, so an own date stays put.
// A subtask with its own date shows on that day's list and timetable with '↳ 위 제목' (규칙 A). Pure, no UI.
import type { TuTask, TuWhen } from '../model/types';
import { addDays } from './dates';
import { compareOrder } from '../model/sort-key';
import { blockKey, buildTaskBlocks } from './today-window';

import {
  followParentOp, followsParent, otherDaySubtasksLabel, ownDated, ownDateOp, ownDatedSubtasks,
  subRowWhenLabel, subtaskTail, type OwnDatedSub,
} from './subtask-own';
export {
  followParentOp, followsParent, otherDaySubtasksLabel, ownDated, ownDateOp, ownDatedSubtasks,
  subRowWhenLabel, subtaskTail, type OwnDatedSub,
} from './subtask-own';
/** '보고서 초안 › 1단계 범위 적기'. */
export function subtaskTitle(parentTitle: string, title: string): string {
  return (parentTitle.trim() || '제목 없음') + ' › ' + (title.trim() || '제목 없음');
}

/** 오늘 화면 정리 2 — D5: the notice after a subtask got its own day (and time) — "'관리실에 전화하기' 오늘 14:00에 놓았어요". */
export function ownTimeText(title: string, day: string, time: string | null, today: string): string {
  const d = day === today ? '오늘' : day === addDays(today, 1) ? '내일' : Number(day.slice(5, 7)) + '월 ' + Number(day.slice(8, 10)) + '일';
  const t = title.trim() || '제목 없음';
  return time ? `'${t}' ${d} ${time.slice(0, 5)}에 놓았어요` : `'${t}' ${d}로 정했어요`;
}
/** Its second line: only this subtask moved; the task above stays. */
export const OWN_TIME_SUB = '이 하위만 따로 정했어요';

/**
 * Rule A (12/4): subtasks that show on one day block (unit + date) as their own standalone rows: own-dated on that block,
 * A child on this date is already inline when its immediate parent is in the block's tree.
 * A parent on another date can be folded out even when the root is here.
 */
export function ownDatedOn(tasks: readonly TuTask[], unit: TuWhen['do_unit'], date: string | null, shownParents?: ReadonlySet<string>): OwnDatedSub[] {
  if (!date || unit === 'none') return [];
  const parents = shownParents ?? new Set(buildTaskBlocks(tasks, []).get(blockKey(unit, date))?.unfiled.map(l => l.task.id));
  return ownDatedSubtasks(tasks).filter(s => s.task.do_unit === unit && s.task.do_date === date && !parents.has(s.parent.id));
}
/**
 * The timetable's part (phone timetableDay / PC time grid): own-dated subtasks with a time on that day, as blocks in the
 * root's folder titled with the subtask's own name first and a small '하위 · 위 할 일' (`subLabel`; D3, was '위 › 하위' so a
 * narrow block shows the subtask's name). They are task blocks like any other (a drag is a task.move on the subtask).
 */
export function ownDatedTimedOn(tasks: readonly TuTask[], day: string): { task: TuTask; title: string; subLabel: string; folderId: string | null }[] {
  return ownDatedSubtasks(tasks)
    .filter(s => s.task.do_unit === 'day' && s.task.do_date === day && !!s.task.do_time)
    .map(s => ({ task: s.task, title: s.task.title.trim() || '제목 없음', subLabel: subtaskTail(s.parent.title), folderId: s.root.folder_id }));
}
/**
 * 오늘 화면 정리 2 — D5 (규칙 3): the subtasks an empty timetable cell on `day` may take — open ones that follow a task of
 * that day (through any following levels) and ones with their own date there but no time yet — with their '하위 · 위' line.
 * Timed ones are blocks already; a task above that is done, skipped or gone leaves its subtasks out.
 */
export function subCandidatesOn(tasks: readonly TuTask[], day: string): { task: TuTask; subLabel: string }[] {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const out: { task: TuTask; subLabel: string }[] = [];
  for (const t of tasks) {
    if (!t.parent_id || t.deleted_at || t.status !== 'open') continue;
    const parent = byId.get(t.parent_id);
    if (!parent || parent.deleted_at || parent.status !== 'open') continue;
    if (ownDated(t)) {
      if (t.do_unit === 'day' && t.do_date === day && !t.do_time) out.push({ task: t, subLabel: subtaskTail(parent.title) });
      continue;
    }
    if (!followsParent(t)) continue;
    let holder: TuTask | undefined = parent;
    const seen = new Set<string>();
    while (holder && followsParent(holder) && !seen.has(holder.id)) { seen.add(holder.id); holder = holder.parent_id ? byId.get(holder.parent_id) : undefined; }
    if (holder && !holder.deleted_at && holder.status === 'open' && holder.do_unit === 'day' && holder.do_date === day)
      out.push({ task: t, subLabel: subtaskTail(parent.title) });
  }
  return out.sort((a, b) => compareOrder(a.task, b.task));
}
/** D5: where a subtask shows — its own place, else that of the nearest task above with one (through following levels). */
export function subPlaceOf(task: Pick<TuTask, 'parent_id' | 'do_unit' | 'do_date' | 'do_time'>, getTask: (id: string) => TuTask | undefined):
  Pick<TuTask, 'do_unit' | 'do_date' | 'do_time'> | null {
  if (ownDated(task)) return task;
  const seen = new Set<string>();
  let at = task.parent_id ? getTask(task.parent_id) : undefined;
  while (at && followsParent(at) && !seen.has(at.id)) { seen.add(at.id); at = at.parent_id ? getTask(at.parent_id) : undefined; }
  return at && at.do_unit !== 'none' && at.do_date ? { do_unit: at.do_unit, do_date: at.do_date, do_time: null } : null;
}
/** D5 (mockup s3menu '하위 할 일 · 이사 준비 · 오늘'): the words of subPlaceOf, as subRowWhenLabel says them on today's list. */
export function subWhenWords(task: Pick<TuTask, 'parent_id' | 'do_unit' | 'do_date' | 'do_time'>, getTask: (id: string) => TuTask | undefined, today: string): string | null {
  const at = subPlaceOf(task, getTask);
  return at && task.parent_id ? subRowWhenLabel({ parent_id: task.parent_id, ...at }, today, true) : null;
}

// 폴더 없음 화면 (12/8, mockup today-folder-head-v2 ③·⑤): what the '폴더 없음' page and the folder list's '폴더 없음 N' row
// show. Built over the blocks the folder tab already has (buildTaskBlocks: a task whose folder is gone is unfiled there too)
// and the today screen's own 밀린 일 rule (overdueList); nothing is saved or reordered here.
import { periodEnd, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { overdueList } from '../../../../lib/flow/task-unit/compute/overdue';
import { blockKey, type TuDayBlock, type TuTaskLine } from '../../../../lib/flow/task-unit/compute/today-window';
import { todayPeriodLabel, type PeriodUnit, type TaskBlocks } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';

/** One block's unfiled lines kept for a section (roots with the lines under them), and how many of its roots are open. */
export type UnfiledPart = { key: string; block: TuDayBlock; open: number };
export type UnfiledSection = { parts: UnfiledPart[]; open: number };
export type UnfiledPlan = {
  /** Open top-level tasks in no folder: the page's '폴더에 넣지 않은 일 N개' and the folder list's '폴더 없음 N'. */
  count: number;
  /** 밀린 일 (above 오늘): a day or period already over, and late by the today screen's rule. */
  late: UnfiledSection;
  /** 오늘: today's day, then a past day's open task that rule keeps out of 밀린 일 (마감 남음 · 하는 중 · 칸이 남은 일). */
  today: UnfiledSection;
  /** 다가오는 일: later days, and periods that have not ended (이번 주 안에 · 12월 안에 first), by date. */
  upcoming: UnfiledSection;
  /** 날짜 없는 일. */
  none: UnfiledSection;
};

/**
 * The date head over one part: '11일 (금)' (as the today list's 다가오는 일), '1월 5일 (화)' in another month, '이번 주 안에'
 * for a period; none for today's own lines and for 날짜 없는 일 (their section head says it).
 */
export function unfiledPartLabel(block: TuDayBlock, today: string): string | null {
  const unit = block.unit ?? (block.date ? 'day' : 'none');
  if (!block.date || unit === 'none') return null;
  if (unit !== 'day') return todayPeriodLabel(unit as PeriodUnit, block.date, today);
  if (block.date === today) return null;
  const day = Number(block.date.slice(8)) + '일 (' + '월화수목금토일'[weekday(block.date) - 1] + ')';
  return block.date.slice(0, 7) === today.slice(0, 7) ? day : Number(block.date.slice(5, 7)) + '월 ' + day;
}

/** Open top-level tasks in no live folder (the '폴더 없음 N' row; the same tasks the page lists). */
export function unfiledOpenCount(tasks: readonly TuTask[], folders: readonly TuFolder[]): number {
  const live = new Set(folders.filter(f => !f.deleted_at).map(f => f.id));
  let n = 0;
  for (const t of tasks) if (!t.deleted_at && !t.parent_id && t.status === 'open' && (!t.folder_id || !live.has(t.folder_id))) n++;
  return n;
}

/** The roots `keep` takes from a block's unfiled lines, each with the lines under it. */
function pick(block: TuDayBlock, keep: (task: TuTask) => boolean): TuDayBlock {
  const unfiled: TuTaskLine[] = [];
  let on = false;
  for (const line of block.unfiled) {
    if (!line.depth) on = keep(line.task);
    if (on) unfiled.push(line);
  }
  return { unit: block.unit, date: block.date, unfiled, folders: [] };
}

const section = (): UnfiledSection => ({ parts: [], open: 0 });
function add(to: UnfiledSection, block: TuDayBlock) {
  const roots = block.unfiled.filter(line => !line.depth);
  if (!roots.length) return;
  const open = roots.filter(line => line.task.status === 'open').length;
  to.parts.push({ key: blockKey(block.unit ?? 'day', block.date), block, open });
  to.open += open;
}

export function planUnfiled(blocks: TaskBlocks, today: string, timeBlocks: readonly TuTimeBlock[] = []): UnfiledPlan {
  const roots: TuTask[] = [];
  for (const block of blocks.values()) for (const line of block.unfiled) if (!line.depth) roots.push(line.task);
  // The today screen's 밀린 일 (§12 split on): 하는 중, 이정표, a due date still ahead and a time block still ahead are not late.
  const list = overdueList(roots, today, [], true, timeBlocks);
  const late = new Set([...list.items, ...list.older].map(item => item.id));
  const plan: UnfiledPlan = { count: 0, late: section(), today: section(), upcoming: section(), none: section() };
  const endOf = (b: TuDayBlock) => periodEnd(b.unit ?? (b.date ? 'day' : 'none'), b.date);
  // Past days in date order; later ones from the period now running (이번 주 안에 before 12월 안에) on, by day.
  const byDate = (a: TuDayBlock, b: TuDayBlock) => (a.date ?? '').localeCompare(b.date ?? '') || (endOf(a) ?? '').localeCompare(endOf(b) ?? '');
  const from = (b: TuDayBlock) => (b.date && b.date < today ? today : b.date ?? '');
  const byStart = (a: TuDayBlock, b: TuDayBlock) => from(a).localeCompare(from(b)) || (endOf(a) ?? '').localeCompare(endOf(b) ?? '');
  const past: TuDayBlock[] = [], later: TuDayBlock[] = [];
  let todayBlock: TuDayBlock | null = null, noneBlock: TuDayBlock | null = null;
  for (const block of blocks.values()) {
    const end = endOf(block);
    if (end && end < today) past.push(block);
    else if (!end) noneBlock = block;
    else if (block.unit === 'day' && block.date === today) todayBlock = block;
    else later.push(block);
  }
  // A task finished today stays (folded under 끝낸 일, 끝냄 취소 in reach); older finished ones are not listed.
  const shown = (t: TuTask) => t.status === 'open' || t.status === 'done' && t.done_on === today;
  past.sort(byDate);
  for (const block of past) add(plan.late, pick(block, t => t.status === 'open' && late.has(t.id)));
  if (todayBlock) add(plan.today, pick(todayBlock, shown));
  for (const block of past) add(plan.today, pick(block, t => t.status === 'open' && !late.has(t.id)));
  for (const block of later.sort(byStart)) add(plan.upcoming, pick(block, shown));
  if (noneBlock) add(plan.none, pick(noneBlock, shown));
  plan.count = plan.late.open + plan.today.open + plan.upcoming.open + plan.none.open;
  return plan;
}

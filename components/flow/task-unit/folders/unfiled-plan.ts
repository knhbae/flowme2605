// 폴더 없음 화면 (12/8, mockup today-folder-head-v2 ③·⑤): what the '폴더 없음' page and the folder list's '폴더 없음 N' row
// show. Built over the blocks the folder tab already has (buildTaskBlocks: a task whose folder is gone is unfiled there too);
// 밀린 일 is the set the today screen has (UnfiledView passes useOverdue's ids), so the two screens never disagree.
// The page is about top-level tasks: a 하위 할 일 is never a row of its own here (it stays inside its parent's 자세히).
// Nothing is saved or reordered here.
import { periodEnd, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { blockKey, type TuDayBlock, type TuTaskLine } from '../../../../lib/flow/task-unit/compute/today-window';
import { todayPeriodLabel, type PeriodUnit, type TaskBlocks } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';

/**
 * One block's lines kept for a section (top-level only), and how many are open. `carried`: a past day's lines the
 * today screen keeps off 밀린 일 (어제 못 한 일 · 마감 지남 · 마감 남음 · 하는 중 · 칸이 남은 일), listed under 오늘.
 */
export type UnfiledPart = { key: string; block: TuDayBlock; open: number; carried?: boolean };
export type UnfiledSection = { parts: UnfiledPart[]; open: number };
export type UnfiledPlan = {
  /** Open top-level tasks in no folder: the page's '폴더에 넣지 않은 일 N개', its open rows, the folder list's '폴더 없음 N'. */
  count: number;
  /** 밀린 일 (above 오늘): the today screen's 밀린 일, as it is. */
  late: UnfiledSection;
  /**
   * 오늘: the carried past days (the today screen asks about 지난 일 at the top of today), then today's day, with what was
   * done today for its '끝낸 일' fold, which ends the section.
   */
  today: UnfiledSection;
  /** 다가오는 일: later days, and periods that have not ended (이번 주 안에 · 12월 안에 first), by date. */
  upcoming: UnfiledSection;
  /** 날짜 없는 일. */
  none: UnfiledSection;
};

/**
 * The date head over one part: '11일 (금)' (as the today list's 다가오는 일), '1월 5일 (화)' in another month, '이번 주 안에'
 * for a period; none for 날짜 없는 일, nor for today's own lines (their section head says it) unless `dated`: under
 * carried days, today's lines get '8일 (화)' too.
 */
export function unfiledPartLabel(block: TuDayBlock, today: string, dated = false): string | null {
  const unit = block.unit ?? (block.date ? 'day' : 'none');
  if (!block.date || unit === 'none') return null;
  if (unit !== 'day') return todayPeriodLabel(unit as PeriodUnit, block.date, today);
  if (block.date === today && !dated) return null;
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

/** The top-level lines `keep` takes from a block's unfiled lines (no line under them, no 하위 할 일 on a day of its own). */
function pick(block: TuDayBlock, keep: (task: TuTask) => boolean): TuDayBlock {
  const unfiled: TuTaskLine[] = block.unfiled.filter(line => !line.depth && !line.task.parent_id && keep(line.task));
  return { unit: block.unit, date: block.date, unfiled, folders: [] };
}

const section = (): UnfiledSection => ({ parts: [], open: 0 });
function add(to: UnfiledSection, block: TuDayBlock, carried = false) {
  if (!block.unfiled.length) return;
  const open = block.unfiled.filter(line => line.task.status === 'open').length;
  to.parts.push({ key: blockKey(block.unit ?? 'day', block.date), block, open, ...(carried ? { carried } : {}) });
  to.open += open;
}

/** `late`: the today screen's 밀린 일 task ids (useOverdue's items and older ones). */
export function planUnfiled(blocks: TaskBlocks, today: string, late: ReadonlySet<string>): UnfiledPlan {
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
  past.sort(byDate);
  later.sort(byStart);
  const isLate = (t: TuTask) => t.status === 'open' && late.has(t.id);
  // Done today stays in its block: today's own '끝낸 일' folds it, elsewhere it stays a moment and hides (the view's options);
  // older finished ones are not listed.
  const shown = (t: TuTask) => !isLate(t) && (t.status === 'open' || t.status === 'done' && t.done_on === today);
  const ordered = [...past, ...(todayBlock ? [todayBlock] : []), ...later, ...(noneBlock ? [noneBlock] : [])];
  for (const block of ordered) add(plan.late, pick(block, isLate));
  for (const block of past) add(plan.today, pick(block, t => t.status === 'open' && !isLate(t)), true);
  if (todayBlock) add(plan.today, pick(todayBlock, shown));
  for (const block of later) add(plan.upcoming, pick(block, shown));
  if (noneBlock) add(plan.none, pick(noneBlock, shown));
  plan.count = plan.late.open + plan.today.open + plan.upcoming.open + plan.none.open;
  return plan;
}

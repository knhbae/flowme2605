// 다음 할 일 v1 B-6 (12/5, mockup next-task-link-v1 ⑦): moving a task that others follow, by any path (끌기, 날짜 바꾸기,
// 오늘로 ...), asks once "뒤 일 '아이 데리고 오기'도 옮길까요?" [같이 옮기기]. Nothing moves by itself. 같이 옮기기 moves the
// open followers (through a chain too) by the same number of days, each keeping its time, in one command.
// The screen (after/follow-move.ts in D4Snackbar) finds the move by comparing linkDays snapshots; these are the pure parts.
import { addDays, daysBetween, isTuDate } from '../compute/dates';
import { newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuStore } from '../model/store-port';
import { followersOf, readAfter } from '../model/task-after';
import { blocksLeftByMove } from '../model/time-blocks';
import type { TuTask } from '../model/types';
import { checkCommand } from './commands';

export type LeaderMove = { id: string; from: string; to: string };

const onDay = (t: TuTask | undefined): t is TuTask & { do_date: string } =>
  !!t && !t.deleted_at && t.do_unit === 'day' && isTuDate(t.do_date);
const movable = (t: TuTask) => !t.deleted_at && t.status === 'open' && !t.parent_id && onDay(t);

/** A snapshot to compare a later one with: the day of every dated top-level task in a link (a leader, i.e. a task an open
 * task follows, or an open follower), and which of them lead. */
export type LinkDays = { days: Map<string, string>; leaders: Set<string> };
export function linkDays(tasks: readonly TuTask[]): LinkDays {
  const leaders = new Set<string>(), followers = new Set<string>();
  for (const t of tasks) {
    if (t.deleted_at || t.parent_id || t.status !== 'open') continue;
    const prev = readAfter(t.own_values);
    if (prev && prev !== t.id) { leaders.add(prev); followers.add(t.id); }
  }
  const days = new Map<string, string>();
  if (!leaders.size) return { days, leaders };
  for (const t of tasks) if ((leaders.has(t.id) || followers.has(t.id)) && !t.parent_id && onDay(t)) days.set(t.id, t.do_date);
  return { days, leaders };
}

/** What changed day since `before`: every such task (`changed`), and the leaders among them (`moves`: a day to another day;
 * a move to no date or to a week asks nothing). */
export function movedLinks(before: LinkDays, getTask: (id: string) => TuTask | undefined): { moves: LeaderMove[]; changed: Set<string> } {
  const moves: LeaderMove[] = [], changed = new Set<string>();
  for (const [id, from] of before.days) {
    const t = getTask(id);
    if (!onDay(t) || t.parent_id || t.do_date === from) continue;
    changed.add(id);
    if (before.leaders.has(id)) moves.push({ id, from, to: t.do_date });
  }
  return { moves, changed };
}

/** The open dated top-level tasks that follow `id`, directly or through others, leaving out `skip` (moved by the same change). */
export function followMoveTargets(tasks: readonly TuTask[], id: string, skip: ReadonlySet<string> = new Set()): TuTask[] {
  const seen = new Set<string>([id]), queue = [id], out: TuTask[] = [];
  while (queue.length) {
    const at = queue.shift()!;
    for (const f of followersOf(tasks, at)) {
      if (seen.has(f.id)) continue;
      seen.add(f.id); queue.push(f.id);
      if (movable(f) && !skip.has(f.id)) out.push(f);
    }
  }
  return out;
}

const quoted = (t: Pick<TuTask, 'title'>) => '‘' + (t.title.trim() || '할 일') + '’';
/** "뒤 일 '아이 데리고 오기'도 옮길까요?" · "뒤 일 2개도 옮길까요?" */
export function followAskText(targets: readonly Pick<TuTask, 'title'>[]): string {
  return '뒤 일 ' + (targets.length === 1 ? quoted(targets[0]) : targets.length + '개') + '도 옮길까요?';
}
/** After 같이 옮기기: "뒤 일 '아이 데리고 오기'도 옮겼어요" · "뒤 일 2개도 옮겼어요". */
export function followDoneText(targets: readonly Pick<TuTask, 'title'>[]): string {
  return '뒤 일 ' + (targets.length === 1 ? quoted(targets[0]) : targets.length + '개') + '도 옮겼어요';
}

/** Days between the two dates of a leader's move. */
export const leaderDelta = (m: LeaderMove) => daysBetween(m.from, m.to);

/** One follower and the days it moves by: its own previous task's move (the nearest moved one up its chain). */
export type FollowShift = { id: string; delta: number };
export type FollowOffer = {
  ids: string[]; shifts: FollowShift[]; ask: string; done: string;
  /** The move's own command: 같이 옮기기's 되돌리기 takes it back too (one 되돌리기 for both). */
  firstOpId?: string;
};
/** Moves found in one store change, with the newest-command ids this device had seen before it. */
export type FoundMoves = { moves: LeaderMove[]; changed: ReadonlySet<string>; seenBefore: ReadonlySet<string>; at: number };

/**
 * The question for moves found, or null. Only this device's newest command counts (store.peekUndo): it touched the leader and
 * was not there before the change — so another device's change and a 되돌리기 (an older command on top again) ask nothing.
 * One command moving several leaders (고르기 → 날짜) gives one question for all their followers ("뒤 일 3개도"), each follower
 * shifted by its own previous task's days. Null when no open dated follower is left.
 */
export function followOffer(store: Pick<TuStore, 'getTasks'> & Partial<Pick<TuStore, 'peekUndo'>>, p: FoundMoves): FollowOffer | null {
  const peek = store.peekUndo?.() ?? null;
  const local = (id: string) => !store.peekUndo || (!!peek && peek.ids.includes(id) && (!peek.firstOpId || !p.seenBefore.has(peek.firstOpId)));
  const tasks = store.getTasks();
  const moved = new Map<string, number>();
  for (const m of p.moves) if (local(m.id) && !moved.has(m.id)) moved.set(m.id, leaderDelta(m));
  const targets: TuTask[] = [], foundBy = new Map<string, number>();
  for (const [id, delta] of moved) {
    for (const t of followMoveTargets(tasks, id, p.changed)) if (!foundBy.has(t.id)) { foundBy.set(t.id, delta); targets.push(t); }
  }
  if (!targets.length) return null;
  const byId = new Map(tasks.map(t => [t.id, t] as const));
  // The nearest moved task up the follower's chain (A → B → C with A and B moved: C goes by B's days).
  const deltaOf = (t: TuTask) => {
    const seen = new Set<string>([t.id]);
    for (let prev = readAfter(t.own_values); prev && !seen.has(prev); prev = readAfter(byId.get(prev)?.own_values)) {
      const d = moved.get(prev);
      if (d !== undefined) return d;
      seen.add(prev);
    }
    return foundBy.get(t.id)!;
  };
  return { ids: targets.map(t => t.id), shifts: targets.map(t => ({ id: t.id, delta: deltaOf(t) })),
    ask: followAskText(targets), done: followDoneText(targets), ...(peek?.firstOpId ? { firstOpId: peek.firstOpId } : {}) };
}

/**
 * 같이 옮기기 as one command (one 되돌리기): each still-open dated follower moves its own days and keeps its time and its
 * place in the list; its time blocks go as a date move takes them. Empty when nothing is left to move.
 */
export function followMoveOps(data: Pick<TuStore, 'getTask'> & Partial<Pick<TuStore, 'getTimeBlocks'>>, shifts: readonly FollowShift[],
  today: string, now = Date.now()): TuOp[] {
  const ops: TuOp[] = [], blocks = data.getTimeBlocks?.() ?? [];
  for (const { id, delta } of shifts) {
    if (!delta || !Number.isInteger(delta)) continue;
    const t = data.getTask(id);
    if (!t || !movable(t)) continue;
    const to = { do_unit: 'day' as const, do_date: addDays(t.do_date!, delta), do_time: t.do_time };
    ops.push({ kind: 'task.move', id, opId: newOpId(), at: now, base: t.seq, today, to, sort_key: t.sort_key });
    if (blocks.length) ops.push(...blocksLeftByMove(t, blocks, to));
  }
  return ops.length ? checkCommand(ops) : [];
}

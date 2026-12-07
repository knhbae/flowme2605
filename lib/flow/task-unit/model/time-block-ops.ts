// 시간 조각 builders and readers only the timetable, the list's block rows and the export use (fix1 G-02): kept apart from
// model/time-blocks.ts, which the store and the first screen load, so this code comes with those screens. Same rules as before.
import { isTuDate } from '../compute/dates';
import { readTaskDuration } from '../compute/line-time';
import { goalKind } from './goal';
import { newOpId } from './ids';
import { readOngoing } from './ongoing-read';
import { nextExtra, readExtra, readGoal } from './task-extra';
import {
  allTaskSlots, BLOCK_ID, blocksAhead, blockRowPlace, blockSeen, clockMinutes, inPeriod, minutesClock, taskSlots, TIME_BLOCK_LIMITS, TIME_BLOCKS_WRITE,
  validBlockSpan, type TuTimeBlock, type TuTimeBlockOp,
} from './time-blocks';
import type { TuJsonObject, TuTask, TuWhen } from './types';

type Builder = { writeBlocks?: boolean; now?: number };
const allowed = (o: Builder) => o.writeBlocks ?? TIME_BLOCKS_WRITE;

/** Live blocks of live tasks (a task in the trash hides its blocks; restoring it brings them back). */
export function liveTimeBlocks(blocks: readonly TuTimeBlock[], getTask: (id: string) => Pick<TuTask, 'deleted_at'> | undefined): TuTimeBlock[] {
  return blocks.filter(b => !b.deleted_at && b.target_type === 'task' && (() => { const t = getTask(b.target_id); return !!t && !t.deleted_at; })());
}

type BlockTask = Pick<TuTask, 'do_unit' | 'do_date' | 'deleted_at' | 'status'> & { ext?: TuJsonObject | null; parent_id?: string | null };
/**
 * Whether a block may sit on this day (2절 '놓을 수 있는 날'): 이번 주·이번 달·올해 안에 only inside that period; a one-day
 * task and an undated task on any day (B 1단계, 정할 것 1 가안 12/8: '시간 더 잡기' puts a one-day task's time on another
 * day too; its 하는 날 stays the first day). Subtasks take blocks like any task (B 1단계; they were refused before).
 * 하는 중 (ext.ongoing; 모델 v2 안 B, TIME-BLOCKS-PLAN 2절): any day whatever its date says. A paused 하는 중 takes no new
 * block (다시 시작부터); the blocks it already has stay.
 */
export function blockDayAllowed(task: BlockTask, day: string): boolean {
  if (!isTuDate(day) || task.deleted_at || task.status !== 'open') return false;
  const ongoing = readOngoing(task.ext);
  if (ongoing) return ongoing.mode === 'active';
  if (task.do_unit === 'none' || task.do_unit === 'day' || !task.do_date) return true;
  return inPeriod(task.do_unit, task.do_date, day);
}

/** One new block (빈칸에서 고르기 / 한 칸 더 놓기). [] while the switch is off or the span does not fit. */
export function placeBlockOps(task: Pick<TuTask, 'id'>, id: string, day: string, start: number, minutes: number = TIME_BLOCK_LIMITS.defaultMinutes,
  o: Builder = {}): TuTimeBlockOp[] {
  if (!allowed(o) || !BLOCK_ID.test(id) || !isTuDate(day) || !validBlockSpan(start, minutes)) return [];
  return [{ kind: 'block.put', id, opId: newOpId(), at: o.now ?? Date.now(), target: 'task', targetId: task.id, day, start, minutes }];
}
/** Move or resize one block (꾹 눌러 끌기, ±30분). [] while off, when nothing changes, or when the span does not fit. */
export function changeBlockOps(block: TuTimeBlock, change: { day?: string; start?: number; minutes?: number }, o: Builder = {}): TuTimeBlockOp[] {
  if (!allowed(o) || block.deleted_at || block.target_type !== 'task') return [];
  const day = change.day ?? block.day, start = change.start ?? block.start_min, minutes = change.minutes ?? block.minutes;
  if (day === block.day && start === block.start_min && minutes === block.minutes) return [];
  if (!isTuDate(day) || !validBlockSpan(start, minutes)) return [];
  return [{ kind: 'block.put', id: block.id, opId: newOpId(), at: o.now ?? Date.now(), target: 'task', targetId: block.target_id, day, start, minutes }];
}
/** 시간 해제 on a block: that slot only; the task stays in its list (POLICIES 4-2). */
export function removeBlockOps(block: TuTimeBlock, o: Builder = {}): TuTimeBlockOp[] {
  if (!allowed(o) || block.deleted_at) return [];
  return [{ kind: 'block.delete', id: block.id, opId: newOpId(), at: o.now ?? Date.now() }];
}

function durationLabel(minutes: number): string {
  const total = Math.max(1, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h > 0 && m > 0) return `${h}시간 ${m}분`;
  if (h > 0) return `${h}시간`;
  return `${m}분`;
}

/**
 * 시간 해제 on the representative time while blocks remain that day: the earliest block becomes the representative time,
 * carrying over its duration to the task's `own_values.duration` (unless the task has a time goal, holds unparseable
 * free-text duration like "1~2시간 정도", or already matches), in one undoable command (`task.move` keeping the day +
 * optional `task.set(extra)` + `block.delete`). With no block that day the caller clears `do_time` as it does today;
 * this returns [].
 */
export function promoteBlockOps(
  task: Pick<TuTask, 'id' | 'seq' | 'sort_key' | 'do_unit' | 'do_date' | 'do_time'> & Partial<Pick<TuTask, 'own_values'>>,
  blocks: readonly TuTimeBlock[],
  today: string,
  o: Builder = {},
): import('./ops').TuOp[] {
  if (!allowed(o) || task.do_unit !== 'day' || !task.do_date || clockMinutes(task.do_time) === null) return [];
  const next = taskSlots(task, blocks, task.do_date).find(s => s.kind === 'block');
  if (!next?.blockId) return [];
  const at = o.now ?? Date.now();
  const to: TuWhen = { do_unit: 'day', do_date: task.do_date, do_time: minutesClock(next.start) };
  const ops: import('./ops').TuOp[] = [
    { kind: 'task.move', id: task.id, opId: newOpId(), at, base: task.seq, today, to, sort_key: task.sort_key },
  ];
  const goal = readGoal(task.own_values);
  const isTimeGoal = !!goal && goalKind(goal) === 'time';
  if (!isTimeGoal && next.minutes != null && next.minutes > 0) {
    const dur = readTaskDuration(task.own_values);
    if (!(dur.kind === 'unknown' && dur.raw?.trim())) {
      const label = durationLabel(next.minutes);
      const curDuration = readExtra(task.own_values).duration ?? null;
      if (curDuration !== label) {
        ops.push({
          kind: 'task.set',
          group: 'extra',
          id: task.id,
          opId: newOpId(),
          at,
          base: task.seq,
          value: { own_values: nextExtra(task.own_values, 'duration', label) },
        });
      }
    }
  }
  ops.push({ kind: 'block.delete', id: next.blockId, opId: newOpId(), at });
  return ops;
}

/** 끝내기 empties the time still ahead (one command with the finish, so 되돌리기 brings it back). [] while the switch is off. */
export function finishBlockOps(taskId: string, blocks: readonly TuTimeBlock[], today: string, nowMin: number, o: Builder = {}): TuTimeBlockOp[] {
  if (!allowed(o)) return [];
  const at = o.now ?? Date.now();
  return blocksAhead(taskId, blocks, today, nowMin).map(b => ({ kind: 'block.delete' as const, id: b.id, opId: newOpId(), at, base: blockSeen(b) }));
}

/** TXT export line for a task's blocks: "시간 조각: 2026-12-03 15:00 60분, 2026-12-04 20:00 30분". */
export function blockExportLine(blocks: readonly TuTimeBlock[]): string | null {
  const live = blocks.filter(b => !b.deleted_at).sort((a, b) => a.day.localeCompare(b.day) || a.start_min - b.start_min);
  return live.length ? '시간 조각: ' + live.map(b => `${b.day} ${minutesClock(b.start_min)} ${b.minutes}분`).join(', ') : null;
}

/**
 * B 1단계 (mockup B ③ '수요일 목록', 정할 것 1 가): the tasks a day's list shows because of a time block on that day — a
 * subtask (one that follows its task, or own-dated on another day) or a one-day / undated task whose own day is not this
 * one — as rows '19:00–20:00 · 2/2' (the whole task's number). Not when the list already holds it (`shown`: the lines of
 * that day, with a task above that is there); not a period task (its period row, today's placed row), a 하는 중 (its own
 * section), one finished on another day, or one whose task above is gone.
 */
export type BlockRow = { task: TuTask; parent: TuTask | null; root: TuTask; slotText: string };
export function blockRowsOn(tasks: readonly TuTask[], blocks: readonly TuTimeBlock[], day: string, shown?: ReadonlySet<string>): BlockRow[] {
  const first = new Map<string, TuTimeBlock>();
  for (const b of blocks) {
    if (b.deleted_at || b.target_type !== 'task' || b.day !== day) continue;
    const was = first.get(b.target_id);
    if (!was || b.start_min < was.start_min) first.set(b.target_id, b);
  }
  if (!first.size) return [];
  const byId = new Map(tasks.map(t => [t.id, t]));
  const out: (BlockRow & { start: number })[] = [];
  for (const [id, b] of first) {
    const task = byId.get(id), at = task && blockRowPlace(byId, task, day);
    if (!task || !at || shown?.has(task.id) || (at.parent && shown?.has(at.parent.id))) continue;
    const slot = allTaskSlots(task, blocks).find(s => s.blockId === b.id);
    const end = b.start_min + b.minutes, range = minutesClock(b.start_min) + (end <= TIME_BLOCK_LIMITS.dayMinutes ? '–' + minutesClock(end) : '');
    out.push({ task, ...at, slotText: slot && slot.total > 1 ? `${range} · ${slot.index}/${slot.total}` : range, start: b.start_min });
  }
  return out.sort((a, b) => a.start - b.start || a.task.id.localeCompare(b.task.id)).map(({ start: _start, ...row }) => row);
}

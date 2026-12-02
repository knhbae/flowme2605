// 시간 조각 (planning TIME-BLOCKS-PLAN-v1.md 안 A, ONGOING-MODEL-v2 안 B에 맞춘 판; 사용자 12/1 승인: 새 표 tu_time_blocks_v1 +
// 저장 함수 조각 명령 + 계정 삭제·백업 반영). A task keeps its 하는 날 (do_unit/do_date) and its representative time
// (do_time, read by lists, alerts and .ics as before); every further slot on the timetable is one row here. Mirrors SQL
// flowme_private.tu_time_block_op_v1 in supabase/migrations/20261202110000_flowme_tu_time_blocks_v1.sql.
// Data layer only: no screen places blocks yet (UI after the user sees the mockup).
import { isTuDate, periodEnd } from '../compute/dates';
import { readTaskDuration } from '../compute/line-time';
import type { TuDecision, TuDecisionContext } from './conflict';
import { goalKind } from './goal';
import { newOpId } from './ids';
import { readOngoing } from './ongoing-read';
import { nextExtra, readExtra, readGoal } from './task-extra';
import type { TuJsonObject, TuMark, TuTask, TuWhen } from './types';

/**
 * Deploy gate (T0 DB → T1 read → T2/T3 write):
 * - false: read-only mode (createTuStore refuses block commands and builders return []).
 * - true (T3, 2026-12-02): blocks are placed, moved, resized and removed on phone & PC timetables.
 * Turning it back off stops new blocks; existing rows stay readable. The table is never dropped.
 */
export const TIME_BLOCKS_WRITE: boolean = true;

export const TIME_BLOCK_LIMITS = { perDay: 4, minMinutes: 5, maxMinutes: 1440, defaultMinutes: 30, dayMinutes: 1440 } as const;

/** Only tasks get blocks in the first release. The table already names its target so occurrences can follow later. */
export type TuTimeBlockTarget = 'task';
export type TuTimeBlock = {
  id: string; target_type: TuTimeBlockTarget | 'repeat'; target_id: string; day: string;
  /** Minutes after midnight (0..1439) and length (5..1440); start_min + minutes ≤ 1440. */
  start_min: number; minutes: number;
  at_ms: number; device_id: string; seq: number; created_at: string; updated_at: string; deleted_at: string | null;
};
type Head = { opId: string; id: string; at: number };
export type TuTimeBlockPut = Head & { kind: 'block.put'; target: TuTimeBlockTarget; targetId: string; day: string; start: number; minutes: number };
export type TuTimeBlockDelete = Head & { kind: 'block.delete' };
export type TuTimeBlockOp = TuTimeBlockPut | TuTimeBlockDelete;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const BLOCK_ID = new RegExp('^block-' + UUID + '$');
export const isTimeBlockOp = (op: { kind: string }): op is TuTimeBlockOp => op.kind === 'block.put' || op.kind === 'block.delete';
const int = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x);

/** Start and length fit one day (the same rule as the table's checks). */
export function validBlockSpan(start: unknown, minutes: unknown): boolean {
  return int(start) && int(minutes) && start >= 0 && start <= TIME_BLOCK_LIMITS.dayMinutes - 1 &&
    minutes >= TIME_BLOCK_LIMITS.minMinutes && minutes <= TIME_BLOCK_LIMITS.maxMinutes && start + minutes <= TIME_BLOCK_LIMITS.dayMinutes;
}

/** "HH:MM" or "HH:MM:SS" → minutes after midnight; null when not a time. */
export function clockMinutes(time: string | null | undefined): number | null {
  const m = time ? /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d{1,6})?)?$/.exec(time) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
/** minutes after midnight → "HH:MM". */
export function minutesClock(min: number): string {
  return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
}

/**
 * The optimistic (and memory-server) decision for one block op. Same answers as tu_time_block_op_v1:
 * put — id 'block-<uuid>', target a live task, a day, a span that fits the day; the block may move or resize but never
 *   change its task (shape); at most 4 live blocks per task and day (limit); the same values again is a noop; a put on a
 *   deleted block brings it back with the new values (last write wins, POLICIES 1절).
 * delete — a tombstone (deleted_at), so other devices learn it on pull; a missing block is missing, a deleted one noop.
 */
export function timeBlockDecision(op: TuTimeBlockOp, mark: TuMark, stamp: string, ctx: TuDecisionContext): TuDecision {
  if (!BLOCK_ID.test(op.id)) return { result: 'rejected', reason: 'id' };
  const prior = ctx.getS3?.('timeBlock', op.id);
  if (op.kind === 'block.delete') {
    if (!prior) return { result: 'rejected', reason: 'missing' };
    if (prior.deleted_at) return { result: 'noop' };
    return { result: 'applied', s3: [{ kind: 'timeBlock', key: op.id,
      row: { ...prior, seq: mark.s, at_ms: mark.t, device_id: mark.d, updated_at: stamp, deleted_at: stamp } }] };
  }
  if (op.target !== 'task' || !isTuDate(op.day) || !validBlockSpan(op.start, op.minutes)) return { result: 'rejected', reason: 'shape' };
  if (prior && (prior.target_type !== op.target || prior.target_id !== op.targetId)) return { result: 'rejected', reason: 'shape' };
  const task = ctx.getTask?.(op.targetId);
  if (!task || task.deleted_at) return { result: 'rejected', reason: 'missing' };
  if (prior && !prior.deleted_at && prior.day === op.day && prior.start_min === op.start && prior.minutes === op.minutes) return { result: 'noop' };
  let live = 0;
  for (const b of ctx.getTimeBlocks?.(op.targetId) ?? []) if (b.id !== op.id && !b.deleted_at && b.day === op.day && b.target_type === 'task') live++;
  if (live >= TIME_BLOCK_LIMITS.perDay) return { result: 'rejected', reason: 'limit' };
  const row: TuTimeBlock = {
    id: op.id, target_type: 'task', target_id: op.targetId, day: op.day, start_min: op.start, minutes: op.minutes,
    at_ms: mark.t, device_id: mark.d, seq: mark.s, created_at: prior?.created_at ?? stamp, updated_at: stamp, deleted_at: null,
  };
  return { result: 'applied', s3: [{ kind: 'timeBlock', key: op.id, row }] };
}

/**
 * The op that takes one block op back (최근 변경 5초 토스트, Ctrl/⌘+Z): a put goes back to the block's earlier values, or
 * is deleted when it made the block; a delete puts the block back. Sent as an ordinary command, so the server needs no
 * separate undo for blocks; a newer change to the same block makes the store refuse the undo (undo.ts opsConflict).
 */
export function timeBlockInverse(op: TuTimeBlockOp, prior: TuTimeBlock | undefined, now: number): TuTimeBlockOp | undefined {
  const head = { id: op.id, at: now, opId: newOpId() };
  if (op.kind === 'block.put' && (!prior || prior.deleted_at)) return { ...head, kind: 'block.delete' };
  if (!prior || prior.deleted_at || prior.target_type !== 'task') return undefined;
  return { ...head, kind: 'block.put', target: 'task', targetId: prior.target_id, day: prior.day, start: prior.start_min, minutes: prior.minutes };
}

/** Live blocks of live tasks (a task in the trash hides its blocks; restoring it brings them back). */
export function liveTimeBlocks(blocks: readonly TuTimeBlock[], getTask: (id: string) => Pick<TuTask, 'deleted_at'> | undefined): TuTimeBlock[] {
  return blocks.filter(b => !b.deleted_at && b.target_type === 'task' && (() => { const t = getTask(b.target_id); return !!t && !t.deleted_at; })());
}

export type TuTimeSlot = {
  kind: 'main' | 'block'; taskId: string; day: string; start: number; minutes: number | null; blockId?: string;
  /** 1-based place among the task's slots that day, and how many there are (the "1/2" label shows only when total > 1). */
  index: number; total: number;
};
/**
 * A task's slots on one day: its representative time (do_time on its own day, length from 걸리는 시간 when known) and its
 * live blocks, earliest first.
 */
export function taskSlots(task: Pick<TuTask, 'id' | 'do_unit' | 'do_date' | 'do_time'>, blocks: readonly TuTimeBlock[], day: string,
  mainMinutes: number | null = null): TuTimeSlot[] {
  const out: Omit<TuTimeSlot, 'index' | 'total'>[] = [];
  const main = task.do_unit === 'day' && task.do_date === day ? clockMinutes(task.do_time) : null;
  if (main !== null) out.push({ kind: 'main', taskId: task.id, day, start: main, minutes: mainMinutes });
  for (const b of blocks) if (!b.deleted_at && b.target_type === 'task' && b.target_id === task.id && b.day === day)
    out.push({ kind: 'block', taskId: task.id, day, start: b.start_min, minutes: b.minutes, blockId: b.id });
  out.sort((a, b) => a.start - b.start || (a.kind === 'main' ? -1 : b.kind === 'main' ? 1 : String(a.blockId).localeCompare(String(b.blockId))));
  return out.map((s, i) => ({ ...s, index: i + 1, total: out.length }));
}

type BlockTask = Pick<TuTask, 'do_unit' | 'do_date' | 'deleted_at' | 'status'> & { ext?: TuJsonObject | null; parent_id?: string | null };
/**
 * Whether a block may sit on this day (2절 '놓을 수 있는 날'): a one-day task only on its day; 이번 주·이번 달·올해 안에 only
 * inside that period; an undated task on any day. Subtasks (parent_id) take no blocks. 하는 중 (ext.ongoing; 모델 v2 안 B,
 * TIME-BLOCKS-PLAN 2절): any day whatever its date says (a day, a time, a week, a past 지난 계획): its first slot is that
 * date and time, other days are blocks. A paused 하는 중 takes no new block (다시 시작부터); the blocks it already has stay.
 */
export function blockDayAllowed(task: BlockTask, day: string): boolean {
  if (!isTuDate(day) || task.deleted_at || task.status !== 'open' || task.parent_id) return false;
  const ongoing = readOngoing(task.ext);
  if (ongoing) return ongoing.mode === 'active';
  if (task.do_unit === 'none' || !task.do_date) return true;
  if (task.do_unit === 'day') return day === task.do_date;
  const end = periodEnd(task.do_unit, task.do_date);
  return day >= task.do_date && !!end && day <= end;
}

type Builder = { writeBlocks?: boolean; now?: number };
const allowed = (o: Builder) => o.writeBlocks ?? TIME_BLOCKS_WRITE;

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

/**
 * Blocks a change of 하는 날 leaves on days the task may no longer use (a one-day task moved to another day keeps only its
 * representative time; 4절 '나눠 둔 시간 1개는 뺐어요'). Add these ops to the move's command so one undo brings all back.
 * A 하는 중 (active or paused) keeps every block: its blocks may sit on any day, and a v2 move keeps the marker. 일반 할 일로
 * keeps them too (TIME-BLOCKS-PLAN 4절: left on other days, shown faint, removable from the block sheet).
 */
export function blocksLeftByMove(
  task: Pick<TuTask, 'id' | 'deleted_at' | 'status'> & { ext?: TuJsonObject | null; parent_id?: string | null },
  blocks: readonly TuTimeBlock[],
  to: TuWhen,
  o: Builder = {},
): TuTimeBlockOp[] {
  if (!allowed(o) || (!task.parent_id && readOngoing(task.ext))) return [];
  const moved = { ...task, do_unit: to.do_unit, do_date: to.do_date };
  const at = o.now ?? Date.now();
  return blocks.filter(b => !b.deleted_at && b.target_type === 'task' && b.target_id === task.id && !blockDayAllowed(moved, b.day))
    .map(b => ({ kind: 'block.delete' as const, id: b.id, opId: newOpId(), at }));
}

/** TXT export line for a task's blocks: "시간 조각: 2026-12-03 15:00 60분, 2026-12-04 20:00 30분". */
export function blockExportLine(blocks: readonly TuTimeBlock[]): string | null {
  const live = blocks.filter(b => !b.deleted_at).sort((a, b) => a.day.localeCompare(b.day) || a.start_min - b.start_min);
  return live.length ? '시간 조각: ' + live.map(b => `${b.day} ${minutesClock(b.start_min)} ${b.minutes}분`).join(', ') : null;
}

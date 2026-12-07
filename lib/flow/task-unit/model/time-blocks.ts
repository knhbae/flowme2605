// 시간 조각 (planning TIME-BLOCKS-PLAN-v1.md 안 A, ONGOING-MODEL-v2 안 B에 맞춘 판; 사용자 12/1 승인: 새 표 tu_time_blocks_v1 +
// 저장 함수 조각 명령 + 계정 삭제·백업 반영). A task keeps its 하는 날 (do_unit/do_date) and its representative time
// (do_time, read by lists, alerts and .ics as before); every further slot on the timetable is one row here. Mirrors SQL
// flowme_private.tu_time_block_op_v1 in supabase/migrations/20261202110000_flowme_tu_time_blocks_v1.sql.
// Data layer only: no screen places blocks yet (UI after the user sees the mockup).
import { isTuDate, periodEnd } from '../compute/dates';
import { liveParentAndRoot } from '../compute/subtask-own';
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
function inPeriod(unit: TuWhen['do_unit'], date: string, day: string): boolean {
  const end = periodEnd(unit, date);
  return day >= date && !!end && day <= end;
}
/** The days a 하는 날 plans (a one-day task its day, a period its days); an undated task plans none. */
function plannedOn(when: { do_unit?: TuWhen['do_unit']; do_date?: string | null }, day: string): boolean {
  if (!when.do_unit || when.do_unit === 'none' || !when.do_date) return false;
  return when.do_unit === 'day' ? day === when.do_date : inPeriod(when.do_unit, when.do_date, day);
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
 * Blocks a change of 하는 날 leaves behind: only those on the days the task leaves (a one-day task moved to another day
 * keeps only its representative time there; 4절 '나눠 둔 시간 1개는 뺐어요'). A block on a day the old 하는 날 did not plan
 * (B 1단계 '시간 더 잡기' on another day, or any block of an undated task) is never deleted by a move (NOTES B③ data loss:
 * TIME-BLOCKS-PLAN 108행 applies to that day's blocks only); one now outside a period shows faint. Moving to 날짜 없음
 * (and becoming a subtask that follows its task) keeps every block. Add these ops to the move's command so one undo brings
 * all back. A 하는 중 (active or paused) keeps every block; 일반 할 일로 keeps them too (TIME-BLOCKS-PLAN 4절).
 * `task` carries its 하는 날 before the move; without it nothing is dropped.
 */
export function blocksLeftByMove(
  task: Pick<TuTask, 'id' | 'deleted_at' | 'status'> & { ext?: TuJsonObject | null; parent_id?: string | null } &
    { do_unit?: TuWhen['do_unit']; do_date?: string | null },
  blocks: readonly TuTimeBlock[],
  to: TuWhen,
  o: Builder = {},
): TuTimeBlockOp[] {
  if (!allowed(o) || (!task.parent_id && readOngoing(task.ext)) || to.do_unit === 'none' || !to.do_date) return [];
  const at = o.now ?? Date.now();
  return blocks.filter(b => !b.deleted_at && b.target_type === 'task' && b.target_id === task.id && plannedOn(task, b.day) && !plannedOn(to, b.day))
    .map(b => ({ kind: 'block.delete' as const, id: b.id, opId: newOpId(), at }));
}

/**
 * B 1단계: every slot of a task across its days, earliest first — the timetable's whole-task number ('초안 1/2', '초안 2/2')
 * when one task's time is split over several days. Representative time first on its day, then the live blocks.
 */
export function allTaskSlots(task: Pick<TuTask, 'id' | 'do_unit' | 'do_date' | 'do_time'>, blocks: readonly TuTimeBlock[],
  mainMinutes: number | null = null): TuTimeSlot[] {
  const out: Omit<TuTimeSlot, 'index' | 'total'>[] = [];
  const main = task.do_unit === 'day' && task.do_date ? clockMinutes(task.do_time) : null;
  if (main !== null && task.do_date) out.push({ kind: 'main', taskId: task.id, day: task.do_date, start: main, minutes: mainMinutes });
  for (const b of blocks) if (!b.deleted_at && b.target_type === 'task' && b.target_id === task.id)
    out.push({ kind: 'block', taskId: task.id, day: b.day, start: b.start_min, minutes: b.minutes, blockId: b.id });
  out.sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start ||
    (a.kind === 'main' ? -1 : b.kind === 'main' ? 1 : String(a.blockId).localeCompare(String(b.blockId))));
  return out.map((s, i) => ({ ...s, index: i + 1, total: out.length }));
}

/** A task's live blocks still ahead of now (a later day, or later today): what 끝내기 clears (B 1단계, NOTES B③ '지금 이후'만). */
export function blocksAhead(taskId: string, blocks: readonly TuTimeBlock[], today: string, nowMin: number): TuTimeBlock[] {
  return blocks.filter(b => !b.deleted_at && b.target_type === 'task' && b.target_id === taskId && (b.day > today || (b.day === today && b.start_min > nowMin)))
    .sort((a, b) => a.day.localeCompare(b.day) || a.start_min - b.start_min);
}
/** 끝내기 empties the time still ahead (one command with the finish, so 되돌리기 brings it back). [] while the switch is off. */
export function finishBlockOps(taskId: string, blocks: readonly TuTimeBlock[], today: string, nowMin: number, o: Builder = {}): TuTimeBlockOp[] {
  if (!allowed(o)) return [];
  const at = o.now ?? Date.now();
  return blocksAhead(taskId, blocks, today, nowMin).map(b => ({ kind: 'block.delete' as const, id: b.id, opId: newOpId(), at }));
}
/**
 * The store's part of 끝내기 (create-store commit): for every task a command finishes (task.set 'done' to done), the deletes
 * of its time still ahead of now, unless the command already touches that block. On the wire they follow the finish
 * (outbox splitBlockSide), so a finish that lost to another device deletes nothing.
 */
export function finishFreedOps(ops: readonly import('./ops').TuOp[], blocks: readonly TuTimeBlock[], nowMs: number): TuTimeBlockOp[] {
  const done = new Set(ops.flatMap(op => op.kind === 'task.set' && op.group === 'done' && op.value.status === 'done' ? [op.id] : []));
  if (!done.size || !blocks.length) return [];
  const touched = new Set(ops.flatMap(op => isTimeBlockOp(op) ? [op.id] : []));
  const { day, min } = localDayMinutes(nowMs);
  return [...done].flatMap(id => blocksAhead(id, blocks, day, min).filter(b => !touched.has(b.id))
    .map(b => ({ kind: 'block.delete' as const, id: b.id, opId: newOpId(), at: nowMs })));
}
const KO_DAYS = '월화수목금토일';
const koDay = (day: string) => KO_DAYS[(new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7];
/** '12/9 수 19:00'. */
export function slotDayText(day: string, start: number): string {
  return `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} ${koDay(day)} ${minutesClock(start)}`;
}
/** The finish snack's second part (mockup B): '남은 시간 1칸(12/9 수 19:00)은 비웠어요'; null when nothing was ahead. */
export function freedBlocksText(freed: readonly Pick<TuTimeBlock, 'day' | 'start_min'>[]): string | null {
  if (!freed.length) return null;
  const first = slotDayText(freed[0].day, freed[0].start_min);
  return `남은 시간 ${freed.length}칸(${freed.length > 1 ? first + ' 외 ' + (freed.length - 1) : first})은 비웠어요`;
}
/** What 끝내기 empties if it goes now (read before the finish commits): the snack's '남은 시간 …은 비웠어요', or null. */
export function finishFreedText(taskId: string, blocks: readonly TuTimeBlock[], nowMs = Date.now(), o: Builder = {}): string | null {
  if (!allowed(o)) return null;
  const { day, min } = localDayMinutes(nowMs);
  return freedBlocksText(blocksAhead(taskId, blocks, day, min));
}
/** Local day and minutes of a clock (the store's now(), Date.now()). */
export function localDayMinutes(ms: number): { day: string; min: number } {
  const d = new Date(ms);
  const day = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  return { day, min: d.getHours() * 60 + d.getMinutes() };
}
/**
 * A subtask row's time pieces (B 1단계, mockup '초안 화 19:00 · 수 19:00'): its slots from today on, by weekday within
 * the next 7 days and by date after; '화 19:00 외 2' past two. Null when it has no block (its own date shows as before).
 */
export function slotPiecesText(task: Pick<TuTask, 'id' | 'do_unit' | 'do_date' | 'do_time'>, blocks: readonly TuTimeBlock[], today: string): string | null {
  if (!blocks.some(b => !b.deleted_at && b.target_type === 'task' && b.target_id === task.id)) return null;
  const ahead = allTaskSlots(task, blocks).filter(s => s.day >= today);
  if (!ahead.length) return null;
  const week = new Date(Date.parse(today + 'T00:00:00Z') + 6 * 86_400_000).toISOString().slice(0, 10);
  const word = (s: TuTimeSlot) => (s.day <= week ? koDay(s.day) : `${Number(s.day.slice(5, 7))}/${Number(s.day.slice(8, 10))}`) + ' ' + minutesClock(s.start);
  return ahead.length <= 2 ? ahead.map(word).join(' · ') : `${word(ahead[0])} 외 ${ahead.length - 1}`;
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
function blockRowPlace(byId: ReadonlyMap<string, TuTask>, t: TuTask, day: string): { parent: TuTask | null; root: TuTask } | null {
  if (t.deleted_at || (t.status !== 'open' && !(t.status === 'done' && t.done_on === day))) return null;
  if (t.do_unit === 'day' && t.do_date === day) return null;
  if (!t.parent_id) return readOngoing(t.ext) || (t.do_unit !== 'day' && t.do_unit !== 'none') ? null : { parent: null, root: t };
  const anc = liveParentAndRoot(byId, t);
  return anc ? { parent: anc.parent, root: anc.root } : null;
}
/** The days a blockRowsOn row keeps from looking empty (V4Days subDays). */
export function blockRowDays(tasks: readonly TuTask[], blocks: readonly TuTimeBlock[]): Set<string> {
  const days = new Set<string>();
  if (!blocks.length) return days;
  const byId = new Map(tasks.map(t => [t.id, t]));
  for (const b of blocks) {
    if (b.deleted_at || b.target_type !== 'task' || days.has(b.day)) continue;
    const t = byId.get(b.target_id);
    if (t && blockRowPlace(byId, t, b.day)) days.add(b.day);
  }
  return days;
}
/** One task's part of plannedAheadIds: a live block today or later (its past line does not read 밀림 then). */
export function hasBlockAhead(taskId: string, blocks: readonly TuTimeBlock[], today: string): boolean {
  return blocks.some(b => !b.deleted_at && b.target_type === 'task' && b.target_id === taskId && b.day >= today);
}
/** 밀린 일 (mockup B ③): the tasks with a live block today or later — still planned, so not late while it lasts. */
export function plannedAheadIds(blocks: readonly TuTimeBlock[], today: string): Set<string> {
  const ids = new Set<string>();
  for (const b of blocks) if (!b.deleted_at && b.target_type === 'task' && b.day >= today) ids.add(b.target_id);
  return ids;
}
// 시간 조각 (planning TIME-BLOCKS-PLAN-v1.md 안 A, ONGOING-MODEL-v2 안 B에 맞춘 판; 사용자 12/1 승인: 새 표 tu_time_blocks_v1 +
// 저장 함수 조각 명령 + 계정 삭제·백업 반영). A task keeps its 하는 날 (do_unit/do_date) and its representative time
// (do_time, read by lists, alerts and .ics as before); every further slot on the timetable is one row here. Mirrors SQL
// flowme_private.tu_time_block_op_v1 in supabase/migrations/20261202110000_flowme_tu_time_blocks_v1.sql.
// Data layer only: no screen places blocks yet (UI after the user sees the mockup).
import { isTuDate, periodEnd } from '../compute/dates';
import { liveParentAndRoot } from '../compute/subtask-own';
import type { TuDecision, TuDecisionContext } from './conflict';
import { addAmount, meetsGoal } from './goal';
import { newOpId } from './ids';
import { readOngoing } from './ongoing-read';
import { readGoal } from './task-extra';
import type { TuDayRecord, TuJsonObject, TuMark, TuTask, TuWhen } from './types';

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
/** fix3: base on a put makes it a restore — '내가 지운 칸 되살리기' (the undo of a delete), see timeBlockDecision. */
export type TuTimeBlockPut = Head & { kind: 'block.put'; target: TuTimeBlockTarget; targetId: string; day: string; start: number; minutes: number; base?: TuBlockSeen };
/** fix1 P0-2: the slot as this device saw it (끝내기's emptying); a block moved or resized since then is left alone. */
export type TuBlockSeen = { day: string; start: number; minutes: number };
export type TuTimeBlockDelete = Head & { kind: 'block.delete'; base?: TuBlockSeen };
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
 *   With base (fix1 P0-2, 20261208120000): only while the block is still where this device saw it; moved or resized since,
 *   it stays and the answer is kept-other (the app says nothing: the block simply remains).
 */
export function timeBlockDecision(op: TuTimeBlockOp, mark: TuMark, stamp: string, ctx: TuDecisionContext): TuDecision {
  if (!BLOCK_ID.test(op.id)) return { result: 'rejected', reason: 'id' };
  const prior = ctx.getS3?.('timeBlock', op.id);
  if (op.kind === 'block.delete') {
    if (!prior) return { result: 'rejected', reason: 'missing' };
    if (prior.deleted_at) return { result: 'noop' };
    if (op.base && !sameSlot(prior, op.base)) return { result: 'kept-other' };
    return { result: 'applied', s3: [{ kind: 'timeBlock', key: op.id,
      row: { ...prior, seq: mark.s, at_ms: mark.t, device_id: mark.d, updated_at: stamp, deleted_at: stamp } }] };
  }
  if (op.target !== 'task' || !isTuDate(op.day) || !validBlockSpan(op.start, op.minutes)) return { result: 'rejected', reason: 'shape' };
  if (prior && (prior.target_type !== op.target || prior.target_id !== op.targetId)) return { result: 'rejected', reason: 'shape' };
  // fix3 (Codex fix2 closure reply30/31): a restore brings back only the block this device emptied — deleted, and still in
  // the slot it saw. Moved, or never emptied (another device's block the server kept): it stays as it is, quietly.
  if (op.base && !(prior && prior.deleted_at && sameSlot(prior, op.base))) return { result: 'kept-other' };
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
  const back = { ...head, kind: 'block.put' as const, target: 'task' as const, targetId: prior.target_id, day: prior.day, start: prior.start_min, minutes: prior.minutes };
  // fix3: the undo of a delete is a restore with the slot this device emptied (base).
  return op.kind === 'block.delete' ? { ...back, base: { day: prior.day, start: prior.start_min, minutes: prior.minutes } } : back;
}

// liveTimeBlocks, blockDayAllowed, the block builders, blockExportLine and blockRowsOn: model/time-block-ops.ts (fix1 G-02).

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

export function inPeriod(unit: TuWhen['do_unit'], date: string, day: string): boolean {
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
/** The slot a block holds now, as a block.delete base (fix1 P0-2). */
export const blockSeen = (b: Pick<TuTimeBlock, 'day' | 'start_min' | 'minutes'>): TuBlockSeen => ({ day: b.day, start: b.start_min, minutes: b.minutes });
/** Whether a block still holds the slot a device saw. */
export const sameSlot = (b: Pick<TuTimeBlock, 'day' | 'start_min' | 'minutes'>, seen: TuBlockSeen) =>
  b.day === seen.day && b.start_min === seen.start && b.minutes === seen.minutes;

type EndsData = { getTask?: (id: string) => Pick<TuTask, 'status' | 'own_values' | 'ext'> | undefined; getDayRecords?: (id: string) => readonly TuDayRecord[] };
/**
 * fix1 P1-3, the one '끝남' rule: whether this op ends an open task — 끝냄 (task.set 'done' to done), or a record that ends it:
 * the circle or the goal reached (end 'full'), 여기까지 on a task not 하는 중 ('partial'; a 하는 중 stays open), and without an
 * end the number reaching the goal (model/progress: amount, or add over the day before), or 100% when no number is written.
 * A record on a task already done or an undo never ends it here. Without the task (no data) only task.set counts.
 */
export function endsTask(op: import('./ops').TuOp, data: EndsData = {}): boolean {
  if (op.kind === 'task.set') return op.group === 'done' && op.value.status === 'done';
  if (op.kind !== 'record.put' || op.undoOf) return false;
  const task = data.getTask?.(op.id);
  if (!task || task.status !== 'open') return false;
  if (op.end) return op.end === 'full' || (op.end === 'partial' && !readOngoing(task.ext));
  // A percent alone (older screens) ends at 100; a timer alone leaves the ending as it is.
  if (op.amount === undefined && op.add === undefined) return op.started === undefined && op.percent === 100;
  const any = readGoal(task.own_values), goal = any && any.unit !== '%' ? any : null;
  if (!goal) return op.add === undefined && op.percent === 100;
  const carried = (data.getDayRecords?.(op.id) ?? []).filter(r => !r.deleted_at && r.day <= op.day && r.amount != null)
    .sort((a, b) => b.day.localeCompare(a.day))[0]?.amount ?? null;
  return meetsGoal(op.amount !== undefined ? op.amount : addAmount(carried, op.add!), goal);
}
/**
 * The store's part of 끝내기 (create-store commit): for every task a command ends (endsTask), the deletes of its time still
 * ahead of now, unless the command already touches that block, each with the slot as this device saw it (base). On the wire
 * they follow the finish (outbox splitBlockSide), so a finish that lost to another device deletes nothing, and a block another
 * device moved meanwhile stays (fix1 P0-2).
 */
export function finishFreedOps(ops: readonly import('./ops').TuOp[], blocks: readonly TuTimeBlock[], nowMs: number, data: EndsData = {}): TuTimeBlockDelete[] {
  if (!blocks.length) return [];
  const done = new Set(ops.flatMap(op => endsTask(op, data) ? [op.id] : []));
  const touched = new Set(ops.flatMap(op => isTimeBlockOp(op) ? [op.id] : []));
  return freedAhead(done, touched, blocks, nowMs);
}
function freedAhead(done: ReadonlySet<string>, touched: ReadonlySet<string>, blocks: readonly TuTimeBlock[], nowMs: number): TuTimeBlockDelete[] {
  if (!done.size) return [];
  const { day, min } = localDayMinutes(nowMs);
  return [...done].flatMap(id => blocksAhead(id, blocks, day, min).filter(b => !touched.has(b.id))
    .map(b => ({ kind: 'block.delete' as const, id: b.id, opId: newOpId(), at: nowMs, base: blockSeen(b) })));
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
/**
 * What these finishing ops empty if they go now (read before they commit): the snack's '남은 시간 …은 비웠어요', or null.
 * The same rule as the store's (finishFreedOps, endsTask), so the notice names only time that is really emptied (fix1 P1-3).
 * `ending` is the command about to commit, or the id of a task its own 끝냄 (store.setDone, task.set 'done') ends.
 */
export function finishFreedText(ending: string | readonly import('./ops').TuOp[], data: EndsData & { getTimeBlocks?(): readonly TuTimeBlock[] },
  nowMs = Date.now(), o: Builder = {}): string | null {
  if (!allowed(o)) return null;
  const blocks = data.getTimeBlocks?.() ?? [];
  const freed = typeof ending === 'string' ? freedAhead(new Set([ending]), new Set(), blocks, nowMs) : finishFreedOps(ending, blocks, nowMs, data);
  return freedBlocksText(freed.flatMap(op => blocks.filter(b => b.id === op.id)));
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

/** Where a block row of this task sits on `day` (time-block-ops blockRowsOn, blockRowDays). */
export function blockRowPlace(byId: ReadonlyMap<string, TuTask>, t: TuTask, day: string): { parent: TuTask | null; root: TuTask } | null {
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
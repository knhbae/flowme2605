// 묶음 v1.4 이어진 날짜 (BATCH-PLAN-v1.4 §1 P1~P3, §12; spec/batch-v1.4/TECH-DESIGN.md §1 D7·D7b·1-4·1-5).
// A task's own_values may name the task its date counts from (`base`), the task its due date counts from (`due_base`), say
// it is an 이정표 (`milestone: true`), carry the parser's '확인' tags (`checks`) and the 묶음 it sits in (`section`).
// Tasks only. Mirrors SQL flowme_private.tu_own_values_valid_v1 after supabase/migrations/20261204100000_flowme_tu_batch_v14.sql
// (keys base, due_base, milestone, checks, section, only with allow_goal). The answers are pinned by
// supabase/operator/20261204100000_flowme_tu_batch_v14_verify.sql (model/task-base.test.ts reads them back).
//
// Shared with the Flow/paste parser (dev-v14-parse): TuGap, TuTaskBase, TaskCheck, TASK_CHECK_WORDS live here.
import { addDays } from '../compute/dates';
import { addMonthsClamped } from '../flow/projection';
import { isAfterId } from './task-after';

/**
 * App write switch for linked dates (TECH-DESIGN §3 V4 `LINKED_DATES_WRITE`): base · due_base · milestone · checks ·
 * section. Off in the read build (V0): the app reads, keeps, validates and follows these keys wherever a task's own_values
 * travels (a hand move still drops `base`). On in the ON build (12/3), after FLOWME_TU_MIN_READ=3, the migration and
 * FLOWME_TU_DATES_WRITE=on; the screens that add one are V14_UI's (folder v2).
 */
export const LINKED_DATES_WRITE: boolean = true;

/** months then days: '돌 1주 전' = {12, −7}, 'D-30' = {0, −30}, '1개월 전' = {−1, 0}, '같은 날' = {0, 0}. */
export type TuGap = { months: number; days: number };
/** The task a date counts from and how far: date = base's date + months (day kept, clamped to the month's end) + days. */
export type TuTaskBase = { id: string; gap: TuGap };

export const GAP_MONTHS_LIMIT = 1200;
export const GAP_DAYS_LIMIT = 36500;
/** Chains longer than this are read as unlinked (stored dates stay) and refused on save ('too-deep'). */
export const BASE_DEPTH_LIMIT = 32;

const plain = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x) &&
  (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
const exactKeys = (x: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const whole = (x: unknown, limit: number) => typeof x === 'number' && Number.isInteger(x) && x >= -limit && x <= limit;

/** {months, days}, whole numbers, months −1200..1200, days −36500..36500 (server/flow-wire flowOffset's ranges). {0,0} is allowed. */
export function isGap(x: unknown): x is TuGap {
  return plain(x) && exactKeys(x, ['months', 'days']) && whole(x.months, GAP_MONTHS_LIMIT) && whole(x.days, GAP_DAYS_LIMIT);
}
/** base / due_base: exactly {id, gap}; the id follows every row id's rule (1..160 characters, not blank). */
export function isTaskBase(x: unknown): x is TuTaskBase {
  return plain(x) && exactKeys(x, ['id', 'gap']) && isAfterId(x.id) && isGap(x.gap);
}
/** milestone: only `true` (absent = an ordinary task). */
export function isMilestoneValue(x: unknown): x is true {
  return x === true;
}

/** The parser's '확인' tags (TECH-DESIGN §1-5). A new word needs a new migration (the SQL list is fixed). */
export const TASK_CHECK_WORDS = ['no-base', 'near-name', 'ampm', 'unreadable', 'multiple-dates', 'duplicate', 'checkmark', 'year-far',
  'typo', 'weekday-mismatch'] as const;
export type TaskCheck = typeof TASK_CHECK_WORDS[number];
export const TASK_CHECKS_LIMIT = 8;
/** checks: 0..8 distinct words from TASK_CHECK_WORDS. */
export function isTaskChecks(x: unknown): x is TaskCheck[] {
  return Array.isArray(x) && x.length <= TASK_CHECKS_LIMIT && new Set(x).size === x.length &&
    x.every(w => typeof w === 'string' && (TASK_CHECK_WORDS as readonly string[]).includes(w));
}
/** section: the 묶음 key a task sits in; the row-id rule (1..160 characters, not blank). */
export function isSectionKey(x: unknown): x is string {
  return isAfterId(x);
}

/** The v1.4 own_values keys a task may hold (tasks only; repeats and occurrence overrides refuse them). */
export const V14_TASK_KEYS = ['base', 'due_base', 'milestone', 'checks', 'section'] as const;
/** Repeat rule keys 20261204100000 adds (D1 months, D2 from, D6 calendar; leap goes only with calendar). */
export const V14_RULE_KEYS = ['months', 'from', 'calendar'] as const;
export type TuV14Values = { base?: TuTaskBase; due_base?: TuTaskBase; milestone?: true; checks?: TaskCheck[]; section?: string };
const V14_CHECKS: Record<typeof V14_TASK_KEYS[number], (x: unknown) => boolean> = {
  base: isTaskBase, due_base: isTaskBase, milestone: isMilestoneValue, checks: isTaskChecks, section: isSectionKey,
};
export function isV14TaskKey(k: string): k is typeof V14_TASK_KEYS[number] {
  return (V14_TASK_KEYS as readonly string[]).includes(k);
}
/** One v1.4 key's value check (task-extra isValidOwnValues). */
export function validV14Value(k: typeof V14_TASK_KEYS[number], v: unknown): boolean {
  return V14_CHECKS[k](v);
}
/** The valid v1.4 keys of an own_values, copied (a write carries them over, task-extra readOwnValues). */
export function readV14Values(own: unknown): TuV14Values {
  if (!plain(own)) return {};
  const out: TuV14Values = {};
  const base = own.base, due = own.due_base, checks = own.checks, section = own.section;
  if (isTaskBase(base)) out.base = { id: base.id, gap: { ...base.gap } };
  if (isTaskBase(due)) out.due_base = { id: due.id, gap: { ...due.gap } };
  if (own.milestone === true) out.milestone = true;
  if (isTaskChecks(checks)) out.checks = [...checks];
  if (isSectionKey(section)) out.section = section;
  return out;
}

const field = (own: unknown, key: string): unknown => plain(own) ? own[key] : undefined;
/** The task this one's date counts from, or null (none, or a value this build cannot read). */
export function readBase(own: unknown): TuTaskBase | null {
  const v = field(own, 'base');
  return isTaskBase(v) ? v : null;
}
/** The task this one's due date counts from, or null. */
export function readDueBase(own: unknown): TuTaskBase | null {
  const v = field(own, 'due_base');
  return isTaskBase(v) ? v : null;
}
export function isMilestone(own: unknown): boolean {
  return field(own, 'milestone') === true;
}
/**
 * P2: an 이정표 has no done check (Codex int-v14 r6 FIX 3). True for an op that would end one: 끝냄 from any screen or a
 * batch, or a record. Reopening one (status open, 기록 풀기) stays allowed. The store refuses such a command (create-store).
 */
export function endsMilestone(op: { kind: string; group?: string; value?: unknown; end?: string }, own: unknown): boolean {
  if (!isMilestone(own)) return false;
  return op.kind === 'record.put' ? op.end !== 'open' : op.kind === 'task.set' && op.group === 'done' && (op.value as { status?: unknown })?.status === 'done';
}
/** P2 for every screen: an 이정표 not done shows its flag where a line's 끝냄 check would be, and offers no 끝냄. */
export function milestoneFlag(row: { status: string; own_values?: unknown } | null | undefined): boolean {
  return !!row && row.status !== 'done' && isMilestone(row.own_values);
}
/** The known '확인' words, once each, at most TASK_CHECKS_LIMIT (an unknown word from a newer build is skipped, not the list). */
export function readChecks(own: unknown): TaskCheck[] {
  const v = field(own, 'checks');
  if (!Array.isArray(v)) return [];
  const out: TaskCheck[] = [];
  for (const w of v) {
    if (typeof w === 'string' && (TASK_CHECK_WORDS as readonly string[]).includes(w) && !out.includes(w as TaskCheck)) out.push(w as TaskCheck);
    if (out.length >= TASK_CHECKS_LIMIT) break;
  }
  return out;
}
export function readSection(own: unknown): string | null {
  const v = field(own, 'section');
  return isSectionKey(v) ? v : null;
}
/** Whether a task's own_values holds a link to another task's date (base or due_base). */
export function hasDateLink(own: unknown): boolean {
  return readBase(own) !== null || readDueBase(own) !== null;
}
/** Max ops in one wire command (the server's batch limit, store/outbox.ts). */
export const TU_COMMAND_OPS = 500;
/**
 * All or nothing (Codex int-v14 r1 FIX 1, SQL tu_apply_v1 in 20261204100000): a command of two or more ops that touches a
 * task holding base or due_base, or an 이정표, lands whole or not at all on the server (one kept-other or conflict rejects
 * it, 'exists'). So an 이정표 move never lands without the follower moves its link rule adds. The store never splits such
 * a command: past TU_COMMAND_OPS it is refused before anything changes ('linked-too-many').
 */
export function touchesDateLink(ops: readonly { kind: string; id?: unknown }[], getOwn: (id: string) => unknown): boolean {
  return ops.some(op => op.kind.startsWith('task.') && typeof op.id === 'string' && (hasDateLink(getOwn(op.id)) || isMilestone(getOwn(op.id))));
}

/**
 * The date `gap` names from `date`: months first (the same day of that month, or its last day: 3/31 − 1개월 → 2/28), then
 * days. Null when the result leaves years 1..9999. '돌 2주 전' from 2028-02-29 = applyGap(…, {12, −14}) = 2029-02-14.
 */
export function applyGap(date: string, gap: TuGap): string | null {
  try {
    const moved = gap.months ? addMonthsClamped(date, gap.months) : date;
    const out = gap.days ? addDays(moved, gap.days) : moved;
    return /^\d{4}-\d{2}-\d{2}$/.test(out) && out >= '0001-01-01' && out <= '9999-12-31' ? out : null;
  } catch {
    return null;
  }
}

export type BaseRefusal = 'cycle-self' | 'missing' | 'other-folder' | 'cycle' | 'too-deep';
type BaseTask = { id: string; folder_id: string | null; deleted_at: string | null; own_values?: unknown };

/**
 * Why `taskId` may not count from `baseId` (TECH-DESIGN §1-4), or null when it may. Checked on every save that adds or
 * changes a link ('이삿날에 잇기', '+ 다음 할 일', one-line input, paste, re-link after a 묶음 빼기):
 * - itself → 'cycle-self'; not a live task → 'missing'; a task in another folder → 'other-folder' (§12: no cross-folder link);
 * - walking up from `baseId` along `base` (done tasks included: a loop is a loop) meets `taskId` or an id seen before → 'cycle';
 * - more than BASE_DEPTH_LIMIT steps up → 'too-deep' (link nothing; keep the date and add a '확인').
 * For `kind: 'due_base'` only the first three apply: a due date reads the base's date, never its due, so it cannot loop.
 */
export function baseRefusal(tasks: readonly BaseTask[], taskId: string, baseId: string, kind: 'base' | 'due_base' = 'base'): BaseRefusal | null {
  if (baseId === taskId) return 'cycle-self';
  const byId = new Map(tasks.map(t => [t.id, t]));
  const self = byId.get(taskId), base = byId.get(baseId);
  if (!base || base.deleted_at) return 'missing';
  if (self && (self.folder_id ?? null) !== (base.folder_id ?? null)) return 'other-folder';
  if (kind === 'due_base') return null;
  const seen = new Set<string>();
  let cur: string | null = baseId, steps = 0;
  while (cur !== null) {
    if (cur === taskId || seen.has(cur)) return 'cycle';
    seen.add(cur);
    if (++steps > BASE_DEPTH_LIMIT) return 'too-deep';
    const row = byId.get(cur);
    cur = row && !row.deleted_at ? readBase(row.own_values)?.id ?? null : null;
  }
  return null;
}

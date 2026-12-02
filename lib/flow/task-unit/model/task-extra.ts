// Shared extra values registry (장소 · 비용 · 준비물 · 걸리는 시간) for BOTH normal tasks (tu_tasks_v1.own_values)
// and repeats (tu_repeats_v1.own_values + optional occurrence override in tu_occurrences_v1.ext.own_values).
// Adding a future extra field is a one-line addition to EXTRA_KEYS (and the matching row in SQL tu_own_values_valid_v1).
// 기록 종류 v3 (11/24): normal tasks also store `goal: {target, unit}` inside own_values (repeats use tu_repeats_v1.goal).
import { isGoal, type TuGoal } from './goal';
import type { TuOp } from './ops';
import { isLinkList, type TuLink } from './task-links';
import { isAfterId } from './task-after';
import { isItemMemoMap, type TuItemMemos } from './item-memo';
import { isV14TaskKey, readV14Values, validV14Value, V14_TASK_KEYS, type TuTaskBase, type TuV14Values } from './task-base';

export type ExtraFieldSpec = {
  /** Korean UI label shown in TaskDetail (normal & repeat). */
  label: string;
  /** Value kind; currently 'text' (Unicode code point length between min and max). */
  type: 'text';
  /** Minimum Unicode code points (matches SQL char_length). */
  min: number;
  /** Maximum Unicode code points (matches SQL char_length). */
  max: number;
  /** Detail order: 'where' first, then 'more'. Since 자세히 정리 (11/27) both show a row only when set, else a "+ label" chip. */
  section?: 'where' | 'more';
};

/**
 * Single shared key registry for task & repeat own_values extras.
 * Adding a new key here automatically enables validation (tasks, repeats, occurrence overrides),
 * reading/resolving, and detail UI rows/chips for both tasks and repeats.
 */
export const EXTRA_KEYS: Record<'place' | 'cost' | 'supplies' | 'duration', ExtraFieldSpec> & Record<string, ExtraFieldSpec> = {
  place: { label: '장소', type: 'text', min: 1, max: 500, section: 'where' },
  cost: { label: '비용', type: 'text', min: 1, max: 500, section: 'more' },
  supplies: { label: '준비물', type: 'text', min: 1, max: 500, section: 'more' },
  duration: { label: '걸리는 시간', type: 'text', min: 1, max: 500, section: 'more' },
};

/**
 * Two-step deploy gate for repeat extra values (장소 · 비용 · 준비물 · 걸리는 시간):
 * - false (Step A, read-compat): wire/store/resolver read existing repeat & occurrence `own_values`,
 *   while repeat detail disables the 4 rows ("반복 할 일은 아직 지원하지 않아요") and no command ever
 *   emits `own_values` for repeats (including convert, detach, and split carry-over).
 * - true (Step B, after DB migration 20261126160000): repeat extra rows are editable and commands carry `own_values`.
 */
export const REPEAT_EXTRAS_WRITE: boolean = true;

export const TU_EXTRA_KEYS = ['place', 'cost', 'supplies', 'duration'] as const;
export type TuExtraKey = typeof TU_EXTRA_KEYS[number];
export type TuExtraTextValues = Record<string, string>;
/** A task's own_values: texts, 링크, goal, and 이어진 일 (`after`, model/task-after.ts). */
export type TuExtraValues = Partial<Record<TuExtraKey, string>> & { goal?: TuGoal; links?: TuLink[]; after?: string } & TuV14Values;
/**
 * own_values as rebuilt by a write: registered texts plus 링크 (model/task-links.ts), and the scope's own key when the row
 * has one: a task's `after` (model/task-after.ts), an occurrence override's `item_memos` (model/item-memo.ts). Never a goal.
 */
export type TuOwnValues = { [key: string]: string | TuLink[] | TuItemMemos | TuTaskBase | true | string[] };
export const TU_EXTRA_LIMIT = 500;
export const TU_EXTRA_LABELS: Record<TuExtraKey, string> = {
  place: EXTRA_KEYS.place.label,
  cost: EXTRA_KEYS.cost.label,
  supplies: EXTRA_KEYS.supplies.label,
  duration: EXTRA_KEYS.duration.label,
};

export function extraKeys(): string[] {
  return Object.keys(EXTRA_KEYS);
}
export function extraKeysBySection(section: 'where' | 'more'): string[] {
  return Object.entries(EXTRA_KEYS)
    .filter(([, spec]) => (spec.section ?? 'more') === section)
    .map(([key]) => key);
}
export function extraLabel(key: string): string {
  return EXTRA_KEYS[key]?.label ?? key;
}
export function extraLimit(key: string): number {
  return EXTRA_KEYS[key]?.max ?? TU_EXTRA_LIMIT;
}

const bad = /[\0\uD800-\uDFFF]/u;
function validExtraFieldValue(v: unknown, spec: ExtraFieldSpec): boolean {
  if (spec.type === 'text') {
    if (typeof v !== 'string' || bad.test(v) || v.length > spec.max * 2) return false;
    const len = [...v].length;
    return len >= spec.min && len <= spec.max;
  }
  return false;
}

/**
 * Shared own_values validator (mirrors SQL flowme_private.tu_own_values_valid_v1).
 * - Tasks: `allowGoal: true`, `allowNull: true` (`isExtraValues`).
 * - Repeats & occurrence overrides: `allowGoal: false` (`isRepeatOwnValues` / `isOccurrenceOwnValues`).
 */
export function isValidOwnValues(x: unknown, options: { allowGoal: boolean; allowNull?: boolean; allowAfter?: boolean; allowItemMemos?: boolean; allowBase?: boolean }): boolean {
  if (x === null) return Boolean(options.allowNull);
  if (typeof x !== 'object' || Array.isArray(x)) return false;
  const proto = Object.getPrototypeOf(x);
  if (proto !== Object.prototype && proto !== null) return false;
  return Object.entries(x as Record<string, unknown>).every(([k, v]) => {
    if (k === 'goal') return options.allowGoal && isGoal(v);
    // 링크 (20261202100000): 0..5 {url, label?}, tasks, repeats and occurrence overrides alike.
    if (k === 'links') return isLinkList(v);
    // 이어진 일 (20261202100000): tasks only (SQL: with allow_goal).
    if (k === 'after') return Boolean(options.allowAfter) && isAfterId(v);
    // 하위 항목 메모 '이번만' (20261202100000): occurrence overrides only (SQL: without allow_goal, refused on repeats).
    if (k === 'item_memos') return Boolean(options.allowItemMemos) && isItemMemoMap(v);
    // 이어진 날짜 · 이정표 · 확인 · 묶음 (20261204100000, model/task-base.ts): tasks only (SQL: with allow_goal).
    if (isV14TaskKey(k)) return Boolean(options.allowBase) && validV14Value(k, v);
    if (!Object.hasOwn(EXTRA_KEYS, k)) return false;
    return validExtraFieldValue(v, EXTRA_KEYS[k]);
  });
}

/** The shape accepted for task own_values (task.set group 'extra'): null or object of EXTRA_KEYS + links + after + v1.4 keys (+ goal). */
export function isExtraValues(x: unknown): x is TuExtraValues | null {
  return isValidOwnValues(x, { allowGoal: true, allowNull: true, allowAfter: true, allowBase: true });
}

/** The shape accepted for repeat own_values (repeat.put / repeat.split): non-null object of EXTRA_KEYS + links (no goal). */
export function isRepeatOwnValues(x: unknown): x is TuOwnValues {
  return isValidOwnValues(x, { allowGoal: false, allowNull: false });
}

/** The shape accepted for occurrence own_values override (occ.put value.own_values): null or object of EXTRA_KEYS + links + item_memos (no goal). */
export function isOccurrenceOwnValues(x: unknown): x is TuOwnValues | null {
  return isValidOwnValues(x, { allowGoal: false, allowNull: true, allowItemMemos: true });
}

/**
 * own_values keys this build can neither read nor write: not goal, links or a registered text. Both validators (here and
 * SQL tu_own_values_valid_v1) accept only known keys, so such a key comes from a newer build; the read-level gate keeps
 * this build off the server before a newer build may write one (wire TU_READ_LEVEL).
 */
// Read lazily: model/task-base.ts reaches this module through flow/projection (addMonthsClamped), so its exports may not
// be initialised yet while this one loads.
const KNOWN_OWN_KEYS = new Set<string>(['goal', 'links', 'after', 'item_memos']);
const knownOwnKey = (k: string) => KNOWN_OWN_KEYS.has(k) || isV14TaskKey(k);
/** Keys only a task holds: a write that turns a task into a repeat leaves them behind (repeat/commands draftFromLine). */
export function taskOnlyOwnKeys(): readonly string[] {
  return ['after', ...V14_TASK_KEYS];
}
export function withoutTaskOnlyKeys(own: TuOwnValues): TuOwnValues {
  const drop = taskOnlyOwnKeys();
  return Object.fromEntries(Object.entries(own).filter(([k]) => !drop.includes(k)));
}
export function unknownOwnKeys(own: unknown): string[] {
  if (!own || typeof own !== 'object' || Array.isArray(own)) return [];
  return Object.keys(own).filter(k => !knownOwnKey(k) && !Object.hasOwn(EXTRA_KEYS, k));
}
/**
 * The unknown keys a rebuilt own_values would lose. The store refuses such a write ('unknown-fields') instead of dropping
 * what it cannot read; it cannot keep them either, since its own write check would refuse them (Codex r2 FIX 2).
 */
export function droppedOwnKeys(before: unknown, after: unknown): string[] {
  const kept = after && typeof after === 'object' && !Array.isArray(after) ? after : {};
  return unknownOwnKeys(before).filter(k => !Object.hasOwn(kept, k));
}

/** Reads only registered text extra fields (ignoring unknown/empty values and goal). */
export function readExtraTexts(own: unknown): TuExtraTextValues {
  if (!own || typeof own !== 'object' || Array.isArray(own)) return {};
  const out: TuExtraTextValues = {};
  for (const [k, spec] of Object.entries(EXTRA_KEYS)) {
    const v = (own as Record<string, unknown>)[k];
    if (validExtraFieldValue(v, spec)) out[k] = v as string;
  }
  return out;
}

/**
 * Everything a write must carry over besides the key it changes: registered texts, a valid `links` list (kept as is, an
 * empty override list included), a valid `after` / `item_memos`, and the v1.4 task keys (base, due_base, milestone, checks,
 * section). Goal is not here (tasks add it back). Before 링크 every rebuilt own_values dropped keys it did
 * not know, so a place edit on one device would have erased links written on another.
 */
export function readOwnValues(own: unknown): TuOwnValues {
  const out: TuOwnValues = { ...readExtraTexts(own) };
  if (own && typeof own === 'object' && !Array.isArray(own)) {
    const links = (own as Record<string, unknown>).links;
    if (isLinkList(links)) out.links = links.map(l => ({ ...l }));
    // The scope's own key travels with the row (r4): a task's `after`, an occurrence override's `item_memos`. A row of the
    // other scope never holds it (both validators refuse it), and a write that changes scope (task → repeat) leaves it out.
    const after = (own as Record<string, unknown>).after;
    if (isAfterId(after)) out.after = after;
    const memos = (own as Record<string, unknown>).item_memos;
    if (isItemMemoMap(memos)) out.item_memos = { ...memos };
    // 묶음 v1.4 (model/task-base.ts): base, due_base, milestone, checks, section travel with the task like `after`.
    Object.assign(out, readV14Values(own));
  }
  return out;
}

/** What a task row holds today (own_values extras + links + optional goal; anything unknown is ignored when reading). */
export function readExtra(own: unknown): TuExtraValues {
  if (!own || typeof own !== 'object' || Array.isArray(own)) return {};
  const out = { ...readOwnValues(own) } as TuExtraValues;
  const goal = (own as Record<string, unknown>).goal;
  if (isGoal(goal)) out.goal = goal;
  return out;
}

/**
 * Single resolver for reading a repeat's effective extra values (detail view, time grid duration, detach, etc.).
 * Occurrence override (`occurrence.ext.own_values`) wins per key when present; otherwise falls back to `repeat.own_values`.
 */
export function resolveRepeatExtras(
  repeat: { own_values?: unknown } | null | undefined,
  occurrence?: { ext?: { own_values?: unknown } | null } | null,
): TuExtraTextValues {
  const base = readExtraTexts(repeat?.own_values);
  const override = readExtraTexts(occurrence?.ext?.own_values);
  return { ...base, ...override };
}

/** The task's goal, or null (a plain check task). */
export function readGoal(own: unknown): TuGoal | null {
  return readExtra(own).goal ?? null;
}

function cleanExtraText(key: string, text: string): string {
  const max = extraLimit(key);
  const collapsed = text.replace(/[\r\n]+/g, ' ').replace(/\0/g, '').trim();
  const chars = [...collapsed];
  return chars.length > max ? chars.slice(0, max).join('') : collapsed;
}

/** Updates one registered extra key on a text-only extras object (used by repeats); empty text removes the key. */
export function nextExtraTexts(own: unknown, key: string, text: string): TuExtraTextValues {
  const next = { ...readExtraTexts(own) };
  if (!Object.hasOwn(EXTRA_KEYS, key)) return next;
  const clean = cleanExtraText(key, text);
  if (clean) next[key] = clean; else delete next[key];
  return next;
}

/** The whole new value for one task change: trimmed, an empty text removes the key, nothing left is null. Links are kept. */
export function nextExtra(own: unknown, key: string, text: string): TuExtraValues | null {
  const next: Record<string, TuOwnValues[string] | TuGoal | undefined> = { ...readOwnValues(own) };
  const goal = readGoal(own);
  if (goal) next.goal = goal;
  if (!Object.hasOwn(EXTRA_KEYS, key)) return Object.keys(next).length ? (next as TuExtraValues) : null;
  const clean = cleanExtraText(key, text);
  if (clean) next[key] = clean; else delete next[key];
  return Object.keys(next).length ? (next as TuExtraValues) : null;
}

/** The whole new own_values with this goal (null removes it), the texts and links kept. Send as task.set group 'extra'. */
export function nextGoal(own: unknown, goal: TuGoal | null): TuExtraValues | null {
  const next: Record<string, TuOwnValues[string] | TuGoal | undefined> = { ...readOwnValues(own) };
  if (goal) next.goal = { target: goal.target, unit: goal.unit };
  return Object.keys(next).length ? (next as TuExtraValues) : null;
}

/**
 * Strips repeat `own_values` from a single op at send/replay time when `writeExtras` is false (Step A gate).
 * Returns `null` if stripping leaves an `occ.put` with no remaining fields or `add` delta.
 */
export function gateRepeatOpForSend(op: TuOp, writeExtras = REPEAT_EXTRAS_WRITE): TuOp | null {
  if (writeExtras) return op;
  if (op.kind === 'repeat.put' || op.kind === 'repeat.split') {
    if (!Object.hasOwn(op.row, 'own_values')) return op;
    const { own_values: _omit, ...row } = op.row;
    return { ...op, row };
  }
  if (op.kind === 'occ.put') {
    if (!Object.hasOwn(op.value, 'own_values')) return op;
    const { own_values: _omit, ...value } = op.value;
    if (Object.keys(value).length === 0 && !Object.hasOwn(op, 'add')) return null;
    return { ...op, value };
  }
  return op;
}

/**
 * Strips repeat `own_values` from a command's ops at send/replay time when `writeExtras` is false:
 * - `repeat.put` / `repeat.split`: removes `row.own_values` (keeps all other fields).
 * - `occ.put`: removes `value.own_values` (drops op only if no other fields or `add` remain).
 * - Detach carry-over (`occ.put` with `status:'detached'` paired with `task.set(group:'extra')` on that detached task):
 *   strips repeat extra keys from the detached task's `own_values`, keeping `goal` if present.
 */
export function gateCommandOpsForSend(ops: readonly TuOp[], writeExtras = REPEAT_EXTRAS_WRITE): TuOp[] {
  if (writeExtras) return [...ops];
  const detachedTaskIds = new Set<string>();
  for (const op of ops) {
    if (op.kind === 'occ.put' && op.value.status === 'detached' && op.value.detached_task_id) {
      detachedTaskIds.add(op.value.detached_task_id);
    }
  }
  const out: TuOp[] = [];
  for (const op of ops) {
    if (op.kind === 'task.set' && op.group === 'extra' && detachedTaskIds.has(op.id)) {
      const goal = readGoal(op.value.own_values);
      if (goal) out.push({ ...op, value: { own_values: { goal } } });
      continue;
    }
    const gated = gateRepeatOpForSend(op, false);
    if (gated) out.push(gated);
  }
  return out;
}

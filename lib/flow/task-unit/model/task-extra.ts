// A task's own extra values (장소 · 비용 · 준비물 · 걸리는 시간), stored in tu_tasks_v1.own_values through the task.set
// group "extra". Free text, each up to TU_EXTRA_LIMIT characters; an empty value removes the key.
// 기록 종류 v3 (11/24): the same object also holds the task's goal, `goal: {target, unit}` (model/goal.ts). Changing a text
// value keeps the goal and changing the goal keeps the texts, so both always travel as one whole own_values.
import { isGoal, type TuGoal } from './goal';

export const TU_EXTRA_KEYS = ['place', 'cost', 'supplies', 'duration'] as const;
export type TuExtraKey = typeof TU_EXTRA_KEYS[number];
export type TuExtraValues = Partial<Record<TuExtraKey, string>> & { goal?: TuGoal };
export const TU_EXTRA_LIMIT = 500;
export const TU_EXTRA_LABELS: Record<TuExtraKey, string> = { place: '장소', cost: '비용', supplies: '준비물', duration: '걸리는 시간' };

const bad = /[\0\uD800-\uDFFF]/u;
/** The shape the client, the local server and the SQL function all accept: null, or an object of known keys (text, or the goal). */
export function isExtraValues(x: unknown): x is TuExtraValues | null {
  if (x === null) return true;
  if (typeof x !== 'object' || Array.isArray(x)) return false;
  return Object.entries(x as Record<string, unknown>).every(([k, v]) => k === 'goal' ? isGoal(v) : (TU_EXTRA_KEYS as readonly string[]).includes(k)
    && typeof v === 'string' && v.length > 0 && v.length <= TU_EXTRA_LIMIT && !bad.test(v));
}
/** What a row holds today (own_values was unused before; anything unknown is ignored when reading). */
export function readExtra(own: unknown): TuExtraValues {
  if (!own || typeof own !== 'object' || Array.isArray(own)) return {};
  const out: TuExtraValues = {};
  for (const k of TU_EXTRA_KEYS) { const v = (own as Record<string, unknown>)[k]; if (typeof v === 'string' && v) out[k] = v; }
  const goal = (own as Record<string, unknown>).goal;
  if (isGoal(goal)) out.goal = goal;
  return out;
}
/** The task's goal, or null (a plain check task). */
export function readGoal(own: unknown): TuGoal | null {
  return readExtra(own).goal ?? null;
}
/** The whole new value for one change: trimmed, an empty text removes the key, nothing left is null. */
export function nextExtra(own: unknown, key: TuExtraKey, text: string): TuExtraValues | null {
  const next = { ...readExtra(own) };
  const clean = text.replace(/[\r\n]+/g, ' ').trim().slice(0, TU_EXTRA_LIMIT);
  if (clean) next[key] = clean; else delete next[key];
  return Object.keys(next).length ? next : null;
}
/** The whole new own_values with this goal (null removes it), the texts kept. Send as task.set group 'extra'. */
export function nextGoal(own: unknown, goal: TuGoal | null): TuExtraValues | null {
  const next = { ...readExtra(own) };
  if (goal) next.goal = { target: goal.target, unit: goal.unit }; else delete next.goal;
  return Object.keys(next).length ? next : null;
}

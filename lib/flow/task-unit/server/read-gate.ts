// 읽기 수준 게이트 (Codex r2 FIX 1, 12/1): the deploy order for 20261202100000's fields (링크, 이어진 일, 하위 항목 메모) and
// 시간 조각 (read app → old apps gone → DB → writes) is enforced here, not only written down. Each TU request names the read level of the app that sent it (TU_READ_HEADER, absent
// = 0 on builds before 12/1). The operator raises the server's floor once every device runs a level-2 app; only then may
// field or block writes reach the database, and only while their own server switch is on. Docs:
// docs/specs/2026-12-01-links-time-blocks/ROLLOUT.md.
//
// A refused request answers 503 'unavailable': the app keeps its outbox and retries, so nothing is lost; an old app keeps
// waiting until it is reloaded (it already shows the newer-build notice, W-VER-01).
import { isTimeBlockOp } from '../model/time-blocks';
import { isSeriesOp } from '../model/anchor-series';
import { V14_RULE_KEYS, V14_TASK_KEYS } from '../model/task-base';
import type { TuRequest } from '../model/wire';

type Env = Record<string, string | undefined>;
export type TuReadGate = { minRead: number; fields: boolean; timeBlocks: boolean; oldScreenClosed: boolean; dates: boolean; series?: boolean; seriesRead?: boolean };
export type TuGateRefusal = 'read-level' | 'fields-off' | 'time-blocks-off' | 'dates-off' | 'series-off';
/**
 * The read level each switch's data needs, fixed per switch (TECH-DESIGN §3 '함정'). Comparing against the build's own
 * TU_READ_LEVEL tied every older switch to the newest level: a level-3 build on a MIN_READ=2 server answered link and
 * block writes 'fields-off' / 'time-blocks-off' and opened the old screen's return again. Never raise these two.
 */
export const FIELDS_MIN_READ = 2;
/** 묶음 v1.4 (20261204100000): base · due_base · milestone · checks · section, repeat months · from · calendar, Flow 이정표·묶음. */
export const DATES_MIN_READ = 3;
/** 날짜 미정 일정 보관 (20261207130000): anchorSeries rows (model/anchor-series.ts). */
export const SERIES_MIN_READ = 4;

/**
 * FLOWME_TU_MIN_READ: the lowest read level served (unset or not a small whole number: 0, every app).
 * FLOWME_TU_FIELDS_WRITE=on / FLOWME_TU_TIME_BLOCKS_WRITE=on: field (20261202100000) / block writes accepted, and only with
 * FLOWME_TU_MIN_READ ≥ 2 (FIELDS_MIN_READ).
 * FLOWME_TU_DATES_WRITE=on: 묶음 v1.4 writes (carriesV14, flowCarriesV14) accepted, and only with FLOWME_TU_MIN_READ ≥ 3
 * (DATES_MIN_READ). Off by default; never turned off again once a row holds a v1.4 key (TECH-DESIGN §3 끄기·롤백).
 * Block writes also need the old screen closed (FLOWME_ALPHA_OLD_SCREEN=closed): a return to it and a later re-move would
 * hard-delete the tasks and with them their blocks (FK cascade).
 */
export function readTuReadGate(env: Env): TuReadGate {
  const raw = env.FLOWME_TU_MIN_READ ?? '';
  return {
    minRead: /^\d{1,2}$/.test(raw) ? Number(raw) : 0,
    fields: env.FLOWME_TU_FIELDS_WRITE === 'on',
    timeBlocks: env.FLOWME_TU_TIME_BLOCKS_WRITE === 'on',
    oldScreenClosed: env.FLOWME_ALPHA_TU === 'enabled' && env.FLOWME_ALPHA_OLD_SCREEN === 'closed',
    dates: env.FLOWME_TU_DATES_WRITE === 'on',
    ...(env.FLOWME_TU_SERIES_WRITE === 'on' ? { series: true } : {}),
    ...(env.FLOWME_TU_SERIES_READ === 'on' ? { seriesRead: true } : {}),
  };
}
/** Whether block writes may be on: also what keeps the old screen's return closed while they are (migration-handler). */
export function timeBlocksGateOn(env: Env): boolean {
  const gate = readTuReadGate(env);
  return gate.timeBlocks && gate.minRead >= FIELDS_MIN_READ;
}

/** The read level a request declares; anything else is 0 (an app from before 12/1). */
export function tuReadLevel(headers: Headers): number {
  const v = headers.get('x-flowme-tu-read') ?? '';
  return /^\d{1,2}$/.test(v) ? Number(v) : 0;
}

/** own_values keys added by 20261202100000: 링크 (tasks, repeats, overrides), 이어진 일 (tasks), '이번만' item memos (overrides). */
const NEW_OWN_KEYS = ['links', 'after', 'item_memos'] as const;
/**
 * An op that writes one of 20261202100000's fields: an own_values holding a new key (tasks, repeats, repeat splits,
 * occurrence overrides; an empty link list included), or a checklist with an item memo (repeat.put / repeat.split).
 */
export function carriesNewFields(op: unknown, depth = 0): boolean {
  if (!op || typeof op !== 'object' || depth > 4) return false;
  for (const [k, v] of Object.entries(op as Record<string, unknown>)) {
    if (k === 'own_values' && v && typeof v === 'object' && !Array.isArray(v) && NEW_OWN_KEYS.some(key => Object.hasOwn(v, key))) return true;
    if (k === 'checklist' && Array.isArray(v) && v.some(item => item && typeof item === 'object' && Object.hasOwn(item, 'memo'))) return true;
    if (v && typeof v === 'object' && !Array.isArray(v) && carriesNewFields(v, depth + 1)) return true;
  }
  return false;
}

const plainObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
/** A task own_values holding a v1.4 key, or a repeat rule holding a v1.4 rule key. */
function v14Value(key: string, v: unknown): boolean {
  if (key === 'own_values') return plainObject(v) && V14_TASK_KEYS.some(k => Object.hasOwn(v, k));
  if (key === 'rule') return plainObject(v) && V14_RULE_KEYS.some(k => Object.hasOwn(v, k));
  return false;
}
/**
 * An op that writes 20261204100000's data (묶음 v1.4): an own_values holding base · due_base · milestone · checks · section
 * (task.put cannot carry own_values; task.set 'extra' can), or a repeat rule with months · from · calendar (repeat.put,
 * repeat.split). A write that removes the last such key carries none. 폴더 보관: a folder.put / folder.set with closed_on
 * (a date, or null to open it again: the SQL before 20261204100000 refuses the key either way).
 */
export function carriesV14(op: unknown, depth = 0): boolean {
  if (!plainObject(op) || depth > 4) return false;
  if (depth === 0 && (op.kind === 'folder.set' || op.kind === 'folder.put')) {
    const patch = op.kind === 'folder.set' ? op.value : op.row;
    if (plainObject(patch) && Object.hasOwn(patch, 'closed_on')) return true;
  }
  for (const [k, v] of Object.entries(op)) {
    if (v14Value(k, v)) return true;
    if (plainObject(v) && carriesV14(v, depth + 1)) return true;
  }
  return false;
}

const V14_STEP_KEYS = ['anchorKey', 'sectionKey', 'dueDate'] as const;
function v14Step(step: unknown): boolean {
  if (!plainObject(step)) return false;
  if (V14_STEP_KEYS.some(k => Object.hasOwn(step, k))) return true;
  if (plainObject(step.when) && step.when.unit === 'fixed') return true;
  return plainObject(step.repeat) && v14Value('rule', step.repeat.rule);
}
function v14Flow(x: unknown): boolean {
  if (!plainObject(x)) return false;
  if (['anchors', 'sections'].some(k => Object.hasOwn(x, k))) return true;
  if (plainObject(x.ext) && ['anchors', 'sections'].some(k => Object.hasOwn(x.ext as object, k))) return true;
  return Array.isArray(x.steps) && x.steps.some(v14Step);
}
/**
 * A Flow write (server/flow-handler.ts) that carries 묶음 v1.4 data: a draft or version with 이정표 · 묶음 (`anchors`,
 * `sections`, top level or in ext) or a step with anchorKey · sectionKey · dueDate · when.unit 'fixed' · a v1.4 repeat rule;
 * or rows an import makes (tasks with v1.4 own_values, repeats with v1.4 rules). Pass the request's draft and the plan's rows.
 */
export function flowCarriesV14(x: { draft?: unknown; rows?: { versions?: unknown[]; tasks?: unknown[]; repeats?: unknown[] } }): boolean {
  if (v14Flow(x.draft)) return true;
  const rows = x.rows;
  if (!rows) return false;
  return (rows.versions ?? []).some(v14Flow) || (rows.tasks ?? []).some(t => plainObject(t) && v14Value('own_values', t.own_values)) ||
    (rows.repeats ?? []).some(r => plainObject(r) && v14Value('rule', r.rule));
}
/** Whether 묶음 v1.4 writes may reach the database for a request at `level`. */
export function datesWriteOpen(gate: TuReadGate, level: number): boolean {
  return gate.dates && gate.minRead >= DATES_MIN_READ && level >= DATES_MIN_READ;
}

/**
 * FLOWME_TU_SERIES_WRITE=on: series writes (series.* ops, a Flow import that keeps a series) accepted from an app at read
 * level 4 with the series read open, and only with the old screen closed (its return would hard-delete the 이정표 a series
 * counts from). The one switch for new series (r4 rule 7, Codex r3 P1-11): the app's ANCHOR_SERIES_WRITE only picks what
 * its screens offer. Off: an import with a repeat that would wait for its 이정표 is refused, 'series-off'
 * (server/flow-import); one its rule places now goes in as an ordinary repeat; a series command waits (503) and goes again.
 * r4 rule 5 (Codex r3 P0-06): it does not follow FLOWME_TU_MIN_READ, so an app rollback (MIN_READ back to 3) leaves it open,
 * and no rollback closes it: the series stay, an older app never sees them.
 */
export function seriesWriteOpen(gate: TuReadGate, level: number): boolean {
  return !!gate.series && seriesReadOpen(gate, level) && gate.oldScreenClosed;
}
/**
 * FLOWME_TU_SERIES_READ=on (묶음 A applied: tu_anchor_series_v1 and the v2 functions, FLOW-A2-SPEC 3-1): an app at read
 * level 4 is served by flowme_tu_pull_v2 / flowme_tu_apply_v2 / flowme_tu_backup_v2 (anchorSeries rows; an 이정표 date save
 * must carry its series). Below 4, or with it off, the v1 functions answer exactly as before: an old app never sees a series.
 */
export function seriesReadOpen(gate: TuReadGate, level: number): boolean {
  return !!gate.seriesRead && level >= SERIES_MIN_READ;
}

export function tuGateRefusal(gate: TuReadGate, level: number, body: TuRequest<unknown>): TuGateRefusal | null {
  if (level < gate.minRead) return 'read-level';
  if (body.kind !== 'apply') return null;
  const ops: unknown[] = body.batch.commands.flatMap(c => c.ops as unknown[]);
  // Each switch against its own fixed level (never the build's TU_READ_LEVEL, see FIELDS_MIN_READ).
  const floor = gate.minRead >= FIELDS_MIN_READ && level >= FIELDS_MIN_READ;
  if (ops.some(op => carriesNewFields(op)) && !(gate.fields && floor)) return 'fields-off';
  if (ops.some(op => isTimeBlockOp(op as { kind: string })) && !(gate.timeBlocks && floor && gate.oldScreenClosed)) return 'time-blocks-off';
  if (ops.some(op => carriesV14(op)) && !datesWriteOpen(gate, level)) return 'dates-off';
  if (ops.some(op => isSeriesOp(op as { kind: string })) && !seriesWriteOpen(gate, level)) return 'series-off';
  return null;
}

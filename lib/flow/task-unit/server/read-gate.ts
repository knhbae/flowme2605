// 읽기 수준 게이트 (Codex r2 FIX 1, 12/1): the deploy order for 20261202100000's fields (링크, 이어진 일, 하위 항목 메모) and
// 시간 조각 (read app → old apps gone → DB → writes) is enforced here, not only written down. Each TU request names the read level of the app that sent it (TU_READ_HEADER, absent
// = 0 on builds before 12/1). The operator raises the server's floor once every device runs a level-2 app; only then may
// field or block writes reach the database, and only while their own server switch is on. Docs:
// docs/specs/2026-12-01-links-time-blocks/ROLLOUT.md.
//
// A refused request answers 503 'unavailable': the app keeps its outbox and retries, so nothing is lost; an old app keeps
// waiting until it is reloaded (it already shows the newer-build notice, W-VER-01).
import { isTimeBlockOp } from '../model/time-blocks';
import { TU_READ_LEVEL, type TuRequest } from '../model/wire';

type Env = Record<string, string | undefined>;
export type TuReadGate = { minRead: number; fields: boolean; timeBlocks: boolean; oldScreenClosed: boolean };
export type TuGateRefusal = 'read-level' | 'fields-off' | 'time-blocks-off';

/**
 * FLOWME_TU_MIN_READ: the lowest read level served (unset or not a small whole number: 0, every app).
 * FLOWME_TU_FIELDS_WRITE=on / FLOWME_TU_TIME_BLOCKS_WRITE=on: field (20261202100000) / block writes accepted, and only with
 * FLOWME_TU_MIN_READ ≥ 2.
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
  };
}
/** Whether block writes may be on: also what keeps the old screen's return closed while they are (migration-handler). */
export function timeBlocksGateOn(env: Env): boolean {
  const gate = readTuReadGate(env);
  return gate.timeBlocks && gate.minRead >= TU_READ_LEVEL;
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

export function tuGateRefusal(gate: TuReadGate, level: number, body: TuRequest<unknown>): TuGateRefusal | null {
  if (level < gate.minRead) return 'read-level';
  if (body.kind !== 'apply') return null;
  const ops: unknown[] = body.batch.commands.flatMap(c => c.ops as unknown[]);
  const floor = gate.minRead >= TU_READ_LEVEL && level >= TU_READ_LEVEL;
  if (ops.some(op => carriesNewFields(op)) && !(gate.fields && floor)) return 'fields-off';
  if (ops.some(op => isTimeBlockOp(op as { kind: string })) && !(gate.timeBlocks && floor && gate.oldScreenClosed)) return 'time-blocks-off';
  return null;
}

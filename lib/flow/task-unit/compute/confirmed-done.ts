// next14c 2차 A: 서버가 저장을 확인한 완료만 보상에 반영하기 위한 순수 판정·추적 헬퍼.
// lib/flow/task-unit/store/* 는 수정하지 않고 공개 읽기 API(sendState, localOpState, isRejected, getHeld, peekLocalCheck)만 읽는다.
import { activeHeldOps, type TuHeldCommand, type TuSendState, type TuStore } from '../model/store-port';
import type { OccPatch } from '../model/stage3';
import type { TuOccurrence, TuRepeat, TuTask } from '../model/types';
import { recordVersion } from '../model/version';
import { noteDraft } from '../store/held-notes';
import { kstDateOf, rewardStorage } from './reward';

export type PendingDonePhase = 'sending' | 'waiting';

export type CompletionTarget =
  | { kind: 'task'; id: string }
  | { kind: 'repeat'; id: string; day: string };

export function completionTargetKey(target: CompletionTarget): string {
  return target.kind === 'task' ? 'task:' + target.id : 'rep:' + target.id + '|' + target.day;
}

export type PendingDoneItem = {
  key: string;
  kind: 'task' | 'repeat';
  id: string;
  day?: string;
  title: string;
  phase: PendingDonePhase;
  statusText: string;
};

export type RejectedCheckTarget =
  | { cmdId: string; kind: 'task'; id: string; today: string; title: string }
  | { cmdId: string; kind: 'repeat'; id: string; day: string; value: OccPatch; title: string };

export const PENDING_SENDING_TEXT = '저장하는 중…';
export const PENDING_WAITING_TEXT = '연결되면 저장돼요';
export const CHECK_REJECTED_TEXT = '저장하지 못해 체크를 풀었어요';

export function pendingDoneStatusText(phase: PendingDonePhase): string {
  return phase === 'waiting' ? PENDING_WAITING_TEXT : PENDING_SENDING_TEXT;
}

/**
 * True when a held command (400/rejected) contains ONLY completion check ops with no note text.
 * Completion commands that include note text (note.put / noteDraft) return false so they stay in 보관 메모.
 */
export function isCheckOnlyHeld(cmd: TuHeldCommand): boolean {
  if (cmd.previousEpoch || cmd.source) return false;
  if (noteDraft(cmd) !== undefined) return false;
  const ops = activeHeldOps(cmd);
  if (ops.length === 0) return false;
  return ops.every(op => {
    if (op.kind === 'task.set' && op.group === 'done') return op.value.status === 'done' && op.value.percent === 100;
    if (
      op.kind === 'occ.put' &&
      op.value.status === 'done' &&
      op.value.percent === 100 &&
      !('add' in op) && !('startedFrom' in op) &&
      Object.keys(op.value).every(key => key === 'status' || key === 'percent' || key === 'done_on')
    ) {
      return true;
    }
    return false;
  });
}

/** True when any active held command carries a completion/record note draft (보관 메모 카드 대상). */
export function hasHeldCompletionNote(held: readonly TuHeldCommand[]): boolean {
  return held.some(cmd => !cmd.previousEpoch && noteDraft(cmd) !== undefined);
}

/** Extracts retry targets from check-only 400 held commands. */
export function extractRejectedChecks(
  held: readonly TuHeldCommand[],
  store: Pick<TuStore, 'getTask' | 'getRepeats'>,
  today: string,
): RejectedCheckTarget[] {
  const out: RejectedCheckTarget[] = [];
  for (const cmd of held) {
    if (!isCheckOnlyHeld(cmd)) continue;
    for (const op of activeHeldOps(cmd)) {
      if (op.kind === 'task.set' && op.group === 'done' && op.value.status === 'done') {
        const title = store.getTask(op.id)?.title?.trim() || '할 일';
        out.push({ cmdId: cmd.cmdId, kind: 'task', id: op.id, today: op.value.done_on ?? today, title });
      } else if (op.kind === 'occ.put' && op.value.status === 'done') {
        const title = store.getRepeats().find(r => r.id === op.id)?.title?.trim() || '반복';
        out.push({ cmdId: cmd.cmdId, kind: 'repeat', id: op.id, day: op.day, value: op.value, title });
      }
    }
  }
  return out;
}

type ConfirmationStatus = 'confirmed' | 'pending' | 'rejected';

function isCompletionTarget(x: CompletionTarget | string): x is CompletionTarget {
  return typeof x === 'object' && x !== null && 'kind' in x && 'id' in x;
}

/**
 * Checks whether any non-epoch held command rejects a completion for the exact target
 * (task ID, or repeat ID + occurrence day). Another day of the same repeat never matches.
 */
export function hasHeldDoneForTarget(
  held: readonly TuHeldCommand[],
  target: CompletionTarget,
  opId?: string | null,
): boolean {
  if (!held.length) return false;
  for (const cmd of held) {
    if (cmd.previousEpoch) continue;
    for (const op of activeHeldOps(cmd)) {
      if (opId && op.opId === opId) return true;
      if (target.kind === 'task') {
        if (op.kind === 'task.set' && op.group === 'done' && op.value.status === 'done' && op.id === target.id) {
          return true;
        }
      } else if (
        op.kind === 'occ.put' &&
        op.value.status === 'done' &&
        op.id === target.id &&
        op.day === target.day
      ) {
        return true;
      }
    }
  }
  return false;
}

function hasHeldDoneForTargets(
  held: readonly TuHeldCommand[],
  targets: readonly (CompletionTarget | string)[],
  opId?: string | null,
): boolean {
  if (!held.length || !targets.length) return false;
  for (const t of targets) {
    if (isCompletionTarget(t)) {
      if (hasHeldDoneForTarget(held, t, opId)) return true;
    } else if (hasHeldDoneForEntities(held, [t])) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a local completion op (from peekLocalCheck / peekUndo) has been confirmed by the server.
 * Distinguishes targets by task ID, or repeat ID + occurrence day, AND command opId so a rejection or
 * in-flight command on another occurrence of the same repeat never hides an already-confirmed completion.
 */
export function checkCompletionOpStatus(
  store: Pick<TuStore, 'sendState' | 'localOpState' | 'isRejected' | 'getHeld'>,
  opId: string | null | undefined,
  targets: readonly (CompletionTarget | string)[],
): ConfirmationStatus {
  if (opId && store.isRejected?.([opId])) return 'rejected';
  const entityIds = [...new Set(targets.map(t => (isCompletionTarget(t) ? t.id : t)))];
  const held = store.getHeld?.() ?? [];

  if (opId && typeof store.localOpState === 'function') {
    const opState = store.localOpState(opId);
    if (opState === null) {
      // This exact command left both outbox and held without being rejected.
      return 'confirmed';
    }
    if (typeof store.sendState !== 'function') return 'confirmed';
    if (hasHeldDoneForTargets(held, targets, opId)) return 'rejected';
    const st: TuSendState = entityIds.length > 0 ? store.sendState(entityIds) : 'sent';
    return st === 'sent' ? 'confirmed' : 'pending';
  }

  if (targets.length > 0 && hasHeldDoneForTargets(held, targets, opId)) return 'rejected';
  if (typeof store.sendState !== 'function') return 'confirmed';

  const st: TuSendState = entityIds.length > 0 ? store.sendState(entityIds) : 'sent';
  return st === 'sent' ? 'confirmed' : 'pending';
}

function hasHeldDoneForEntities(held: readonly TuHeldCommand[], entityIds: readonly string[]): boolean {
  if (!held.length || !entityIds.length) return false;
  const set = new Set(entityIds);
  for (const cmd of held) {
    if (cmd.previousEpoch) continue;
    for (const op of activeHeldOps(cmd)) {
      if (!set.has(op.id)) continue;
      if (op.kind === 'task.set' && op.group === 'done' && op.value.status === 'done') return true;
      if (op.kind === 'occ.put' && op.value.status === 'done') return true;
    }
  }
  return false;
}

type StoreTracker = {
  /** Keys ('task:<id>' | 'rep:<repeatId>|<day>') already server-confirmed while remaining done. */
  confirmedKeys: Set<string>;
  /** Exact completion stamps persisted per owner so non-completion edits (title/memo) after reload keep confirmed status. */
  confirmedStamps: Map<string, string>;
  stampsLoaded: boolean;
  /** Most recent local check opId associated with a specific completion target key while pending confirmation. */
  pendingOpByKey: Map<string, string>;
  /** Completion opIds already confirmed once (idempotency guard). */
  confirmedOpIds: Set<string>;
};

const trackers = new WeakMap<object, StoreTracker>();
const CONFIRMED_STAMPS_KEY = (owner: string) => 'flowme:tu-confirmed-done:v1:' + owner;

function readPersistedStamps(owner: string): Map<string, string> {
  const out = new Map<string, string>();
  try {
    const raw = rewardStorage()?.getItem(CONFIRMED_STAMPS_KEY(owner));
    if (!raw) return out;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object') return out;
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') out.set(k, v);
    }
  } catch { /* ignore */ }
  return out;
}

function writePersistedStamps(owner: string, stamps: Map<string, string>): void {
  try {
    const storage = rewardStorage();
    if (!storage) return;
    // Keep map bounded to latest 200 entries so localStorage stays tiny.
    if (stamps.size > 200) {
      const drop = stamps.size - 200;
      let i = 0;
      for (const k of stamps.keys()) {
        if (i++ >= drop) break;
        stamps.delete(k);
      }
    }
    storage.setItem(CONFIRMED_STAMPS_KEY(owner), JSON.stringify(Object.fromEntries(stamps)));
  } catch { /* ignore */ }
}

function trackerFor(store: object): StoreTracker {
  let t = trackers.get(store);
  if (!t) {
    t = { confirmedKeys: new Set(), confirmedStamps: new Map(), stampsLoaded: false, pendingOpByKey: new Map(), confirmedOpIds: new Set() };
    trackers.set(store, t);
  }
  return t;
}

function ensureStampsLoaded(store: TuStore, tracker: StoreTracker): void {
  if (tracker.stampsLoaded) return;
  tracker.stampsLoaded = true;
  if (!store.owner) return;
  for (const [k, v] of readPersistedStamps(store.owner)) {
    if (!tracker.confirmedStamps.has(k)) tracker.confirmedStamps.set(k, v);
  }
}

function taskCompletionStamp(task: TuTask | undefined): string | null {
  if (!task || task.deleted_at || task.status !== 'done') return null;
  const done = task.groups?.done;
  if (!done || done.s <= 0) return null;
  return `${kstDateOf(task.done_on) ?? ''}|${done.s}|${done.t}`;
}

function occCompletionStamp(occ: TuOccurrence | undefined): string | null {
  if (!occ || occ.deleted_at || occ.status !== 'done') return null;
  const ver = recordVersion(occ);
  if (occ.seq <= 0 || ver <= 0) return null;
  return `${occDoneDay(occ) ?? ''}|${ver}`;
}

function recordConfirmedCompletion(store: TuStore, tracker: StoreTracker, kind: 'task' | 'repeat', id: string, day: string | null | undefined, key: string): void {
  tracker.confirmedKeys.add(key);
  ensureStampsLoaded(store, tracker);
  const stamp = kind === 'task'
    ? taskCompletionStamp(store.getTask?.(id))
    : occCompletionStamp(store.getOccurrences?.().find(o => !o.deleted_at && o.repeat_id === id && o.day === (day ?? '')));
  if (stamp && tracker.confirmedStamps.get(key) !== stamp) {
    tracker.confirmedStamps.set(key, stamp);
    if (store.owner) writePersistedStamps(store.owner, tracker.confirmedStamps);
  }
}

function isConfirmedByStoredRow(store: TuStore, tracker: StoreTracker, kind: 'task' | 'repeat', id: string, day: string | null | undefined, key: string): boolean {
  if (kind === 'task') {
    const task = store.getTask?.(id);
    if (!task || task.deleted_at || task.status !== 'done') return false;
    // A completion written by another device could only arrive via the server, so local non-done edits (title/memo) never unconfirm it.
    if (task.groups?.done && store.deviceId && task.groups.done.d !== store.deviceId) return true;
    ensureStampsLoaded(store, tracker);
    const stamp = taskCompletionStamp(task);
    return !!stamp && tracker.confirmedStamps.get(key) === stamp;
  }
  const occ = store.getOccurrences?.().find(o => !o.deleted_at && o.repeat_id === id && o.day === (day ?? ''));
  if (!occ || occ.deleted_at || occ.status !== 'done') return false;
  if (store.deviceId && occ.device_id && occ.device_id !== store.deviceId && occ.seq > 0) return true;
  ensureStampsLoaded(store, tracker);
  const stamp = occCompletionStamp(occ);
  return !!stamp && tracker.confirmedStamps.get(key) === stamp;
}

function bindLocalCheckOpForTarget(store: TuStore, tracker: StoreTracker, target: CompletionTarget, key: string) {
  if (tracker.confirmedKeys.has(key)) return;
  const sig = store.peekLocalCheck?.();
  if (!sig?.opId || tracker.confirmedOpIds.has(sig.opId)) return;
  if (!sig.ids.includes(target.id)) return;
  if (!tracker.pendingOpByKey.has(key)) {
    tracker.pendingOpByKey.set(key, sig.opId);
  }
}

function phaseFromSendState(st: TuSendState): PendingDonePhase {
  return st === 'sending' ? 'sending' : 'waiting';
}

/**
 * Evaluates a single done row's confirmation state using the shared per-store tracker.
 * Returns null if confirmed (or rejected), or 'sending' | 'waiting' if still awaiting server confirmation.
 */
export function pendingDonePhaseForRow(
  store: TuStore,
  kind: 'task' | 'repeat',
  id: string,
  day: string | null | undefined,
  isDone: boolean,
): PendingDonePhase | null {
  const target: CompletionTarget = kind === 'task' ? { kind: 'task', id } : { kind: 'repeat', id, day: day ?? '' };
  const key = completionTargetKey(target);
  const tracker = trackerFor(store);
  if (!isDone) {
    tracker.confirmedKeys.delete(key);
    tracker.pendingOpByKey.delete(key);
    if (tracker.confirmedStamps.delete(key) && store.owner) {
      writePersistedStamps(store.owner, tracker.confirmedStamps);
    }
    return null;
  }
  if (typeof store.sendState !== 'function') {
    recordConfirmedCompletion(store, tracker, kind, id, day, key);
    return null;
  }
  const held = store.getHeld?.() ?? [];
  if (hasHeldDoneForTarget(held, target)) {
    tracker.confirmedKeys.delete(key);
    tracker.pendingOpByKey.delete(key);
    return null;
  }
  if (tracker.confirmedKeys.has(key)) return null;
  if (isConfirmedByStoredRow(store, tracker, kind, id, day, key)) {
    tracker.confirmedKeys.add(key);
    return null;
  }

  bindLocalCheckOpForTarget(store, tracker, target, key);
  const opId = tracker.pendingOpByKey.get(key);
  if (opId) {
    const status = checkCompletionOpStatus(store, opId, [target]);
    if (status === 'confirmed') {
      recordConfirmedCompletion(store, tracker, kind, id, day, key);
      tracker.confirmedOpIds.add(opId);
      tracker.pendingOpByKey.delete(key);
      return null;
    }
    if (status === 'rejected') {
      tracker.pendingOpByKey.delete(key);
      return null;
    }
    return phaseFromSendState(store.sendState([id]));
  }

  const st = store.sendState([id]);
  if (st === 'sent') {
    recordConfirmedCompletion(store, tracker, kind, id, day, key);
    return null;
  }
  return phaseFromSendState(st);
}

function occDoneDay(occ: Pick<TuOccurrence, 'done_on' | 'at_ms' | 'day'>): string | null {
  return kstDateOf(occ.done_on) ?? (occ.at_ms != null ? kstDateOf(occ.at_ms) : null) ?? kstDateOf(occ.day);
}

/**
 * Splits today's locally-done tasks & repeat occurrences into:
 * - confirmedTasks / confirmedOccurrences: server-confirmed completions for TodayTraceBar & TodayDoneSheet
 * - pendingItems: in-flight / waiting completions for the '저장하는 중' zone in TodayDoneSheet
 * - hasHeldNote: whether a 400 held completion note exists (for '보관 메모 보기' inside TodayDoneSheet)
 */
export function partitionTodayCompletions(input: {
  store?: TuStore;
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  today: string;
  paused?: ReadonlySet<string>;
}): {
  confirmedTasks: readonly TuTask[];
  confirmedOccurrences: readonly TuOccurrence[];
  pendingItems: PendingDoneItem[];
  hasHeldNote: boolean;
} {
  const { store, tasks, repeats, occurrences, today, paused } = input;
  if (!store) {
    return { confirmedTasks: tasks, confirmedOccurrences: occurrences, pendingItems: [], hasHeldNote: false };
  }

  const tracker = trackerFor(store);
  const held = store.getHeld?.() ?? [];
  const hasHeldNote = hasHeldCompletionNote(held);

  // Clean confirmedKeys for tasks/occurrences that are no longer done.
  const activeDoneTaskIds = new Set<string>();
  const activeDoneOccKeys = new Set<string>();

  const pendingItems: PendingDoneItem[] = [];
  const excludedTaskIds = new Set<string>();
  const excludedOccKeys = new Set<string>();

  for (const task of tasks) {
    if (task.deleted_at || task.parent_id || task.status !== 'done') {
      tracker.confirmedKeys.delete('task:' + task.id);
      tracker.pendingOpByKey.delete('task:' + task.id);
      continue;
    }
    if (paused && task.folder_id && paused.has(task.folder_id)) continue;
    if (kstDateOf(task.done_on) !== today) continue;
    activeDoneTaskIds.add(task.id);

    if (hasHeldDoneForTarget(held, { kind: 'task', id: task.id })) {
      excludedTaskIds.add(task.id);
      tracker.confirmedKeys.delete('task:' + task.id);
      tracker.pendingOpByKey.delete('task:' + task.id);
      continue;
    }
    const phase = pendingDonePhaseForRow(store, 'task', task.id, today, true);
    if (phase) {
      excludedTaskIds.add(task.id);
      pendingItems.push({
        key: 'task:' + task.id,
        kind: 'task',
        id: task.id,
        title: task.title.trim() || '제목 없음',
        phase,
        statusText: pendingDoneStatusText(phase),
      });
    }
  }

  const liveRepeats = new Map<string, TuRepeat>();
  for (const r of repeats) {
    if (r.deleted_at) continue;
    if (paused && r.folder_id && paused.has(r.folder_id)) continue;
    liveRepeats.set(r.id, r);
  }

  for (const occ of occurrences) {
    const occKey = occ.repeat_id + '|' + occ.day;
    if (occ.deleted_at || occ.status !== 'done') {
      tracker.confirmedKeys.delete('rep:' + occKey);
      tracker.pendingOpByKey.delete('rep:' + occKey);
      continue;
    }
    const rep = liveRepeats.get(occ.repeat_id);
    if (!rep) continue;
    if (occDoneDay(occ) !== today) continue;
    activeDoneOccKeys.add(occKey);

    if (hasHeldDoneForTarget(held, { kind: 'repeat', id: occ.repeat_id, day: occ.day })) {
      excludedOccKeys.add(occKey);
      tracker.confirmedKeys.delete('rep:' + occKey);
      tracker.pendingOpByKey.delete('rep:' + occKey);
      continue;
    }
    const phase = pendingDonePhaseForRow(store, 'repeat', occ.repeat_id, occ.day, true);
    if (phase) {
      excludedOccKeys.add(occKey);
      pendingItems.push({
        key: 'rep:' + occKey,
        kind: 'repeat',
        id: occ.repeat_id,
        day: occ.day,
        title: (occ.title_snapshot || rep.title).trim() || '제목 없음',
        phase,
        statusText: pendingDoneStatusText(phase),
      });
    }
  }

  for (const k of [...tracker.confirmedKeys]) {
    if (k.startsWith('task:') && !activeDoneTaskIds.has(k.slice(5))) tracker.confirmedKeys.delete(k);
    else if (k.startsWith('rep:') && !activeDoneOccKeys.has(k.slice(4))) tracker.confirmedKeys.delete(k);
  }

  const confirmedTasks = excludedTaskIds.size ? tasks.filter(t => !excludedTaskIds.has(t.id)) : tasks;
  const confirmedOccurrences = excludedOccKeys.size
    ? occurrences.filter(o => !excludedOccKeys.has(o.repeat_id + '|' + o.day))
    : occurrences;

  return { confirmedTasks, confirmedOccurrences, pendingItems, hasHeldNote };
}

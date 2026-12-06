// next14c 2차 A: 서버가 저장을 확인한 완료만 보상에 반영하기 위한 순수 판정·추적 헬퍼.
// lib/flow/task-unit/store/* 는 수정하지 않고 공개 읽기 API(sendState, localOpState, isRejected, getHeld, peekLocalCheck)만 읽는다.
import { activeHeldOps, type TuHeldCommand, type TuSendState, type TuStore } from '../model/store-port';
import type { OccPatch } from '../model/stage3';
import type { TuOccurrence, TuRepeat, TuTask } from '../model/types';
import { noteDraft } from '../store/held-notes';
import { kstDateOf } from './reward';

export type PendingDonePhase = 'sending' | 'waiting';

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

/**
 * Checks whether a local completion op (from peekLocalCheck / peekUndo) has been confirmed by the server.
 * - Minimal fake stores without sendState: immediately confirmed.
 * - Local-only stores without transport (sendState === 'sent' and not rejected): confirmed.
 * - Stores with transport: pending while in pending/outbox, rejected if moved to held, confirmed once acknowledged.
 */
export function checkCompletionOpStatus(
  store: Pick<TuStore, 'sendState' | 'localOpState' | 'isRejected' | 'getHeld'>,
  opId: string | null | undefined,
  entityIds: readonly string[],
): ConfirmationStatus {
  if (opId && store.isRejected?.([opId])) return 'rejected';
  if (entityIds.length > 0 && hasHeldDoneForEntities(store.getHeld?.() ?? [], entityIds)) return 'rejected';
  if (typeof store.sendState !== 'function') return 'confirmed';

  const st: TuSendState = entityIds.length > 0 ? store.sendState(entityIds) : 'sent';
  if (st === 'sent') return 'confirmed';
  if (opId && typeof store.localOpState === 'function') {
    const opState = store.localOpState(opId);
    if (opState === null) return 'confirmed';
  }
  return 'pending';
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
  /** Most recent local check opId associated with an entity id while pending confirmation. */
  pendingOpByEntity: Map<string, string>;
  /** Completion opIds already confirmed once (idempotency guard). */
  confirmedOpIds: Set<string>;
};

const trackers = new WeakMap<object, StoreTracker>();

function trackerFor(store: object): StoreTracker {
  let t = trackers.get(store);
  if (!t) {
    t = { confirmedKeys: new Set(), pendingOpByEntity: new Map(), confirmedOpIds: new Set() };
    trackers.set(store, t);
  }
  return t;
}

function syncLocalCheckTracker(store: TuStore, tracker: StoreTracker) {
  const sig = store.peekLocalCheck?.();
  if (!sig?.opId) return;
  if (tracker.confirmedOpIds.has(sig.opId)) return;
  for (const id of sig.ids) {
    if (!tracker.pendingOpByEntity.has(id)) {
      tracker.pendingOpByEntity.set(id, sig.opId);
    } else if (tracker.pendingOpByEntity.get(id) !== sig.opId) {
      tracker.pendingOpByEntity.set(id, sig.opId);
    }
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
  const key = kind === 'task' ? 'task:' + id : 'rep:' + id + '|' + (day ?? '');
  const tracker = trackerFor(store);
  if (!isDone) {
    tracker.confirmedKeys.delete(key);
    tracker.pendingOpByEntity.delete(id);
    return null;
  }
  if (typeof store.sendState !== 'function') {
    tracker.confirmedKeys.add(key);
    return null;
  }
  syncLocalCheckTracker(store, tracker);
  const held = store.getHeld?.() ?? [];
  if (hasHeldDoneForEntities(held, [id])) {
    tracker.confirmedKeys.delete(key);
    return null;
  }
  if (tracker.confirmedKeys.has(key)) return null;

  const opId = tracker.pendingOpByEntity.get(id);
  if (opId) {
    const status = checkCompletionOpStatus(store, opId, [id]);
    if (status === 'confirmed') {
      tracker.confirmedKeys.add(key);
      tracker.confirmedOpIds.add(opId);
      tracker.pendingOpByEntity.delete(id);
      return null;
    }
    if (status === 'rejected') {
      tracker.pendingOpByEntity.delete(id);
      return null;
    }
    return phaseFromSendState(store.sendState([id]));
  }

  const st = store.sendState([id]);
  if (st === 'sent') {
    tracker.confirmedKeys.add(key);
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
  syncLocalCheckTracker(store, tracker);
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
      continue;
    }
    if (paused && task.folder_id && paused.has(task.folder_id)) continue;
    if (kstDateOf(task.done_on) !== today) continue;
    activeDoneTaskIds.add(task.id);

    if (hasHeldDoneForEntities(held, [task.id])) {
      excludedTaskIds.add(task.id);
      tracker.confirmedKeys.delete('task:' + task.id);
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
      continue;
    }
    const rep = liveRepeats.get(occ.repeat_id);
    if (!rep) continue;
    if (occDoneDay(occ) !== today) continue;
    activeDoneOccKeys.add(occKey);

    if (hasHeldDoneForEntities(held, [occ.repeat_id])) {
      excludedOccKeys.add(occKey);
      tracker.confirmedKeys.delete('rep:' + occKey);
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

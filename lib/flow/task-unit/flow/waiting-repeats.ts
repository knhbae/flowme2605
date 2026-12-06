// next14 #6: waiting repeats — repeats whose milestone had no date ('나중에 정하기') when imported/put.
// Kept locally per device (as authoring/plan-source.ts does, zero DB/SQL changes) AND derived from FlowImport when the
// folder came from a published Flow. Used for:
// 1. Re-sending the folder via folderToFlowV14 (keeps the repeat rule, offset, end, time instead of turning into an undated task);
// 2. Materializing exactly ONE TuRepeat series when the milestone gets a date (idempotent: deterministic repeat id + live checks).
// Loaded lazily only from send/import/milestone-move paths; never imported on the first load.
import { isTuDate, startOfWeek } from '../compute/dates';
import { isGoal, type TuGoal } from '../model/goal';
import { newBatchId, newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { compareOrder } from '../model/sort-key';
import type { TuRepeatDraft, TuRepeatEnd, TuRepeatRule } from '../model/stage3';
import { readBase } from '../model/task-base';
import { readGoal } from '../model/task-extra';
import type { TuRepeat, TuTask } from '../model/types';
import { nextOccurrence } from '../repeat/engine';
import type { FlowImport } from './api';
import { movedSeries } from './moved-series';
import { offsetDate, stepPlacement, stepStart, weekSpan } from './projection';
import type { FlowCountedWhen, FlowOffset, FlowStep, FlowStepV14 } from './types';

export type WaitingRepeatDef = {
  taskId: string;
  stepId: string;
  milestoneId: string;
  when: FlowCountedWhen;
  repeat: { rule: TuRepeatRule; untilOffset: FlowOffset | null; count: number | null };
  time: string | null;
  goal?: TuGoal | null;
};

type StoredEntry = { v: 1; folderId: string; defs: WaitingRepeatDef[]; at: number };
export type WaitingRepeatStorage = Pick<Storage, 'getItem' | 'setItem'>;

const PREFIX = 'flowme-waiting-repeats/1:';
const COUNTED_UNITS = new Set(['day', 'week', 'month', 'monthday']);

export function waitingRepeatKey(deviceId: string): string {
  return PREFIX + deviceId;
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isOffset = (x: unknown): x is FlowOffset =>
  Number.isSafeInteger(x) ||
  (isObj(x) && Number.isSafeInteger(x.months) && Number.isSafeInteger(x.days) && (x.first === undefined || x.first === true));

export function isWaitingRepeatDef(x: unknown): x is WaitingRepeatDef {
  if (!isObj(x)) return false;
  if (typeof x.taskId !== 'string' || !x.taskId || typeof x.stepId !== 'string' || !x.stepId) return false;
  if (typeof x.milestoneId !== 'string' || !x.milestoneId) return false;
  if (!isObj(x.when) || !COUNTED_UNITS.has(String(x.when.unit)) || !Number.isSafeInteger(x.when.offset)) return false;
  if (!isObj(x.repeat) || !isObj(x.repeat.rule) || typeof x.repeat.rule.freq !== 'string') return false;
  if (x.repeat.untilOffset !== null && !isOffset(x.repeat.untilOffset)) return false;
  if (x.repeat.count !== null && (!Number.isSafeInteger(x.repeat.count) || Number(x.repeat.count) < 1)) return false;
  if (x.time !== null && typeof x.time !== 'string') return false;
  if (x.goal !== undefined && x.goal !== null && !isGoal(x.goal)) return false;
  return true;
}

function isStoredEntry(x: unknown): x is StoredEntry {
  return isObj(x) && x.v === 1 && typeof x.folderId === 'string' && Array.isArray(x.defs) && x.defs.every(isWaitingRepeatDef) && typeof x.at === 'number';
}

export type WaitingRepeatBox = {
  get(folderId: string): WaitingRepeatDef[];
  keep(folderId: string, defs: readonly WaitingRepeatDef[]): boolean;
  drop(folderId: string): boolean;
  dropTasks(folderId: string, taskIds: readonly string[]): boolean;
};

export function deviceWaitingRepeatBox(deviceId?: string): WaitingRepeatBox {
  let storage: WaitingRepeatStorage | null = null;
  try {
    if (deviceId && typeof window !== 'undefined') storage = window.localStorage;
  } catch {
    // The browser can deny access to localStorage itself.
  }
  return waitingRepeatBox(storage, deviceId ?? '');
}

export function waitingRepeatBox(storage: WaitingRepeatStorage | null | undefined, deviceId: string): WaitingRepeatBox {
  const key = waitingRepeatKey(deviceId);
  const read = (): unknown[] | null => {
    if (!storage) return null;
    try {
      const raw = storage.getItem(key);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  };
  const write = (rows: unknown[]): boolean => {
    if (!storage) return false;
    try {
      storage.setItem(key, JSON.stringify(rows));
      return true;
    } catch {
      return false;
    }
  };
  return {
    get(folderId) {
      const rows = read() ?? [];
      for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i];
        if (isStoredEntry(r) && r.folderId === folderId) return r.defs;
      }
      return [];
    },
    keep(folderId, defs) {
      const rows = read();
      if (!rows) return false;
      const filtered = rows.filter(r => !(isStoredEntry(r) && r.folderId === folderId));
      if (!defs.length) return filtered.length === rows.length ? true : write(filtered);
      const next = [...filtered, { v: 1 as const, folderId, defs: [...defs], at: Date.now() }];
      return write(next);
    },
    drop(folderId) {
      const rows = read();
      if (!rows) return false;
      const next = rows.filter(r => !(isStoredEntry(r) && r.folderId === folderId));
      return next.length === rows.length ? true : write(next);
    },
    dropTasks(folderId, taskIds) {
      if (!taskIds.length) return true;
      const dropSet = new Set(taskIds);
      const existing = this.get(folderId);
      const remaining = existing.filter(d => !dropSet.has(d.taskId));
      if (remaining.length === existing.length) return true;
      return this.keep(folderId, remaining);
    },
  };
}

type ImportLike = Pick<FlowImport, 'folderId' | 'undone' | 'items'> & {
  flow: {
    anchors?: readonly { key: string }[];
    steps: readonly (Pick<FlowStepV14, 'id'> & Partial<Pick<FlowStepV14, 'when' | 'repeat' | 'time' | 'goal' | 'anchorKey'>>)[];
  };
};

type TaskLike = Pick<TuTask, 'id' | 'folder_id' | 'parent_id' | 'deleted_at' | 'own_values'>;

/** Derives WaitingRepeatDef[] from an active FlowImport for tasks whose original step was a milestone-linked repeat. */
export function waitingRepeatsFromImports(
  imports: readonly ImportLike[] | undefined,
  folderId: string,
  tasks: readonly TaskLike[],
): WaitingRepeatDef[] {
  const run = (imports ?? []).find(i => i && i.folderId === folderId && !i.undone);
  if (!run) return [];
  const steps = new Map(run.flow.steps.map(s => [s.id, s]));
  const msByAnchorKey = new Map<string, string>();
  for (const item of run.items) {
    if (item.kind === 'task' && !item.parentId && item.stepId.startsWith('#')) {
      msByAnchorKey.set(item.stepId.slice(1), item.id);
    }
  }
  const firstAnchorKey = run.flow.anchors?.[0]?.key ?? null;
  const liveTasks = new Map(tasks.filter(t => !t.deleted_at && !t.parent_id && t.folder_id === folderId).map(t => [t.id, t]));
  const out: WaitingRepeatDef[] = [];
  for (const item of run.items) {
    if (item.kind !== 'task' || item.parentId) continue;
    const task = liveTasks.get(item.id);
    if (!task) continue;
    const step = steps.get(item.stepId);
    if (!step?.repeat || !step.when || step.when.unit === 'none' || step.when.unit === 'fixed') continue;
    const base = readBase(task.own_values);
    const anchorKey = step.anchorKey ?? firstAnchorKey;
    const milestoneId = base?.id ?? (anchorKey ? msByAnchorKey.get(anchorKey) : undefined);
    if (!milestoneId) continue;
    out.push({
      taskId: task.id,
      stepId: step.id,
      milestoneId,
      when: { unit: step.when.unit, offset: step.when.offset },
      repeat: { rule: structuredClone(step.repeat.rule), untilOffset: step.repeat.untilOffset, count: step.repeat.count },
      time: step.time ?? null,
      goal: step.goal ?? null,
    });
  }
  return out;
}

/** Merges stored waiting repeat definitions with those derived from FlowImport, deduplicated by taskId. */
export function mergeWaitingRepeats(
  stored: readonly WaitingRepeatDef[] | undefined,
  fromImports: readonly WaitingRepeatDef[],
): WaitingRepeatDef[] {
  const map = new Map<string, WaitingRepeatDef>();
  for (const d of fromImports) map.set(d.taskId, d);
  for (const d of stored ?? []) map.set(d.taskId, d);
  return [...map.values()];
}

/** Deterministic repeat ID for a waiting repeat task so retries never create duplicates. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function deterministicUuid(seed: string): string {
  // Deterministic 128-bit FNV-1a-derived hex string formatted as a valid lowercase UUID.
  const words = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b];
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    for (let w = 0; w < 4; w++) {
      words[w] = Math.imul(words[w] ^ (c + w * 31 + i), 0x01000193) >>> 0;
    }
  }
  const hex = words.map(w => w.toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function waitingRepeatId(taskId: string): string {
  const suffix = taskId.startsWith('task-') ? taskId.slice(5).toLowerCase() : '';
  return 'repeat-' + (UUID_RE.test(suffix) ? suffix : deterministicUuid(taskId));
}

/** Strips a trailing '시각: HH:MM' line that datelessMemo added when the repeat waited without a date. */
export function stripDatelessTimeLine(memo: string | null, time: string | null): string | null {
  if (!memo) return null;
  if (!time) return memo;
  const re = new RegExp(`(?:^|\\n)시각: ${time.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  const next = memo.replace(re, '').trim();
  return next || null;
}

export type PromoteWaitingResult = {
  ops: TuOp[];
  promotedTaskIds: string[];
  createdRepeatIds: string[];
};

/**
 * Materializes waiting repeats linked to `milestoneId` once `milestoneDate` is set.
 * Idempotent: uses a deterministic repeat ID (`waitingRepeatId(taskId)`) and skips any task already deleted/done
 * or whose repeat already exists, guaranteeing 0 duplicates on retry.
 */
export function promoteWaitingRepeatsOps(params: {
  folderId: string;
  milestoneId: string;
  milestoneDate: string;
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  defs: readonly WaitingRepeatDef[];
  today: string;
  at?: number;
  ids?: { op?: () => string; repeat?: (taskId: string) => string };
}): PromoteWaitingResult {
  const { folderId, milestoneId, milestoneDate, tasks, repeats, defs, today, at = Date.now(), ids } = params;
  if (!isTuDate(milestoneDate) || !isTuDate(today) || !defs.length) {
    return { ops: [], promotedTaskIds: [], createdRepeatIds: [] };
  }
  const opId = ids?.op ?? newOpId;
  const repIdOf = ids?.repeat ?? waitingRepeatId;
  const liveRepeats = new Set(repeats.filter(r => !r.deleted_at).map(r => r.id));
  const ops: TuOp[] = [];
  const promotedTaskIds: string[] = [];
  const createdRepeatIds: string[] = [];

  for (const def of defs) {
    if (def.milestoneId !== milestoneId) continue;
    const task = tasks.find(t => t.id === def.taskId && !t.deleted_at && !t.parent_id && t.folder_id === folderId && t.status === 'open');
    if (!task) continue;
    // Respect manual date override: if the user already moved/detached this task onto a date, do not auto-convert.
    if (task.do_date !== null) continue;
    const base = readBase(task.own_values);
    if (base && base.id !== milestoneId) continue;
    const repeatId = repIdOf(def.taskId);
    if (liveRepeats.has(repeatId)) continue;

    const stepLike: FlowStep = {
      id: def.stepId,
      title: task.title,
      description: task.memo ?? '',
      completion: '',
      sourceUrl: '',
      caution: '',
      when: def.when,
      time: def.time,
      dueOffset: null,
      subchecks: [],
      repeat: def.repeat,
      goal: readGoal(task.own_values) ?? def.goal ?? null,
    };
    const placed = stepPlacement(stepLike, milestoneDate, today);
    if (!placed.date) continue;
    const moved = placed.past;
    const targetDate = moved ? today : placed.date;

    let start = targetDate;
    let ends: TuRepeatEnd;
    const weeks = weekSpan(stepLike, milestoneDate);
    if (weeks) {
      if (!weeks.length) continue;
      start = moved ? startOfWeek(targetDate) : targetDate;
      ends = { kind: 'count', count: weeks.length };
    } else {
      let end = def.repeat.untilOffset === null ? null : offsetDate(milestoneDate, def.repeat.untilOffset);
      if (moved) ({ start, end } = movedSeries(def.repeat.rule, stepStart(stepLike, milestoneDate) ?? targetDate, end, targetDate, null));
      if (end !== null && end < start) continue;
      ends = end ? { kind: 'until', date: end } : def.repeat.count ? { kind: 'count', count: def.repeat.count } : { kind: 'none' };
      if (end !== null && nextOccurrence({ rule: def.repeat.rule, start_date: start, ends, stopped_on: null, deleted_at: null }, start) === null) continue;
    }

    const children = tasks.filter(c => !c.deleted_at && c.parent_id === task.id).sort(compareOrder);
    const checklist = children.map((c, idx) => ({ id: `ci-${idx + 1}`, title: c.title }));
    const goal = readGoal(task.own_values) ?? def.goal ?? null;
    const draft: TuRepeatDraft = {
      title: task.title,
      memo: stripDatelessTimeLine(task.memo, def.time),
      folder_id: folderId,
      time: def.time,
      checklist,
      rule: structuredClone(def.repeat.rule),
      start_date: start,
      ends,
      ...(goal ? { goal: { target: goal.target, unit: goal.unit } } : {}),
    };
    const deleteBatch = newBatchId();
    ops.push({ kind: 'repeat.put', id: repeatId, opId: opId(), at, row: draft });
    for (const child of children) {
      ops.push({ kind: 'task.delete', id: child.id, opId: opId(), at, base: child.seq, deleteBatch });
    }
    ops.push({ kind: 'task.delete', id: task.id, opId: opId(), at, base: task.seq, deleteBatch });
    liveRepeats.add(repeatId);
    promotedTaskIds.push(task.id);
    createdRepeatIds.push(repeatId);
  }

  return { ops, promotedTaskIds, createdRepeatIds };
}

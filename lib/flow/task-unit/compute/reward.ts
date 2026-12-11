// 보상 장치 v1 (2026-12-05): 오늘의 궤적 + 정체성 발자국 순수 계산 및 기기 설정 저장.
// 목업: reward-mockup-v1.html (①~⑪ + 조건 분기 표). 점수·%·연속 초기화·배지·빨강 경고 없음.
import { addDays, daysBetween, isTuDate } from './dates';
import { formatDurationMinutes, parseTimeMinutes, readRepeatDuration, readTaskDuration } from './time-grid';
import { eulReul } from './today-d4';
import { minutesClock, type TuTimeBlock } from '../model/time-blocks';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask } from '../model/types';

export const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const DEFAULT_TODAY_BASELINE = 3;
export const MIN_TODAY_BASELINE = 1;
export const MAX_TODAY_BASELINE = 5;
export const NIGHT_START_HOUR = 22;
export const RETURN_GAP_DAYS = 7;

export type RewardStorage = Pick<Storage, 'getItem' | 'setItem'>;

const baselineKey = (owner: string) => 'flowme:tu-today-baseline:v1:' + owner;
const footprintShownKey = (owner: string) => 'flowme:tu-footprint-shown:v1:' + owner;
const footprintPendingKey = (owner: string) => 'flowme:tu-footprint-pending:v1:' + owner;

export function rewardStorage(): RewardStorage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function clampTodayBaseline(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_TODAY_BASELINE;
  const rounded = Math.round(value);
  return Math.max(MIN_TODAY_BASELINE, Math.min(MAX_TODAY_BASELINE, rounded));
}

export function readTodayBaseline(storage: RewardStorage | null | undefined, owner: string): number {
  try {
    const raw = storage?.getItem(baselineKey(owner));
    if (raw == null || raw === '') return DEFAULT_TODAY_BASELINE;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < MIN_TODAY_BASELINE || n > MAX_TODAY_BASELINE) return DEFAULT_TODAY_BASELINE;
    return n;
  } catch {
    return DEFAULT_TODAY_BASELINE;
  }
}

export function writeTodayBaseline(storage: RewardStorage | null | undefined, owner: string, value: number): number {
  const clamped = clampTodayBaseline(value);
  try {
    storage?.setItem(baselineKey(owner), String(clamped));
  } catch {
    /* storage unavailable: in-memory only */
  }
  return clamped;
}

/**
 * Converts a YYYY-MM-DD date string, ISO timestamp, Date, or epoch ms to a KST (UTC+9) YYYY-MM-DD calendar day.
 * Plain YYYY-MM-DD strings are returned as-is when valid.
 */
export function kstDateOf(input: string | number | Date | null | undefined): string | null {
  if (input == null) return null;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return null;
    if (isTuDate(trimmed)) return trimmed;
    const ms = Date.parse(trimmed);
    if (!Number.isFinite(ms)) return null;
    return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
  }
  const ms = input instanceof Date ? input.getTime() : input;
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Current hour (0..23) in KST (UTC+9). */
export function kstHourOf(now: Date | number = Date.now()): number {
  const ms = now instanceof Date ? now.getTime() : now;
  if (!Number.isFinite(ms)) return 0;
  return new Date(ms + KST_OFFSET_MS).getUTCHours();
}

// ============================================================================
// 1. 오늘의 궤적 (Today's Trace)
// ============================================================================

export type TodayTraceKind = 'empty' | 'low' | 'reached' | 'overflow' | 'night';
export type TodayTraceBarTone = 'primary' | 'calm' | 'soft';
export type TodayTraceRingState = 'open' | 'closed' | 'overflow';

export type TodayTraceItem = {
  key: string;
  kind: 'task' | 'repeat';
  /** task: the task id; repeat: the occurrence's repeat_id. */
  id: string;
  /** repeat: the occurrence's day (반복 자세히 opens on it); task: today. */
  day: string;
  title: string;
  startMin: number | null;
  timeLabel: string | null;
  minutes: number;
  rightLabel: string;
};

export type TodayTraceSummary = {
  today: string;
  baseline: number;
  count: number;
  totalMinutes: number;
  kind: TodayTraceKind;
  copy: string;
  /** CSS bar width 0..100 (75 = baseline tick). Never displayed as a percentage string. */
  barWidth: number;
  barTone: TodayTraceBarTone;
  ringState: TodayTraceRingState;
  sheetSub: string;
  items: TodayTraceItem[];
};

const cleanTitle = (t: string | null | undefined) => (t ?? '').trim() || '제목 없음';

function formatItemRightLabel(timeLabel: string | null, minutes: number): string {
  const dur = minutes > 0 ? formatDurationMinutes(minutes) : null;
  if (timeLabel && dur) return `${timeLabel} · ${dur}`;
  if (timeLabel) return timeLabel;
  if (dur) return dur;
  return '';
}

function occurrenceDoneDay(occ: Pick<TuOccurrence, 'done_on' | 'at_ms' | 'day'>): string | null {
  return kstDateOf(occ.done_on) ?? (occ.at_ms != null ? kstDateOf(occ.at_ms) : null) ?? kstDateOf(occ.day);
}

/**
 * Computes Today's Trace from existing completion data (no new input):
 * - Completed top-level tasks with KST completion day === today
 * - Completed repeat occurrences (of live repeats) with KST completion day === today
 * - Completed timetable block minutes on today:
 *   - Explicit live TuTimeBlock rows on today for completed tasks
 *   - Representative `do_time` on today with known duration / time goal (tasks without duration add 0 min)
 *   - Timed repeat occurrence with known duration / time goal
 */
export function computeTodayTrace(input: {
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  timeBlocks?: readonly TuTimeBlock[];
  today: string;
  baseline?: number;
  hour?: number;
  paused?: ReadonlySet<string>;
}): TodayTraceSummary {
  const today = input.today;
  const baseline = clampTodayBaseline(input.baseline ?? DEFAULT_TODAY_BASELINE);
  const hour = input.hour ?? kstHourOf();
  const blocks = input.timeBlocks ?? [];

  const blocksByTaskToday = new Map<string, TuTimeBlock[]>();
  for (const b of blocks) {
    if (b.deleted_at || b.target_type !== 'task' || b.day !== today) continue;
    const list = blocksByTaskToday.get(b.target_id);
    if (list) list.push(b);
    else blocksByTaskToday.set(b.target_id, [b]);
  }

  const items: TodayTraceItem[] = [];
  let totalMinutes = 0;

  // 1) Top-level tasks completed today
  for (const task of input.tasks) {
    if (task.deleted_at || task.parent_id || task.status !== 'done') continue;
    if (input.paused && task.folder_id && input.paused.has(task.folder_id)) continue;
    if (kstDateOf(task.done_on) !== today) continue;

    let minutes = 0;
    let earliestStart: number | null = null;

    const mainStart = task.do_unit === 'day' && task.do_date === today ? parseTimeMinutes(task.do_time) : null;
    if (mainStart !== null) {
      earliestStart = mainStart;
      const dur = readTaskDuration(task.own_values);
      if (dur.kind !== 'unknown') {
        minutes += dur.minutes;
      }
    }

    const taskBlocks = blocksByTaskToday.get(task.id);
    if (taskBlocks && taskBlocks.length > 0) {
      for (const b of taskBlocks) {
        minutes += b.minutes;
        if (earliestStart === null || b.start_min < earliestStart) {
          earliestStart = b.start_min;
        }
      }
    }

    totalMinutes += minutes;
    const timeLabel = earliestStart !== null ? minutesClock(earliestStart) : null;
    items.push({
      key: 'task:' + task.id,
      kind: 'task',
      id: task.id,
      day: today,
      title: cleanTitle(task.title),
      startMin: earliestStart,
      timeLabel,
      minutes,
      rightLabel: formatItemRightLabel(timeLabel, minutes),
    });
  }

  // 2) Repeat occurrences completed today (deduplicated by repeat_id|day)
  const liveRepeats = new Map<string, TuRepeat>();
  for (const r of input.repeats) {
    if (r.deleted_at) continue;
    if (input.paused && r.folder_id && input.paused.has(r.folder_id)) continue;
    liveRepeats.set(r.id, r);
  }
  const seenOcc = new Set<string>();
  for (const occ of input.occurrences) {
    if (occ.deleted_at || occ.status !== 'done') continue;
    const occKey = occ.repeat_id + '|' + occ.day;
    if (seenOcc.has(occKey)) continue;
    const repeat = liveRepeats.get(occ.repeat_id);
    if (!repeat) continue;
    if (occurrenceDoneDay(occ) !== today) continue;
    seenOcc.add(occKey);

    const effTime = occ.time ?? repeat.time;
    const startMin = parseTimeMinutes(effTime);
    let minutes = 0;
    if (startMin !== null) {
      const dur = readRepeatDuration(repeat.goal, repeat.memo, repeat, occ);
      if (dur.kind !== 'unknown') {
        minutes = dur.minutes;
      }
    }

    totalMinutes += minutes;
    const timeLabel = startMin !== null ? minutesClock(startMin) : null;
    items.push({
      key: 'rep:' + occKey,
      kind: 'repeat',
      id: occ.repeat_id,
      day: occ.day,
      title: cleanTitle(occ.title_snapshot || repeat.title),
      startMin,
      timeLabel,
      minutes,
      rightLabel: formatItemRightLabel(timeLabel, minutes),
    });
  }

  // Chronological order: timed items first (earliest first, task before repeat on tie), then untimed
  items.sort((a, b) => {
    const aTimed = a.startMin !== null;
    const bTimed = b.startMin !== null;
    if (aTimed !== bTimed) return aTimed ? -1 : 1;
    if (aTimed && bTimed && a.startMin !== b.startMin) return a.startMin! - b.startMin!;
    if (a.kind !== b.kind) return a.kind === 'task' ? -1 : 1;
    return a.title.localeCompare(b.title, 'ko');
  });

  const count = items.length;
  const isNight = hour >= NIGHT_START_HOUR;
  const durLabel = totalMinutes > 0 ? formatDurationMinutes(totalMinutes) : null;

  let kind: TodayTraceKind;
  let copy: string;
  let barWidth: number;
  let barTone: TodayTraceBarTone;
  let ringState: TodayTraceRingState;

  if (count > baseline) {
    kind = 'overflow';
    copy = `오늘 ${count}개 끝냈어요`;
    barWidth = Math.min(100, 75 + Math.round(((count - baseline) / Math.max(2, baseline)) * 25));
    barTone = 'calm';
    ringState = 'overflow';
  } else if (count === baseline) {
    kind = 'reached';
    copy = `오늘 ${count}개 끝냈어요`;
    barWidth = 75;
    barTone = 'primary';
    ringState = 'closed';
  } else if (isNight) {
    kind = 'night';
    copy = count === 0 ? '' : `오늘 ${count}개 끝냈어요`;
    barWidth = Math.round((count / baseline) * 75);
    barTone = 'soft';
    ringState = 'open';
  } else if (count === 0) {
    kind = 'empty';
    copy = '';
    barWidth = 0;
    barTone = 'primary';
    ringState = 'open';
  } else {
    kind = 'low';
    copy = `오늘 ${count}개 끝냈어요`;
    barWidth = Math.round((count / baseline) * 75);
    barTone = 'primary';
    ringState = 'open';
  }

  let sheetSub: string;
  if (count === 0) {
    sheetSub = '아직 끝낸 일이 없어요.';
  } else {
    const parts = [`할 일 ${count}개`, ...(durLabel ? [`시간표 ${durLabel}`] : [])];
    sheetSub = parts.join(' · ');
  }

  return {
    today,
    baseline,
    count,
    totalMinutes,
    kind,
    copy,
    barWidth,
    barTone,
    ringState,
    sheetSub,
    items,
  };
}

// ============================================================================
// 2. 정체성 발자국 (Identity Footprints)
// ============================================================================

export const FOOTPRINT_MILESTONES: readonly number[] = [10, 30, 50, 100];

export function isFootprintMilestone(days: number): boolean {
  return FOOTPRINT_MILESTONES.includes(days) || (days >= 100 && days % 100 === 0);
}

/**
 * Resolves the effective live folder id for a task.
 * Subtasks inherit their root (topmost parent) folder. Returns null if folderless, deleted ancestor, or folder not live.
 */
export function resolveTaskFolderId(
  task: TuTask,
  taskById: ReadonlyMap<string, TuTask>,
  liveFolderIds?: ReadonlySet<string>,
): string | null {
  if (task.deleted_at) return null;
  let cur: TuTask = task;
  const visited = new Set<string>([cur.id]);
  while (cur.parent_id) {
    if (visited.has(cur.parent_id)) return null;
    const parent = taskById.get(cur.parent_id);
    if (!parent) break;
    if (parent.deleted_at) return null;
    visited.add(parent.id);
    cur = parent;
  }
  const folderId = cur.folder_id ?? task.folder_id;
  if (!folderId) return null;
  if (liveFolderIds && !liveFolderIds.has(folderId)) return null;
  return folderId;
}

/**
 * Collects unique KST completion dates (YYYY-MM-DD) per live folder across tasks (subtasks inherit parent folder)
 * and repeat occurrences. Folderless items are ignored.
 */
export function collectFolderFootprintDays(input: {
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  folders?: readonly Pick<TuFolder, 'id' | 'deleted_at'>[];
}): Map<string, Set<string>> {
  const liveFolderIds = input.folders
    ? new Set(input.folders.filter(f => !f.deleted_at).map(f => f.id))
    : undefined;
  const taskById = new Map<string, TuTask>();
  for (const t of input.tasks) taskById.set(t.id, t);

  const byFolder = new Map<string, Set<string>>();
  const addDay = (folderId: string, day: string) => {
    let set = byFolder.get(folderId);
    if (!set) {
      set = new Set<string>();
      byFolder.set(folderId, set);
    }
    set.add(day);
  };

  for (const task of input.tasks) {
    if (task.deleted_at || task.status !== 'done') continue;
    const folderId = resolveTaskFolderId(task, taskById, liveFolderIds);
    if (!folderId) continue;
    const day = kstDateOf(task.done_on);
    if (!day) continue;
    addDay(folderId, day);
  }

  const liveRepeats = new Map<string, TuRepeat>();
  for (const r of input.repeats) {
    if (!r.deleted_at) liveRepeats.set(r.id, r);
  }
  for (const occ of input.occurrences) {
    if (occ.deleted_at || occ.status !== 'done') continue;
    const rep = liveRepeats.get(occ.repeat_id);
    if (!rep || !rep.folder_id) continue;
    if (liveFolderIds && !liveFolderIds.has(rep.folder_id)) continue;
    const day = occurrenceDoneDay(occ);
    if (!day) continue;
    addDay(rep.folder_id, day);
  }

  return byFolder;
}

/**
 * Collects live task IDs (plus their ancestors) and live repeat IDs that contribute to `folderId`'s footprint on `today`.
 * Used by `useFootprintToast` to confirm that a newly logged local undo command matches this folder's completion.
 */
export function collectFolderTodayEntityIds(input: {
  folderId: string;
  today: string;
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  folders?: readonly Pick<TuFolder, 'id' | 'deleted_at'>[];
}): Set<string> {
  const liveFolderIds = input.folders
    ? new Set(input.folders.filter(f => !f.deleted_at).map(f => f.id))
    : undefined;
  const taskById = new Map<string, TuTask>();
  for (const t of input.tasks) taskById.set(t.id, t);

  const ids = new Set<string>();
  for (const task of input.tasks) {
    if (task.deleted_at || task.status !== 'done') continue;
    if (kstDateOf(task.done_on) !== input.today) continue;
    if (resolveTaskFolderId(task, taskById, liveFolderIds) !== input.folderId) continue;
    let cur: TuTask | undefined = task;
    while (cur && !ids.has(cur.id)) {
      ids.add(cur.id);
      cur = cur.parent_id ? taskById.get(cur.parent_id) : undefined;
    }
  }

  const liveRepeats = new Map<string, TuRepeat>();
  for (const r of input.repeats) {
    if (!r.deleted_at && r.folder_id === input.folderId && (!liveFolderIds || liveFolderIds.has(r.folder_id))) {
      liveRepeats.set(r.id, r);
    }
  }
  for (const occ of input.occurrences) {
    if (occ.deleted_at || occ.status !== 'done') continue;
    if (!liveRepeats.has(occ.repeat_id)) continue;
    if (occurrenceDoneDay(occ) !== input.today) continue;
    ids.add(occ.repeat_id);
  }

  return ids;
}

export type FootprintDot = {
  date: string;
  active: boolean;
  isToday: boolean;
};

export type FolderFootprintSummary = {
  folderId: string;
  totalDays: number;
  firstDay: string | null;
  sinceLabel: string | null;
  headlineSub: string;
  recent28: FootprintDot[];
  recent28Count: number;
  todayActive: boolean;
  legendRight: string;
};

export function formatFootprintSince(firstDay: string | null, today: string): string | null {
  if (!firstDay || !isTuDate(firstDay)) return null;
  const fy = firstDay.slice(0, 4);
  const ty = today.slice(0, 4);
  const fm = Number(firstDay.slice(5, 7));
  const fd = Number(firstDay.slice(8, 10));
  if (fy === ty) return `${fm}월 ${fd}일부터`;
  return `${fy}년 ${fm}월부터`;
}

export function formatFootprintHeadlineSub(totalDays: number): string {
  if (totalDays <= 0) return '첫 발자국을 기다리고 있어요';
  if (totalDays === 100) return '백 번째 발자국';
  if (isFootprintMilestone(totalDays)) return `${totalDays}번째 발자국`;
  return '발자국이 쌓였어요';
}

export function computeFolderFootprint(input: {
  folderId: string;
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  today: string;
  folders?: readonly Pick<TuFolder, 'id' | 'deleted_at'>[];
}): FolderFootprintSummary {
  const byFolder = collectFolderFootprintDays(input);
  const daySet = byFolder.get(input.folderId) ?? new Set<string>();
  const sorted = [...daySet].sort();
  const totalDays = sorted.length;
  const firstDay = sorted[0] ?? null;

  const recent28: FootprintDot[] = [];
  let recent28Count = 0;
  for (let offset = -27; offset <= 0; offset++) {
    const date = addDays(input.today, offset);
    const active = daySet.has(date);
    if (active) recent28Count++;
    recent28.push({ date, active, isToday: offset === 0 });
  }
  const todayActive = daySet.has(input.today);

  return {
    folderId: input.folderId,
    totalDays,
    firstDay,
    sinceLabel: formatFootprintSince(firstDay, input.today),
    headlineSub: formatFootprintHeadlineSub(totalDays),
    recent28,
    recent28Count,
    todayActive,
    legendRight: todayActive ? `오늘 포함 ${recent28Count}일` : `${recent28Count}일`,
  };
}

export type FootprintToastKind = 'first' | 'milestone' | 'return' | 'regular';
export type FootprintToast = {
  folderId: string;
  folderTitle: string;
  totalDays: number;
  gapDays: number | null;
  kind: FootprintToastKind;
  milestone: boolean;
  text: string;
};

/**
 * Exact copy from mockup ⑦, ⑨, ⑩, ⑪ & condition table:
 * - 1st footprint: "{폴더}에 첫 발자국을 남겼어요"
 * - Milestone (10, 30, 50, 100...): "{폴더}에 {N}번째 발자국이 쌓였어요"
 * - Return after >= 7 days gap: "{G}일 만이에요. {N}일째 발자국이 그대로 있어요"
 * - Regular (2+ days, gap <= 6 days): "{폴더}에 {N}번째 발자국을 남겼어요"
 */
export function formatFootprintToast(input: {
  folderId: string;
  folderTitle: string;
  totalDays: number;
  gapDays: number | null;
}): FootprintToast {
  const title = cleanTitle(input.folderTitle);
  const { folderId, totalDays, gapDays } = input;
  if (totalDays <= 1) {
    return {
      folderId,
      folderTitle: title,
      totalDays: 1,
      gapDays: null,
      kind: 'first',
      milestone: false,
      text: `${title}에 첫 발자국을 남겼어요`,
    };
  }
  if (isFootprintMilestone(totalDays)) {
    return {
      folderId,
      folderTitle: title,
      totalDays,
      gapDays,
      kind: 'milestone',
      milestone: true,
      text: `${title}에 ${totalDays}번째 발자국이 쌓였어요`,
    };
  }
  if (gapDays !== null && gapDays >= RETURN_GAP_DAYS) {
    return {
      folderId,
      folderTitle: title,
      totalDays,
      gapDays,
      kind: 'return',
      milestone: false,
      text: `${gapDays}일 만이에요. ${totalDays}일째 발자국이 그대로 있어요`,
    };
  }
  return {
    folderId,
    folderTitle: title,
    totalDays,
    gapDays,
    kind: 'regular',
    milestone: false,
    text: `${title}에 ${totalDays}번째 발자국을 남겼어요`,
  };
}

/** Per-device memory of which folders have already shown a footprint toast today (prevents uncheck -> recheck repeat). */
export function readFootprintShownToday(
  storage: RewardStorage | null | undefined,
  owner: string,
  today: string,
): Set<string> {
  try {
    const raw = storage?.getItem(footprintShownKey(owner));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as { day?: unknown; ids?: unknown } | null;
    if (!parsed || typeof parsed !== 'object' || parsed.day !== today || !Array.isArray(parsed.ids)) return new Set();
    return new Set(parsed.ids.filter((x): x is string => typeof x === 'string'));
  } catch {
    return new Set();
  }
}

export function writeFootprintShownToday(
  storage: RewardStorage | null | undefined,
  owner: string,
  today: string,
  shown: ReadonlySet<string>,
): void {
  try {
    storage?.setItem(footprintShownKey(owner), JSON.stringify({ day: today, ids: [...shown] }));
  } catch {
    /* storage unavailable: session memory only */
  }
}

export type CheckedFootprintTarget =
  | { kind: 'task'; id: string }
  | { kind: 'repeat'; id: string; day: string };

export type PendingFootprintRecord = {
  folderId: string;
  targets: CheckedFootprintTarget[];
  opId: string | null;
};

/** Per-device pending footprint completions awaiting server confirmation (survives response loss + reload). */
export function readPendingFootprints(
  storage: RewardStorage | null | undefined,
  owner: string,
  today: string,
): PendingFootprintRecord[] {
  try {
    const raw = storage?.getItem(footprintPendingKey(owner));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { day?: unknown; items?: unknown } | null;
    if (!parsed || typeof parsed !== 'object' || parsed.day !== today || !Array.isArray(parsed.items)) return [];
    const out: PendingFootprintRecord[] = [];
    for (const item of parsed.items) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as { folderId?: unknown; targets?: unknown; opId?: unknown };
      if (typeof rec.folderId !== 'string' || !Array.isArray(rec.targets)) continue;
      const targets: CheckedFootprintTarget[] = [];
      for (const t of rec.targets) {
        if (!t || typeof t !== 'object') continue;
        const o = t as { kind?: unknown; id?: unknown; day?: unknown };
        if (o.kind === 'task' && typeof o.id === 'string') targets.push({ kind: 'task', id: o.id });
        else if (o.kind === 'repeat' && typeof o.id === 'string' && typeof o.day === 'string') {
          targets.push({ kind: 'repeat', id: o.id, day: o.day });
        }
      }
      if (targets.length > 0) {
        out.push({ folderId: rec.folderId, targets, opId: typeof rec.opId === 'string' ? rec.opId : null });
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function writePendingFootprints(
  storage: RewardStorage | null | undefined,
  owner: string,
  today: string,
  items: readonly PendingFootprintRecord[],
): void {
  try {
    storage?.setItem(footprintPendingKey(owner), JSON.stringify({ day: today, items }));
  } catch {
    /* storage unavailable: session memory only */
  }
}

/**
 * Compares previous vs current folder footprint days on `today` and returns the footprint toast for the first folder
 * that newly gained a completion today (and has not already toasted today). Returns null otherwise.
 */
export function detectNewFolderFootprint(input: {
  before: ReadonlyMap<string, ReadonlySet<string>>;
  after: ReadonlyMap<string, ReadonlySet<string>>;
  folders: readonly Pick<TuFolder, 'id' | 'title' | 'deleted_at'>[];
  today: string;
  shownToday: ReadonlySet<string>;
}): FootprintToast | null {
  const folderById = new Map<string, Pick<TuFolder, 'id' | 'title' | 'deleted_at'>>();
  for (const f of input.folders) {
    if (!f.deleted_at) folderById.set(f.id, f);
  }

  for (const [folderId, afterDays] of input.after) {
    if (!afterDays.has(input.today)) continue;
    if (input.shownToday.has(folderId)) continue;
    const beforeDays = input.before.get(folderId);
    if (beforeDays?.has(input.today)) continue;
    const folder = folderById.get(folderId);
    if (!folder) continue;

    // Find latest completed day strictly before today to calculate return gap
    let prevLatest: string | null = null;
    for (const d of afterDays) {
      if (d < input.today && (prevLatest === null || d > prevLatest)) {
        prevLatest = d;
      }
    }
    const gapDays = prevLatest ? Math.round(daysBetween(prevLatest, input.today)) : null;
    return formatFootprintToast({
      folderId,
      folderTitle: folder.title,
      totalDays: afterDays.size,
      gapDays,
    });
  }

  return null;
}

/**
 * Collects live task IDs and repeat IDs that genuinely transitioned from not-done -> done on `today`,
 * grouped by their effective live folder ID.
 * Moving an already-done task/subtask/repeat to another folder, deleting, or restoring a deleted done item
 * does NOT produce any entry here.
 */
/**
 * Collects live task targets and repeat occurrence (id + day) targets that genuinely transitioned from
 * not-done -> done on `today`, grouped by their effective live folder ID.
 */
export function collectNewlyCheckedTargetsByFolder(input: {
  prevTasks: readonly TuTask[];
  nextTasks: readonly TuTask[];
  prevRepeats: readonly TuRepeat[];
  nextRepeats: readonly TuRepeat[];
  prevOccurrences: readonly TuOccurrence[];
  nextOccurrences: readonly TuOccurrence[];
  folders?: readonly Pick<TuFolder, 'id' | 'deleted_at'>[];
  today: string;
}): Map<string, CheckedFootprintTarget[]> {
  const liveFolderIds = input.folders
    ? new Set(input.folders.filter(f => !f.deleted_at).map(f => f.id))
    : undefined;
  const prevTaskById = new Map<string, TuTask>();
  for (const t of input.prevTasks) prevTaskById.set(t.id, t);
  const nextTaskById = new Map<string, TuTask>();
  for (const t of input.nextTasks) nextTaskById.set(t.id, t);

  const byFolder = new Map<string, CheckedFootprintTarget[]>();
  const addTarget = (folderId: string, target: CheckedFootprintTarget) => {
    let list = byFolder.get(folderId);
    if (!list) {
      list = [];
      byFolder.set(folderId, list);
    }
    list.push(target);
  };

  for (const next of input.nextTasks) {
    if (next.deleted_at || next.status !== 'done') continue;
    if (kstDateOf(next.done_on) !== input.today) continue;
    const prev = prevTaskById.get(next.id);
    if (!prev || prev.deleted_at || prev.status === 'done') continue;
    const folderId = resolveTaskFolderId(next, nextTaskById, liveFolderIds);
    if (!folderId) continue;
    addTarget(folderId, { kind: 'task', id: next.id });
  }

  const prevLiveRepeats = new Map<string, TuRepeat>();
  for (const r of input.prevRepeats) {
    if (!r.deleted_at) prevLiveRepeats.set(r.id, r);
  }
  const nextLiveRepeats = new Map<string, TuRepeat>();
  for (const r of input.nextRepeats) {
    if (!r.deleted_at && r.folder_id && (!liveFolderIds || liveFolderIds.has(r.folder_id))) {
      nextLiveRepeats.set(r.id, r);
    }
  }
  const prevOccByKey = new Map<string, TuOccurrence>();
  for (const o of input.prevOccurrences) {
    prevOccByKey.set(o.repeat_id + '|' + o.day, o);
  }

  for (const next of input.nextOccurrences) {
    if (next.deleted_at || next.status !== 'done') continue;
    if (occurrenceDoneDay(next) !== input.today) continue;
    const rep = nextLiveRepeats.get(next.repeat_id);
    if (!rep || !rep.folder_id) continue;
    if (!prevLiveRepeats.has(next.repeat_id)) continue;
    const prev = prevOccByKey.get(next.repeat_id + '|' + next.day);
    if (prev && (prev.deleted_at || prev.status === 'done')) continue;
    addTarget(rep.folder_id, { kind: 'repeat', id: next.repeat_id, day: next.day });
  }

  return byFolder;
}

export function collectNewlyCheckedTodayByFolder(input: {
  prevTasks: readonly TuTask[];
  nextTasks: readonly TuTask[];
  prevRepeats: readonly TuRepeat[];
  nextRepeats: readonly TuRepeat[];
  prevOccurrences: readonly TuOccurrence[];
  nextOccurrences: readonly TuOccurrence[];
  folders?: readonly Pick<TuFolder, 'id' | 'deleted_at'>[];
  today: string;
}): Map<string, Set<string>> {
  const byFolder = new Map<string, Set<string>>();
  for (const [folderId, targets] of collectNewlyCheckedTargetsByFolder(input)) {
    byFolder.set(folderId, new Set(targets.map(t => t.id)));
  }
  return byFolder;
}

export type CheckedFolderFootprint = {
  fp: FootprintToast;
  entityIds: Set<string>;
  targets?: CheckedFootprintTarget[];
};

export function buildFolderFootprintToast(input: {
  folderId: string;
  folderTitle: string;
  afterDays: ReadonlySet<string>;
  today: string;
}): FootprintToast {
  let prevLatest: string | null = null;
  for (const d of input.afterDays) {
    if (d < input.today && (prevLatest === null || d > prevLatest)) {
      prevLatest = d;
    }
  }
  const gapDays = prevLatest ? Math.round(daysBetween(prevLatest, input.today)) : null;
  return formatFootprintToast({
    folderId: input.folderId,
    folderTitle: input.folderTitle,
    totalDays: input.afterDays.size,
    gapDays,
  });
}

/**
 * Evaluates ALL folders whose genuine check (not-done -> done on `today`) produced a folder's first footprint today
 * that has not yet been shown today.
 */
export function detectCheckedFolderFootprints(input: {
  before: ReadonlyMap<string, ReadonlySet<string>>;
  after: ReadonlyMap<string, ReadonlySet<string>>;
  checkedTargetsByFolder: ReadonlyMap<string, readonly CheckedFootprintTarget[]>;
  folders: readonly Pick<TuFolder, 'id' | 'title' | 'deleted_at'>[];
  today: string;
  shownToday: ReadonlySet<string>;
}): Array<{ fp: FootprintToast; entityIds: Set<string>; targets: CheckedFootprintTarget[] }> {
  const folderById = new Map<string, Pick<TuFolder, 'id' | 'title' | 'deleted_at'>>();
  for (const f of input.folders) {
    if (!f.deleted_at) folderById.set(f.id, f);
  }

  const out: Array<{ fp: FootprintToast; entityIds: Set<string>; targets: CheckedFootprintTarget[] }> = [];
  for (const [folderId, targets] of input.checkedTargetsByFolder) {
    if (targets.length === 0) continue;
    const afterDays = input.after.get(folderId);
    if (!afterDays?.has(input.today)) continue;
    if (input.shownToday.has(folderId)) continue;
    if (input.before.get(folderId)?.has(input.today)) continue;
    const folder = folderById.get(folderId);
    if (!folder) continue;

    out.push({
      fp: buildFolderFootprintToast({ folderId, folderTitle: folder.title, afterDays, today: input.today }),
      entityIds: new Set(targets.map(t => t.id)),
      targets: [...targets],
    });
  }
  return out;
}

/**
 * Evaluates whether a genuine check (not-done -> done on `today`) produced a folder's first footprint today
 * that has not yet been shown today.
 */
export function detectCheckedFolderFootprint(input: {
  before: ReadonlyMap<string, ReadonlySet<string>>;
  after: ReadonlyMap<string, ReadonlySet<string>>;
  checkedByFolder: ReadonlyMap<string, ReadonlySet<string>>;
  folders: readonly Pick<TuFolder, 'id' | 'title' | 'deleted_at'>[];
  today: string;
  shownToday: ReadonlySet<string>;
}): CheckedFolderFootprint | null {
  const folderById = new Map<string, Pick<TuFolder, 'id' | 'title' | 'deleted_at'>>();
  for (const f of input.folders) {
    if (!f.deleted_at) folderById.set(f.id, f);
  }

  for (const [folderId, ids] of input.checkedByFolder) {
    if (ids.size === 0) continue;
    const afterDays = input.after.get(folderId);
    if (!afterDays?.has(input.today)) continue;
    if (input.shownToday.has(folderId)) continue;
    if (input.before.get(folderId)?.has(input.today)) continue;
    const folder = folderById.get(folderId);
    if (!folder) continue;

    return {
      fp: buildFolderFootprintToast({ folderId, folderTitle: folder.title, afterDays, today: input.today }),
      entityIds: new Set(ids),
    };
  }

  return null;
}

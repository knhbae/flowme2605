// 폴더 탭 여정판 1단계 (FOLDER-DIRECTION-v2.3.md): pure calculations for the opened folder screen & Flow reuse.
import { addDays, isTuDate, periodEnd, weekday } from './dates';
import { addMonthsClamped, flowTaskUnit, stepDate } from '../flow/projection';
import {
  nextOpenRepeatDay,
  rankNextCandidates,
  seoulDate,
  seoulToday,
} from './folder-journey';
import {
  buildRepeatProgressTimeline,
  buildTaskProgressTimeline,
  repeatLineageIds,
  type ProgressTimelineEntry,
} from './progress-notes';
import { slashDay } from './today-d4';
import { isLate, todayPeriodLabel, type PeriodUnit } from './workspace';
import { normalizedFolderTitle } from '../model/folders';
import { compareOrder } from '../model/sort-key';
import type { FlowDraft, TakeChoice } from '../flow/types';
import type { TuDayRecord, TuFolder, TuOccurrence, TuRepeat, TuTask, TuUnit } from '../model/types';
import { repeatUnit } from '../repeat/engine';

const WEEKDAYS_KO = '월화수목금토일';

export type OpenNextItem = {
  id: string;
  kind: 'task' | 'repeat';
  title: string;
  date: string | null;
  unit: TuUnit;
  whenLabel: string | null;
  late: boolean;
};

/** Date label for the opened folder's 다음 할 일 rows: "오늘", "11/26(수)", period label, or null. */
export function openWhenLabel(unit: TuUnit, date: string | null, today: string): string | null {
  if (!date || unit === 'none' || !isTuDate(date)) return null;
  if (unit !== 'day') return todayPeriodLabel(unit as PeriodUnit, date, today, true);
  if (date === today) return '오늘';
  return `${slashDay(date)}(${WEEKDAYS_KO[weekday(date) - 1]})`;
}

/** Top N (default 3) open items for the opened folder screen. */
export function folderNextItems(
  folderId: string,
  tasks: readonly TuTask[],
  repeats: readonly TuRepeat[],
  occurrences: readonly TuOccurrence[],
  todayInput: string | Date | number,
  limit = 3,
): { items: OpenNextItem[]; remainingCount: number } {
  const today = seoulToday(todayInput);
  const openTasks = tasks.filter(t => !t.deleted_at && !t.parent_id && t.folder_id === folderId && t.status === 'open');
  const activeRepeats = repeats.filter(r => !r.deleted_at && !r.stopped_on && r.folder_id === folderId);
  const occsByRepeat = new Map<string, TuOccurrence[]>();
  for (const o of occurrences) {
    if (o.deleted_at) continue;
    const list = occsByRepeat.get(o.repeat_id) ?? [];
    list.push(o);
    occsByRepeat.set(o.repeat_id, list);
  }
  const candidates = [
    ...openTasks.map(t => ({
      id: t.id,
      kind: 'task' as const,
      title: t.title,
      date: t.do_unit === 'none' ? null : t.do_date,
      unit: t.do_unit,
      late: isLate(t, today),
      sortKey: t.sort_key,
    })),
    ...activeRepeats.flatMap(r => {
      const day = nextOpenRepeatDay(r, occsByRepeat.get(r.id) ?? [], today);
      if (!day) return [];
      return [{
        id: r.id,
        kind: 'repeat' as const,
        title: r.title,
        date: day,
        unit: repeatUnit(r.rule),
        late: false,
        sortKey: day,
      }];
    }),
  ];
  const ranked = rankNextCandidates(candidates, today);
  const items: OpenNextItem[] = ranked.slice(0, limit).map(c => ({
    id: c.id,
    kind: c.kind,
    title: c.title,
    date: c.date,
    unit: c.unit,
    whenLabel: openWhenLabel(c.unit, c.date, today),
    late: c.late,
  }));
  return { items, remainingCount: openTasks.length };
}

export type HistoryDoneItem = {
  id: string;
  title: string;
  kind: 'task' | 'repeat';
  repeatId?: string;
  day?: string;
};
export type HistoryDoneTarget =
  | { kind: 'task'; id: string }
  | { kind: 'repeat'; repeatId: string; day: string };

/** Resolve a done item in "지금까지 한 것" to the 자세히 / 반복 자세히 target it opens. */
export function historyDoneTarget(item: HistoryDoneItem): HistoryDoneTarget | null {
  if (item.kind === 'repeat') {
    const sep = item.id.indexOf('|');
    const repeatId = item.repeatId ?? (sep >= 0 ? item.id.slice(0, sep) : '');
    const day = item.day ?? (sep >= 0 ? item.id.slice(sep + 1) : '');
    return repeatId && day ? { kind: 'repeat', repeatId, day } : null;
  }
  return item.id ? { kind: 'task', id: item.id } : null;
}
export type HistoryChangeItem = {
  id: string;
  kind: 'added' | 'moved' | 'removed';
  title: string;
  movedTo?: string | null;
};

export type HistoryProgressEntry = {
  kind: 'progress';
  id: string;
  itemKind: 'task' | 'repeat';
  title: string;
  date: string;
  dateLabel: string;
  statusLabel: string;
  countLabel: string;
  entries: ProgressTimelineEntry[];
  target: HistoryDoneTarget;
};

export type HistoryEntry =
  | HistoryProgressEntry
  | {
      kind: 'done';
      date: string;
      dateLabel: string;
      items: HistoryDoneItem[];
      leadTitle: string;
      extraCount: number;
    }
  | {
      kind: 'changes';
      date: string;
      dateLabel: string;
      added: number;
      moved: number;
      removed: number;
      total: number;
      summaryText: string;
      items: HistoryChangeItem[];
    };

/**
 * 지금까지 한 것: per-task/repeat grouped progress cards (for tasks/repeats with progress values or notes),
 * plain check done rows, and per-day collapsed change bundles (더함 · 미룸 · 뺌).
 * Ordered newest date first; on the same date, progress cards -> done row -> changes bundle.
 */
export function folderHistory(input: {
  folderId: string;
  tasks: readonly TuTask[];
  repeats?: readonly TuRepeat[];
  recordNotes?: readonly import('../model/stage3').RecordNote[];
  occurrences?: readonly TuOccurrence[];
  dayRecords?: readonly TuDayRecord[];
  today?: string | Date | number;
}): HistoryEntry[] {
  const { folderId, tasks } = input;
  const today = input.today !== undefined ? seoulToday(input.today) : undefined;
  const allRepeats = input.repeats ?? [];
  const repeats = allRepeats.filter(r => r.folder_id === folderId);
  const repeatById = new Map(repeats.map(r => [r.id, r]));
  const folderTaskList = tasks.filter(t => !t.parent_id && t.folder_id === folderId);
  const taskById = new Map(folderTaskList.map(t => [t.id, t]));
  const recordsByTask = new Map<string, TuDayRecord[]>();
  for (const rec of input.dayRecords ?? []) {
    if (!taskById.has(rec.task_id)) continue;
    const list = recordsByTask.get(rec.task_id);
    if (list) list.push(rec); else recordsByTask.set(rec.task_id, [rec]);
  }

  const progressByDay = new Map<string, HistoryProgressEntry[]>();
  const doneByDay = new Map<string, HistoryDoneItem[]>();
  const changesByDay = new Map<string, { added: number; moved: number; removed: number; items: HistoryChangeItem[] }>();
  const ensureChange = (day: string) => {
    let bucket = changesByDay.get(day);
    if (!bucket) {
      bucket = { added: 0, moved: 0, removed: 0, items: [] };
      changesByDay.set(day, bucket);
    }
    return bucket;
  };
  const pushProgress = (day: string, entry: HistoryProgressEntry) => {
    const list = progressByDay.get(day);
    if (list) list.push(entry); else progressByDay.set(day, [entry]);
  };
  const pushDone = (day: string, item: HistoryDoneItem) => {
    const list = doneByDay.get(day);
    if (list) list.push(item); else doneByDay.set(day, [item]);
  };

  // Sort tasks deterministically for leadTitle and item order
  const orderedTasks = [...folderTaskList].sort((a, b) =>
    (b.updated_at ?? '').localeCompare(a.updated_at ?? '') || compareOrder(a, b),
  );

  for (const t of orderedTasks) {
    if (t.deleted_at) {
      const delDay = seoulDate(t.deleted_at);
      if (delDay) {
        const b = ensureChange(delDay);
        b.removed++;
        b.items.push({ id: t.id, kind: 'removed', title: t.title });
      }
      continue;
    }
    const tRecs = recordsByTask.get(t.id) ?? [];
    const timeline = t.status !== 'skipped' ? buildTaskProgressTimeline(t, tRecs, today, input.recordNotes) : [];
    if (timeline.length > 0) {
      const latestDay = t.status === 'done' && isTuDate(t.done_on) && t.done_on > timeline[0].day
        ? t.done_on
        : timeline[0].day;
      const recentValue = timeline.find(entry => entry.valueLabel);
      const phase = t.status === 'done' ? (recentValue?.part ? '여기까지' : '끝냄') : '진행 중';
      const statusLabel = recentValue ? phase + ' · ' + recentValue.valueLabel : phase;
      pushProgress(latestDay, {
        kind: 'progress',
        id: `task:${t.id}`,
        itemKind: 'task',
        title: t.title,
        date: latestDay,
        dateLabel: slashDay(latestDay),
        statusLabel,
        countLabel: `기록 ${timeline.length}건`,
        entries: timeline,
        target: { kind: 'task', id: t.id },
      });
    } else if (t.status === 'done' && isTuDate(t.done_on)) {
      pushDone(t.done_on, { id: t.id, title: t.title, kind: 'task' });
    } else if (t.status === 'skipped') {
      const skipDay = isTuDate(t.done_on) ? t.done_on : seoulDate(t.updated_at);
      if (skipDay) {
        const b = ensureChange(skipDay);
        b.removed++;
        b.items.push({ id: t.id, kind: 'removed', title: t.title });
      }
    }
    const createdDay = seoulDate(t.created_at);
    if (createdDay && t.status !== 'skipped') {
      const b = ensureChange(createdDay);
      b.added++;
      b.items.push({ id: t.id, kind: 'added', title: t.title });
    }
  }

  // Group folder repeats by split lineage so split series appear as one progress card
  const seenRepeatIds = new Set<string>();
  const progressRepeatIds = new Set<string>();
  const orderedRepeats = [...repeats].sort((a, b) =>
    Number(Boolean(a.deleted_at)) - Number(Boolean(b.deleted_at)) ||
    b.start_date.localeCompare(a.start_date) ||
    b.id.localeCompare(a.id),
  );
  for (const rep of orderedRepeats) {
    if (seenRepeatIds.has(rep.id)) continue;
    const lineage = repeatLineageIds(rep, allRepeats);
    for (const lid of lineage) seenRepeatIds.add(lid);
    const timeline = buildRepeatProgressTimeline(rep, allRepeats, input.occurrences ?? [], today, input.recordNotes);
    if (timeline.length > 0) {
      for (const lid of lineage) progressRepeatIds.add(lid);
      const latestDay = timeline[0].day;
      const recentValue = timeline.find(entry => entry.valueLabel);
      pushProgress(latestDay, {
        kind: 'progress',
        id: `repeat:${rep.id}`,
        itemKind: 'repeat',
        title: rep.title,
        date: latestDay,
        dateLabel: slashDay(latestDay),
        statusLabel: recentValue ? '반복 · 최근 ' + recentValue.valueLabel : '반복',
        countLabel: `기록 ${timeline.length}건`,
        entries: timeline,
        target: { kind: 'repeat', repeatId: rep.id, day: latestDay },
      });
    }
  }

  for (const o of input.occurrences ?? []) {
    if (o.deleted_at || !isTuDate(o.day)) continue;
    const rep = repeatById.get(o.repeat_id);
    if (!rep) continue;
    const title = o.title_snapshot || rep.title;
    if (o.status === 'done') {
      if (!progressRepeatIds.has(o.repeat_id)) {
        pushDone(o.day, { id: `${o.repeat_id}|${o.day}`, title, kind: 'repeat', repeatId: o.repeat_id, day: o.day });
      }
    } else if (o.status === 'skipped') {
      const b = ensureChange(o.day);
      b.removed++;
      b.items.push({ id: `${o.repeat_id}|${o.day}`, kind: 'removed', title });
    }
  }

  for (const rec of input.dayRecords ?? []) {
    if (rec.deleted_at || !rec.moved_to || !isTuDate(rec.day)) continue;
    const t = taskById.get(rec.task_id);
    if (!t) continue;
    const b = ensureChange(rec.day);
    b.moved++;
    b.items.push({ id: `${rec.task_id}|${rec.day}`, kind: 'moved', title: t.title, movedTo: rec.moved_to });
  }

  const allDays = [...new Set([...progressByDay.keys(), ...doneByDay.keys(), ...changesByDay.keys()])].sort((a, b) => b.localeCompare(a));
  const out: HistoryEntry[] = [];
  for (const date of allDays) {
    const dateLabel = slashDay(date);
    const progressItems = progressByDay.get(date);
    if (progressItems && progressItems.length > 0) {
      out.push(...progressItems);
    }
    const doneItems = doneByDay.get(date);
    if (doneItems && doneItems.length > 0) {
      out.push({
        kind: 'done',
        date,
        dateLabel,
        items: doneItems,
        leadTitle: doneItems[0].title,
        extraCount: doneItems.length - 1,
      });
    }
    const change = changesByDay.get(date);
    if (change) {
      const total = change.added + change.moved + change.removed;
      if (total > 0) {
        let summaryText: string;
        if (change.moved > 0 && change.added === 0 && change.removed === 0) {
          summaryText = `${dateLabel} 일정 ${change.moved}건 바꿈`;
        } else {
          const parts: string[] = [];
          if (change.added > 0) parts.push(`더함 ${change.added}`);
          if (change.moved > 0) parts.push(`미룸 ${change.moved}`);
          if (change.removed > 0) parts.push(`뺌 ${change.removed}`);
          summaryText = `${dateLabel} ${parts.join(' · ')}`;
        }
        out.push({
          kind: 'changes',
          date,
          dateLabel,
          added: change.added,
          moved: change.moved,
          removed: change.removed,
          total,
          summaryText,
          items: change.items,
        });
      }
    }
  }
  return out;
}

export type FlowSinceSummary = {
  savedDay: string | null;
  savedLabel: string;
  sinceCount: number;
  headerText: string;
  refillLabel: string;
};

function toTimestampMs(value: string | Date | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  // Date-only strings (YYYY-MM-DD) have no time component -> keep day-level counting.
  if (typeof value === 'string' && isTuDate(value)) return null;
  const ms = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Flow 줄의 "11/20 저장 · 그 뒤 기록 n개": counts finished items whose completion time is strictly after
 * the saved time (including items finished later on the saved day).
 * Uses `task.groups.done.t` and `occurrence.at_ms` when available (and `savedAt` includes a time);
 * falls back to day-level comparison (`done_on > savedDay` / `day > savedDay`) when only dates exist.
 */
export function flowSinceSaved(input: {
  folderId: string;
  savedAt: string | Date | number | null | undefined;
  tasks: readonly TuTask[];
  repeats?: readonly TuRepeat[];
  occurrences?: readonly TuOccurrence[];
}): FlowSinceSummary {
  const savedDay = seoulDate(input.savedAt);
  const savedMs = toTimestampMs(input.savedAt);
  const savedLabel = savedDay ? `${slashDay(savedDay)} 저장` : '저장됨';
  let sinceCount = 0;

  if (savedDay) {
    for (const t of input.tasks) {
      if (t.deleted_at || t.parent_id || t.folder_id !== input.folderId) continue;
      if (t.status !== 'done') continue;
      const doneMs = t.groups?.done?.t;
      if (savedMs !== null && typeof doneMs === 'number' && Number.isFinite(doneMs) && doneMs > 0) {
        if (doneMs > savedMs) sinceCount++;
      } else if (isTuDate(t.done_on) && t.done_on > savedDay) {
        sinceCount++;
      }
    }
    const repeatIds = new Set(
      (input.repeats ?? []).filter(r => !r.deleted_at && r.folder_id === input.folderId).map(r => r.id),
    );
    if (repeatIds.size > 0) {
      for (const o of input.occurrences ?? []) {
        if (o.deleted_at || !repeatIds.has(o.repeat_id)) continue;
        if (o.status !== 'done') continue;
        if (savedMs !== null && typeof o.at_ms === 'number' && Number.isFinite(o.at_ms) && o.at_ms > 0) {
          if (o.at_ms > savedMs) sinceCount++;
        } else {
          const occDay = isTuDate(o.done_on) ? o.done_on : (isTuDate(o.day) ? o.day : null);
          if (occDay && occDay > savedDay) sinceCount++;
        }
      }
    }
  }

  const headerText = sinceCount > 0 ? `Flow · ${savedLabel} · 그 뒤 기록 ${sinceCount}개` : `Flow · ${savedLabel}`;
  const refillLabel = sinceCount > 0 ? `그 뒤 기록 ${sinceCount}개 넣기` : '폴더 할 일로 다시 채우기';
  return { savedDay, savedLabel, sinceCount, headerText, refillLabel };
}

/** Generate a non-colliding folder name (max 100 chars) against existing live top-level folders. */
export function uniqueFolderName(baseName: string, folders: readonly Pick<TuFolder, 'title' | 'deleted_at' | 'parent_id'>[]): string {
  const clean = baseName.replace(/\s*[\r\n]+\s*/g, ' ').trim().slice(0, 100) || '새 폴더';
  const taken = new Set(
    folders.filter(f => !f.deleted_at && !f.parent_id).map(f => normalizedFolderTitle(f.title)),
  );
  if (!taken.has(normalizedFolderTitle(clean))) return clean;
  for (let n = 2; n < 10000; n++) {
    const suffix = ` ${n}`;
    const candidate = clean.slice(0, Math.max(1, 100 - suffix.length)).trimEnd() + suffix;
    if (!taken.has(normalizedFolderTitle(candidate))) return candidate;
  }
  return clean;
}

/**
 * Compute the anchor date for `planPutOps` when the user picks a starting day ("시작하는 날").
 * If the draft has dated steps and its anchor is 'last' (negative offsets), shifts the anchor forward so the
 * earliest day-offset step lands on `startDay`. If all steps are undated, returns null.
 * 12/1 flow-dates (Codex r3): counted the way placement counts (flow/projection stepDate) — months as months, not 30 days —
 * the earliest anchor at which no step's day, week or month is already over on `startDay`.
 */
export function anchorForStartDay(draft: FlowDraft, startDay: string): string | null {
  const hasDated = draft.steps.some(s => s.when.unit !== 'none');
  if (!hasDated) return null;
  if (!isTuDate(startDay)) throw new RangeError('date');
  if (draft.anchor === 'first') return startDay;
  const dated = draft.steps.filter(s => s.when.unit !== 'none');
  const fits = (anchor: string) => dated.every(s => (periodEnd(flowTaskUnit(s.when.unit), stepDate(s, anchor)) ?? startDay) >= startDay);
  const candidates = [...new Set([startDay, ...dated.map(s => {
    const { unit, offset } = s.when;
    return unit === 'day' ? addDays(startDay, -offset) : unit === 'week' ? addDays(startDay, -offset * 7) : addMonthsClamped(startDay, -offset);
  })])].filter(a => a >= startDay).sort();
  const found = candidates.find(fits);
  if (found) return found;
  // A month's last day clamped (11/30 + 3개월 = 2/28) can miss by a few days: the next day that fits.
  let a = candidates[candidates.length - 1];
  for (let i = 0; i < 62 && !fits(a); i++) a = addDays(a, 1);
  return a;
}

/** Build a ready-to-submit TakeChoice for reusing a draft from `startDay`. */
export function reuseTakeChoice(draft: FlowDraft, startDay: string): TakeChoice {
  return {
    anchor: anchorForStartDay(draft, startDay),
    selected: draft.steps.map(s => s.id),
    past: {},
  };
}

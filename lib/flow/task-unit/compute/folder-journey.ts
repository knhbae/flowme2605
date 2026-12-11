// 폴더 탭 여정판 1단계 (FOLDER-DIRECTION-v2.3.md): pure list calculations.
// Days are in Asia/Seoul (UTC+9, no DST). Reuses existing date and workspace helpers.
import { addDays, daysBetween, isTuDate, periodEnd, startOfWeek, weekday } from './dates';
import { slashDay } from './today-d4';
import { checkless, isEventRow } from '../model/event-read';
import { isLate, todayPeriodLabel, type PeriodUnit } from './workspace';
import { compareOrder } from '../model/sort-key';
import type { TuDayRecord, TuFolder, TuJson, TuOccurrence, TuRepeat, TuTask, TuUnit } from '../model/types';
import { intervalSchedule, nextOccurrence, repeatUnit } from '../repeat/engine';
import { readOngoing, recordDays } from '../model/ongoing-read';
import type { RecordNote } from '../model/stage3';

const SEOUL_OFFSET_MS = 9 * 3_600_000;
const WEEKDAYS_KO = '월화수목금토일';
export const NEXT_EMPTY_TEXT = '할 일을 더 써 보세요' as const;

/** Convert a Date, epoch ms, ISO timestamp, or YYYY-MM-DD string to an Asia/Seoul calendar date (YYYY-MM-DD). */
export function seoulDate(value: Date | number | string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' && isTuDate(value)) return value;
  const ms = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const shifted = new Date(ms + SEOUL_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  if (!(year >= 1 && year <= 9999)) return null;
  const iso = shifted.toISOString().slice(0, 10);
  return isTuDate(iso) ? iso : null;
}

/** Today's YYYY-MM-DD in Asia/Seoul. */
export function seoulToday(now: Date | number | string = new Date()): string {
  const day = seoulDate(now);
  if (!day) throw new RangeError('date');
  return day;
}

export type StatusTag =
  | { kind: 'overdue'; text: string }
  | { kind: 'dday'; text: string; days: number; imported: boolean }
  | { kind: 'repeat'; text: '반복' };

export type RhythmDot = { date: string; done: boolean; isToday: boolean };

export type SecondLine =
  | { kind: 'rhythm'; dots: RhythmDot[]; count: number; text: string }
  | { kind: 'trace'; done: number; total: number; lastTitle: string | null; text: string }
  | { kind: 'last'; date: string; text: string };

export type NextLine = {
  id: string;
  kind: 'task' | 'repeat';
  title: string;
  date: string | null;
  unit: TuUnit;
  whenLabel: string | null;
  text: string;
  late: boolean;
};

export type FolderJourneyCard = {
  folder: TuFolder;
  pinned: boolean;
  imported: boolean;
  endDate: string | null;
  overdue: boolean;
  /** 0 = pinned, 1 = overdue, 2 = within 14d, 3 = recent activity, 4 = ended within 7d, 5 = collapsed ended */
  tier: 0 | 1 | 2 | 3 | 4 | 5;
  statusTag: StatusTag | null;
  lateCount: number;
  warnTag: string | null;
  secondLine: SecondLine | null;
  nextLine: NextLine | null;
  nextEmptyText: typeof NEXT_EMPTY_TEXT;
  openCount: number;
  doneCount: number;
  totalCount: number;
  lastActivityDay: string | null;
  lastActivityMs: number;
  ended: boolean;
  endedOn: string | null;
};

export type FolderJourneyList = {
  today: string;
  active: FolderJourneyCard[];
  recentlyEnded: FolderJourneyCard[];
  collapsedEnded: FolderJourneyCard[];
};

export type FolderJourneyInput = {
  folders: readonly TuFolder[];
  tasks: readonly TuTask[];
  repeats?: readonly TuRepeat[];
  occurrences?: readonly TuOccurrence[];
  dayRecords?: readonly TuDayRecord[];
  /** '하는 중' 1단계: progress notes (a note-only day of a 하는 중 task is a rhythm dot). */
  notes?: readonly RecordNote[];
  importAnchors?: ReadonlyMap<string, string | null>;
  importedFolderIds?: ReadonlySet<string>;
  today?: string | Date | number;
};

function isSourceObject(source: TuJson): source is Record<string, TuJson> {
  return !!source && typeof source === 'object' && !Array.isArray(source);
}

export function isImportedFolder(folder: TuFolder, importedFolderIds?: ReadonlySet<string>): boolean {
  if (importedFolderIds?.has(folder.id)) return true;
  return isSourceObject(folder.source) && typeof folder.source.import_id === 'string';
}

export function effectiveEndDate(
  folder: TuFolder,
  importAnchors?: ReadonlyMap<string, string | null>,
  importedFolderIds?: ReadonlySet<string>,
): string | null {
  if (importAnchors?.has(folder.id)) {
    const anchor = importAnchors.get(folder.id) ?? null;
    return isTuDate(anchor) ? anchor : null;
  }
  if (isTuDate(folder.end_date)) return folder.end_date;
  if (isImportedFolder(folder, importedFolderIds) && isSourceObject(folder.source) && isTuDate(folder.source.anchor_date)) {
    return folder.source.anchor_date;
  }
  return null;
}

/** Card 3rd-line date suffix: 오늘, weekday char (수/목) inside this week, M/D otherwise, or period label. */
export function cardWhenLabel(unit: TuUnit, date: string | null, today: string): string | null {
  if (!date || unit === 'none' || !isTuDate(date)) return null;
  if (unit !== 'day') return todayPeriodLabel(unit as PeriodUnit, date, today, true);
  if (date === today) return '오늘';
  const sunday = addDays(startOfWeek(today), 6);
  if (date > today && date <= sunday) return WEEKDAYS_KO[weekday(date) - 1];
  return slashDay(date);
}

/** Next open occurrence day for an active repeat on or after `today`. */
export function nextOpenRepeatDay(
  repeat: TuRepeat,
  repeatOccurrences: readonly TuOccurrence[],
  today: string,
): string | null {
  if (repeat.deleted_at || repeat.stopped_on) return null;
  const doneOccs = repeatOccurrences.filter(o => !o.deleted_at && o.status === 'done');
  const schedule = intervalSchedule(repeat, doneOccs);
  const byDay = new Map<string, TuOccurrence>();
  for (const o of repeatOccurrences) if (!o.deleted_at) byDay.set(o.day, o);
  let cursor = today;
  for (let i = 0; i < 32; i++) {
    const day = nextOccurrence(schedule, cursor);
    if (!day) return null;
    const occ = byDay.get(day);
    if (!occ || occ.status === 'open') return day;
    if (day >= '9999-12-31') return null;
    cursor = addDays(day, 1);
  }
  return null;
}

type NextCandidate = {
  id: string;
  kind: 'task' | 'repeat';
  title: string;
  date: string | null;
  unit: TuUnit;
  late: boolean;
  sortKey: string;
};

/** Sort open candidates: active today/upcoming first (nearest date first), then overdue (earliest first), then undated. */
export function rankNextCandidates(candidates: readonly NextCandidate[], today: string): NextCandidate[] {
  const bucket = (c: NextCandidate): { group: number; key: string } => {
    if (!c.date || c.unit === 'none' || !isTuDate(c.date)) return { group: 2, key: '9999-12-31' };
    const end = periodEnd(c.unit, c.date) ?? c.date;
    if (end >= today) return { group: 0, key: c.date < today ? today : c.date };
    return { group: 1, key: c.date };
  };
  return [...candidates].sort((a, b) => {
    const ba = bucket(a), bb = bucket(b);
    return ba.group - bb.group
      || ba.key.localeCompare(bb.key)
      || (a.date ?? '9999-12-31').localeCompare(b.date ?? '9999-12-31')
      || (a.kind === b.kind ? 0 : a.kind === 'task' ? -1 : 1)
      || (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : a.id.localeCompare(b.id));
  });
}

function toMs(stamp: string | null | undefined): number {
  if (!stamp) return 0;
  const ms = Date.parse(stamp);
  return Number.isFinite(ms) ? ms : 0;
}

function relativeTraceDay(date: string, today: string): string {
  if (date === today) return '오늘';
  if (date === addDays(today, -1)) return '어제';
  return slashDay(date);
}

/** Build the 7-day window ending on `today` (index 0 = today-6, index 6 = today). */
export function recent7Window(today: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
}

export function buildFolderCard(
  folder: TuFolder,
  folderTasks: readonly TuTask[],
  folderRepeats: readonly TuRepeat[],
  folderOccurrences: readonly TuOccurrence[],
  folderDayRecords: readonly TuDayRecord[],
  today: string,
  options: { importAnchors?: ReadonlyMap<string, string | null>; importedFolderIds?: ReadonlySet<string>;
    /** '하는 중' 1단계: progress notes, so a day with only a note counts as a record day. */
    notes?: readonly RecordNote[] } = {},
): FolderJourneyCard {
  // 일정 줄 2a: an 일정 is not a task to finish; nor is an open 이정표 / 기준 날 (checkless, the test folderFinish uses, so the
  // card and the folder head agree; Codex sim-loopa 12/11 P0 2: a finished Flow's 첫날 kept it open, late and 'next').
  const liveTasks = folderTasks.filter(t => !t.deleted_at && !t.parent_id && !checkless(t) && !isEventRow(t));
  const openTasks = liveTasks.filter(t => t.status === 'open');
  const doneTasks = liveTasks.filter(t => t.status === 'done');
  const liveRepeats = folderRepeats.filter(r => !r.deleted_at);
  const activeRepeats = liveRepeats.filter(r => !r.stopped_on);
  const hasActiveRepeat = activeRepeats.length > 0;
  const repeatById = new Map(liveRepeats.map(r => [r.id, r]));

  const imported = isImportedFolder(folder, options.importedFolderIds);
  const endDate = effectiveEndDate(folder, options.importAnchors, options.importedFolderIds);

  // Ended status
  const explicitClosed = isTuDate(folder.closed_on) ? folder.closed_on : null;
  const finishedByTasks = liveTasks.length > 0 && openTasks.length === 0 && !hasActiveRepeat;
  const ended = !!explicitClosed || finishedByTasks;
  let endedOn: string | null = explicitClosed;
  if (!endedOn && ended) {
    for (const t of doneTasks) {
      if (isTuDate(t.done_on) && (!endedOn || t.done_on > endedOn)) endedOn = t.done_on;
    }
    if (!endedOn) {
      for (const t of liveTasks) {
        const d = seoulDate(t.updated_at);
        if (d && (!endedOn || d > endedOn)) endedOn = d;
      }
    }
    endedOn ??= seoulDate(folder.updated_at);
  }

  const overdue = !ended && endDate !== null && endDate < today;

  // Late count (open tasks that are late)
  const lateCount = openTasks.filter(t => isLate(t, today)).length;
  const warnTag = lateCount > 0 ? `밀린 일 ${lateCount}` : null;

  // Status tag (at most one): 기한 지남 > D-n > 반복 > 없음
  let statusTag: StatusTag | null = null;
  if (overdue && endDate) {
    statusTag = { kind: 'overdue', text: `기한 지남 · ${slashDay(endDate)}` };
  } else if (endDate && endDate >= today) {
    const days = Math.round(daysBetween(today, endDate));
    const dday = days === 0 ? 'D-day' : `D-${days}`;
    const text = imported ? `가져온 Flow · ${dday}` : `${dday} · ${slashDay(endDate)}`;
    statusTag = { kind: 'dday', text, days, imported };
  } else if (hasActiveRepeat) {
    statusTag = { kind: 'repeat', text: '반복' };
  }

  // 7-day window [today-6 .. today]
  const windowDays = recent7Window(today);
  const windowStart = windowDays[0];

  // '하는 중' 1단계 (총괄 11/27): a day a 하는 중 task got a record is a dot in the 7-day rhythm too.
  const ongoingDays = new Set<string>();
  for (const t of liveTasks) if (readOngoing(t.ext))
    for (const day of recordDays(t.id, folderDayRecords, options.notes)) if (day >= windowStart && day <= today) ongoingDays.add(day);
  const ongoingText = ongoingDays.size ? `기록 ${ongoingDays.size}일` : '';

  // Done occurrences (only status === 'done'; skipped / open / detached do NOT count)
  const doneOccs = folderOccurrences.filter(o => !o.deleted_at && o.status === 'done' && isTuDate(o.day) && o.day <= today);
  const validDoneTasks = doneTasks.filter(t => isTuDate(t.done_on) && t.done_on <= today);

  // Second line
  let secondLine: SecondLine | null = null;
  if (endDate !== null) {
    // End-date folder: trace line ("9/20 끝냄 · 어제 짐 버리기 신청"), hidden if 0 done
    if (doneTasks.length > 0) {
      const latest = [...validDoneTasks].sort((a, b) =>
        b.done_on!.localeCompare(a.done_on!) || toMs(b.updated_at) - toMs(a.updated_at) || compareOrder(b, a),
      )[0];
      const text = latest
        ? `${doneTasks.length}/${liveTasks.length} 끝냄 · ${relativeTraceDay(latest.done_on!, today)} ${latest.title}`
        : `${doneTasks.length}/${liveTasks.length} 끝냄`;
      secondLine = { kind: 'trace', done: doneTasks.length, total: liveTasks.length, lastTitle: latest?.title ?? null, text };
    }
  } else if (hasActiveRepeat) {
    // Repeat folder: count done occurrences by day (skipping skipped occurrences)
    const recentOccs = doneOccs.filter(o => o.day >= windowStart && o.day <= today);
    if (recentOccs.length > 0) {
      const doneDays = new Set([...recentOccs.map(o => o.day), ...ongoingDays]);
      const dots: RhythmDot[] = windowDays.map(date => ({ date, done: doneDays.has(date), isToday: date === today }));
      const repeatIds = new Set(recentOccs.map(o => o.repeat_id));
      let repeatTitle: string | null = null;
      if (repeatIds.size === 1) {
        const onlyId = [...repeatIds][0];
        repeatTitle = repeatById.get(onlyId)?.title ?? recentOccs[0].title_snapshot ?? null;
      }
      const text = (repeatTitle ? `최근 7일 ${repeatTitle} ${recentOccs.length}회` : `최근 7일 ${recentOccs.length}회`) + (ongoingText ? ' · ' + ongoingText : '');
      secondLine = { kind: 'rhythm', dots, count: recentOccs.length, text };
    } else if (ongoingDays.size) {
      const dots: RhythmDot[] = windowDays.map(date => ({ date, done: ongoingDays.has(date), isToday: date === today }));
      secondLine = { kind: 'rhythm', dots, count: 0, text: '최근 7일 ' + ongoingText };
    } else {
      let lastDay: string | null = null;
      for (const o of doneOccs) if (!lastDay || o.day > lastDay) lastDay = o.day;
      for (const t of validDoneTasks) if (!lastDay || t.done_on! > lastDay) lastDay = t.done_on!;
      if (lastDay) secondLine = { kind: 'last', date: lastDay, text: `마지막 ${slashDay(lastDay)}` };
    }
  } else {
    // Regular folder (no end date, no active repeat)
    const recentDone = validDoneTasks.filter(t => t.done_on! >= windowStart && t.done_on! <= today);
    if (recentDone.length > 0 || ongoingDays.size > 0) {
      const doneDays = new Set([...recentDone.map(t => t.done_on!), ...ongoingDays]);
      const dots: RhythmDot[] = windowDays.map(date => ({ date, done: doneDays.has(date), isToday: date === today }));
      const text = [recentDone.length ? `${recentDone.length}개` : '', ongoingText].filter(Boolean).join(' · ');
      secondLine = { kind: 'rhythm', dots, count: recentDone.length, text: '최근 7일 ' + text };
    } else {
      let lastDay: string | null = null;
      for (const t of validDoneTasks) if (!lastDay || t.done_on! > lastDay) lastDay = t.done_on!;
      if (lastDay) secondLine = { kind: 'last', date: lastDay, text: `마지막 ${slashDay(lastDay)}` };
    }
  }

  // Third line: next open task or next open repeat occurrence
  const candidates: NextCandidate[] = openTasks.map(t => ({
    id: t.id,
    kind: 'task',
    title: t.title,
    date: t.do_unit === 'none' ? null : t.do_date,
    unit: t.do_unit,
    late: isLate(t, today),
    sortKey: t.sort_key,
  }));
  const occsByRepeat = new Map<string, TuOccurrence[]>();
  for (const o of folderOccurrences) {
    if (o.deleted_at) continue;
    const list = occsByRepeat.get(o.repeat_id) ?? [];
    list.push(o);
    occsByRepeat.set(o.repeat_id, list);
  }
  for (const r of activeRepeats) {
    const day = nextOpenRepeatDay(r, occsByRepeat.get(r.id) ?? [], today);
    if (day) {
      candidates.push({
        id: r.id,
        kind: 'repeat',
        title: r.title,
        date: day,
        unit: repeatUnit(r.rule),
        late: false,
        sortKey: day,
      });
    }
  }
  const firstNext = rankNextCandidates(candidates, today)[0] ?? null;
  let nextLine: NextLine | null = null;
  if (firstNext) {
    const whenLabel = cardWhenLabel(firstNext.unit, firstNext.date, today);
    nextLine = {
      id: firstNext.id,
      kind: firstNext.kind,
      title: firstNext.title,
      date: firstNext.date,
      unit: firstNext.unit,
      whenLabel,
      text: whenLabel ? `${firstNext.title} (${whenLabel})` : firstNext.title,
      late: firstNext.late,
    };
  }

  // Recent activity (last done / repeat done / day record)
  let lastActivityDay: string | null = null;
  let lastActivityMs = 0;
  const noteActivity = (day: string | null, ms: number) => {
    if (!day || !isTuDate(day) || day > today) return;
    if (!lastActivityDay || day > lastActivityDay) {
      lastActivityDay = day;
      lastActivityMs = ms;
    } else if (day === lastActivityDay && ms > lastActivityMs) {
      lastActivityMs = ms;
    }
  };
  for (const t of validDoneTasks) noteActivity(t.done_on, toMs(t.updated_at));
  for (const o of doneOccs) noteActivity(o.day, o.at_ms || toMs(o.updated_at));
  for (const r of folderDayRecords) {
    if (!r.deleted_at && isTuDate(r.day)) noteActivity(r.day, r.at_ms ?? toMs(r.updated_at));
  }

  // Tier assignment
  let tier: FolderJourneyCard['tier'];
  if (ended) {
    const daysSinceEnd = endedOn ? Math.round(daysBetween(endedOn, today)) : Number.POSITIVE_INFINITY;
    tier = daysSinceEnd <= 7 ? 4 : 5;
  } else if (folder.pinned) {
    tier = 0;
  } else if (overdue) {
    tier = 1;
  } else if (endDate !== null && Math.round(daysBetween(today, endDate)) <= 14) {
    tier = 2;
  } else {
    tier = 3;
  }

  return {
    folder,
    pinned: folder.pinned,
    imported,
    endDate,
    overdue,
    tier,
    statusTag,
    lateCount,
    warnTag,
    secondLine,
    nextLine,
    nextEmptyText: NEXT_EMPTY_TEXT,
    openCount: openTasks.length,
    doneCount: doneTasks.length,
    totalCount: liveTasks.length,
    lastActivityDay,
    lastActivityMs,
    ended,
    endedOn,
  };
}

function compareCards(a: FolderJourneyCard, b: FolderJourneyCard): number {
  if (a.tier !== b.tier) return a.tier - b.tier;
  if (a.tier === 0) return compareOrder(a.folder, b.folder);
  if (a.tier === 1 || a.tier === 2) {
    return (a.endDate ?? '9999-12-31').localeCompare(b.endDate ?? '9999-12-31') || compareOrder(a.folder, b.folder);
  }
  if (a.tier === 3) {
    return (b.lastActivityDay ?? '').localeCompare(a.lastActivityDay ?? '')
      || b.lastActivityMs - a.lastActivityMs
      || compareOrder(a.folder, b.folder);
  }
  // Tier 4 & 5: ended folders, most recently ended first
  return (b.endedOn ?? '').localeCompare(a.endedOn ?? '') || compareOrder(a.folder, b.folder);
}

/** Compute the ordered journey list of folders for the preview folder tab. */
export function folderJourneyList(input: FolderJourneyInput): FolderJourneyList {
  const today = seoulToday(input.today);
  const liveFolders = input.folders.filter(f => !f.deleted_at);
  const tasksByFolder = new Map<string, TuTask[]>();
  const taskFolder = new Map<string, string>();
  for (const t of input.tasks) {
    if (t.deleted_at || t.parent_id || !t.folder_id) continue;
    taskFolder.set(t.id, t.folder_id);
    const list = tasksByFolder.get(t.folder_id);
    if (list) list.push(t); else tasksByFolder.set(t.folder_id, [t]);
  }
  const repeatsByFolder = new Map<string, TuRepeat[]>();
  const repeatFolder = new Map<string, string>();
  for (const r of input.repeats ?? []) {
    if (r.deleted_at || !r.folder_id) continue;
    repeatFolder.set(r.id, r.folder_id);
    const list = repeatsByFolder.get(r.folder_id);
    if (list) list.push(r); else repeatsByFolder.set(r.folder_id, [r]);
  }
  const occsByFolder = new Map<string, TuOccurrence[]>();
  for (const o of input.occurrences ?? []) {
    if (o.deleted_at) continue;
    const fId = repeatFolder.get(o.repeat_id);
    if (!fId) continue;
    const list = occsByFolder.get(fId);
    if (list) list.push(o); else occsByFolder.set(fId, [o]);
  }
  const recordsByFolder = new Map<string, TuDayRecord[]>();
  for (const rec of input.dayRecords ?? []) {
    if (rec.deleted_at) continue;
    const fId = taskFolder.get(rec.task_id);
    if (!fId) continue;
    const list = recordsByFolder.get(fId);
    if (list) list.push(rec); else recordsByFolder.set(fId, [rec]);
  }

  const cards = liveFolders.map(folder => buildFolderCard(
    folder,
    tasksByFolder.get(folder.id) ?? [],
    repeatsByFolder.get(folder.id) ?? [],
    occsByFolder.get(folder.id) ?? [],
    recordsByFolder.get(folder.id) ?? [],
    today,
    { importAnchors: input.importAnchors, importedFolderIds: input.importedFolderIds, notes: input.notes },
  )).sort(compareCards);

  return {
    today,
    active: cards.filter(c => c.tier <= 3),
    recentlyEnded: cards.filter(c => c.tier === 4),
    collapsedEnded: cards.filter(c => c.tier === 5),
  };
}

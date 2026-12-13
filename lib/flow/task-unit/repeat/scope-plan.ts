import { addDays, isTuDate, startOfWeek, weekday } from '../compute/dates';
import type { TuAnchorSeries } from '../model/anchor-series';
import { newRepeatId } from '../model/ids';
import type { RecordNote, TuOccurrence, TuRepeat, TuRepeatEnd } from '../model/stage3';
import type { TuTimeBlock } from '../model/time-blocks';
import type { TuJsonObject, TuTask } from '../model/types';
import { occurrenceHasRecord, recordVersion, rowVersion, withVersion, withoutVersion } from '../model/version';
import { intervalSchedule, nextOccurrence, occurrenceCountThrough, occurrencesBetween } from './engine';
import { resolveRepeatOccurrence } from './projection';

export type RepeatTimeScope = 'one' | 'future';

export type RepeatScopePlanRejectReason =
  | 'ambiguous'
  | 'completion-anchor'
  | 'missing'
  | 'deleted'
  | 'period-only'
  | 'invalid-day'
  | 'invalid-time'
  | 'unscheduled'
  | 'no-future';

export type PlannedOccurrenceAction =
  | {
      kind: 'drop-time-only';
      sourceRepeatId: string;
      day: string;
      occurrence: TuOccurrence;
    }
  | {
      kind: 'carry';
      sourceRepeatId: string;
      targetRepeatId: string;
      day: string;
      occurrence: TuOccurrence;
      carriedTime: string | null;
      preservedOnceTime: boolean;
    };

export type PlannedTaskRelink = {
  taskId: string;
  fromRepeatId: string;
  toRepeatId: string;
  day: string;
};

export type PlannedNoteCarry = {
  sourceRepeatId: string;
  targetRepeatId: string;
  day: string;
  note: RecordNote;
};

export type PlannedBlockMove = {
  blockId: string;
  fromRepeatId: string;
  toRepeatId: string;
  day: string;
};

export type PlannedAnchorUpdate = {
  anchorId: string;
  fromRepeatId: string;
  toRepeatId: string;
  nextTime: string | null;
};

export type RepeatScopeSplitPlan =
  | { status: 'rejected'; reason: RepeatScopePlanRejectReason }
  | {
      status: 'noop';
      repeatId: string;
      effectiveSplitDay: string;
      dayWasDone: boolean;
      newTime: string | null;
    }
  | {
      status: 'split';
      oldRepeatId: string;
      newRepeatId: string;
      day: string;
      effectiveSplitDay: string;
      dayWasDone: boolean;
      oldTime: string | null;
      newTime: string | null;
      oldSeriesEnds: TuRepeatEnd;
      oldSeriesStoppedOn: string;
      newSeriesStartDate: string;
      newSeriesEnds: TuRepeatEnd;
      occurrenceActions: PlannedOccurrenceAction[];
      relinkTasks: PlannedTaskRelink[];
      carryNotes: PlannedNoteCarry[];
      moveBlocks: PlannedBlockMove[];
      updateAnchors: PlannedAnchorUpdate[];
      keptPastCount: number;
      keptPastDoneCount: number;
      preservedOnceFutureCount: number;
      carriedDoneCount: number;
      carriedSkippedCount: number;
      carriedDetachedCount: number;
    };

export type PlanRepeatScopeSplitInput = {
  repeat: TuRepeat | null | undefined;
  allRepeats?: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  tasks?: readonly TuTask[];
  recordNotes?: readonly RecordNote[];
  timeBlocks?: readonly TuTimeBlock[];
  anchorSeries?: readonly TuAnchorSeries[];
  day: string;
  newTime: string | null;
  newRepeatId?: string;
};

const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$/;

export function normalizeClock(time: string | null | undefined): string | null {
  if (time == null || time === '') return null;
  return time.slice(0, 5);
}

function isValidTimeInput(time: string | null): boolean {
  if (time === null) return true;
  return TIME_RE.test(time);
}

function trimMemo(text: string | null | undefined): string | null {
  const t = (text ?? '').trim();
  return t ? t : null;
}

function collectLineageIds(repeat: TuRepeat, allRepeats: readonly TuRepeat[]): string[] {
  const byId = new Map<string, TuRepeat>();
  for (const r of allRepeats) byId.set(r.id, r);
  byId.set(repeat.id, repeat);

  const ids: string[] = [];
  const seen = new Set<string>();
  let cur: TuRepeat | undefined = repeat;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    ids.push(cur.id);
    cur = cur.prev_repeat_id ? byId.get(cur.prev_repeat_id) : undefined;
  }
  return ids;
}

function compareOccurrencePriority(a: TuOccurrence, b: TuOccurrence, primaryRepeatId: string): number {
  const aPrimary = a.repeat_id === primaryRepeatId ? 1 : 0;
  const bPrimary = b.repeat_id === primaryRepeatId ? 1 : 0;
  if (aPrimary !== bPrimary) return bPrimary - aPrimary;
  if (a.seq !== b.seq) return b.seq - a.seq;
  if (a.updated_at !== b.updated_at) return b.updated_at.localeCompare(a.updated_at);
  return b.repeat_id.localeCompare(a.repeat_id);
}

function compareNotePriority(a: RecordNote, b: RecordNote, primaryRepeatId: string): number {
  const aPrimary = a.target_id === primaryRepeatId ? 1 : 0;
  const bPrimary = b.target_id === primaryRepeatId ? 1 : 0;
  if (aPrimary !== bPrimary) return bPrimary - aPrimary;
  if (a.seq !== b.seq) return b.seq - a.seq;
  if (a.updated_at !== b.updated_at) return b.updated_at.localeCompare(a.updated_at);
  return b.target_id.localeCompare(a.target_id);
}

/**
 * Computes exact remaining count for a count-limited series starting at `effectiveSplitDay` (inclusive).
 * Mirrors `flowme_private.tu_repeat_remaining_count_v1`.
 */
export function remainingCountForSplit(
  repeat: TuRepeat,
  occurrences: readonly TuOccurrence[],
  effectiveSplitDay: string,
): number {
  if (repeat.ends.kind !== 'count') return 0;
  if (effectiveSplitDay <= repeat.start_date) return repeat.ends.count;

  // Completion-anchored interval: only completions strictly before effectiveSplitDay consume slots
  // and advance the anchor; any uncompleted scheduled rounds between that anchor and effectiveSplitDay
  // also consume slots.
  if (repeat.rule.interval && repeat.rule.from !== 'plan') {
    const beforeOccs = occurrences.filter(
      o => o.repeat_id === repeat.id && !o.deleted_at && o.status === 'done' && o.day >= repeat.start_date && o.day < effectiveSplitDay,
    );
    const shifted = intervalSchedule(repeat, beforeOccs);
    if (shifted.ends.kind !== 'count' || shifted.ends.count <= 0) return 0;
    if (effectiveSplitDay <= shifted.start_date) return shifted.ends.count;
    const extraPrior = occurrenceCountThrough(shifted, addDays(effectiveSplitDay, -1));
    return Math.max(0, shifted.ends.count - extraPrior);
  }

  const prior = occurrenceCountThrough(repeat, addDays(effectiveSplitDay, -1));
  return Math.max(0, repeat.ends.count - prior);
}

/**
 * Pure split planner mirroring `flowme_private.tu_repeat_split_scope_v1`.
 * Computes the exact series boundary, carried-over exceptions, detached task relinks,
 * record notes, time blocks, and anchor-series updates without mutating inputs.
 */
export function planRepeatScopeSplit(input: PlanRepeatScopeSplitInput): RepeatScopeSplitPlan {
  const {
    repeat,
    allRepeats = repeat ? [repeat] : [],
    occurrences,
    tasks = [],
    recordNotes = [],
    timeBlocks = [],
    anchorSeries = [],
    day,
    newTime,
  } = input;

  if (!repeat) return { status: 'rejected', reason: 'missing' };
  if (repeat.deleted_at) return { status: 'rejected', reason: 'deleted' };
  if (repeat.rule.period_only) return { status: 'rejected', reason: 'period-only' };
  if (!isTuDate(day)) return { status: 'rejected', reason: 'invalid-day' };
  if (!isValidTimeInput(newTime)) return { status: 'rejected', reason: 'invalid-time' };

  if (day < repeat.start_date || repeat.stopped_on) {
    return { status: 'rejected', reason: 'invalid-day' };
  }

  const normNewTime = normalizeClock(newTime);
  const normOldTime = normalizeClock(repeat.time);
  const lineageIds = collectLineageIds(repeat, allRepeats);
  const lineageSet = new Set(lineageIds);

  // Live occurrences across lineage
  const liveLineageOccs = occurrences.filter(o => !o.deleted_at && lineageSet.has(o.repeat_id));
  const dayCandidates = liveLineageOccs
    .filter(o => o.day === day)
    .sort((a, b) => compareOccurrencePriority(a, b, repeat.id));
  if (dayCandidates.length > 1) return { status: 'rejected', reason: 'ambiguous' };
  const dayOcc = dayCandidates[0];

  const scheduledRepeat = intervalSchedule(repeat, occurrences);

  let dayWasDone = false;
  let effectiveSplitDay: string;

  if (dayOcc && dayOcc.status === 'done') {
    dayWasDone = true;
    const nextDay = day === '9999-12-31' ? null : nextOccurrence(scheduledRepeat, addDays(day, 1));
    if (!nextDay) return { status: 'rejected', reason: 'no-future' };
    effectiveSplitDay = nextDay;
  } else {
    dayWasDone = false;
    const scheduledOnDay = occurrencesBetween(scheduledRepeat, day, day).includes(day);
    if (!scheduledOnDay) {
      return { status: 'rejected', reason: 'unscheduled' };
    }
    effectiveSplitDay = day;
  }

  if (
    effectiveSplitDay <= '0001-01-01' ||
    (repeat.stopped_on && effectiveSplitDay >= repeat.stopped_on) ||
    (repeat.ends.kind === 'until' && effectiveSplitDay > repeat.ends.date)
  ) {
    return { status: 'rejected', reason: 'no-future' };
  }

  const splitDayHasOpenTimeDiff =
    !dayWasDone &&
    dayOcc?.status === 'open' &&
    normalizeClock(dayOcc.time) !== normNewTime;

  if (normOldTime === normNewTime && !splitDayHasOpenTimeDiff) {
    return {
      status: 'noop',
      repeatId: repeat.id,
      effectiveSplitDay,
      dayWasDone,
      newTime: normNewTime,
    };
  }

  // Moving the completion that sets the interval would restart the old calendar
  // and could also project the new one before the split. A whole-series move keeps its grid.
  if (repeat.rule.interval && repeat.rule.from !== 'plan' && liveLineageOccs.some(o =>
    o.status === 'done' && o.day >= effectiveSplitDay &&
    (o.repeat_id !== repeat.id || effectiveSplitDay !== repeat.start_date))) {
    return { status: 'rejected', reason: 'completion-anchor' };
  }

  // Remaining ends for R2
  let newSeriesEnds: TuRepeatEnd;
  if (repeat.ends.kind === 'none') {
    newSeriesEnds = { kind: 'none' };
  } else if (repeat.ends.kind === 'until') {
    newSeriesEnds = { kind: 'until', date: repeat.ends.date };
  } else {
    const remaining = remainingCountForSplit(repeat, occurrences, effectiveSplitDay);
    if (remaining <= 0) return { status: 'rejected', reason: 'no-future' };
    newSeriesEnds = { kind: 'count', count: remaining };
  }

  const nextRepeatId = input.newRepeatId ?? newRepeatId();
  const oldSeriesEnds: TuRepeatEnd = { kind: 'until', date: addDays(effectiveSplitDay, -1) };

  // Live repeat record notes across lineage
  const liveNotesByDay = new Map<string, RecordNote[]>();
  for (const n of recordNotes) {
    if (n.deleted_at || n.target_type !== 'repeat' || !lineageSet.has(n.target_id)) continue;
    const list = liveNotesByDay.get(n.day) ?? [];
    list.push(n);
    liveNotesByDay.set(n.day, list);
  }

  // Partition occurrences: < effectiveSplitDay stay untouched on R1; >= effectiveSplitDay are classified
  let keptPastCount = 0;
  let keptPastDoneCount = 0;
  const futureByDay = new Map<string, TuOccurrence[]>();
  for (const occ of liveLineageOccs) {
    if (occ.day < effectiveSplitDay) {
      keptPastCount++;
      if (occ.status === 'done') keptPastDoneCount++;
      continue;
    }
    const list = futureByDay.get(occ.day) ?? [];
    list.push(occ);
    futureByDay.set(occ.day, list);
  }

  const occurrenceActions: PlannedOccurrenceAction[] = [];
  const relinkTasks: PlannedTaskRelink[] = [];
  let preservedOnceFutureCount = 0;
  let carriedDoneCount = 0;
  let carriedSkippedCount = 0;
  let carriedDetachedCount = 0;

  const sortedFutureDays = [...futureByDay.keys()].sort();
  for (const d of sortedFutureDays) {
    if (futureByDay.get(d)!.length > 1) return { status: 'rejected', reason: 'ambiguous' };
    const candidates = futureByDay.get(d)!.sort((a, b) => compareOccurrencePriority(a, b, repeat.id));
    const winner = candidates[0];

    const hasRecord = occurrenceHasRecord(winner);
    const isTimeOnlyOnSplitDay =
      d === day &&
      !hasRecord &&
      recordVersion(winner) === 0 &&
      winner.title_snapshot === repeat.title &&
      trimMemo(winner.memo) === trimMemo(repeat.memo) &&
      Object.keys(winner.ext).every(k => k === 'version' || k === 'recVer' || k === 'textMarks') &&
      !liveNotesByDay.has(d);

    if (isTimeOnlyOnSplitDay) {
      occurrenceActions.push({
        kind: 'drop-time-only',
        sourceRepeatId: winner.repeat_id,
        day: d,
        occurrence: winner,
      });
    } else {
      let carriedTime: string | null;
      let preservedOnceTime = false;
      if (winner.status === 'done' || winner.status === 'skipped' || winner.status === 'detached') {
        carriedTime = normalizeClock(winner.time);
        if (winner.status === 'done') carriedDoneCount++;
        else if (winner.status === 'skipped') carriedSkippedCount++;
        else carriedDetachedCount++;
      } else if (d === day) {
        carriedTime = normNewTime;
      } else if (normalizeClock(winner.time) !== normOldTime) {
        carriedTime = normalizeClock(winner.time);
        preservedOnceTime = true;
        preservedOnceFutureCount++;
      } else {
        carriedTime = normNewTime;
      }

      occurrenceActions.push({
        kind: 'carry',
        sourceRepeatId: winner.repeat_id,
        targetRepeatId: nextRepeatId,
        day: d,
        occurrence: winner,
        carriedTime,
        preservedOnceTime,
      });

      if (winner.status === 'detached' && winner.detached_task_id) {
        const linkedTask = tasks.find(
          t =>
            !t.deleted_at &&
            t.id === winner.detached_task_id &&
            typeof t.repeat_from === 'object' && t.repeat_from !== null && !Array.isArray(t.repeat_from) &&
            t.repeat_from.repeat_id === winner.repeat_id &&
            t.repeat_from?.day === d,
        );
        if (linkedTask) {
          relinkTasks.push({
            taskId: linkedTask.id,
            fromRepeatId: winner.repeat_id,
            toRepeatId: nextRepeatId,
            day: d,
          });
        }
      }
    }
  }

  // Record notes >= effectiveSplitDay
  const carryNotes: PlannedNoteCarry[] = [];
  for (const d of [...liveNotesByDay.keys()].sort()) {
    if (d < effectiveSplitDay) continue;
    if (liveNotesByDay.get(d)!.length > 1) return { status: 'rejected', reason: 'ambiguous' };
    const winner = liveNotesByDay.get(d)!.sort((a, b) => compareNotePriority(a, b, repeat.id))[0];
    carryNotes.push({
      sourceRepeatId: winner.target_id,
      targetRepeatId: nextRepeatId,
      day: d,
      note: winner,
    });
  }

  // Repeat-targeted time blocks >= effectiveSplitDay
  const moveBlocks: PlannedBlockMove[] = timeBlocks
    .filter(b => !b.deleted_at && b.target_type === 'repeat' && b.target_id === repeat.id && b.day >= effectiveSplitDay)
    .sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))
    .map(b => ({
      blockId: b.id,
      fromRepeatId: repeat.id,
      toRepeatId: nextRepeatId,
      day: b.day,
    }));

  // Anchor series whose live projection is R1
  const updateAnchors: PlannedAnchorUpdate[] = anchorSeries
    .filter(s => !s.deleted_at && s.projection_id === repeat.id)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(s => ({
      anchorId: s.id,
      fromRepeatId: repeat.id,
      toRepeatId: nextRepeatId,
      nextTime: normNewTime,
    }));

  return {
    status: 'split',
    oldRepeatId: repeat.id,
    newRepeatId: nextRepeatId,
    day,
    effectiveSplitDay,
    dayWasDone,
    oldTime: normOldTime,
    newTime: normNewTime,
    oldSeriesEnds,
    oldSeriesStoppedOn: effectiveSplitDay,
    newSeriesStartDate: effectiveSplitDay,
    newSeriesEnds,
    occurrenceActions,
    relinkTasks,
    carryNotes,
    moveBlocks,
    updateAnchors,
    keptPastCount,
    keptPastDoneCount,
    preservedOnceFutureCount,
    carriedDoneCount,
    carriedSkippedCount,
    carriedDetachedCount,
  };
}

// ----------------------------------------------------------------------------
// Local state simulator for round-trip & projection verification (mirrors SQL)
// ----------------------------------------------------------------------------

export type RepeatScopeLocalState = {
  seq: number;
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  tasks: readonly TuTask[];
  recordNotes: readonly RecordNote[];
  timeBlocks?: readonly TuTimeBlock[];
  anchorSeries?: readonly TuAnchorSeries[];
};

export type RepeatScopeLocalReceipt = {
  oldRepeatId: string;
  newRepeatId: string;
  r1Before: Pick<TuRepeat, 'ends' | 'stopped_on' | 'groups' | 'seq'>;
  r1AfterSeq: number;
  r2AfterSeq: number;
  createdOccurrences: { repeatId: string; day: string; afterSeq: number }[];
  tombstonedOccurrences: {
    repeatId: string;
    day: string;
    afterSeq: number;
    priorVer: number;
    before: TuOccurrence;
  }[];
  relinkedTasks: { taskId: string; fromRepeatId: string; toRepeatId: string; day: string; afterSeq: number }[];
  carriedNotes: {
    sourceRepeatId: string;
    targetRepeatId: string;
    day: string;
    createdAfterSeq: number;
    tombstoneAfterSeq: number;
    before: RecordNote;
  }[];
  movedBlocks: { blockId: string; fromRepeatId: string; toRepeatId: string; afterSeq: number }[];
  updatedAnchors: {
    anchorId: string;
    afterSeq: number;
    before: Pick<TuAnchorSeries, 'projection_id' | 'definition' | 'ext'>;
  }[];
};

export function applyRepeatScopeSplitLocal(
  state: RepeatScopeLocalState,
  plan: Extract<RepeatScopeSplitPlan, { status: 'split' }>,
  opts: { deviceId?: string; nowIso?: string; atMs?: number } = {},
): { nextState: RepeatScopeLocalState; receipt: RepeatScopeLocalReceipt } {
  const deviceId = opts.deviceId ?? 'dev-local';
  const nowIso = opts.nowIso ?? '2026-12-09T00:00:00.000Z';
  const atMs = opts.atMs ?? Date.parse(nowIso);

  let seq = state.seq;
  const repeats = state.repeats.map(r => ({ ...r }));
  const occurrences = state.occurrences.map(o => ({ ...o, ext: { ...o.ext } }));
  const tasks = state.tasks.map(t => ({ ...t }));
  const recordNotes = state.recordNotes.map(n => ({ ...n, fields: { ...n.fields } }));
  const timeBlocks = (state.timeBlocks ?? []).map(b => ({ ...b }));
  const anchorSeries = (state.anchorSeries ?? []).map(a => ({ ...a, definition: { ...a.definition }, ext: { ...a.ext } }));

  const r1Idx = repeats.findIndex(r => r.id === plan.oldRepeatId);
  if (r1Idx < 0) throw new Error('missing old repeat');
  const r1 = repeats[r1Idx];
  const r1Before = {
    ends: r1.ends,
    stopped_on: r1.stopped_on,
    groups: r1.groups,
    seq: r1.seq,
  };

  // End R1
  seq += 1;
  const r1AfterSeq = seq;
  repeats[r1Idx] = {
    ...r1,
    ends: plan.oldSeriesEnds,
    stopped_on: plan.oldSeriesStoppedOn,
    groups: { change: { s: seq, t: atMs, d: deviceId } },
    seq,
    updated_at: nowIso,
  };

  // Create R2
  seq += 1;
  const r2AfterSeq = seq;
  const r2: TuRepeat = {
    ...r1,
    id: plan.newRepeatId,
    time: plan.newTime,
    start_date: plan.newSeriesStartDate,
    ends: plan.newSeriesEnds,
    stopped_on: null,
    prev_repeat_id: r1.id,
    ext: {},
    groups: { change: { s: seq, t: atMs, d: deviceId } },
    delete_batch: null,
    seq,
    created_at: nowIso,
    updated_at: nowIso,
    deleted_at: null,
  };
  repeats.push(r2);

  const createdOccurrences: RepeatScopeLocalReceipt['createdOccurrences'] = [];
  const tombstonedOccurrences: RepeatScopeLocalReceipt['tombstonedOccurrences'] = [];
  const relinkedTasks: RepeatScopeLocalReceipt['relinkedTasks'] = [];

  for (const action of plan.occurrenceActions) {
    const srcIdx = occurrences.findIndex(
      o => o.repeat_id === action.sourceRepeatId && o.day === action.day && !o.deleted_at,
    );
    if (srcIdx < 0) continue;
    const src = occurrences[srcIdx];
    const priorVer = rowVersion(src);

    if (action.kind === 'drop-time-only') {
      seq += 1;
      occurrences[srcIdx] = { ...src, deleted_at: nowIso, seq, updated_at: nowIso };
      tombstonedOccurrences.push({
        repeatId: src.repeat_id,
        day: src.day,
        afterSeq: seq,
        priorVer,
        before: src,
      });
    } else {
      seq += 1;
      const hasRec = occurrenceHasRecord(src);
      const carriedExt: TuJsonObject = {
        ...withoutVersion(src.ext),
        recVer: hasRec ? seq : 0,
      };
      occurrences.push({
        ...src,
        repeat_id: action.targetRepeatId,
        time: action.carriedTime,
        ext: carriedExt,
        seq,
        created_at: nowIso,
        updated_at: nowIso,
        deleted_at: null,
      });
      createdOccurrences.push({ repeatId: action.targetRepeatId, day: action.day, afterSeq: seq });

      seq += 1;
      occurrences[srcIdx] = { ...src, deleted_at: nowIso, seq, updated_at: nowIso };
      tombstonedOccurrences.push({
        repeatId: src.repeat_id,
        day: src.day,
        afterSeq: seq,
        priorVer,
        before: src,
      });
    }
  }

  for (const relink of plan.relinkTasks) {
    const tIdx = tasks.findIndex(t => t.id === relink.taskId && !t.deleted_at);
    if (tIdx < 0) continue;
    seq += 1;
    tasks[tIdx] = {
      ...tasks[tIdx],
      repeat_from: { repeat_id: relink.toRepeatId, day: relink.day },
      seq,
      updated_at: nowIso,
    };
    relinkedTasks.push({ ...relink, afterSeq: seq });
  }

  const carriedNotes: RepeatScopeLocalReceipt['carriedNotes'] = [];
  for (const nc of plan.carryNotes) {
    const nIdx = recordNotes.findIndex(
      n => n.target_type === 'repeat' && n.target_id === nc.sourceRepeatId && n.day === nc.day && !n.deleted_at,
    );
    if (nIdx < 0) continue;
    const before = recordNotes[nIdx];
    seq += 1;
    const createdAfterSeq = seq;
    recordNotes.push({
      ...before,
      target_id: nc.targetRepeatId,
      seq,
      created_at: nowIso,
      updated_at: nowIso,
      deleted_at: null,
    });
    seq += 1;
    const tombstoneAfterSeq = seq;
    recordNotes[nIdx] = {
      ...before,
      fields: {},
      version: null,
      deleted_at: nowIso,
      seq,
      updated_at: nowIso,
    };
    carriedNotes.push({
      sourceRepeatId: nc.sourceRepeatId,
      targetRepeatId: nc.targetRepeatId,
      day: nc.day,
      createdAfterSeq,
      tombstoneAfterSeq,
      before,
    });
  }

  const movedBlocks: RepeatScopeLocalReceipt['movedBlocks'] = [];
  for (const bm of plan.moveBlocks) {
    const bIdx = timeBlocks.findIndex(b => b.id === bm.blockId && !b.deleted_at);
    if (bIdx < 0) continue;
    seq += 1;
    timeBlocks[bIdx] = { ...timeBlocks[bIdx], target_id: bm.toRepeatId, seq, updated_at: nowIso };
    movedBlocks.push({ blockId: bm.blockId, fromRepeatId: bm.fromRepeatId, toRepeatId: bm.toRepeatId, afterSeq: seq });
  }

  const updatedAnchors: RepeatScopeLocalReceipt['updatedAnchors'] = [];
  for (const au of plan.updateAnchors) {
    const aIdx = anchorSeries.findIndex(a => a.id === au.anchorId && !a.deleted_at);
    if (aIdx < 0) continue;
    const anc = anchorSeries[aIdx];
    const before = { projection_id: anc.projection_id, definition: anc.definition, ext: anc.ext };
    seq += 1;
    const nextDef = { ...anc.definition };
    if (au.nextTime === null) delete nextDef.time;
    else nextDef.time = au.nextTime;
    const prevPast = Array.isArray(anc.ext?.past) ? (anc.ext.past as string[]) : [];
    const nextPast = prevPast.includes(au.fromRepeatId) ? prevPast : [...prevPast, au.fromRepeatId];
    anchorSeries[aIdx] = {
      ...anc,
      projection_id: au.toRepeatId,
      definition: nextDef,
      ext: { ...anc.ext, past: nextPast },
      seq,
      updated_at: nowIso,
    };
    updatedAnchors.push({ anchorId: anc.id, afterSeq: seq, before });
  }

  return {
    nextState: { seq, repeats, occurrences, tasks, recordNotes, timeBlocks, anchorSeries },
    receipt: {
      oldRepeatId: plan.oldRepeatId,
      newRepeatId: plan.newRepeatId,
      r1Before,
      r1AfterSeq,
      r2AfterSeq,
      createdOccurrences,
      tombstonedOccurrences,
      relinkedTasks,
      carriedNotes,
      movedBlocks,
      updatedAnchors,
    },
  };
}

export function undoRepeatScopeSplitLocal(
  state: RepeatScopeLocalState,
  receipt: RepeatScopeLocalReceipt,
  opts: { nowIso?: string } = {},
): { result: 'applied' | 'kept-other'; nextState: RepeatScopeLocalState } {
  const nowIso = opts.nowIso ?? '2026-12-09T00:01:00.000Z';

  // All-or-nothing staleness check (mirrors tu_repeat_split_scope_undo_v1)
  const r1 = state.repeats.find(r => r.id === receipt.oldRepeatId);
  const r2 = state.repeats.find(r => r.id === receipt.newRepeatId);
  if (!r1 || r1.seq !== receipt.r1AfterSeq) return { result: 'kept-other', nextState: state };
  if (!r2 || r2.seq !== receipt.r2AfterSeq) return { result: 'kept-other', nextState: state };

  const liveR2Occs = state.occurrences.filter(o => o.repeat_id === receipt.newRepeatId && !o.deleted_at);
  if (liveR2Occs.length !== receipt.createdOccurrences.length) return { result: 'kept-other', nextState: state };
  for (const c of receipt.createdOccurrences) {
    const found = state.occurrences.find(o => o.repeat_id === c.repeatId && o.day === c.day);
    if (!found || found.seq !== c.afterSeq) return { result: 'kept-other', nextState: state };
  }
  for (const t of receipt.tombstonedOccurrences) {
    const found = state.occurrences.find(o => o.repeat_id === t.repeatId && o.day === t.day);
    if (!found || found.seq !== t.afterSeq) return { result: 'kept-other', nextState: state };
  }

  const liveR2Notes = state.recordNotes.filter(
    n => n.target_type === 'repeat' && n.target_id === receipt.newRepeatId && !n.deleted_at,
  );
  if (liveR2Notes.length !== receipt.carriedNotes.length) return { result: 'kept-other', nextState: state };
  for (const cn of receipt.carriedNotes) {
    const created = state.recordNotes.find(
      n => n.target_type === 'repeat' && n.target_id === cn.targetRepeatId && n.day === cn.day,
    );
    const src = state.recordNotes.find(
      n => n.target_type === 'repeat' && n.target_id === cn.sourceRepeatId && n.day === cn.day,
    );
    if (!created || created.seq !== cn.createdAfterSeq || !src || src.seq !== cn.tombstoneAfterSeq) {
      return { result: 'kept-other', nextState: state };
    }
  }

  const blocks = state.timeBlocks ?? [];
  const liveR2Blocks = blocks.filter(b => b.target_type === 'repeat' && b.target_id === receipt.newRepeatId && !b.deleted_at);
  if (liveR2Blocks.length !== receipt.movedBlocks.length) return { result: 'kept-other', nextState: state };
  for (const mb of receipt.movedBlocks) {
    const found = blocks.find(b => b.id === mb.blockId);
    if (!found || found.seq !== mb.afterSeq) return { result: 'kept-other', nextState: state };
  }

  const anchors = state.anchorSeries ?? [];
  for (const ua of receipt.updatedAnchors) {
    const found = anchors.find(a => a.id === ua.anchorId);
    if (!found || found.seq !== ua.afterSeq) return { result: 'kept-other', nextState: state };
  }

  // Atomic restoration
  let seq = state.seq;
  const repeats = state.repeats.map(r => ({ ...r }));
  const occurrences = state.occurrences.map(o => ({ ...o, ext: { ...o.ext } }));
  const tasks = state.tasks.map(t => ({ ...t }));
  const recordNotes = state.recordNotes.map(n => ({ ...n, fields: { ...n.fields } }));
  const timeBlocks = blocks.map(b => ({ ...b }));
  const anchorSeries = anchors.map(a => ({ ...a, definition: { ...a.definition }, ext: { ...a.ext } }));

  const r2Idx = repeats.findIndex(r => r.id === receipt.newRepeatId);
  seq += 1;
  repeats[r2Idx] = { ...repeats[r2Idx], deleted_at: nowIso, seq, updated_at: nowIso };

  for (const c of receipt.createdOccurrences) {
    const idx = occurrences.findIndex(o => o.repeat_id === c.repeatId && o.day === c.day);
    seq += 1;
    occurrences[idx] = { ...occurrences[idx], deleted_at: nowIso, seq, updated_at: nowIso };
  }

  for (const t of receipt.tombstonedOccurrences) {
    const idx = occurrences.findIndex(o => o.repeat_id === t.repeatId && o.day === t.day);
    seq += 1;
    occurrences[idx] = {
      ...t.before,
      ext: withVersion(t.before.ext, t.priorVer, seq),
      deleted_at: null,
      seq,
      updated_at: nowIso,
    };
  }

  for (const rt of receipt.relinkedTasks) {
    const idx = tasks.findIndex(
      t =>
        t.id === rt.taskId &&
        !t.deleted_at &&
        typeof t.repeat_from === 'object' && t.repeat_from !== null && !Array.isArray(t.repeat_from) &&
        t.repeat_from.repeat_id === rt.toRepeatId &&
        t.repeat_from?.day === rt.day,
    );
    if (idx >= 0) {
      seq += 1;
      tasks[idx] = {
        ...tasks[idx],
        repeat_from: { repeat_id: rt.fromRepeatId, day: rt.day },
        seq,
        updated_at: nowIso,
      };
    }
  }

  for (const cn of receipt.carriedNotes) {
    const createdIdx = recordNotes.findIndex(
      n => n.target_type === 'repeat' && n.target_id === cn.targetRepeatId && n.day === cn.day,
    );
    seq += 1;
    recordNotes[createdIdx] = {
      ...recordNotes[createdIdx],
      fields: {},
      version: null,
      deleted_at: nowIso,
      seq,
      updated_at: nowIso,
    };
    const srcIdx = recordNotes.findIndex(
      n => n.target_type === 'repeat' && n.target_id === cn.sourceRepeatId && n.day === cn.day,
    );
    seq += 1;
    recordNotes[srcIdx] = {
      ...cn.before,
      deleted_at: null,
      seq,
      updated_at: nowIso,
    };
  }

  for (const mb of receipt.movedBlocks) {
    const idx = timeBlocks.findIndex(b => b.id === mb.blockId);
    seq += 1;
    timeBlocks[idx] = { ...timeBlocks[idx], target_id: mb.fromRepeatId, seq, updated_at: nowIso };
  }

  for (const ua of receipt.updatedAnchors) {
    const idx = anchorSeries.findIndex(a => a.id === ua.anchorId);
    seq += 1;
    anchorSeries[idx] = {
      ...anchorSeries[idx],
      projection_id: ua.before.projection_id,
      definition: ua.before.definition,
      ext: ua.before.ext,
      seq,
      updated_at: nowIso,
    };
  }

  const r1Idx = repeats.findIndex(r => r.id === receipt.oldRepeatId);
  seq += 1;
  repeats[r1Idx] = {
    ...repeats[r1Idx],
    ends: receipt.r1Before.ends,
    stopped_on: receipt.r1Before.stopped_on,
    groups: receipt.r1Before.groups,
    seq,
    updated_at: nowIso,
  };

  return {
    result: 'applied',
    nextState: { seq, repeats, occurrences, tasks, recordNotes, timeBlocks, anchorSeries },
  };
}

// ----------------------------------------------------------------------------
// Week Preview & Korean Copy Helpers (r7-repeat-scope.html contract)
// ----------------------------------------------------------------------------

const WEEKDAY_NAMES = ['월', '화', '수', '목', '금', '토', '일'] as const;

export function relativeDayLabel(day: string, today: string): string {
  if (day === today) return '오늘';
  if (day === addDays(today, 1)) return '내일';
  if (day === addDays(today, -1)) return '어제';
  const m = Number(day.slice(5, 7));
  const d = Number(day.slice(8, 10));
  return `${m}/${d}(${WEEKDAY_NAMES[weekday(day) - 1]})`;
}

export function formatClockLabel(time: string | null | undefined): string {
  const clock = normalizeClock(time);
  return clock ?? '시간 없음';
}

export type RepeatWeekPreviewItem = {
  day: string;
  weekdayLabel: string;
  dayNum: number;
  isToday: boolean;
  isTarget: boolean;
  scheduled: boolean;
  status: 'none' | 'virtual' | 'open' | 'done' | 'skipped' | 'detached';
  done: boolean;
  onceTime: boolean;
  time: string | null;
  affected: boolean;
};

export type RepeatWeekPreview = {
  items: RepeatWeekPreviewItem[];
  effectiveStartDay: string | null;
  hasFutureTarget: boolean;
  dayDone: boolean;
  dayTime: string | null;
  preservedOnceInWeek: number;
  doneInWeek: number;
};

export function planRepeatWeekPreview(input: {
  series: TuRepeat;
  allRepeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  day: string;
  scope: RepeatTimeScope;
  today: string;
}): RepeatWeekPreview {
  const { series, allRepeats, occurrences, day, scope, today } = input;
  const weekMon = startOfWeek(day);
  const weekSun = addDays(weekMon, 6);
  const seriesClock = normalizeClock(series.time);
  const scheduledSeries = intervalSchedule(series, occurrences);
  const scheduledSet = new Set(occurrencesBetween(scheduledSeries, weekMon, weekSun));

  // Also include ancestor scheduled days before series.start_date for visual continuity in the week strip
  const lineageIds = collectLineageIds(series, allRepeats);
  const byId = new Map(allRepeats.map(r => [r.id, r]));
  byId.set(series.id, series);
  const weekScheduledByRepeat = new Map<string, TuRepeat>();
  for (const id of [...lineageIds].reverse()) {
    const r = byId.get(id);
    if (!r || r.deleted_at) continue;
    const sched = intervalSchedule(r, occurrences);
    for (const d of occurrencesBetween(sched, weekMon, weekSun)) {
      weekScheduledByRepeat.set(d, r);
    }
  }
  for (const d of scheduledSet) weekScheduledByRepeat.set(d, series);

  const targetResolved = resolveRepeatOccurrence(allRepeats, occurrences, series, day, today);
  const dayDone = targetResolved.occurrence?.status === 'done';
  const dayTime = normalizeClock(targetResolved.occurrence ? targetResolved.occurrence.time : targetResolved.repeat.time);

  let effectiveStartDay: string | null;
  if (dayDone) {
    effectiveStartDay = day === '9999-12-31' ? null : nextOccurrence(scheduledSeries, addDays(day, 1));
  } else {
    const onDay = scheduledSet.has(day) || Boolean(targetResolved.occurrence && !targetResolved.occurrence.deleted_at);
    effectiveStartDay = onDay ? day : nextOccurrence(scheduledSeries, day);
  }
  const hasFutureTarget = effectiveStartDay !== null && !series.deleted_at && !series.rule.period_only;

  const items: RepeatWeekPreviewItem[] = [];
  let preservedOnceInWeek = 0;
  let doneInWeek = 0;

  for (let i = 0; i < 7; i++) {
    const d = addDays(weekMon, i);
    const ownerSeries = weekScheduledByRepeat.get(d);
    const resolved = ownerSeries ? resolveRepeatOccurrence(allRepeats, occurrences, ownerSeries, d, today) : null;
    const occ = resolved?.occurrence;
    const scheduled = Boolean(ownerSeries) || Boolean(occ);
    const status: RepeatWeekPreviewItem['status'] = !scheduled
      ? 'none'
      : occ
        ? occ.status
        : 'virtual';
    const done = status === 'done';
    if (done) doneInWeek++;

    const time = scheduled
      ? normalizeClock(occ ? occ.time : (resolved?.repeat.time ?? series.time))
      : null;
    const baseTime = normalizeClock(resolved?.repeat.time ?? series.time);
    const onceTime = Boolean(occ && status === 'open' && time !== baseTime);

    let affected = false;
    if (scope === 'one') {
      affected = d === day;
    } else if (hasFutureTarget && effectiveStartDay && d >= effectiveStartDay && scheduled) {
      if (status === 'virtual') {
        affected = true;
      } else if (status === 'open') {
        if (d === day) {
          affected = true;
        } else if (onceTime && time !== seriesClock) {
          affected = false;
          preservedOnceInWeek++;
        } else {
          affected = true;
        }
      }
    }

    items.push({
      day: d,
      weekdayLabel: d === today ? '오늘' : WEEKDAY_NAMES[i],
      dayNum: Number(d.slice(8, 10)),
      isToday: d === today,
      isTarget: d === day,
      scheduled,
      status,
      done,
      onceTime,
      time,
      affected,
    });
  }

  return {
    items,
    effectiveStartDay,
    hasFutureTarget,
    dayDone,
    dayTime,
    preservedOnceInWeek,
    doneInWeek,
  };
}

export function formatRepeatScopeEffect(input: {
  day: string;
  today: string;
  scope: RepeatTimeScope;
  preview: RepeatWeekPreview;
}): string {
  const { day, today, scope, preview } = input;
  const dayLbl = relativeDayLabel(day, today);

  if (scope === 'one') {
    const nextItem = preview.items.find(x => x.day > day && x.scheduled && x.status !== 'detached' && x.status !== 'skipped');
    return `${dayLbl}만 바뀌어요.${nextItem ? ` ${relativeDayLabel(nextItem.day, today)}은 ${formatClockLabel(nextItem.time)} 그대로예요.` : ''}`;
  }

  if (!preview.hasFutureTarget || !preview.effectiveStartDay) {
    return '앞으로 바꿀 날이 없어요.';
  }

  const startLbl = relativeDayLabel(preview.effectiveStartDay, today);
  const keptToday = preview.dayDone
    ? `${dayLbl}은 이미 끝내서 ${formatClockLabel(preview.dayTime)} 그대로예요. `
    : '';
  const keptDone = preview.dayDone ? '' : ' 끝낸 날은 그대로예요.';
  const keptOnce = preview.preservedOnceInWeek > 0
    ? ` 따로 바꾼 ${preview.preservedOnceInWeek}일도 그대로예요.`
    : '';

  return `${keptToday}${startLbl}부터 바뀌어요.${keptDone}${keptOnce}`;
}

export function formatRepeatScopeNotice(input: {
  day: string;
  today: string;
  newTime: string | null;
  effectiveSplitDay: string;
  dayWasDone: boolean;
  doneCount: number;
  preservedOnceCount: number;
}): { text: string; sub?: string } {
  const { today, newTime, effectiveSplitDay, doneCount, preservedOnceCount } = input;
  const startLbl = relativeDayLabel(effectiveSplitDay, today);
  const timeText = newTime ? `${normalizeClock(newTime)}에 해요.` : '시간을 뺐어요.';
  const text = `${startLbl}부터 ${timeText}`;
  const parts: string[] = [];
  if (doneCount > 0) parts.push(`끝낸 날 ${doneCount}일은 그대로예요.`);
  if (preservedOnceCount > 0) parts.push('따로 바꾼 날도 그대로예요.');
  return { text, sub: parts.length ? parts.join(' ') : undefined };
}

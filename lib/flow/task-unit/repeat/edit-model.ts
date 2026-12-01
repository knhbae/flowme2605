import { checkCommand } from '../actions/commands';
import { weekday } from '../compute/dates';
import { eulReul, slashDay } from '../compute/today-d4';
import { newBatchId, newOpId, newRepeatId } from '../model/ids';
import { clipTuText, TU_MEMO_LIMIT, TU_TITLE_LIMIT } from '../model/limits';
import type { TuOp } from '../model/ops';
import type { OccPatch, TuOccurrence, TuRepeat, TuRepeatDraft } from '../model/stage3';
import type { TuHeldCommand, TuStore } from '../model/store-port';
import { REPEAT_EXTRAS_WRITE } from '../model/task-extra';
import { markPreviewRepeatSplit, unmarkPreviewRepeatSplit } from '../store/memory-store';
import { getDraft, remainingEnd, validateRepeatDraft } from './commands';
import { intervalSchedule, occurrencesBetween, repeatUnit } from './engine';

const WEEKDAY = '월화수목금토일';

export const ONCE_EDITED_NOTICE = '이번 회차만 바꿨어요';
export const ONCE_PROMOTE_LABEL = '앞으로 모두에 적용';
export const ONCE_TAG = '이번만';
export const DETACH_NOTICE = '반복에서 떼어 일반 할 일이 되었어요';
export const DETACH_SUB_PREFIX = '요일 · 날짜를 앞으로 바꾸려면 ';
export const DETACH_SUB_LINK = '반복 자세히 ›';
export const PROMOTE_CONFLICT_NOTICE = '다른 기기에서 이 반복이 바뀌었어요. 반복 자세히에서 확인해 주세요';
export const PROMOTE_CONFLICT_ACTION = '반복 자세히';
export const PROMOTE_APPLIED_NOTICE = '앞으로 모두에 적용했어요';

export type ThisOnlyDiff = {
  hasAny: boolean;
  title: boolean;
  time: boolean;
  memo: boolean;
  fields: ('제목' | '시간' | '메모')[];
  summary: string;
};

export type OccurrenceMenuKey = 'skip' | 'date' | 'promote' | 'detail' | 'progress' | 'stop' | 'delete';

export type OccurrenceMenuItem = {
  key: OccurrenceMenuKey;
  label: string;
  sub?: string;
  highlight?: boolean;
  danger?: boolean;
};

export type PromoteConfirmInfo = {
  message: string;
  hasNonMemo: boolean;
  memoOption: { label: string } | null;
};

export type WatchedPromote = { opId: string; repeatId: string; day: string };

const shortTime = (t: string | null | undefined): string | null => (t ? t.slice(0, 5) : null);
const normMemo = (m: string | null | undefined): string | null => (m && m.length > 0 ? m : null);

/**
 * When a series was split on `day` after an occurrence record already existed on `day`, projection keeps the earlier
 * repeat as the owner of `day`'s occurrence row. Follow live successors covering `day` so UI diff, menu, promote and
 * 반복 자세히 operate on the active series from `day` onward.
 */
export function activeSeriesFor(
  repeat: TuRepeat,
  allRepeats: readonly TuRepeat[],
  occurrences: readonly TuOccurrence[],
  day: string,
): TuRepeat {
  let current = repeat;
  let cursor = repeat;
  const visited = new Set([cursor.id]);
  while (cursor.stopped_on && day >= cursor.stopped_on) {
    const next = allRepeats.find(r => !r.deleted_at && r.prev_repeat_id === cursor.id && !visited.has(r.id));
    if (!next) break;
    visited.add(next.id);
    cursor = next;
    if (next.stopped_on && day >= next.stopped_on) continue;
    const schedule = intervalSchedule(next, occurrences);
    if (next.start_date > day || !occurrencesBetween(schedule, day, day).length) break;
    current = next;
  }
  return current;
}

export function isPastRule(series: TuRepeat, day: string): boolean {
  return Boolean(series.deleted_at || (series.stopped_on && day >= series.stopped_on));
}

export function occurrenceThisOnlyDiff(series: TuRepeat, occurrence?: TuOccurrence): ThisOnlyDiff {
  if (!occurrence || occurrence.deleted_at || occurrence.status === 'detached') {
    return { hasAny: false, title: false, time: false, memo: false, fields: [], summary: '' };
  }
  const title = occurrence.title_snapshot !== series.title;
  const time = repeatUnit(series.rule) === 'day' && shortTime(occurrence.time) !== shortTime(series.time);
  // 답 8 (12/1): a round's memo is an added '이번만' note, not a change to the series memo, so it never counts as a
  // this-only difference and never goes forward with '앞으로 모두에 적용'.
  const memo = false;
  const fields: ('제목' | '시간' | '메모')[] = [];
  if (title) fields.push('제목');
  if (time) fields.push('시간');
  if (memo) fields.push('메모');
  return {
    hasAny: fields.length > 0,
    title,
    time,
    memo,
    fields,
    summary: fields.length ? '이번만 바꾼 것: ' + fields.join(' · ') : '',
  };
}

export function detailApplyNote(day: string): string {
  const m = Number(day.slice(5, 7));
  const d = Number(day.slice(8));
  const wd = WEEKDAY[weekday(day) - 1];
  return `제목·목표·언제·어디·메모는 이 회차(${m}월 ${d}일 ${wd})부터 앞으로 모두에 적용돼요`;
}

export function promoteConfirmInfo(series: TuRepeat, day: string, occurrence: TuOccurrence): PromoteConfirmInfo {
  const diff = occurrenceThisOnlyDiff(series, occurrence);
  const dayLabel = slashDay(day);
  const parts: string[] = [];
  let lastWord = '';
  if (diff.title) {
    parts.push(`제목 "${occurrence.title_snapshot}"`);
    lastWord = occurrence.title_snapshot;
  }
  if (diff.time) {
    const t = shortTime(occurrence.time);
    parts.push(t ? `시간 ${t}` : '시간 없음');
    lastWord = t ?? '없음';
  }
  const message = parts.length
    ? `${parts.join(', ')}${eulReul(lastWord)} ${dayLabel}부터 앞으로 모두에 적용할까요?`
    : `이 회차의 메모를 ${dayLabel}부터 앞으로 모두에 적용할까요?`;
  let memoOption: { label: string } | null = null;
  if (diff.memo) {
    const raw = (occurrence.memo ?? '').trim();
    const preview = raw.length > 36 ? raw.slice(0, 36) + '…' : raw;
    memoOption = { label: preview ? `메모 "${preview}"도 함께` : '메모 비우기도 함께' };
  }
  return { message, hasNonMemo: parts.length > 0, memoOption };
}

/**
 * Preview occurrence menu order (REPEAT-EDIT-v1.1 & mockup ②):
 * 이번은 안 함 · 옮기기 (이번만 · 일반 할 일로 떼어 냄) · 앞으로 모두에 적용 (conditional) · 반복 자세히 · 진행률 · 반복 그만두기 · 반복 지우기.
 * "제목 고치기" and "시간 바꾸기" are intentionally omitted because the line handles them directly.
 */
export function buildOccurrenceMenuItems(params: {
  past: boolean;
  pastRule: boolean;
  isSkipped: boolean;
  hasGoal: boolean;
  diff: ThisOnlyDiff;
}): OccurrenceMenuItem[] {
  const { past, pastRule, isSkipped, hasGoal, diff } = params;
  const items: OccurrenceMenuItem[] = [
    { key: 'skip', label: isSkipped ? '다시 하기' : '이번은 안 함' },
  ];
  if (!past) {
    items.push({ key: 'date', label: '옮기기', sub: '이번만 · 일반 할 일로 떼어 냄' });
  }
  if (!pastRule && diff.hasAny) {
    items.push({ key: 'promote', label: ONCE_PROMOTE_LABEL, sub: diff.summary, highlight: true });
  }
  if (!pastRule) {
    items.push({ key: 'detail', label: '반복 자세히', sub: '앞으로 모두 고치기' });
  }
  if (!hasGoal) {
    items.push({ key: 'progress', label: '진행률' });
  }
  if (!pastRule) {
    items.push({ key: 'stop', label: '반복 그만두기', danger: true });
    items.push({ key: 'delete', label: '반복 지우기', danger: true });
  }
  return items;
}

export function buildOccurrenceEditOp(
  repeat: Pick<TuRepeat, 'id'>,
  day: string,
  patch: OccPatch,
  occurrence?: TuOccurrence,
  expectedBase?: number,
  writeExtras = REPEAT_EXTRAS_WRITE,
): Extract<TuOp, { kind: 'occ.put' }> {
  let gatedPatch: OccPatch = writeExtras || !Object.hasOwn(patch, 'own_values')
    ? patch
    : (({ own_values: _omit, ...rest }) => rest)(patch);
  // A pre-v2 editor may still supply the old field. Only independent note commands can write it.
  if (Object.hasOwn(gatedPatch, 'rec_values')) {
    const { rec_values, ...valuePatch } = gatedPatch as OccPatch & { rec_values?: unknown };
    gatedPatch = valuePatch;
  }
  if (
    gatedPatch.title_snapshot !== undefined &&
    (!gatedPatch.title_snapshot.trim() || /[\r\n]/.test(gatedPatch.title_snapshot) || clipTuText(gatedPatch.title_snapshot, TU_TITLE_LIMIT) !== gatedPatch.title_snapshot)
  ) {
    throw new RangeError('제목은 한 줄에 2,000자까지 적을 수 있습니다.');
  }
  if (gatedPatch.memo !== undefined && gatedPatch.memo !== null && clipTuText(gatedPatch.memo, TU_MEMO_LIMIT) !== gatedPatch.memo) {
    throw new RangeError('메모는 20,000자까지 적을 수 있습니다.');
  }
  if (gatedPatch.time !== undefined && gatedPatch.time !== null && !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(gatedPatch.time)) {
    throw new RangeError('시간을 확인해 주세요.');
  }
  const op: Extract<TuOp, { kind: 'occ.put' }> = {
    id: repeat.id,
    opId: newOpId(),
    at: Date.now(),
    kind: 'occ.put',
    day,
    base: expectedBase ?? occurrence?.seq ?? 0,
    value: gatedPatch,
  };
  checkCommand([op]);
  return op;
}

/** Occurrence-scoped check/uncheck command (`occ.put` with observed `base`) for plain check repeats. */
export function buildOccurrenceCheckOp(
  repeat: Pick<TuRepeat, 'id'>,
  day: string,
  nextDone: boolean,
  today: string,
  occurrence?: TuOccurrence,
  expectedBase?: number,
): Extract<TuOp, { kind: 'occ.put' }> {
  return buildOccurrenceEditOp(
    repeat,
    day,
    {
      status: nextDone ? 'done' : 'open',
      percent: nextDone ? 100 : 0,
      done_on: nextDone ? today : null,
    },
    occurrence,
    expectedBase,
  );
}

export type PromoteField = 'title' | 'time' | 'memo';
const PROMOTE_FIELD_NAME: Record<PromoteField, string> = { title: '제목', time: '시간', memo: '메모' };
const promoteNames = (fields: readonly PromoteField[]) => {
  const names = (['title', 'time', 'memo'] as const).filter(f => fields.includes(f)).map(f => PROMOTE_FIELD_NAME[f]);
  return names.join('·') + eulReul(names.at(-1) ?? '');
};
/** 12/1 평가 L1 P2: the fields a promote really carries forward (the notice's 바로가기 sends only the field just edited;
 * the menu's confirm sends every changed one, the memo when asked). */
export function promoteFields(series: TuRepeat, occurrence: TuOccurrence,
  options: { includeMemo?: boolean; fields?: readonly PromoteField[] }): PromoteField[] {
  const diff = occurrenceThisOnlyDiff(series, occurrence);
  const allow = options.fields ? new Set(options.fields) : null;
  const out: PromoteField[] = [];
  if (diff.title && (!allow || allow.has('title'))) out.push('title');
  if (diff.time && (!allow || allow.has('time'))) out.push('time');
  if (diff.memo && (allow ? allow.has('memo') : Boolean(options.includeMemo))) out.push('memo');
  return out;
}
/** "제목을 앞으로 모두에 적용했어요" / "제목·시간을 …": names what went forward. */
export function promoteAppliedNotice(fields: readonly PromoteField[]): string {
  return fields.length ? promoteNames(fields) + ' ' + PROMOTE_APPLIED_NOTICE : PROMOTE_APPLIED_NOTICE;
}
/** The once-notice's 바로가기 names its one field: "제목을 앞으로 모두에 적용". */
export function promoteActionLabel(fields: readonly PromoteField[]): string {
  return fields.length ? promoteNames(fields) + ' ' + ONCE_PROMOTE_LABEL : ONCE_PROMOTE_LABEL;
}

export function buildPromoteSplitOp(
  series: TuRepeat,
  day: string,
  occurrence: TuOccurrence,
  options: { includeMemo?: boolean; fields?: readonly PromoteField[]; base?: number; writeExtras?: boolean },
): Extract<TuOp, { kind: 'repeat.split' }> | null {
  const fields = promoteFields(series, occurrence, options);
  const writeExtras = options.writeExtras ?? REPEAT_EXTRAS_WRITE;
  const draft: TuRepeatDraft = {
    ...getDraft(series, writeExtras),
    start_date: day,
    ends: remainingEnd(series, day),
  };
  if (fields.includes('title')) draft.title = occurrence.title_snapshot;
  if (fields.includes('time')) draft.time = shortTime(occurrence.time);
  if (fields.includes('memo')) draft.memo = normMemo(occurrence.memo);
  if (!fields.length) return null;
  return buildRepeatSplitOp(series, day, draft, options.base, writeExtras);
}

export function buildRepeatSplitOp(
  series: TuRepeat,
  cut: string,
  row: TuRepeatDraft,
  expectedBase?: number,
  writeExtras = REPEAT_EXTRAS_WRITE,
): Extract<TuOp, { kind: 'repeat.split' }> {
  const gatedRow: TuRepeatDraft = writeExtras || !Object.hasOwn(row, 'own_values')
    ? row
    : (({ own_values: _omit, ...rest }) => rest)(row);
  validateRepeatDraft(gatedRow);
  if (gatedRow.memo != null && clipTuText(gatedRow.memo, TU_MEMO_LIMIT) !== gatedRow.memo) {
    throw new RangeError('메모는 20,000자까지 적을 수 있습니다.');
  }
  if (gatedRow.start_date < cut) {
    throw new RangeError('이번부터 바꿀 때는 고른 회차 이후의 날짜를 골라 주세요.');
  }
  const op: Extract<TuOp, { kind: 'repeat.split' }> = {
    id: series.id,
    opId: newOpId(),
    at: Date.now(),
    kind: 'repeat.split',
    base: expectedBase ?? series.seq,
    day: cut,
    newId: newRepeatId(),
    row: gatedRow,
  };
  checkCommand([op]);
  markPreviewRepeatSplit(op.opId);
  return op;
}

export function buildStopSeriesOp(
  series: TuRepeat,
  day: string,
  today: string,
): Extract<TuOp, { kind: 'repeat.stop' }> {
  const op: Extract<TuOp, { kind: 'repeat.stop' }> = {
    id: series.id,
    opId: newOpId(),
    at: Date.now(),
    kind: 'repeat.stop',
    base: series.seq,
    day: day > today ? day : today,
  };
  checkCommand([op]);
  return op;
}

export function buildDeleteRepeatOp(
  series: TuRepeat,
): Extract<TuOp, { kind: 'repeat.delete' }> {
  const op: Extract<TuOp, { kind: 'repeat.delete' }> = {
    id: series.id,
    opId: newOpId(),
    at: Date.now(),
    kind: 'repeat.delete',
    base: series.seq,
    deleteBatch: newBatchId(),
  };
  checkCommand([op]);
  return op;
}

export function isStalePromoteRepeat(
  latest: TuRepeat | undefined,
  baseSeq: number,
  deviceId: string,
  day: string,
): boolean {
  if (!latest || latest.deleted_at) return true;
  if (latest.seq > baseSeq && latest.groups.change?.d !== deviceId) return true;
  if (latest.stopped_on && latest.stopped_on <= day && latest.groups.change?.d !== deviceId) return true;
  return false;
}

export function findHeldPromoteConflicts(
  held: readonly TuHeldCommand[],
  watched: ReadonlyMap<string, WatchedPromote>,
): { cmd: TuHeldCommand; watch: WatchedPromote }[] {
  const found: { cmd: TuHeldCommand; watch: WatchedPromote }[] = [];
  for (const cmd of held) {
    if (cmd.previousEpoch) continue;
    if (cmd.reason !== 'exists' && cmd.reason !== 'date' && cmd.reason !== 'missing') continue;
    for (const op of cmd.ops) {
      if (op.kind !== 'repeat.split') continue;
      const watch = watched.get(op.opId);
      if (watch) {
        found.push({ cmd, watch });
        break;
      }
    }
  }
  return found;
}

/**
 * Checks held commands for any watched `repeat.split` refused due to a stale base on another device.
 * Discards the refused split so the server's repeat stays and the occurrence's this-only values stay intact,
 * then invokes `onConflict` with the exact conflict notice payload.
 */
export async function handleHeldPromoteConflicts(
  store: Pick<TuStore, 'getHeld' | 'discardHeld' | 'readOnly'>,
  watched: Map<string, WatchedPromote>,
  onConflict: (info: { notice: string; actionLabel: string; repeatId: string; day: string }) => void,
): Promise<boolean> {
  const hits = findHeldPromoteConflicts(store.getHeld(), watched);
  if (!hits.length) return false;
  for (const { cmd, watch } of hits) {
    watched.delete(watch.opId);
    unmarkPreviewRepeatSplit(watch.opId);
    if (!store.readOnly) {
      try {
        await store.discardHeld(cmd.cmdId);
      } catch {
        // Leave it to SaveBadge if discarding fails.
      }
    }
    onConflict({
      notice: PROMOTE_CONFLICT_NOTICE,
      actionLabel: PROMOTE_CONFLICT_ACTION,
      repeatId: watch.repeatId,
      day: watch.day,
    });
  }
  return true;
}

// Module-level watch map connecting RepeatRowV4/RepeatDetail split commits to RepeatDetailHost's status subscriber.
const activePromoteWatches = new Map<string, WatchedPromote>();
const watchListeners = new Set<() => void>();

export function watchPromoteSplit(entry: WatchedPromote) {
  activePromoteWatches.set(entry.opId, entry);
  for (const fn of watchListeners) fn();
}

export function getWatchedPromoteSplits() {
  return activePromoteWatches;
}

export function subscribePromoteWatch(fn: () => void) {
  watchListeners.add(fn);
  return () => {
    watchListeners.delete(fn);
  };
}

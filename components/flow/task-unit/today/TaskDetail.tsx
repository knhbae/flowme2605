'use client';
// today-v4 preview (detail-unify 11/26): ONE unified detail component for both normal tasks and repeat tasks.
// Shared order:
//   1. Top: 체크 + 오늘 진행 기록 (on repeat: occurrence-scoped via occ.put, with "이번 회차" label)
//   2. 제목 + 목표 / 기록 종류 (on repeat: forward-scoped via repeat.split)
//   3. 언제: 날짜·시간 (+ on normal: 마감, 반복; on repeat: 반복 규칙, 끝)
//   4. 어디: 폴더, 장소 (both normal and repeat via shared EXTRA_KEYS registry)
//   5. 하위 할 일, 메모, 알림 (+ 비용 · 준비물 · 걸리는 시간 and any future EXTRA_KEYS)
//   6. Bottom: 지우기 (on repeat: 반복 그만두기 · 반복 지우기)
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import { isTuDate, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import {
  buildRepeatProgressTimeline, buildTaskProgressTimeline, DETAIL_TIMELINE_PC_LIMIT, DETAIL_TIMELINE_PHONE_LIMIT,
} from '../../../../lib/flow/task-unit/compute/progress-notes';
import {
  amountText, endedPart, ringResult, type Goal, type RecordMode, type RecordPeriod, type RecordView,
} from '../../../../lib/flow/task-unit/compute/record-kind';
import { buildUncheckTaskOp, whenLockedInDetail } from '../../../../lib/flow/task-unit/compute/task-detail';
import { doneText } from '../../../../lib/flow/task-unit/compute/today-d4';
import { newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { clipTuText, TU_MEMO_LIMIT, TU_TITLE_LIMIT } from '../../../../lib/flow/task-unit/model/limits';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuOccurrence, TuRepeat, TuRepeatDraft, TuRepeatEnd, TuRepeatRule } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuJournalEntry, TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import {
  extraKeysBySection, extraLabel, extraLimit, nextExtra, nextExtraTexts, readExtra, readExtraTexts,
  REPEAT_EXTRAS_WRITE, resolveRepeatExtras, TU_EXTRA_LIMIT, type TuExtraTextValues,
} from '../../../../lib/flow/task-unit/model/task-extra';
import { createFromLine, draftFromLine, getDraft, remainingEnd } from '../../../../lib/flow/task-unit/repeat/commands';
import { intervalSchedule, nextOccurrence, occurrencesBetween, periodStartLabel, repeatUnit, ruleLabel } from '../../../../lib/flow/task-unit/repeat/engine';
import {
  activeSeriesFor, buildDeleteRepeatOp, buildOccurrenceCheckOp, buildOccurrenceEditOp, buildRepeatSplitOp,
  buildStopSeriesOp, detailApplyNote, isPastRule, isStalePromoteRepeat, PROMOTE_APPLIED_NOTICE,
  PROMOTE_CONFLICT_ACTION, PROMOTE_CONFLICT_NOTICE, watchPromoteSplit,
} from '../../../../lib/flow/task-unit/repeat/edit-model';
import { describeOccurrence, resolveRepeatOccurrence } from '../../../../lib/flow/task-unit/repeat/projection';
import { useOptionalTaskActions } from '../actions/TaskActions';
import { DateSheet, dayLabel, whenLabel } from '../line/DateSheet';
import { MemoBox } from '../line/MemoBox';
import { returnToLine } from '../line/line-return';
import { recordTask } from '../line/TuLine';
import { TuLineList } from '../line/TuLineList';
import { RuleEditor, weekdays } from '../repeat/RuleEditor';
import s from '../repeat/RepeatEdit.module.css';
import {
  clearStagedDetailOp, createDetailAutosave, DETAIL_AUTOSAVE_MS, releaseInFlightDetailOp,
  stageDetailOp, subscribePageHideFlush, type DetailAutosave, type DetailAutosaveFlushReason,
} from './detail-autosave';
import { openOverdue, openRepeatDetail, snack, type RepeatDetailTarget } from './preview-context';
import { RecordMeta } from './RecordMeta';
import { checkOps, occurrenceRecordOp, occurrenceView, taskGoalOp, taskView } from './record/record-model';
import { GoalEditor } from './record/RecordParts';
import { OccurrenceRecordSheet, RecordSheetFor, ringTask } from './record/RecordSlots';
import v4 from './TuTodayV4.module.css';

type OccUnit = 'day' | 'week' | 'month';

type RepeatForwardSnapshot = {
  repTitle: string;
  repGoalMode: RecordMode;
  repGoal: Goal | null;
  rule: TuRepeatRule;
  start: string;
  time: string;
  ends: TuRepeatEnd;
  folderId: string | null;
  items: { id: string; title: string }[];
  memo: string;
  notifyOff: boolean;
};

const weeks = ['첫째', '둘째', '셋째', '넷째', '다섯째', '마지막'];
const frequencies = [['daily', '매일'], ['weekdays', '평일'], ['weekly', '매주'], ['monthly', '매달'], ['yearly', '매년']] as const;
const EMPTY_RECORDS: ReturnType<TuStore['getDayRecords']> = [];
const noop = () => {};

function flushStoreNow(store: TuStore) {
  const active = store as TuStore & { flush?: () => Promise<void> };
  if (typeof active.flush === 'function') void active.flush().catch(() => {});
}

function normalizedRepeatDraftKey(draft: TuRepeatDraft): string {
  const ownEntries = Object.entries(readExtraTexts(draft.own_values)).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify({
    title: draft.title,
    rule: draft.rule,
    ends: draft.ends,
    start_date: draft.start_date,
    time: draft.time ? draft.time.slice(0, 5) : null,
    folder_id: draft.folder_id ?? null,
    memo: draft.memo || null,
    notify_off: Boolean(draft.notify_off),
    checklist: draft.checklist ?? [],
    goal: draft.goal ?? null,
    own_values: ownEntries,
  });
}

function repeatDraftMatchesSeries(series: TuRepeat, draft: TuRepeatDraft, cutDay: string, writeExtras: boolean): boolean {
  const baseline: TuRepeatDraft = {
    ...getDraft(series, writeExtras),
    start_date: cutDay,
    ends: remainingEnd(series, cutDay),
  };
  return normalizedRepeatDraftKey(baseline) === normalizedRepeatDraftKey(draft);
}

function endSummary(ends: TuRepeatEnd): string {
  if (ends.kind === 'none') return '없음';
  if (ends.kind === 'until') return `${ends.date}까지`;
  return `${ends.count}번`;
}

function goalSummaryText(mode: RecordMode, goal: Goal | null): string {
  if (mode === 'check') return '체크';
  if (mode === 'pct') return '진행률 (%)';
  return goal ? `${goal.target}${goal.unit}` : '목표';
}

function goalModeFromRepeat(goal: Goal | null | undefined): RecordMode {
  if (!goal) return 'check';
  return goal.unit === '%' ? 'pct' : 'goal';
}

/** One extra value: shown as a row, edited in place; 0 ms on compositionend, debounced on plain typing, synchronously flushed on blur/Enter/pagehide/beforeunload (never mid-composition). */
function ExtraRow({
  label, value, editing, setEditing, save, getBase, readOnly, detailRow, detailLabel, onFlushStore,
  maxLength = TU_EXTRA_LIMIT, onComposingChange,
}: {
  label: string; value: string | undefined; editing: boolean;
  setEditing: (on: boolean) => void; save: (text: string, base: number, flushStore?: boolean) => void;
  getBase: () => number; readOnly: boolean;
  detailRow?: string; detailLabel?: string; onFlushStore?: () => void; maxLength?: number;
  onComposingChange?: (composing: boolean) => void;
}) {
  const baseRef = useRef(0);
  const cancelRef = useRef(false);
  const saveRef = useRef(save);
  saveRef.current = save;
  const setEditingRef = useRef(setEditing);
  setEditingRef.current = setEditing;
  const getBaseRef = useRef(getBase);
  getBaseRef.current = getBase;
  const onFlushStoreRef = useRef(onFlushStore);
  onFlushStoreRef.current = onFlushStore;
  const onComposingChangeRef = useRef(onComposingChange);
  onComposingChangeRef.current = onComposingChange;

  const autosaveRef = useRef<DetailAutosave<string> | null>(null);
  if (!autosaveRef.current) {
    autosaveRef.current = createDetailAutosave<string>({
      delayMs: DETAIL_AUTOSAVE_MS,
      save(text, meta) {
        saveRef.current(text, baseRef.current, meta.reason === 'hide');
        if (meta.reason === 'blur') setEditingRef.current(false);
      },
    });
  }
  const autosave = autosaveRef.current;

  useEffect(() => {
    if (!editing) return;
    cancelRef.current = false;
    baseRef.current = getBaseRef.current();
    const off = subscribePageHideFlush(() => {
      const flushed = autosave.flush('hide');
      if (!flushed) onFlushStoreRef.current?.();
    });
    return () => {
      off();
      onComposingChangeRef.current?.(false);
      if (cancelRef.current) autosave.cancel();
      else autosave.flush('hide');
    };
  }, [editing, autosave]);

  if (editing) {
    return (
      <label className={v4.drow + ' ' + v4.dedit} data-v4-detail-row={detailRow}>
        <span className={v4.dl} data-v4-detail-label={detailLabel}>{label}</span>
        <input autoFocus defaultValue={value ?? ''} maxLength={maxLength} aria-label={label} enterKeyHint="done"
          onFocus={() => { if (!autosave.isDirty()) baseRef.current = getBaseRef.current(); }}
          onCompositionStart={() => { onComposingChangeRef.current?.(true); autosave.onCompositionStart(); }}
          onCompositionEnd={e => { onComposingChangeRef.current?.(false); autosave.onCompositionEnd(e.currentTarget.value); }}
          onChange={e => autosave.onInput(e.target.value, Boolean((e.nativeEvent as { isComposing?: boolean }).isComposing))}
          onKeyDown={e => {
            if (isImeComposing(e, autosave.isComposing())) {
              if (e.key === 'Enter' || e.code === 'Enter') e.preventDefault();
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              cancelRef.current = true;
              onComposingChangeRef.current?.(false);
              autosave.cancel();
              setEditing(false);
            }
          }}
          onBlur={e => {
            if (cancelRef.current) { cancelRef.current = false; return; }
            autosave.onBlur(e.currentTarget.value);
            if (!autosave.isComposing()) setEditing(false);
          }} />
      </label>
    );
  }
  return (
    <button type="button" className={v4.drow} disabled={readOnly} onClick={() => setEditing(true)}
      data-v4-extra={label} data-v4-detail-row={detailRow}>
      <span className={v4.dl} data-v4-detail-label={detailLabel}>{label}</span>
      <span className={v4.dval + (value ? '' : ' ' + v4.dmute)}>{value ?? '없음'}</span>
      <span aria-hidden="true">›</span>
    </button>
  );
}

export type NormalDetailProps = {
  kind?: 'task'; store: TuStore; id: string; today: string; backLabel: string; pane?: boolean;
  /** Optional test override for PROGRESS_NOTES_WRITE (defaults to PROGRESS_NOTES_WRITE). */
  progressNotesWrite?: boolean;
};

export type RepeatDetailUnifiedProps = {
  kind: 'repeat'; store: TuStore; repeatId: string; day: string; today: string;
  backLabel?: string; pane?: boolean; close: () => void;
  onRetarget?: (next: RepeatDetailTarget) => void;
  /** Optional test override for REPEAT_EXTRAS_WRITE (defaults to REPEAT_EXTRAS_WRITE). */
  repeatExtrasWrite?: boolean;
  /** Optional test override for PROGRESS_NOTES_WRITE (defaults to PROGRESS_NOTES_WRITE). */
  progressNotesWrite?: boolean;
};

export type TaskDetailProps = NormalDetailProps | RepeatDetailUnifiedProps;

/**
 * Unified detail page (normal task & repeat task) for preview accounts.
 * pane: inside the wide screens' right column (V10-8/V10-10), where [달력 | 자세히] replaces the back button.
 */
export function TaskDetail(props: TaskDetailProps) {
  const isRepeat = props.kind === 'repeat';
  const { store, today, pane = false } = props;
  const backLabel = props.backLabel ?? '오늘';
  const taskId = isRepeat ? '' : props.id;
  const repeatId = isRepeat ? props.repeatId : '';
  const repeatDay = isRepeat ? props.day : today;
  const repeatClose = isRepeat ? props.close : noop;
  const repeatExtrasWrite = isRepeat ? (props.repeatExtrasWrite ?? REPEAT_EXTRAS_WRITE) : true;
  const repeatOnRetargetRef = useRef(isRepeat ? props.onRetarget : undefined);
  repeatOnRetargetRef.current = isRepeat ? props.onRetarget : undefined;

  // 줄 쓰기 v2.1 더 보기 (11/24 19:5x): when 자세히 opened from a line closes, the caret goes back to that line.
  useEffect(() => {
    if (!taskId) return;
    return () => returnToLine(taskId);
  }, [taskId]);

  const actions = useOptionalTaskActions();
  const subscribeRow = useCallback(
    (notify: () => void) => (!isRepeat && taskId && store.subscribeTask ? store.subscribeTask(taskId, notify) : store.subscribe(notify)),
    [store, isRepeat, taskId],
  );
  const getTaskRow = useCallback(() => (taskId ? store.getTask(taskId) : undefined), [store, taskId]);
  const getTaskRecords = useCallback(() => (taskId ? store.getDayRecords(taskId) : EMPTY_RECORDS), [store, taskId]);

  const row = useSyncExternalStore(subscribeRow, getTaskRow, getTaskRow);
  const dayRecords = useSyncExternalStore(store.subscribe, getTaskRecords, getTaskRecords);
  const tasks = useSyncExternalStore(store.subscribe, store.getTasks, store.getTasks);
  const folders = useSyncExternalStore(store.subscribe, store.getFolders, store.getFolders);
  const repeats = useSyncExternalStore(store.subscribe, store.getRepeats, store.getRepeats);
  const recordNotes = useSyncExternalStore(store.subscribe, store.getRecordNotes, store.getRecordNotes);
  const occurrences = useSyncExternalStore(store.subscribe, store.getOccurrences, store.getOccurrences);

  // Re-target open repeat detail to the new series and its first occurrence after a start-date shift.
  const [activeTarget, setActiveTarget] = useState<(RepeatDetailTarget & { sourceKey: string }) | null>(null);
  const sourceKey = `${repeatId}|${repeatDay}`;
  const liveTarget = activeTarget && activeTarget.sourceKey === sourceKey ? activeTarget : null;
  const targetRepeatId = isRepeat ? (liveTarget?.repeatId ?? repeatId) : '';
  const targetRepeatDay = isRepeat ? (liveTarget?.day ?? repeatDay) : today;
  const rawTargetRepeat = isRepeat ? repeats.find(r => r.id === targetRepeatId) : undefined;
  const useRetarget = Boolean(isRepeat && liveTarget && rawTargetRepeat && !rawTargetRepeat.deleted_at);

  // Resolve repeat series & occurrence owner (when isRepeat).
  const baseRepeat = isRepeat ? (useRetarget ? rawTargetRepeat : repeats.find(r => r.id === repeatId)) : undefined;
  const resolvedRepeatDay = isRepeat ? (useRetarget ? targetRepeatDay : repeatDay) : today;
  const series = useMemo(
    () => (baseRepeat ? activeSeriesFor(baseRepeat, repeats, occurrences, resolvedRepeatDay) : undefined),
    [baseRepeat, repeats, occurrences, resolvedRepeatDay],
  );
  const effectiveDay = series && resolvedRepeatDay < series.start_date ? series.start_date : resolvedRepeatDay;
  const effectiveDayRef = useRef(effectiveDay);
  effectiveDayRef.current = effectiveDay;
  const pastRule = series ? isPastRule(series, effectiveDay) : true;
  const occResolution = useMemo(() => {
    if (!series) return null;
    const owned = resolveRepeatOccurrence(repeats, occurrences, series, effectiveDay, today);
    const occOwner = owned.repeat;
    const occurrence = owned.occurrence;
    const view = describeOccurrence(intervalSchedule(occOwner, occurrences), effectiveDay, occurrence, today);
    const unit: OccUnit = view.unit === 'week' || view.unit === 'month' ? view.unit : 'day';
    return { occOwner, occurrence, view, unit };
  }, [series, repeats, occurrences, effectiveDay, today]);

  // Snapshot initial repeat series seq when opened; after our own split confirms on the server,
  // advance baseSeq to the new series' confirmed seq so consecutive saves never send base=0.
  const openedRef = useRef<{ seriesId: string; baseSeq: number; awaitingConfirm: boolean } | null>(null);
  if (isRepeat && !openedRef.current && series) {
    openedRef.current = { seriesId: series.id, baseSeq: series.seq, awaitingConfirm: series.seq === 0 };
  }
  const syncConfirmedBase = () => {
    const opened = openedRef.current;
    if (!opened || !opened.awaitingConfirm) return;
    const cur = store.getRepeats().find(r => r.id === opened.seriesId);
    if (cur && cur.seq > 0 && cur.groups.change?.d === store.deviceId) {
      openedRef.current = { seriesId: opened.seriesId, baseSeq: cur.seq, awaitingConfirm: false };
    }
  };
  if (isRepeat) syncConfirmedBase();
  const initialDraft = useMemo(
    () => (series ? { ...getDraft(series, true), start_date: effectiveDay, ends: remainingEnd(series, effectiveDay) } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series?.id],
  );

  // Shared UI states
  const [menu, setMenu] = useState(false);
  const [dueOpen, setDueOpen] = useState(false);
  const [repeatDraft, setRepeatDraft] = useState<TuRepeatDraft | null>(null);
  const [editingExtra, setEditingExtra] = useState<string | null>(null);
  const [recordSheetOpen, setRecordSheetOpen] = useState(false);
  const [pinnedRepeatRecord, setPinnedRepeatRecord] = useState<{
    repeat: TuRepeat;
    day: string;
    occurrence: TuOccurrence | undefined;
    unit: OccUnit;
  } | null>(null);
  const closeRecordSheet = () => {
    setRecordSheetOpen(false);
    setPinnedRepeatRecord(null);
  };
  const [expandedTimelineKey, setExpandedTimelineKey] = useState<string | null>(null);
  const [taskGoalDraftMode, setTaskGoalDraftMode] = useState<RecordMode | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Normal task title inline state (0 ms on compositionend, debounced on plain typing, synchronously flushed on blur/Enter/pagehide/beforeunload with edit-start base)
  const [taskTitleDraft, setTaskTitleDraft] = useState(row?.title ?? '');
  const taskTitleEditingRef = useRef(false);
  const taskTitleBaseRef = useRef(row?.seq ?? 0);
  const pendingTitleJournalRef = useRef<TuJournalEntry | null>(null);
  const commitTaskTitleRef = useRef<(raw: string, reason: DetailAutosaveFlushReason) => Promise<void>>(async () => {});
  const taskTitleAutosaveRef = useRef<DetailAutosave<string> | null>(null);
  if (!taskTitleAutosaveRef.current) {
    taskTitleAutosaveRef.current = createDetailAutosave<string>({
      delayMs: DETAIL_AUTOSAVE_MS,
      save(raw, meta) {
        void commitTaskTitleRef.current(raw, meta.reason);
      },
    });
  }
  const taskTitleAutosave = taskTitleAutosaveRef.current;

  useEffect(() => {
    if (!isRepeat && !taskTitleEditingRef.current && row) setTaskTitleDraft(row.title);
  }, [isRepeat, row?.title, row]);

  useEffect(() => {
    if (isRepeat) return;
    const off = subscribePageHideFlush(() => {
      const flushed = taskTitleAutosave.flush('hide');
      if (!flushed) flushStoreNow(store);
    });
    return () => {
      off();
      taskTitleAutosave.flush('hide');
    };
  }, [isRepeat, taskId, store, taskTitleAutosave]);

  // Repeat forward draft states (committed together via repeat.split with base; text fields debounced & flushed on pagehide)
  const [repTitle, setRepTitle] = useState(initialDraft?.title ?? '');
  const [repGoalMode, setRepGoalMode] = useState<RecordMode>(() => goalModeFromRepeat(initialDraft?.goal));
  const [repGoal, setRepGoal] = useState<Goal | null>(() => (initialDraft?.goal ? { ...initialDraft.goal } : null));
  const [rule, setRule] = useState<TuRepeatRule>(initialDraft?.rule ?? { freq: 'daily' });
  const [start, setStart] = useState(initialDraft?.start_date ?? effectiveDay);
  const [time, setTime] = useState(initialDraft?.time?.slice(0, 5) ?? '');
  const [ends, setEnds] = useState<TuRepeatEnd>(initialDraft?.ends ?? { kind: 'none' });
  const [folderId, setFolderId] = useState<string | null>(initialDraft?.folder_id ?? null);
  const [items, setItems] = useState<{ id: string; title: string }[]>(initialDraft?.checklist ?? []);
  const [memo, setMemo] = useState(initialDraft?.memo ?? '');
  const [notifyOff, setNotifyOff] = useState(initialDraft?.notify_off ?? false);
  const [repExtras, setRepExtras] = useState<TuExtraTextValues>(() =>
    resolveRepeatExtras(initialDraft),
  );
  const repExtrasRef = useRef<TuExtraTextValues>(repExtras);
  repExtrasRef.current = repExtras;
  const extraComposingRef = useRef(false);
  const detailComposingRef = useRef(false);
  const [openSec, setOpenSec] = useState<'when' | 'rule' | 'ends' | 'folder' | null>(null);
  const [confirmDanger, setConfirmDanger] = useState<'stop' | 'delete' | null>(null);

  const repeatDraftRef = useRef<RepeatForwardSnapshot>({
    repTitle, repGoalMode, repGoal, rule, start, time, ends, folderId, items, memo, notifyOff,
  });
  repeatDraftRef.current = {
    repTitle, repGoalMode, repGoal, rule, start, time, ends, folderId, items, memo, notifyOff,
  };
  const savingRepeatPromiseRef = useRef<Promise<void> | null>(null);
  const repeatResaveRef = useRef<{ flushStore: boolean } | null>(null);
  const autoSavedSigRef = useRef<string | null>(null);
  const commitRepeatAutoRef = useRef<(reason: DetailAutosaveFlushReason) => Promise<void>>(async () => {});
  const repeatAutosaveRef = useRef<DetailAutosave<string> | null>(null);
  if (!repeatAutosaveRef.current) {
    repeatAutosaveRef.current = createDetailAutosave<string>({
      delayMs: DETAIL_AUTOSAVE_MS,
      save(_v, meta) {
        void commitRepeatAutoRef.current(meta.reason);
      },
    });
  }
  const repeatAutosave = repeatAutosaveRef.current;

  useEffect(() => {
    if (!isRepeat) return;
    const off = subscribePageHideFlush(() => {
      const flushed = repeatAutosave.flush('hide');
      if (!flushed) flushStoreNow(store);
    });
    return () => {
      off();
      repeatAutosave.flush('hide');
    };
  }, [isRepeat, repeatId, repeatDay, store, repeatAutosave]);

  useEffect(() => {
    if (!isRepeat) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || busy) return;
      if (isImeComposing(e, repeatAutosave.isComposing() || extraComposingRef.current || detailComposingRef.current)) return;
      if (recordSheetOpen || (typeof document !== 'undefined' && document.querySelector('[data-record-sheet]'))) return;
      if (confirmDanger) setConfirmDanger(null);
      else if (!pane) repeatClose();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [isRepeat, busy, confirmDanger, pane, repeatClose, repeatAutosave, recordSheetOpen]);

  const liveFolders = useMemo(() => folders.filter(f => !f.deleted_at).sort(compareOrder), [folders]);

  const cls = v4.detail + (pane ? ' ' + v4.dpane : '');
  const back = pane ? null : (
    <button type="button" className={v4.dback} disabled={isRepeat && busy}
      onClick={() => (isRepeat ? repeatClose() : actions?.closeDetail())}>‹ {backLabel}</button>
  );

  if (!isRepeat && (!row || row.deleted_at)) {
    return (
      <section className={cls} aria-label="자세히" data-v4-detail-page="">
        <header className={v4.dhead}>{back}</header>
        <p className={v4.dnone}>이 할 일은 지워졌습니다.</p>
      </section>
    );
  }
  if (isRepeat && (!series || series.deleted_at || !occResolution)) {
    return (
      <section className={cls} aria-label="반복 자세히" data-v4-detail-page="" data-v4-repeat-detail="">
        <header className={v4.dhead}>{back}</header>
        <p className={v4.dnone}>이 반복은 지워졌습니다.</p>
      </section>
    );
  }

  // ---------- Normal-task derived values ----------
  const taskRow = !isRepeat ? row! : null;
  const place = taskRow ? { do_unit: taskRow.do_unit, do_date: taskRow.do_date, folder_id: taskRow.folder_id, parent_id: taskRow.parent_id } : null;
  const children = taskRow
    ? tasks.filter(t => t.parent_id === taskId && !t.deleted_at).sort((a, b) => (a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : 0))
    : [];
  const root = taskRow ? !taskRow.parent_id : true;
  const timed = taskRow ? !!taskRow.do_time && root : repeatUnit(rule) === 'day' && !!time;
  const taskFolder = taskRow ? folders.find(f => f.id === taskRow.folder_id && !f.deleted_at) : null;
  const extra: TuExtraTextValues = isRepeat ? repExtras : (taskRow ? readExtraTexts(taskRow.own_values) : {});
  const whereExtras = extraKeysBySection('where');
  const moreExtras = extraKeysBySection('more');
  const shownExtra = moreExtras.filter(k => extra[k] || editingExtra === k);
  const chipExtra = moreExtras.filter(k => !shownExtra.includes(k));
  const normalRecordView: RecordView | null = taskRow ? taskView(taskRow, dayRecords, today) : null;

  // ---------- Repeat derived values ----------
  const occOwner = occResolution?.occOwner ?? null;
  const occurrence = occResolution?.occurrence;
  const occDesc = occResolution?.view ?? null;
  const occUnit: OccUnit = occResolution?.unit ?? 'day';
  const occRecordView: RecordView | null = occOwner ? occurrenceView(occOwner, occurrence, occUnit) : null;
  const occDone = occDesc?.status === 'done';
  const occDisabled = store.readOnly || busy || Boolean(series?.deleted_at) || (!occurrence && pastRule);
  const repeatDisabled = store.readOnly || busy || pastRule;
  const currentDay = isTuDate(start) ? start : effectiveDay;
  const monthMode = rule.period_only ? 'period' : rule.nth ? 'nth' : 'day';
  const selectedFolder = folderId ? liveFolders.find(f => f.id === folderId) : null;
  const repeatRecordPeriod: RecordPeriod = repeatUnit(rule) === 'week' ? 'week' : repeatUnit(rule) === 'day' ? 'day' : 'task';
  const ownerChecklistIds = new Set(occOwner?.checklist.map(i => i.id) ?? []);
  const occDoneIds = occDesc?.doneIds ?? [];
  const doneChecklistCount = items.filter(i => occDoneIds.includes(i.id)).length;

  const activeRecordView: RecordView = (isRepeat ? occRecordView : normalRecordView)!;
  const activeGoalMode: RecordMode = isRepeat ? repGoalMode : (taskGoalDraftMode ?? normalRecordView!.mode);
  const activeGoal: Goal | null = isRepeat
    ? (repGoalMode === 'goal' ? repGoal : repGoalMode === 'pct' ? { target: 100, unit: '%' } : null)
    : normalRecordView!.goal;

  // ---------- Normal task save helpers ----------
  const taskPlaceOf = (t: TuTask): TuPlace => ({
    do_unit: t.do_unit,
    do_date: t.do_date,
    do_time: t.do_time,
    due_date: t.due_date,
    folder_id: t.folder_id,
    parent_id: t.parent_id,
    sort_key: t.sort_key,
  });

  const stageTaskTitleJournal = (raw: string): TuJournalEntry | null => {
    const now = store.getTask(taskId);
    if (!now || store.readOnly) return null;
    const cleaned = clipTuText(raw.replace(/[\r\n]+/g, ' ').trim(), TU_TITLE_LIMIT);
    if (!cleaned || cleaned === now.title) return null;
    const prev = pendingTitleJournalRef.current;
    const entry: TuJournalEntry = prev && prev.text === cleaned && prev.base === taskTitleBaseRef.current
      ? prev
      : { text: cleaned, caret: cleaned.length, base: taskTitleBaseRef.current, at: Date.now(), place: taskPlaceOf(now) };
    pendingTitleJournalRef.current = entry;
    if (typeof store.noteInput === 'function') store.noteInput(taskId, entry, false);
    return entry;
  };

  const saveTaskOp = (op: TuOp, flushStore = false, durable = false) => {
    if (durable) stageDetailOp(store, op);
    const p = store.commitOps([op]);
    if (flushStore) flushStoreNow(store);
    void p
      .then(() => {
        if (durable) clearStagedDetailOp(store, op.opId);
        if (flushStore) flushStoreNow(store);
      })
      .catch(() => {
        if (durable) {
          const unloading = flushStore || (typeof document !== 'undefined' && document.visibilityState === 'hidden');
          if (unloading) releaseInFlightDetailOp(store, op.opId);
          else clearStagedDetailOp(store, op.opId);
        }
        setError('저장하지 못했습니다. 다시 시도해 주세요.');
      });
  };

  const setDue = (due_date: string | null) => {
    const now = store.getTask(taskId);
    if (!now || store.readOnly) return;
    saveTaskOp({ kind: 'task.set', group: 'due', id: taskId, opId: newOpId(), at: Date.now(), base: now.seq, value: { due_date } });
  };

  const setExtra = (key: string, text: string, base?: number, flushStore = false) => {
    const now = store.getTask(taskId);
    if (!now || store.readOnly) return;
    const next = nextExtra(now.own_values, key, text);
    if (JSON.stringify(next) === JSON.stringify(Object.keys(readExtra(now.own_values)).length ? readExtra(now.own_values) : null)) return;
    saveTaskOp(
      { kind: 'task.set', group: 'extra', id: taskId, opId: newOpId(), at: Date.now(), base: base ?? now.seq, value: { own_values: next } },
      flushStore,
      true,
    );
  };

  const setRepeatExtra = (key: string, text: string, flushStore = false) => {
    if (repeatDisabled || !repeatExtrasWrite) return;
    const next = nextExtraTexts(repExtrasRef.current, key, text);
    if (JSON.stringify(next) === JSON.stringify(repExtrasRef.current)) {
      if (flushStore) flushStoreNow(store);
      return;
    }
    repExtrasRef.current = next;
    setRepExtras(next);
    void commitRepeatForward({ closeAfter: false, silentValidation: true, flushStore });
  };

  const setNotify = (notify_off: boolean) => {
    const now = store.getTask(taskId);
    if (!now || store.readOnly) return;
    saveTaskOp({ kind: 'task.set', group: 'notify', id: taskId, opId: newOpId(), at: Date.now(), base: now.seq, value: { notify_off } });
  };

  const commitTaskTitle = async (raw: string, reason: DetailAutosaveFlushReason = 'blur') => {
    const now = store.getTask(taskId);
    if (!now || store.readOnly) return;
    const cleaned = clipTuText(raw.replace(/[\r\n]+/g, ' ').trim(), TU_TITLE_LIMIT);
    if (!cleaned) {
      pendingTitleJournalRef.current = null;
      if (reason === 'blur') setTaskTitleDraft(now.title);
      return;
    }
    if (cleaned === now.title) {
      pendingTitleJournalRef.current = null;
      if (reason === 'blur') setTaskTitleDraft(now.title);
      return;
    }
    setError('');
    const journalEntry = stageTaskTitleJournal(cleaned);
    pendingTitleJournalRef.current = null;

    // Non-blur saves (compositionend 0 ms, debounce, pagehide/visibilitychange/beforeunload) go through the same
    // synchronous LineJournal + endEdit durable path that MemoBox uses.
    if (reason !== 'blur' && journalEntry && typeof store.noteInput === 'function' && typeof store.endEdit === 'function') {
      store.endEdit(taskId);
      if (reason === 'hide') flushStoreNow(store);
      return;
    }

    const op: TuOp = {
      kind: 'task.set', group: 'title', id: taskId, opId: newOpId(), at: journalEntry?.at ?? Date.now(),
      base: taskTitleBaseRef.current, value: { title: cleaned },
    };
    const stagedLocally = !journalEntry || typeof store.noteInput !== 'function';
    if (stagedLocally) stageDetailOp(store, op);
    try {
      const commitPromise = journalEntry && typeof store.noteInput === 'function'
        ? store.commitOps([op], { id: taskId, entry: journalEntry })
        : store.commitOps([op]);
      if (reason === 'hide') flushStoreNow(store);
      await commitPromise;
      if (stagedLocally) clearStagedDetailOp(store, op.opId);
      if (reason === 'hide') flushStoreNow(store);
      if (reason === 'blur') {
        taskTitleEditingRef.current = false;
        setTaskTitleDraft(cleaned);
        snack({ text: '제목을 바꿨어요', undo: { firstOpId: op.opId } });
      }
    } catch {
      if (stagedLocally) {
        const unloading = reason === 'hide' || (typeof document !== 'undefined' && document.visibilityState === 'hidden');
        if (unloading) releaseInFlightDetailOp(store, op.opId);
        else clearStagedDetailOp(store, op.opId);
      }
      setError('저장하지 못했습니다. 다시 시도해 주세요.');
    }
  };
  commitTaskTitleRef.current = commitTaskTitle;

  const toggleNormalDone = async () => {
    const now = store.getTask(taskId);
    if (!now || store.readOnly) return;
    setError('');
    if (recordTask(now)) {
      try { await ringTask(store, taskId); }
      catch { setError('저장하지 못했습니다. 다시 시도해 주세요.'); }
      return;
    }
    const isCurrentlyDone = now.status === 'done';
    try {
      const op: TuOp = isCurrentlyDone
        ? buildUncheckTaskOp(now)
        : { kind: 'task.set', group: 'done', id: taskId, opId: newOpId(), at: Date.now(), base: now.seq, value: { status: 'done', percent: 100, done_on: today } };
      const ops = checkCommand([op]);
      await store.commitOps(ops);
      snack({
        text: doneText(now.title.trim() || '할 일', !isCurrentlyDone),
        undo: { firstOpId: ops[0].opId },
        redoDone: !isCurrentlyDone ? taskId : undefined,
      });
    } catch {
      setError('저장하지 못했습니다. 다시 시도해 주세요.');
    }
  };

  const changeTaskGoal = (nextMode: RecordMode, goal: Goal | null) => {
    const now = store.getTask(taskId);
    if (!now || store.readOnly || !normalRecordView) return;
    if (nextMode === 'goal' && !goal) { setTaskGoalDraftMode('goal'); return; }
    setTaskGoalDraftMode(null);
    if (nextMode === normalRecordView.mode && JSON.stringify(goal) === JSON.stringify(nextMode === 'pct' ? { target: 100, unit: '%' } : normalRecordView.goal)) return;
    const ops = [taskGoalOp(now, goal), ...checkOps(now, nextMode)];
    void store.commitOps(ops).then(
      () => snack({
        text: nextMode === 'check' ? '체크로 바꿨어요' : nextMode === 'pct' ? '진행률로 바꿨어요' : '목표를 ' + goal!.target + goal!.unit + '로 했어요',
        undo: { firstOpId: ops[0].opId },
      }),
      () => setError('저장하지 못했습니다. 다시 시도해 주세요.'),
    );
  };

  const openConvertToRepeat = () => {
    if (!taskRow || !place) return;
    try {
      setRepeatDraft(draftFromLine(store, taskId, taskRow.title, {
        ...place, do_time: taskRow.do_time, due_date: taskRow.due_date, sort_key: taskRow.sort_key,
      }));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : '반복을 열 수 없습니다.');
    }
  };

  // ---------- Repeat occurrence-scoped handlers (occ.put with base) ----------
  const toggleRepeatDone = async () => {
    if (!occOwner || !occRecordView || !occDesc || occDisabled) return;
    setError('');
    setBusy(true);
    try {
      if (occRecordView.mode !== 'check') {
        const result = ringResult(occRecordView);
        const op = occurrenceRecordOp(occOwner, occurrence, effectiveDay, occRecordView, { kind: 'set', result }, today);
        if (op) {
          await store.commitOps([op]);
          snack({ text: result.notice ?? doneText(occDesc.title, result.done), undo: { firstOpId: op.opId } });
        }
      } else {
        const nextDone = occDesc.status !== 'done';
        const op = buildOccurrenceCheckOp(occOwner, effectiveDay, nextDone, today, occurrence);
        await store.commitOps([op]);
        snack({ text: doneText(occDesc.title, nextDone), undo: { firstOpId: op.opId } });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  };

  const toggleRepeatChecklistItem = async (itemId: string, done: boolean) => {
    if (!occOwner || occDisabled || !ownerChecklistIds.has(itemId)) return;
    setError('');
    try {
      const op = buildOccurrenceEditOp(occOwner, effectiveDay, { item: { id: itemId, done }, ...(done ? { done_on: today } : {}) }, occurrence);
      await store.commitOps([op]);
      snack({ text: done ? '이번 회차 하위 할 일을 끝냈어요' : '이번 회차 하위 할 일 완료를 풀었어요', undo: { firstOpId: op.opId } });
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장하지 못했습니다. 다시 시도해 주세요.');
    }
  };

  // ---------- Repeat forward-scoped handlers (repeat.split / repeat.stop / repeat.delete with base) ----------
  function pickFrequency(freq: TuRepeatRule['freq']) {
    const n = Number(currentDay.slice(8));
    setRule(
      freq === 'weekly' ? { freq, weekdays: [weekday(currentDay)] }
        : freq === 'monthly' ? { freq, month_day: n }
          : freq === 'yearly' ? { freq, month: Number(currentDay.slice(5, 7)), month_day: n }
            : { freq },
    );
  }

  function toggleWeekday(d: number) {
    const selected = new Set(rule.weekdays ?? []);
    if (selected.has(d)) selected.delete(d); else selected.add(d);
    setRule(selected.size ? { freq: 'weekly', weekdays: [...selected].sort((a, b) => a - b) } : { freq: 'weekly', period_only: true });
  }

  function changeRepeatGoal(nextMode: RecordMode, goal: Goal | null) {
    setRepGoalMode(nextMode);
    if (nextMode === 'check') setRepGoal(null);
    else if (nextMode === 'pct') setRepGoal({ target: 100, unit: '%' });
    else setRepGoal(goal);
  }

  async function commitRepeatForward(opts: { closeAfter: boolean; silentValidation: boolean; flushStore: boolean }) {
    const { closeAfter, silentValidation, flushStore } = opts;
    if (store.readOnly || pastRule || !series) return;
    if (closeAfter && busy) return;

    if (savingRepeatPromiseRef.current) {
      if (!closeAfter) {
        repeatResaveRef.current = { flushStore: Boolean(repeatResaveRef.current?.flushStore || flushStore) };
        return;
      }
      await savingRepeatPromiseRef.current;
    }

    const snap = repeatDraftRef.current;
    const cleanTitle = snap.repTitle.replace(/[\r\n]+/g, ' ').trim();
    if (!cleanTitle) { if (!silentValidation) setError('제목을 적어 주세요.'); return; }
    if (clipTuText(cleanTitle, TU_TITLE_LIMIT) !== cleanTitle) {
      if (!silentValidation) setError('제목은 한 줄에 2,000자까지 적을 수 있습니다.');
      return;
    }
    if (snap.repGoalMode === 'goal' && !snap.repGoal) {
      if (!silentValidation) setError('목표 숫자와 단위를 적어 주세요.');
      return;
    }
    if (!isTuDate(snap.start) || snap.start < effectiveDayRef.current) {
      if (!silentValidation) setError('시작할 날짜를 확인해 주세요.');
      return;
    }
    if (snap.ends.kind === 'until' && (!isTuDate(snap.ends.date) || snap.ends.date < snap.start)) {
      if (!silentValidation) setError('마지막 날은 시작하는 날부터 고를 수 있습니다.');
      return;
    }
    if (snap.ends.kind === 'count' && (!Number.isSafeInteger(snap.ends.count) || snap.ends.count < 1)) {
      if (!silentValidation) setError('반복 횟수를 확인해 주세요.');
      return;
    }
    const cleanMemo = snap.memo.replace(/\u0000/g, '') || null;
    if (cleanMemo && clipTuText(cleanMemo, TU_MEMO_LIMIT) !== cleanMemo) {
      if (!silentValidation) setError('메모는 20,000자까지 적을 수 있습니다.');
      return;
    }

    let closed = false;
    if (closeAfter) {
      setBusy(true);
      setError('');
    }
    const runState = { finished: false };
    let run!: Promise<void>;
    run = (async () => {
      let stagedOpId: string | null = null;
      try {
        syncConfirmedBase();
        let opened = openedRef.current ?? { seriesId: series.id, baseSeq: series.seq, awaitingConfirm: series.seq === 0 };
        let latest = store.getRepeats().find(r => r.id === opened.seriesId);
        if (opened.awaitingConfirm && latest && latest.seq === 0 && !flushStore) {
          const active = store as TuStore & { flush?: () => Promise<void> };
          if (typeof active.flush === 'function') {
            try { await active.flush(); } catch { /* stay resilient while offline */ }
          }
          syncConfirmedBase();
          opened = openedRef.current ?? opened;
          latest = store.getRepeats().find(r => r.id === opened.seriesId);
        }
        const curEffectiveDay = effectiveDayRef.current;
        if (isStalePromoteRepeat(latest, opened.baseSeq, store.deviceId, curEffectiveDay)) {
          if (closeAfter) {
            closed = true;
            repeatClose();
          }
          snack({
            text: PROMOTE_CONFLICT_NOTICE,
            duration: 7000,
            action: { label: PROMOTE_CONFLICT_ACTION, run: () => openRepeatDetail({ repeatId: series.id, day: curEffectiveDay }) },
          });
          return;
        }
        const targetSeries = latest!;
        const effectiveBase = opened.baseSeq > 0
          ? opened.baseSeq
          : (targetSeries.seq > 0 && targetSeries.groups.change?.d === store.deviceId ? targetSeries.seq : opened.baseSeq);
        if (effectiveBase > 0 && opened.awaitingConfirm) {
          openedRef.current = { seriesId: targetSeries.id, baseSeq: effectiveBase, awaitingConfirm: false };
        }

        const resolvedGoal: Goal | null =
          snap.repGoalMode === 'pct' ? { target: 100, unit: '%' } : snap.repGoalMode === 'goal' ? snap.repGoal : null;
        const cleanExtras = repeatExtrasWrite ? readExtraTexts(repExtrasRef.current) : {};
        const hadTemplateExtras = repeatExtrasWrite && Object.keys(readExtraTexts(targetSeries.own_values)).length > 0;

        const nextDraft: TuRepeatDraft = {
          title: cleanTitle,
          rule: snap.rule,
          ends: snap.ends,
          start_date: snap.start,
          time: repeatUnit(snap.rule) === 'day' ? snap.time || null : null,
          folder_id: snap.folderId,
          memo: cleanMemo,
          notify_off: snap.notifyOff,
          checklist: snap.items.map(item => ({ ...item, title: item.title.replace(/[\r\n]+/g, ' ').trim() })).filter(item => item.title),
          ...(resolvedGoal ? { goal: resolvedGoal } : {}),
          ...(repeatExtrasWrite && (Object.keys(cleanExtras).length || hadTemplateExtras) ? { own_values: cleanExtras } : {}),
        };

        const sig = normalizedRepeatDraftKey(nextDraft);
        const liveOccs = store.getOccurrences();
        const targetSchedule = intervalSchedule(targetSeries, liveOccs);
        const cutDay = curEffectiveDay >= targetSeries.start_date && occurrencesBetween(targetSchedule, curEffectiveDay, curEffectiveDay).length > 0
          ? curEffectiveDay
          : (nextOccurrence(targetSchedule, targetSeries.start_date) ?? targetSeries.start_date);
        if (nextDraft.start_date < cutDay) {
          if (!silentValidation) setError('시작할 날짜를 확인해 주세요.');
          return;
        }

        if (!closeAfter && repeatDraftMatchesSeries(targetSeries, nextDraft, cutDay, repeatExtrasWrite)) return;
        if (closeAfter && autoSavedSigRef.current !== null && autoSavedSigRef.current === sig) {
          closed = true;
          repeatClose();
          return;
        }

        const op = buildRepeatSplitOp(targetSeries, cutDay, nextDraft, effectiveBase, repeatExtrasWrite);
        const watch = { opId: op.opId, repeatId: targetSeries.id, day: cutDay };
        stageDetailOp(store, op, watch);
        stagedOpId = op.opId;
        watchPromoteSplit(watch);
        const commitPromise = store.commitOps([op]);
        if (flushStore) flushStoreNow(store);
        await commitPromise;
        clearStagedDetailOp(store, op.opId);
        stagedOpId = null;
        if (flushStore) flushStoreNow(store);
        const created = store.getRepeats().find(r => r.id === op.newId);
        const confirmedSeq = created && created.seq > 0 && created.groups.change?.d === store.deviceId ? created.seq : 0;
        openedRef.current = { seriesId: op.newId, baseSeq: confirmedSeq, awaitingConfirm: confirmedSeq === 0 };
        autoSavedSigRef.current = sig;
        if (!closeAfter) {
          const nextSchedule = created
            ? intervalSchedule(created, store.getOccurrences())
            : { rule: nextDraft.rule, start_date: nextDraft.start_date, ends: nextDraft.ends, stopped_on: null, deleted_at: null };
          const movedOffCurrentDay = nextDraft.start_date > curEffectiveDay
            || occurrencesBetween(nextSchedule, curEffectiveDay, curEffectiveDay).length === 0;
          if (movedOffCurrentDay) {
            const firstOccDay = nextOccurrence(nextSchedule, nextDraft.start_date) ?? nextDraft.start_date;
            effectiveDayRef.current = firstOccDay;
            setActiveTarget({ sourceKey, repeatId: op.newId, day: firstOccDay });
            if (firstOccDay !== snap.start) {
              setStart(firstOccDay);
              repeatDraftRef.current.start = firstOccDay;
            }
            repeatOnRetargetRef.current?.({ repeatId: op.newId, day: firstOccDay });
          }
        } else {
          closed = true;
          repeatClose();
          snack({ text: PROMOTE_APPLIED_NOTICE, undo: { firstOpId: op.opId } });
        }
      } catch (err) {
        if (stagedOpId) {
          const unloading = flushStore || (typeof document !== 'undefined' && document.visibilityState === 'hidden');
          if (unloading) releaseInFlightDetailOp(store, stagedOpId);
          else clearStagedDetailOp(store, stagedOpId);
        }
        if (!silentValidation) setError(err instanceof Error ? err.message : '반복을 저장하지 못했습니다.');
      } finally {
        runState.finished = true;
        if (closeAfter && !closed) setBusy(false);
        if (savingRepeatPromiseRef.current === run) savingRepeatPromiseRef.current = null;
        if (repeatResaveRef.current && !closed && !repeatAutosave.isComposing() && !extraComposingRef.current) {
          const next = repeatResaveRef.current;
          repeatResaveRef.current = null;
          void commitRepeatForward({ closeAfter: false, silentValidation: true, flushStore: next.flushStore });
        }
      }
    })();
    if (!runState.finished) savingRepeatPromiseRef.current = run;
    await run;
  }
  commitRepeatAutoRef.current = (reason: DetailAutosaveFlushReason) =>
    commitRepeatForward({ closeAfter: false, silentValidation: true, flushStore: reason === 'hide' });

  async function saveRepeat(e?: FormEvent) {
    e?.preventDefault();
    if (repeatAutosave.isComposing() || extraComposingRef.current || detailComposingRef.current) return;
    repeatAutosave.cancel();
    await commitRepeatForward({ closeAfter: true, silentValidation: false, flushStore: false });
  }

  async function runRepeatDanger(kind: 'stop' | 'delete') {
    if (store.readOnly || busy || !series) return;
    repeatAutosave.cancel();
    setBusy(true);
    setError('');
    try {
      const op = kind === 'stop' ? buildStopSeriesOp(series, effectiveDay, today) : buildDeleteRepeatOp(series);
      await store.commitOps([op]);
      repeatClose();
      snack({ text: kind === 'stop' ? '반복을 그만두었어요' : '반복을 지웠어요', undo: { firstOpId: op.opId } });
    } catch (err) {
      setError(err instanceof Error ? err.message : '변경을 저장하지 못했습니다.');
      setBusy(false);
    }
  }

  // ---------- Shared status / record display text ----------
  const checkStatusText = isRepeat
    ? occDesc!.status === 'done' ? `끝냄${occurrence?.done_on ? ' · ' + dayLabel(occurrence.done_on) : ''}`
      : occDesc!.status === 'skipped' ? '이번은 안 함' : occDesc!.status === 'missed' ? '하지 않음' : '남음'
    : taskRow!.status === 'done' ? `끝냄${taskRow!.done_on ? ' · ' + dayLabel(taskRow!.done_on) : ''}`
      : taskRow!.status === 'skipped' ? '안 함' : '남음';
  const checkStatusMuted = isRepeat ? occDesc!.status !== 'done' : taskRow!.status !== 'done';

  const todayRecordText = activeRecordView.mode !== 'check'
    ? amountText(activeRecordView) + (activeRecordView.done ? (endedPart(activeRecordView) ? ' · 여기까지' : ' · 끝냄') : '')
    : isRepeat && occurrence && occurrence.percent > 0 && occurrence.percent < 100 ? `${occurrence.percent}%` : '체크로 기록 중';
  const todayRecordMuted = activeRecordView.mode === 'check' && !(isRepeat && occurrence && occurrence.percent > 0 && occurrence.percent < 100);
  const repeatWhenSummary = `${dayLabel(start)}${repeatUnit(rule) === 'day' && time ? ' ' + time : ''}`;
  const scopeBadge = isRepeat ? <span className={v4.dscope} data-v4-occ-scope="">이번 회차</span> : null;
  const timeline = isRepeat
    ? buildRepeatProgressTimeline(series!, repeats, occurrences, today, recordNotes)
    : buildTaskProgressTimeline(taskRow!, dayRecords, today, recordNotes);
  const timelineKey = isRepeat ? `repeat:${series!.id}` : `task:${taskId}`;
  const timelineLimit = pane ? DETAIL_TIMELINE_PC_LIMIT : DETAIL_TIMELINE_PHONE_LIMIT;
  const timelineExpanded = expandedTimelineKey === timelineKey;
  const shownTimeline = timelineExpanded ? timeline : timeline.slice(0, timelineLimit);
  const hiddenTimelineCount = Math.max(0, timeline.length - timelineLimit);

  // ---------- Unified Body (exact same 6-group order for both normal and repeat) ----------
  const body = (
    <>
      {isRepeat && <p className={s.detailNote} data-v4-repeat-detail-note="">{detailApplyNote(effectiveDay)}</p>}

      {/* 1. Top: 체크 + 오늘 진행 기록 (on repeat: 이번 회차) */}
      <div className={v4.dsec} data-v4-dsec="today">
        <div className={v4.drow + ' ' + v4.duncheck} data-v4-detail-row="check">
          <span className={v4.dl} data-v4-detail-label="체크">체크</span>
          {scopeBadge}
          <span className={v4.dval + (checkStatusMuted ? ' ' + v4.dmute : '')}>{checkStatusText}</span>
          {isRepeat ? (
            <button type="button" className={v4.duncheckBtn} data-v4-occ-check="" disabled={occDisabled}
              onClick={() => void toggleRepeatDone()}>{occDone ? '끝냄 취소' : '끝냄'}</button>
          ) : (
            <button type="button" className={v4.duncheckBtn}
              {...(taskRow!.status === 'done' ? { 'data-v4-uncheck': '' } : { 'data-v4-check': '' })}
              disabled={store.readOnly} onClick={() => void toggleNormalDone()}>
              {taskRow!.status === 'done' ? '끝냄 취소' : '끝냄'}
            </button>
          )}
        </div>

        <div className={v4.drow + ' ' + v4.duncheck} data-v4-detail-row="record">
          <span className={v4.dl} data-v4-detail-label="오늘 진행 기록">오늘 진행 기록</span>
          {scopeBadge}
          <span className={v4.dval + (todayRecordMuted ? ' ' + v4.dmute : '')} data-record-today="">
            {activeRecordView.timerStartedAt != null ? <RecordMeta view={activeRecordView} /> : todayRecordText}
          </span>
          {activeRecordView.mode !== 'check' && (
            <button type="button" className={v4.duncheckBtn} data-record-open=""
              disabled={isRepeat ? occDisabled : store.readOnly} onClick={() => {
                if (isRepeat && occOwner) {
                  setPinnedRepeatRecord({ repeat: occOwner, day: effectiveDay, occurrence, unit: occUnit });
                }
                setRecordSheetOpen(true);
              }}>기록 바꾸기</button>
          )}
        </div>

        {timeline.length > 0 && (
          <div className={v4.ptlWrap} data-v4-progress-timeline="">
            <div className={v4.ptlHead}>
              <span>진행 기록</span>
              <small>최근 {timeline.length}건</small>
            </div>
            <div className={v4.ptl}>
              {shownTimeline.map(entry => (
                <div key={entry.day} className={v4.prow} data-v4-timeline-day={entry.day}>
                  <span className={v4.pday}>{entry.dayLabel}</span>
                  <span className={v4.pval + (entry.part ? ' ' + v4.pvalPart : '')}>{entry.valueLabel}</span>
                  {entry.note && <span className={v4.pnote}>{entry.note}</span>}
                </div>
              ))}
            </div>
            {hiddenTimelineCount > 0 && (
              <button
                type="button"
                className={v4.pmore}
                data-v4-timeline-more=""
                aria-expanded={timelineExpanded}
                onClick={() => setExpandedTimelineKey(timelineExpanded ? null : timelineKey)}
              >
                {timelineExpanded ? '접기 ▴' : `이전 기록 ${hiddenTimelineCount}건 더 보기 ▾`}
              </button>
            )}
          </div>
        )}
      </div>

      {/* 2. 제목, 목표 / 기록 종류 (on repeat: forward-scoped) */}
      <div className={v4.dsec} data-v4-dsec="main">
        <div className={v4.drow} data-v4-detail-row="title">
          <span className={v4.dl} data-v4-detail-label="제목">제목</span>
          {isRepeat ? (
            <input type="text" className={v4.dtitleInput} aria-label="제목" value={repTitle} disabled={repeatDisabled}
              onCompositionStart={() => repeatAutosave.onCompositionStart()}
              onCompositionEnd={e => {
                const val = e.currentTarget.value;
                setRepTitle(val);
                repeatDraftRef.current.repTitle = val;
                repeatAutosave.onCompositionEnd('title:' + val);
              }}
              onChange={e => {
                const val = e.target.value;
                setRepTitle(val);
                repeatDraftRef.current.repTitle = val;
                repeatAutosave.onInput('title:' + val, Boolean((e.nativeEvent as { isComposing?: boolean }).isComposing));
              }}
              onKeyDown={e => {
                if ((e.key === 'Enter' || e.code === 'Enter') && isImeComposing(e, repeatAutosave.isComposing())) e.preventDefault();
              }} />
          ) : (
            <input type="text" className={v4.dtitleInput} aria-label="제목" value={taskTitleDraft} disabled={store.readOnly}
              onFocus={() => {
                if (!taskTitleEditingRef.current) {
                  taskTitleEditingRef.current = true;
                  taskTitleBaseRef.current = store.getTask(taskId)?.seq ?? taskRow!.seq;
                }
              }}
              onCompositionStart={() => {
                if (!taskTitleEditingRef.current) {
                  taskTitleEditingRef.current = true;
                  taskTitleBaseRef.current = store.getTask(taskId)?.seq ?? taskRow!.seq;
                }
                taskTitleAutosave.onCompositionStart();
              }}
              onCompositionEnd={e => {
                if (!taskTitleEditingRef.current) {
                  taskTitleEditingRef.current = true;
                  taskTitleBaseRef.current = store.getTask(taskId)?.seq ?? taskRow!.seq;
                }
                const val = e.currentTarget.value;
                setTaskTitleDraft(val);
                stageTaskTitleJournal(val);
                taskTitleAutosave.onCompositionEnd(val);
              }}
              onChange={e => {
                if (!taskTitleEditingRef.current) {
                  taskTitleEditingRef.current = true;
                  taskTitleBaseRef.current = store.getTask(taskId)?.seq ?? taskRow!.seq;
                }
                const val = e.target.value;
                setTaskTitleDraft(val);
                taskTitleAutosave.onInput(val, Boolean((e.nativeEvent as { isComposing?: boolean }).isComposing));
              }}
              onKeyDown={e => {
                if (isImeComposing(e, taskTitleAutosave.isComposing())) return;
                if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                else if (e.key === 'Escape') {
                  e.preventDefault();
                  taskTitleAutosave.cancel();
                  pendingTitleJournalRef.current = null;
                  taskTitleEditingRef.current = false;
                  setTaskTitleDraft(store.getTask(taskId)?.title ?? taskRow!.title);
                  e.currentTarget.blur();
                }
              }}
              onBlur={e => {
                if (!taskTitleEditingRef.current) return;
                const val = e.currentTarget.value;
                const flushed = taskTitleAutosave.onBlur(val);
                if (!taskTitleAutosave.isComposing()) {
                  taskTitleEditingRef.current = false;
                  if (!flushed) {
                    const cleaned = clipTuText(val.replace(/[\r\n]+/g, ' ').trim(), TU_TITLE_LIMIT);
                    if (!cleaned) setTaskTitleDraft(store.getTask(taskId)?.title ?? taskRow!.title);
                  }
                }
              }} />
          )}
        </div>

        <div className={v4.drow} data-v4-detail-row="goal">
          <span className={v4.dl} data-v4-detail-label="목표 / 기록 종류">목표 / 기록 종류</span>
          <span className={v4.dval + (activeGoalMode === 'check' ? ' ' + v4.dmute : '')}>{goalSummaryText(activeGoalMode, activeGoal)}</span>
        </div>
        <div className={v4.dgoal}>
          <GoalEditor
            key={isRepeat ? repeatId : `${normalRecordView!.mode}:${JSON.stringify(normalRecordView!.goal)}`}
            mode={activeGoalMode}
            goal={activeGoal}
            period={isRepeat ? repeatRecordPeriod : 'task'}
            repeatLabel={isRepeat ? ruleLabel(rule) : null}
            liveGoal={isRepeat}
            onChange={isRepeat ? changeRepeatGoal : changeTaskGoal}
            disabled={isRepeat ? repeatDisabled : store.readOnly}
          />
        </div>
      </div>

      {/* 3. 언제: 날짜·시간 (+ repeat: 반복 규칙, 끝; normal: 마감, 반복) */}
      <div className={v4.dsec} data-v4-dsec="when">
        {isRepeat ? (
          <>
            <button type="button" className={v4.drow} data-v4-detail-row="when" aria-expanded={openSec === 'when'}
              disabled={repeatDisabled} onClick={() => setOpenSec(openSec === 'when' ? null : 'when')}>
              <span className={v4.dl} data-v4-detail-label="날짜·시간">날짜·시간</span>
              <span className={v4.dval}>{repeatWhenSummary}</span>
              <span aria-hidden="true">›</span>
            </button>
            {openSec === 'when' && (
              <div className={s.detailExpand} data-v4-rsec-when="">
                <label className={s.fieldRow}>시작하는 날<input type="date" required value={start} min={effectiveDay} onChange={e => { const val = e.target.value; setStart(val); repeatDraftRef.current.start = val; }} /></label>
                {periodStartLabel(rule, start, effectiveDay) && <small className={s.memoHint} data-tu-period-start="">{periodStartLabel(rule, start, effectiveDay)}</small>}
                {repeatUnit(rule) === 'day' && (
                  <div className={s.fieldRow}>
                    <span>시간</span>
                    <input type="time" aria-label="시간" value={time} onChange={e => setTime(e.target.value)} />
                    {time && <button type="button" className={s.btnSecondary} onClick={() => setTime('')}>시간 없음</button>}
                  </div>
                )}
              </div>
            )}

            <button type="button" className={v4.drow} data-v4-detail-row="repeat-rule" aria-expanded={openSec === 'rule'}
              disabled={repeatDisabled} onClick={() => setOpenSec(openSec === 'rule' ? null : 'rule')}>
              <span className={v4.dl} data-v4-detail-label="반복 규칙">반복 규칙</span>
              <span className={v4.dval}>{ruleLabel(rule)}</span>
              <span aria-hidden="true">›</span>
            </button>
            {openSec === 'rule' && (
              <div className={s.detailExpand} data-v4-rsec-rule="">
                <div className={s.choices} role="group" aria-label="반복 종류">
                  {series!.rule.interval && <button type="button" aria-pressed={!!rule.interval} onClick={() => setRule(series!.rule)}>끝낸 날부터 {ruleLabel(series!.rule)}</button>}
                  {frequencies.map(([freq, label]) => (
                    <button key={freq} type="button" aria-pressed={!rule.interval && rule.freq === freq} onClick={() => pickFrequency(freq)}>{label}</button>
                  ))}
                </div>
                {rule.freq === 'weekly' && !rule.interval && (
                  <div className={s.choices} role="group" aria-label="요일">
                    {weekdays.map((name, i) => (
                      <button type="button" key={name} aria-label={name + '요일'} aria-pressed={Boolean(rule.weekdays?.includes(i + 1))}
                        onClick={() => toggleWeekday(i + 1)}>{name}</button>
                    ))}
                    {rule.period_only && <small className={s.memoHint}>요일 없이 그 주 안에</small>}
                  </div>
                )}
                {rule.freq === 'monthly' && !rule.interval && (
                  <label className={s.fieldRow}>매달 하는 때
                    <select value={monthMode} onChange={e => setRule(e.target.value === 'period' ? { freq: 'monthly', period_only: true }
                      : e.target.value === 'nth' ? { freq: 'monthly', nth: { week: 1, weekday: weekday(currentDay) } }
                        : { freq: 'monthly', month_day: Number(currentDay.slice(8)) })}>
                      <option value="day">날짜</option><option value="nth">몇째 요일</option><option value="period">날짜 없이 그 달 안에</option>
                    </select>
                  </label>
                )}
                {rule.freq === 'yearly' && (
                  <label className={s.fieldRow}>월
                    <select value={rule.month} onChange={e => setRule({ ...rule, month: Number(e.target.value) })}>
                      {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1}월</option>)}
                    </select>
                  </label>
                )}
                {((rule.freq === 'monthly' && !rule.interval && monthMode === 'day') || rule.freq === 'yearly') && (
                  <label className={s.fieldRow}>일
                    <select aria-label="반복 날짜" value={rule.month_day} onChange={e => setRule({ ...rule, month_day: Number(e.target.value) })}>
                      {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}일</option>)}
                    </select>
                  </label>
                )}
                {rule.freq === 'monthly' && rule.nth && (
                  <div className={s.choices}>
                    <label className={s.fieldRow}>순서
                      <select value={rule.nth.week} onChange={e => setRule({ ...rule, nth: { week: Number(e.target.value), weekday: rule.nth!.weekday } })}>
                        {weeks.map((n, i) => <option key={n} value={i === 5 ? -1 : i + 1}>{n}</option>)}
                      </select>
                    </label>
                    <label className={s.fieldRow}>요일
                      <select value={rule.nth.weekday} onChange={e => setRule({ ...rule, nth: { week: rule.nth!.week, weekday: Number(e.target.value) } })}>
                        {weekdays.map((n, i) => <option key={n} value={i + 1}>{n}요일</option>)}
                      </select>
                    </label>
                  </div>
                )}
              </div>
            )}

            <button type="button" className={v4.drow} data-v4-detail-row="repeat-ends" aria-expanded={openSec === 'ends'}
              disabled={repeatDisabled} onClick={() => setOpenSec(openSec === 'ends' ? null : 'ends')}>
              <span className={v4.dl} data-v4-detail-label="끝">끝</span>
              <span className={v4.dval + (ends.kind === 'none' ? ' ' + v4.dmute : '')}>{endSummary(ends)}</span>
              <span aria-hidden="true">›</span>
            </button>
            {openSec === 'ends' && (
              <div className={s.detailExpand} data-v4-rsec-ends="">
                <label className={s.fieldRow}>끝
                  <select value={ends.kind} onChange={e => setEnds(e.target.value === 'until' ? { kind: 'until', date: currentDay }
                    : e.target.value === 'count' ? { kind: 'count', count: 1 } : { kind: 'none' })}>
                    <option value="none">없음</option><option value="until">날짜까지</option><option value="count">횟수</option>
                  </select>
                </label>
                {ends.kind === 'until' && <label className={s.fieldRow}>마지막 날<input type="date" required value={ends.date} min={start} onChange={e => setEnds({ kind: 'until', date: e.target.value })} /></label>}
                {ends.kind === 'count' && <label className={s.fieldRow}>몇 번<input type="number" min="1" step="1" required value={ends.count || ''} onChange={e => setEnds({ kind: 'count', count: Number(e.target.value) })} /></label>}
              </div>
            )}
          </>
        ) : (
          <>
            {whenLockedInDetail(taskRow!, today) ? (
              <>
                <div className={v4.drow} data-v4-detail-row="when" data-v4-when-locked="">
                  <span className={v4.dl} data-v4-detail-label="날짜·시간">날짜·시간</span>
                  <span className={v4.dval + ' ' + v4.dmute}>{whenLabel(taskRow!)} · 지난 날</span>
                  <span aria-hidden="true">🔒</span>
                </div>
                <p className={v4.pastNote}>날짜는 밀린 일에서 바꿉니다. <button type="button" onClick={() => { actions?.closeDetail(); openOverdue(); }}>밀린 일 열기 ›</button></p>
              </>
            ) : (
              <button type="button" className={v4.drow} data-v4-detail-row="when" onClick={() => actions?.transfer(taskId, 'move')}>
                <span className={v4.dl} data-v4-detail-label="날짜·시간">날짜·시간</span>
                <span className={v4.dval}>{whenLabel(taskRow!)}</span>
                <span aria-hidden="true">›</span>
              </button>
            )}
            <button type="button" className={v4.drow} data-v4-detail-row="due" aria-expanded={dueOpen} onClick={() => setDueOpen(!dueOpen)}>
              <span className={v4.dl} data-v4-detail-label="마감">마감</span>
              <span className={v4.dval + (taskRow!.due_date ? '' : ' ' + v4.dmute)}>{taskRow!.due_date ? dayLabel(taskRow!.due_date) : '없음'}</span>
              <span aria-hidden="true">›</span>
            </button>
            {dueOpen && <DateSheet due value={taskRow!.due_date} choose={value => { setDueOpen(false); setDue(value); }} />}
            <button type="button" className={v4.drow} data-v4-detail-row="repeat" disabled={!root || store.readOnly} onClick={openConvertToRepeat}>
              <span className={v4.dl} data-v4-detail-label="반복">반복</span>
              <span className={v4.dval + ' ' + v4.dmute}>{taskRow!.repeat_from ? '반복에서 만든 일' : '없음'}</span>
              <span aria-hidden="true">›</span>
            </button>
          </>
        )}
      </div>

      {/* 4. 어디: 폴더, 장소 */}
      <div className={v4.dsec} data-v4-dsec="where">
        {isRepeat ? (
          <>
            <button type="button" className={v4.drow} data-v4-detail-row="folder" aria-expanded={openSec === 'folder'}
              disabled={repeatDisabled} data-v4-rsec-folder-btn="" onClick={() => setOpenSec(openSec === 'folder' ? null : 'folder')}>
              <span className={v4.dl} data-v4-detail-label="폴더">폴더</span>
              <span className={v4.dval + (selectedFolder ? '' : ' ' + v4.dmute)}>{selectedFolder?.title ?? '폴더 없음'}</span>
              <span aria-hidden="true">›</span>
            </button>
            {openSec === 'folder' && (
              <div className={s.detailExpand} data-v4-rsec-folder="">
                <div className={s.folderList} role="group" aria-label="폴더 고르기">
                  <button type="button" aria-pressed={folderId === null} onClick={() => { setFolderId(null); setOpenSec(null); }}>
                    <span>폴더 없음</span>{folderId === null && <span aria-hidden="true">✓</span>}
                  </button>
                  {liveFolders.map(f => (
                    <button key={f.id} type="button" aria-pressed={folderId === f.id} onClick={() => { setFolderId(f.id); setOpenSec(null); }}>
                      <span>{f.title}</span>{folderId === f.id && <span aria-hidden="true">✓</span>}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {whereExtras.map(key => (
              repeatExtrasWrite ? (
                <ExtraRow
                  key={key}
                  label={extraLabel(key)}
                  value={extra[key]}
                  editing={editingExtra === key}
                  readOnly={repeatDisabled}
                  maxLength={extraLimit(key)}
                  setEditing={on => setEditingExtra(on ? key : null)}
                  save={(text, _base, flush) => setRepeatExtra(key, text, flush)}
                  getBase={() => openedRef.current?.baseSeq ?? series!.seq}
                  detailRow={key}
                  detailLabel={extraLabel(key)}
                  onFlushStore={() => flushStoreNow(store)}
                  onComposingChange={c => { extraComposingRef.current = c; }}
                />
              ) : (
                <div
                  key={key}
                  className={v4.drow + ' ' + v4.drowDisabled}
                  aria-disabled="true"
                  data-v4-detail-row={key}
                  data-v4-unsupported={key}
                >
                  <span className={v4.dl} data-v4-detail-label={extraLabel(key)}>{extraLabel(key)}</span>
                  <span className={v4.dval + ' ' + v4.dmute}>{extra[key] ?? '없음'}</span>
                </div>
              )
            ))}
          </>
        ) : (
          <>
            <button type="button" className={v4.drow} data-v4-detail-row="folder" onClick={() => actions?.transfer(taskId, 'move')}>
              <span className={v4.dl} data-v4-detail-label="폴더">폴더</span>
              <span className={v4.dval + (taskFolder ? '' : ' ' + v4.dmute)}>{taskFolder?.title ?? '폴더 없음'}</span>
              <span aria-hidden="true">›</span>
            </button>
            {whereExtras.map(key => (
              <ExtraRow
                key={key}
                label={extraLabel(key)}
                value={extra[key]}
                editing={editingExtra === key}
                readOnly={store.readOnly}
                maxLength={extraLimit(key)}
                setEditing={on => setEditingExtra(on ? key : null)}
                save={(text, base, flush) => setExtra(key, text, base, flush)}
                getBase={() => store.getTask(taskId)?.seq ?? taskRow!.seq}
                detailRow={key}
                detailLabel={extraLabel(key)}
                onFlushStore={() => flushStoreNow(store)}
              />
            ))}
          </>
        )}
      </div>

      {/* 5. 하위 할 일, 메모, 알림 */}
      <div className={v4.dsec} data-v4-dsec="notes">
        {isRepeat ? (
          <>
            <div className={v4.drow} data-v4-detail-row="subtasks">
              <span className={v4.dl} data-v4-detail-label="하위 할 일">하위 할 일</span>
              <span className={v4.dval + ' ' + v4.dmute}>{doneChecklistCount}/{items.length}</span>
            </div>
            <div className={s.subList}>
              {items.map((item, i) => (
                <div key={item.id} className={s.subItem}>
                  <input type="checkbox" className={s.subCheck} aria-label={`${item.title || '하위 할 일 ' + (i + 1)} 이번 회차 끝냄`}
                    data-v4-occ-item={item.id} checked={occDoneIds.includes(item.id)} disabled={occDisabled || !ownerChecklistIds.has(item.id)}
                    onChange={e => void toggleRepeatChecklistItem(item.id, e.currentTarget.checked)} />
                  <input type="text" aria-label={'하위 할 일 ' + (i + 1)} value={item.title} disabled={repeatDisabled} placeholder="하위 할 일"
                    onCompositionStart={() => repeatAutosave.onCompositionStart()}
                    onCompositionEnd={e => {
                      const val = e.currentTarget.value;
                      const nextItems = repeatDraftRef.current.items.map(v => (v.id === item.id ? { ...v, title: val } : v));
                      setItems(nextItems);
                      repeatDraftRef.current.items = nextItems;
                      repeatAutosave.onCompositionEnd('item:' + item.id + ':' + val);
                    }}
                    onChange={e => {
                      const val = e.target.value;
                      const nextItems = repeatDraftRef.current.items.map(v => (v.id === item.id ? { ...v, title: val } : v));
                      setItems(nextItems);
                      repeatDraftRef.current.items = nextItems;
                      repeatAutosave.onInput('item:' + item.id + ':' + val, Boolean((e.nativeEvent as { isComposing?: boolean }).isComposing));
                    }} />
                  {!repeatDisabled && (
                    <button type="button" className={s.subDel} aria-label={'하위 할 일 ' + (i + 1) + ' 삭제'}
                      onClick={() => setItems(items.filter(v => v.id !== item.id))}>✕</button>
                  )}
                </div>
              ))}
              {!repeatDisabled && (
                <button type="button" className={s.subAdd} onClick={() => setItems([...items, { id: newTaskId(), title: '' }])}>+ 하위 할 일</button>
              )}
            </div>

            <div className={v4.drow} data-v4-detail-row="memo">
              <span className={v4.dl} data-v4-detail-label="메모">메모</span>
              <span className={s.memoHint}>회차마다 보여요</span>
            </div>
            <div className={v4.dmemo}>
              <textarea className={s.detailMemo} aria-label="메모" placeholder="회차마다 보여요" value={memo} disabled={repeatDisabled}
                onCompositionStart={() => repeatAutosave.onCompositionStart()}
                onCompositionEnd={e => {
                  const val = e.currentTarget.value;
                  setMemo(val);
                  repeatDraftRef.current.memo = val;
                  repeatAutosave.onCompositionEnd('memo:' + val);
                }}
                onChange={e => {
                  const val = e.target.value;
                  setMemo(val);
                  repeatDraftRef.current.memo = val;
                  repeatAutosave.onInput('memo:' + val, Boolean((e.nativeEvent as { isComposing?: boolean }).isComposing));
                }} />
            </div>

            <div className={v4.drow} data-v4-detail-row="notify">
              <span className={v4.dl} data-v4-detail-label="알림">알림</span>
              <span className={v4.dval + (notifyOff ? ' ' + v4.dmute : '')}>{notifyOff ? '꺼짐' : '켜짐'}</span>
              <button type="button" role="switch" className={v4.dtg} aria-label="알림" aria-checked={!notifyOff}
                disabled={repeatDisabled} onClick={() => setNotifyOff(!notifyOff)}><i /></button>
            </div>
          </>
        ) : (
          <>
            {root && (
              <>
                <div className={v4.drow} data-v4-detail-row="subtasks">
                  <span className={v4.dl} data-v4-detail-label="하위 할 일">하위 할 일</span>
                  <span className={v4.dval + ' ' + v4.dmute}>{children.filter(c => c.status === 'done').length}/{children.length}</span>
                </div>
                <div className={v4.dsub}>
                  <TuLineList store={store} ids={children.map(c => c.id)} place={{ ...place!, parent_id: taskId }} showBlank onMenu={actions?.openMenu ?? noop} />
                </div>
              </>
            )}

            <div className={v4.drow} data-v4-detail-row="memo">
              <span className={v4.dl} data-v4-detail-label="메모">메모</span>
            </div>
            <div className={v4.dmemo}>
              <MemoBox id={taskId} store={store} memo={taskRow!.memo} open={false} close={noop}
                place={() => ({ ...place!, do_time: taskRow!.do_time, due_date: taskRow!.due_date, sort_key: taskRow!.sort_key })} onEditing={noop} />
            </div>

            <div className={v4.drow} data-v4-detail-row="notify">
              <span className={v4.dl} data-v4-detail-label="알림">알림</span>
              {timed ? (
                <>
                  <span className={v4.dval + (taskRow!.notify_off ? ' ' + v4.dmute : '')}>{taskRow!.notify_off ? '꺼짐' : '켜짐'}</span>
                  <button type="button" role="switch" className={v4.dtg} aria-checked={!taskRow!.notify_off} aria-label="알림"
                    disabled={store.readOnly} onClick={() => setNotify(!taskRow!.notify_off)}><i /></button>
                </>
              ) : (
                <span className={v4.dval + ' ' + v4.dmute}>시간을 정한 일만</span>
              )}
            </div>
          </>
        )}
      </div>

      {/* Shared extra fields (비용 · 준비물 · 걸리는 시간 + future EXTRA_KEYS) for both normal and repeat */}
      {isRepeat && !repeatExtrasWrite ? (
        <div className={v4.dsec} data-v4-dsec="extra">
          {moreExtras.map(key => (
            <div
              key={key}
              className={v4.drow + ' ' + v4.drowDisabled}
              aria-disabled="true"
              data-v4-detail-row={key}
              data-v4-unsupported={key}
            >
              <span className={v4.dl} data-v4-detail-label={extraLabel(key)}>{extraLabel(key)}</span>
              <span className={v4.dval + ' ' + v4.dmute}>{extra[key] ?? '없음'}</span>
            </div>
          ))}
          <p className={v4.pastNote} data-v4-unsupported-note="">반복 할 일은 아직 지원하지 않아요</p>
        </div>
      ) : (
        <>
          {shownExtra.length > 0 && (
            <div className={v4.dsec} data-v4-dsec="extra">
              {shownExtra.map(key => (
                <ExtraRow
                  key={key}
                  label={extraLabel(key)}
                  value={extra[key]}
                  editing={editingExtra === key}
                  readOnly={isRepeat ? repeatDisabled : store.readOnly}
                  maxLength={extraLimit(key)}
                  setEditing={on => setEditingExtra(on ? key : null)}
                  save={(text, base, flush) => (isRepeat ? setRepeatExtra(key, text, flush) : setExtra(key, text, base, flush))}
                  getBase={() => (isRepeat ? (openedRef.current?.baseSeq ?? series!.seq) : (store.getTask(taskId)?.seq ?? taskRow!.seq))}
                  detailRow={key}
                  detailLabel={extraLabel(key)}
                  onFlushStore={() => flushStoreNow(store)}
                  onComposingChange={isRepeat ? (c => { extraComposingRef.current = c; }) : undefined}
                />
              ))}
            </div>
          )}
          {chipExtra.length > 0 && !(isRepeat ? repeatDisabled : store.readOnly) && (
            <div className={v4.addf} data-v4-addf="">
              {chipExtra.map(key => <button type="button" key={key} onClick={() => setEditingExtra(key)}>+ {extraLabel(key)}</button>)}
            </div>
          )}
        </>
      )}

      {error && <p role="alert" className={v4.derr}>{error}</p>}

      {/* 6. Bottom: 지우기 (on repeat: 반복 그만두기 · 반복 지우기) */}
      {isRepeat ? (
        <>
          {!pastRule && !confirmDanger && (
            <div className={v4.dangerRow} data-v4-detail-row="delete" data-v4-detail-label="지우기">
              <button type="button" className={v4.btnDanger} disabled={store.readOnly || busy} onClick={() => setConfirmDanger('stop')}>반복 그만두기</button>
              <button type="button" className={v4.btnDanger} disabled={store.readOnly || busy} onClick={() => setConfirmDanger('delete')}>반복 지우기</button>
            </div>
          )}
          {confirmDanger && (
            <div className={v4.dsec} data-v4-rsec-danger-confirm="">
              <p className={s.confirmText}>{confirmDanger === 'stop' ? '반복 그만두기' : '반복 지우기'} — 지난 회차의 기록은 남습니다.</p>
              <div className={s.confirmBtns}>
                <button type="button" className={s.btnSecondary} disabled={busy} onClick={() => setConfirmDanger(null)}>취소</button>
                <button type="button" className={s.btnDanger} disabled={store.readOnly || busy} onClick={() => void runRepeatDanger(confirmDanger)}>
                  {confirmDanger === 'stop' ? '반복 그만두기' : '반복 지우기'}
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className={v4.dangerRow} data-v4-detail-row="delete" data-v4-detail-label="지우기">
          <button type="button" className={v4.btnDanger} disabled={store.readOnly}
            onClick={() => { if (window.confirm('이 할 일을 지울까요?')) actions?.remove(taskId); }}>지우기</button>
        </div>
      )}
    </>
  );

  return (
    <section className={cls} aria-label={isRepeat ? '반복 자세히' : '자세히'} data-v4-detail-page="" data-v4-repeat-detail={isRepeat ? '' : undefined}>
      <header className={v4.dhead}>
        {back}
        {isRepeat ? (
          !pastRule && (
            <button type="button" className={s.detailSaveBtn} data-v4-repeat-save="" disabled={repeatDisabled} onClick={() => void saveRepeat()}>저장</button>
          )
        ) : (
          <>
            <button type="button" className={v4.dmenu} aria-label="복사·옮기기·지우기" aria-expanded={menu} onClick={() => setMenu(!menu)}>⋯</button>
            {menu && (
              <div className={v4.dpop} role="menu">
                <button type="button" role="menuitem" onClick={() => { setMenu(false); actions?.transfer(taskId, 'copy'); }}>복사</button>
                <button type="button" role="menuitem" onClick={() => { setMenu(false); actions?.transfer(taskId, 'move'); }}>옮기기</button>
                <button type="button" role="menuitem" className={v4.dred}
                  onClick={() => { setMenu(false); if (window.confirm('이 할 일을 지울까요?')) actions?.remove(taskId); }}>지우기</button>
              </div>
            )}
          </>
        )}
      </header>

      {isRepeat
        ? <form className={v4.dbody}
            onCompositionStart={() => { detailComposingRef.current = true; }}
            onCompositionEnd={() => { detailComposingRef.current = false; }}
            onSubmit={e => void saveRepeat(e)}>{body}</form>
        : <div className={v4.dbody}>{body}</div>}

      {!isRepeat && repeatDraft && (
        <RuleEditor draft={repeatDraft} minDay={today} close={() => setRepeatDraft(null)}
          save={draft => Promise.resolve(createFromLine(store, taskId, draft)).then(() => setRepeatDraft(null))} />
      )}

      {recordSheetOpen && (
        isRepeat ? (
          <OccurrenceRecordSheet
            store={store}
            repeat={pinnedRepeatRecord?.repeat ?? occOwner!}
            day={pinnedRepeatRecord?.day ?? effectiveDay}
            occurrence={pinnedRepeatRecord ? pinnedRepeatRecord.occurrence : occurrence}
            unit={pinnedRepeatRecord?.unit ?? occUnit}
            today={today}
            lockTarget={Boolean(pinnedRepeatRecord)}
            progressNotesWrite={props.progressNotesWrite}
            close={closeRecordSheet}
          />
        ) : (
          <RecordSheetFor store={store} id={taskId} progressNotesWrite={props.progressNotesWrite} close={closeRecordSheet} />
        )
      )}
    </section>
  );
}

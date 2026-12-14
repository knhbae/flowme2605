'use client';
// today-v4 preview (detail-unify 11/26): ONE unified detail component for both normal tasks and repeat tasks.
// 자세히 한 뼈대 (묶음 5, 12/1 밤, style-mockup/detail-move-v1.html 2·3·5·8절; replaces 자세히 정리 11/27). Ordinary, repeat,
// 하는 중 and 하위 share one order (phone full screen, PC side pane), group heads as text and grey icons at the rows' left:
//   1. 체크 + 제목 (하위: '위 제목 ›' above it), then badges: 하는 중 · '시작 11/28 · 4일째' / 반복 규칙 · 이번 회차 / 하위
//   2. 기록: 오늘 기록 (종류 ▾), 목표 choices, 진행 기록 (하는 중: always, with 기록하기)
//   3. 언제: 날짜·시간 (반복: 반복 규칙 with 끝; 하위: '위를 따라요' / '따로 정하기', compute/subtask-date.ts), 마감, 걸리는 시간
//   4. 하위 할 일 (only with subtasks; else the '+ 하위 할 일' chip)
//   5. 폴더 (a subtask shows the inherited folder)
//   6. 메모·알림 (반복: '모든 회차' = the series memo, '이번만 · 12/5' = this occurrence's note; 알림 only for timed work)
//   7. 장소 · 비용 · 준비물 with a value, then '+' chips (하위 · 마감 · 반복 · 장소 · 비용 · 준비물 · 링크 · 사진·파일)
//   8. a line, then 복사 · 지우기 (반복: 반복 그만두기 · 반복 지우기). No ⋯ at the top right.
import { fitText, observeText } from '../line/auto-height';
import { taskActionLabel } from '../line/task-action-label';
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent, type ReactNode } from 'react';
import { checkless, dueAllowed, rowMark } from '../../../../lib/flow/task-unit/model/event-read';
import { EventMark, BaseDayMark } from '../line/EventMark';
import { useFocusBack } from './focus-back';
import { revealLine } from './reveal';
import { checkCommand, detachTask } from '../../../../lib/flow/task-unit/actions/commands';
import { addDays, daysBetween, isTuDate } from '../../../../lib/flow/task-unit/compute/dates';
import { extractLinks } from '../../../../lib/flow/task-unit/compute/memo-links';
import { followParentOp, followsParent, ownDated, ownDateOp } from '../../../../lib/flow/task-unit/compute/subtask-date';
import { ongoingMenuNote, ongoingOf, ongoingWhenLabel } from '../../../../lib/flow/task-unit/model/ongoing-read';
import { originalLink } from '../migration/client';

import { deleteTaskConfirmText } from '../../../../lib/flow/task-unit/model/task-after';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import {
  buildRepeatProgressTimeline, buildTaskProgressTimeline, DETAIL_TIMELINE_PC_LIMIT, DETAIL_TIMELINE_PHONE_LIMIT,
} from '../../../../lib/flow/task-unit/compute/progress-notes';
import {
  amountText, endedPart, ringResult, type Goal, type RecordMode, type RecordPeriod, type RecordView,
} from '../../../../lib/flow/task-unit/compute/record-kind';
import { buildUncheckTaskOp, lateSubNote, whenLockedInDetail } from '../../../../lib/flow/task-unit/compute/task-detail';
import { doneText, slashDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import { parentDoneSnack } from '../actions/parent-done-snack';
import { newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { clipTuText, TU_MEMO_LIMIT, TU_TITLE_LIMIT } from '../../../../lib/flow/task-unit/model/limits';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuOccurrence, TuRepeat, TuRepeatDraft, TuRepeatEnd, TuRepeatRule } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuJournalEntry, TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { heldRetryable, type TuHeldCommand, type TuSendState } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask, TuWhen } from '../../../../lib/flow/task-unit/model/types';
import {
  extraKeysBySection, extraLabel, extraLimit, nextExtra, nextExtraTexts, readExtra, readExtraTexts, readOwnValues,
  REPEAT_EXTRAS_WRITE, resolveRepeatExtras, TU_EXTRA_LIMIT, type TuExtraTextValues, type TuOwnValues,
} from '../../../../lib/flow/task-unit/model/task-extra';
import { createFromLine, draftFromLine, getDraft, pauseSeries, periodDeferredNotice, periodDroppedOccurrences, periodOnlyNextStart, periodOnlySplitDay, remainingEnd } from '../../../../lib/flow/task-unit/repeat/commands';
import { intervalSchedule, lastDoneDay, nextOccurrence, occurrencesBetween, periodStartLabel, repeatUnit, ruleLabel } from '../../../../lib/flow/task-unit/repeat/engine';
import {
  activeSeriesFor, buildDeleteRepeatOp, buildOccurrenceCheckOp, buildOccurrenceEditOp, buildRepeatSplitOp,
  buildStopSeriesOp, detailApplyNote, isPastRule, isStalePromoteRepeat, PROMOTE_APPLIED_NOTICE,
  PROMOTE_CONFLICT_ACTION, PROMOTE_CONFLICT_NOTICE, REPEAT_CHANGED_ELSEWHERE, REPEAT_FORWARD_NOTICE, REPEAT_SAVE_FAILED, REPEAT_SAVE_WAITING, watchPromoteSplit,
} from '../../../../lib/flow/task-unit/repeat/edit-model';
import { describeOccurrence, resolveRepeatOccurrence } from '../../../../lib/flow/task-unit/repeat/projection';
import { NO_RECORDS, repeatDeletedNow, repeatDeletedText, repeatEndLine, repeatRecords } from '../../../../lib/flow/task-unit/repeat/stop-day';
import { useOptionalTaskActions } from '../actions/TaskActions';
import { DateSheet, dayLabel, whenLabel } from '../line/DateSheet';
// 폴더 고르기 v1 (12/1): '폴더' opens the shared 찾기 창 straight away (the current folder ✓).
import { FolderChooser } from '../line/FolderPicker';
import { MemoBox } from '../line/MemoBox';
import { returnToLine } from '../line/line-return';
import { recordTask } from '../line/TuLine';
import { TuLineList } from '../line/TuLineList';
import { RuleEditor } from '../repeat/RuleEditor';

const LazyRepeatRuleSheet = lazy(() =>
  import('../repeat/RepeatRuleSheet').then(mod => ({ default: mod.RepeatRuleSheet })),
);
const LazyRepeatPauseSheet = lazy(() =>
  import('../repeat/RepeatRuleSheet').then(mod => ({ default: mod.RepeatPauseSheet })),
);
import s from '../repeat/RepeatEdit.module.css';
import {
  clearStagedDetailOp, createDetailAutosave, DETAIL_AUTOSAVE_MS, readStagedDetailOps, releaseInFlightDetailOp,
  stageDetailOp, subscribePageHideFlush, type DetailAutosave, type DetailAutosaveFlushReason,
} from './detail-autosave';
import { openOverdue, openRepeatDetail, snack, type RepeatDetailTarget } from './preview-context';
import { finishSub } from './sub-finish-entry';
// 시각 알림 1단계 (12/7): the 알림 line says when this task's push rings, or why it does not.
import { alarmKeyOf, alarmLine, type AlarmLine } from '../../../../lib/flow/task-unit/compute/alarm-plan';
import { notificationPreferences } from '../../../../lib/flow/task-unit/compute/notification-plan';
import { readDeviceNote } from '../settings/alarm-device';
import { OPEN_NOTIFY_EVENT } from '../settings/alarm-arrival';
import { RecordMeta } from './RecordMeta';
import { checkOps, occurrenceRecordOp, occurrenceView, taskGoalOp, taskView } from './record/record-model';
import { GoalEditor } from './record/RecordParts';
import { OccurrenceRecordSheet, RecordSheetFor, ringTask } from './record/RecordSlots';
import { FlowLineRow } from '../loopa/MyFlowLine';
import { useFirstCut } from '../FirstCut';
import { canReview } from '../../../../lib/flow/task-unit/flow/first-cut';
import { useFlowNotesCall } from '../loopa/notes-client';
import { useFlows } from '../flows/FlowContext';
import { flowStepOf } from '../../../../lib/flow/task-unit/flow/loopa';
import type { ReviewTarget } from '../../../../lib/flow/task-unit/flow/review-state';
import { noteAt, noteFields, recordNoteLine, PROGRESS_NOTES_WRITE } from '../../../../lib/flow/task-unit/model/record-extra';
import { gatherRecords, windowTarget } from './record/record-window';
import v4 from './TuTodayV4.module.css';
import dd from './TaskDetail.module.css';
import { clearRepeatKeep, findRepeatKeep, markRepeatKeep, writeRepeatKeep, type RepeatKeep } from './repeat-keep';
import { DIcon, EXTRA_ICON, type DetailIconName } from './detail-icons';
import { detailChips, duePickerOpen, LINK_IN_MEMO_NOTICE, ongoingSinceText, PHOTO_FILE_NOTICE, type DetailKind } from './detail-layout';
// 묶음 5 2단계 (20261202100000): 링크 칸 · 이어진 일 · 하위 항목 메모.
import { cleanItemMemo, ITEM_MEMO_WRITE, readItemMemos } from '../../../../lib/flow/task-unit/model/item-memo';
import { hasLinksKey, LINK_LIMITS, LINKS_WRITE, readLinks, type TuLink } from '../../../../lib/flow/task-unit/model/task-links';
import { AFTER_WRITE } from '../../../../lib/flow/task-unit/model/task-after';
import { occurrenceLinksOp, taskLinksOp } from '../../../../lib/flow/task-unit/actions/link-commands';
import { occurrenceItemMemoOp } from '../../../../lib/flow/task-unit/actions/item-memo-commands';
import { onceBaseBook } from '../../../../lib/flow/task-unit/repeat/once-base';
import { LinkSection } from './links/LinkSection';
import { AfterSection, afterShown } from './after/AfterSection';
import { RepeatItemMemo } from './RepeatItemMemo';

type OccUnit = 'day' | 'week' | 'month';
/** A repeat's sub-task in the draft; memo = its '모든 회차' memo as typed (cleaned when saved). */
type RepeatItem = { id: string; title: string; memo?: string };

type RepeatForwardSnapshot = {
  repTitle: string;
  repGoalMode: RecordMode;
  repGoal: Goal | null;
  rule: TuRepeatRule;
  start: string;
  time: string;
  ends: TuRepeatEnd;
  folderId: string | null;
  items: RepeatItem[];
  memo: string;
  notifyOff: boolean;
};

const EMPTY_RECORDS: ReturnType<TuStore['getDayRecords']> = [];
const noop = () => {};
const openNotifySettings = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_NOTIFY_EVENT)); };
/** 자세히 한 뼈대: a row label with its grey icon at the left. */
function Lab({ icon, text }: { icon?: DetailIconName; text: string }) {
  return <>{icon && <DIcon name={icon} className={dd.ic} />}{text}</>;
}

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
    // 링크 (묶음 5 2단계): a link-only change is a change too.
    links: readLinks(draft.own_values),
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
  if (ends.kind === 'until') return `${isTuDate(ends.date) ? dayLabel(ends.date) : ends.date}까지`;
  return `${ends.count}번까지`;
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
  maxLength = TU_EXTRA_LIMIT, onComposingChange, icon,
}: {
  label: string; value: string | undefined; editing: boolean;
  setEditing: (on: boolean) => void; save: (text: string, base: number, flushStore?: boolean) => void;
  getBase: () => number; readOnly: boolean;
  detailRow?: string; detailLabel?: string; onFlushStore?: () => void; maxLength?: number;
  onComposingChange?: (composing: boolean) => void;
  /** 자세히 한 뼈대: the grey icon at the row's left. */
  icon?: DetailIconName;
}) {
  const labelNode = <Lab icon={icon} text={label} />;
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
        <span className={v4.dl + ' ' + dd.lab} data-v4-detail-label={detailLabel}>{labelNode}</span>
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
      <span className={v4.dl + ' ' + dd.lab} data-v4-detail-label={detailLabel}>{labelNode}</span>
      <span className={v4.dval + (value ? '' : ' ' + v4.dmute)}>{value ?? '없음'}</span>
      <span aria-hidden="true">›</span>
    </button>
  );
}

export type NormalDetailProps = {
  kind?: 'task'; store: TuStore; id: string; today: string; backLabel: string; pane?: boolean;
  /** Optional test override for PROGRESS_NOTES_WRITE (defaults to PROGRESS_NOTES_WRITE). */
  progressNotesWrite?: boolean;
  /** 폴더 화면 행 메뉴 '하위 할 일 추가' (12/7): each new number opens 하위 할 일 with its write line focused, as the
   *  '+ 하위 할 일' chip does (0 or none: not asked). */
  subAsk?: number;
};

export type RepeatDetailUnifiedProps = {
  kind: 'repeat'; store: TuStore; repeatId: string; day: string; today: string;
  backLabel?: string; pane?: boolean; close: () => void;
  onRetarget?: (next: RepeatDetailTarget) => void;
  /** Optional test override for REPEAT_EXTRAS_WRITE (defaults to REPEAT_EXTRAS_WRITE). */
  repeatExtrasWrite?: boolean;
  /** Optional test override for PROGRESS_NOTES_WRITE (defaults to PROGRESS_NOTES_WRITE). */
  progressNotesWrite?: boolean;
  /** 반복 기록 보기 (12/5): RepeatDetail's 설정 | 기록 tabs, drawn right under the head. */
  topSlot?: ReactNode;
};

export type TaskDetailProps = NormalDetailProps | RepeatDetailUnifiedProps;
/** The last subAsk answered (asks are unique numbers from TaskActions). */
let subAnswered = 0;

/**
 * 12/8 (Codex QA text-scale-s2 P3): 자세히 '반복' saves a new repeat and deletes this task in one command (createFromLine,
 * unchanged). The page kept reading the old task id and said '이 할 일은 지워졌습니다'. It now turns to the new repeat's
 * 자세히: the repeat this save added (not in the ids read before it), on its first round from today. `converting` is set
 * before the commit (this device shows the task gone at once) and cleared again if the save fails.
 */
export async function saveAsRepeat(store: TuStore, taskId: string, draft: TuRepeatDraft, today: string,
  converting: { current: boolean }): Promise<RepeatDetailTarget | null> {
  const before = new Set(store.getRepeats().map(r => r.id));
  converting.current = true;
  try { await createFromLine(store, taskId, draft); } catch (e) { converting.current = false; throw e; }
  const made = store.getRepeats().find(r => !before.has(r.id) && !r.deleted_at);
  if (!made) return null;
  const from = made.start_date > today ? made.start_date : today;
  return { repeatId: made.id, day: nextOccurrence(intervalSchedule(made, store.getOccurrences()), from) ?? from };
}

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
  const detailBlock = actions?.detail === taskId ? actions.detailBlock : undefined;
  const notesCall = useFlowNotesCall(), cut = useFirstCut();
  const imports = useFlows()?.imports;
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
  const taskWaiting = useSyncExternalStore(store.subscribeStatus, () => store.sendState?.([taskId]) === 'waiting', () => false);
  // r6 (Codex r5 9): the server's copy of this task, read again on every row change and every send answer.
  const subscribeBoth = useCallback((fn: () => void) => { const a = store.subscribe(fn), b = store.subscribeStatus(fn); return () => { a(); b(); }; }, [store]);
  const serverAlarmKey = useSyncExternalStore(subscribeBoth, () => alarmKeyOf(store.getConfirmedTask ? store.getConfirmedTask(taskId) : undefined), () => '?');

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
  // next22 FIX 1 (Codex QA): the commands this screen sent (a split goes under the series it cuts: op.id).
  const repSentOpsRef = useRef<string[]>([]);
  const repSentRowsRef = useRef<string[]>([]);
  /** next22 FIX 1d: kept values this screen opened with (saved again once it is up). */
  const restoredKeepRef = useRef<RepeatKeep | null>(null);
  /** Ops of this screen's own commits (not ones it found held when it opened, or a reload replayed). */
  const repOwnOpsRef = useRef<string[]>([]);
  /** The refused change the screen is showing (opened with, or taken after a reload replayed a newer one). */
  const repShownHeldRef = useRef<string | null>(null);
  /** next22 FIX 1c: this series and the ones it was cut from (a refused split can stay on this device, cut from the one before). */
  const lineageIds = (from: TuRepeat): string[] => {
    const all = store.getRepeats();
    const ids = [from.id];
    for (let r: TuRepeat | undefined = from, i = 0; r?.prev_repeat_id && i < 20; i++) {
      const prevId: string = r.prev_repeat_id;
      ids.push(prevId);
      r = all.find(x => x.id === prevId);
    }
    return ids;
  };
  /** next22 FIX 1b/1c: changes to this repeat the server turned down that can go again (held, not a series refusal), oldest
   *  first. Each one from 자세히 carries the whole screen, so the newest holds everything. */
  const heldSplits = (from: TuRepeat) => {
    const ids = new Set(lineageIds(from));
    const out: { cmd: TuHeldCommand; op: Extract<TuOp, { kind: 'repeat.split' }> }[] = [];
    for (const h of store.getHeld?.() ?? []) {
      if (h.previousEpoch || h.superseded?.length || !heldRetryable(h)) continue;
      const op = h.ops.find(o => o.kind === 'repeat.split' && ids.has(o.id));
      if (op && op.kind === 'repeat.split') out.push({ cmd: h, op });
    }
    return out.map((x, i) => ({ ...x, i })).sort((a, b) => a.cmd.heldAt - b.cmd.heldAt || a.i - b.i);
  };
  const initialDraft = useMemo(
    () => {
      if (!series) return null;
      // next22 FIX 1b: a change from 자세히 the server turned down opens again as it was typed, with the band; the next change
      // or 다시 보내기 carries it (the save-status sheet's 다시 시도 sends the same command).
      const list = isRepeat ? heldSplits(series) : [];
      const held = list.at(-1);
      if (held) {
        for (const h of list) if (!repSentOpsRef.current.includes(h.op.opId)) repSentOpsRef.current = [...repSentOpsRef.current, h.op.opId];
        repShownHeldRef.current = held.op.opId;
      }
      // next22 FIX 1d: what the last screen showed and no command carries yet (a reload, a slow phone) comes back first and
      // is saved again.
      const lineage = lineageIds(series);
      const keep = isRepeat && !store.readOnly ? findRepeatKeep(store.owner, store.deviceId, lineage) : undefined;
      // A command carrying it may already be on this device (the last page queued it, then went before letting it go).
      const carried = keep && ((keep.opId && (store.localOpState?.(keep.opId) || readStagedDetailOps(store.deviceId, undefined, store.owner)
        .some(e => e.op.opId === keep.opId))) || repeatDraftMatchesSeries(series, keep.row, effectiveDay, true) || store.getRepeats().some(r =>
        !r.deleted_at && (lineage.includes(r.id) || (r.prev_repeat_id && lineage.includes(r.prev_repeat_id)))
        && repeatDraftMatchesSeries(r, keep.row, keep.row.start_date, true)));
      if (keep && carried) clearRepeatKeep(store.owner, store.deviceId, lineage, keep.at);
      if (keep && !carried) {
        restoredKeepRef.current = keep;
        return { ...keep.row };
      }
      if (held) return { ...held.op.row };
      return { ...getDraft(series, true), start_date: effectiveDay, ends: remainingEnd(series, effectiveDay) };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series?.id],
  );
  // 메뉴 2차 (MENU-PLAN-v2 결정 2, 12/11): 반복 자세히 has no '저장'. Each change saves itself; the head says what really
  // happened — 보내는 중 / 저장 대기 (this device holds it) / 저장됨, or 저장 못 함 with a band (a refused save, or a value the
  // save rules turn down: never silent).
  const [repSaveFail, setRepSaveFail] = useState<{ text: string; retry: boolean } | null>(null);
  // next22 FIX 1 (Codex QA): the head follows what became of the commands this screen sent. A split goes under the series it
  // cuts (op.id), so those rows are read too — and the series this one was cut from, for changes still on their way after a
  // reopen; one the server turned down (held) is 저장 못 함, never 저장됨.
  const repHeld = (): TuHeldCommand | undefined => {
    const sent = new Set(repSentOpsRef.current);
    if (!sent.size) return undefined;
    const mine = (store.getHeld?.() ?? []).filter(h => !h.previousEpoch && h.ops.some(op => sent.has(op.opId)));
    return mine.reduce<TuHeldCommand | undefined>((a, h) => (!a || h.heldAt >= a.heldAt ? h : a), undefined);
  };
  const repSendState = useSyncExternalStore(
    store.subscribeStatus,
    (): TuSendState | 'rejected' => {
      if (!isRepeat || !series) return 'sent';
      if (repHeld()) return 'rejected';
      const ids = [...lineageIds(series), openedRef.current?.seriesId ?? series.id, ...repSentRowsRef.current];
      return store.sendState?.([...new Set(ids)]) ?? 'sent';
    },
    () => 'sent' as const,
  );

  // Shared UI states
  const [dueOpen, setDueOpen] = useState(false);
  const [repeatDraft, setRepeatDraft] = useState<TuRepeatDraft | null>(null);
  /** This task is being saved as a repeat (saveAsRepeat): the page waits for the repeat's 자세히, not '지워졌습니다'. */
  const convertingRef = useRef(false);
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
  // 자세히 정리: 체크/진행률/목표 choices open under 오늘 진행 기록 (종류 ▾) or from '+ 목표 / 기록 종류'.
  const [kindOpen, setKindOpen] = useState(false);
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
  // 일정 줄 (event-fix P1-6): 복사 of an 일정 carries task.kind; its decision loads with the 자세히 (G-02: 일정 rows only).
  const eventShown = !isRepeat && !!row && rowMark(row) === 'event';
  useEffect(() => { if (eventShown) void import('../../../../lib/flow/task-unit/model/event').catch(() => {}); }, [eventShown]);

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
  const titleField = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (titleField.current) return observeText(titleField.current);
  }, []);
  useLayoutEffect(() => {
    if (titleField.current) fitText(titleField.current);
  }, [repTitle, taskTitleDraft]);
  const [repGoalMode, setRepGoalMode] = useState<RecordMode>(() => goalModeFromRepeat(initialDraft?.goal));
  const [repGoal, setRepGoal] = useState<Goal | null>(() => (initialDraft?.goal ? { ...initialDraft.goal } : null));
  const [rule, setRule] = useState<TuRepeatRule>(initialDraft?.rule ?? { freq: 'daily' });
  const [start, setStart] = useState(initialDraft?.start_date ?? effectiveDay);
  const [time, setTime] = useState(initialDraft?.time?.slice(0, 5) ?? '');
  const [ends, setEnds] = useState<TuRepeatEnd>(initialDraft?.ends ?? { kind: 'none' });
  const [folderId, setFolderId] = useState<string | null>(initialDraft?.folder_id ?? null);
  const [items, setItems] = useState<RepeatItem[]>(initialDraft?.checklist ?? []);
  // 링크 (묶음 5 2단계): the series' list, edited here and saved 이번부터 with the other series fields.
  const [repLinks, setRepLinks] = useState<TuLink[]>(() => readLinks(initialDraft?.own_values));
  const repLinksRef = useRef<TuLink[]>(repLinks);
  repLinksRef.current = repLinks;
  const [linkAdding, setLinkAdding] = useState(false);
  /** A pasted address in the memo, offered for 3 s as '링크 항목에 넣기'. */
  const [pasteOffer, setPasteOffer] = useState<string | null>(null);
  useEffect(() => {
    if (!pasteOffer) return;
    const t = window.setTimeout(() => setPasteOffer(null), 3000);
    return () => window.clearTimeout(t);
  }, [pasteOffer]);
  const [afterOpen, setAfterOpen] = useState(false);
  const [memo, setMemo] = useState(initialDraft?.memo ?? '');
  const [notifyOff, setNotifyOff] = useState(initialDraft?.notify_off ?? false);
  const [repExtras, setRepExtras] = useState<TuExtraTextValues>(() =>
    resolveRepeatExtras(initialDraft),
  );
  const repExtrasRef = useRef<TuExtraTextValues>(repExtras);
  repExtrasRef.current = repExtras;
  const extraComposingRef = useRef(false);
  const detailComposingRef = useRef(false);
  const [openSec, setOpenSec] = useState<'when' | 'folder' | null>(null);
  /** 메뉴 2차: 날짜·시간 being picked; '적용 · 이번 회차부터' saves it once (a typed date changes on every key). */
  const [whenDraft, setWhenDraft] = useState<{ start: string; time: string } | null>(null);
  const [ruleSheetOpen, setRuleSheetOpen] = useState(false);
  const [pauseSheetOpen, setPauseSheetOpen] = useState(false);
  /** The 찾기 창 of '폴더' (a task's: it moves the task; a repeat's: it sets the series' folder like the other fields). */
  const [folderFind, setFolderFind] = useState(false);
  const [confirmDanger, setConfirmDanger] = useState<'stop' | 'delete' | null>(null);
  // 자세히 한 뼈대 (묶음 5): '+ 하위 할 일' opens the section; a subtask's own date picker ('따로 정하기').
  // 12/7: the folder row menu's '하위 할 일 추가' asks for the same (subAsk), opened from the first render.
  const subAsk = isRepeat ? 0 : props.subAsk ?? 0;
  const [subOpen, setSubOpen] = useState(subAsk > 0 && subAsk !== subAnswered);
  const [subDateOpen, setSubDateOpen] = useState(false);
  const memoBoxRef = useRef<HTMLDivElement>(null);
  // Repeat memos (결정 #8): '모든 회차' = the series memo, '이번만' = this occurrence's added note. With neither, one '+ 메모'
  // box asks once where its first save goes. occMemoDraft holds the 이번만 text while it is being written.
  const [memoShown, setMemoShown] = useState<{ all: boolean; once: boolean }>({ all: false, once: false });
  const [firstMemo, setFirstMemo] = useState('');
  const firstMemoRef = useRef('');
  const [firstAsk, setFirstAsk] = useState(false);
  // 시각 알림 1단계: this device as the 알림 settings last saw it (no request while 자세히 is open).
  const [alarmDevice] = useState(() => readDeviceNote(store.owner ?? ''));
  const [occMemoDraft, setOccMemoDraft] = useState<string | null>(null);
  // r6 원칙 2 (Codex r5 1): each '이번만' memo box (the round's and a sub-task's) keeps the round version shown when writing
  // starts in it, and every save from it goes with that version (never re-read when it saves). Kept by box and day, so a
  // series split elsewhere meanwhile does not make the save look the version up again (r6 확인, repeat/once-base.ts).
  const [onceBases] = useState(onceBaseBook);
  const saveOccMemoRef = useRef<(text: string, flushStore: boolean) => void>(() => {});
  const chooseFirstMemoRef = useRef<(to: 'all' | 'once', flushStore: boolean) => void>(() => {});
  const occMemoAutosaveRef = useRef<DetailAutosave<string> | null>(null);
  if (!occMemoAutosaveRef.current) {
    occMemoAutosaveRef.current = createDetailAutosave<string>({
      delayMs: DETAIL_AUTOSAVE_MS,
      save(text, meta) { saveOccMemoRef.current(text, meta.reason === 'hide'); },
    });
  }
  const occMemoAutosave = occMemoAutosaveRef.current;
  const firstMemoAutosaveRef = useRef<DetailAutosave<string> | null>(null);
  if (!firstMemoAutosaveRef.current) {
    firstMemoAutosaveRef.current = createDetailAutosave<string>({
      delayMs: DETAIL_AUTOSAVE_MS,
      save(text, meta) {
        if (!text.trim()) return;
        // Leaving before answering keeps the text where a repeat memo always went (모든 회차); otherwise ask once.
        if (meta.reason === 'hide') chooseFirstMemoRef.current('all', true);
        else setFirstAsk(true);
      },
    });
  }
  const firstMemoAutosave = firstMemoAutosaveRef.current;
  useEffect(() => {
    if (!isRepeat) return;
    // Codex detail-move P1 5: once '어디에 둘까요?' shows, the box is no longer dirty, so a flush finds nothing. Leaving (back,
    // page hidden) while it waits saves the text where a repeat memo always went (모든 회차).
    const unanswered = () => {
      if (!firstMemoRef.current.trim()) return false;
      chooseFirstMemoRef.current('all', true);
      return true;
    };
    const off = subscribePageHideFlush(() => {
      const a = occMemoAutosave.flush('hide');
      const b = firstMemoAutosave.flush('hide') || unanswered();
      if (!a && !b) flushStoreNow(store);
    });
    return () => {
      off();
      occMemoAutosave.flush('hide');
      if (!firstMemoAutosave.flush('hide')) unanswered();
    };
  }, [isRepeat, repeatId, repeatDay, store, occMemoAutosave, firstMemoAutosave]);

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
  /** next22 FIX 1d: the screen's values as a repeat row, as they stand (checked and cleaned only when saved). */
  const keepRow = (): TuRepeatDraft => {
    const d = repeatDraftRef.current;
    const goal = d.repGoalMode === 'pct' ? { target: 100, unit: '%' } : d.repGoalMode === 'goal' ? d.repGoal : null;
    const own = { ...repExtrasRef.current, ...(repLinksRef.current.length ? { links: repLinksRef.current } : {}) };
    return {
      title: d.repTitle, rule: d.rule, ends: d.ends, start_date: d.start, time: d.time || null, folder_id: d.folderId,
      memo: d.memo || null, notify_off: d.notifyOff, checklist: d.items,
      ...(goal ? { goal } : {}), ...(Object.keys(own).length ? { own_values: own as TuRepeatDraft['own_values'] } : {}),
    } as TuRepeatDraft;
  };
  const keepIds = (): string[] => {
    const ids = series ? lineageIds(series) : [];
    const opened = openedRef.current?.seriesId;
    return [...new Set(opened ? [...ids, opened] : ids)];
  };
  /** next22 FIX 1d: written synchronously, before any save runs; let go once a command carrying it is on this device. */
  const keepNow = () => {
    if (!isRepeat || !series || store.readOnly || !store.deviceId) return;
    try { writeRepeatKeep(store.owner, store.deviceId, { ids: keepIds(), row: keepRow(), at: Date.now() }); } catch { /* best effort */ }
  };
  if (isRepeat && series && (repeatAutosave.isDirty() || repeatAutosave.isComposing())) keepNow();
  useEffect(() => {
    if (!restoredKeepRef.current) return;
    restoredKeepRef.current = null;
    keepNow();
    repeatAutosave.onInput('keep:' + Date.now(), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isRepeat) return;
    const off = subscribePageHideFlush(() => {
      if (repeatAutosave.isDirty() || repeatAutosave.isComposing() || repeatResaveRef.current || savingRepeatPromiseRef.current) keepNow();
      const flushed = repeatAutosave.flush('hide');
      if (!flushed) flushStoreNow(store);
    });
    return () => {
      off();
      repeatAutosave.flush('hide');
    };
  }, [isRepeat, repeatId, repeatDay, store, repeatAutosave]);

  // 메뉴 2차: the series this screen last saved went away (its 5-second 되돌리기, or 보기·되돌리기 later): the screen shows the
  // series that holds the day again, so the next save does not bring the undone change back.
  // next22 FIX 1c: the refused changes to this repeat. The screen reads all of them (저장 못 함 until the server takes one);
  // a newer one this screen did not send (a reload replayed what the last page typed) takes the screen unless something is
  // being typed; the older ones are let go — the newest carries the whole screen.
  useEffect(() => {
    if (!isRepeat || !series || savingRepeatPromiseRef.current) return;
    const list = heldSplits(series);
    const newest = list.at(-1);
    if (!newest) return;
    for (const h of list) if (!repSentOpsRef.current.includes(h.op.opId)) repSentOpsRef.current = [...repSentOpsRef.current, h.op.opId];
    if (repShownHeldRef.current !== newest.op.opId && !repOwnOpsRef.current.includes(newest.op.opId)
      && !repeatAutosave.isDirty() && !repeatAutosave.isComposing()) {
      repShownHeldRef.current = newest.op.opId;
      const cut = store.getRepeats().find(r => r.id === newest.op.id && !r.deleted_at) ?? series;
      resetRepeatDraft(cut, newest.op.row, newest.op.base);
      for (const h of list) if (!repSentOpsRef.current.includes(h.op.opId)) repSentOpsRef.current = [...repSentOpsRef.current, h.op.opId];
    }
    for (const h of list.slice(0, -1)) void store.discardHeld(h.cmd.cmdId).catch(() => {});
  });

  useEffect(() => {
    if (!isRepeat || !series || savingRepeatPromiseRef.current) return;
    // next22 FIX 1: the series went away because the server turned the change down — what was typed stays on the screen.
    if (repHeld()) return;
    const opened = openedRef.current;
    if (!opened || opened.seriesId === series.id) return;
    const was = repeats.find(r => r.id === opened.seriesId);
    if (was && !was.deleted_at) return;
    resetRepeatDraft(series);
  });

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

  // next14d 6: ‹ 뒤로 on the phone gives focus back to what opened this screen (the line's menu button), not the page.
  const page = useRef<HTMLElement>(null);
  useFocusBack(page, !pane);
  // 12/7: answering subAsk once — the section opens (also on a 자세히 already open) and its own write line takes the focus within
  // the menu's tap, so a phone keyboard comes up as with the chip. A 자세히 drawn again later (달력 | 자세히) is not asked again.
  useLayoutEffect(() => {
    if (!subAsk || subAsk === subAnswered) return;
    if (!subOpen) { setSubOpen(true); return; }
    subAnswered = subAsk;
    const blank = [...(page.current?.querySelectorAll<HTMLTextAreaElement>('[data-v4-dsec="subtasks"] textarea[data-tu-blank="true"]') ?? [])].at(-1);
    if (blank) { blank.focus({ preventScroll: true }); revealLine(blank); }
  });
  const cls = v4.detail + (pane ? ' ' + v4.dpane : '');
  const back = pane ? null : (
    <button type="button" className={v4.dback} disabled={isRepeat && busy}
      onClick={() => (isRepeat ? repeatClose() : actions?.closeDetail())}>‹ {backLabel}</button>
  );

  if (!isRepeat && (!row || row.deleted_at)) {
    return (
      <section ref={page} className={cls} aria-label="자세히" data-v4-detail-page="">
        <header className={v4.dhead}>{back}</header>
        {convertingRef.current ? null : <p className={v4.dnone}>이 할 일은 지워졌습니다.</p>}
      </section>
    );
  }
  if (isRepeat && (!series || series.deleted_at || !occResolution)) {
    return (
      <section ref={page} className={cls} aria-label="반복 자세히" data-v4-detail-page="" data-v4-repeat-detail="">
        <header className={v4.dhead}>{back}</header>
        <p className={v4.dnone}>이 반복은 지워졌습니다.</p>
      </section>
    );
  }

  // ---------- Normal-task derived values ----------
  const taskRow = !isRepeat ? row! : null;
  // 저장 규칙이 거절하는 선택지는 내놓지 않는다: no 마감 on an 일정 or a 기준 날; an open picker closes when a sync adds the marker.
  const dueOk = !!taskRow && dueAllowed(taskRow), dueShownOpen = duePickerOpen(dueOpen, dueOk);
  const place = taskRow ? { do_unit: taskRow.do_unit, do_date: taskRow.do_date, folder_id: taskRow.folder_id, parent_id: taskRow.parent_id } : null;
  const children = taskRow
    ? tasks.filter(t => t.parent_id === taskId && !t.deleted_at).sort((a, b) => (a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : 0))
    : [];
  const root = taskRow ? !taskRow.parent_id : true;
  // 자세히 한 뼈대 (묶음 5): 하는 중 · 하위 (위를 따름 / 따로 정한 날짜).
  const ongoing = taskRow ? ongoingOf(taskRow) : null;
  const isSub = !!taskRow?.parent_id;
  const parentRow = isSub ? tasks.find(t => t.id === taskRow!.parent_id && !t.deleted_at) : undefined;
  let rootRow = parentRow;
  for (let guard = 0; rootRow?.parent_id && guard < 64; guard++) rootRow = tasks.find(t => t.id === rootRow!.parent_id && !t.deleted_at);
  const subOwn = taskRow ? ownDated(taskRow) : false;
  const detailKind: DetailKind = isRepeat ? 'repeat' : isSub ? 'sub' : ongoing ? 'ongoing' : 'task';
  // 시각 알림 r2 (Codex P1-11): a round with its own time (the repeat has none) rings too, so its line shows.
  const roundTime = occResolution?.occurrence && !occResolution.occurrence.deleted_at ? occResolution.occurrence.time : null;
  const timed = taskRow ? !!taskRow.do_time && (root || subOwn) : repeatUnit(rule) === 'day' && (!!time || !!roundTime);
  const taskFolder = taskRow ? folders.find(f => f.id === (isSub ? rootRow?.folder_id : taskRow.folder_id) && !f.deleted_at) : null;
  const extra: TuExtraTextValues = isRepeat ? repExtras : (taskRow ? readExtraTexts(taskRow.own_values) : {});
  // 자세히 정리: 장소 joins the other extras — a row only with a value (or while typing), else a '+' chip.
  const allExtras = [...extraKeysBySection('where'), ...extraKeysBySection('more')];
  // 걸리는 시간 always has its row under 언제; the others are a row only with a value (or while typing), else a '+' chip.
  const shownExtra = allExtras.filter(k => k !== 'duration' && (extra[k] || editingExtra === k));
  const chipExtra = allExtras.filter(k => k !== 'duration' && !shownExtra.includes(k));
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
  // r4 원칙 4: what rings is the server's settings, not a change still on the way.
  const alarmPrefs = notificationPreferences((store.getConfirmedSettings?.() ?? store.getSettings?.())?.notifications as Parameters<typeof notificationPreferences>[0]);
  // 시각 알림 r2 (Codex P1-5, 03 tu_alarm_folder_live_v1/parents_live_v1): nothing rings for a paused Flow — the task's own
  // folder or the folder of any task above it (a Flow's sub-task has no folder of its own), or the repeat's folder.
  const flowPaused = (folderId: string | null | undefined) => !!folderId && !!folders.find(f => f.id === folderId)?.ext?.flow_paused_at;
  let alarmPaused = isRepeat ? flowPaused(occOwner?.folder_id) : false;
  for (let at = taskRow ?? undefined, guard = 0; at && !alarmPaused && guard < 64; guard++) {
    alarmPaused = flowPaused(at.folder_id);
    const up = at.parent_id;
    at = up ? tasks.find(t => t.id === up && !t.deleted_at) : undefined;
  }
  // r5 원칙 6 (Codex r4 P1-15): a change to this task still on this device (offline, not yet answered) is not what the server
  // rings by; the line says so (저장 대기) instead of reading as settled.
  // r6 (Codex r5 9): '알리지 않아요' only when the server holds notify_off. While the screen's copy differs from the server's in
  // what rings it (sending, waiting, or refused and kept here), the line also says 저장 대기.
  const serverKnown = serverAlarmKey !== '?';
  const taskAlarm: AlarmLine | null = !isRepeat && taskRow ? alarmLine({
    day: taskRow.do_date ?? today, time: taskRow.do_unit === 'day' && taskRow.do_date ? taskRow.do_time : null,
    finished: taskRow.status === 'done' ? 'done' : null, paused: alarmPaused,
    itemOff: serverKnown ? serverAlarmKey.startsWith('off|') : taskRow.notify_off, prefs: alarmPrefs, device: alarmDevice,
    waiting: taskWaiting || (serverKnown && serverAlarmKey !== alarmKeyOf(taskRow)),
  }) : null;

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
    // fix1 P1-6: a 하위 할 일 ends through the one 하위 끝내기 (its 끝내기 막대 and the question about the task above).
    if (now.parent_id && now.status === 'open') {
      try { await finishSub(store, taskId, today); }
      catch { setError('저장하지 못했습니다. 다시 시도해 주세요.'); }
      return;
    }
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
      snack(parentDoneSnack(store, taskId, now.title, !isCurrentlyDone, {
        text: doneText(now.title.trim() || '할 일', !isCurrentlyDone),
        undo: { firstOpId: ops[0].opId },
        redoDone: !isCurrentlyDone ? taskId : undefined,
      }));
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

  // Match the row menus. A task keeps partial progress, a repeat changes only the displayed occurrence.
  const skipped = (isRepeat ? occDesc : taskRow)?.status === 'skipped';
  const skipDisabled = isRepeat ? occDisabled : store.readOnly || busy;
  const toggleSkip = async () => {
    if (skipDisabled) return;
    const status = skipped ? 'open' : 'skipped';
    setError('');
    setBusy(true);
    try {
      const op: TuOp = taskRow ? {
        kind: 'task.set', id: taskRow.id, base: taskRow.seq, opId: newOpId(), at: Date.now(), group: 'done',
        value: { status, percent: taskRow.percent === 100 ? 0 : taskRow.percent, done_on: null },
      } : buildOccurrenceEditOp(occOwner!, effectiveDay, { status, percent: 0 }, occurrence);
      await store.commitOps([op]);
      snack({
        text: skipped ? '다시 하기로 했어요.' : isRepeat ? '이번은 안 하기로 했어요.' : '안 하기로 했어요.',
        undo: { firstOpId: op.opId },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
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
  function changeRepeatGoal(nextMode: RecordMode, goal: Goal | null) {
    const next = nextMode === 'check' ? null : nextMode === 'pct' ? { target: 100, unit: '%' } : goal;
    setRepGoalMode(nextMode);
    setRepGoal(next);
    // 메뉴 2차: no '저장' — the goal saves once typing stops, as the title does.
    repeatDraftRef.current = { ...repeatDraftRef.current, repGoalMode: nextMode, repGoal: next };
    repeatAutosave.onInput('goal:' + nextMode + ':' + JSON.stringify(next), false);
  }

  async function commitRepeatForward(opts: { closeAfter: boolean; silentValidation: boolean; flushStore: boolean; notice?: string }) {
    const { closeAfter, silentValidation, flushStore, notice } = opts;
    // 메뉴 2차: a value the save rules turn down is said (the band and '저장 못 함'), also on a quiet autosave.
    const refuse = (text: string) => { if (!silentValidation) setError(text); setRepSaveFail({ text, retry: false }); };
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
    const readAt = Date.now();
    const readIds = keepIds();
    const cleanTitle = snap.repTitle.replace(/[\r\n]+/g, ' ').trim();
    if (!cleanTitle) { refuse('제목을 적어 주세요.'); return; }
    if (clipTuText(cleanTitle, TU_TITLE_LIMIT) !== cleanTitle) {
      refuse('제목은 한 줄에 2,000자까지 적을 수 있습니다.');
      return;
    }
    if (snap.repGoalMode === 'goal' && !snap.repGoal) {
      refuse('목표 숫자와 단위를 적어 주세요.');
      return;
    }
    if (!isTuDate(snap.start) || snap.start < effectiveDayRef.current) {
      refuse('시작할 날짜를 확인해 주세요.');
      return;
    }
    if (snap.ends.kind === 'until' && (!isTuDate(snap.ends.date) || snap.ends.date < snap.start)) {
      refuse('마지막 날은 시작하는 날부터 고를 수 있습니다.');
      return;
    }
    if (snap.ends.kind === 'count' && (!Number.isSafeInteger(snap.ends.count) || snap.ends.count < 1)) {
      refuse('반복 횟수를 확인해 주세요.');
      return;
    }
    const cleanMemo = snap.memo.replace(/\u0000/g, '') || null;
    if (cleanMemo && clipTuText(cleanMemo, TU_MEMO_LIMIT) !== cleanMemo) {
      refuse('메모는 20,000자까지 적을 수 있습니다.');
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
        // next22 FIX 1b (data loss): a change made while an earlier one is turned down is never left only on the screen. The
        // screen holds everything typed, so the next command — cut again from the series this device holds — carries all of
        // it and takes the refused one's place in the save-status list (it is let go only once the new one is on this
        // device). Closing, going back or leaving the app sends it the same way (flush 'hide'). A series refusal is left to
        // the save-status sheet; the next change starts again from that series too.
        const refused = repHeld();
        let replaces: string | null = null;
        if (refused) {
          const cutOp = refused.ops.find(o => o.kind === 'repeat.split');
          const cutId = cutOp?.id ?? refused.ops[0]?.id;
          const from = store.getRepeats().find(r => r.id === cutId && !r.deleted_at);
          if (!from) return;
          // next22 FIX 1d (Codex QA 3rd): the refused split is still shown on this device, so the row read here is not the
          // server's (its seq reads 0 for a repeat another device made). The refused one carried the seq the server had.
          const baseSeq = cutOp?.kind === 'repeat.split' && cutOp.base > 0 ? cutOp.base : from.seq;
          openedRef.current = { seriesId: from.id, baseSeq, awaitingConfirm: baseSeq === 0 };
          autoSavedSigRef.current = null;
          if (heldRetryable(refused)) replaces = refused.cmdId;
          else { repSentOpsRef.current = []; repSentRowsRef.current = []; }
        }
        const letGo = async () => {
          if (!replaces) return;
          const cmdId = replaces;
          replaces = null;
          try { await store.discardHeld(cmdId); } catch { /* it stays in the save-status list; the band keeps reading it */ }
        };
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
          } else {
            // 메뉴 2차 (개발 전 체크 5): nothing is written over the other device's change, and the screen takes its values.
            const now = latest && !latest.deleted_at ? activeSeriesFor(latest, store.getRepeats(), store.getOccurrences(), curEffectiveDay) : undefined;
            if (now && !now.deleted_at) {
              resetRepeatDraft(now);
              snack({ text: REPEAT_CHANGED_ELSEWHERE, duration: 7000 });
              return;
            }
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
        // 링크 (20261202100000): with LINKS_WRITE the detail's list (repLinks) is saved; else the series' list is carried as it is.
        const templateLinks = !repeatExtrasWrite ? undefined
          : LINKS_WRITE ? (repLinksRef.current.length ? repLinksRef.current : undefined)
            : readOwnValues(targetSeries.own_values).links;
        const cleanExtras: TuOwnValues = repeatExtrasWrite
          ? { ...readExtraTexts(repExtrasRef.current), ...(templateLinks ? { links: templateLinks } : {}) }
          : {};
        const hadTemplateExtras = repeatExtrasWrite && Object.keys(readOwnValues(targetSeries.own_values)).length > 0;

        const nextDraft: TuRepeatDraft = {
          title: cleanTitle,
          rule: snap.rule,
          ends: snap.ends,
          start_date: snap.start,
          time: repeatUnit(snap.rule) === 'day' ? snap.time || null : null,
          folder_id: snap.folderId,
          memo: cleanMemo,
          notify_off: snap.notifyOff,
          // 하위 항목 메모 '모든 회차' (20261202100000): cleaned as stored; an empty memo drops the key.
          checklist: snap.items.map(({ memo: itemMemo, ...item }) => {
            const m = itemMemo === undefined ? undefined : cleanItemMemo(itemMemo);
            return { ...item, title: item.title.replace(/[\r\n]+/g, ' ').trim(), ...(m ? { memo: m } : {}) };
          }).filter(item => item.title),
          ...(resolvedGoal ? { goal: resolvedGoal } : {}),
          ...(repeatExtrasWrite && (Object.keys(cleanExtras).length || hadTemplateExtras) ? { own_values: cleanExtras } : {}),
        };

        const liveOccs = store.getOccurrences();
        const targetSchedule = intervalSchedule(targetSeries, liveOccs);
        const cutDay = curEffectiveDay >= targetSeries.start_date && occurrencesBetween(targetSchedule, curEffectiveDay, curEffectiveDay).length > 0
          ? curEffectiveDay
          : (nextOccurrence(targetSchedule, targetSeries.start_date) ?? targetSeries.start_date);
        if (nextDraft.start_date < cutDay) {
          refuse('시작할 날짜를 확인해 주세요.');
          return;
        }

        const effectiveStart = periodOnlyNextStart(nextDraft.rule, nextDraft.start_date);
        const splitDraft: TuRepeatDraft = effectiveStart === nextDraft.start_date ? nextDraft : { ...nextDraft, start_date: effectiveStart };
        if (splitDraft.ends.kind === 'until' && splitDraft.ends.date < splitDraft.start_date) {
          refuse('마지막 날은 시작하는 날부터 고를 수 있습니다.');
          return;
        }
        const splitCut = periodOnlySplitDay(targetSeries, liveOccs, cutDay, nextDraft.start_date, effectiveStart);
        const deferred = Boolean(splitDraft.rule.period_only && effectiveStart > nextDraft.start_date);
        const droppedDays = deferred
          ? periodDroppedOccurrences(targetSeries, liveOccs, cutDay, nextDraft.start_date, effectiveStart)
          : [];
        const deferredNotice = deferred
          ? periodDeferredNotice(splitDraft.rule, effectiveStart, { goal: splitDraft.goal, droppedDays })
          : '';

        if (!closeAfter && repeatDraftMatchesSeries(targetSeries, splitDraft, cutDay, repeatExtrasWrite)) {
          // The screen is back to what the server holds: the refused change is no longer wanted.
          if (replaces) { repSentOpsRef.current = []; repSentRowsRef.current = []; await letGo(); }
          clearRepeatKeep(store.owner, store.deviceId, readIds, readAt);
          setRepSaveFail(null);
          return;
        }

        const sig = normalizedRepeatDraftKey(splitDraft);
        if (closeAfter && autoSavedSigRef.current !== null && autoSavedSigRef.current === sig) {
          closed = true;
          repeatClose();
          return;
        }

        const op = buildRepeatSplitOp(targetSeries, splitCut, splitDraft, effectiveBase, repeatExtrasWrite);
        const watch = { opId: op.opId, repeatId: targetSeries.id, day: splitCut };
        // next22 FIX 1d: a refused change this one carries leaves in the same store write (and so does a replay of the staged
        // copy after a reload); the kept screen values know which command carries them.
        const replacing = replaces;
        stageDetailOp(store, op, watch, undefined, replacing ?? undefined);
        markRepeatKeep(store.owner, store.deviceId, readIds, readAt, op.opId);
        stagedOpId = op.opId;
        watchPromoteSplit(watch);
        // The refused change's series this screen may show goes with it; the screen follows the new one.
        if (replacing && !closeAfter) {
          setActiveTarget({ sourceKey, repeatId: op.newId, day: curEffectiveDay });
          repeatOnRetargetRef.current?.({ repeatId: op.newId, day: curEffectiveDay });
        }
        const commitPromise = store.commitOps([op], undefined, replacing ? { replacesHeld: replacing } : undefined);
        replaces = null;
        if (flushStore) flushStoreNow(store);
        await commitPromise;
        clearStagedDetailOp(store, op.opId);
        clearRepeatKeep(store.owner, store.deviceId, readIds, readAt);
        stagedOpId = null;
        if (replacing) { repSentOpsRef.current = []; repSentRowsRef.current = []; }
        repOwnOpsRef.current = [...repOwnOpsRef.current, op.opId].slice(-20);
        repSentOpsRef.current = [...repSentOpsRef.current, op.opId].slice(-20);
        repSentRowsRef.current = [...new Set([...repSentRowsRef.current, targetSeries.id])].slice(-20);
        await letGo();
        setRepSaveFail(null);
        if (flushStore) flushStoreNow(store);
        const created = store.getRepeats().find(r => r.id === op.newId);
        const confirmedSeq = created && created.seq > 0 && created.groups.change?.d === store.deviceId ? created.seq : 0;
        openedRef.current = { seriesId: op.newId, baseSeq: confirmedSeq, awaitingConfirm: confirmedSeq === 0 };
        autoSavedSigRef.current = sig;
        if (!closeAfter) {
          const nextSchedule = created
            ? intervalSchedule(created, store.getOccurrences())
            : { rule: splitDraft.rule, start_date: splitDraft.start_date, ends: splitDraft.ends, stopped_on: null, deleted_at: null };
          const movedOffCurrentDay = splitDraft.start_date > curEffectiveDay
            || occurrencesBetween(nextSchedule, curEffectiveDay, curEffectiveDay).length === 0;
          if (movedOffCurrentDay) {
            const firstOccDay = nextOccurrence(nextSchedule, splitDraft.start_date) ?? splitDraft.start_date;
            effectiveDayRef.current = firstOccDay;
            setActiveTarget({ sourceKey, repeatId: op.newId, day: firstOccDay });
            if (firstOccDay !== snap.start) {
              setStart(firstOccDay);
              repeatDraftRef.current.start = firstOccDay;
            }
            repeatOnRetargetRef.current?.({ repeatId: op.newId, day: firstOccDay });
          }
          if (deferred || notice) {
            // 메뉴 2차: 날짜·시간 · 반복 규칙 · 폴더 say it once, with 5 seconds of 되돌리기.
            snack({ text: deferred ? deferredNotice : notice!, undo: { firstOpId: op.opId } });
          }
        } else {
          closed = true;
          repeatClose();
          snack({
            text: deferred ? deferredNotice : PROMOTE_APPLIED_NOTICE,
            undo: { firstOpId: op.opId },
          });
        }
      } catch (err) {
        if (stagedOpId) {
          const unloading = flushStore || (typeof document !== 'undefined' && document.visibilityState === 'hidden');
          if (unloading) releaseInFlightDetailOp(store, stagedOpId);
          else clearStagedDetailOp(store, stagedOpId);
        }
        if (!silentValidation) setError(err instanceof Error ? err.message : '반복을 저장하지 못했습니다.');
        setRepSaveFail({ text: REPEAT_SAVE_FAILED, retry: true });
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

  /** 메뉴 2차: the screen's values become `from`'s (after a 되돌리기, or another device's change), and the next save starts there. */
  function resetRepeatDraft(from: TuRepeat, row?: TuRepeatDraft, rowBase?: number) {
    clearRepeatKeep(store.owner, store.deviceId, [from.id, ...(series ? lineageIds(series) : [])], Date.now());
    const day = effectiveDayRef.current < from.start_date ? from.start_date : effectiveDayRef.current;
    const d = row ? { ...row } : { ...getDraft(from, true), start_date: day, ends: remainingEnd(from, day) };
    repeatAutosave.cancel();
    repeatResaveRef.current = null;
    const goalMode = goalModeFromRepeat(d.goal);
    const nextItems = d.checklist ?? [];
    const nextLinks = readLinks(d.own_values);
    const nextExtras = resolveRepeatExtras(d);
    setRepTitle(d.title); setRepGoalMode(goalMode); setRepGoal(d.goal ? { ...d.goal } : null); setRule(d.rule);
    setStart(d.start_date); setTime(d.time?.slice(0, 5) ?? ''); setEnds(d.ends); setFolderId(d.folder_id ?? null);
    setItems(nextItems); setMemo(d.memo ?? ''); setNotifyOff(d.notify_off ?? false);
    setRepLinks(nextLinks); repLinksRef.current = nextLinks; setRepExtras(nextExtras); repExtrasRef.current = nextExtras;
    repeatDraftRef.current = {
      repTitle: d.title, repGoalMode: goalMode, repGoal: d.goal ? { ...d.goal } : null, rule: d.rule, start: d.start_date,
      time: d.time?.slice(0, 5) ?? '', ends: d.ends, folderId: d.folder_id ?? null, items: nextItems, memo: d.memo ?? '', notifyOff: d.notify_off ?? false,
    };
    const baseSeq = rowBase && rowBase > 0 ? rowBase : from.seq;
    openedRef.current = { seriesId: from.id, baseSeq, awaitingConfirm: baseSeq === 0 };
    autoSavedSigRef.current = null;
    setRepSaveFail(null);
    setOpenSec(null);
  }
  /** 메뉴 2차: one change that goes forward from this round, saved now (notice: said with 5 seconds of 되돌리기). */
  /** 메뉴 2차: '적용 · 이번 회차부터' of 날짜·시간 — checked here, then saved once (the box stays open on a refused date). */
  const applyWhen = () => {
    const w = whenDraft;
    if (!w) return;
    if (!isTuDate(w.start) || w.start < effectiveDayRef.current) { setError('시작할 날짜를 확인해 주세요.'); return; }
    setError('');
    setOpenSec(null);
    setWhenDraft(null);
    const nextTime = repeatUnit(repeatDraftRef.current.rule) === 'day' ? w.time : repeatDraftRef.current.time;
    if (w.start === repeatDraftRef.current.start && nextTime === repeatDraftRef.current.time) return;
    setStart(w.start);
    setTime(nextTime);
    repeatDraftRef.current = { ...repeatDraftRef.current, start: w.start, time: nextTime };
    saveRepeatNow(REPEAT_FORWARD_NOTICE(nextTime !== time && w.start === start
      ? (nextTime ? nextTime + '으로 바꿨어요' : '시간을 뺐어요') : '날짜·시간을 바꿨어요'));
  };
  const saveRepeatNow = (notice?: string) => {
    void commitRepeatForward({ closeAfter: false, silentValidation: true, flushStore: false, notice });
  };

  // 12/8: what this device reads the repeat to hold words 그만두기 / 지우기 (the server decides the delete: repeat/stop-day).
  const dangerHeld = () => (series ? repeatRecords(series.id, store.getOccurrences(), store.getRecordNotes(), today, store.getTimeBlocks?.() ?? []) : NO_RECORDS);
  async function runRepeatDanger(kind: 'stop' | 'delete') {
    if (store.readOnly || busy || !series) return;
    repeatAutosave.cancel();
    setBusy(true);
    setError('');
    try {
      const held = dangerHeld();
      const op = kind === 'stop' ? buildStopSeriesOp(series, effectiveDay, today) : buildDeleteRepeatOp(series);
      await store.commitOps([op]);
      repeatClose();
      // r2 P1-4: once the server has a delete, the notice says what it did (it may have stopped one holding a record).
      snack({ text: kind === 'stop' ? '반복을 그만두었어요' : repeatDeletedText(held),
        ...(kind === 'delete' ? { settled: () => repeatDeletedNow(store.getRepeats().find(r => r.id === series.id)) } : {}), undo: { firstOpId: op.opId } });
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
  // 체크 + 제목 한 줄: the circle carries done/open; the status word shows only when it says more than 남음.
  const checkDone = isRepeat ? occDone : taskRow!.status === 'done';
  const checkStatusShown = checkStatusText !== '남음';

  const repeatPartial = Boolean(isRepeat && occurrence && occurrence.percent > 0 && occurrence.percent < 100);
  const showRecordRow = activeRecordView.mode !== 'check' || repeatPartial || !!ongoing;
  const todayRecordText = activeRecordView.mode !== 'check'
    ? amountText(activeRecordView) + (activeRecordView.done ? (endedPart(activeRecordView) ? ' · 여기까지' : ' · 끝냄') : '')
    : `${occurrence?.percent ?? 0}%`;
  const kindDisabled = isRepeat ? repeatDisabled : store.readOnly;
  const kindBoxOpen = kindOpen || taskGoalDraftMode !== null;
  const repeatWhenSummary = `${dayLabel(start)}${repeatUnit(rule) === 'day' && time ? ' ' + time : ''}`;
  const repeatRuleSummary = `${ruleLabel(rule)} · ${ends.kind === 'none' ? '끝 없음' : endSummary(ends)}`;
  const scopeBadge = isRepeat ? <span className={v4.dscope} data-v4-occ-scope="">이번 회차</span> : null;
  // V6: use the completed task's date, or the actual owner and scheduled day of this occurrence.
  const reviewRow = taskRow ?? occOwner;
  const reviewDay = isRepeat ? occurrence?.day : taskRow?.done_on;
  const review: ReviewTarget | null = notesCall && checkDone && reviewDay && reviewRow &&
    canReview(cut, flowStepOf(imports, reviewRow)?.flowId) ? { target: isRepeat ? 'repeat' : 'task', id: reviewRow.id, day: reviewDay } : null;
  const reviewFields = review ? noteFields(noteAt(recordNotes, review.target, review.id, review.day),
    isRepeat ? occurrence?.ext : dayRecords.find(r => r.day === review.day && !r.deleted_at)?.ext) : null;
  const progress = isRepeat
    ? buildRepeatProgressTimeline(series!, repeats, occurrences, today, recordNotes)
    : buildTaskProgressTimeline(taskRow!, dayRecords, today, recordNotes);
  // Only the matching text moves to the editor. Progress, feel and other days stay in the timeline.
  const timeline = review && reviewFields?.note ? progress.flatMap(entry => {
    if (entry.day !== review.day || (entry.note !== reviewFields.note && entry.note !== recordNoteLine(reviewFields))) return [entry];
    const note = recordNoteLine({ ...reviewFields, note: '' });
    return entry.valueLabel || note ? [{ ...entry, note }] : [];
  }) : progress;
  const timelineKey = isRepeat ? `repeat:${series!.id}` : `task:${taskId}`;
  const timelineLimit = pane ? DETAIL_TIMELINE_PC_LIMIT : DETAIL_TIMELINE_PHONE_LIMIT;
  const timelineExpanded = expandedTimelineKey === timelineKey;
  const shownTimeline = timelineExpanded ? timeline : timeline.slice(0, timelineLimit);
  const hiddenTimelineCount = Math.max(0, timeline.length - timelineLimit);

  const titleInput = isRepeat ? (
    <textarea rows={1} ref={titleField} enterKeyHint="done" className={v4.dtitleInput + (checkDone ? ' ' + v4.dtitleDone : '')} aria-label="제목" value={repTitle} disabled={repeatDisabled}
      onCompositionStart={() => repeatAutosave.onCompositionStart()}
      onCompositionEnd={e => {
        const val = e.currentTarget.value.replace(/[\r\n]+/g, ' ');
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
        if (e.key === 'Enter' && !isImeComposing(e, repeatAutosave.isComposing())) e.preventDefault();
      }} />
  ) : (
    <textarea rows={1} ref={titleField} enterKeyHint="done" className={v4.dtitleInput + (checkDone ? ' ' + v4.dtitleDone : '')} aria-label="제목" value={taskTitleDraft} disabled={store.readOnly}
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
        const val = e.currentTarget.value.replace(/[\r\n]+/g, ' ');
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
        const val = e.currentTarget.value.replace(/[\r\n]+/g, ' ');
        const flushed = taskTitleAutosave.onBlur(val);
        if (!taskTitleAutosave.isComposing()) {
          taskTitleEditingRef.current = false;
          if (!flushed) {
            const cleaned = clipTuText(val.replace(/[\r\n]+/g, ' ').trim(), TU_TITLE_LIMIT);
            if (!cleaned) setTaskTitleDraft(store.getTask(taskId)?.title ?? taskRow!.title);
          }
        }
      }} />
  );

  // ---------- 자세히 한 뼈대 (묶음 5, detail-move-v1.html 2·3·5·8절) ----------
  // 체크·제목 → 기록 → 언제 (날짜·시간, 걸리는 시간) → 하위 할 일 → 폴더 → 메모·알림 → 값 있는 추가 항목 → '+' 칩 → 선 아래 복사·지우기.
  const readOnlyAll = isRepeat ? repeatDisabled : store.readOnly;
  const subtasksShown = isRepeat ? items.length > 0 || subOpen : root && (children.length > 0 || subOpen);
  const memoText = isRepeat ? memo : (taskRow!.memo ?? '');
  // 링크 칸 (묶음 5 2단계, LINK-FIELD-PLAN-v1). A task: its own list (task.set 'extra'). A repeat: the series' list (saved
  // 이번부터), or this day's own list when the round already has one (occ.put) — edits go where the shown list lives.
  const occLinksOwn = isRepeat && hasLinksKey(occurrence?.ext?.own_values);
  const shownLinks: TuLink[] = isRepeat ? (occLinksOwn ? readLinks(occurrence?.ext?.own_values) : repLinks) : readLinks(taskRow?.own_values);
  const linksReadOnly = !LINKS_WRITE || (isRepeat ? (occLinksOwn ? occDisabled : repeatDisabled || !repeatExtrasWrite) : store.readOnly);
  const linkGroupShown = shownLinks.length > 0 || (linkAdding && !linksReadOnly);
  // 이어진 일 (묶음 5 2단계): top-level ordinary tasks only (a repeat has no `after`).
  const afterAllowed = AFTER_WRITE && !isRepeat && root && !!taskRow;
  const afterGroupShown = afterAllowed && (afterOpen || afterShown(taskRow!, tasks));
  const afterChipShown = afterAllowed && !afterGroupShown && !store.readOnly;
  const chips = detailChips({
    kind: detailKind, readOnly: readOnlyAll, subtasksShown,
    dueShown: !!taskRow?.due_date || dueShownOpen, noDue: !dueOk, repeatFrom: !!taskRow?.repeat_from,
    // 일정 줄 (event-fix P1-6): an 일정 has no 반복 here (반복 일정 is 2b); saving one made a repeat of a 할 일.
    noRepeat: !!taskRow && rowMark(taskRow) === 'event',
    kindChip: !showRecordRow && !kindBoxOpen && !kindDisabled,
    emptyExtras: chipExtra, extrasLocked: isRepeat && !repeatExtrasWrite,
    hasLink: LINKS_WRITE
      ? linkGroupShown || linksReadOnly
      : extractLinks(memoText).length > 0 || (isRepeat && extractLinks(occurrence?.memo).length > 0),
    afterChip: afterChipShown,
  });
  const runChip = (key: string) => {
    if (key === 'sub') {
      setSubOpen(true);
      if (isRepeat) setItems([...items, { id: newTaskId(), title: '' }]);
    } else if (key === 'due') setDueOpen(true);
    else if (key === 'repeat') openConvertToRepeat();
    else if (key === 'kind') setKindOpen(true);
    else if (key === 'link') {
      if (LINKS_WRITE) { setLinkAdding(true); return; }
      snack({ text: LINK_IN_MEMO_NOTICE });
      memoBoxRef.current?.querySelector('textarea')?.focus();
    } else if (key === 'after') setAfterOpen(true);
    else if (key === 'photo') snack({ text: PHOTO_FILE_NOTICE });
    else setEditingExtra(key);
  };
  const head = (text: ReactNode, group: string, note?: ReactNode) => (
    <div className={dd.ghead} data-v4-detail-group={group}>{text}{note}</div>
  );
  const label = (text: string, icon: DetailIconName, key = text) => (
    <span className={v4.dl + ' ' + dd.lab} data-v4-detail-label={key}><Lab icon={icon} text={text} /></span>
  );
  // 시각 알림 1단계 (mockup v2 3장): '13:50에 알려 줘요 (10분 전)' with its switch, or why it does not ring (· 설정 ›).
  const alarmRow = (line: AlarmLine, key: string, name: string, disabled: boolean, flip: () => void) => (
    <div className={v4.drow} data-v4-detail-row={key} data-v4-alarm={line.toggle}>
      {label('알림', 'bell')}
      <span className={v4.dval + (line.toggle === 'on' && !line.link ? '' : ' ' + v4.dmute)}>
        {line.text}
        {line.link && <> · <button type="button" className={dd.alarmLink} data-v4-alarm-settings="" onClick={openNotifySettings}>설정 ›</button></>}
        {line.sub && <span className={dd.alarmSub}>{line.sub}</span>}
      </span>
      {line.toggle !== 'none' && (
        <button type="button" role="switch" className={v4.dtg} aria-label={name} aria-checked={line.toggle === 'on'}
          disabled={disabled || line.toggle === 'disabled'} onClick={flip}><i /></button>
      )}
    </div>
  );
  const extraRow = (key: string) => (
    <ExtraRow
      key={key}
      label={extraLabel(key)}
      icon={EXTRA_ICON[key]}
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
  );

  // 하위 할 일 날짜 (5절): '따로 정하기' gives the subtask its own day; '위를 따르기' (or '날짜 없음' in the picker) puts it back.
  const setSubDate = (when: TuWhen) => {
    const now = store.getTask(taskId);
    if (!now || store.readOnly || !now.parent_id) return;
    setError('');
    if (when.do_unit === 'none' || !when.do_date) {
      if (followsParent(now)) return;
      const op = followParentOp(now, today);
      saveTaskOp(op);
      snack({ text: '위 할 일의 날짜를 따라요', undo: { firstOpId: op.opId } });
      return;
    }
    let op: TuOp;
    try { op = ownDateOp(now, when, today); } catch (e) { setError(e instanceof Error ? e.message : '날짜를 골라 주세요.'); return; }
    saveTaskOp(op);
    snack({ text: '날짜를 따로 정했어요', sub: whenLabel(when), undo: { firstOpId: op.opId } });
  };

  const detachSub = async () => {
    const now = store.getTask(taskId);
    if (!now || store.readOnly || !now.parent_id) return;
    setError('');
    try {
      const ops = detachTask(store, now, today);
      if (!ops.length) return;
      await store.commitOps(ops);
      snack({ text: '하위 할 일을 따로 떼어 냈어요', undo: { firstOpId: ops[0].opId } });
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장하지 못했습니다. 다시 시도해 주세요.');
    }
  };

  // r6 원칙 2 (Codex r5 1): a box showing the server's text (no draft of its own) takes the round version on screen when writing
  // starts in it (focus); a box with a draft keeps the version it took, even if the round has moved to another series since.
  const seeOnce = (box: string) => onceBases.see(box, effectiveDayRef.current, occurrence);
  const onceBase = (box: string) => onceBases.base(box, effectiveDayRef.current);
  // 반복 메모 (결정 #8): '이번만' is this occurrence's own note, saved with occ.put; '+ 메모' asks once where its first save goes.
  const saveOccMemo = (text: string, flushStore: boolean) => {
    if (!occOwner || occDisabled) return;
    const day = effectiveDayRef.current;
    const cur = store.getOccurrences().find(o => o.repeat_id === occOwner.id && o.day === day);
    const clean = text.replace(/\u0000/g, '');
    const next = clean.trim() ? clean : null;
    if ((cur?.memo ?? null) === next) {
      if (flushStore) flushStoreNow(store);
      return;
    }
    let op: TuOp;
    try { op = buildOccurrenceEditOp(occOwner, day, { memo: next }, cur, onceBase('memo')); }
    catch (err) { setError(err instanceof Error ? err.message : '저장하지 못했습니다. 다시 시도해 주세요.'); return; }
    saveTaskOp(op, flushStore, true);
  };
  saveOccMemoRef.current = saveOccMemo;
  const chooseFirstMemo = (to: 'all' | 'once', flushStore: boolean) => {
    const text = firstMemoRef.current;
    firstMemoAutosave.cancel();
    setFirstAsk(false);
    if (!text.trim()) return;
    firstMemoRef.current = '';
    setFirstMemo('');
    if (to === 'all') {
      setMemo(text);
      repeatDraftRef.current.memo = text;
      setMemoShown(m => ({ ...m, all: true }));
      void commitRepeatForward({ closeAfter: false, silentValidation: true, flushStore });
    } else {
      setOccMemoDraft(text);
      setMemoShown(m => ({ ...m, once: true }));
      saveOccMemo(text, flushStore);
    }
  };
  chooseFirstMemoRef.current = chooseFirstMemo;
  const occDay = Number(effectiveDay.slice(5, 7)) + '/' + Number(effectiveDay.slice(8));
  const allMemoShown = memoShown.all || !!initialDraft?.memo || !!memo;
  const onceMemoShown = memoShown.once || !!occurrence?.memo || occMemoDraft !== null;
  const composingOf = (e: { nativeEvent: unknown }) => Boolean((e.nativeEvent as { isComposing?: boolean }).isComposing);

  // ---------- 링크 칸 (묶음 5 2단계, LINK-FIELD-PLAN-v1): shownLinks / linksReadOnly are set above the chips. ----------
  const changeLinks = (next: TuLink[]) => {
    if (linksReadOnly) return;
    setError('');
    const added = next.length > shownLinks.length;
    const text = added ? '링크를 넣었어요' : next.length < shownLinks.length ? '링크를 지웠어요' : '링크를 바꿨어요';
    if (!isRepeat) {
      const op = taskLinksOp(store.getTask(taskId), next);
      if (!op) return;
      saveTaskOp(op, false, true);
      snack({ text, undo: { firstOpId: op.opId } });
    } else if (occLinksOwn && occOwner) {
      const day = effectiveDayRef.current;
      const cur = store.getOccurrences().find(o => o.repeat_id === occOwner.id && o.day === day);
      let op: TuOp | null;
      try { op = occurrenceLinksOp(occOwner, day, cur, next); }
      catch (err) { setError(err instanceof Error ? err.message : '저장하지 못했습니다. 다시 시도해 주세요.'); return; }
      if (!op) return;
      saveTaskOp(op, false, true);
      snack({ text, undo: { firstOpId: op.opId } });
    } else {
      repLinksRef.current = next;
      setRepLinks(next);
      void commitRepeatForward({ closeAfter: false, silentValidation: true, flushStore: false });
      snack({ text });
    }
  };
  // Pasting an address into the memo offers it as a link item for 3 s (the memo text stays).
  const onMemoPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (linksReadOnly || shownLinks.length >= LINK_LIMITS.count) return;
    const target = e.target as HTMLElement | null;
    if (!target || target.tagName !== 'TEXTAREA') return;
    const url = extractLinks(e.clipboardData?.getData('text') ?? '')[0]?.href;
    if (url && !shownLinks.some(l => l.url === url)) setPasteOffer(url);
  };

  // ---------- 하위 항목 메모 (묶음 5 2단계, 답 8) ----------
  const onceItemMemos = isRepeat ? readItemMemos(occurrence?.ext?.own_values) : {};
  const setItemAllMemo = (itemId: string, text: string) => {
    const nextItems = repeatDraftRef.current.items.map(v => (v.id === itemId ? { ...v, memo: text } : v));
    setItems(nextItems);
    repeatDraftRef.current.items = nextItems;
  };
  const saveItemOnceMemo = (itemId: string, text: string, flushStore: boolean) => {
    if (!occOwner || occDisabled) return;
    const day = effectiveDayRef.current;
    const cur = store.getOccurrences().find(o => o.repeat_id === occOwner.id && o.day === day);
    let op: TuOp | null;
    try { op = occurrenceItemMemoOp(occOwner, day, cur, itemId, text, undefined, onceBase('item:' + itemId)); }
    catch (err) { setError(err instanceof Error ? err.message : '저장하지 못했습니다. 다시 시도해 주세요.'); return; }
    if (!op) { if (flushStore) flushStoreNow(store); return; }
    saveTaskOp(op, flushStore, true);
  };
  const itemMemoRow = (item: RepeatItem) => {
    if (!ITEM_MEMO_WRITE) {
      const all = item.memo ? cleanItemMemo(item.memo) : undefined, once = onceItemMemos[item.id];
      return (all || once) ? (
        <>
          {all && <p className={s.itemMemo} data-v4-item-memo="all">{all}</p>}
          {once && <p className={s.itemMemo} data-v4-item-memo="once"><span className={s.memoTag}>이번만</span>{once}</p>}
        </>
      ) : null;
    }
    return (
      <RepeatItemMemo itemId={item.id} itemTitle={item.title} all={item.memo} once={onceItemMemos[item.id]} occDay={occDay}
        allDisabled={repeatDisabled} onceDisabled={occDisabled || !ownerChecklistIds.has(item.id)}
        allInput={(text, composing) => { setItemAllMemo(item.id, text); repeatAutosave.onInput('itemmemo:' + item.id + ':' + text, composing); }}
        allCompositionStart={() => repeatAutosave.onCompositionStart()}
        allCompositionEnd={text => { setItemAllMemo(item.id, text); repeatAutosave.onCompositionEnd('itemmemo:' + item.id + ':' + text); }}
        commitAll={(text, flushStore) => { setItemAllMemo(item.id, text); void commitRepeatForward({ closeAfter: false, silentValidation: true, flushStore }); }}
        saveOnce={(text, flushStore) => saveItemOnceMemo(item.id, text, flushStore)} onceFocus={() => seeOnce('item:' + item.id)} />
    );
  };

  const ogWhen = ongoing && taskRow ? ongoingWhenLabel(taskRow, today) : null;
  const ongoingRecordedToday = dayRecords.some(r => r.day === today && !r.deleted_at);
  const badges = isRepeat ? <><span className={dd.badge} data-v4-rule-badge="">{ruleLabel(rule)}</span>{scopeBadge}</>
    : ongoing ? <>
      <span className={dd.badge + ' ' + dd.badgeFlow} data-v4-ongoing-badge="">{ongoing.mode === 'paused' ? '잠시 멈춤' : '하는 중'}</span>
      <span className={dd.badge} data-v4-ongoing-since="">{ongoingSinceText(ongoing.started_on, today, daysBetween)}</span></>
      : isSub ? <span className={dd.badge} data-v4-sub-badge="">하위</span> : null;

  const kindToggle = (
    <button type="button" className={v4.dkind} data-v4-kind-toggle="" aria-expanded={kindBoxOpen}
      disabled={kindDisabled} onClick={() => {
        if (kindBoxOpen) { setKindOpen(false); setTaskGoalDraftMode(null); } else setKindOpen(true);
      }}>종류 {kindBoxOpen ? '▴' : '▾'}</button>
  );
  // 다음 묶음 C⑤: a 하위 할 일 has no record window; its latest line shows here and 기록하기 opens the task above's window.
  const subLine = isSub && !isRepeat ? gatherRecords(store, windowTarget(store, taskId)?.rootId ?? taskId, today).find(l => l.id === taskId) : undefined;
  const recordSection = (review || isSub || showRecordRow || kindBoxOpen || timeline.length > 0) && (
    <>
      {head(isSub ? '이 단계 기록' : '기록', 'record')}
      <div className={v4.dsec} data-v4-dsec="record">
        {isSub && (
          <div className={v4.drow + ' ' + v4.duncheck} data-v4-detail-row="record" data-v4-sub-record="">
            <span className={v4.dval + (subLine ? '' : ' ' + v4.dmute)} data-record-today="">
              {subLine ? slashDay(subLine.day) + ' · ' + subLine.text : '아직 기록이 없어요'}</span>
            <button type="button" className={v4.duncheckBtn} data-record-open="" disabled={store.readOnly}
              onClick={() => setRecordSheetOpen(true)}>기록하기 ›</button>
            {showRecordRow && kindToggle}
          </div>
        )}
        {!isSub && showRecordRow && (
          <div className={v4.drow + ' ' + v4.duncheck} data-v4-detail-row="record">
            {label('오늘 기록', 'rec')}
            <span className={v4.dval} data-record-today="">
              {activeRecordView.timerStartedAt != null ? <RecordMeta view={activeRecordView} />
                : ongoing && activeRecordView.mode === 'check' ? (ongoingRecordedToday ? '오늘 기록함' : '아직 없음') : todayRecordText}
            </span>
            {(activeRecordView.mode !== 'check' || ongoing) && (
              <button type="button" className={v4.duncheckBtn} data-record-open=""
                disabled={isRepeat ? occDisabled : store.readOnly} onClick={() => {
                  if (isRepeat && occOwner) {
                    setPinnedRepeatRecord({ repeat: occOwner, day: effectiveDay, occurrence, unit: occUnit });
                  }
                  setRecordSheetOpen(true);
                }}>{ongoing ? '기록하기' : '기록 바꾸기'}</button>
            )}
            {kindToggle}
          </div>
        )}
        {!showRecordRow && kindBoxOpen && (
          <button type="button" className={v4.drow} data-v4-detail-row="goal" aria-expanded="true"
            onClick={() => { setKindOpen(false); setTaskGoalDraftMode(null); }}>
            {label('기록 종류', 'rec')}
            <span className={v4.dval + (activeGoalMode === 'check' ? ' ' + v4.dmute : '')}>{goalSummaryText(activeGoalMode, activeGoal)}</span>
            <span aria-hidden="true">▴</span>
          </button>
        )}
        {kindBoxOpen && (
          <div className={v4.dgoal} data-v4-kind-box="">
            <GoalEditor
              key={isRepeat ? repeatId : `${normalRecordView!.mode}:${JSON.stringify(normalRecordView!.goal)}`}
              mode={activeGoalMode}
              goal={activeGoal}
              period={isRepeat ? repeatRecordPeriod : 'task'}
              repeatLabel={isRepeat ? ruleLabel(rule) : null}
              liveGoal={isRepeat}
              onChange={isRepeat ? changeRepeatGoal : changeTaskGoal}
              disabled={kindDisabled}
            />
          </div>
        )}

        {review && <FlowLineRow key={JSON.stringify([store.owner, review.target, review.id, review.day])}
          taskId={review.id} store={store} target={review} canPublish
          readOnly={store.readOnly || store.durable === false || !(props.progressNotesWrite ?? PROGRESS_NOTES_WRITE)} />}
        {!isSub && timeline.length > 0 && (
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
    </>
  );

  const lateNote = taskRow && isSub && subOwn ? lateSubNote(taskRow, parentRow) : null;
  const subWhen = taskRow && isSub && (subOwn ? (
    <div className={v4.drow} data-v4-detail-row="when" data-v4-sub-date="own">
      {label('날짜·시간', 'cal')}
      <button type="button" className={dd.valBtn} aria-expanded={subDateOpen} disabled={store.readOnly}
        onClick={() => setSubDateOpen(!subDateOpen)}>{whenLabel(taskRow)}<small className={dd.cap}>따로 정한 날짜</small>
        {/* 12/4 rule A (mockup s11 가): after the task's deadline — a hint only, saving is not blocked. */}
        {lateNote && <small className={dd.cap} data-v4-sub-late="">{lateNote}</small>}</button>
      <button type="button" className={dd.act} data-v4-sub-follow="" disabled={store.readOnly}
        onClick={() => setSubDate({ do_unit: 'none', do_date: null, do_time: null })}>위 할 일 날짜 따르기</button>
    </div>
  ) : (
    <div className={v4.drow} data-v4-detail-row="when" data-v4-sub-date="follow">
      {label('날짜', 'cal')}
      <span className={v4.dval}>위를 따라요<small className={dd.cap}>{(rootRow ? whenLabel(rootRow) + ' · ' : '') + '위 할 일과 같이 움직여요'}</small></span>
      <button type="button" className={dd.act} data-v4-sub-own="" aria-expanded={subDateOpen} disabled={store.readOnly}
        onClick={() => setSubDateOpen(!subDateOpen)}>따로 정하기</button>
    </div>
  ));

  const repeatMemos = (
    <>
      {allMemoShown && (
        <>
          <div className={v4.drow} data-v4-detail-row="memo">{label('모든 회차', 'memo')}</div>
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
                repeatAutosave.onInput('memo:' + val, composingOf(e));
              }} />
          </div>
        </>
      )}
      {onceMemoShown && (
        <>
          <div className={v4.drow} data-v4-detail-row="memo-once">{label('이번만 · ' + occDay, 'memo', '이번만')}</div>
          <div className={v4.dmemo}>
            <textarea className={s.detailMemo} aria-label="이번만 메모" placeholder={occDay + '에만 보여요'} data-v4-occ-memo=""
              value={occMemoDraft ?? occurrence?.memo ?? ''} disabled={occDisabled}
              onFocus={() => { if (occMemoDraft === null) seeOnce('memo'); }}
              onCompositionStart={() => occMemoAutosave.onCompositionStart()}
              onCompositionEnd={e => { const val = e.currentTarget.value; setOccMemoDraft(val); occMemoAutosave.onCompositionEnd(val); }}
              onChange={e => { const val = e.target.value; setOccMemoDraft(val); occMemoAutosave.onInput(val, composingOf(e)); }}
              onBlur={e => { occMemoAutosave.onBlur(e.currentTarget.value); }} />
          </div>
        </>
      )}
      {!allMemoShown && !onceMemoShown && (
        <>
          <div className={v4.drow} data-v4-detail-row="memo">{label('메모', 'memo')}</div>
          <div className={v4.dmemo}>
            <textarea className={s.detailMemo} aria-label="메모" placeholder="+ 메모" data-v4-memo-first="" value={firstMemo}
              disabled={repeatDisabled && occDisabled}
              onFocus={() => { if (occMemoDraft === null) seeOnce('memo'); }}
              onCompositionStart={() => firstMemoAutosave.onCompositionStart()}
              onCompositionEnd={e => { const val = e.currentTarget.value; firstMemoRef.current = val; setFirstMemo(val); firstMemoAutosave.onCompositionEnd(val); }}
              onChange={e => { const val = e.target.value; firstMemoRef.current = val; setFirstMemo(val); firstMemoAutosave.onInput(val, composingOf(e)); }}
              onBlur={e => { firstMemoAutosave.onBlur(e.currentTarget.value); }} />
          </div>
          {firstAsk && firstMemo.trim() && (
            <div className={dd.memoAsk} role="group" aria-label="메모를 어디에 둘까요" data-v4-memo-ask="">
              <span>어디에 둘까요?</span>
              <button type="button" data-v4-memo-to="all" disabled={repeatDisabled} onMouseDown={e => e.preventDefault()}
                onClick={() => chooseFirstMemo('all', false)}>모든 회차에</button>
              <button type="button" data-v4-memo-to="once" disabled={occDisabled} onMouseDown={e => e.preventDefault()}
                onClick={() => chooseFirstMemo('once', false)}>이번만({occDay})</button>
            </div>
          )}
        </>
      )}
      {allMemoShown !== onceMemoShown && (
        <button type="button" className={dd.addMemo} data-v4-memo-add={allMemoShown ? 'once' : 'all'}
          disabled={allMemoShown ? occDisabled : repeatDisabled}
          onClick={() => setMemoShown(m => (allMemoShown ? { ...m, once: true } : { ...m, all: true }))}>
          {allMemoShown ? '+ 이번만 메모' : '+ 모든 회차 메모'}</button>
      )}
    </>
  );

  const body = (
    <>
      {isRepeat && <p className={s.detailNote} data-v4-repeat-detail-note="">{detailApplyNote(effectiveDay)}</p>}

      {/* 1. 체크 + 제목 (하위: 위 제목 ›), 뱃지 (하는 중 · 시작 11/28 · 4일째 / 반복 규칙 · 이번 회차 / 하위) */}
      <div className={dd.top} data-v4-dsec="title">
        {isSub && <div className={dd.crumb} data-v4-detail-crumb="">{(parentRow?.title.trim() || '제목 없음') + ' ›'}</div>}
        <div className={v4.drow + ' ' + v4.dtitleRow} data-v4-detail-row="title">
          {isRepeat ? (
            <button type="button" className={v4.dcheck} data-v4-occ-check="" aria-pressed={checkDone}
              aria-label={taskActionLabel(repTitle, occDone ? '이번 회차 끝냄 취소' : '이번 회차 끝내기')} disabled={occDisabled}
              onClick={() => void toggleRepeatDone()}><span aria-hidden="true">✓</span></button>
          ) : (
            rowMark(taskRow) === 'event' ? <EventMark className={v4.dcheck} />
            : checkless(taskRow) ? <BaseDayMark className={v4.dcheck} />
            : <button type="button" className={v4.dcheck} aria-pressed={checkDone}
              {...(checkDone ? { 'data-v4-uncheck': '' } : { 'data-v4-check': '' })}
              data-tu-check="" aria-label={taskActionLabel(taskTitleDraft, checkDone ? '끝냄 취소' : '끝내기')}
              disabled={store.readOnly || busy} onClick={() => void toggleNormalDone()}><span aria-hidden="true">✓</span></button>
          )}
          {titleInput}
          {checkStatusShown && <span className={v4.dstatus} data-v4-check-status="">{checkStatusText}</span>}
          {(isRepeat || !checkless(taskRow)) && (
            <button type="button" className={dd.act} data-v4-detail-skip="" aria-pressed={skipped}
              disabled={skipDisabled} onClick={toggleSkip}>{skipped ? '다시 하기' : isRepeat ? '이번은 안 함' : '안 함'}</button>
          )}
        </div>
        {badges && <div className={dd.badges} data-v4-detail-badges="">{badges}</div>}
      </div>

      {/* 2. 기록 (하는 중: 기록 카드가 맨 위; 하위 할 일은 '이 단계 기록'을 언제 아래에) */}
      {!isSub && recordSection}

      {/* 3. 언제: 날짜·시간 (반복: 반복 규칙과 끝), 마감, 걸리는 시간 */}
      {head('언제', 'when')}
      <div className={v4.dsec} data-v4-dsec="when">
        {detailBlock && actions && row?.status === 'open' && <button type="button" className={v4.drow}
          data-v4-detail-row="block-time" disabled={store.readOnly} onClick={() => actions.openBlockWhen(detailBlock)}>
          {label('이 칸 시간', 'cal')}
          <span className={v4.dval}>다른 시간으로 바꾸기</span><span aria-hidden="true">›</span>
        </button>}
        {isRepeat ? (
          <>
            <button type="button" className={v4.drow} data-v4-detail-row="when" aria-expanded={openSec === 'when'}
              disabled={repeatDisabled} onClick={() => {
                if (openSec === 'when') { setOpenSec(null); setWhenDraft(null); return; }
                setWhenDraft({ start, time });
                setOpenSec('when');
              }}>
              {label('날짜·시간', 'cal')}
              <span className={v4.dval}>{repeatWhenSummary}</span>
              <span aria-hidden="true">›</span>
            </button>
            {openSec === 'when' && whenDraft && (
              <div className={s.detailExpand} data-v4-rsec-when="">
                <label className={s.fieldRow}>시작하는 날<input type="date" required value={whenDraft.start} min={effectiveDay} onChange={e => { const val = e.target.value; setWhenDraft(w => w && { ...w, start: val }); }} /></label>
                {periodStartLabel(rule, periodOnlyNextStart(rule, whenDraft.start), effectiveDay) && <small className={s.memoHint} data-tu-period-start="">{periodStartLabel(rule, periodOnlyNextStart(rule, whenDraft.start), effectiveDay)}</small>}
                {repeatUnit(rule) === 'day' && (
                  <div className={s.fieldRow}>
                    <span>시간</span>
                    <input type="time" aria-label="시간" value={whenDraft.time} onChange={e => { const val = e.target.value; setWhenDraft(w => w && { ...w, time: val }); }} />
                    {whenDraft.time && <button type="button" className={s.btnSecondary} onClick={() => setWhenDraft(w => w && { ...w, time: '' })}>시간 없음</button>}
                  </div>
                )}
                <div className={dd.applyRow}>
                  <button type="button" className={dd.applyBtn} data-v4-rsec-when-apply="" disabled={repeatDisabled} onClick={applyWhen}>적용 · 이번 회차부터</button>
                  <button type="button" className={s.btnSecondary} data-v4-rsec-when-cancel="" onClick={() => { setOpenSec(null); setWhenDraft(null); }}>취소</button>
                </div>
              </div>
            )}

            <button type="button" className={v4.drow} data-v4-detail-row="repeat-rule" aria-expanded={ruleSheetOpen}
              disabled={repeatDisabled} onClick={() => setRuleSheetOpen(true)}>
              {label('반복 규칙', 'rule')}
              <span className={v4.dval} data-v4-rule-summary="">{repeatRuleSummary}</span>
              <span aria-hidden="true">›</span>
            </button>
            {!pastRule && (
              <button type="button" className={v4.drow} data-v4-detail-row="repeat-pause" data-v4-repeat-pause-open=""
                disabled={repeatDisabled} onClick={() => setPauseSheetOpen(true)}>
                {label('쉬는 기간', 'cal')}
                <span className={v4.dval + ' ' + v4.dmute}>+ 추가</span>
                <span aria-hidden="true">›</span>
              </button>
            )}
          </>
        ) : (
          <>
            {isSub ? subWhen : whenLockedInDetail(taskRow!, today) ? (
              <>
                <div className={v4.drow} data-v4-detail-row="when" data-v4-when-locked="">
                  {label('날짜·시간', 'cal')}
                  <span className={v4.dval + ' ' + v4.dmute}>{whenLabel(taskRow!)} · 지난 날</span>
                  <span aria-hidden="true">🔒</span>
                </div>
                <p className={v4.pastNote}>날짜는 밀린 일에서 바꿉니다. <button type="button" onClick={() => { actions?.closeDetail(); openOverdue(); }}>밀린 일 열기 ›</button></p>
              </>
            ) : (
              <button type="button" className={v4.drow} data-v4-detail-row="when" onClick={() => actions?.transfer(taskId, 'move')}>
                {label('날짜·시간', 'cal')}
                <span className={v4.dval}>{ogWhen?.past ? <span className={dd.past} data-v4-ongoing-when="past">{ogWhen.text}</span> : whenLabel(taskRow!)}</span>
                <span aria-hidden="true">›</span>
              </button>
            )}
            {isSub && subDateOpen && (
              <DateSheet value={subOwn ? taskRow!.do_date : null} commitTimeOnly={subOwn}
                when={subOwn ? { do_unit: taskRow!.do_unit, do_date: taskRow!.do_date, do_time: taskRow!.do_time } : undefined}
                chooseWhen={when => { setSubDateOpen(false); setSubDate(when); }} />
            )}
            {(taskRow!.due_date || dueShownOpen) && (
              <button type="button" className={v4.drow} data-v4-detail-row="due" aria-expanded={dueShownOpen} onClick={() => setDueOpen(!dueShownOpen)}>
                {label('마감', 'due')}
                <span className={v4.dval + (taskRow!.due_date ? '' : ' ' + v4.dmute)}>{taskRow!.due_date ? dayLabel(taskRow!.due_date) : '없음'}</span>
                <span aria-hidden="true">›</span>
              </button>
            )}
            {dueShownOpen && <DateSheet due value={taskRow!.due_date} choose={value => { setDueOpen(false); setDue(value); }} />}
            {taskRow!.repeat_from && (
              <button type="button" className={v4.drow} data-v4-detail-row="repeat" disabled={!root || store.readOnly} onClick={openConvertToRepeat}>
                {label('반복', 'rule')}
                <span className={v4.dval + ' ' + v4.dmute}>반복에서 만든 일</span>
                <span aria-hidden="true">›</span>
              </button>
            )}
          </>
        )}
        {!(isRepeat && !repeatExtrasWrite) && extraRow('duration')}
      </div>
      {isSub && recordSection}

      {/* 4. 하위 할 일 (있을 때; 없으면 '+ 하위 할 일' 칩) */}
      {subtasksShown && (
        <>
          {head(<>하위 할 일 <small>{isRepeat ? `${doneChecklistCount}/${items.length}` : `${children.filter(c => c.status === 'done').length}/${children.length}`}</small></>,
            'subtasks', isRepeat ? <span className={dd.gnote}>회차마다 새로 체크</span> : undefined)}
          <div className={v4.dsec} data-v4-dsec="subtasks">
            {isRepeat ? (
            <div className={s.subList}>
              {items.map((item, i) => (
                <div key={item.id}>
                <div className={s.subItem}>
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
                      onClick={() => {
                        const nextItems = repeatDraftRef.current.items.filter(v => v.id !== item.id);
                        setItems(nextItems);
                        repeatDraftRef.current.items = nextItems;
                        saveRepeatNow();
                      }}>✕</button>
                  )}
                </div>
                {itemMemoRow(item)}
                </div>
              ))}
              {!repeatDisabled && (
                <button type="button" className={s.subAdd} onClick={() => setItems([...items, { id: newTaskId(), title: '' }])}>+ 하위 할 일</button>
              )}
            </div>
            ) : (
              <div className={v4.dsub}>
                <TuLineList store={store} ids={children.map(c => c.id)} place={{ ...place!, parent_id: taskId }} showBlank blankPlaceholder="+ 하위 할 일 추가"
                  focusBlank={subOpen && children.length === 0} onMenu={actions?.openMenu ?? noop} />
              </div>
            )}
          </div>
        </>
      )}

      {/* 5. 폴더: a subtask follows the folder of the task above it. */}
      {isSub ? <>
        {head('폴더', 'where')}
        <div className={v4.dsec} data-v4-dsec="where">
          <button type="button" className={v4.drow} data-v4-detail-row="folder" disabled>
            {label('폴더', 'folder')}
            <span className={v4.dval}>{taskFolder?.title ?? '폴더 없음'}<small className={dd.alarmSub}>위 할 일과 같은 폴더를 써요</small></span>
          </button>
        </div>
      </> : (
        <>
          {head('폴더', 'where')}
          <div className={v4.dsec} data-v4-dsec="where">
            <button type="button" className={v4.drow} data-v4-detail-row="folder" aria-expanded={folderFind}
              disabled={isRepeat ? repeatDisabled : store.readOnly || !actions} data-v4-rsec-folder-btn={isRepeat ? '' : undefined}
              onClick={() => setFolderFind(!folderFind)}>
              {label('폴더', 'folder')}
              <span className={v4.dval + ((isRepeat ? selectedFolder : taskFolder) ? '' : ' ' + v4.dmute)}>{(isRepeat ? selectedFolder : taskFolder)?.title ?? '폴더 없음'}</span>
              <span aria-hidden="true">›</span>
            </button>
            {folderFind && (isRepeat ? (
              <FolderChooser store={store} folders={folders} tasks={tasks} value={folderId} def={folderId} title="폴더 바꾸기" label="폴더"
                choose={id => {
                  setFolderFind(false);
                  if (id === repeatDraftRef.current.folderId) return;
                  setFolderId(id);
                  repeatDraftRef.current.folderId = id;
                  const name = id ? liveFolders.find(f => f.id === id)?.title : null;
                  saveRepeatNow(REPEAT_FORWARD_NOTICE(name ? '‘' + name + '’ 폴더로 바꿨어요' : '폴더를 뺐어요'));
                }} />
            ) : taskRow && (
              <FolderChooser store={store} folders={folders} tasks={tasks} value={taskRow.folder_id} def={taskRow.folder_id} title="폴더 바꾸기" label="폴더"
                choose={id => { setFolderFind(false); if (id !== taskRow.folder_id) actions?.toFolder(taskId, id); }} />
            ))}
          </div>

        </>
      )}
      {/* 6. 메모·알림 (반복: '모든 회차' · '이번만' 두 메모) */}
      {head(timed || isSub ? '메모·알림' : '메모', 'notes')}
      <div className={v4.dsec} data-v4-dsec="notes" ref={memoBoxRef} onPasteCapture={onMemoPaste}>
        {isRepeat ? repeatMemos : (
          <>
            <div className={v4.drow} data-v4-detail-row="memo">{label('메모', 'memo')}</div>
            <div className={v4.dmemo}>
              <MemoBox id={taskId} store={store} memo={taskRow!.memo} open={false} close={noop}
                place={() => ({ ...place!, do_time: taskRow!.do_time, due_date: taskRow!.due_date, sort_key: taskRow!.sort_key })} onEditing={noop} />
            </div>
          </>
        )}
        {isSub && !timed && <div className={v4.drow} data-v4-detail-row="notify" aria-disabled="true">
          {label('알림', 'bell')}<span className={v4.dval + ' ' + v4.dmute}>시간을 정하면 알려 드려요</span>
        </div>}
        {timed && (isRepeat ? (
          <>
            <div className={v4.drow} data-v4-detail-row="notify">
              {label('알림', 'bell')}
              <span className={v4.dval + (notifyOff ? ' ' + v4.dmute : '')}>{notifyOff ? '알리지 않아요' : '알려 줘요'}</span>
              <button type="button" role="switch" className={v4.dtg} aria-label="모든 차례 알림" aria-checked={!notifyOff}
                disabled={repeatDisabled} onClick={() => {
                  const next = !repeatDraftRef.current.notifyOff;
                  setNotifyOff(next);
                  repeatDraftRef.current.notifyOff = next;
                  saveRepeatNow();
                }}><i /></button>
            </div>
          </>
        ) : taskAlarm && alarmRow(taskAlarm, 'notify', '이 할 일 알림', store.readOnly, () => setNotify(taskAlarm.toggle === 'on')))}
        {pasteOffer && !linksReadOnly && shownLinks.length < LINK_LIMITS.count && (
          <button type="button" className={dd.addMemo} data-v4-link-from-memo="" onMouseDown={e => e.preventDefault()}
            onClick={() => { const url = pasteOffer; setPasteOffer(null); changeLinks([...shownLinks, { url }]); }}>링크 항목에 넣기</button>
        )}
      </div>

      {/* 6-1. 링크 (묶음 5 2단계): cards with the site, name and ↗; '+ 링크' chip opens the add form. */}
      {linkGroupShown && (
        <LinkSection links={shownLinks} readOnly={linksReadOnly} adding={linkAdding && !linksReadOnly} setAdding={setLinkAdding}
          onChange={changeLinks} note={isRepeat ? (occLinksOwn ? '이번만 · ' + occDay : '모든 회차') : undefined} />
      )}

      {/* 6-2. 이어진 일 (묶음 5 2단계): '← 앞 할 일에서', '→ 다음 할 일로 이어짐', 끝낸 일의 '다음 할 일 쓰기'. */}
      {afterGroupShown && taskRow && (
        <AfterSection store={store} task={taskRow} tasks={tasks} today={today} readOnly={store.readOnly} open={afterOpen}
          onOpenTask={id => actions?.openDetail(id)} />
      )}

      {/* 7. 값 있는 추가 항목 (장소 · 비용 · 준비물), then the '+' chips (하위 · 마감 · 반복 · 장소 · 비용 · 준비물 · 링크 · 사진·파일) */}
      {isRepeat && !repeatExtrasWrite ? (
        <div className={v4.dsec} data-v4-dsec="extra">
          {allExtras.map(key => (
            <div
              key={key}
              className={v4.drow + ' ' + v4.drowDisabled}
              aria-disabled="true"
              data-v4-detail-row={key}
              data-v4-unsupported={key}
            >
              {label(extraLabel(key), EXTRA_ICON[key] ?? 'memo')}
              <span className={v4.dval + ' ' + v4.dmute}>{extra[key] ?? '없음'}</span>
            </div>
          ))}
          <p className={v4.pastNote} data-v4-unsupported-note="">반복 할 일은 아직 지원하지 않아요</p>
        </div>
      ) : shownExtra.length > 0 && (
        <div className={v4.dsec} data-v4-dsec="extra">{shownExtra.map(extraRow)}</div>
      )}
      {chips.length > 0 && (
        <div className={v4.addf} data-v4-addf="">
          {chips.map(chip => (chip.key === 'photo' ? (
            <button type="button" key={chip.key} data-v4-add={chip.key} onClick={() => runChip(chip.key)}>
              <span className={dd.photo}><DIcon name="photo" className={dd.ic} />{chip.label}</span>
            </button>
          ) : <button type="button" key={chip.key} data-v4-add={chip.key} onClick={() => runChip(chip.key)}>+ {chip.label}</button>))}
        </div>
      )}

      {error && <p role="alert" className={v4.derr}>{error}</p>}

      {/* 8. 선 아래: 글자 버튼 한 줄 + 지우기 (반복: 반복 그만두기 · 반복 지우기). No ⋯ at the top right. */}
      {isRepeat ? (
        <div className={dd.end} data-v4-detail-end="">
          {!pastRule && !confirmDanger && (
            <div className={v4.dangerRow} data-v4-detail-row="delete" data-v4-detail-label="지우기">
              <button type="button" className={v4.btnDanger} disabled={store.readOnly || busy} onClick={() => setConfirmDanger('stop')}>반복 그만두기</button>
              <button type="button" className={v4.btnDanger} disabled={store.readOnly || busy} onClick={() => setConfirmDanger('delete')}>반복 지우기</button>
            </div>
          )}
          {confirmDanger && (
            <div className={v4.dsec} data-v4-rsec-danger-confirm="">
              <p className={s.confirmText}>{confirmDanger === 'stop' ? '반복 그만두기' : '반복 지우기'} — {repeatEndLine(confirmDanger, dangerHeld(),
                effectiveDay > today ? effectiveDay : today, today, series?.start_date)}</p>
              <div className={s.confirmBtns}>
                <button type="button" className={s.btnSecondary} disabled={busy} onClick={() => setConfirmDanger(null)}>취소</button>
                <button type="button" className={s.btnDanger} disabled={store.readOnly || busy} onClick={() => void runRepeatDanger(confirmDanger)}>
                  {confirmDanger === 'stop' ? '반복 그만두기' : '반복 지우기'}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className={dd.end} data-v4-detail-end="">
          {/* 메뉴 정리 1차 (MENU-PLAN-v2, 12/10): the line ⋯'s rare actions as one row of text buttons (it wraps). 하위: 다른 할 일
              아래로 · 따로 떼어 내기. '알리지 않기' is the 알림 switch above, '끝난 뒤 할 일 잇기' the '+ 이어진 일' chip. */}
          <div className={dd.endRow} role="group" aria-label="이 할 일로 더 하기" data-v4-detail-more="">
            {root && taskRow && actions?.toOngoing && ongoingMenuNote(taskRow, today) !== null && rowMark(taskRow) !== 'event' && (
              <button type="button" className={dd.endTxt} data-v4-detail-ongoing="" disabled={store.readOnly}
                onClick={() => { actions.closeDetail(); actions.toOngoing?.(taskId); }}>하는 중으로</button>
            )}
            <button type="button" className={dd.endTxt} data-v4-detail-under="" disabled={store.readOnly || !actions?.moveUnder}
              onClick={() => { actions?.closeDetail(); actions?.moveUnder(taskId); }}>다른 할 일 아래로</button>
            {root && taskRow && !taskRow.origin && !taskFolder?.source && actions?.folderConvert && (
              <button type="button" className={dd.endTxt} data-v4-detail-folder="" disabled={store.readOnly}
                onClick={() => { actions.closeDetail(); actions.folderConvert?.(taskId); }}>폴더로 만들기</button>
            )}
            <button type="button" className={dd.endTxt} data-v4-detail-copy="" disabled={store.readOnly || !actions}
              onClick={() => actions?.transfer(taskId, 'copy')}>복사</button>
            {/* F6 (mockup flow-task-send-v2, 기획 §6): a task with 하위 할 일 — Flow로 보내기 (the menu's same sheet, over a closed 자세히). */}
            {root && !!actions?.flowSendCount?.(taskId) && (
              <button type="button" className={dd.endTxt} data-v4-detail-flow-send="" disabled={store.readOnly}
                onClick={() => { actions.closeDetail(); actions.sendFlow?.(taskId); }}>Flow로 보내기</button>
            )}
            {isSub && <button type="button" className={dd.endTxt} data-v4-detail-detach="" disabled={store.readOnly} onClick={() => void detachSub()}>따로 떼어 내기</button>}
            {taskRow && originalLink(taskRow.origin) && <a className={dd.endTxt} href={originalLink(taskRow.origin)!} data-v4-detail-original="">예전 글에서 보기</a>}
            {isSub && <>
              <button type="button" className={dd.unavailable} disabled data-v4-detail-ongoing="">하는 중으로<small>위 할 일에서 시작할 수 있어요</small></button>
              <button type="button" className={dd.unavailable} disabled data-v4-detail-folder="">폴더로 만들기<small>먼저 위 할 일에서 떼어 내세요</small></button>
              <button type="button" className={dd.unavailable} disabled data-v4-detail-flow-send="">Flow로 보내기<small>단계가 있는 위 할 일에서 보낼 수 있어요</small></button>
              <button type="button" className={dd.unavailable} disabled data-v4-detail-after="">이어진 일 · 다음 할 일<small>위 할 일끼리만 이을 수 있어요</small></button>
              <button type="button" className={dd.unavailable} disabled data-v4-detail-repeat="">반복<small>하위 할 일만 따로 반복할 수 없어요</small></button>
            </>}
          </div>
          <button type="button" className={dd.endBtn + ' ' + dd.endRed} data-v4-detail-delete="" disabled={store.readOnly}
            onClick={() => { if (window.confirm(deleteTaskConfirmText(tasks, taskId))) actions?.remove(taskId); }}>지우기</button>
        </div>
      )}
    </>
  );

  // 메뉴 2차: no '저장' — the head says the save state, and a refused save gets a band with 다시 보내기.
  const repeatSave = isRepeat && !pastRule && !store.readOnly;
  // next22 FIX 1: a change the server turned down (held), or one this device keeps because the server cannot be reached,
  // reads 저장 못 함 with the band; 다시 보내기 sends it again.
  const repHeldNow = repSendState === 'rejected' ? repHeld() : undefined;
  const repFail: { text: string; retry: boolean } | null = repSaveFail
    ?? (repSendState === 'rejected' ? { text: REPEAT_SAVE_FAILED, retry: Boolean(repHeldNow && heldRetryable(repHeldNow)) }
      : repSendState === 'waiting' ? { text: REPEAT_SAVE_WAITING, retry: true } : null);
  // next22 FIX 1d: 저장됨 only once the server took the latest — a change still on the screen (typing, or its save running)
  // reads 보내는 중.
  const repUnsaved = repeatSave && (repeatAutosave.isDirty() || repeatAutosave.isComposing() || !!savingRepeatPromiseRef.current);
  const repSaveWord = repFail ? '저장 못 함' : repSendState === 'sending' || repUnsaved ? '보내는 중' : repSendState === 'unknown' ? '확인 중' : '저장됨';
  const retryRepeatSave = async () => {
    if (repSaveFail) {
      setRepSaveFail(null);
      await commitRepeatForward({ closeAfter: false, silentValidation: false, flushStore: false });
      return;
    }
    try {
      if (repHeldNow) {
        const older = series ? heldSplits(series).filter(h => h.cmd.cmdId !== repHeldNow.cmdId) : [];
        await store.retryHeld(repHeldNow.cmdId);
        for (const h of older) await store.discardHeld(h.cmd.cmdId).catch(() => {});
      } else await store.retrySync();
    } catch { /* the band stays: the head reads the store again */ }
  };
  return (
    <section ref={page} className={cls} aria-label={isRepeat ? '반복 자세히' : '자세히'} data-v4-detail-page="" data-v4-repeat-detail={isRepeat ? '' : undefined}
      data-v4-detail-kind={detailKind}>
      {(back || repeatSave) && (
        <header className={v4.dhead}>
          {back}
          {repeatSave && (
            <span className={dd.saveState + (repFail ? ' ' + dd.saveBad : '')} data-v4-repeat-save-state={repFail ? 'failed' : repUnsaved && repSendState === 'sent' ? 'sending' : repSendState} role="status">{repSaveWord}</span>
          )}
        </header>
      )}
      {repeatSave && repFail && (
        <div className={dd.saveFail} role="alert" data-v4-repeat-save-fail="">
          <span>{repFail.text}</span>
          {repFail.retry && <button type="button" data-v4-repeat-save-retry="" disabled={repeatDisabled}
            onClick={() => void retryRepeatSave()}>다시 보내기</button>}
        </div>
      )}
      {props.kind === 'repeat' ? props.topSlot : null}

      {isRepeat
        ? <form className={v4.dbody}
            onCompositionStart={() => { detailComposingRef.current = true; }}
            onCompositionEnd={() => { detailComposingRef.current = false; }}
            onSubmit={e => { e.preventDefault(); repeatAutosave.flush('blur'); }}>{body}</form>
        : <div className={v4.dbody}>{body}</div>}

      {!isRepeat && repeatDraft && (
        <RuleEditor draft={repeatDraft} minDay={today} pane={pane} close={() => setRepeatDraft(null)}
          save={draft => saveAsRepeat(store, taskId, draft, today, convertingRef).then(target => {
            setRepeatDraft(null);
            if (target) openRepeatDetail(target); else actions?.closeDetail();
          })} />
      )}

      {isRepeat && series && ruleSheetOpen && (
        <Suspense fallback={null}>
          <LazyRepeatRuleSheet
            pane={pane}
            showExtras={false}
            forwardEdit
            sourceSeries={{ repeat: series, occurrences }}
            minDay={effectiveDay}
            lastDoneOn={lastDoneDay(occOwner ?? series, occurrences)}
            draft={{
              title: repTitle,
              memo: memo || null,
              folder_id: folderId,
              time: time || null,
              checklist: items,
              rule,
              start_date: start,
              ends,
              notify_off: notifyOff,
              goal: repGoalMode === 'check' ? null : repGoalMode === 'pct' ? { target: 100, unit: '%' } : repGoal,
            }}
            pauseContext={!pastRule ? {
              repeat: occOwner ?? series,
              occurrences,
              today,
              defaultFrom: effectiveDay > today ? effectiveDay : addDays(today, 1),
              onPause: async (from, to) => {
                const res = await pauseSeries(store, occOwner ?? series, from, to, today);
                if (res.count > 0 && res.firstOpId) {
                  snack({ text: `쉬는 기간 ${res.count}번을 건너뛰었어요`, undo: { firstOpId: res.firstOpId } });
                }
              },
            } : undefined}
            save={async nextDraft => {
              const nextTime = nextDraft.time?.slice(0, 5) ?? '';
              const nextGoal = nextDraft.goal ?? null;
              const nextGoalMode = goalModeFromRepeat(nextGoal);
              setRule(nextDraft.rule);
              setEnds(nextDraft.ends);
              setStart(nextDraft.start_date);
              setTime(nextTime);
              setRepGoalMode(nextGoalMode);
              setRepGoal(nextGoal);
              repeatDraftRef.current = {
                ...repeatDraftRef.current,
                rule: nextDraft.rule,
                ends: nextDraft.ends,
                start: nextDraft.start_date,
                time: nextTime,
                repGoalMode: nextGoalMode,
                repGoal: nextGoal,
              };
              await commitRepeatForward({ closeAfter: false, silentValidation: false, flushStore: false, notice: REPEAT_FORWARD_NOTICE('반복 규칙을 바꿨어요') });
            }}
            close={() => setRuleSheetOpen(false)}
          />
        </Suspense>
      )}

      {isRepeat && series && pauseSheetOpen && (
        <Suspense fallback={null}>
          <LazyRepeatPauseSheet
            pane={pane}
            repeat={occOwner ?? series}
            occurrences={occurrences}
            today={today}
            minDay={effectiveDay}
            defaultFrom={effectiveDay > today ? effectiveDay : addDays(today, 1)}
            onPause={async (from, to) => {
              const res = await pauseSeries(store, occOwner ?? series, from, to, today);
              if (res.count > 0 && res.firstOpId) {
                snack({ text: `쉬는 기간 ${res.count}번을 건너뛰었어요`, undo: { firstOpId: res.firstOpId } });
              }
            }}
            close={() => setPauseSheetOpen(false)}
          />
        </Suspense>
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

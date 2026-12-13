'use client';
// repeat-edit v1.1 (preview accounts only, loaded lazily via v4-parts):
// - Inline title, memo, and time edit -> occ.put (this occurrence only, IME-safe), then "이번 회차만 바꿨어요 · [앞으로 모두에 적용] [되돌리기]"
// - Small "이번만" tag next to "반복" when this occurrence has this-only changes
// - Occurrence menu in exact v1.1 order (no "제목 고치기" / "시간 바꾸기")
// - Promote to all future (notice + menu confirm with memo checkbox defaulting to off) -> single repeat.split with base
// - Detach ("이번만 옮기기") -> "반복에서 떼어 일반 할 일이 되었어요 · [되돌리기]" + "요일 · 날짜를 앞으로 바꾸려면 [반복 자세히 ›]"
import { taskActionLabel } from '../line/task-action-label';
import { lazy, Suspense, useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ownPress, ownPressDown } from '../line/own-press';
import { pendingDonePhaseForRow, pendingDoneStatusText } from '../../../../lib/flow/task-unit/compute/confirmed-done';
import { addDays, localToday, startOfWeek } from '../../../../lib/flow/task-unit/compute/dates';
import { groupTitle } from '../../../../lib/flow/task-unit/compute/workspace';
import { slashDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import { clipTuText, TU_MEMO_LIMIT, TU_TITLE_LIMIT } from '../../../../lib/flow/task-unit/model/limits';
import { resolvedDoneNoteLine } from '../../../../lib/flow/task-unit/model/record-extra';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { detachOps } from '../../../../lib/flow/task-unit/repeat/commands';
import { roundMemos } from '../../../../lib/flow/task-unit/repeat/memo';
import { NO_RECORDS, repeatDeletedNow, repeatDeletedText, repeatDeleteSub, repeatEndLine, repeatRecords } from '../../../../lib/flow/task-unit/repeat/stop-day';
import { resolveItemMemos } from '../../../../lib/flow/task-unit/model/item-memo';
import { LINK_MARK_LABEL, occurrenceHasLinks } from '../../../../lib/flow/task-unit/compute/link-mark';
import { intervalRowMeta, intervalSchedule, ruleLabel } from '../../../../lib/flow/task-unit/repeat/engine';
import { describeOccurrence, resolveRepeatOccurrence } from '../../../../lib/flow/task-unit/repeat/projection';
import {
  activeSeriesFor, buildDeleteRepeatOp, buildOccurrenceEditOp, buildOccurrenceMenuItems,
  buildPromoteSplitOp, buildStopSeriesOp, DETACH_NOTICE, DETACH_SUB_LINK, DETACH_SUB_PREFIX,
  isPastRule, isStalePromoteRepeat, ONCE_EDITED_NOTICE, ONCE_PROMOTE_LABEL, ONCE_TAG,
  occurrenceThisOnlyDiff, promoteActionLabel, promoteAppliedNotice, promoteFields, PROMOTE_CONFLICT_ACTION, PROMOTE_CONFLICT_NOTICE,
  promoteConfirmInfo, watchPromoteSplit, type OccurrenceMenuKey, type PromoteField,
} from '../../../../lib/flow/task-unit/repeat/edit-model';
import { fitText, observeText } from '../line/auto-height';
import { usePhysicalKeyboard } from '../line/keyboard-kind';
import { LineBoard, type BoardItem } from '../line/LineBoard';
import { cleanInput } from '../line/split-merge';
import { TimePanel } from '../line/TimePanel';
import { blockDurationMinutes, readRepeatDuration } from '../../../../lib/flow/task-unit/compute/time-grid';
import { D4Sheet, QuickDayList } from '../today/D4Parts';
import { menuIcons, menuList, quickChips, TaskMenuSheet, type MenuRowSpec, type MenuTileSpec } from '../today/LineMenu';
import tm from '../today/TaskMenu.module.css';
import { openOverdue, openRepeatDetail, snack } from '../today/preview-context';
import { endedPart } from '../../../../lib/flow/task-unit/compute/record-kind';
import { RecordMeta } from '../today/RecordMeta';
import { occurrenceView } from '../today/record/record-model';
import v4css from '../today/TuTodayV4.module.css';
import s from './RepeatEdit.module.css';
import { RowWhen, rowAlarmIcon, type RowIcon } from '../line/RowWhen';
import { WhenSheet } from '../line/WhenSheet';
import { seenSeq } from '../../../../lib/flow/task-unit/store/memory-store';
import { isRepeatScopeEnabled } from '../../../../lib/flow/task-unit/repeat/scope-flag';
import {
  formatRepeatScopeEffect,
  formatRepeatScopeNotice,
  planRepeatScopeSplit,
  planRepeatWeekPreview,
  type RepeatScopeSplitPlan,
  type RepeatTimeScope,
} from '../../../../lib/flow/task-unit/repeat/scope-plan';
import {
  buildRepeatScopeSplitRequest,
  buildRepeatScopeUndoRequest,
  executeRepeatScopeSplit,
  executeRepeatScopeUndo,
  type RepeatScopeSplitResponse,
  type RepeatScopeTransport,
} from '../../../../lib/flow/task-unit/repeat/scope-client';
import { RepeatScopePicker } from './RepeatScopePicker';

const OccurrenceRecord = lazy(() => import('../today/record/RecordSlots').then(m => ({ default: m.OccurrenceRecord })));

type ModalKind = 'menu' | 'promote' | 'move' | 'progress' | 'stop' | 'delete' | 'when';
type BoardPanel = 'date' | 'time' | null;

export type RepeatRowV4Props = {
  store: TuStore;
  repeat: TuRepeat;
  day: string;
  occurrence?: TuOccurrence;
  today?: string;
  projected?: ReturnType<typeof describeOccurrence>;
  past?: boolean;
  late?: boolean;
  /** Today inline mode (11/26): show a small ↻ mark instead of the full "반복" badge. */
  folderTag?: React.ReactNode;
  compactMark?: boolean;
  /** Optional test hooks for static rendering verification. */
  initialModal?: ModalKind | null;
  initialEditing?: boolean;
  /** next49: override REPEAT_SCOPE flag (default: REPEAT_SCOPE, which defaults to OFF). */
  repeatScope?: boolean;
  /** next49: optional initial scope for tests ('one' | 'future'). */
  initialScope?: RepeatTimeScope;
  /** next49: optional RPC transport for '이번부터' split & undo. */
  scopeTransport?: RepeatScopeTransport;
  /** next49: optional callback after '이번부터' RPC finishes. */
  onScopeSplit?: (response: RepeatScopeSplitResponse, plan: RepeatScopeSplitPlan) => void;
};

function boardDateValue(day: string, today: string): string {
  if (day === today) return '오늘';
  if (day === addDays(today, 1)) return '내일';
  return slashDay(day);
}

export function RepeatRowV4({
  store, repeat, day, occurrence: occProp, today = localToday(), projected, past = false, late = false, compactMark = false, folderTag,
  initialModal = null, initialEditing = false, repeatScope, initialScope = 'one', scopeTransport, onScopeSplit,
}: RepeatRowV4Props) {
  const repeats = useSyncExternalStore(store.subscribe, store.getRepeats, store.getRepeats);
  const occurrences = useSyncExternalStore(store.subscribe, store.getOccurrences, store.getOccurrences);
  const subStatus = useCallback((fn: () => void) => (typeof store.subscribeStatus === 'function' ? store.subscribeStatus(fn) : () => {}), [store]);
  const readStatusKey = useCallback(() => {
    const st = store.getStatus?.();
    const heldLen = store.getHeld?.().length ?? 0;
    const chk = store.peekLocalCheck?.()?.opId ?? '';
    return `${st?.state ?? ''}:${st?.count ?? 0}:${st?.unconfirmed ?? 0}:${st?.stopped ?? ''}:${heldLen}:${chk}`;
  }, [store]);
  useSyncExternalStore(subStatus, readStatusKey, () => '');

  const allOccurrences = occProp && !occurrences.some(o => o.repeat_id === occProp.repeat_id && o.day === occProp.day)
    ? [...occurrences, occProp]
    : occurrences;
  const owned = resolveRepeatOccurrence(repeats, allOccurrences, repeat, day, today);
  const liveRepeat = owned.repeat;
  const occurrence = owned.occurrence;
  const series = activeSeriesFor(liveRepeat, repeats, allOccurrences, day);
  const pastRule = isPastRule(series, day);
  const diff = occurrenceThisOnlyDiff(series, occurrence);
  const view = projected && projected.repeat.id === liveRepeat.id && projected.occurrence === occurrence
    ? projected
    : describeOccurrence(intervalSchedule(liveRepeat, allOccurrences), day, occurrence, today);
  // 답 8 (12/1): the series memo is '모든 회차' (shown above, edited in 자세히); this box is the round's own '이번만' memo.
  const memos = roundMemos(liveRepeat, occurrence);
  // 하위 항목 메모 (20261202100000, 답 8): the item's '모든 회차' memo and this day's '이번만' memo show together.
  const itemMemos = resolveItemMemos(liveRepeat, occurrence);
  const effectiveMemo = memos.once;
  const recordUnit = view.unit === 'week' || view.unit === 'month' ? view.unit : 'day';
  // Occurrence display and record writes always target the occurrence's owning repeat (`liveRepeat`),
  // never a split successor (`series`), so screen state and occ.put stay aligned on the same row.
  const goalRow = !!liveRepeat.goal && (view.status === 'open' || view.status === 'done');

  const [modal, setModal] = useState<ModalKind | null>(initialModal);
  const [timeScope, setTimeScope] = useState<RepeatTimeScope>(initialScope);
  const [editingLine, setEditingLine] = useState(initialEditing);
  const [boardPanel, setBoardPanel] = useState<BoardPanel>(null);
  const [memoOpen, setMemoOpen] = useState(false);
  const [includeMemo, setIncludeMemo] = useState(false);
  const [confirmBaseSeq, setConfirmBaseSeq] = useState(series.seq);
  const [progressValue, setProgressValue] = useState(String(view.percent));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const physical = usePhysicalKeyboard(editingLine);
  const shellRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const memoRef = useRef<HTMLTextAreaElement>(null);
  const lockRef = useRef(false);

  const titleEditingRef = useRef(false);
  const titleComposingRef = useRef(false);
  const titlePendingEnterRef = useRef(false);
  const titlePendingBlurRef = useRef(false);
  const titleCancelRef = useRef(false);
  const titleBaseRef = useRef(0);
  const repeatBaseRef = useRef(series.seq);

  const memoEditingRef = useRef(false);
  const memoComposingRef = useRef(false);
  const memoPendingBlurRef = useRef(false);
  const memoCancelRef = useRef(false);
  const memoBaseRef = useRef(0);
  const memoRepeatBaseRef = useRef(series.seq);
  const timeBaseRef = useRef(0);
  const timeRepeatBaseRef = useRef(series.seq);
  // r6 원칙 2 (Codex r5 1): the 진행률 sheet too keeps the round version it opened on.
  const progressBaseRef = useRef(0);

  useLayoutEffect(() => {
    if (titleRef.current) return observeText(titleRef.current);
  }, []);
  useLayoutEffect(() => {
    if (memoRef.current) return observeText(memoRef.current);
  }, [memoOpen, effectiveMemo !== null]);
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el || titleEditingRef.current || el === document.activeElement) return;
    if (el.value !== view.title) {
      el.value = view.title;
      fitText(el);
    }
  }, [view.title]);
  useLayoutEffect(() => {
    const el = memoRef.current;
    if (!el || memoEditingRef.current || el === document.activeElement) return;
    const next = effectiveMemo ?? '';
    if (el.value !== next) {
      el.value = next;
      fitText(el);
    }
  }, [effectiveMemo]);

  const disabled = store.readOnly || busy;

  const closeModal = () => {
    if (!lockRef.current) {
      setModal(null);
      setError('');
    }
  };

  async function runExclusive(action: () => Promise<void>) {
    if (lockRef.current || store.readOnly) return;
    lockRef.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : '변경을 저장하지 못했습니다.');
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }

  async function executePromote(opts: { seriesId: string; baseSeq: number; includeMemo?: boolean; fields?: readonly PromoteField[] }) {
    const latestSeries = store.getRepeats().find(r => r.id === opts.seriesId);
    if (isStalePromoteRepeat(latestSeries, opts.baseSeq, store.deviceId, day)) {
      snack({
        text: PROMOTE_CONFLICT_NOTICE,
        duration: 7000,
        action: {
          label: PROMOTE_CONFLICT_ACTION,
          run: () => openRepeatDetail({ repeatId: opts.seriesId, day }),
        },
      });
      return;
    }
    const latestOcc = resolveRepeatOccurrence(store.getRepeats(), store.getOccurrences(), liveRepeat, day, today).occurrence;
    if (!latestSeries || !latestOcc) return;
    const fields = promoteFields(latestSeries, latestOcc, { includeMemo: opts.includeMemo, fields: opts.fields });
    const op = buildPromoteSplitOp(latestSeries, day, latestOcc, {
      includeMemo: opts.includeMemo,
      fields: opts.fields,
      base: opts.baseSeq,
    });
    if (!op) return;
    watchPromoteSplit({ opId: op.opId, repeatId: latestSeries.id, day });
    await store.commitOps([op]);
    snack({
      text: promoteAppliedNotice(fields),
      undo: { firstOpId: op.opId },
    });
  }

  function showOnceNotice(editedField: PromoteField, firstOpId: string, baseSeq: number, targetSeriesId: string) {
    const latestSeries = store.getRepeats().find(r => r.id === targetSeriesId) ?? series;
    const latestOcc = resolveRepeatOccurrence(store.getRepeats(), store.getOccurrences(), liveRepeat, day, today).occurrence;
    const nextDiff = occurrenceThisOnlyDiff(latestSeries, latestOcc);
    const canPromote = !isPastRule(latestSeries, day) && nextDiff[editedField];
    snack({
      text: ONCE_EDITED_NOTICE,
      undo: { firstOpId },
      action: canPromote
        ? {
            label: promoteActionLabel([editedField]),
            run: () => {
              void executePromote({
                seriesId: latestSeries.id,
                baseSeq,
                fields: [editedField],
              }).catch(e => {
                snack({ text: e instanceof Error ? e.message : '적용하지 못했어요.' });
              });
            },
          }
        : undefined,
    });
  }

  async function commitTitleText(raw: string, occBase: number, repBase: number) {
    const cleaned = clipTuText(cleanInput(raw), TU_TITLE_LIMIT);
    const el = titleRef.current;
    if (!cleaned.trim()) {
      if (el) { el.value = view.title; fitText(el); }
      return;
    }
    if (cleaned === view.title) return;
    if (el && el.value !== cleaned) { el.value = cleaned; fitText(el); }
    const op = buildOccurrenceEditOp(liveRepeat, day, { title_snapshot: cleaned }, occurrence, occBase);
    await store.commitOps([op]);
    showOnceNotice('title', op.opId, repBase, series.id);
  }

  async function commitMemoText(raw: string, occBase: number, repBase: number) {
    const cleaned = clipTuText(raw.replace(/\u0000/g, ''), TU_MEMO_LIMIT) || null;
    const before = effectiveMemo || null;
    if (cleaned === before) {
      if (!cleaned) setMemoOpen(false);
      return;
    }
    const op = buildOccurrenceEditOp(liveRepeat, day, { memo: cleaned }, occurrence, occBase);
    await store.commitOps([op]);
    if (!cleaned) setMemoOpen(false);
    showOnceNotice('memo', op.opId, repBase, series.id);
  }

  async function commitTimePick(nextTime: string | null) {
    const currentShort = view.time?.slice(0, 5) ?? null;
    const el = titleRef.current;
    const pendingTitle = el && !titleComposingRef.current ? clipTuText(cleanInput(el.value), TU_TITLE_LIMIT) : view.title;
    const titleChanged = Boolean(pendingTitle.trim()) && pendingTitle !== view.title;
    if (nextTime === currentShort && !titleChanged) {
      if (isRepeatScopeEnabled(repeatScope)) setModal(null);
      setBoardPanel(null);
      return;
    }
    const patch: Parameters<typeof buildOccurrenceEditOp>[2] = { time: nextTime };
    if (titleChanged) patch.title_snapshot = pendingTitle;
    const occBase = titleChanged && titleEditingRef.current
      ? Math.min(titleBaseRef.current, timeBaseRef.current)
      : timeBaseRef.current;
    const op = buildOccurrenceEditOp(liveRepeat, day, patch, occurrence, occBase);
    const repBase = timeRepeatBaseRef.current;
    await store.commitOps([op]);
    setBoardPanel(null);
    if (isRepeatScopeEnabled(repeatScope)) setModal(null);
    showOnceNotice(nextTime !== currentShort ? 'time' : 'title', op.opId, repBase, series.id);
  }

  async function commitScopeSplit(nextTime: string | null) {
    const plan = planRepeatScopeSplit({
      repeat: series,
      allRepeats: repeats,
      occurrences: allOccurrences,
      tasks: store.getTasks(),
      recordNotes: store.getRecordNotes?.() ?? [],
      timeBlocks: store.getTimeBlocks?.() ?? [],
      anchorSeries: store.getAnchorSeries?.() ?? [],
      day,
      newTime: nextTime,
    });
    if (plan.status === 'rejected') {
      setError(plan.reason === 'no-future' ? '앞으로 바꿀 날이 없어요.' : '이 회차는 앞으로 바꾸기를 할 수 없어요.');
      return;
    }
    if (plan.status === 'noop') {
      setModal(null);
      return;
    }
    const transport = scopeTransport ?? store.repeatScope;
    const account = store.account;
    if (!transport || !account || account.state !== 'moved' || store.getHasUnsent()) {
      setError('동기화를 마친 뒤 다시 시도해 주세요.');
      return;
    }
    const req = buildRepeatScopeSplitRequest({
      epoch: account.epoch,
      cursor: account.cursor,
      deviceId: store.deviceId,
      repeatId: series.id,
      newRepeatId: plan.newRepeatId,
      baseSeq: timeRepeatBaseRef.current,
      occBaseSeq: timeBaseRef.current,
      day,
      newTime: plan.newTime,
    });
    const res = await executeRepeatScopeSplit(req, transport);
    if (store.closeSignal?.aborted) return;
    onScopeSplit?.(res, plan);
    if (!res.ok) {
      await store.flush?.();
      setError('저장 여부를 확인하지 못했어요. 동기화 후 시간을 확인해 주세요.');
      return;
    }
    if (res.value.result === 'rejected') {
      await store.flush?.();
      setError(res.value.reason === 'exists' ? PROMOTE_CONFLICT_NOTICE : '바꿀 수 없는 회차예요.');
      return;
    }
    setModal(null);
    if (res.value.result === 'noop') return;
    const appliedVal = res.value;
    await store.flush?.();
    if (store.closeSignal?.aborted) return;
    const notice = formatRepeatScopeNotice({
      day,
      today,
      newTime: plan.newTime,
      effectiveSplitDay: appliedVal.effectiveSplitDay,
      dayWasDone: appliedVal.dayWasDone,
      doneCount: plan.keptPastDoneCount + plan.carriedDoneCount,
      preservedOnceCount: plan.preservedOnceFutureCount,
    });
    snack({
      text: notice.text,
      sub: (store.account?.cursor ?? 0) < appliedVal.seq ? '저장했어요. 동기화되면 화면에 반영돼요.' : notice.sub,
      duration: 9000,
      action: {
        label: '되돌리기',
        run: () => {
          const undoReq = buildRepeatScopeUndoRequest({
            epoch: appliedVal.epoch,
            deviceId: store.deviceId,
            cursor: store.account?.cursor,
            undoRequestId: req.requestId,
          });
          void executeRepeatScopeUndo(undoReq, transport).then(async u => {
            await store.flush?.();
            if (store.closeSignal?.aborted) return;
            snack({ text: !u.ok ? '되돌리기 결과를 확인하지 못했어요.'
              : u.value.result === 'applied' ? '되돌렸어요.' : '변경된 내용이 있어 되돌리지 않았어요.' });
          }).catch(() => snack({ text: '되돌리기 결과를 확인하지 못했어요.' }));
        },
      },
    });
  }

  async function detachToDay(targetDay: string) {
    if (isRepeatScopeEnabled(repeatScope) && view.status === 'done') return;
    const ops = detachOps(
      store,
      liveRepeat,
      day,
      { do_unit: 'day', do_date: targetDay, do_time: view.unit === 'day' ? view.time : null },
      occurrence,
    );
    const seriesId = series.id;
    const canDetail = !pastRule;
    await store.commitOps(ops);
    setModal(null);
    setEditingLine(false);
    setBoardPanel(null);
    snack({
      text: DETACH_NOTICE,
      duration: 7000,
      undo: { firstOpId: ops[0].opId },
      subLink: canDetail
        ? {
            prefix: DETACH_SUB_PREFIX,
            label: DETACH_SUB_LINK,
            run: () => openRepeatDetail({ repeatId: seriesId, day }),
          }
        : undefined,
    });
  }

  function finishLineEditing() {
    setEditingLine(false);
    setBoardPanel(null);
  }

  function handleMenuAction(key: OccurrenceMenuKey) {
    setError('');
    if (key === 'skip') {
      const nextSkipped = view.status !== 'skipped';
      void runExclusive(async () => {
        const op = buildOccurrenceEditOp(liveRepeat, day, { status: nextSkipped ? 'skipped' : 'open', percent: 0 }, occurrence);
        await store.commitOps([op]);
        setModal(null);
        snack({
          text: nextSkipped ? '이번은 안 하기로 했어요' : '오늘 다시 하기로 했어요.',
          undo: { firstOpId: op.opId },
        });
      });
      return;
    }
    if (key === 'date') {
      setModal('move');
      return;
    }
    if (key === 'promote') {
      setConfirmBaseSeq(series.seq);
      setIncludeMemo(false);
      setModal('promote');
      return;
    }
    if (key === 'detail') {
      setModal(null);
      openRepeatDetail({ repeatId: series.id, day });
      return;
    }
    if (key === 'progress') {
      progressBaseRef.current = seenSeq(occurrence);
      setProgressValue(String(view.percent));
      setModal('progress');
      return;
    }
    if (key === 'stop' || key === 'delete') {
      setModal(key);
    }
  }

  const menuItems = buildOccurrenceMenuItems({
    past,
    pastRule,
    isSkipped: view.status === 'skipped',
    hasGoal: !!liveRepeat.goal,
    diff,
  });

  // 묶음 5 (DETAIL-MOVE-v1 1번): the occurrence menu in the shared skeleton. Every item buildOccurrenceMenuItems offers stays;
  // only the order, the grouping and the words change (끝내기 · 기록하기 · 안 하기 · 메모 / 이번만 옮기기 / 반복 고치기 / 그만두기 · 지우기).
  function menuDone() {
    const nextDone = view.status !== 'done';
    void runExclusive(async () => {
      const op = buildOccurrenceEditOp(liveRepeat, day,
        { status: nextDone ? 'done' : 'open', percent: nextDone ? 100 : 0, done_on: nextDone ? localToday() : null }, occurrence);
      await store.commitOps([op]);
      setModal(null);
      snack({
        text: nextDone ? `“${view.title}” 끝냈어요` : `“${view.title}” 다시 남은 일로 돌렸어요`,
        undo: { firstOpId: op.opId },
        ...(nextDone ? { finish: { quiet: true } as const } : {}),
      });
    });
  }
  const has = (key: OccurrenceMenuKey) => menuItems.find(item => item.key === key);
  const menuTiles: MenuTileSpec[] = [
    { key: 'done', label: view.status === 'done' ? '끝내기 취소' : '끝내기', glyph: menuIcons.done, pressed: view.status === 'done', disabled, onClick: menuDone },
    { key: 'progress', label: '기록하기', glyph: menuIcons.progress, disabled: disabled || !has('progress'), onClick: () => handleMenuAction('progress') },
    { key: 'skip', label: view.status === 'skipped' ? '다시 하기' : '이번은 안 함', glyph: menuIcons.skip, pressed: view.status === 'skipped', disabled,
      onClick: () => handleMenuAction('skip') },
    { key: 'memo', label: '메모', glyph: menuIcons.memo, disabled,
      onClick: () => { setModal(null); setMemoOpen(true); requestAnimationFrame(() => memoRef.current?.focus()); } },
  ];
  const nextMonday = addDays(startOfWeek(today), 7);
  const moveOnce = (target: string) => { if (target !== day) void runExclusive(() => detachToDay(target)); };
  const menuDate = past
    ? <p className={s.pastNote} data-v4-past-note="">날짜는 밀린 일에서 바꿉니다.{' '}
      <button type="button" onClick={() => { closeModal(); openOverdue(); }}>밀린 일 열기 ›</button></p>
    : has('date') ? {
      label: '이번만 옮기기', note: '이번만 일반 할 일이 돼요',
      chips: quickChips({ today: day === today, tomorrow: day === addDays(today, 1), 'next-week': day === nextMonday },
        q => q === 'pick' ? handleMenuAction('date') : moveOnce(q === 'today' ? today : q === 'tomorrow' ? addDays(today, 1) : nextMonday),
        { today: disabled || day === today, tomorrow: disabled || day === addDays(today, 1), 'next-week': disabled || day === nextMonday, pick: disabled }),
    } : null;
  const promote = has('promote'), menuRows = menuList<MenuRowSpec>([
    promote && { key: 'promote', label: promote.label, sub: promote.sub, glyph: menuIcons.promote, disabled, attrs: { 'data-v4-repeat-menu-item': 'promote' },
      onClick: () => handleMenuAction('promote') },
    has('detail') && { key: 'rule', label: '반복 고치기', sub: '요일·시간을 앞으로 모두 바꿔요', glyph: menuIcons.rule, disabled,
      attrs: { 'data-v4-repeat-menu-item': 'detail' }, onClick: () => handleMenuAction('detail') },
  ]);
  // 12/8: what this device reads the repeat to hold words 그만두기 / 지우기 (the server decides the delete: repeat/stop-day).
  const held = modal ? repeatRecords(series.id, store.getOccurrences(), store.getRecordNotes(), today, store.getTimeBlocks?.() ?? []) : NO_RECORDS;
  const stopDay = day > today ? day : today;
  const menuDanger = menuList<MenuRowSpec>([
    has('stop') && { key: 'stop', label: '반복 그만두기', sub: repeatEndLine('stop', held, stopDay, today), glyph: menuIcons.stop, calm: true, disabled,
      attrs: { 'data-v4-repeat-menu-item': 'stop' }, onClick: () => handleMenuAction('stop') },
    has('delete') && { key: 'delete', label: '반복 지우기', sub: repeatDeleteSub(held, series.start_date, today), glyph: menuIcons.trash, disabled,
      attrs: { 'data-v4-repeat-menu-item': 'delete' }, onClick: () => handleMenuAction('delete') },
  ]);
  const menuFolder = liveRepeat.folder_id ? store.getFolders().find(f => f.id === liveRepeat.folder_id && !f.deleted_at)?.title ?? null : null;

  const isSkipped = view.status === 'skipped';
  // 핵심 줄 A: 반복 always, then the 알림 exception (rowAlarmIcon): a timed round of a muted repeat, or a round muted on its own
  // (ext.notify_off, as the 알림 sheet reads it — Codex FIX 7), shows the bell with a slash.
  const repeatAlarm = rowAlarmIcon({ open: view.status === 'open', timed: !!view.time,
    muted: !!liveRepeat.notify_off || occurrence?.ext?.notify_off === true,
    accountOn: (store.getSettings?.() as { notifications?: { timed?: unknown } } | undefined)?.notifications?.timed !== false });
  const repeatIcons: RowIcon[] = repeatAlarm ? ['repeat', repeatAlarm] : ['repeat'];
  const status = view.status === 'missed'
    ? '하지 않음'
    : !isSkipped && !goalRow && view.percent && view.percent < 100
      ? view.percent + '%'
      : '';

  const mark = (
    <button
      type="button"
      className={s.mark}
      data-record-wait={goalRow ? 'o' + liveRepeat.id + '/' + day : undefined}
      data-v4-repeat-circle={view.status}
      data-tu-check={isSkipped ? undefined : ''}
      aria-label={isSkipped ? `${view.title} 이번은 안 함 · 누르면 취소` : taskActionLabel(view.title, view.status === 'done' ? '끝냄 취소' : '끝내기')}
      aria-pressed={view.status === 'done'}
      disabled={disabled}
      onPointerDown={ownPressDown}
      onClick={(e) => {
        // next18 FIX 2: a tap moved here from the title (touch adjustment) is not a check (line/own-press).
        if (!ownPress(e)) return;
        // next14c 2차 D: 점선 원('이번은 안 함') 누름 = 안 함 취소 -> '오늘 다시 하기로 했어요.' + [되돌리기].
        // 취소 뒤 빈 원 누름 = 완료.
        if (view.status === 'skipped') {
          void runExclusive(async () => {
            const op = buildOccurrenceEditOp(
              liveRepeat,
              day,
              { status: 'open', percent: 0 },
              occurrence,
            );
            await store.commitOps([op]);
            snack({
              text: '오늘 다시 하기로 했어요.',
              undo: { firstOpId: op.opId },
            });
          });
          return;
        }
        const nextDone = view.status !== 'done';
        void runExclusive(async () => {
          const op = buildOccurrenceEditOp(
            liveRepeat,
            day,
            {
              status: nextDone ? 'done' : 'open',
              percent: nextDone ? 100 : 0,
              done_on: nextDone ? localToday() : null,
            },
            occurrence,
          );
          await store.commitOps([op]);
          snack({
            text: nextDone ? `“${view.title}” 끝냈어요` : `“${view.title}” 다시 남은 일로 돌렸어요`,
            undo: { firstOpId: op.opId },
            // 끝낼 때 한 줄 v2: a repeat round never asks; it only counts toward a burst of checks.
            ...(nextDone ? { finish: { quiet: true } as const } : {}),
          });
        });
      }}
    >
      {isSkipped ? (
        <svg className={s.skipIcon} width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true" data-v4-skip-mark="">
          <circle cx="11" cy="11" r="9.5" stroke="var(--skip-ring)" strokeWidth="1.5" strokeDasharray="3 2.5" />
          <line x1="7" y1="11" x2="15" y2="11" stroke="var(--skip-dash)" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      ) : (
        <span className={s.markCircle} aria-hidden="true">{view.status === 'done' ? '✓' : ''}</span>
      )}
    </button>
  );

  // Build inline board items matching mockup ① (.board: 날짜 · 시간 · 메모 · 반복 자세히 · 완료)
  const boardItems: BoardItem[] = [];
  if (editingLine && !disabled) {
    if (!past) {
      boardItems.push({
        key: 'date',
        label: '날짜',
        value: boardDateValue(day, today),
        expanded: boardPanel === 'date',
        onClick: () => setBoardPanel(p => (p === 'date' ? null : 'date')),
      });
    }
    if (view.unit === 'day') {
      boardItems.push({
        key: 'time',
        label: '시간',
        value: view.time?.slice(0, 5) ?? '없음',
        expanded: boardPanel === 'time',
        onClick: () => {
          if (boardPanel !== 'time') {
            timeBaseRef.current = seenSeq(occurrence);
            timeRepeatBaseRef.current = series.seq;
          }
          setBoardPanel(p => (p === 'time' ? null : 'time'));
        },
      });
    }
    boardItems.push({
      key: 'memo',
      label: '메모',
      value: effectiveMemo ? '있음' : undefined,
      onClick: () => {
        setMemoOpen(true);
        setBoardPanel(null);
        requestAnimationFrame(() => memoRef.current?.focus());
      },
    });
    if (!pastRule) {
      boardItems.push({
        key: 'detail',
        label: '반복',
        value: '자세히',
        onClick: () => {
          const el = titleRef.current;
          if (el && titleEditingRef.current && !titleComposingRef.current) {
            void runExclusive(() => commitTitleText(el.value, titleBaseRef.current, repeatBaseRef.current));
          }
          finishLineEditing();
          openRepeatDetail({ repeatId: series.id, day });
        },
      });
    }
  }

  const now = new Date();
  const boardSheet = boardPanel === 'time'
    ? (
        <TimePanel
          value={view.time?.slice(0, 5) ?? null}
          onToday={day === today}
          nowMinutes={now.getHours() * 60 + now.getMinutes()}
          choose={t => void runExclusive(() => commitTimePick(t))}
          // 오늘 화면 정리 2 — D5 (mockup s5chip): the timetable's free times of this occurrence's day; this occurrence only.
          free={{
            store, day, today, selfKey: 'rep|' + liveRepeat.id + '|' + day,
            minutes: blockDurationMinutes(readRepeatDuration(liveRepeat.goal, liveRepeat.memo, liveRepeat, occurrence)),
            note: '이번 회차만 바뀌어요. 다른 날은 ' + (series.time ? series.time.slice(0, 5) + ' ' : '') + '그대로예요',
          }}
        />
      )
    : boardPanel === 'date'
      ? (
          <QuickDayList
            today={today}
            skip={day}
            pick={targetDay => void runExclusive(() => detachToDay(targetDay))}
          />
        )
      : null;

  const confirmInfo = modal === 'promote' && occurrence ? promoteConfirmInfo(series, day, occurrence) : null;
  const goalRecordView = goalRow ? occurrenceView(liveRepeat, occurrence, recordUnit) : null;
  const intervalSub = intervalRowMeta(liveRepeat, allOccurrences);
  const isPartDone = view.status === 'done' && (occurrence?.done_kind === 'partial' || (!!goalRecordView && endedPart(goalRecordView)));
  const doneNote = view.status === 'done' ? resolvedDoneNoteLine(store, 'repeat', liveRepeat.id, day, occurrence?.ext) : null;
  const donePending = view.status === 'done' ? pendingDonePhaseForRow(store, 'repeat', liveRepeat.id, day, true) : null;

  return (
    <div
      ref={shellRef}
      className={s.occ}
      data-tu-repeat={liveRepeat.id}
      data-tu-occ-day={day}
      data-tu-occ-status={view.status}
      data-tu-occ-part={isPartDone ? 'true' : undefined}
      data-v4-repeat-row=""
      onBlur={e => {
        if (editingLine && !(e.relatedTarget instanceof Node && shellRef.current?.contains(e.relatedTarget))) {
          finishLineEditing();
        }
      }}
    >
      <div className={s.row + (editingLine ? ' ' + s.rowEditing : '')}>
        {goalRow
          ? <Suspense fallback={mark}><OccurrenceRecord part="ring" store={store} repeat={liveRepeat} day={day} occurrence={occurrence} unit={recordUnit} today={today} disabled={disabled} /></Suspense>
          : mark}
        <div className={s.titleCol} data-v4-title-col="">
          <textarea
            ref={titleRef}
            rows={1}
            className={s.titleInput}
            aria-label="반복 할 일 제목"
            data-v4-repeat-title=""
            defaultValue={view.title}
            readOnly={disabled}
            onFocus={() => {
              if (disabled) return;
              titleEditingRef.current = true;
              titlePendingBlurRef.current = false;
              titleCancelRef.current = false;
              titleBaseRef.current = seenSeq(occurrence);
              repeatBaseRef.current = series.seq;
              setEditingLine(true);
            }}
            onCompositionStart={() => {
              titleComposingRef.current = true;
            }}
            onCompositionEnd={e => {
              titleComposingRef.current = false;
              fitText(e.currentTarget);
              if (titlePendingBlurRef.current) {
                titlePendingBlurRef.current = false;
                titlePendingEnterRef.current = false;
                titleEditingRef.current = false;
                const value = e.currentTarget.value;
                const occBase = titleBaseRef.current;
                const repBase = repeatBaseRef.current;
                void runExclusive(() => commitTitleText(value, occBase, repBase));
                return;
              }
              if (titlePendingEnterRef.current) {
                titlePendingEnterRef.current = false;
                e.currentTarget.blur();
              }
            }}
            onInput={e => {
              const el = e.currentTarget;
              if (!titleComposingRef.current && !(e.nativeEvent as InputEvent).isComposing) {
                const cleaned = cleanInput(el.value);
                const limited = clipTuText(cleaned, TU_TITLE_LIMIT);
                if (limited !== el.value) {
                  const caret = Math.min(el.selectionStart, limited.length);
                  el.value = limited;
                  el.setSelectionRange(caret, caret);
                }
              }
              fitText(el);
            }}
            onKeyDown={e => {
              if (disabled) return;
              if (titleComposingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) {
                if (e.key === 'Enter') titlePendingEnterRef.current = true;
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                e.currentTarget.blur();
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                titleCancelRef.current = true;
                e.currentTarget.value = view.title;
                fitText(e.currentTarget);
                e.currentTarget.blur();
              }
            }}
            onBlur={e => {
              if (!titleEditingRef.current) return;
              if (titleCancelRef.current) {
                titleEditingRef.current = false;
                titlePendingEnterRef.current = false;
                titlePendingBlurRef.current = false;
                titleCancelRef.current = false;
                return;
              }
              if (titleComposingRef.current) {
                titlePendingBlurRef.current = true;
                return;
              }
              titleEditingRef.current = false;
              titlePendingEnterRef.current = false;
              const value = e.currentTarget.value;
              const occBase = titleBaseRef.current;
              const repBase = repeatBaseRef.current;
              void runExclusive(() => commitTitleText(value, occBase, repBase));
            }}
          />
          {folderTag && <span data-v4-folder-tag="">{folderTag}</span>}
          {donePending && (
            <div className={v4css.donePending} data-tu-done-pending={donePending}>
              <i className={v4css.donePendingDot} aria-hidden="true" />
              {pendingDoneStatusText(donePending)}
            </div>
          )}
        </div>
        {/* 핵심 줄 A (12/9): 반복 (and 알림) as grey line icons left of the [언제] pill; the pill holds the time only and opens
            시간 (this round). 이번만 is the pill's amber face, not a chip; the status words stay before it. */}
        <span className={s.badges} data-v4-repeat-mark="" data-v4-once-tag={diff.hasAny ? '' : undefined}>
          {occurrenceHasLinks(liveRepeat, occurrence) && <span className={s.repMark} role="img" aria-label={LINK_MARK_LABEL} data-v4-link-mark="">🔗</span>}
          {Boolean(status) && <span className={s.statusBadge}>{status}</span>}
          {late && <span className={s.lateBadge} data-v4-late="">밀림</span>}
          <RowWhen
            view={view.time
              ? { label: view.time.slice(0, 5), tone: diff.hasAny ? 'once' : 'plain', aria: (diff.hasAny ? ONCE_TAG + ' ' : '') + '시간 ' + view.time.slice(0, 5) }
              // A round is on its day already (Codex FIX 5): no time shows nothing, unless the time was taken away this once —
              // then the amber face says '시간 없음' ('달력 +' is only for a row with no date, 2차 FIX 3).
              : view.unit === 'day' && view.status === 'open' && diff.hasAny ? { label: '시간 없음', tone: 'once', aria: ONCE_TAG + ' 시간 없음' } : null}
            icons={repeatIcons}
            disabled={disabled}
            // Codex FIX 1: the first tap opens the 언제 창 for this round (its scope said at the top).
            onOpen={view.unit === 'day' ? () => {
              timeBaseRef.current = seenSeq(occurrence);
              timeRepeatBaseRef.current = series.seq;
              setTimeScope('one');
              finishLineEditing();
              setModal('when');
            } : undefined}
          />
        </span>
        <button
          type="button"
          className={s.more}
          data-tu-repeat-menu="" aria-label={taskActionLabel(view.title, '반복 할 일 메뉴')}
          disabled={disabled}
          onClick={() => {
            finishLineEditing();
            setModal('menu');
          }}
        >
          ⋯
        </button>
      </div>
      {/* PC with a mouse: the ⋮⋮ grip at the row's left edge drags this occurrence onto the time panel, as a task line's grip
          does (PcTimePanel listRepeatPress); hidden on touch screens and without a time panel (TaskActions.module.css). It
          comes after the row so the row stays the first child (write-anywhere rowColumns reads the circle there). */}
      {view.status === 'open' && !store.readOnly && <span data-tu-grip="" aria-hidden="true">⋮⋮</span>}
      {isSkipped ? (
        <p className={s.skipMeta} data-v4-repeat-skip-meta="">
          {[intervalSub?.full ?? ruleLabel(liveRepeat.rule), '이번은 안 함'].filter(Boolean).join(' · ')}
        </p>
      ) : (
        intervalSub && <p className={s.intervalSub} data-v4-repeat-sub="">{intervalSub.full}</p>
      )}
      {goalRecordView && <RecordMeta view={goalRecordView} as="div" className={s.recordMeta} />}
      {doneNote && <p className={s.recordMeta} data-v4-done-note={'rep|' + liveRepeat.id + '|' + day}>{doneNote}</p>}

      {Boolean(liveRepeat.checklist.length) && (
        <ul className={s.children}>
          {liveRepeat.checklist.map(item => (
            <li key={item.id}>
              <label>
                <input
                  type="checkbox"
                  checked={view.doneIds.includes(item.id)}
                  disabled={disabled}
                  onChange={e => {
                    const done = e.currentTarget.checked;
                    void runExclusive(async () => {
                      const op = buildOccurrenceEditOp(
                        liveRepeat,
                        day,
                        { item: { id: item.id, done }, ...(done ? { done_on: localToday() } : {}) },
                        occurrence,
                      );
                      await store.commitOps([op]);
                    });
                  }}
                />
                {item.title}
              </label>
              {itemMemos[item.id]?.all && (
                <p className={s.itemMemo} data-v4-item-memo="all">
                  {itemMemos[item.id].once && <span className={s.memoTag}>모든 회차</span>}{itemMemos[item.id].all}
                </p>
              )}
              {itemMemos[item.id]?.once && (
                <p className={s.itemMemo} data-v4-item-memo="once"><span className={s.memoTag}>이번만</span>{itemMemos[item.id].once}</p>
              )}
            </li>
          ))}
        </ul>
      )}

      {memos.all && <p className={s.memoAll} data-v4-repeat-memo-all=""><span className={s.memoTag}>모든 회차</span>{memos.all}</p>}
      {(effectiveMemo != null || memoOpen) && (
        <div className={s.memoWrap}>
          {memos.all && <span className={s.memoTag + ' ' + s.memoTagOnce}>이번만</span>}
          <textarea
            ref={memoRef}
            rows={1}
            className={s.memoInput}
            aria-label="반복 회차 메모"
            data-v4-repeat-memo=""
            placeholder="이번 회차 메모"
            defaultValue={effectiveMemo ?? ''}
            readOnly={disabled}
            onFocus={() => {
              if (disabled) return;
              memoEditingRef.current = true;
              memoPendingBlurRef.current = false;
              memoCancelRef.current = false;
              memoBaseRef.current = seenSeq(occurrence);
              memoRepeatBaseRef.current = series.seq;
            }}
            onCompositionStart={() => {
              memoComposingRef.current = true;
            }}
            onCompositionEnd={e => {
              memoComposingRef.current = false;
              fitText(e.currentTarget);
              if (memoPendingBlurRef.current) {
                memoPendingBlurRef.current = false;
                memoEditingRef.current = false;
                const value = e.currentTarget.value;
                const occBase = memoBaseRef.current;
                const repBase = memoRepeatBaseRef.current;
                void runExclusive(() => commitMemoText(value, occBase, repBase));
              }
            }}
            onInput={e => {
              const el = e.currentTarget;
              if (!memoComposingRef.current && !(e.nativeEvent as InputEvent).isComposing) {
                const limited = clipTuText(el.value, TU_MEMO_LIMIT);
                if (limited !== el.value) {
                  const caret = Math.min(el.selectionStart, limited.length);
                  el.value = limited;
                  el.setSelectionRange(caret, caret);
                }
              }
              fitText(el);
            }}
            onKeyDown={e => {
              if (memoComposingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Escape') {
                e.preventDefault();
                memoCancelRef.current = true;
                e.currentTarget.value = effectiveMemo ?? '';
                fitText(e.currentTarget);
                e.currentTarget.blur();
              }
            }}
            onBlur={e => {
              if (!memoEditingRef.current) return;
              if (memoCancelRef.current) {
                memoEditingRef.current = false;
                memoPendingBlurRef.current = false;
                memoCancelRef.current = false;
                return;
              }
              if (memoComposingRef.current) {
                memoPendingBlurRef.current = true;
                return;
              }
              memoEditingRef.current = false;
              const value = e.currentTarget.value;
              const occBase = memoBaseRef.current;
              const repBase = memoRepeatBaseRef.current;
              void runExclusive(() => commitMemoText(value, occBase, repBase));
            }}
          />
        </div>
      )}

      {editingLine && !disabled && (
        <LineBoard
          items={boardItems}
          label="반복 회차 편집"
          sheet={boardSheet}
          inline={physical}
          done={() => {
            titleRef.current?.blur();
            finishLineEditing();
          }}
          onEscape={() => titleRef.current?.focus({ preventScroll: true })}
        />
      )}

      {error && !modal && <p role="alert" className={s.rowErr}>{error}</p>}

      {modal === 'menu' && (
        <TaskMenuSheet kind="repeat" label="반복 할 일 메뉴" title={view.title} close={closeModal} escape
          badge={<span className={tm.badge + ' ' + tm.flow} data-v4-repeat-menu="">{ruleLabel(series.rule)}</span>}
          meta={[groupTitle('day', day) + (view.time ? ' ' + view.time.slice(0, 5) : ''), menuFolder].filter(Boolean).join(' · ')}
          detail={has('detail') ? () => handleMenuAction('detail') : undefined}
          tiles={menuTiles} date={menuDate} rows={menuRows} danger={menuDanger}
          error={error && <p role="alert" className={s.rowErr}>{error}</p>} />
      )}

      {modal === 'when' && (() => {
        const scopeFeatureOn = isRepeatScopeEnabled(repeatScope);
        const showScopePicker = scopeFeatureOn && !pastRule && !series.stopped_on && !store.readOnly && !series.rule.period_only;
        if (!showScopePicker) {
          return (
            <WhenSheet title={view.title} kind={'반복 회차 · ' + ruleLabel(series.rule) + ' · ' + groupTitle('day', day)} close={closeModal}
              scope={{
                text: diff.time
                  ? ONCE_TAG + ' ' + (view.time ? view.time.slice(0, 5) : '시간 없음') + ' · 다른 날은 ' + (series.time ? series.time.slice(0, 5) : '시간 없음') + ' 그대로예요'
                  : diff.hasAny ? diff.summary + ' · 다른 날은 그대로예요' : '여기서 바꾸면 이번 회차만 바뀌어요',
                restore: diff.time && !disabled ? () => void runExclusive(() => commitTimePick(series.time?.slice(0, 5) ?? null)) : undefined,
              }}
              dates={past || pastRule || disabled ? [] : [
                { key: 'tomorrow', label: '내일로', run: () => void runExclusive(() => detachToDay(addDays(day, 1))) },
                { key: 'pick', label: '다른 날 ›', run: () => { setModal(null); setEditingLine(true); setBoardPanel('date'); } },
              ]}
              dateNote="다른 날로 옮기면 이번 회차만 반복에서 떼어 일반 할 일이 돼요"
              time={disabled ? { note: '지금은 바꿀 수 없어요' } : { value: view.time?.slice(0, 5) ?? null, choose: t => void runExclusive(() => commitTimePick(t)) }}
              alarm={{ text: !view.time ? '시간을 정한 회차만 알려요' : repeatAlarm === 'alarm-off' || liveRepeat.notify_off || occurrence?.ext?.notify_off === true
                ? '이 회차는 알리지 않아요' : view.time.slice(0, 5) + '에 맞춰 알려요' }}
              more={pastRule ? [] : [{ key: 'detail', label: '반복 자세히 ›', run: () => { closeModal(); openRepeatDetail({ repeatId: series.id, day }); } }]} />
          );
        }
        const weekPreview = planRepeatWeekPreview({
          series,
          allRepeats: repeats,
          occurrences: allOccurrences,
          day,
          scope: timeScope,
          today,
        });
        const scopeEffectText = formatRepeatScopeEffect({
          day,
          today,
          scope: timeScope,
          preview: weekPreview,
        });
        return (
          <WhenSheet
            title={view.title}
            kind={'반복 회차 · ' + ruleLabel(series.rule) + ' · ' + groupTitle('day', day)}
            close={closeModal}
            scopePicker={<>
              {error && <p role="alert" className={s.rowErr}>{error}</p>}
              <RepeatScopePicker
                title={view.title}
                scope={timeScope}
                onChange={next => { setError(''); setTimeScope(next); }}
                effectText={scopeEffectText}
                preview={weekPreview}
                disabled={busy}
              />
            </>}
            scope={timeScope === 'one' && diff.time ? {
              text: ONCE_TAG + ' ' + (view.time ? view.time.slice(0, 5) : '시간 없음') + ' · 다른 날은 ' + (series.time ? series.time.slice(0, 5) : '시간 없음') + ' 그대로예요',
              restore: () => void runExclusive(() => commitTimePick(series.time?.slice(0, 5) ?? null)),
            } : undefined}
            hideDates={timeScope === 'future' || past || view.status !== 'open'}
            dates={past ? [] : [
              { key: 'tomorrow', label: '내일로', run: () => void runExclusive(() => detachToDay(addDays(day, 1))) },
              { key: 'pick', label: '다른 날 ›', run: () => { setModal(null); setEditingLine(true); setBoardPanel('date'); } },
            ]}
            dateNote="다른 날로 옮기면 이번 회차만 반복에서 떼어 일반 할 일이 돼요"
            time={timeScope === 'future'
              ? {
                  value: series.time?.slice(0, 5) ?? null,
                  disabled: busy || !weekPreview.hasFutureTarget,
                  choose: t => void runExclusive(() => commitScopeSplit(t)),
                }
              : {
                  value: view.time?.slice(0, 5) ?? null,
                  disabled: busy,
                  choose: t => void runExclusive(() => commitTimePick(t)),
                }}
            alarm={{ text: !view.time ? '시간을 정한 회차만 알려요' : repeatAlarm === 'alarm-off' || liveRepeat.notify_off || occurrence?.ext?.notify_off === true
              ? '이 회차는 알리지 않아요' : view.time.slice(0, 5) + '에 맞춰 알려요' }}
            more={[{ key: 'detail', label: '반복 자세히 ›', run: () => { closeModal(); openRepeatDetail({ repeatId: series.id, day }); } }]}
          />
        );
      })()}

      {modal === 'promote' && confirmInfo && (
        <D4Sheet title={ONCE_PROMOTE_LABEL} label="앞으로 모두에 적용 확인" close={closeModal}>
          <div data-v4-promote-confirm="">
            <p className={s.confirmText}>{confirmInfo.message}</p>
            {confirmInfo.memoOption && (
              <label className={s.confirmCheck}>
                <input
                  type="checkbox"
                  checked={includeMemo}
                  onChange={e => setIncludeMemo(e.target.checked)}
                />
                <span>{confirmInfo.memoOption.label}</span>
              </label>
            )}
            {error && <p role="alert" className={s.rowErr}>{error}</p>}
            <div className={s.confirmBtns}>
              <button type="button" className={s.btnSecondary} disabled={busy} onClick={closeModal}>취소</button>
              <button
                type="button"
                className={s.btnPrimary}
                disabled={disabled || (!confirmInfo.hasNonMemo && !includeMemo)}
                onClick={() =>
                  void runExclusive(async () => {
                    await executePromote({ seriesId: series.id, baseSeq: confirmBaseSeq, includeMemo });
                    setModal(null);
                  })
                }
              >
                적용
              </button>
            </div>
          </div>
        </D4Sheet>
      )}

      {modal === 'move' && (
        <D4Sheet title="옮기기" label="이번만 옮기기" close={closeModal}>
          <p className={s.confirmText}>이번 회차만 일반 할 일로 떼어 옮깁니다.</p>
          <QuickDayList
            today={today}
            skip={day}
            pick={targetDay => void runExclusive(() => detachToDay(targetDay))}
          />
          {error && <p role="alert" className={s.rowErr}>{error}</p>}
        </D4Sheet>
      )}

      {modal === 'progress' && (
        <D4Sheet title="진행률" close={closeModal}>
          <div className={s.progressQuick}>
            {[0, 20, 40, 60, 80, 100].map(v => (
              <button key={v} type="button" aria-pressed={Number(progressValue) === v} onClick={() => setProgressValue(String(v))}>
                {v}%
              </button>
            ))}
          </div>
          <label className={s.progressInputRow}>
            <span>진행률</span>
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              value={progressValue}
              onChange={e => setProgressValue(e.target.value)}
            />
            <span>%</span>
          </label>
          {error && <p role="alert" className={s.rowErr}>{error}</p>}
          <div className={s.confirmBtns}>
            <button type="button" className={s.btnSecondary} disabled={busy} onClick={closeModal}>취소</button>
            <button
              type="button"
              className={s.btnPrimary}
              disabled={disabled || progressValue === '' || !Number.isInteger(Number(progressValue)) || Number(progressValue) < 0 || Number(progressValue) > 100}
              onClick={() => {
                const percent = Number(progressValue);
                void runExclusive(async () => {
                  const op = buildOccurrenceEditOp(
                    liveRepeat,
                    day,
                    { percent, status: percent === 100 ? 'done' : 'open', done_on: percent === 100 ? localToday() : null },
                    occurrence,
                    progressBaseRef.current,
                  );
                  await store.commitOps([op]);
                  setModal(null);
                  snack({ text: `진행률 ${percent}%를 저장했어요`, undo: { firstOpId: op.opId } });
                });
              }}
            >
              저장
            </button>
          </div>
        </D4Sheet>
      )}

      {(modal === 'stop' || modal === 'delete') && (
        <D4Sheet title={modal === 'stop' ? '반복 그만두기' : '반복 지우기'} close={closeModal}>
          <p className={s.confirmText}>{repeatEndLine(modal, held, stopDay, today, series.start_date)}</p>
          {error && <p role="alert" className={s.rowErr}>{error}</p>}
          <div className={s.confirmBtns}>
            <button type="button" className={s.btnSecondary} disabled={busy} onClick={closeModal}>취소</button>
            <button
              type="button"
              className={s.btnDanger}
              disabled={disabled}
              onClick={() =>
                void runExclusive(async () => {
                  const op = modal === 'stop' ? buildStopSeriesOp(series, day, today) : buildDeleteRepeatOp(series);
                  await store.commitOps([op]);
                  setModal(null);
                  snack({
                    text: modal === 'stop' ? '반복을 그만두었어요' : repeatDeletedText(held),
                    // r2 P1-4: once the server has it, the notice says what it did (it may have stopped one holding a record).
                    ...(modal === 'delete' ? { settled: () => repeatDeletedNow(store.getRepeats().find(r => r.id === series.id)) } : {}),
                    undo: { firstOpId: op.opId },
                  });
                })
              }
            >
              {modal === 'stop' ? '반복 그만두기' : '반복 지우기'}
            </button>
          </div>
        </D4Sheet>
      )}
    </div>
  );
}

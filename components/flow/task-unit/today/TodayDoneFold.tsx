'use client';
// Today's done fold ("끝낸 일 N ›", a level-1 section head since 머리 3단계 v2) at the end of today's section (preview accounts only).
// - Lists today's completed normal tasks and repeat occurrences together.
// - Check tap undoes in place (with observed base seq + undo snackbar); title tap opens 자세히 (never inline edit).
// - Partial done ("여기까지") stays muted with ✓ and its meta label, without strikethrough.
import { taskActionLabel } from '../line/task-action-label';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { buildUncheckRepeatCommand, buildUncheckTaskCommand } from '../../../../lib/flow/task-unit/actions/time-grid-commands';
import { pendingDonePhaseForRow, pendingDoneStatusText } from '../../../../lib/flow/task-unit/compute/confirmed-done';
import { formatLineTimeLabel } from '../../../../lib/flow/task-unit/compute/line-time';
import { occurrenceDoneSummary, taskDoneSummary } from '../../../../lib/flow/task-unit/compute/record-kind';
import { resolvedDoneNoteLine } from '../../../../lib/flow/task-unit/model/record-extra';
import type { TodayDoneEntry } from '../../../../lib/flow/task-unit/compute/today-repeat-done';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { AFTER_WRITE } from '../../../../lib/flow/task-unit/model/task-after';
import { useFirstCut } from '../FirstCut';
import { isRepeatScopeEnabled } from '../../../../lib/flow/task-unit/repeat/scope-flag';
import { RepeatScopeSheet } from '../repeat/RepeatScopeSheet';
import { activeSeriesFor, buildOccurrenceEditOp, occurrenceThisOnlyDiff } from '../../../../lib/flow/task-unit/repeat/edit-model';
import type { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { openNextTask } from './after/next-task-event';
import { openRepeatDetail, snack, SNACK_EVENT, type RepeatDetailTarget, type Snack } from './preview-context';
import d4 from './TodayD4.module.css';
import v4 from './TuTodayV4.module.css';

type ProjectedRepeat = ReturnType<typeof projectRepeats>[number];

export type TodayDoneFoldProps = {
  store: TuStore;
  today: string;
  entries: readonly TodayDoneEntry<ProjectedRepeat>[];
  /** Kept for callers; since 오늘 화면 정리 3 (12/5) a row without a folder has no '폴더 없음' tail at all. */
  hasAnyFolder: boolean;
  open: boolean;
  onToggle: () => void;
  openTodayRecord?: () => void;
  foldClass?: string;
  openDetail?: (id: string) => void;
  onOpenRepeatDetail?: (target: RepeatDetailTarget) => void;
  /** Optional controlled override (e.g. tests): shows '+ 다음 할 일' under ONLY this just-finished task id. */
  justFinishedTaskId?: string | null;
};

export function TodayDoneFold({
  store,
  today,
  entries,
  open,
  onToggle,
  foldClass,
  openTodayRecord,
  openDetail,
  onOpenRepeatDetail,
  justFinishedTaskId,
}: TodayDoneFoldProps) {
  const scopeFeatureOn = isRepeatScopeEnabled(useFirstCut());
  const [timing, setTiming] = useState<{key:string; base:number} | null>(null);
  const [liveJustFinished, setLiveJustFinished] = useState<string | null>(null);
  const activeJustFinished = justFinishedTaskId !== undefined ? justFinishedTaskId : liveJustFinished;
  const subStatus = useCallback((fn: () => void) => (typeof store.subscribeStatus === 'function' ? store.subscribeStatus(fn) : () => {}), [store]);
  const readStatusKey = useCallback(() => {
    const st = store.getStatus?.();
    return `${st?.state ?? ''}:${st?.count ?? 0}:${st?.unconfirmed ?? 0}:${store.getHeld?.().length ?? 0}`;
  }, [store]);
  useSyncExternalStore(subStatus, readStatusKey, () => '');

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function' || justFinishedTaskId !== undefined) return;
    const onSnack = (e: Event) => {
      const detail = (e as CustomEvent<Snack>).detail;
      if (!detail?.finish) return;
      if ('quiet' in detail.finish) setLiveJustFinished(null);
      else setLiveJustFinished(detail.finish.taskId);
    };
    window.addEventListener(SNACK_EVENT, onSnack);
    return () => {
      if (typeof window.removeEventListener === 'function') window.removeEventListener(SNACK_EVENT, onSnack);
    };
  }, [justFinishedTaskId]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function' || !liveJustFinished) return;
    const onDown = (e: PointerEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!el || el.closest('[data-v4-just-done-next]')) return;
      const other = el.closest('[data-tu-line], [data-v4-repeat-row], [data-v4-done-item]');
      if (!other) return;
      const id = other.getAttribute('data-tu-line') ?? other.getAttribute('data-v4-done-item');
      if (id === liveJustFinished || id === 'task:' + liveJustFinished) return;
      setLiveJustFinished(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      if (typeof document.removeEventListener === 'function') document.removeEventListener('pointerdown', onDown, true);
    };
  }, [liveJustFinished]);

  if (entries.length === 0) return null;
  const openRepDetail = onOpenRepeatDetail ?? openRepeatDetail;

  const uncheckTaskInPlace = async (taskId: string, observedSeq: number) => {
    if (store.readOnly) return;
    const latest = store.getTask(taskId);
    const res = buildUncheckTaskCommand(latest, store.getDayRecords(taskId), today, observedSeq);
    if (!res.ok) return;
    try {
      await store.commitOps(res.ops);
      snack({ text: res.notice, undo: { firstOpId: res.ops[0].opId } });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  };

  const uncheckRepeatInPlace = async (entry: ProjectedRepeat) => {
    if (store.readOnly) return;
    const liveRepeat = store.getRepeats().find(r => r.id === entry.repeat.id) ?? entry.repeat;
    if (!liveRepeat || liveRepeat.deleted_at) {
      snack({ text: '반복이 지워져서 되돌릴 수 없어요' });
      return;
    }
    const liveOcc = store.getOccurrences().find(o => o.repeat_id === entry.repeat.id && o.day === entry.day && !o.deleted_at) ?? entry.occurrence;
    const res = buildUncheckRepeatCommand(liveRepeat, entry.day, liveOcc, today, entry.occurrence?.seq ?? liveOcc?.seq);
    if (!res.ok) {
      if (res.reason === 'missing') snack({ text: '반복이 지워져서 되돌릴 수 없어요' });
      return;
    }
    try {
      await store.commitOps(res.ops);
      snack({ text: res.notice, undo: { firstOpId: res.ops[0].opId } });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  };

  return (
    <div className={foldClass ?? undefined} data-v4-today-done="" data-open={open || undefined}>
      <button type="button" className={v4.s1} data-v4-today-done-toggle="" data-v4-section-head="done" aria-expanded={open}
        aria-label={'오늘 끝낸 일 ' + entries.length + (open ? ' 접기' : ' 펼치기')} onClick={onToggle}>
        <span>오늘 끝낸 일</span><span className={v4.n}>{entries.length}</span>
        <span className={v4.chev} aria-hidden="true">{open ? '⌄' : '›'}</span>
      </button>
      {open && (
        <div className={d4.doneFoldBody} data-v4-today-done-list="">
          {entries.map(item => {
            if (item.kind === 'task') {
              const summary = taskDoneSummary(item.task, store.getDayRecords(item.task.id), today);
              const doneNote = resolvedDoneNoteLine(store, 'task', item.task.id, item.task.done_on);
              const pendingPhase = pendingDonePhaseForRow(store, 'task', item.task.id, today, item.task.status === 'done');
              const timeLabel = item.task.do_time ? formatLineTimeLabel(item.task.do_time, item.task.own_values) : null;
              const showNextChips =
                AFTER_WRITE && !store.readOnly && item.task.parent_id === null && activeJustFinished === item.task.id;
              return (
                <div key={item.key} className={d4.doneItemWrap}>
                  <div
                    className={d4.doneRow + (summary.partial ? ' ' + d4.doneRowPart : '')}
                    data-v4-done-item={item.key}
                    data-v4-done-kind="task"
                    data-v4-done-part={summary.partial ? 'true' : undefined}
                  >
                    <button
                      type="button"
                      className={d4.doneCheck}
                      data-v4-done-uncheck={item.key}
                      aria-label={taskActionLabel(item.task.title, '끝냄 취소')}
                      aria-pressed="true"
                      disabled={store.readOnly}
                      onClick={() => void uncheckTaskInPlace(item.task.id, item.task.seq)}
                    >
                      <span aria-hidden="true">✓</span>
                    </button>
                    <button
                      type="button"
                      className={d4.doneMain}
                      data-v4-done-open={item.key}
                      onClick={() => openDetail?.(item.task.id)}
                    >
                      <span className={d4.doneText}>
                        <span className={d4.doneTitle + (summary.partial ? ' ' + d4.doneTitlePart : '')} data-v4-done-title="">
                          {item.task.title.trim() || '제목 없음'}
                        </span>
                        {item.folderTitle && (
                          <span className={d4.doneFolder} data-v4-done-folder="">{item.folderTitle}</span>
                        )}
                        {summary.label && <span className={d4.doneMeta} data-v4-done-meta="">{summary.label}</span>}
                        {doneNote && <span className={d4.doneNote} data-v4-done-note={item.task.id}>{doneNote}</span>}
                        {pendingPhase && (
                          <span className={d4.donePending} data-tu-done-pending={pendingPhase}>
                            <i className={d4.donePendingDot} aria-hidden="true" />
                            {pendingDoneStatusText(pendingPhase)}
                          </span>
                        )}
                      </span>
                      {timeLabel && <span className={v4.clock} aria-label={'예정 시각 ' + timeLabel}>{timeLabel}</span>}
                    </button>
                  </div>
                  {/* 다음 할 일 v1 (mockup ⑤): one entry, the sheet at once (no 1·3·7일 뒤 chip step). */}
                  {showNextChips && (
                    <div className={d4.justDoneNext} data-v4-just-done-next={item.task.id}>
                      <button
                        type="button"
                        className={d4.justDoneChip}
                        aria-haspopup="dialog"
                        data-v4-just-done-open=""
                        onClick={() => {
                          setLiveJustFinished(null);
                          openNextTask(item.task.id);
                        }}
                      >
                        + 다음 할 일
                      </button>
                    </div>
                  )}
                </div>
              );
            }
            const r = item.entry;
            const liveRep = store.getRepeats().find(rep => rep.id === r.repeat.id) ?? r.repeat;
            const timed = scopeFeatureOn && !!r.time && r.unit === 'day' && !store.readOnly &&
              !liveRep.deleted_at && !liveRep.stopped_on && !!r.occurrence && !r.occurrence.deleted_at;
            const deletedRepeat = Boolean(liveRep.deleted_at);
            const summary = occurrenceDoneSummary(r.repeat, r.occurrence);
            const doneNote = resolvedDoneNoteLine(store, 'repeat', r.repeat.id, r.day, r.occurrence?.ext);
            const pendingPhase = pendingDonePhaseForRow(store, 'repeat', r.repeat.id, r.day, r.status === 'done');
            const timeLabel = r.time ? r.time.slice(0, 5) : null;
            return (
              <div
                key={item.key}
                className={d4.doneRow + (summary.partial ? ' ' + d4.doneRowPart : '')}
                data-v4-done-item={item.key}
                data-v4-done-kind="repeat"
                data-v4-done-part={summary.partial ? 'true' : undefined}
              >
                <button
                  type="button"
                  className={d4.doneCheck}
                  data-v4-done-uncheck={item.key}
                  data-v4-repeat-deleted={deletedRepeat ? 'true' : undefined}
                  aria-label={deletedRepeat ? '반복이 지워져서 되돌릴 수 없어요' : taskActionLabel(r.title, '끝냄 취소')}
                  aria-pressed="true"
                  title={deletedRepeat ? '반복이 지워져서 되돌릴 수 없어요' : undefined}
                  disabled={store.readOnly || deletedRepeat}
                  onClick={() => void uncheckRepeatInPlace(r)}
                >
                  <span aria-hidden="true">✓</span>
                </button>
                <button
                  type="button"
                  className={d4.doneMain}
                  data-v4-done-open={item.key}
                  onClick={() => {
                    const series = activeSeriesFor(r.repeat, store.getRepeats(), store.getOccurrences(), r.day);
                    openRepDetail({ repeatId: series.id, day: r.day });
                  }}
                >
                  <span className={d4.doneRepeatMark} data-v4-repeat-mark="" aria-hidden="true">↻</span>
                  <span className={d4.doneText}>
                    <span className={d4.doneTitle + (summary.partial ? ' ' + d4.doneTitlePart : '')} data-v4-done-title="">
                      {r.title.trim() || '제목 없음'}
                    </span>
                    {item.folderTitle && (
                      <span className={d4.doneFolder} data-v4-done-folder="">{item.folderTitle}</span>
                    )}
                    {summary.label && <span className={d4.doneMeta} data-v4-done-meta="">{summary.label}</span>}
                    {doneNote && <span className={d4.doneNote} data-v4-done-note={'rep|' + r.repeat.id + '|' + r.day}>{doneNote}</span>}
                    {pendingPhase && (
                      <span className={d4.donePending} data-tu-done-pending={pendingPhase}>
                        <i className={d4.donePendingDot} aria-hidden="true" />
                        {pendingDoneStatusText(pendingPhase)}
                      </span>
                    )}
                  </span>
                  {!timed && timeLabel && <span className={v4.clock} aria-label={'예정 시각 ' + timeLabel}>{timeLabel}</span>}
                </button>
                {timed && <button type="button" className={d4.doneTime} aria-haspopup="dialog"
                  aria-label={taskActionLabel(r.title, '시간 ' + timeLabel)}
                  onClick={() => setTiming({key:item.key,base:r.occurrence!.seq})}>
                  <span className={v4.clock}>{timeLabel}</span>
                </button>}
                {timed && timing?.key === item.key && <RepeatScopeSheet store={store} series={liveRep}
                  occurrence={r.occurrence} day={r.day} today={today} title={r.title} clock={timeLabel} dates={[]}
                  restoreTime={occurrenceThisOnlyDiff(liveRep,r.occurrence).time}
                  muted={liveRep.notify_off || r.occurrence?.ext?.notify_off === true}
                  close={() => setTiming(null)}
                  openDetail={() => { setTiming(null); openRepDetail({repeatId:liveRep.id,day:r.day}); }}
                  onTime={async value => {
                    if (value !== timeLabel) {
                      const op = buildOccurrenceEditOp(liveRep,r.day,{time:value},r.occurrence,timing.base);
                      await store.commitOps([op]);
                      snack({text:'이번 회차 시간만 바꿨어요.',undo:{firstOpId:op.opId}});
                    }
                    setTiming(null);
                  }} />}
              </div>
            );
          })}
          {openTodayRecord && <button type="button" className={d4.recordLink} data-v4-today-record="" aria-haspopup="dialog" onClick={openTodayRecord}>
            오늘의 기록 보기 <span aria-hidden="true">›</span>
          </button>}
        </div>
      )}
    </div>
  );
}

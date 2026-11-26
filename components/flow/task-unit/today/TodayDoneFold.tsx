'use client';
// Today's done fold ("✓ 끝낸 일 N ▾") at the end of today's section (preview accounts only).
// - Lists today's completed normal tasks and repeat occurrences together.
// - Check tap undoes in place (with observed base seq + undo snackbar); title tap opens 자세히 (never inline edit).
// - Partial done ("여기까지") stays muted with ✓ and its meta label, without strikethrough.
import { buildUncheckRepeatCommand, buildUncheckTaskCommand } from '../../../../lib/flow/task-unit/actions/time-grid-commands';
import { formatLineTimeLabel } from '../../../../lib/flow/task-unit/compute/line-time';
import { occurrenceDoneSummary, taskDoneSummary } from '../../../../lib/flow/task-unit/compute/record-kind';
import type { TodayDoneEntry } from '../../../../lib/flow/task-unit/compute/today-repeat-done';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { activeSeriesFor } from '../../../../lib/flow/task-unit/repeat/edit-model';
import type { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { openRepeatDetail, snack, type RepeatDetailTarget } from './preview-context';
import d4 from './TodayD4.module.css';

type ProjectedRepeat = ReturnType<typeof projectRepeats>[number];

export type TodayDoneFoldProps = {
  store: TuStore;
  today: string;
  entries: readonly TodayDoneEntry<ProjectedRepeat>[];
  hasAnyFolder: boolean;
  open: boolean;
  onToggle: () => void;
  foldClass?: string;
  openDetail?: (id: string) => void;
  onOpenRepeatDetail?: (target: RepeatDetailTarget) => void;
};

export function TodayDoneFold({
  store,
  today,
  entries,
  hasAnyFolder,
  open,
  onToggle,
  foldClass,
  openDetail,
  onOpenRepeatDetail,
}: TodayDoneFoldProps) {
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
    <div className={(foldClass ?? '') + ' ' + d4.doneFold} data-v4-today-done="" data-open={open || undefined}>
      <button type="button" className={d4.doneFoldBtn} data-v4-today-done-toggle="" aria-expanded={open} onClick={onToggle}>
        <span className={d4.doneFoldCheck} aria-hidden="true">✓</span>
        <span>끝낸 일 {entries.length}</span>
        <span className={d4.doneFoldCaret} aria-hidden="true">{open ? '접기 ▴' : '▾'}</span>
      </button>
      {open && (
        <div className={d4.doneFoldBody} data-v4-today-done-list="">
          {entries.map(item => {
            if (item.kind === 'task') {
              const summary = taskDoneSummary(item.task, store.getDayRecords(item.task.id), today);
              const timeLabel = item.task.do_time ? formatLineTimeLabel(item.task.do_time, item.task.own_values) : null;
              return (
                <div
                  key={item.key}
                  className={d4.doneRow + (summary.partial ? ' ' + d4.doneRowPart : '')}
                  data-v4-done-item={item.key}
                  data-v4-done-kind="task"
                  data-v4-done-part={summary.partial ? 'true' : undefined}
                >
                  <button
                    type="button"
                    className={d4.doneCheck}
                    data-v4-done-uncheck={item.key}
                    aria-label="끝냄 취소"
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
                    {timeLabel && <span className={d4.doneTime}>{timeLabel}</span>}
                    <span className={d4.doneTitle + (summary.partial ? ' ' + d4.doneTitlePart : '')} data-v4-done-title="">
                      {item.task.title.trim() || '제목 없음'}
                    </span>
                    {summary.label && <span className={d4.doneMeta} data-v4-done-meta="">{summary.label}</span>}
                    {(item.folderTitle || hasAnyFolder) && (
                      <span className={d4.doneFolder} data-v4-done-folder="">{item.folderTitle ?? '폴더 없음'}</span>
                    )}
                  </button>
                </div>
              );
            }
            const r = item.entry;
            const liveRep = store.getRepeats().find(rep => rep.id === r.repeat.id) ?? r.repeat;
            const deletedRepeat = Boolean(liveRep.deleted_at);
            const summary = occurrenceDoneSummary(r.repeat, r.occurrence);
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
                  aria-label={deletedRepeat ? '반복이 지워져서 되돌릴 수 없어요' : '끝냄 취소'}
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
                  {timeLabel && <span className={d4.doneTime}>{timeLabel}</span>}
                  <span className={d4.doneTitle + (summary.partial ? ' ' + d4.doneTitlePart : '')} data-v4-done-title="">
                    {r.title.trim() || '제목 없음'}
                  </span>
                  {summary.label && <span className={d4.doneMeta} data-v4-done-meta="">{summary.label}</span>}
                  {(item.folderTitle || hasAnyFolder) && (
                    <span className={d4.doneFolder} data-v4-done-folder="">{item.folderTitle ?? '폴더 없음'}</span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

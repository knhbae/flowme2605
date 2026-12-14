'use client';
// v1.4 Folder Screen v2 (M1), Change Toast & Detail Sheet (M2), Section Removal Modal (e6 / adds C ⑥),
// Milestone Menu / Linked List / Delete Sheet, and Folder ⋯ Menu v14.
// Gated behind V14_UI in FoldersView.tsx; pure helpers live in ../v14-view.ts.
import { taskActionLabel } from '../line/task-action-label';
import { useCallback, Fragment, lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { checkless, eventEnd, isEventRow, isHeading, rowMark, rowShow } from '../../../../lib/flow/task-unit/model/event-read';
import { EventCalendar, eventSlotClass, BaseDayIcon, baseSlotClass } from '../line/EventMark';
import { BaseDayTag } from '../line/BaseDayTag';
import { flushSync } from 'react-dom';
import { checkCommand, transferTasks, type Destination } from '../../../../lib/flow/task-unit/actions/commands';
import { isTuDate, localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { todayPeriodLabel } from '../../../../lib/flow/task-unit/compute/workspace';
import { aheadWords, finishedHead, finishWords, FINISH_SEEN_KEY, folderFinish, folderOneTime, nextTask } from '../../../../lib/flow/task-unit/compute/folder-finish';
import { BASEDAY_MOVES_OPEN, baseDayPlan, baseDayPlanOps } from '../../../../lib/flow/task-unit/compute/base-day-move';
import { baseDayPutOps, baseHead, folderBaseDays, MAX_BASE_DAYS } from '../../../../lib/flow/task-unit/compute/base-snap';
import { baseDayWrite, baseFollow } from '../../../../lib/flow/task-unit/model/event-read';
import { keyBetween } from '../../../../lib/flow/task-unit/model/sort-key';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { liveParentAndRoot } from '../../../../lib/flow/task-unit/compute/subtask-own';
import { SAVE_STATUS_LABEL, sendNoticeText, startSendWatch, type SendPhase, type SendWatch } from '../../../../lib/flow/task-unit/compute/send-watch';
import { doneText, eulReul } from '../../../../lib/flow/task-unit/compute/today-d4';
import type { FlowImport } from '../../../../lib/flow/task-unit/flow/api';
import { newBatchId, newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { RecordNote } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuAnchorSeries } from '../../../../lib/flow/task-unit/model/anchor-series';
import { useOptionalTaskActions } from '../actions/TaskActions';
import { addBelowTarget, TuLineList } from '../line/TuLineList';
import { revealLine } from '../today/reveal';
import { publicFlowPath, type FlowAccess } from '../flows/FlowContext';
import { reviewSourceLine, REVIEW_SOURCE_MISSING } from '../../../../lib/flow/task-unit/flow/link-update';
import { useFirstCut } from '../FirstCut';
import { canReview } from '../../../../lib/flow/task-unit/flow/first-cut';
import { SheetHead, SheetSection } from '../today/SheetShell';
import { openSaveStatus, snack, usePreview } from '../today/preview-context';
import { parentDoneSnack } from '../actions/parent-done-snack';
import { subDoneSnack } from '../today/sub-finish';
import { RepeatRowV4 } from '../repeat/RepeatRowV4';
import { phoneScreen } from '../phone';
import { useSendPhase } from '../today/use-send-phase';
import { V14Icon } from '../v14-icons';
import s from '../v14-ui.module.css';
import { InlineFolderTitle } from './FolderForm';
import fhead from './FolderHead.module.css';
import line from '../line/TuLine.module.css';
import { rowDayWord, rowWhen } from '../../../../lib/flow/task-unit/compute/row-when';
import { allTaskSlots, finishFreedText, minutesClock } from '../../../../lib/flow/task-unit/model/time-blocks';
import { RowWhen, rowAlarmIcon, type RowIcon } from '../line/RowWhen';
import { intervalRowMeta } from '../../../../lib/flow/task-unit/repeat/engine';

import {
  applyGap,
  buildFolderDateGroups,
  folderDateUnit,
  buildOwnValuesPatch,
  buildSectionGroups,
  classifyOverdueAndDueWaiting,
  computeGap,
  folderBelowPlan,
  folderPeersAfter,
  folderShownAfter,
  folderShownRows,
  formatDependentPinNote,
  formatGapLabel,
  formatV14Day,
  formatV14ShortDay,
  hasBaseCycle,
  importedRepeatSections,
  linksTo,
  planMilestoneDelete,
  planMilestoneMove,
  planSectionRemove,
  readTaskChecks,
  readTaskSection,
  repeatStopDay,
  resolveLinkedDate,
  resolvePastTaskDoneNote,
  seriesMovedRepeats,
  summarizeMilestones,
  withMovedRepeats,
  type FolderShownRow,
  type V14BundleRemovePlan,
  type V14MilestoneMovePlan,
  type V14MilestoneSummary,
  type V14SectionDef,
} from '../v14-view';
import { FolderIcon, folderColors } from './FolderIcon';
import { FolderMonthCalendar } from './FolderMonthCalendar';
import { belowIds, belowPassed, type BelowLine } from './folder-write';
import { FolderWriteLine, freshWrite } from './FolderWriteLine';
import { settleSections, wantSection } from './section-queue';
import { REWARD_V1 } from '../reward-flag';
import { FolderFootprintBox } from '../reward/FolderFootprint';
import { I3_WEEK_PICK } from '../v14-flag';
import type { BaseDateEdit } from '../line/BaseDateChange';
const BaseDateChange = lazy(() => import('../line/BaseDateChange'));
const FallbackWhen = lazy(() => import('../line/WhenSheet').then(m => ({ default: m.TaskWhenSheet })));
const FallbackCalendar = lazy(() => import('../line/DateSheet').then(m => ({ default: m.DateSheet })));

// Flow 보내기 F2 (G-02): load the send sheet and folder-to-flow only when opened, never on the first load.
const LazyFlowSendSheet = lazy(() => import('../flows/FlowSendSheet'));
const LazySentFolderNotice = lazy(() => import('../flows/FlowSendSheet').then(m => ({ default: m.SentFolderNotice })));
// 끝이 있는 폴더 §4 [다시 하기]: this folder sent to myself and taken again (the '이 Flow로 새 폴더 만들기' sheet).
const LazyFolderAgain = lazy(() => import('./FolderAgain'));
// 날짜 미정 일정 보관: the rows of repeats waiting for their 기준 날, loaded only for a folder holding one.
const LazySeriesRows = lazy(() => import('./SeriesRows'));

export type FolderV14ViewMode = 'date' | 'section';

export { archiveFolderOp, isFolderArchived } from './folder-archive';

const EMPTY_RECORD_NOTES: readonly RecordNote[] = [];
const EMPTY_SERIES: readonly TuAnchorSeries[] = [];
const NOOP_UNSUB = () => {};
const NOOP_SUBSCRIBE = () => NOOP_UNSUB;

function iGa(word: string): '이' | '가' {
  return eulReul(word) === '을' ? '이' : '가';
}

function readSectionDefs(folder: TuFolder, run?: FlowImport): V14SectionDef[] {
  const raw = (folder.ext as { sections?: unknown } | null)?.sections
    ?? (run?.flow as unknown as { ext?: { sections?: unknown } } | undefined)?.ext?.sections;
  if (!Array.isArray(raw)) return [];
  const defs: V14SectionDef[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.key === 'string' && rec.key.trim() && typeof rec.label === 'string' && rec.label.trim()) {
      defs.push({
        key: rec.key,
        label: rec.label,
        anchorKey: typeof rec.anchorKey === 'string' ? rec.anchorKey : null,
      });
    }
  }
  return defs;
}

/** Folder ⋯ menu. Undo is the same workspace-wide change as on 오늘 and the folder list. */
export function FolderMenuV14Sheet({
  title,
  readOnly,
  hasBundles,
  viewMode,
  undoLabel = null,
  onUndo,
  onSelect,
  onWeekSelect,
  weekPickCount,
  onOrganize,
  onExportFolder,
  onRename,
  onEdit = onRename,
  onToggleViewMode,
  onExportFlow,
  onRemoveSection,
  onAddBaseDay,
  baseDayCount = 0,
  onArchive,
  archived,
  onDelete,
  close,
}: {
  title: string;
  readOnly: boolean;
  hasBundles: boolean;
  viewMode: FolderV14ViewMode;
  undoLabel?: string | null;
  onUndo?: () => void;
  onSelect?: () => void;
  onWeekSelect?: () => void;
  weekPickCount?: number;
  onOrganize?: () => void;
  onExportFolder?: () => void;
  onRename: () => void;
  onEdit?: () => void;
  onToggleViewMode: () => void;
  onExportFlow?: () => void;
  onRemoveSection?: () => void;
  /** 끝이 있는 폴더 v1.2: '기준 날 정하기' (at most MAX_BASE_DAYS in a folder; baseDayCount: how many it holds). */
  onAddBaseDay?: () => void;
  baseDayCount?: number;
  /** Shown only when given (FoldersView: V14_FOLDER_ARCHIVE): 폴더 보관, or 다시 열기 when `archived`. */
  onArchive?: () => void;
  archived?: boolean;
  onDelete: () => void;
  close: () => void;
}) {
  const act = (fn: () => void) => () => {
    close();
    fn();
  };
  return (
    <div className={s.scrim} data-v4-scrim="" onClick={close}>
      <SheetSection
        close={close}
        className={s.sheet}
        role="dialog"
        aria-modal="true"
        aria-label="폴더 메뉴"
        data-v4-folder-menu="v14"
        data-v4-sheet="menu"
        onClick={e => e.stopPropagation()}
      >
        <SheetHead title={title} close={close} />
        <div className={s.sbody}>
          {/* 폴더 화면 1차 (12/14): 이름 바꾸기 · 폴더 설정 · 계획 공유하기(Flow로 보내기) · 내보내기 first; the other tools under a line; 보관 · 지우기 last. */}
          <button type="button" className={s.mi} disabled={readOnly} onClick={act(onRename)}>
            <V14Icon name="edit" />
            <b>이름 바꾸기</b>
          </button>
          <button type="button" className={s.mi} disabled={readOnly} onClick={act(onEdit)}>
            <V14Icon name="folder" />
            <b>폴더 설정</b>
            <span>색 · 아이콘 · 기준 날 · 고정</span>
          </button>
          {onExportFlow && (
            <button type="button" className={s.mi} disabled={readOnly} data-v14-menu-export-flow="" onClick={act(onExportFlow)}>
              <V14Icon name="share" />
              <b>계획 공유하기</b>
              <span>개인 메모·기록을 빼고 링크나 글로 보내요</span>
            </button>
          )}
          {onExportFolder && (
            <button type="button" className={s.mi} data-v14-menu-export-folder="" onClick={act(onExportFolder)}>
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
              </svg>
              <b>이 폴더 내보내기</b>
            </button>
          )}
          <div className={s.hr} />
          {onUndo && (
            <button type="button" className={s.mi} disabled={readOnly || undoLabel === null} data-v4-undo-last="" onClick={act(onUndo)}>
              <V14Icon name="undo" />
              <b style={{ overflowWrap: 'anywhere' }}>최근 변경 되돌리기{undoLabel ? ' · ' + undoLabel : ''}</b>
              {undoLabel === null && <span>변경 없음</span>}
            </button>
          )}
          <button
            type="button"
            className={s.mi}
            disabled={!hasBundles}
            data-v14-menu-view=""
            onClick={act(onToggleViewMode)}
          >
            <V14Icon name="view" />
            <b>날짜별 / 묶음별</b>
            <span>
              {hasBundles
                ? viewMode === 'date'
                  ? '지금은 날짜별로 보는 중'
                  : '지금은 묶음별로 보는 중'
                : '묶음이 없어 지금은 날짜별만 있어요'}
            </span>
          </button>
          {onAddBaseDay && (
            <button type="button" className={s.mi} disabled={readOnly || baseDayCount >= MAX_BASE_DAYS} data-v14-menu-base-day={baseDayCount}
              onClick={act(onAddBaseDay)}>
              <EventCalendar size={20} />
              <b>기준 날 정하기</b>
              <span>{baseDayCount >= MAX_BASE_DAYS ? '기준 날은 폴더마다 ' + MAX_BASE_DAYS + '개까지예요'
                : '이삿날처럼 중요한 날을 두면, 날짜를 고른 할 일이 그날을 따라가요'}</span>
            </button>
          )}
          {onWeekSelect && (
            <button type="button" className={s.mi} disabled={readOnly || weekPickCount === 0} data-v14-menu-week-pick="" onClick={act(onWeekSelect)}>
              <EventCalendar size={20} />
              <b>이번 주 할 일 고르기</b>
              {weekPickCount !== undefined && <span>{weekPickCount ? '날짜 없는 일 ' + weekPickCount + '개' : '고를 일이 없어요'}</span>}
            </button>
          )}
          {onSelect && (
            <button type="button" className={s.mi} disabled={readOnly} data-v4-folder-select="" onClick={act(onSelect)}>
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <rect x="4" y="4" width="16" height="16" rx="3" /><path d="m8 12 3 3 5-6" />
              </svg>
              <b>고르기</b>
            </button>
          )}
          {onOrganize && (
            <button type="button" className={s.mi} disabled={readOnly} data-v4-organize="" onClick={act(onOrganize)}>
              <V14Icon name="folder" />
              <b>정리하기</b>
              <span>폴더 순서를 바꾸거나 다른 폴더와 합쳐요.</span>
            </button>
          )}
          {hasBundles && onRemoveSection && (
            <button type="button" className={s.mi} disabled={readOnly} data-v14-menu-remove-section="" onClick={act(onRemoveSection)}>
              <V14Icon name="split" />
              <b>묶음 빼기</b>
              <span>가져온 묶음 하나를 통째로 빼요</span>
            </button>
          )}
          <div className={s.hr} />
          {onArchive && (
            <button type="button" className={s.mi} disabled={readOnly} data-v14-menu-archive={archived ? 'reopen' : ''} onClick={act(onArchive)}>
              <V14Icon name="archive" />
              <b>{archived ? '다시 열기' : '폴더 보관'}</b>
              <span>{archived ? '폴더 목록으로 다시 올려요' : '폴더 목록에서 내려요. 할 일과 기록은 그대로 남아요'}</span>
            </button>
          )}
          <button type="button" className={s.mi + ' ' + s.miDg} disabled={readOnly} data-v14-menu-delete="" onClick={act(onDelete)}>
            <V14Icon name="trash" />
            <b>폴더 지우기</b>
            <span>할 일을 남길지 같이 지울지 골라요</span>
          </button>
        </div>
      </SheetSection>
    </div>
  );
}

/** M1 ⑨ + adds C ⑥: Section removal confirmation modal (e6 + §12). */
export function SectionRemoveSheet({
  folderTitle,
  sectionLabel,
  plan,
  stopping = 0,
  readOnly,
  onConfirm,
  close,
}: {
  folderTitle: string;
  sectionLabel: string;
  plan: V14BundleRemovePlan<TuTask, TuRepeat>;
  /** r5c: how many of plan.openFlowRepeats hold a record and stop instead of going to the trash (repeatStopDay). */
  stopping?: number;
  readOnly: boolean;
  onConfirm: (userChoice: 'remove' | 'keep') => void;
  close: () => void;
}) {
  const [userChoice, setUserChoice] = useState<'remove' | 'keep'>('remove');
  const openCount = plan.openFlowTasks.length + plan.openFlowRepeats.length - stopping;
  const doneCount = plan.doneTasks.length + plan.doneRepeatCount;
  const userTasks = plan.userAddedOpenTasks;
  const userPreview =
    userTasks.length === 1
      ? `${userTasks[0].title}${userTasks[0].do_date ? ' · ' + formatV14Day(userTasks[0].do_date) : ''}`
      : userTasks.length > 1
        ? `${userTasks[0].title} 외 ${userTasks.length - 1}개`
        : '';

  return (
    <div className={s.scrim} data-v4-scrim="" onClick={close}>
      <SheetSection
        close={close}
        className={s.sheet + ' ' + s.sheetHasFoot}
        role="dialog"
        aria-modal="true"
        aria-label={`'${sectionLabel}' 묶음 빼기`}
        data-v14-section-remove=""
        data-v4-sheet=""
        onClick={e => e.stopPropagation()}
      >
        <SheetHead title={`'${sectionLabel}' 묶음을 뺄까요?`} close={close} />
        <div className={s.sbody}>
          {openCount > 0 && (
            <div className={s.cfl}>
              <V14Icon name="trash" />
              <span className={s.cflTx}>
                안 끝낸 Flow 일 {openCount}개는 휴지통으로 가요
                <small>휴지통에서 다시 살릴 수 있어요</small>
              </span>
            </div>
          )}
          {stopping > 0 && (
            <div className={s.cfl} data-v14-section-stop={stopping}>
              <V14Icon name="archive" />
              <span className={s.cflTx}>
                기록이 있는 반복 {stopping}개는 멈추기만 해요
                <small>한 기록은 지우지 않아요</small>
              </span>
            </div>
          )}
          {doneCount > 0 && (
            <div className={s.cfl}>
              <V14Icon name="archive" />
              <span className={s.cflTx}>
                끝낸 일 {doneCount}개는 폴더 &apos;지난 일&apos;에 남아요
                <small>한 기록은 지우지 않아요</small>
              </span>
            </div>
          )}
          {plan.bundleMilestone && (
            <div className={s.cfl + (userTasks.length === 0 ? ' ' + s.cflNb : '')}>
              <BaseDayTag />
              <span className={s.cflTx}>
                기준 날 &apos;{plan.bundleMilestone.title}&apos;
                {plan.bundleMilestoneDate ? `(${formatV14ShortDay(plan.bundleMilestoneDate)})` : ''}도 같이 빠져요
                <small>{formatDependentPinNote(plan.outsideDependents)}</small>
              </span>
            </div>
          )}
          {userTasks.length > 0 && (
            <>
              <div className={s.cfl + ' ' + s.cflNb}>
                <V14Icon name="edit" />
                <span className={s.cflTx}>
                  내가 더한 일 {userTasks.length}개
                  <small>{userPreview}</small>
                </span>
              </div>
              <div className={s.rdos} role="radiogroup" aria-label="내가 더한 일 처리">
                <button
                  type="button"
                  role="radio"
                  aria-checked={userChoice === 'remove'}
                  className={s.rdo}
                  data-v14-user-choice="remove"
                  onClick={() => setUserChoice('remove')}
                >
                  <span className={s.rdoCircle} aria-hidden="true" />
                  <span>
                    같이 빼기
                    <small>휴지통으로 가요</small>
                  </span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={userChoice === 'keep'}
                  className={s.rdo}
                  data-v14-user-choice="keep"
                  onClick={() => setUserChoice('keep')}
                >
                  <span className={s.rdoCircle} aria-hidden="true" />
                  <span>
                    폴더에 남기기
                    <small>묶음 없이 {folderTitle}에 남아요</small>
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
        <div className={s.sfoot}>
          <div className={s.bt2}>
            <button type="button" className={s.btn + ' ' + s.btnS} onClick={close}>
              취소
            </button>
            <button
              type="button"
              className={s.btn + ' ' + s.btnP}
              disabled={readOnly}
              data-v14-section-remove-confirm=""
              onClick={() => onConfirm(userChoice)}
            >
              빼기
            </button>
          </div>
        </div>
      </SheetSection>
    </div>
  );
}

/** M1 ⑩: Milestone Delete Confirmation Sheet with [날짜만 빼기] and [지우기]. */
export function MilestoneDeleteSheet({
  milestone,
  linkedCount,
  hadDate,
  seriesCount = 0,
  readOnly,
  onClearDateOnly,
  onDelete,
  close,
}: {
  milestone: TuTask;
  linkedCount: number;
  hadDate: boolean;
  /** 날짜 미정 일정 보관: repeats counted from it (they stay: placed ones as they are, waiting ones until a date is picked). */
  seriesCount?: number;
  readOnly: boolean;
  onClearDateOnly: () => void;
  onDelete: () => void;
  close: () => void;
}) {
  return (
    <div className={s.scrim} data-v4-scrim="" onClick={close}>
      <SheetSection
        close={close}
        className={s.sheet + ' ' + s.sheetHasFoot}
        role="dialog"
        aria-modal="true"
        aria-label={`'${milestone.title}' 기준 날 지우기`}
        data-v14-ms-delete=""
        data-v4-sheet=""
        onClick={e => e.stopPropagation()}
      >
        <SheetHead title={`'${milestone.title}' 기준 날을 지울까요?`} close={close} />
        <div className={s.sbody}>
          {seriesCount > 0 && (
            <div className={s.cfl} data-v14-ms-delete-series={seriesCount}>
              <V14Icon name="link" />
              <span className={s.cflTx}>
                {`'${milestone.title}'${eulReul(milestone.title)} 지워도 묶인 반복 ${seriesCount}개는 폴더에 남아요`}
                <small>{hadDate ? '놓인 날짜 그대로 남고, 더는 따라 움직이지 않아요' : '날짜를 다시 정하면 그 날짜에 맞춰 시작해요'}</small>
              </span>
            </div>
          )}
          {(linkedCount > 0 || seriesCount === 0) && <div className={s.cfl}>
            <V14Icon name="link" />
            <span className={s.cflTx}>
              {hadDate
                ? `기준 날을 지우면 따라오는 할 일 ${linkedCount}개는 지금 날짜로 남아요`
                : `기준 날을 지우면 따라오는 할 일 ${linkedCount}개는 날짜 없이 '확인'이 붙어 남아요`}
              <small>
                그 뒤로는 {milestone.title}
                {eulReul(milestone.title)} 따라 움직이지 않아요
              </small>
            </span>
          </div>}
          <div className={s.cfl + ' ' + s.cflNb}>
            <V14Icon name="cal" />
            <span className={s.cflTx}>
              날짜를 아직 모른다면 날짜만 빼 두세요
              <small>기준 날은 남고, 따라오는 할 일 {linkedCount}개는 날짜가 정해질 때까지 기다려요</small>
            </span>
          </div>
          <p className={s.note}>지운 기준 날은 휴지통에 있어요.</p>
        </div>
        <div className={s.sfoot}>
          <div className={s.bt2}>
            <button
              type="button"
              className={s.btn + ' ' + s.btnS}
              disabled={readOnly || !hadDate}
              data-v14-ms-clear-date=""
              onClick={onClearDateOnly}
            >
              날짜만 빼기
            </button>
            <button
              type="button"
              className={s.btn + ' ' + s.btnP}
              disabled={readOnly}
              data-v14-ms-delete-confirm=""
              onClick={onDelete}
            >
              지우기
            </button>
          </div>
        </div>
      </SheetSection>
    </div>
  );
}

/**
 * M2 ① / ⑤ / ⑥: 10-second 2-line change toast with [보기] and [되돌리기].
 * 저장 믿음 (12/1, Codex int-v14 r1 FIX 3): `phase` is the change's way to the server (compute/send-watch). The done text
 * ('…옮겼어요') and the moved counts show only once the server applied it; before that '보내는 중이에요', and a 503 or a
 * lost connection reads '기기에 보관했어요…', a refusal '저장하지 못했어요', with 저장 상태 in place of 보기. The
 * 10-second timer starts once the change has an answer.
 */
/**
 * 이동 알림은 명령을 따라간다 (Codex int-v14 r2 FIX 1): '…옮겼어요 [보기][되돌리기]' is said once for a move, when its command
 * is applied — with the toast open, or after it closed while the move waited (저장 상태, 닫기, the 10 seconds) and a retry
 * or the automatic resend got it through. `announced`: the move it was last said for. A move undone or replaced is not said.
 */
export function moveToastDue(move: { firstOpId: string } | null, phase: SendPhase, announced: string | null): boolean {
  return !!move && phase === 'sent' && announced !== move.firstOpId;
}

export function V14ChangeToast({
  line1,
  line2,
  phase = 'sent',
  onView,
  onUndo,
  onSaveStatus,
  onDismiss,
}: {
  line1: string;
  line2?: string;
  phase?: SendPhase;
  onView?: () => void;
  onUndo?: () => void;
  onSaveStatus?: () => void;
  onDismiss: () => void;
}) {
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    if (phase === 'sending') return;
    const timer = setTimeout(() => dismiss.current(), 10000);
    return () => clearTimeout(timer);
  }, [line1, line2, phase]);
  const trouble = phase === 'failed' || phase === 'waiting' || phase === 'unknown';
  const sub = phase === 'sent' ? line2 : undefined;

  return (
    <div className={s.toast2} role="status" aria-live="polite" data-v14-change-toast="" data-v4-send={phase}>
      <div className={s.toastTx}>
        <b>{sendNoticeText(phase, line1)}</b>
        {sub && <span>{sub}</span>}
      </div>
      <div className={s.toastBt}>
        {trouble && onSaveStatus ? (
          <button type="button" data-v14-toast-status="" onClick={onSaveStatus}>
            {SAVE_STATUS_LABEL}
          </button>
        ) : (
          onView && (
            <button type="button" data-v14-toast-view="" onClick={onView}>
              보기
            </button>
          )
        )}
        {onUndo && phase !== 'failed' && (
          <button type="button" data-v14-toast-undo="" onClick={onUndo}>
            되돌리기
          </button>
        )}
      </div>
      {phase !== 'sending' && <span key={phase} className={s.toastBar} aria-hidden="true" />}
    </div>
  );
}

/** M2 ②: Change Detail Sheet showing moved tasks + unchanged tasks with reasons & in-place '이삿날에 잇기'. */
export function ChangeViewSheet({
  plan,
  linkedInSheet,
  onLinkPinned,
  onCancelLink,
  onUndo,
  readOnly,
  close,
}: {
  plan: V14MilestoneMovePlan<TuTask, TuRepeat>;
  linkedInSheet: ReadonlyMap<string, { gapLabel: string; oldDate: string; newDate: string; firstOpId: string }>;
  onLinkPinned: (task: TuTask) => void;
  onCancelLink: (taskId: string, firstOpId: string) => void;
  onUndo: () => void;
  readOnly: boolean;
  close: () => void;
}) {
  const title =
    plan.oldDate && plan.newDate
      ? `${plan.milestone.title} ${formatV14ShortDay(plan.oldDate)} → ${formatV14ShortDay(plan.newDate)}`
      : plan.newDate
        ? `${plan.milestone.title} · ${formatV14Day(plan.newDate)}`
        : `${plan.milestone.title} · 날짜 뺌`;
  const stayedCount = plan.stayedDone.length + plan.stayedPinned.length + plan.stayedRepeats.length;

  return (
    <div className={s.scrim} data-v4-scrim="" onClick={close}>
      <SheetSection
        close={close}
        className={s.sheet + ' ' + s.sheetTall + ' ' + s.sheetHasFoot}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-v14-change-view=""
        data-v4-sheet=""
        onClick={e => e.stopPropagation()}
      >
        <SheetHead title={title} close={close} />
        <div className={s.sbody}>
          {plan.toast.unlinkedNote && <p className={s.note}>{plan.toast.unlinkedNote}</p>}
          <div className={s.lab}>같이 움직인 일 {plan.movedTasks.length + plan.movedRepeats.length}</div>
          <div className={s.lns}>
            {plan.movedRepeats.map(m => {
              // the first day when it moved, else the end (a round counted to the day before keeps its first day)
              const end = m.oldDate === m.newDate, day = (d: string | null) => (d ? formatV14ShortDay(d) : end ? '없음' : '기다림');
              return (
                <div key={m.repeat.id} className={s.ln} data-v14-moved-repeat={m.repeat.id}>
                  <span className={s.lnName}>{m.repeat.title} · 반복</span>
                  <span className={s.lnDate}>
                    {end && '끝 '}<span className={s.lnOld}>{day(end ? m.oldEnd : m.oldDate)}</span> →{' '}
                    <b>{day(end ? m.newEnd : m.newDate)}</b>
                  </span>
                </div>
              );
            })}
            {plan.movedTasks.map(m => (
              <div key={m.task.id} className={s.ln}>
                <span className={s.lnName}>{m.task.title}</span>
                <span className={s.lnDate}>
                  <span className={s.lnOld}>{m.oldDate ? formatV14ShortDay(m.oldDate) : '기다림'}</span> →{' '}
                  <b className={m.becamePast ? s.lateTxt : undefined}>
                    {m.newDate ? formatV14ShortDay(m.newDate) : '기다림'}
                    {m.becamePast ? ' · 지난 날짜' : ''}
                  </b>
                </span>
              </div>
            ))}
          </div>
          {stayedCount > 0 && (
            <>
              <div className={s.lab}>그대로인 일 {stayedCount}</div>
              <div className={s.lns}>
                {plan.stayedDone.map(t => (
                  <div key={t.id} className={s.ln + ' ' + s.lnTwo + ' ' + s.lnDim}>
                    <span className={s.lnName}>
                      {t.title}
                      <small>끝낸 일{t.done_on ? ` · ${formatV14ShortDay(t.done_on)}` : ''}</small>
                    </span>
                  </div>
                ))}
                {plan.stayedPinned.map(t => {
                  const justLinked = linkedInSheet.get(t.id);
                  if (justLinked) {
                    return (
                      <div key={t.id} className={s.ln + ' ' + s.lnTwo + ' ' + s.lnLkd}>
                        <span className={s.lnName}>
                          {t.title}
                          <small>
                            <span className={s.lk}>
                              <V14Icon name="link" size={12} />
                              {justLinked.gapLabel}
                            </span>{' '}
                            {formatV14ShortDay(justLinked.oldDate)} →{' '}
                            <span className={s.to}>{formatV14ShortDay(justLinked.newDate)}</span>
                          </small>
                        </span>
                        <button
                          type="button"
                          className={s.lnAct}
                          disabled={readOnly}
                          onClick={() => onCancelLink(t.id, justLinked.firstOpId)}
                        >
                          취소
                        </button>
                      </div>
                    );
                  }
                  return (
                    <div key={t.id} className={s.ln + ' ' + s.lnTwo}>
                      <span className={s.lnName}>
                        {t.title}
                        <small>날짜 고정{t.do_date ? ` · ${formatV14Day(t.do_date)}` : ''}</small>
                      </span>
                      {plan.newDate && (
                        <button
                          type="button"
                          className={s.lnAct}
                          disabled={readOnly}
                          data-v14-link-pinned={t.id}
                          onClick={() => onLinkPinned(t)}
                        >
                          {plan.milestone.title}에 잇기
                        </button>
                      )}
                    </div>
                  );
                })}
                {plan.stayedRepeats.map(r => (
                  <div key={r.repeat.id} className={s.ln + ' ' + s.lnTwo}>
                    <span className={s.lnName}>
                      {r.repeat.title}
                      <small>
                        반복 · {r.ruleText}
                        {r.untilDate ? ` · ${formatV14ShortDay(r.untilDate)}까지` : ''}
                      </small>
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
        <div className={s.sfoot}>
          <button
            type="button"
            className={s.btn + ' ' + s.btnS + ' ' + s.btnW}
            disabled={readOnly}
            onClick={() => {
              close();
              onUndo();
            }}
          >
            되돌리기
          </button>
        </div>
      </SheetSection>
    </div>
  );
}

type LastMoveUndo = {
  milestoneId: string;
  oldDate: string | null;
  firstOpId: string;
  plan: V14MilestoneMovePlan<TuTask, TuRepeat>;
  /** 저장 믿음: the rows the move's command touched, followed to the server (compute/send-watch). */
  watch: SendWatch | null;
  /** 날짜 미정 일정 보관 규칙 4: rounds of its repeats not placed because their day is past ("지난 5회는 넣지 않았어요"). */
  missed?: number;
};

/** Estimate whether a completion memo overflows 2 lines before DOM measurement (SSR & initial render). */
export function isLongPastMemo(text: string): boolean {
  const lines = text.split('\n');
  if (lines.length > 2) return true;
  let units = 0;
  for (const line of lines) {
    units += Math.max(1, Math.ceil([...line].length / 26));
  }
  return units > 2;
}

function PastDoneMemo({
  taskId,
  text,
  open,
  onToggle,
}: {
  taskId: string;
  text: string;
  open: boolean;
  onToggle: () => void;
}) {
  const textRef = useRef<HTMLSpanElement>(null);
  const [expandable, setExpandable] = useState(() => isLongPastMemo(text));

  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el || open) return;
    const measure = () => {
      if (!el.clientHeight) return;
      const lineHeight = Number.parseFloat(getComputedStyle(el).lineHeight);
      setExpandable(el.scrollHeight > lineHeight * 2 + 1);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open, expandable]);

  if (!expandable && !open) {
    return (
      <div className={s.rowMemo + ' ' + s.rowMemoPlain} data-v14-past-memo={taskId}>
        <span ref={textRef} className={s.rowMemoText}>{text}</span>
      </div>
    );
  }
  return (
    <button
      type="button"
      className={s.rowMemo + (open ? ' ' + s.rowMemoOpen : '')}
      data-v14-past-memo={taskId}
      aria-expanded={open}
      onClick={onToggle}
    >
      <span ref={textRef} className={s.rowMemoText}>{text}</span>
    </button>
  );
}

export function FolderV2Detail({
  folder,
  store,
  tasks,
  today,
  flows,
  run,
  wide = false,
  calendar = true,
  viewMode,
  onChangeViewMode,
  removeSectionSignal,
  sendFlowSignal,
  addBaseDaySignal,
  onLegacyExportFlow,
  onOpenTask,
  onReopen,
  onOpenFolder,
  onRename,
  renameSignal = 0,
  beforeRename,
  initialPastOpen = false,
}: {
  folder: TuFolder;
  store: TuStore;
  tasks: readonly TuTask[];
  today: string;
  flows?: FlowAccess | null;
  run?: FlowImport;
  wide?: boolean;
  calendar?: boolean;
  viewMode: FolderV14ViewMode;
  onChangeViewMode: (next: FolderV14ViewMode) => void;
  /** Incrementing signal from Folder ⋯ menu's '묶음 빼기' to open the section removal modal. */
  removeSectionSignal?: number;
  /** Incrementing signal from Folder ⋯ menu's 'Flow로 내기' to open FlowSendSheet lazily. */
  sendFlowSignal?: number;
  /** 끝이 있는 폴더 v1.2: the folder ⋯ '기준 날 정하기' opens the new 기준 날 sheet. */
  addBaseDaySignal?: number;
  /** Legacy 'Flow로 내기' handler (kept under [다른 방법] until F3 finishes). */
  onLegacyExportFlow?: () => void;
  onOpenTask?: (id: string) => void;
  /** 다시 열기 for a 보관한 폴더 (Codex int-v14 r6 FIX 2: it stays reachable from 끝난 폴더 and opens again here). */
  onReopen?: () => void;
  /** Flow 보내기 F3: opens the folder '이 Flow로 새 폴더 만들기' just made. */
  onOpenFolder?: (id: string) => void;
  /** 폴더 화면 1차: given (not read-only), the title renames in place. */
  onRename?: () => void;
  /** Counts up on ⋯ → 이름 바꾸기 to start the in-place rename. */
  renameSignal?: number;
  /** Runs before the title turns into a field (FoldersView finishes a line being typed), then calls `edit`. */
  beforeRename?: (edit: () => void) => void;
  /** Optional initial expanded state of '지난 일' (used by deterministic SSR tests). */
  initialPastOpen?: boolean;
}) {
  const taskActions = useOptionalTaskActions();
  const preview = usePreview();
  const repeats = useSyncExternalStore(store.subscribe, store.getRepeats, store.getRepeats);
  const occurrences = useSyncExternalStore(store.subscribe, store.getOccurrences, store.getOccurrences);
  const getRecordNotes = () => store.getRecordNotes?.() ?? EMPTY_RECORD_NOTES;
  const getSaveStatus = () => store.getStatus?.() ?? null;
  const recordNotes = useSyncExternalStore(store.subscribe, getRecordNotes, getRecordNotes);
  const getSeries = () => store.getAnchorSeries?.() ?? EMPTY_SERIES;
  const allSeries = useSyncExternalStore(store.subscribe, getSeries, getSeries);
  const saveStatus = useSyncExternalStore(store.subscribeStatus ?? NOOP_SUBSCRIBE, getSaveStatus, getSaveStatus);

  const folderTasks = useMemo(
    () => tasks.filter(t => !t.deleted_at && !t.parent_id && t.folder_id === folder.id),
    [tasks, folder.id],
  );
  // Live 하위 할 일 by the task above, in list order (subRows).
  const subsOf = useMemo(() => {
    const map = new Map<string, TuTask[]>();
    for (const t of tasks) if (t.parent_id && !t.deleted_at && t.status !== 'skipped') {
      const list = map.get(t.parent_id);
      if (list) list.push(t); else map.set(t.parent_id, [t]);
    }
    for (const list of map.values()) list.sort((a, b) => (a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : 0));
    return map;
  }, [tasks]);
  const [subLevels, setSubLevels] = useState(2);
  const [shownBelow, setShownBelow] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => { if (!phoneScreen()) setSubLevels(3); }, []);
  // Rule A (12/4): folder month calendar includes the folder's live subtasks (monthGrid keeps only own-dated ones).
  const folderCalendarTasks = useMemo(() => {
    const byId = new Map(tasks.map(t => [t.id, t]));
    return tasks.filter(t => {
      if (t.deleted_at) return false;
      if (!t.parent_id) return t.folder_id === folder.id;
      const anc = liveParentAndRoot(byId, t);
      return !!anc && (anc.root.folder_id ?? t.folder_id) === folder.id;
    });
  }, [tasks, folder.id]);
  const folderRepeats = useMemo(
    () => repeats.filter(r => !r.deleted_at && r.folder_id === folder.id),
    [repeats, folder.id],
  );
  const sectionDefs = useMemo(() => readSectionDefs(folder, run), [folder, run]);
  // 날짜 미정 일정 보관: this folder's live series; per 이정표, how many (bound) and how many show no repeat (waiting).
  const folderSeries = useMemo(() => allSeries.filter(x => !x.deleted_at && x.folder_id === folder.id), [allSeries, folder.id]);
  const seriesCounts = useMemo(() => {
    const bound = new Map<string, number>(), waiting = new Map<string, number>();
    for (const x of folderSeries) if (x.anchor_task_id) {
      bound.set(x.anchor_task_id, (bound.get(x.anchor_task_id) ?? 0) + 1);
      if (!x.projection_id) waiting.set(x.anchor_task_id, (waiting.get(x.anchor_task_id) ?? 0) + 1);
    }
    return { bound, waiting };
  }, [folderSeries]);
  const sectionLabels = useMemo(() => new Map(sectionDefs.map(d => [d.key, d.label])), [sectionDefs]);
  // r5c (Codex r5b browser P1 2): an imported ordinary repeat sits in its 묶음 (a series' repeat in none).
  const repeatSections = useMemo(() => importedRepeatSections(run, folderTasks, folderRepeats,
    new Set(allSeries.filter(x => !x.deleted_at).map(x => x.projection_id))), [run, folderTasks, folderRepeats, allSeries]);

  const milestones = useMemo(
    () => summarizeMilestones(folderTasks, folderRepeats, today),
    [folderTasks, folderRepeats, today],
  );
  const { bundles, unbundledOpen, unbundledRepeats } = useMemo(
    () => buildSectionGroups(folderTasks, folderRepeats, occurrences, today, sectionDefs, repeatSections),
    [folderTasks, folderRepeats, occurrences, today, sectionDefs, repeatSections],
  );
  const hasBundles = bundles.length > 0;
  const effectiveMode: FolderV14ViewMode = hasBundles ? viewMode : 'date';

  // 폴더 맨 위 이정표 줄. 묶음별 보기 draws a 묶음's milestone inside its 묶음; 날짜별 보기 has no 묶음 to hold it, so
  // there it sits at the top with the others, date pill and all (Codex int-v14 r1 P2).
  const topMilestones = useMemo(() => {
    const msIds = new Set(milestones.map(m => m.milestone.id));
    return milestones.filter(m => (effectiveMode === 'date' || !m.sectionKey) && !(m.parentBase && msIds.has(m.parentBase.id)));
  }, [milestones, effectiveMode]);

  const { pastFold, groups: dateGroups } = useMemo(
    () => buildFolderDateGroups(folderTasks, folderRepeats, occurrences, today, sectionLabels, repeatSections),
    [folderTasks, folderRepeats, occurrences, today, sectionLabels, repeatSections],
  );

  const lateCount = useMemo(
    () => classifyOverdueAndDueWaiting(folderTasks, today).overdue.length,
    [folderTasks, today],
  );

  const flowItemIds = useMemo(() => {
    if (!run) return undefined;
    return new Set(run.items.map(i => i.id));
  }, [run]);

  // UI states
  const [pastOpen, setPastOpen] = useState(initialPastOpen);
  const [expandedPastMemos, setExpandedPastMemos] = useState<ReadonlySet<string>>(() => new Set());
  // next14 #10: only look up saved completion memos when '지난 일' is actually expanded.
  const pastDoneNotes = useMemo(() => {
    if (!pastOpen || pastFold.tasks.length === 0) return new Map<string, string>();
    const map = new Map<string, string>();
    for (const t of pastFold.tasks) {
      const note = resolvePastTaskDoneNote(store, t);
      if (note) map.set(t.id, note);
    }
    return map;
    // recordNotes & saveStatus trigger refresh when notes save/delete/confirm on the server.
  }, [pastOpen, pastFold.tasks, store, recordNotes, saveStatus]);
  const togglePastMemo = (id: string) => {
    setExpandedPastMemos(old => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };
  const [collapsedBundles, setCollapsedBundles] = useState<ReadonlySet<string>>(() => new Set());
  const [openRepeatFolds, setOpenRepeatFolds] = useState<ReadonlySet<string>>(() => new Set());
  const [dateSheetMsId, setDateSheetMsId] = useState<string | null>(null);
  const [chooseBase, setChooseBase] = useState(false);
  const [fallbackCalendar, setFallbackCalendar] = useState(false);
  const [baseEdit, setBaseEdit] = useState<BaseDateEdit | null>(null);
  const [dateInput, setDateInput] = useState('');
  // 이어진 날짜 are all or nothing (model/task-base touchesDateLink): a move past 500 changes is refused before it starts.
  const [moveRefused, setMoveRefused] = useState(false);
  const [linkedSheetMsId, setLinkedSheetMsId] = useState<string | null>(null);
  const [msMenuId, setMsMenuId] = useState<string | null>(null);
  const [msDeleteId, setMsDeleteId] = useState<string | null>(null);
  const [msRenameId, setMsRenameId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [removePickOpen, setRemovePickOpen] = useState(false);
  const [removingSectionKey, setRemovingSectionKey] = useState<string | null>(null);
  const [sendFlowOpen, setSendFlowOpen] = useState(false);
  const [flowChipOpen, setFlowChipOpen] = useState(false);

  // M2 Change Toast + View Sheet + Highlight + Undo memory (kept in milestone menu until next change)
  const [lastMove, setLastMove] = useState<LastMoveUndo | null>(null);
  const [toastOpen, setToastOpen] = useState(false);
  const movePhase = useSendPhase(store, lastMove?.watch);
  const announcedMove = useRef<string | null>(null);
  useEffect(() => {
    if (!moveToastDue(lastMove, movePhase, announcedMove.current)) return;
    announcedMove.current = lastMove!.firstOpId;
    setToastOpen(true);
  }, [lastMove, movePhase]);
  const [changeViewOpen, setChangeViewOpen] = useState(false);
  const [freshMovedIds, setFreshMovedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [freshChangedMsId, setFreshChangedMsId] = useState<string | null>(null);
  const [linkedInSheet, setLinkedInSheet] = useState<
    ReadonlyMap<string, { gapLabel: string; oldDate: string; newDate: string; firstOpId: string }>
  >(() => new Map());

  // Respond to '묶음 빼기' triggered from Folder ⋯ menu
  const removeSignalSeen = useRef(removeSectionSignal);
  useEffect(() => {
    if (removeSectionSignal !== removeSignalSeen.current) {
      removeSignalSeen.current = removeSectionSignal;
      if (bundles.length === 1) setRemovingSectionKey(bundles[0].key);
      else if (bundles.length > 1) setRemovePickOpen(true);
    }
  }, [removeSectionSignal, bundles]);

  // 끝이 있는 폴더 v1.2: the folder head counts to the next 기준 날; '기준 날 정하기' adds one (at most MAX_BASE_DAYS).
  const baseDays = useMemo(() => folderBaseDays(tasks, folder.id), [tasks, folder.id]);
  const head = useMemo(() => baseHead(baseDays, today), [baseDays, today]);
  // 남은 할 일: the open one-time tasks, 하위 할 일 too (12/9 s1); repeats, 일정 and 기준 날 are not counted (FOLDER §3).
  const leftCount = useMemo(() => folderOneTime(tasks, folder.id).filter(t => t.status === 'open').length, [tasks, folder.id]);
  // §4 끝 장면: a folder with a 기준 날 whose one-time tasks are all ended. The card shows once each time it becomes so, on
  // this device (FINISH_SEEN_KEY, cleared while it is not finished); after it the head says "다 끝냈어요 · 날짜".
  const finish = useMemo(
    () => (baseDays.length ? folderFinish(tasks, folder.id, iso => { const d = new Date(iso); return Number.isNaN(+d) ? iso.slice(0, 10) : localToday(d); }) : null),
    [baseDays.length, tasks, folder.id],
  );
  const finished = !!finish?.finished;
  const [finishOpen, setFinishOpen] = useState(false);
  useEffect(() => {
    if (!finish) return;
    const key = FINISH_SEEN_KEY(folder.id);
    try {
      if (!finished) { window.localStorage.removeItem(key); return; }
      if (window.localStorage.getItem(key)) return;
      window.localStorage.setItem(key, '1');
    } catch { if (!finished) return; }
    setFinishOpen(true);
  }, [finish, finished, folder.id]);
  // §5 영역 폴더: the head says the next task (no D-n line, no end card).
  const next = useMemo(() => (baseDays.length ? null : nextTask(tasks, folder.id)), [baseDays.length, tasks, folder.id]);
  const [againOpen, setAgainOpen] = useState(false);
  const againInput = useMemo(() => ({ folder, tasks, repeats, imports: flows?.imports, sections: sectionDefs, series: folderSeries }),
    [folder, tasks, repeats, flows?.imports, sectionDefs, folderSeries]);
  const closeAgain = useCallback(() => setAgainOpen(false), []);
  function startAgain() {
    setFinishOpen(false);
    setAgainOpen(true);
  }
  const [addBase, setAddBase] = useState<{ title: string; date: string } | null>(null);
  const addBaseSeen = useRef(addBaseDaySignal);
  useEffect(() => {
    if (addBaseDaySignal !== addBaseSeen.current) {
      addBaseSeen.current = addBaseDaySignal;
      if (baseDays.length < MAX_BASE_DAYS) setAddBase({ title: '', date: '' });
    }
  }, [addBaseDaySignal, baseDays.length]);
  async function saveBaseDay() {
    if (!addBase || store.readOnly || folderBaseDays(store.getTasks(), folder.id).length >= MAX_BASE_DAYS) return;
    const title = addBase.title.trim() || folder.title.trim() + ' 기준 날';
    const date = isTuDate(addBase.date) ? addBase.date : null;
    const first = [...folderTasks].sort((a, b) => (a.sort_key < b.sort_key ? -1 : 1))[0]?.sort_key ?? null;
    const key = keyBetween(null, first, store.deviceId.slice(-2)) ?? keyBetween(null, null, store.deviceId.slice(-2))!;
    const at = Date.now();
    const ops = baseDayPutOps(newTaskId(), folder.id, title.slice(0, 200), date, key, () => ({ opId: newOpId(), at }), baseDayWrite());
    setAddBase(null);
    try {
      await store.commitOps(ops);
      snack({ text: `'${title}'${eulReul(title)} 기준 날로 정했어요`, sub: date ? '날짜를 고른 할 일은 이 날을 따라가요' : '날짜는 나중에 정해도 돼요',
        undo: { firstOpId: ops[0].opId } });
    } catch {
      snack({ text: '기준 날을 정하지 못했어요. 다시 해 주세요.' });
    }
  }

  // Respond to 'Flow로 내기' triggered from Folder ⋯ menu
  const sendSignalSeen = useRef(sendFlowSignal);
  useEffect(() => {
    if (sendFlowSignal !== sendSignalSeen.current) {
      sendSignalSeen.current = sendFlowSignal;
      setSendFlowOpen(true);
    }
  }, [sendFlowSignal]);

  const byId = useMemo(() => new Map(folderTasks.map(t => [t.id, t])), [folderTasks]);

  // 폴더 화면 '아래에 할 일 추가' (12/7, Codex folder-add-sim ④·⑧): the rows here are buttons, not write lines, so the menu's
  // new line opened nowhere ("이 줄 아래에 새 줄을 열지 못했습니다."). The page opens it itself: the today screen's write line
  // (TuLineList) right under the row, its task the row's sibling (folderBelowPlan). What is written there stays in that line
  // until the writing ends, then shows as rows in their place (the order key puts them right under the row).
  // QA r1 (12/7): the key follows the rows as shown (P1 the same key, ③ a 주 task among 일 ones), and a 묶음's row keeps its
  // line in that 묶음 (④). `after` is the row the line opens under: past rows sharing the row's key, where it is shown once saved.
  // QA r2 P2-3 (12/8): when an Enter's new line was saved past the next row (no room in the keys) the line moves there.
  const [below, setBelow] = useState<BelowLine | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const cut = useFirstCut(), creator = cut.creator;
  const reviewed = useRef<string | null>(null);
  useEffect(() => {
    if (!creator || !location.hash.startsWith('#editStep=') || reviewed.current === folder.id ||
      new URLSearchParams(location.search).get('folderId') !== folder.id) return;
    const root = wrapRef.current;
    if (!root) return;
    const line = reviewSourceLine(folder.id, location.hash, [...folderTasks, ...folderRepeats, ...folderSeries], creator);
    const past = pastFold.tasks.some(t => t.id === line);
    if (past && effectiveMode !== 'date') { onChangeViewMode('date'); return; }
    if (past && !pastOpen) { setPastOpen(true); return; }
    const group = effectiveMode === 'section' && bundles.find(b => b.repeats.some(r => r.repeat.id === line));
    if (group && !openRepeatFolds.has(group.key)) {
      setOpenRepeatFolds(old => new Set(old).add(group.key));
      return;
    }
    // The waiting-series rows can mount after the rest of the folder.
    const key = line && CSS.escape(line);
    const selector = ['data-v14-task', 'data-v14-repeat-row', 'data-review-series'].map(k => '[' + k + '="' + key + '"]').join(',');
    function show(row: HTMLElement | null) {
      reviewed.current = folder.id;
      if (!row) {
        root!.scrollIntoView({ block: 'start' });
        snack({ text: REVIEW_SOURCE_MISSING });
        return;
      }
      row.scrollIntoView({ block: 'center' });
      row.dataset.reviewTarget = '';
      row.animate([{ backgroundColor: 'rgba(58, 112, 240, .20)' }, { backgroundColor: 'transparent' }], 2400);
    }
    const find = () => line ? root.querySelector<HTMLElement>(selector) : null;
    let timer: number;
    const frame = requestAnimationFrame(() => {
      const row = find();
      if (row || !line) show(row);
      else timer = window.setTimeout(() => show(find()), 1000);
    });
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [creator, folder.id, folderTasks, folderRepeats, folderSeries, bundles, openRepeatFolds, pastFold, pastOpen, effectiveMode, onChangeViewMode]);
  const belowBox = useRef<HTMLDivElement>(null);
  const shownLists = useMemo((): FolderShownRow[][] => effectiveMode === 'date'
    ? dateGroups.map(g => g.items.flatMap(i => (i.kind === 'task' ? [{ task: i.task, date: i.date }] : [])))
    : [...bundles.map(b => b.openTasks), unbundledOpen].map(list => folderShownRows(folderTasks, list)),
  [effectiveMode, dateGroups, bundles, unbundledOpen, folderTasks]);
  const shownRef = useRef(shownLists);
  shownRef.current = shownLists;
  useLayoutEffect(() => addBelowTarget({
    el: () => wrapRef.current,
    insert(id) {
      const row = store.getTask(id), box = wrapRef.current;
      if (!row || row.deleted_at || row.parent_id || row.folder_id !== folder.id || store.readOnly
        || !box?.querySelector('[data-v14-task="' + CSS.escape(id) + '"]')) return false;
      let plan: ReturnType<typeof folderBelowPlan>;
      try {
        plan = folderBelowPlan(row, folderShownAfter(shownRef.current, id) ?? folderPeersAfter(row, store.getTasks()), store.deviceId.slice(-2));
      } catch { return false; }
      flushSync(() => setBelow({ after: plan.after, seed: plan.seed, before: plan.before, box: [plan.seed.id],
        section: readTaskSection(row.own_values) }));
      const field = box.querySelector<HTMLTextAreaElement>('textarea[data-tu-title="' + CSS.escape(plan.seed.id) + '"]');
      if (!field) { setBelow(null); return false; }
      field.focus({ preventScroll: true }); field.setSelectionRange(0, 0); revealLine(field);
      return true;
    },
  }), [store, folder.id]);
  // A row whose task left this folder (or was deleted) takes its line along.
  useEffect(() => { if (below && !folderTasks.some(t => t.id === below.after)) setBelow(null); }, [below, folderTasks]);
  // Each line written under a 묶음's row joins it once saved (QA r2 P2-1·P2-2: the lines an Enter or a paste made too, and a
  // failed local write is tried again — section-queue). Wishes left from before a reload are written when the page opens.
  useEffect(() => { if (!store.readOnly) void settleSections(store); }, [store]);
  const belowEditing = (id: string | null) => {
    if (id) {
      if (below?.section) wantSection(store, [id], below.section);
      setBelow(b => (b && !b.box.includes(id) ? { ...b, box: [...b.box, id] } : b));
      return;
    }
    setTimeout(() => { if (!belowBox.current?.contains(document.activeElement)) setBelow(null); }, 0);
  };
  function belowLine() {
    if (!below) return null;
    const at = below.seed.place;
    const group = { folder_id: at.folder_id, do_unit: at.do_unit, do_date: at.do_date, do_time: null, parent_id: null };
    const lines = belowIds(below, id => store.getTask(id));
    return (
      <div ref={belowBox} data-v14-below-line={below.after}>
        <TuLineList store={store} ids={lines} place={group} seed={below.seed} before={below.before}
          onEditing={belowEditing} onMenu={id => taskActions?.openMenu(id, 'folder-row')}
          onCreated={ids => { if (below?.section) wantSection(store, ids, below.section); setBelow(b => (b ? { ...b, box: [...b.box, ...ids.filter(id => !b.box.includes(id))] } : b)); }}
          onPassed={m => setBelow(b => (b ? belowPassed(b, m) : b))} />
      </div>
    );
  }
  // G (다음 묶음 ①, 12/8): the page's own write line at the top of the list; its task shows there while it is written.
  const [write, setWrite] = useState(() => freshWrite(folder.id));
  if (write.folder !== folder.id) setWrite(freshWrite(folder.id));
  const weekPicking = taskActions?.weekFolderId === folder.id;
  useLayoutEffect(() => {
    if (!weekPicking) return;
    setBelow(null);
    setWrite(prior => store.getTask(prior.id) ? freshWrite(folder.id) : prior);
    const frame = requestAnimationFrame(() => {
      wrapRef.current?.querySelector('[data-v14-date-group="z-undated"]')?.scrollIntoView({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [weekPicking, store, folder.id]);
  const folderEmpty = !folderTasks.some(t => t.id !== write.id) && folderRepeats.length === 0;

  // Codex a5fab5b5 FIX 1 (v1.2 '이정표 날짜 창은 뺀다'): a 기준 날's day is changed in the 언제 창 like any 일정 line; its
  // followers move in the same command (the store's link rule). The old sheet stays only where no TaskActions is around.
  function openMilestoneDatePicker(ms: V14MilestoneSummary<TuTask>) {
    if (store.readOnly) return;
    if (taskActions) { taskActions.openWhen(ms.milestone.id); return; }
    setFallbackCalendar(false);
    setDateInput(ms.date ?? today);
    setMoveRefused(false);
    setDateSheetMsId(ms.milestone.id);
  }

  function changeBaseWhen(id: string, when: NonNullable<Destination['when']>) {
    if (store.readOnly) return;
    if (taskActions) { taskActions.changeBaseWhen(id, when); return; }
    try {
      const ops = transferTasks(store, [id], { when }, 'move');
      if (ops.length) setBaseEdit({ rows: tasks, ops, ids: [id] });
      setDateSheetMsId(null);
    } catch (err) { snack({ text: err instanceof RangeError ? err.message : '기준 날을 바꾸지 못했어요.' }); }
  }

  // keepTasks: the 기준 날 sheet's [할 일은 그대로 두기] (folder mockup); with BASEDAY_MOVES_OPEN off only the linked ones move.
  async function applyMilestoneDateChange(milestoneId: string, nextDate: string | null, keepTasks = false) {
    if (store.readOnly) return;
    if (I3_WEEK_PICK) { changeBaseWhen(milestoneId, { do_unit: nextDate ? 'day' : 'none', do_date: nextDate }); return; }
    const plan = planMilestoneMove(folderTasks, folderRepeats, milestoneId, nextDate, today);
    if (!plan) return;
    const at = Date.now();
    const ops: TuOp[] = [];
    const ms = plan.milestone;

    // 1. Move the milestone itself; if it had a parent base, unlink it on manual move (P3 & §10).
    if (plan.unlinkedParentTitle) {
      const nextOwn = buildOwnValuesPatch(ms.own_values, { base: null });
      ops.push({ kind: 'task.set', group: 'extra', id: ms.id, opId: newOpId(), at, base: ms.seq, value: { own_values: nextOwn } });
    }
    ops.push({
      kind: 'task.move',
      id: ms.id,
      opId: newOpId(),
      at,
      base: ms.seq,
      today,
      to: { do_unit: nextDate ? 'day' : 'none', do_date: nextDate, do_time: ms.do_time },
      sort_key: ms.sort_key,
    });

    // 2. The chained milestones, the linked open tasks and the due dates counted from them move in this same command:
    //    the store's link rule (compute/linked-dates linkRuleOps, run in every commit) writes them, keeping each one's unit
    //    (week/month rows stay on their period) and link. plan.movedTasks is what it will write (linkedDateChanges), for the
    //    toast; one undo by firstOpId puts all of it back.
    // 3. 기준 날 옮기기 (compute/base-day-move): the folder's other open one-time tasks with a day move by the same days, in this
    //    command too (mine in a received folder included; done ones, repeats and 일정 stay). The linked ones follow the same
    //    conditions; with keepTasks they all stay and stop counting.
    const dayPlan = BASEDAY_MOVES_OPEN ? baseDayPlan(tasks, ms.id, plan.oldDate, nextDate, today, keepTasks) : { shifts: [], unlinks: [] };
    const shifts = dayPlan.shifts;
    ops.push(...baseDayPlanOps(dayPlan, today, () => ({ opId: newOpId(), at })));

    if (!ops.length) return;
    // 날짜 미정 일정 보관 규칙 4: rounds the rule leaves out because their day is past, said once the save is confirmed.
    let missed = 0;
    if (nextDate && folderSeries.some(x => x.anchor_task_id === milestoneId)) {
      try {
        const rule = await import('../../../../lib/flow/task-unit/compute/anchor-series-rule'), data = rule.seriesRuleData(store);
        for (const x of data.series) if (!x.deleted_at && x.anchor_task_id === milestoneId) missed += rule.seriesPlacementNow(x, nextDate, data, today).missed;
      } catch { missed = 0; }
    }
    // r5c (Codex r5b browser P2 3): each date rule's repeat before the save, to count the ones it moved with the moved work.
    const seriesBefore = new Map(folderSeries.map(x => [x.id, x.projection_id] as const));
    const repeatsBefore = new Map(repeats.map(r => [r.id, r]));
    try {
      await store.commitOps(checkCommand(ops));
    } catch (e) {
      // Past the command size with the open tasks along: refused whole, like too many linked ones.
      if ((shifts.length || dayPlan.unlinks.length) && e instanceof RangeError && e.message !== 'link-rule-unavailable') { setMoveRefused(true); return; }
      if (e instanceof RangeError && e.message === 'linked-too-many') {
        setMoveRefused(true);
        return;
      }
      // The link rule could not be loaded: the store said '잠시 뒤 다시 해 주세요'; nothing moved, the sheet stays.
      if (e instanceof RangeError && e.message === 'link-rule-unavailable') return;
      throw e;
    }
    setDateSheetMsId(null);
    setLinkedInSheet(new Map());
    const firstOpId = ops[0].opId;
    const watch = startSendWatch(store, store.commandIds?.({ firstOpId }) ?? [ms.id, ...plan.movedTasks.map(m => m.task.id)], firstOpId);
    const shown = seriesBefore.size ? withMovedRepeats(plan, seriesMovedRepeats(seriesBefore, getSeries(), repeatsBefore,
      new Map(store.getRepeats().map(r => [r.id, r])))) : plan;
    setLastMove({ milestoneId, oldDate: plan.oldDate, firstOpId, plan: shown, watch, missed });
    setToastOpen(true);
    setFreshChangedMsId(milestoneId);
    setFreshMovedIds(new Set([...plan.movedTasks.map(m => m.task.id), ...shifts.map(x => x.task.id)]));
  }

  async function undoLastMove() {
    if (!lastMove || store.readOnly) return;
    const target = { firstOpId: lastMove.firstOpId };
    setToastOpen(false);
    setChangeViewOpen(false);
    setLastMove(null);
    setFreshMovedIds(new Set());
    setFreshChangedMsId(null);
    await store.undo(target);
  }

  async function linkPinnedTaskToMilestone(task: TuTask, milestone: TuTask, moveContext?: V14MilestoneMovePlan<TuTask, TuRepeat>) {
    if (!baseFollow() || store.readOnly || !task.do_date || !isTuDate(task.do_date)) return;
    if (hasBaseCycle(folderTasks, task.id, milestone.id)) return;
    const msDate = moveContext ? moveContext.oldDate : resolveLinkedDate(folderTasks, milestone.id).date;
    if (!msDate || !isTuDate(msDate)) return;
    const gap = computeGap(msDate, task.do_date);
    const nextOwn = buildOwnValuesPatch(task.own_values, { base: { id: milestone.id, gap } });
    const at = Date.now();
    const ops: TuOp[] = [
      { kind: 'task.set', group: 'extra', id: task.id, opId: newOpId(), at, base: task.seq, value: { own_values: nextOwn } },
    ];
    let shiftedDate = task.do_date;
    if (moveContext?.newDate && isTuDate(moveContext.newDate)) {
      shiftedDate = applyGap(moveContext.newDate, gap);
      if (shiftedDate !== task.do_date) {
        ops.push({
          kind: 'task.move',
          id: task.id,
          opId: newOpId(),
          at,
          base: task.seq,
          today,
          to: { do_unit: 'day', do_date: shiftedDate, do_time: task.do_time },
          sort_key: task.sort_key,
        });
      }
    }
    await store.commitOps(checkCommand(ops));
    setLinkedInSheet(old => {
      const next = new Map(old);
      next.set(task.id, {
        gapLabel: formatGapLabel(milestone.title, gap),
        oldDate: task.do_date!,
        newDate: shiftedDate,
        firstOpId: ops[0].opId,
      });
      return next;
    });
  }

  async function cancelInlineLink(taskId: string, firstOpId: string) {
    if (store.readOnly) return;
    await store.undo({ firstOpId });
    setLinkedInSheet(old => {
      const next = new Map(old);
      next.delete(taskId);
      return next;
    });
  }

  async function executeMilestoneDelete(milestoneId: string) {
    if (store.readOnly) return;
    const delPlan = planMilestoneDelete(folderTasks, milestoneId);
    if (!delPlan) return;
    const at = Date.now();
    const deleteBatch = newBatchId();
    const ops: TuOp[] = [];
    // 규칙 8 (r3 rule 8, Codex r2 #15): an 이정표 deleted with no date keeps its followers' links, with or without a series
    // waiting on it; the store's link rule marks them '기준 날이 지워졌어요' (no-base), and the 이정표 back from the trash
    // on a day dates them again.
    const keepLinks = !delPlan.milestone.do_date;
    // §12: detach direct followers of a dated 이정표 — pin their current date.
    for (const dep of keepLinks ? [] : delPlan.directDependents) {
      const existingChecks = readTaskChecks(dep.task.own_values);
      const nextChecks = dep.addNoBaseCheck
        ? ([...new Set([...existingChecks, 'no-base'])] as typeof existingChecks)
        : existingChecks;
      const nextOwn = buildOwnValuesPatch(dep.task.own_values, {
        ...linksTo(dep.task.own_values, milestoneId),
        checks: nextChecks.length ? nextChecks : null,
      });
      ops.push({
        kind: 'task.set',
        group: 'extra',
        id: dep.task.id,
        opId: newOpId(),
        at,
        base: dep.task.seq,
        value: { own_values: nextOwn },
      });
      if (dep.pinnedDate && dep.pinnedDate !== dep.task.do_date) {
        ops.push({
          kind: 'task.move',
          id: dep.task.id,
          opId: newOpId(),
          at,
          base: dep.task.seq,
          today,
          to: { do_unit: 'day', do_date: dep.pinnedDate, do_time: dep.task.do_time },
          sort_key: dep.task.sort_key,
        });
      }
    }
    ops.push({
      kind: 'task.delete',
      id: delPlan.milestone.id,
      opId: newOpId(),
      at,
      base: delPlan.milestone.seq,
      deleteBatch,
    });
    await store.commitOps(checkCommand(ops));
    setMsDeleteId(null);
    if (lastMove?.milestoneId === milestoneId) setLastMove(null);
  }

  async function executeSectionRemove(sectionKey: string, userChoice: 'remove' | 'keep') {
    if (store.readOnly) return;
    const plan = planSectionRemove(folderTasks, folderRepeats, occurrences, sectionKey, flowItemIds, repeatSections);
    const at = Date.now();
    const deleteBatch = newBatchId();
    const ops: TuOp[] = [];

    // 1. Pin outside dependents (and kept user-added tasks depending on bundle milestone) per §12
    const keepUserIds = new Set(userChoice === 'keep' ? plan.userAddedOpenTasks.map(t => t.id) : []);
    for (const dep of plan.outsideDependents) {
      const inSame = readTaskSection(dep.task.own_values) === sectionKey;
      if (inSame && !keepUserIds.has(dep.task.id)) continue;
      const existingChecks = readTaskChecks(dep.task.own_values);
      const nextChecks = dep.addNoBaseCheck
        ? ([...new Set([...existingChecks, 'no-base'])] as typeof existingChecks)
        : existingChecks;
      const nextOwn = buildOwnValuesPatch(dep.task.own_values, {
        ...(plan.bundleMilestone ? linksTo(dep.task.own_values, plan.bundleMilestone.id) : {}),
        ...(keepUserIds.has(dep.task.id) ? { section: null } : {}),
        checks: nextChecks.length ? nextChecks : null,
      });
      ops.push({
        kind: 'task.set',
        group: 'extra',
        id: dep.task.id,
        opId: newOpId(),
        at,
        base: dep.task.seq,
        value: { own_values: nextOwn },
      });
      if (dep.pinnedDate && dep.pinnedDate !== dep.task.do_date) {
        ops.push({
          kind: 'task.move',
          id: dep.task.id,
          opId: newOpId(),
          at,
          base: dep.task.seq,
          today,
          to: { do_unit: 'day', do_date: dep.pinnedDate, do_time: dep.task.do_time },
          sort_key: dep.task.sort_key,
        });
      }
    }

    // 2. Delete bundle milestone
    if (plan.bundleMilestone) {
      ops.push({
        kind: 'task.delete',
        id: plan.bundleMilestone.id,
        opId: newOpId(),
        at,
        base: plan.bundleMilestone.seq,
        deleteBatch,
      });
    }

    // 3. Delete open Flow tasks & repeats in section
    for (const t of plan.openFlowTasks) {
      ops.push({ kind: 'task.delete', id: t.id, opId: newOpId(), at, base: t.seq, deleteBatch });
    }
    // r4 rule 4 (Codex r3 P0-05), 12/8: a repeat holding a record on any day (a round row or a note) is stopped, never
    // deleted. The server decides when it applies the delete (repeat/stop-day); the sheet's count is this device's reading.
    for (const r of plan.openFlowRepeats) {
      ops.push({ kind: 'repeat.delete', id: r.id, opId: newOpId(), at, base: r.seq, deleteBatch });
    }

    // 4. Handle user-added open tasks
    const handledDeps = new Set(plan.outsideDependents.map(d => d.task.id));
    for (const t of plan.userAddedOpenTasks) {
      if (userChoice === 'remove') {
        ops.push({ kind: 'task.delete', id: t.id, opId: newOpId(), at, base: t.seq, deleteBatch });
      } else if (!handledDeps.has(t.id)) {
        const nextOwn = buildOwnValuesPatch(t.own_values, { section: null });
        ops.push({
          kind: 'task.set',
          group: 'extra',
          id: t.id,
          opId: newOpId(),
          at,
          base: t.seq,
          value: { own_values: nextOwn },
        });
      }
    }

    if (ops.length) {
      await store.commitOps(checkCommand(ops));
    }
    setRemovingSectionKey(null);
  }

  function renderMilestoneStrip(ms: V14MilestoneSummary<TuTask>, opts: { stacked?: boolean; insideBundle?: boolean } = {}) {
    const isChanged = freshChangedMsId === ms.milestone.id;
    const waitingCount = ms.waitingCount + (seriesCounts.waiting.get(ms.milestone.id) ?? 0);

    return (
      <div
        key={ms.milestone.id}
        className={
          s.ms +
          (opts.stacked ? ' ' + s.msNx : '') +
          (opts.insideBundle ? ' ' + s.msIn : '') +
          (isChanged ? ' ' + s.msChanged : '')
        }
        data-v14-milestone={ms.milestone.id}
      >
        <span className={s.msFlag + ' ' + baseSlotClass} data-base-day-mark="">
          <BaseDayIcon />
        </span>
        <div className={s.msHead}>
          <button
            type="button"
            className={s.msNameBtn}
            data-v14-ms-menu-open={ms.milestone.id}
            onClick={() => setMsMenuId(ms.milestone.id)}
          >
            <span>{ms.milestone.title}</span>
          </button>
          <span className={s.msSpacer} />
          {ms.remainingLabel && <span className={s.msLeft}>{ms.remainingLabel}</span>}
          <button
            type="button"
            className={s.msDateBtn + (ms.date ? '' : ' ' + s.msDateNone)}
            disabled={store.readOnly}
            data-v14-ms-date={ms.milestone.id}
            aria-label={ms.date ? `${ms.milestone.title} 날짜 ${formatV14Day(ms.date)} 바꾸기` : `${ms.milestone.title} 날짜 정하기`}
            onClick={() => openMilestoneDatePicker(ms)}
          >
            <span>{ms.date ? formatV14Day(ms.date) : '날짜 정하기'}</span>
            {ms.date && <V14Icon name="down" size={16} />}
          </button>
        </div>

        {/* 이어진 다음 이정표 한 줄 */}
        {ms.chainedChildren.map(ch => (
          <button
            key={ch.milestone.id}
            type="button"
            className={s.msSubBtn + ' ' + s.msChainBtn}
            data-v14-ms-chain={ch.milestone.id}
            onClick={() => setMsMenuId(ch.milestone.id)}
          >
            <EventCalendar />
            <span>
              {ch.milestone.title} · {ch.gapLabel}
              {ch.date ? (
                <>
                  {' · '}
                  <span className={isChanged ? s.to : undefined}>{formatV14Day(ch.date)}</span>
                </>
              ) : (
                ' · 날짜 기다림'
              )}
            </span>
            <V14Icon name="go" size={16} />
          </button>
        ))}

        {/* 이어진 일 N · 날짜 박힘 M 줄 (별도 44px 터치 영역) */}
        {ms.date ? (
          <button
            type="button"
            className={s.msSubBtn}
            data-v14-ms-linked={ms.milestone.id}
            onClick={() => {
              setLinkedInSheet(new Map());
              setLinkedSheetMsId(ms.milestone.id);
            }}
          >
            <span>
              따라오는 할 일 <b>{ms.linkedCount}</b>
              {ms.pinnedCount > 0 && (
                <>
                  {' · '}날짜 고정 <b>{ms.pinnedCount}</b>
                </>
              )}
              {ms.linkedCount === 0 && ms.pinnedCount === 0 && ms.doneCount > 0 && (
                <>
                  {' · '}끝낸 일 {ms.doneCount}
                </>
              )}
            </span>
            <V14Icon name="go" size={16} />
          </button>
        ) : waitingCount > 0 ? (
          <button
            type="button"
            className={s.msSubBtn + ' ' + s.msWaitBtn}
            data-v14-ms-waiting={ms.milestone.id}
            onClick={() => openMilestoneDatePicker(ms)}
          >
            <V14Icon name="wait" size={16} />
            <span>
              날짜 기다림 <b>{waitingCount}</b>개
            </span>
            <V14Icon name="go" size={16} />
          </button>
        ) : null}
      </div>
    );
  }

  // 고리 A 7번 (FABLE-REVIEW-LOOPA 4절): the row's 끝냄 circle tells what a today line's does (TuLine) — "“X”를 끝냈어요 ·
  // 되돌리기", and on a check the 끝낼 때 바 (`finish`), under the same rules: freed time ahead keeps a top-level task quiet,
  // a 하위 할 일 always asks. D4Snackbar (TuToday, any tab) shows it.
  function checkRow(task: TuTask) {
    const id = task.id, done = task.status !== 'done', title = task.title;
    const freed = done && preview ? finishFreedText(id, store) : null;
    const quiet = !!freed && !task.parent_id;
    void store.setDone(id, done, today).then(() => { if (preview && title.trim()) snack(subDoneSnack(store, id, done, parentDoneSnack(store, id, title, done, { text: doneText(title, done), ...(freed ? { sub: freed } : {}), undo: 'last', redoDone: done ? id : undefined,
      ...(done ? { finish: quiet ? { quiet: true } as const : { taskId: id, day: today } } : {}) }))); });
  }

  function renderTaskRow(task: TuTask, opts: { dateLabel?: string; date?: string | null; waiting?: boolean; late?: boolean; sectionLabel?: string | null; gapLabel?: string | null; dueLabel?: string | null; doneNote?: string | null; level?: number; time?: string | null } = {}) {
    // A task being written in the top line or the line under a row shows there, not as a row as well.
    if (task.id === write.id || below?.box.includes(task.id)) return null;
    const isFresh = freshMovedIds.has(task.id);
    const isDone = task.status === 'done', flag = checkless(task);
    const memoOpen = expandedPastMemos.has(task.id);
    // 핵심 줄 A (12/9): an open row's day (and its own time) is the [언제] pill at the right end; no day: a faint '달력 +';
    // a near 마감 red '~M/D' (Codex FIX 4, in place of the '곧 마감' words). Both open the 언제 창 (FIX 1; 자세히 where there is
    // no TaskActions). Rows waiting for a date and the done list keep their words.
    const openDetail = onOpenTask ?? taskActions?.openDetail;
    // 일정 줄 2a: an 일정 has no check but keeps its pill (purple, rowWhen tone 'event'); only an 이정표 keeps its words.
    const whenView = !isDone && (!flag || isEventRow(task)) && !opts.waiting && opts.date !== undefined
      ? rowWhen({ event: isEventRow(task) ? { end: eventEnd(task) } : null, do_unit: folderDateUnit(task, opts.date), do_date: opts.date, do_time: opts.date && opts.date === task.do_date ? task.do_time : null,
        due_date: task.due_date, status: task.status }, { unit: 'none', date: null }, opts.time ?? null, today) : null;
    // 알림 icon only for an exception (rowAlarmIcon): a timed row muted on its own shows the bell with a slash.
    const timedOn = (store.getSettings?.() as { notifications?: { timed?: unknown } } | undefined)?.notifications?.timed !== false;
    const alarmMark = whenView ? rowAlarmIcon({ open: task.status === 'open', muted: task.notify_off, accountOn: timedOn,
      timed: !!opts.date && opts.date === task.do_date && task.do_unit === 'day' && !!task.do_time }) : null;
    const rowIcons: RowIcon[] = alarmMark ? [alarmMark] : [];
    const dateText = whenView ? null : opts.dateLabel;
    const level = opts.level ?? 0;
    // 메뉴 4차 4b-1 (MENU-R4-v1 8절, Codex QA loopa-p0 4번): inside the today screen's TaskActions a row is a line, as a
    // SubDayRows row is: [data-tu-line] for 고르기 (a tap while choosing, Ctrl/Shift click), a drop place and its marks;
    // [data-tu-drag] so a phone long press lifts it over its buttons (no swipes); the ⋮⋮ grip drags it on PC. A drop
    // goes through deliver → transferTasks (rowId); in 날짜 없음 the grip can also insert before the first row.
    const asLine = !!taskActions, movable = asLine && !store.readOnly;
    return (
      <Fragment key={task.id}>
      <div
        className={s.row + (isFresh ? ' ' + s.rowNew : '') + (isDone ? ' ' + s.rowDone : '') + (whenView ? ' ' + s.rowHasWhen : '')
          + (level ? ' ' + (level > 2 ? s.rowSub3 : level > 1 ? s.rowSub2 : s.rowSub1) : '')}
        data-v14-sub-level={level || undefined}
        data-v14-task={task.id}
        data-tu-line={asLine ? task.id : undefined}
        data-tu-drag={movable ? task.id : undefined}
      >
        {/* Not a direct child: TaskActions.module.css's :has(> [data-tu-grip]) padding is for a write line, and here
            the row's left padding holds the circle. The grip still sits at the row's left edge (display: contents). */}
        {movable && <span className={s.rowGrip}><span data-tu-grip="" aria-hidden="true">⋮⋮</span></span>}
        {/* 일정 줄 2a (Codex FIX 12·13): the 일정 calendar opens the 언제 창 like the pill; a 소제목 (no day) has no mark. */}
        <button
          type="button"
          className={s.rowCk + (rowMark(task) === 'event' ? ' ' + eventSlotClass : flag ? ' ' + baseSlotClass : '')}
          data-tu-check={isHeading(task) || rowMark(task) === 'event' || flag ? undefined : ''}
          aria-label={isHeading(task) ? '소제목' : rowMark(task) === 'event' ? '일정 · 언제' : flag ? '기준 날' : taskActionLabel(task.title, isDone ? '끝냄 취소' : '끝내기')}
          aria-pressed={rowMark(task) === 'event' ? undefined : isDone}
          data-milestone-mark={flag && rowMark(task) !== 'event' ? '' : undefined}
          // Codex 3차 FIX 5 (원칙 D): the 끝냄 circle is a 할 일's only; an 일정 or 소제목 keeps just the place.
          data-no-check={rowShow(task).check ? undefined : ''}
          disabled={store.readOnly || (flag && rowMark(task) !== 'event') || isHeading(task)}
          // While choosing, a press here is 고르기 (TaskActions takes it first); the circle never ends the task then.
          onClick={() => taskActions?.selecting ? undefined : rowMark(task) === 'event' ? (taskActions?.openWhen ?? openDetail)?.(task.id) : checkRow(task)}
        >
          <i aria-hidden="true">{isHeading(task) ? '' : rowMark(task) === 'event' ? <EventCalendar /> : flag ? <BaseDayIcon /> : isDone ? '✓' : ''}</i>
        </button>
        <button
          type="button"
          className={s.rowBodyBtn}
          onClick={() => (onOpenTask ?? taskActions?.openDetail)?.(task.id)}
        >
          <div className={s.rowTitle}>{task.title}</div>
          {(dateText || (opts.late && whenView) || opts.waiting || opts.sectionLabel || opts.gapLabel || (opts.dueLabel && !whenView)) && (
            <div className={s.rowMeta}>
              {opts.waiting ? (
                <span>날짜 기다림</span>
              ) : dateText ? (
                <span className={opts.late ? s.lateTxt : isFresh ? s.to : undefined}>
                  {dateText}
                  {opts.late ? ' · 지난 날짜' : ''}
                </span>
              ) : opts.late ? <span className={s.lateTxt}>지난 날짜</span> : null}
              {opts.dueLabel && !whenView && <span>{opts.dueLabel}</span>}
              {opts.sectionLabel && <span>· {opts.sectionLabel}</span>}
              {opts.gapLabel && (
                <span className={s.lk} data-v14-link-tag="">
                  <V14Icon name="link" size={12} />
                  {opts.gapLabel}
                </span>
              )}
            </div>
          )}
        </button>
        {whenView && <span className={s.rowWhenEnd}><RowWhen view={whenView} icons={rowIcons} disabled={store.readOnly || (!taskActions && !openDetail)}
          onOpen={taskActions ? part => taskActions.openWhen(task.id, part) : openDetail ? () => openDetail(task.id) : undefined} /></span>}
        {opts.doneNote && (
          <PastDoneMemo
            taskId={task.id}
            text={opts.doneNote}
            open={memoOpen}
            onToggle={() => togglePastMemo(task.id)}
          />
        )}
        <button
          type="button"
          className={s.rowDots}
          aria-label={`${task.title} 메뉴`}
          disabled={store.readOnly}
          onClick={() => taskActions?.openMenu(task.id, 'folder-row')}
        >
          <V14Icon name="more" />
        </button>
        {/* 고르기: the shared choose mark over the whole row (TaskActions sets aria-pressed; a direct child for :has()). */}
        {asLine && <button type="button" className={line.selectLine} data-tu-select-line="" aria-label={task.title + ' 선택'} aria-pressed="false">✓</button>}
      </div>
      {below?.after === task.id && belowLine()}
      {!isDone && subRows(task.id, level + 1)}
      </Fragment>
    );
  }
  // 핵심 줄 A (시안 v3.3 5절, Codex FIX 2): an open task's 하위 할 일 show under it as the same row (was the top level only);
  // phone 2 levels, PC 3; deeper folds into '› 아래 N개 더' (opens that row's 자세히, which lists them).
  function subRows(id: string, level: number): React.ReactNode {
    const kids = subsOf.get(id);
    if (!kids?.length) return null;
    // '› 아래 N개 더' counts the lines it opens in place (Codex 2차 FIX 1): a done line shows none of its own (renderTaskRow),
    // so the count stops there too (Codex 3차 FIX 7, 원칙 E).
    if (level > subLevels && !shownBelow.has(id)) {
      const all: string[] = [], walk = (p: string) => { for (const c of subsOf.get(p) ?? []) { all.push(c.id); if (c.status !== 'done') walk(c.id); } };
      walk(id);
      return <button type="button" className={s.moreBelow} data-tu-more-below={id}
        onClick={() => setShownBelow(old => new Set([...old, id, ...all]))}>› 아래 {all.length}개 더</button>;
    }
    // A 하위 할 일 with time pieces ahead (B 1단계) reads them: '오늘 14:00', or the pieces' days and times.
    const blocks = store.getTimeBlocks?.() ?? [];
    return kids.map(k => {
      const ahead = allTaskSlots(k, blocks).filter(x => x.day >= today);
      const time = ahead.length ? ahead.slice(0, 2).map(x => rowDayWord(x.day, today) + ' ' + minutesClock(x.start)).join(' · ') + (ahead.length > 2 ? ' 외' : '') : null;
      return renderTaskRow(k, { date: time ? null : k.do_unit !== 'none' ? k.do_date : null, level, time });
    });
  }

  const activeDateMs = dateSheetMsId ? milestones.find(m => m.milestone.id === dateSheetMsId) ?? null : null;
  const activeLinkedMs = linkedSheetMsId ? milestones.find(m => m.milestone.id === linkedSheetMsId) ?? null : null;
  const activeMenuMs = msMenuId ? milestones.find(m => m.milestone.id === msMenuId) ?? null : null;
  const activeDeletePlan = msDeleteId ? planMilestoneDelete(folderTasks, msDeleteId) : null;
  const activeRemovePlan = removingSectionKey
    ? planSectionRemove(folderTasks, folderRepeats, occurrences, removingSectionKey, flowItemIds, repeatSections)
    : null;
  // r5c: the 묶음's repeats holding a record stop (repeatStopDay), so the sheet counts them apart from what goes to the trash.
  const removeStops = activeRemovePlan?.openFlowRepeats.filter(r => repeatStopDay(r, occurrences, recordNotes, today, store.getTimeBlocks?.() ?? [])).length ?? 0;
  const activeRemoveLabel = removingSectionKey ? sectionLabels.get(removingSectionKey) ?? removingSectionKey : '';

  const folderTint = folderColors[folder.color ?? 'indigo']?.[1] ?? folderColors.indigo[1];
  const sent = creator && !store.readOnly ? flows?.links?.find(folder.id) : null;
  const isImported = Boolean(run || (folder.source && typeof folder.source === 'object' && !Array.isArray(folder.source) && typeof folder.source.import_id === 'string'));
  const originalHref = canReview(cut, run?.flowId) && flows && run?.canRepeat && !run.undone && run.folderId === folder.id
    ? publicFlowPath(flows.base, run.flowId) : null;

  const mainContent = (
    <div ref={wrapRef} className={s.folderWrap} data-v14-folder-detail={folder.id}>
      {/* 폴더 머리 */}
      <header className={s.fhead}>
        <div className={s.fheadNm}>
          <FolderIcon icon={folder.icon ?? 'folder'} color={folder.color} size={24} />
          <h2 className={onRename && !store.readOnly ? s.fheadTitle+' '+fhead.titleH : s.fheadTitle}>{onRename && !store.readOnly
            ? <InlineFolderTitle store={store} folder={folder} start={renameSignal} before={beforeRename} />
            : folder.title}</h2>
        </div>
        {(isImported || lateCount > 0) && (
          <div className={s.fheadChips}>
            {/* 폴더 화면 1차: a folder made from a received Flow shows one '가져온 Flow ▾' (원본 Flow 보기 · 가져온 Flow 옵션). */}
            {isImported && (originalHref || (flows && !store.readOnly))
              ? <span className={fhead.flowWrap}>
                  <button type="button" className={s.btn + ' ' + s.btnSm + ' ' + s.btnTx} data-folder-flow-chip="" aria-haspopup="menu"
                    aria-expanded={flowChipOpen} onClick={() => setFlowChipOpen(o => !o)}>가져온 Flow ▾</button>
                  {flowChipOpen && <>
                    <span className={fhead.chipScrim} onClick={() => setFlowChipOpen(false)} />
                    <span className={fhead.popover + ' ' + fhead.menu} role="menu" data-folder-flow-menu=""
                      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setFlowChipOpen(false); } }}>
                      {originalHref && <a role="menuitem" data-flow-original="" href={originalHref} target="_blank" rel="noopener noreferrer"
                        onClick={() => setFlowChipOpen(false)}>원본 Flow 보기</a>}
                      {flows && !store.readOnly && <button type="button" role="menuitem" data-folder-flow-options=""
                        onClick={() => { setFlowChipOpen(false); flows.openRun(folder.id); }}>가져온 Flow 옵션</button>}
                    </span>
                  </>}
                </span>
              : isImported && <span className={s.info}>Flow에서 가져옴</span>}
            {lateCount > 0 && (
              <span className={s.info + ' ' + s.infoLate} data-v14-folder-late={lateCount}>
                <V14Icon name="clock" size={12} />
                밀린 일 {lateCount}
              </span>
            )}
          </div>
        )}
        {finished && finish ? (
          <div className={s.fheadDone} data-folder-finished="">
            <p className={s.fheadBaseTx}><b>{finishedHead(finish)}</b><small>{finishWords(finish)}</small></p>
            <div className={s.fheadBtns}>
              <button type="button" className={s.btn + ' ' + s.btnS} disabled={store.readOnly} data-folder-again="" onClick={startAgain}>다시 하기</button>
              <button type="button" className={s.btn + ' ' + s.btnS} data-folder-share="" onClick={() => setSendFlowOpen(true)}>계획 공유하기</button>
            </div>
          </div>
        ) : head && (
          <button type="button" className={s.fheadBase} data-folder-base-head={head.kind}
            aria-label={head.label + ' · 남은 할 일 ' + leftCount + ' · 날짜 바꾸기'}
            onClick={() => {
              if (store.readOnly) return;
              if (I3_WEEK_PICK && baseDays.length > 1) { setChooseBase(true); return; }
              const m = milestones.find(x => x.milestone.id === head.id);
              if (m) openMilestoneDatePicker(m);
            }}>
            <EventCalendar />
            <span className={s.fheadBaseTx}>
              <b>{head.label}</b>{head.kind !== 'undated' && <> · {formatV14Day(head.date)}</>}
              {head.kind === 'next' && head.then && <small data-folder-base-then="">그다음 {head.then.title} {formatV14Day(head.then.date)}</small>}
              <small data-folder-base-left={leftCount}>남은 할 일 {leftCount}</small>
            </span>
            <V14Icon name="go" size={16} />
          </button>
        )}
        {!head && (
          <p className={s.fheadNext} data-folder-next-task={next ? next.id : ''}>
            {next ? <>다음 할 일 · <b>{next.title}</b>{next.do_date ? ` · ${I3_WEEK_PICK && next.do_unit === 'week' ? todayPeriodLabel('week', next.do_date, today) : formatV14Day(next.do_date)}` : ''}</> : '다음 할 일이 없어요'}
          </p>
        )}
        {typeof folder.ext.memo === 'string' && folder.ext.memo && (
          <p className={s.fheadMemo}>{folder.ext.memo}</p>
        )}
        {isTuDate(folder.closed_on) && (
          <div className={s.cfl + ' ' + s.cflNb} data-v14-folder-archived={folder.closed_on}>
            <V14Icon name="archive" />
            <div className={s.cflTx}>보관한 폴더예요
              <small>{Number(folder.closed_on.slice(5, 7)) + '/' + Number(folder.closed_on.slice(8))}에 보관 · 할 일과 기록은 그대로 있어요</small></div>
            {onReopen && <button type="button" className={s.btn + ' ' + s.btnS + ' ' + s.btnSm} disabled={store.readOnly}
              data-v14-folder-reopen="" onClick={onReopen}>다시 열기</button>}
          </div>
        )}
        {REWARD_V1 && (
          <FolderFootprintBox folder={folder} tasks={tasks} repeats={repeats} occurrences={occurrences} today={today} />
        )}
      </header>

      {sent?.published && !sent.ask && flows?.links?.update && (
        <Suspense fallback={null}>
          <LazySentFolderNotice key={sent.flowId} link={sent} update={flows.links.update} store={store} folder={folder} sheetOpen={sendFlowOpen}
            tasks={tasks} repeats={repeats} imports={flows.imports} sections={sectionDefs} series={folderSeries} onOpenFolder={onOpenFolder} />
        </Suspense>
      )}

      {/* G① 폴더 맨 위 입력줄 ('이사 준비에 할 일 쓰기'; 빈 폴더는 첫 줄 + 붙여 넣기 안내) */}
      {!weekPicking && !store.readOnly && !isTuDate(folder.closed_on) && (
        <FolderWriteLine key={folder.id} store={store} folder={folder} rows={folderTasks} empty={folderEmpty} write={write} setWrite={setWrite} />
      )}

      {/* 폴더 맨 위 이정표 줄 */}
      {topMilestones.map((ms, idx) => renderMilestoneStrip(ms, { stacked: idx > 0 }))}
      {folderSeries.length > 0 && (
        <Suspense fallback={null}>
          <LazySeriesRows store={store} series={folderSeries} tasks={tasks} repeats={repeats} folderId={folder.id} today={today}
            onOpenDate={id => { const m = milestones.find(x => x.milestone.id === id); if (m) openMilestoneDatePicker(m); }} />
        </Suspense>
      )}

      {/* 날짜별 / 묶음별 바꿔 보기 (묶음이 있는 폴더에만 표시) */}
      {hasBundles && (
        <div className={s.segw}>
          <div className={s.seg} role="group" aria-label="보기 방식" data-v14-view-switch="">
            <button
              type="button"
              aria-pressed={effectiveMode === 'date'}
              onClick={() => onChangeViewMode('date')}
            >
              날짜별
            </button>
            <button
              type="button"
              aria-pressed={effectiveMode === 'section'}
              onClick={() => onChangeViewMode('section')}
            >
              묶음별
            </button>
          </div>
        </div>
      )}

      {/* 묶음별 보기 */}
      {effectiveMode === 'section' ? (
        <div data-v14-section-view="">
          {bundles.map(bundle => {
            const isOpen = !collapsedBundles.has(bundle.key);
            const repFoldOpen = openRepeatFolds.has(bundle.key);
            return (
              <section key={bundle.key} data-v14-bundle={bundle.key}>
                <button
                  type="button"
                  className={s.bh}
                  aria-expanded={isOpen}
                  onClick={() =>
                    setCollapsedBundles(old => {
                      const next = new Set(old);
                      if (!next.delete(bundle.key)) next.add(bundle.key);
                      return next;
                    })
                  }
                >
                  <V14Icon name={isOpen ? 'down' : 'go'} />
                  <b>{bundle.label}</b>
                  <span className={s.bhCt} data-v14-bundle-count="">
                    {bundle.progress.label}
                  </span>
                  <span className={s.bhBar} aria-hidden="true">
                    <i style={{ width: `${bundle.progress.percent}%` }} />
                  </span>
                </button>
                {isOpen && (
                  <>
                    {bundle.milestone && (
                      <>
                        {renderMilestoneStrip(bundle.milestone, { insideBundle: true })}
                        {!bundle.milestone.date && bundle.milestone.waitingCount > 0 && (
                          <p className={s.hint}>
                            {bundle.milestone.milestone.title} 날짜를 정하면 {bundle.milestone.waitingCount}개가 같이 날짜를 받아요.
                          </p>
                        )}
                      </>
                    )}
                    {bundle.openTasks.map(t => {
                      const res = resolveLinkedDate(folderTasks, t.id);
                      const base = res.baseId ? byId.get(res.baseId) : undefined;
                      const bGap = (t.own_values as { base?: { gap?: { months: number; days: number } } } | null)?.base?.gap;
                      const gapLabel = res.linked && base && bGap ? formatGapLabel(base.title, bGap) : null;
                      const effDate = res.linked ? res.date : t.do_date;
                      const late = !!effDate && isTuDate(effDate) && effDate < today && (!t.due_date || t.due_date < today);
                      return renderTaskRow(t, {
                        dateLabel: effDate ? (effDate === today ? '오늘' : formatV14Day(effDate)) : undefined,
                        date: effDate ?? null,
                        waiting: res.waiting,
                        late,
                        gapLabel,
                      });
                    })}
                    {bundle.repeats.length > 0 && (
                      <>
                        <button
                          type="button"
                          className={s.foldRow}
                          aria-expanded={repFoldOpen}
                          data-v14-bundle-repeats={bundle.key}
                          onClick={() =>
                            setOpenRepeatFolds(old => {
                              const next = new Set(old);
                              if (!next.delete(bundle.key)) next.add(bundle.key);
                              return next;
                            })
                          }
                        >
                          <V14Icon name={repFoldOpen ? 'down' : 'go'} />
                          <span>
                            <b>반복 {bundle.repeats.length}개</b>
                            <small>
                              {bundle.repeats.length === 1
                                ? `${bundle.repeats[0].repeat.title} · ${bundle.repeats[0].ruleText}`
                                : bundle.repeats.map(r => r.repeat.title).join(' · ')}
                            </small>
                          </span>
                        </button>
                        {repFoldOpen &&
                          bundle.repeats.map(r => {
                            const ivMeta = intervalRowMeta(r.repeat, occurrences);
                            return (
                              <div key={r.repeat.id} className={s.row + ' ' + s.rowIn} data-v14-repeat-row={creator ? r.repeat.id : undefined}>
                                <div className={s.rowTitle}>{r.repeat.title}</div>
                                <div className={s.rowMeta}>
                                  <span className={s.rp} data-v4-repeat-sub={ivMeta ? '' : undefined}>
                                    {ivMeta ? ivMeta.full : `↻ ${r.ruleText}`}
                                  </span>
                                  {r.weekTarget !== null && (
                                    <span>
                                      · 이번 주 {r.weekDone}/{r.weekTarget}
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                      </>
                    )}
                  </>
                )}
              </section>
            );
          })}

          {unbundledOpen.length > 0 && (
            <>
              <div className={s.dgrp}>
                묶음 밖 <span>{unbundledOpen.length}</span>
              </div>
              {unbundledOpen.map(t => {
                const res = resolveLinkedDate(folderTasks, t.id);
                const base = res.baseId ? byId.get(res.baseId) : undefined;
                const bGap = (t.own_values as { base?: { gap?: { months: number; days: number } } } | null)?.base?.gap;
                const gapLabel = res.linked && base && bGap ? formatGapLabel(base.title, bGap) : null;
                const effDate = res.linked ? res.date : t.do_date;
                return renderTaskRow(t, {
                  dateLabel: effDate ? (effDate === today ? '오늘' : formatV14Day(effDate)) : undefined,
                  date: effDate ?? null,
                  waiting: res.waiting,
                  gapLabel,
                });
              })}
            </>
          )}
          {unbundledRepeats.length > 0 && (
            <>
              <div className={s.dgrp}>
                반복 <span>{unbundledRepeats.length}</span>
              </div>
              {unbundledRepeats.map(r => {
                const ivMeta = intervalRowMeta(r, occurrences);
                return (
                  <div key={r.id} className={s.row} data-v14-repeat-row={r.id}>
                    <span className={s.rowCk} aria-hidden="true">
                      <i />
                    </span>
                    <div className={s.rowTitle}>{r.title}</div>
                    <div className={s.rowMeta}>
                      <span className={s.rp} data-v4-repeat-sub={ivMeta ? '' : undefined}>
                        {ivMeta ? ivMeta.full : '↻ 반복'}
                      </span>
                      {r.ends.kind === 'until' && <span>· {formatV14ShortDay(r.ends.date)}까지</span>}
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>
      ) : (
        /* 날짜별 보기 */
        <div data-v14-date-view="">
          {pastFold.count > 0 && (
            <>
              <button
                type="button"
                className={s.foldRow}
                aria-expanded={pastOpen}
                data-v14-past-fold=""
                onClick={() => setPastOpen(o => !o)}
              >
                <V14Icon name={pastOpen ? 'down' : 'go'} />
                <span>
                  <b>지난 일 {pastFold.count}개</b>
                  {pastFold.subtitle && <small>{pastFold.subtitle}</small>}
                </span>
              </button>
              {pastOpen &&
                pastFold.tasks.map(t =>
                  renderTaskRow(t, {
                    dateLabel: t.done_on ? `끝냄 · ${formatV14ShortDay(t.done_on)}` : '끝냄',
                    doneNote: pastDoneNotes.get(t.id) ?? null,
                  }),
                )}
            </>
          )}

          {dateGroups.map(group => (
            <div key={group.key} data-v14-date-group={group.key}>
              <div className={s.dgrp + (group.late ? ' ' + s.dgrpLate : '')}>
                {group.label} <span>{group.items.length}</span>
              </div>
              {group.items.map(item => {
                // 핵심 줄 A (Codex FIX 6): a round with a day is the same row as on 오늘 — its [언제] 알약 (시각, 이번만), icons
                // and menu (both in the shared v4 chunk this page is in).
                if (item.kind === 'repeat' && item.date) {
                  return <div key={'rep:' + item.repeat.id} data-v14-repeat-row={item.repeat.id}>
                    <RepeatRowV4 store={store} repeat={item.repeat} day={item.date} today={today} compactMark /></div>;
                }
                if (item.kind === 'repeat') {
                  const ivMeta = intervalRowMeta(item.repeat, occurrences);
                  return (
                    <div key={'rep:' + item.repeat.id} className={s.row} data-v14-repeat-row={item.repeat.id}>
                      <span className={s.rowCk} aria-hidden="true">
                        <i />
                      </span>
                      <div className={s.rowTitle}>{item.repeat.title}</div>
                      <div className={s.rowMeta}>
                        <span>{item.date === today ? '오늘' : item.date ? formatV14Day(item.date) : ''}</span>
                        <span className={s.rp} data-v4-repeat-sub={ivMeta ? '' : undefined}>
                          {ivMeta ? ivMeta.full : `↻ ${item.ruleText}`}
                        </span>
                        {item.untilDate && <span>· {formatV14ShortDay(item.untilDate)}까지</span>}
                        {item.sectionLabel && <span>· {item.sectionLabel}</span>}
                      </div>
                    </div>
                  );
                }
                return renderTaskRow(item.task, {
                  dateLabel: item.date ? (item.date === today ? '오늘' : formatV14Day(item.date)) : undefined,
                  date: item.waiting ? undefined : item.date ?? null,
                  waiting: item.waiting,
                  late: item.late,
                  sectionLabel: item.sectionLabel,
                  gapLabel: item.gapLabel,
                  dueLabel: item.dueStatus ? item.dueStatus.label : null,
                });
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className={wide ? s.folderWide : undefined} style={{ '--fc': folderTint } as React.CSSProperties}>
      {wide && calendar ? (
        <div className={s.folderGrid}>
          <div>{mainContent}</div>
          <aside className={s.folderCal} aria-label={`${folder.title} 달력`}>
            <FolderMonthCalendar
              tasks={folderCalendarTasks}
              today={today}
              color={folder.color}
              openTask={id => (onOpenTask ?? taskActions?.openDetail)?.(id)}
            />
            {milestones.length > 0 && (
              <div className={s.calLegend}>
                <span>
                  <span className={s.calMsChip}>
                    <EventCalendar size={12} />
                    기준 날
                  </span>{' '}
                  체크 원 없이 일정 달력과 '기준'
                </span>
                <span>
                  <V14Icon name="link" size={12} /> 기준 날을 따라오는 할 일
                </span>
                <span>꼬리표 없는 줄은 날짜 고정</span>
              </div>
            )}
          </aside>
        </div>
      ) : (
        mainContent
      )}

      {/* 이정표 날짜 고르기 시트 */}
      {chooseBase && <div className={s.scrim} data-v4-scrim="" onClick={() => setChooseBase(false)}>
        <SheetSection close={() => setChooseBase(false)} className={s.sheet} role="dialog" aria-modal="true"
          aria-label="기준 날 고르기" data-folder-base-picker="" data-v4-sheet="" onClick={e => e.stopPropagation()}>
          <SheetHead title="기준 날 고르기" close={() => setChooseBase(false)} />
          <div className={s.sbody}>{baseDays.map(base => <button key={base.id} type="button" className={s.fheadBase}
            onClick={() => {
              setChooseBase(false);
              const ms = milestones.find(m => m.milestone.id === base.id);
              if (ms) openMilestoneDatePicker(ms);
            }}>
            <EventCalendar /><span className={s.fheadBaseTx}><b>{base.title.trim() || '기준 날'}</b>
              <small>{base.date ? formatV14Day(base.date) : '날짜 없음'}</small></span><V14Icon name="go" size={16} />
          </button>)}</div>
        </SheetSection>
      </div>}
      {addBase && (
        <div className={s.scrim} data-v4-scrim="" onClick={() => setAddBase(null)}>
          <SheetSection close={() => setAddBase(null)} className={s.sheet + ' ' + s.sheetHasFoot} role="dialog" aria-modal="true"
            aria-label="기준 날 정하기" data-folder-base-sheet="" data-v4-sheet="" onClick={e => e.stopPropagation()}>
            <SheetHead title="기준 날 정하기" close={() => setAddBase(null)} />
            <div className={s.sbody}>
              <p className={s.sheetSub}>이삿날·시험 날처럼 중요한 날이에요. 날짜를 고른 할 일은 그다음에 오는 기준 날에 맞춰 두고, 그 날이 움직이면 따라가요.
                {baseDays.length > 0 && <> 이 폴더에는 {baseDays.length}개 있어요(최대 {MAX_BASE_DAYS}개).</>}</p>
              <input className={s.dateInput} type="text" maxLength={200} placeholder={folder.title.trim() + ' 기준 날'} aria-label="기준 날 이름"
                value={addBase.title} onChange={e => setAddBase({ ...addBase, title: e.target.value })} data-folder-base-name="" />
              <input className={s.dateInput} type="date" aria-label="기준 날 날짜" value={addBase.date}
                onChange={e => setAddBase({ ...addBase, date: e.target.value })} data-folder-base-date="" />
            </div>
            <div className={s.sfoot}>
              <div className={s.bt2}>
                <button type="button" className={s.btn + ' ' + s.btnS} onClick={() => setAddBase(null)}>취소</button>
                <button type="button" className={s.btn + ' ' + s.btnP} disabled={store.readOnly} data-folder-base-save="" onClick={() => void saveBaseDay()}>정하기</button>
              </div>
            </div>
          </SheetSection>
        </div>
      )}
      {baseEdit && <Suspense fallback={null}><BaseDateChange key={baseEdit.ops[0].opId} edit={baseEdit} store={store} close={() => setBaseEdit(null)} /></Suspense>}
      {I3_WEEK_PICK && activeDateMs && <Suspense fallback={null}>
        {fallbackCalendar ? <div className={s.scrim} data-v4-scrim="" onClick={() => setDateSheetMsId(null)}>
          <SheetSection close={() => setDateSheetMsId(null)} className={s.sheet} role="dialog" aria-modal="true" aria-label="기준 날 날짜"
            data-v4-sheet="" onClick={e => e.stopPropagation()}>
            <SheetHead title={activeDateMs.milestone.title + ' · 날짜'} close={() => setDateSheetMsId(null)} />
            <FallbackCalendar dayOnly calendarOpen commitTimeOnly when={activeDateMs.milestone} value={activeDateMs.date}
              chooseWhen={when => changeBaseWhen(activeDateMs.milestone.id, when)} />
          </SheetSection></div>
        : <FallbackWhen store={store} id={activeDateMs.milestone.id} close={() => setDateSheetMsId(null)}
            pick={() => { setDateSheetMsId(activeDateMs.milestone.id); setFallbackCalendar(true); }}
            move={when => changeBaseWhen(activeDateMs.milestone.id, when)} detail={() => onOpenTask?.(activeDateMs.milestone.id)} />}
      </Suspense>}
      {!I3_WEEK_PICK && activeDateMs && (
        <div className={s.scrim} data-v4-scrim="" onClick={() => setDateSheetMsId(null)}>
          <SheetSection
            close={() => setDateSheetMsId(null)}
            className={s.sheet + ' ' + s.sheetHasFoot}
            role="dialog"
            aria-modal="true"
            aria-label={`${activeDateMs.milestone.title} 날짜 바꾸기`}
            data-v14-ms-date-sheet=""
            data-v4-sheet=""
            onClick={e => e.stopPropagation()}
          >
            <SheetHead title={`${activeDateMs.milestone.title} 날짜 바꾸기`} close={() => setDateSheetMsId(null)} />
            <div className={s.sbody}>
              <p className={s.sheetSub}>
                날짜를 바꾸면 맞춰 둔 할 일 {activeDateMs.linkedCount + activeDateMs.waitingCount + (seriesCounts.bound.get(activeDateMs.milestone.id) ?? 0)}개가 따라와요. 고정한 할 일은 그대로예요.
              </p>
              <input
                type="date"
                className={s.dateInput}
                value={dateInput}
                onChange={e => setDateInput(e.target.value)}
                aria-label="기준 날 날짜"
                data-v14-ms-date-input=""
              />
              {moveRefused && (
                <p className={s.sheetSub} role="alert" data-v14-ms-too-many="">
                  한 번에 같이 옮길 수 있는 일은 500개까지예요. 아무것도 옮기지 않았어요.
                </p>
              )}
            </div>
            <div className={s.sfoot}>
              <div className={s.bt2}>
                {activeDateMs.date && (
                  <button
                    type="button"
                    className={s.btn + ' ' + s.btnS}
                    onClick={() => void applyMilestoneDateChange(activeDateMs.milestone.id, null)}
                  >
                    날짜 빼기
                  </button>
                )}
                <button
                  type="button"
                  className={s.btn + ' ' + s.btnP}
                  disabled={!isTuDate(dateInput)}
                  data-v14-ms-date-save=""
                  onClick={() => void applyMilestoneDateChange(activeDateMs.milestone.id, dateInput)}
                >
                  바꾸기
                </button>
              </div>
            </div>
          </SheetSection>
        </div>
      )}

      {/* M1 ⑤: 이정표 연결 목록 시트 (이어진 일 / 날짜 박힘 + 이삿날에 잇기 / 끝낸 일) */}
      {activeLinkedMs && (
        <div className={s.scrim} data-v4-scrim="" onClick={() => setLinkedSheetMsId(null)}>
          <SheetSection
            close={() => setLinkedSheetMsId(null)}
            className={s.sheet + ' ' + s.sheetTall}
            role="dialog"
            aria-modal="true"
            aria-label={`${activeLinkedMs.milestone.title} 연결 목록`}
            data-v14-ms-linked-sheet=""
            data-v4-sheet=""
            onClick={e => e.stopPropagation()}
          >
            <SheetHead
              title={`${activeLinkedMs.milestone.title}${activeLinkedMs.date ? ' · ' + formatV14Day(activeLinkedMs.date) : ''}`}
              close={() => setLinkedSheetMsId(null)}
            />
            <div className={s.sbody}>
              <div className={s.lab}>
                따라오는 할 일 {activeLinkedMs.linkedCount}
                <span>
                  {activeLinkedMs.milestone.title}
                  {iGa(activeLinkedMs.milestone.title)} 움직이면 같이 움직여요
                </span>
              </div>
              <div className={s.lns}>
                {activeLinkedMs.linkedOpen.map(entry => (
                  <div key={entry.task.id} className={s.ln}>
                    <span className={s.lnName}>{entry.task.title}</span>
                    <span className={s.lnDate}>
                      {entry.date ? formatV14ShortDay(entry.date) : '기다림'}
                      {entry.gapLabel ? ` · ${entry.gapLabel}` : ''}
                    </span>
                  </div>
                ))}
              </div>
              {activeLinkedMs.pinnedCount > 0 && (
                <>
                  <div className={s.lab}>
                    날짜 고정 {activeLinkedMs.pinnedCount}
                    <span>
                      {activeLinkedMs.milestone.title}
                      {iGa(activeLinkedMs.milestone.title)} 움직여도 그대로예요
                    </span>
                  </div>
                  <div className={s.lns}>
                    {activeLinkedMs.pinnedOpen.map(t => {
                      const justLinked = linkedInSheet.get(t.id);
                      if (justLinked) {
                        return (
                          <div key={t.id} className={s.ln + ' ' + s.lnLkd}>
                            <span className={s.lnName}>
                              {t.title}
                              <small>
                                <span className={s.lk}>
                                  <V14Icon name="link" size={12} />
                                  {justLinked.gapLabel}
                                </span>
                              </small>
                            </span>
                            <button
                              type="button"
                              className={s.lnAct}
                              disabled={store.readOnly}
                              onClick={() => void cancelInlineLink(t.id, justLinked.firstOpId)}
                            >
                              취소
                            </button>
                          </div>
                        );
                      }
                      return (
                        <div key={t.id} className={s.ln}>
                          <span className={s.lnName}>{t.title}</span>
                          <span className={s.lnDate}>{t.do_date ? formatV14ShortDay(t.do_date) : ''}</span>
                          {activeLinkedMs.date && (
                            <button
                              type="button"
                              className={s.lnAct}
                              disabled={store.readOnly}
                              data-v14-link-pinned={t.id}
                              onClick={() => void linkPinnedTaskToMilestone(t, activeLinkedMs.milestone)}
                            >
                              {activeLinkedMs.milestone.title}에 잇기
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
              {activeLinkedMs.doneCount > 0 && (
                <>
                  <div className={s.lab}>
                    끝낸 일 {activeLinkedMs.doneCount}
                    <span>기록이라 움직이지 않아요</span>
                  </div>
                  <div className={s.lns}>
                    {activeLinkedMs.doneTasks.map(t => (
                      <div key={t.id} className={s.ln + ' ' + s.lnDim}>
                        <span className={s.lnName}>{t.title}</span>
                        <span className={s.lnDate}>끝냄{t.done_on ? ` · ${formatV14ShortDay(t.done_on)}` : ''}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
              {folderRepeats.filter(r => !r.stopped_on).length > 0 && (
                <p className={s.note}>
                  반복인 {folderRepeats.filter(r => !r.stopped_on)[0].title}
                  {folderRepeats.filter(r => !r.stopped_on).length > 1
                    ? ` 외 ${folderRepeats.filter(r => !r.stopped_on).length - 1}개`
                    : ''}
                  는 {activeLinkedMs.milestone.title}
                  {eulReul(activeLinkedMs.milestone.title)} 따라가지 않아요.
                </p>
              )}
            </div>
          </SheetSection>
        </div>
      )}

      {/* M2 ③: 이정표 메뉴 시트 (방금 옮긴 것 되돌리기 포함) */}
      {activeMenuMs && (
        <div className={s.scrim} data-v4-scrim="" onClick={() => setMsMenuId(null)}>
          <SheetSection
            close={() => setMsMenuId(null)}
            className={s.sheet}
            role="dialog"
            aria-modal="true"
            aria-label={`${activeMenuMs.milestone.title} 메뉴`}
            data-v14-ms-menu=""
            data-v4-sheet="menu"
            onClick={e => e.stopPropagation()}
          >
            <SheetHead
              title={`${activeMenuMs.milestone.title}${activeMenuMs.date ? ' · ' + formatV14Day(activeMenuMs.date) : ''}`}
              close={() => setMsMenuId(null)}
            />
            <div className={s.sbody}>
              <button
                type="button"
                className={s.mi}
                disabled={store.readOnly}
                onClick={() => {
                  setMsMenuId(null);
                  openMilestoneDatePicker(activeMenuMs);
                }}
              >
                <V14Icon name="cal" />
                <b>날짜 바꾸기</b>
              </button>
              {lastMove && lastMove.milestoneId === activeMenuMs.milestone.id && (
                <button
                  type="button"
                  className={s.mi}
                  disabled={store.readOnly}
                  data-v14-ms-menu-undo=""
                  onClick={() => {
                    setMsMenuId(null);
                    void undoLastMove();
                  }}
                >
                  <V14Icon name="undo" />
                  <b>
                    방금 옮긴 것 되돌리기
                    {lastMove.oldDate ? ` (${formatV14ShortDay(lastMove.oldDate)}로)` : ''}
                  </b>
                  <span>다음에 날짜를 바꾸기 전까지 여기 남아요</span>
                </button>
              )}
              <button
                type="button"
                className={s.mi}
                onClick={() => {
                  setMsMenuId(null);
                  setLinkedInSheet(new Map());
                  setLinkedSheetMsId(activeMenuMs.milestone.id);
                }}
              >
                <V14Icon name="view" />
                <b>
                  따라오는 할 일 {activeMenuMs.linkedCount}
                  {activeMenuMs.pinnedCount > 0 ? ` · 날짜 고정 ${activeMenuMs.pinnedCount}` : ''} 보기
                </b>
              </button>
              <button
                type="button"
                className={s.mi}
                disabled={store.readOnly}
                onClick={() => {
                  setRenameText(activeMenuMs.milestone.title);
                  setMsRenameId(activeMenuMs.milestone.id);
                  setMsMenuId(null);
                }}
              >
                <V14Icon name="edit" />
                <b>이름 바꾸기</b>
              </button>
              <div className={s.hr} />
              <button
                type="button"
                className={s.mi + ' ' + s.miDg}
                disabled={store.readOnly}
                data-v14-ms-menu-delete=""
                onClick={() => {
                  setMsDeleteId(activeMenuMs.milestone.id);
                  setMsMenuId(null);
                }}
              >
                <V14Icon name="trash" />
                <b>기준 날 지우기</b>
                <span>따라오는 할 일은 지금 날짜로 남아요</span>
              </button>
            </div>
          </SheetSection>
        </div>
      )}

      {/* 이정표 이름 바꾸기 시트 */}
      {msRenameId && (
        <div className={s.scrim} data-v4-scrim="" onClick={() => setMsRenameId(null)}>
          <SheetSection
            close={() => setMsRenameId(null)}
            className={s.sheet + ' ' + s.sheetHasFoot}
            role="dialog"
            aria-modal="true"
            aria-label="기준 날 이름 바꾸기"
            data-v4-sheet=""
            onClick={e => e.stopPropagation()}
          >
            <SheetHead title="기준 날 이름 바꾸기" close={() => setMsRenameId(null)} />
            <div className={s.sbody}>
              <input
                type="text"
                className={s.dateInput}
                value={renameText}
                data-back-original={store.getTask(msRenameId)?.title ?? ''}
                onChange={e => setRenameText(e.target.value)}
                aria-label="기준 날 이름"
              />
            </div>
            <div className={s.sfoot}>
              <div className={s.bt2}>
                <button type="button" className={s.btn + ' ' + s.btnS} onClick={() => setMsRenameId(null)}>
                  취소
                </button>
                <button
                  type="button"
                  className={s.btn + ' ' + s.btnP}
                  disabled={!renameText.trim() || store.readOnly}
                  onClick={() => {
                    const id = msRenameId;
                    const title = renameText.trim();
                    setMsRenameId(null);
                    void store.setTitle(id, title);
                  }}
                >
                  저장
                </button>
              </div>
            </div>
          </SheetSection>
        </div>
      )}

      {/* M1 ⑩: 이정표 지우기 확인 시트 */}
      {activeDeletePlan && (
        <MilestoneDeleteSheet
          milestone={activeDeletePlan.milestone}
          linkedCount={activeDeletePlan.totalAffectedOpenCount}
          hadDate={activeDeletePlan.milestoneHadDate}
          seriesCount={seriesCounts.bound.get(activeDeletePlan.milestone.id) ?? 0}
          readOnly={store.readOnly}
          onClearDateOnly={() => {
            const id = activeDeletePlan.milestone.id;
            setMsDeleteId(null);
            void applyMilestoneDateChange(id, null);
          }}
          onDelete={() => void executeMilestoneDelete(activeDeletePlan.milestone.id)}
          close={() => setMsDeleteId(null)}
        />
      )}

      {/* 묶음 빼기 고르기 시트 (묶음이 2개 이상일 때) */}
      {removePickOpen && (
        <div className={s.scrim} data-v4-scrim="" onClick={() => setRemovePickOpen(false)}>
          <SheetSection
            close={() => setRemovePickOpen(false)}
            className={s.sheet}
            role="dialog"
            aria-modal="true"
            aria-label="뺄 묶음 고르기"
            data-v14-section-pick=""
            data-v4-sheet=""
            onClick={e => e.stopPropagation()}
          >
            <SheetHead title="뺄 묶음 고르기" close={() => setRemovePickOpen(false)} />
            <div className={s.sbody}>
              <div className={s.lns}>
                {bundles.map(b => (
                  <button
                    key={b.key}
                    type="button"
                    className={s.mi}
                    onClick={() => {
                      setRemovePickOpen(false);
                      setRemovingSectionKey(b.key);
                    }}
                  >
                    <V14Icon name="split" />
                    <b>{b.label}</b>
                    <span>{b.progress.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </SheetSection>
        </div>
      )}

      {/* M1 ⑨ + adds C ⑥: 묶음 빼기 확인 창 */}
      {activeRemovePlan && removingSectionKey && (
        <SectionRemoveSheet
          folderTitle={folder.title}
          sectionLabel={activeRemoveLabel}
          plan={activeRemovePlan}
          stopping={removeStops}
          readOnly={store.readOnly}
          onConfirm={choice => void executeSectionRemove(removingSectionKey, choice)}
          close={() => setRemovingSectionKey(null)}
        />
      )}

      {/* M2 ① / ⑤ / ⑥: 바뀜 알림 10초 두 줄 토스트 */}
      {toastOpen && lastMove && (
        <V14ChangeToast
          line1={lastMove.plan.toast.line1}
          line2={[lastMove.plan.toast.line2, lastMove.missed ? `지난 ${lastMove.missed}회는 넣지 않았어요` : ''].filter(Boolean).join(' · ') || undefined}
          phase={movePhase}
          onView={() => {
            setToastOpen(false);
            setChangeViewOpen(true);
          }}
          onUndo={() => void undoLastMove()}
          onSaveStatus={() => {
            setToastOpen(false);
            openSaveStatus();
          }}
          onDismiss={() => setToastOpen(false)}
        />
      )}

      {/* M2 ②: 바뀜 알림 [보기] 시트 */}
      {changeViewOpen && lastMove && (
        <ChangeViewSheet
          plan={lastMove.plan}
          linkedInSheet={linkedInSheet}
          onLinkPinned={task => void linkPinnedTaskToMilestone(task, lastMove.plan.milestone, lastMove.plan)}
          onCancelLink={(taskId, firstOpId) => void cancelInlineLink(taskId, firstOpId)}
          onUndo={() => void undoLastMove()}
          readOnly={store.readOnly}
          close={() => setChangeViewOpen(false)}
        />
      )}

      {finishOpen && finished && finish && (
        <div className={s.scrim} data-v4-scrim="" onClick={() => setFinishOpen(false)}>
          <SheetSection close={() => setFinishOpen(false)} className={s.sheet + ' ' + s.sheetHasFoot} role="dialog" aria-modal="true"
            aria-label="다 끝냈어요" data-folder-finish-card="" data-v4-sheet="" onClick={e => e.stopPropagation()}>
            <SheetHead title={`${folder.title.trim()}${eulReul(folder.title.trim())} 다 끝냈어요`} close={() => setFinishOpen(false)} />
            <div className={s.sbody}>
              <p className={s.sheetSub} data-folder-finish-count={finish.done}>{finishWords(finish)}</p>
              {aheadWords(baseDays, today) && <p className={s.sheetSub} data-folder-finish-ahead="">{aheadWords(baseDays, today)}</p>}
              {folderRepeats.length > 0 && <p className={s.sheetSub} data-folder-finish-repeats={folderRepeats.length}>반복 {folderRepeats.length}개는 이 폴더에서 계속 돌아요.</p>}
            </div>
            <div className={s.sfoot}>
              <div className={s.bt2}>
                <button type="button" className={s.btn + ' ' + s.btnS} disabled={store.readOnly} data-folder-again="" onClick={startAgain}>다시 하기</button>
                <button type="button" className={s.btn + ' ' + s.btnS} data-folder-share="" onClick={() => { setFinishOpen(false); setSendFlowOpen(true); }}>계획 공유하기</button>
              </div>
            </div>
          </SheetSection>
        </div>
      )}
      {againOpen && (
        <Suspense fallback={null}>
          <LazyFolderAgain input={againInput} store={store} today={today} close={closeAgain}
            onCreated={result => { setAgainOpen(false); onOpenFolder?.(result.folderId); }}
            afterUndo={onOpenFolder ? () => { const back = folder.id; onOpenFolder(back); } : undefined} />
        </Suspense>
      )}

      {/* Flow 보내기 F2: lazy-loaded send preview sheet */}
      {sendFlowOpen && (
        <Suspense fallback={null}>
          <LazyFlowSendSheet
            folder={folder}
            tasks={tasks}
            repeats={repeats}
            imports={flows?.imports}
            sections={sectionDefs}
            series={folderSeries}
            onLegacyExport={onLegacyExportFlow}
            close={() => setSendFlowOpen(false)}
            store={store}
            today={today}
            onOpenFolder={onOpenFolder}
          />
        </Suspense>
      )}

    </div>
  );
}

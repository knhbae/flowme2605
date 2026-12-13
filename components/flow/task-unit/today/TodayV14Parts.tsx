'use client';
// v1.4 Today screen parts (M5 + e5 + adds B):
// - MissedRepeatsBanner (오늘 화면 정리 2 — D4: one quiet line '놓친 반복 N ›' that opens the [했음][넘김] sheet)
// - YesterdayAsk ('어제 못 한 일 N' [오늘로][날짜 빼기], the day after only) and LateDueRows ('마감 12/2 · 2일 지남'), D4
// - TodayFolderFoldRow (5+ foldable open items in same folder -> '폴더 · N개 더 [펼치기]')
// - DueSoonChip ('오늘 마감' / '곧 마감 · N일 남음' neutral grey chip)
// - DueSoonPastRows (date-passed tasks within 3 days of due_date surfaced unfolded on Today)
// - DueWaitingFold (date-passed + due > 3 days away -> bottom '마감 남은 일 · N개 [펼치기]')
// Only rendered when V14_UI is enabled (or explicitly in unit tests).
import { taskActionLabel } from '../line/task-action-label';
import { useEffect, useMemo, useRef, useState } from 'react';
import { checkless, rowMark } from '../../../../lib/flow/task-unit/model/event-read';
import { EventCalendar, eventSlotClass, BaseDayIcon } from '../line/EventMark';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import {
  BUSY_TODAY_BULK_TOAST_MS,
  BUSY_TODAY_ROW_TOAST_MS,
  busyTodayChipLabel,
  busyTodayInlineHeading,
  canUndateTask,
  defaultBusyTodayTab,
  shouldCollapseBusyToday,
  type BusyTodayTab,
} from '../../../../lib/flow/task-unit/compute/busy-today';
import { addDays, localToday, startOfWeek, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { dueLateLabel, overdueList, overdueMoveOps, overdueWay, ownPlaceOnList, type OverdueItem } from '../../../../lib/flow/task-unit/compute/overdue';
import { rewardStorage } from '../../../../lib/flow/task-unit/compute/reward';
import { liveParentAndRoot, subtaskTail } from '../../../../lib/flow/task-unit/compute/subtask-own';
import { isLargeTextScale, observeLargeTextScale } from '../../../../lib/flow/task-unit/compute/time-block-ui';
import { doneText, eulReul, movedText, movingText } from '../../../../lib/flow/task-unit/compute/today-d4';
import { todayPeriodLabel } from '../../../../lib/flow/task-unit/compute/workspace';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask, TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { folderColors } from '../folders/FolderIcon';
import { V14Icon } from '../v14-icons';
import { RowWhen } from '../line/RowWhen';
import { rowWhen } from '../../../../lib/flow/task-unit/compute/row-when';
import { useOptionalTaskActions } from '../actions/TaskActions';
import { I3_WEEK_PICK } from '../v14-flag';
import { submitI3 } from '../i3-command';
import s from '../v14-ui.module.css';
import v4 from './TuTodayV4.module.css';

import {
  classifyOverdueAndDueWaiting,
  dueSoonStatus,
  formatV14Day,
  formatV14ShortDay,
  missedRepeatLineText,
  missedRepeatOps,
  planMissedRepeats,
  undatedNotice,
  type V14DueStatus,
  type V14MissedRepeatGroup,
} from '../v14-view';
import { doneButtonText } from '../../../../lib/flow/task-unit/compute/repeat-done-text';
import { openRepeatDetail, snack } from './preview-context';
import { SheetHead, SheetSection } from './SheetShell';

/** Neutral grey chip for '오늘 마감' (0d) or '곧 마감 · N일 남음' (1..3d). Never late amber. */
export function DueSoonChip({ status }: { status: Extract<V14DueStatus, { kind: 'due-today' | 'due-soon' }> }) {
  return (
    <span className={s.info} data-v14-due-chip={status.kind}>
      <V14Icon name="clock" size={12} />
      {status.label}
    </span>
  );
}

/** An open line's due chip (line/TuLine): the line checks the day only, the words are read here (G-02, Codex int-v14 r1 FIX 6). */
export function LineDueChip({ due, today }: { due: string; today: string }) {
  const status = dueSoonStatus({ status: 'open', due_date: due }, today);
  return status && (status.kind === 'due-today' || status.kind === 'due-soon') ? <DueSoonChip status={status} /> : null;
}

/** M5 ⑤~⑥: Same-folder >= 5 foldable items header ('폴더 · N개 더 [펼치기]' / '폴더 · N개 [접기]'). */
export function TodayFolderFoldRow({
  folder,
  count,
  preview,
  open,
  onToggle,
}: {
  folder: Pick<TuFolder, 'id' | 'title' | 'color' | 'icon'>;
  count: number;
  preview: string;
  open: boolean;
  onToggle: () => void;
}) {
  // 머리 3단계 v2 (12/5): a level-3 fold row under the folder head ('15개 더 ›' / '15개 ⌄'): no folder picture, no box,
  // no preview words; the folder's name is in the head above it.
  return (
    <div data-v14-today-folder-fold={folder.id} data-v14-fold-open={open ? 'true' : 'false'}>
      <button
        type="button"
        className={v4.f3}
        aria-expanded={open}
        aria-label={`${folder.title} ${open ? `${count}개 접기` : `${count}개 더 펼치기`}`}
        title={open ? undefined : preview}
        data-v14-today-folder-toggle={folder.id}
        onClick={onToggle}
      >
        <span>{open ? `${count}개` : `${count}개 더`}</span>
        <span className={v4.chev} aria-hidden="true">{open ? '⌄' : '›'}</span>
      </button>
    </div>
  );
}

/** M5 ① / ③ / ④ / ⑦: Missed repeats banner (1..3 individual rows, 4+ folded + sheet). */
export function MissedRepeatsBanner({
  store,
  repeats,
  occurrences,
  paused,
  today,
}: {
  store: TuStore;
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  paused?: ReadonlySet<string>;
  today: string;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const visibleRepeats = useMemo(
    () => (paused?.size ? repeats.filter(r => !r.folder_id || !paused.has(r.folder_id)) : repeats),
    [repeats, paused],
  );
  const plan = useMemo(
    () => planMissedRepeats(visibleRepeats, occurrences, today),
    [visibleRepeats, occurrences, today],
  );

  if (plan.totalRepeats === 0) return null;

  async function actOnceDone(group: V14MissedRepeatGroup<TuRepeat>) {
    if (store.readOnly || busyId) return;
    setBusyId(group.repeat.id);
    try {
      // The latest missed day done today (done_on = today, §10), the older ones skipped so history stays factual (§8-2),
      // each written to the series that owns that day (a split day's record may sit on the stopped one, Codex r9).
      const ops = missedRepeatOps(group, store.getOccurrences(), 'once', today);
      await store.commitOps(checkCommand(ops));
      const latestShort = formatV14ShortDay(group.latestDay);
      const olderSub = group.olderDays.length
        ? `${group.olderDays.map(formatV14ShortDay).join(', ')}은 이번은 안 함`
        : '';
      const nextSub = group.nextDay ? `다음 ${formatV14Day(group.nextDay)}` : '';
      snack({
        text: `${group.repeat.title} ${latestShort}${eulReul(latestShort)} 한 것으로 남겼어요`,
        sub: [olderSub, nextSub].filter(Boolean).join(' · ') || undefined,
        undo: { firstOpId: ops[0].opId },
      });
    } finally {
      setBusyId(null);
    }
  }

  async function actSkip(group: V14MissedRepeatGroup<TuRepeat>) {
    if (store.readOnly || busyId) return;
    setBusyId(group.repeat.id);
    try {
      const ops = missedRepeatOps(group, store.getOccurrences(), 'skip', today);
      await store.commitOps(checkCommand(ops));
      const nextPart = group.nextDay ? ` · 다음 ${formatV14Day(group.nextDay)}` : '';
      snack({
        text: `${group.repeat.title} 놓친 ${group.count}번을 이번은 안 함으로 바꿨어요${nextPart}`,
        undo: { firstOpId: ops[0].opId },
      });
    } finally {
      setBusyId(null);
    }
  }

  // 오늘 화면 정리 2 — D4: one quiet line however many (mockup s1a '놓친 반복 1 · 점심 산책 12/3 ›'); the sheet keeps
  // its two buttons, worded like 반복 기록's fix line since 12/5 ([했음 3회] / [했음] · [넘김]), and adds 기록에서 보기 ›.
  return (
    <div data-v14-missed-repeats={plan.totalRepeats}>
      <button
        type="button"
        className={s.quietRow}
        aria-haspopup="dialog"
        aria-expanded={sheetOpen}
        data-v14-missed-open=""
        data-v14-missed-line=""
        onClick={() => setSheetOpen(true)}
      >
        <span>{missedRepeatLineText(plan, today)}</span>
        <span aria-hidden="true">›</span>
      </button>

      {sheetOpen && (
        <div className={s.scrim} data-v4-scrim="" onClick={() => setSheetOpen(false)}>
          <SheetSection
            close={() => setSheetOpen(false)}
            className={s.sheet + ' ' + s.sheetTall}
            role="dialog"
            aria-modal="true"
            aria-label={`놓친 반복 ${plan.totalRepeats}개`}
            data-v14-missed-sheet=""
            data-v4-sheet=""
            onClick={e => e.stopPropagation()}
          >
            <SheetHead title={`놓친 반복 ${plan.totalRepeats}개`} close={() => setSheetOpen(false)} />
            <p className={s.sheetSub}>[끝낸 일]은 가장 최근 회차 하나만 한 것으로 남겨요.</p>
            <div className={s.sbody}>
              {plan.groups.map(group => (
                <div key={group.repeat.id} className={s.mrow + ' ' + s.mrowWrap} data-v14-missed-sheet-row={group.repeat.id}>
                  <span className={s.mrowN}>
                    {group.repeat.title}
                    <small>
                      놓친 {group.count}번 · {group.ruleText}
                    </small>
                  </span>
                  <button
                    type="button"
                    className={s.btn + ' ' + s.btnS + ' ' + s.btnSm}
                    disabled={store.readOnly || busyId === group.repeat.id}
                    data-v14-missed-once={group.repeat.id}
                    onClick={() => void actOnceDone(group)}
                  >
                    {doneButtonText(group.repeat.goal)}
                  </button>
                  <button
                    type="button"
                    className={s.btn + ' ' + s.btnTx + ' ' + s.btnSm}
                    disabled={store.readOnly || busyId === group.repeat.id}
                    data-v14-missed-skip={group.repeat.id}
                    onClick={() => void actSkip(group)}
                  >
                    이번은 안 함
                  </button>
                  {/* 반복 기록 보기 (12/5, 규칙 6): the repeat's 기록 tab, on the latest missed day's month with that day chosen. */}
                  <button
                    type="button"
                    className={s.mrowLink}
                    data-v14-missed-history={group.repeat.id}
                    onClick={() => {
                      setSheetOpen(false);
                      openRepeatDetail({ repeatId: group.repeat.id, day: group.nextDay ?? group.latestDay, history: group.latestDay });
                    }}
                  >
                    기록에서 보기 ›
                  </button>
                </div>
              ))}
            </div>
          </SheetSection>
        </div>
      )}
    </div>
  );
}

function FolderMark({ folder }: { folder: Pick<TuFolder, 'title' | 'color'> }) {
  const dotColor = folderColors[folder.color ?? 'slate']?.[1] ?? folderColors.slate[1];
  return (
    <span>
      ·{' '}
      <i
        aria-hidden="true"
        style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: dotColor, marginRight: 4, verticalAlign: 1 }}
      />
      {folder.title}
    </span>
  );
}

/**
 * 오늘 화면 정리 2 — D4 (TODAY2-PLAN-v3 §1, mockup s1a): a one-off task with no due date whose day (or period) ended
 * yesterday is asked about once, at the top of today: [오늘로] moves it to today, [날짜 빼기] takes its date away (the same
 * move as 밀린 일's '날짜 없이 두기'), each with 되돌리기. Left alone it is only in '밀린 일' from tomorrow. `items` are
 * useOverdue's `ask` (compute/overdue overdueWay).
 */
export function YesterdayAsk({
  store,
  items,
  folders,
  today,
  openDetail,
}: {
  store: TuStore;
  items: readonly Pick<OverdueItem, 'id' | 'parentId' | 'parentTitle' | 'groupedUnderParent'>[];
  folders: readonly TuFolder[];
  today: string;
  openDetail?: (id: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const folderById = useMemo(() => new Map(folders.filter(f => !f.deleted_at).map(f => [f.id, f])), [folders]);
  const entries = items
    .map(item => ({ item, row: store.getTask(item.id) }))
    .filter((e): e is { item: typeof items[number]; row: TuTask } => !!e.row && !e.row.deleted_at && e.row.status === 'open');
  if (!entries.length) return null;

  async function act(row: TuTask, how: 'today' | 'undate') {
    if (store.readOnly || busy) return;
    const when: TuWhen = how === 'today'
      ? { do_unit: 'day', do_date: today, do_time: row.do_unit === 'day' ? row.do_time : null }
      : { do_unit: 'none', do_date: null, do_time: null };
    const ops = overdueMoveOps(row, when, today, store.getTimeBlocks?.());
    if (!ops.length) return;
    const opIds = ops.map(o => o.opId);
    const prevConflictStamps = captureConflictStamps(store);
    setBusy(row.id);
    try {
      await store.commitOps(checkCommand(ops));
      kickStoppedSync(store);
      const outcome = await watchBusyCommand(store, opIds, [row.id], { prevConflictStamps });
      if (outcome !== 'confirmed') {
        if (outcome === 'rejected') await discardRejectedBusyCommand(store, opIds);
        snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
        return;
      }
      const undo = { firstOpId: ops[0].opId };
      snack(how === 'today'
        ? { text: movedText(today, 1), pending: movingText(today, 1), sub: '“' + row.title + '”', view: today, undo }
        : { text: row.parent_id ? `'${row.title.trim() || '제목 없음'}' 날짜를 뺐어요. 위 할 일을 따라가요` : undatedNotice(row.title), undo });
    } catch {
      snack({ text: '바꾸지 못했어요. 다시 해 주세요' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
    <section className={s.ask} aria-label={`어제 못 한 일 ${entries.length}`} data-v14-yesterday-ask={entries.length}>
      <div className={s.askHead}>
        <b>{`어제 못 한 일 ${entries.length}`}</b>
        <span>{formatV14ShortDay(addDays(today, -1))}</span>
      </div>
      {entries.map(({ item, row }) => {
        const isSub = !!row.parent_id;
        const indented = isSub && !!item.groupedUnderParent;
        const parent = row.parent_id ? store.getTask(row.parent_id) : undefined;
        const parentId = item.parentId ?? row.parent_id;
        const parentTitle = item.parentTitle ?? parent?.title ?? '';
        const folder = row.folder_id ? folderById.get(row.folder_id) : undefined;
        const period = row.do_unit === 'week' || row.do_unit === 'month' || row.do_unit === 'year'
          ? todayPeriodLabel(row.do_unit, row.do_date ?? today, today, true) + ' 안에'
          : null;
        const time = row.do_unit === 'day' && row.do_time ? row.do_time.slice(0, 5) : null;
        const whenMeta = period ?? (time ? `어제 ${time}` : '어제');
        const meta = isSub ? whenMeta : [period, folder?.title ?? null].filter(Boolean).join(' · ');
        return (
          <div
            key={row.id}
            className={s.askRow}
            style={indented ? { paddingInlineStart: 18 } : undefined}
            data-v14-ask-row={row.id}
            data-v14-ask-sub-indent={indented ? '' : undefined}
            data-v14-ask-sub-solo={isSub && !indented ? '' : undefined}
          >
            {isSub && !indented && parentId ? (
              <div className={s.askText}>
                <button
                  type="button"
                  style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%' }}
                  onClick={() => openDetail?.(row.id)}
                >
                  <span className={s.rowTitle}>{row.title.trim() || '제목 없음'}</span>
                </button>
                <span className={s.askMeta}>
                  {whenMeta} ·{' '}
                  <button
                    type="button"
                    data-v14-ask-parent={parentId}
                    style={{ all: 'unset', cursor: 'pointer', fontWeight: 600 }}
                    onClick={() => openDetail?.(parentId)}
                  >
                    {subtaskTail(parentTitle)} ›
                  </button>
                </span>
              </div>
            ) : (
              <button type="button" className={s.askText} onClick={() => openDetail?.(row.id)}>
                <span className={s.rowTitle}>{row.title.trim() || '제목 없음'}</span>
                {meta && <span className={s.askMeta}>{meta}</span>}
              </button>
            )}
            <div className={s.askBt}>
              <button
                type="button"
                className={s.btn + ' ' + s.btnS + ' ' + s.btnSm}
                disabled={store.readOnly || !!busy}
                data-v14-ask-today={row.id}
                onClick={() => void act(row, 'today')}
              >
                오늘로
              </button>
              <button
                type="button"
                className={s.btn + ' ' + s.btnTx + ' ' + s.btnSm}
                disabled={store.readOnly || !!busy}
                data-v14-ask-undate={row.id}
                onClick={() => void act(row, 'undate')}
              >
                날짜 빼기
              </button>
            </div>
          </div>
        );
      })}
      <p className={s.askFoot}>오늘만 물어요. 그냥 두면 내일부터 &apos;밀린 일&apos;에만 있어요</p>
    </section>
    {/* 머리 3단계 v2 (12/5): today's rows start under one 1px line, with no '오늘 할 일' head. */}
    <div className={v4.askSep} data-v14-ask-sep="" aria-hidden="true" />
    </>
  );
}

/**
 * 오늘 화면 정리 2 — D4: a task whose due date passed stays on today until it is done, with '마감 12/2 · 2일 지남'
 * (mockup s1a). A row already in its own place on the list (a day from today on, this week / month / year) shows the same
 * words on its line; these are the rest (an earlier day, no day, an earlier period). `items` are useOverdue's `due`.
 */
export function LateDueRows({
  store,
  items,
  tasks,
  folders,
  today,
  openDetail,
}: {
  store: TuStore;
  items: readonly Pick<OverdueItem, 'id'>[];
  tasks: readonly TuTask[];
  folders: readonly TuFolder[];
  today: string;
  openDetail?: (id: string) => void;
}) {
  const byId = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  const rows = useMemo(() => {
    return items
      .map(item => byId.get(item.id))
      .filter((t): t is TuTask => !!t && !t.deleted_at && (!t.parent_id || !!liveParentAndRoot(byId, t)) && t.status === 'open' && !ownPlaceOnList(t, today) && !!dueLateLabel(t.due_date, today));
  }, [items, byId, today]);
  const folderById = useMemo(() => new Map(folders.filter(f => !f.deleted_at).map(f => [f.id, f])), [folders]);
  if (!rows.length) return null;
  return (
    <div data-v14-due-late-rows={rows.length}>
      {rows.map(t => {
        const anc = t.parent_id ? liveParentAndRoot(byId, t) : null;
        const folderId = anc ? (anc.root.folder_id ?? t.folder_id) : t.folder_id;
        const folder = folderId ? folderById.get(folderId) : undefined;
        return (
          <div key={t.id} className={s.row} data-v14-due-late-task={t.id}>
            <button
              type="button"
              className={s.rowCk}
              data-tu-check="" aria-label={taskActionLabel(t.title, '끝내기')}
              aria-pressed="false"
              disabled={store.readOnly}
              onClick={() => {
                const op: TuOp = {
                  kind: 'task.set',
                  group: 'done',
                  id: t.id,
                  opId: newOpId(),
                  at: Date.now(),
                  base: t.seq,
                  value: { status: 'done', percent: 100, done_on: today },
                };
                void (async () => {
                  const prevConflictStamps = captureConflictStamps(store);
                  try {
                    await store.commitOps([op]);
                    kickStoppedSync(store);
                    const outcome = await watchBusyCommand(store, [op.opId], [t.id], { prevConflictStamps });
                    if (outcome !== 'confirmed') {
                      if (outcome === 'rejected') await discardRejectedBusyCommand(store, [op.opId]);
                      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
                      return;
                    }
                    snack({ text: doneText(t.title, true), undo: { firstOpId: op.opId } });
                  } catch {
                    snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
                  }
                })();
              }}
            >
              <i aria-hidden="true" />
            </button>
            <button type="button" className={s.rowBodyBtn} onClick={() => openDetail?.(t.id)}>
              <div className={s.rowTitle}>{t.title}</div>
              <div className={s.rowMeta}>
                <span className={s.info + ' ' + s.busyLate} data-v14-due-late="">{dueLateLabel(t.due_date, today)}</span>
                {anc && <span data-v14-due-sub-parent={anc.parent.id}>· {subtaskTail(anc.parent.title)}</span>}
                {folder && <FolderMark folder={folder} />}
              </div>
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** adds B ⑤: Past-dated open tasks whose due_date is within 3 days (surface unfolded on Today with '곧 마감' chip). */
export function DueSoonPastRows({
  store,
  tasks,
  folders,
  today,
  openDetail,
}: {
  store: TuStore;
  tasks: readonly TuTask[];
  folders: readonly TuFolder[];
  today: string;
  openDetail?: (id: string) => void;
}) {
  const { dueSoon } = useMemo(() => classifyOverdueAndDueWaiting(tasks, today), [tasks, today]);
  const pastDueSoon = useMemo(
    () => dueSoon.filter(t => t.do_unit !== 'day' || t.do_date !== today),
    [dueSoon, today],
  );
  const byId = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  const folderById = useMemo(() => new Map(folders.map(f => [f.id, f])), [folders]);
  const actions = useOptionalTaskActions();

  if (!pastDueSoon.length) return null;

  return (
    <div data-v14-due-soon-rows={pastDueSoon.length}>
      {pastDueSoon.map(t => {
        const anc = t.parent_id ? liveParentAndRoot(byId, t) : null;
        const folderId = anc ? (anc.root.folder_id ?? t.folder_id) : t.folder_id;
        const folder = folderId ? folderById.get(folderId) : undefined;
        const dotColor = folder ? folderColors[folder.color ?? 'slate']?.[1] ?? folderColors.slate[1] : null;
        return (
          // 핵심 줄 A (Codex FIX 4): the 마감 is the row's red '~M/D' at the right end, as on any list (was the grey chip and
          // words); its day, when it has one, is the pill beside it. Both open the 언제 창 (the 마감 line).
          <div key={t.id} className={s.row + ' ' + s.rowHasWhen} data-v14-due-soon-task={t.id}>
            <button
              type="button"
              className={s.rowCk + (rowMark(t) === 'event' ? ' ' + eventSlotClass : '')}
              data-tu-check={rowMark(t) === 'event' || checkless(t) ? undefined : ''}
              aria-label={rowMark(t) === 'event' ? '일정' : checkless(t) ? '기준 날' : taskActionLabel(t.title, '끝내기')}
              aria-pressed="false"
              data-milestone-mark={checkless(t) ? '' : undefined}
              disabled={store.readOnly || checkless(t)}
              onClick={() => void store.setDone(t.id, true, today)}
            >
              <i aria-hidden="true">{rowMark(t) === 'event' ? <EventCalendar /> : checkless(t) ? <BaseDayIcon /> : null}</i>
            </button>
            <button type="button" className={s.rowBodyBtn} onClick={() => openDetail?.(t.id)}>
              <div className={s.rowTitle}>{t.title}</div>
              <div className={s.rowMeta}>
                {anc && <span data-v14-due-sub-parent={anc.parent.id}>· {subtaskTail(anc.parent.title)}</span>}
                {folder && (
                  <span>
                    ·{' '}
                    <i
                      aria-hidden="true"
                      style={{
                        display: 'inline-block',
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: dotColor ?? undefined,
                        marginRight: 4,
                        verticalAlign: 1,
                      }}
                    />
                    {folder.title}
                  </span>
                )}
              </div>
            </button>
            <span className={s.rowWhenEnd}><RowWhen view={rowWhen(t, { unit: 'day', date: today }, null, today)} disabled={store.readOnly}
              onOpen={actions ? part => actions.openWhen(t.id, part ?? 'due') : openDetail ? () => openDetail(t.id) : undefined} /></span>
          </div>
        );
      })}
    </div>
  );
}

/** adds B ④: Bottom-of-Today folded line '마감 남은 일 · N개 [펼치기]' for date-passed tasks with due > 3 days away. */
export function DueWaitingFold({
  store,
  tasks,
  folders,
  today,
  openDetail,
}: {
  store: TuStore;
  tasks: readonly TuTask[];
  folders: readonly TuFolder[];
  today: string;
  openDetail?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { dueWaiting } = useMemo(() => classifyOverdueAndDueWaiting(tasks, today), [tasks, today]);
  const byId = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  const folderById = useMemo(() => new Map(folders.map(f => [f.id, f])), [folders]);

  if (!dueWaiting.length) return null;

  const first = dueWaiting[0];
  const firstMeta = `${first.title} · 마감 ${first.due_date ? formatV14ShortDay(first.due_date) : ''}`;
  const preview = dueWaiting.length === 1 ? firstMeta : `${firstMeta} 외 ${dueWaiting.length - 1}`;

  return (
    <section aria-label="마감 남은 일" data-v14-due-waiting={dueWaiting.length}>
      {/* 머리 3단계 v2 (12/5): a level-3 fold row '마감 남은 일 · 1 ›' (no clock picture, no box, no [펼치기] button). */}
      <button
        type="button"
        className={v4.f3}
        aria-expanded={open}
        aria-label={`마감 남은 일 ${dueWaiting.length}개 ${open ? '접기' : '펼치기'}`}
        title={open ? undefined : preview}
        data-v14-due-waiting-toggle=""
        onClick={() => setOpen(o => !o)}
      >
        <span>마감 남은 일 · </span><span className={v4.n}>{dueWaiting.length}</span>
        <span className={v4.chev} aria-hidden="true">{open ? '⌄' : '›'}</span>
      </button>
      {open &&
        dueWaiting.map(t => {
          const anc = t.parent_id ? liveParentAndRoot(byId, t) : null;
          const folderId = anc ? (anc.root.folder_id ?? t.folder_id) : t.folder_id;
          const folder = folderId ? folderById.get(folderId) : undefined;
          const dotColor = folder ? folderColors[folder.color ?? 'slate']?.[1] ?? folderColors.slate[1] : null;
          return (
            <div key={t.id} className={s.row + ' ' + s.rowIn} data-v14-due-waiting-row={t.id}>
              <button
                type="button"
                className={s.rowCk + (rowMark(t) === 'event' ? ' ' + eventSlotClass : '')}
                data-tu-check={rowMark(t) === 'event' || checkless(t) ? undefined : ''}
                aria-label={rowMark(t) === 'event' ? '일정' : checkless(t) ? '기준 날' : taskActionLabel(t.title, '끝내기')}
                aria-pressed="false"
                data-milestone-mark={checkless(t) ? '' : undefined}
                disabled={store.readOnly || checkless(t)}
                onClick={() => void store.setDone(t.id, true, today)}
              >
                <i aria-hidden="true">{rowMark(t) === 'event' ? <EventCalendar /> : checkless(t) ? <BaseDayIcon /> : null}</i>
              </button>
              <button type="button" className={s.rowBodyBtn} onClick={() => openDetail?.(t.id)}>
                <div className={s.rowTitle}>{t.title}</div>
                <div className={s.rowMeta}>
                  {t.due_date && <span>마감 {formatV14Day(t.due_date)}</span>}
                  {anc && <span data-v14-due-sub-parent={anc.parent.id}>· {subtaskTail(anc.parent.title)}</span>}
                  {folder && (
                    <span>
                      ·{' '}
                      <i
                        aria-hidden="true"
                        style={{
                          display: 'inline-block',
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: dotColor ?? undefined,
                          marginRight: 4,
                          verticalAlign: 1,
                        }}
                      />
                      {folder.title}
                    </span>
                  )}
                </div>
              </button>
            </div>
          );
        })}
    </section>
  );
}

export const BUSY_SAVE_FAILED = '저장하지 못했어요. 다시 시도해 주세요.';
/** A date/field conflict: the server kept the other device's value and 저장 상태 asks which one stays. */
export const BUSY_SAVE_CONFLICT = '다른 기기에서 먼저 바꿔서 저장하지 못했어요. 저장 상태에서 골라 주세요.';
export const BUSY_UNDO_FAILED = '되돌리지 못했어요.';
export const busyFailText = (outcome: BusyCommandOutcome) => outcome === 'conflict' ? BUSY_SAVE_CONFLICT : BUSY_SAVE_FAILED;

export type BusyCommandOutcome = 'confirmed' | 'rejected' | 'conflict' | 'waiting';
export type BusyWatchOutcome = 'confirmed' | 'rejected' | 'conflict';
export type BusyRowPhase = 'sending' | 'waiting';

/** Captures open conflict (id:seq) stamps before committing a command so server-returned conflicts are never mistaken for success. */
export function captureConflictStamps(store: Partial<Pick<TuStore, 'getConflicts'>>): Set<string> {
  const out = new Set<string>();
  for (const c of store.getConflicts?.() ?? []) {
    if (!c.resolved_at) out.add(c.id + ':' + c.seq);
  }
  return out;
}

/**
 * If an earlier HTTP 400 ('invalid') left the sender stopped, clear the stop via retrySync() so a newly committed
 * command actually goes to the server instead of sitting unsent behind `meta.stop`.
 */
function kickStoppedSync(store: Partial<Pick<TuStore, 'getStatus' | 'retrySync'>>): void {
  if (store.getStatus?.().stopped && typeof store.retrySync === 'function') {
    void store.retrySync().catch(() => {});
  }
}

/**
 * Watches a single committed busy-today command (or undo) until the server produces a definitive result:
 * - 'confirmed': applied / noop with no rejection or conflict
 * - 'rejected': 400 / server rejected (held)
 * - 'conflict': server returned a date/field conflict or kept-other
 * On 503 / offline ('waiting' / 'unknown'), notifies `onPhase('waiting')` and keeps watching without ever sending
 * an inverse command; when reconnection succeeds or fails, resolves with the server's real result.
 */
export function watchBusyCommand(
  store: Partial<Pick<TuStore, 'deviceId' | 'sendState' | 'localOpState' | 'isRejected' | 'subscribeStatus' | 'subscribe' | 'getHeld' | 'getConflicts' | 'getSyncNotice' | 'getCommandReceipt'>>,
  opIds: readonly string[],
  entityIds: readonly string[],
  options: {
    cmdId?: string | null;
    prevConflictStamps?: ReadonlySet<string>;
    onPhase?: (phase: BusyRowPhase) => void;
    returnOnWaiting?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
  } = {},
): Promise<BusyCommandOutcome> {
  const { cmdId = null, prevConflictStamps, onPhase, returnOnWaiting = false, timeoutMs, signal } = options;
  const opIdSet = new Set(opIds);
  const entitySet = new Set(entityIds);
  let lastPhase: BusyRowPhase | null = null;

  const notifyPhase = (phase: BusyRowPhase) => {
    if (lastPhase !== phase) {
      lastPhase = phase;
      onPhase?.(phase);
    }
  };

  const evaluate = (): BusyCommandOutcome | null => {
    if (cmdId && typeof store.getCommandReceipt === 'function') {
      // A receipt-tracked command (the sheet's undo) is judged by its own receipt only.
      const receipt = store.getCommandReceipt(cmdId);
      if (receipt === 'applied' || receipt === 'noop') return 'confirmed';
      if (receipt === 'kept-other') return 'conflict';
      if (receipt === 'rejected') return 'rejected';
      const st = entityIds.length > 0 && typeof store.sendState === 'function' ? store.sendState(entityIds) : 'sending';
      if (receipt === 'unknown' || st === 'waiting' || st === 'unknown') {
        if (returnOnWaiting) return 'waiting';
        notifyPhase('waiting');
        return null;
      }
      // Left the queue without being held and without a kept receipt (the receipt list keeps the last 500): accepted.
      if (st === 'sent') return 'confirmed';
      notifyPhase('sending');
      return null;
    }
    if (opIds.length > 0 && store.isRejected?.(opIds)) return 'rejected';
    const held = store.getHeld?.() ?? [];
    if (held.some(cmd => !cmd.previousEpoch && ((cmdId && cmd.cmdId === cmdId) || cmd.ops.some(op => opIdSet.has(op.opId))))) {
      return 'rejected';
    }
    if (typeof store.sendState !== 'function') return 'confirmed';

    const st = entityIds.length > 0 ? store.sendState(entityIds) : 'sent';
    const opInFlight = opIds.length > 0 && typeof store.localOpState === 'function'
      ? opIds.some(id => store.localOpState!(id) !== null)
      : (cmdId ? st !== 'sent' : st !== 'sent');

    if (opInFlight) {
      if (st === 'waiting' || st === 'unknown') {
        if (returnOnWaiting) return 'waiting';
        notifyPhase('waiting');
        return null;
      }
      if (st === 'sending') {
        notifyPhase('sending');
        return null;
      }
      // Local-only store without transport: sendState is always 'sent'.
      return 'confirmed';
    }

    // Op left outbox and is not held: a conflict the server recorded for this command (a new open conflict on these rows
    // that carries this device's proposal) or a kept-other notice for these ops is a failure, never a success.
    const hasConflict = entitySet.size > 0 && (store.getConflicts?.() ?? []).some(c =>
      !c.resolved_at
      && entitySet.has(c.entity_id)
      && (!prevConflictStamps || !prevConflictStamps.has(c.id + ':' + c.seq))
      && (!store.deviceId || c.other.some(o => o.d === store.deviceId)),
    );
    if (hasConflict) return 'conflict';

    const sn = store.getSyncNotice?.();
    if (sn && (sn.kind === 'kept-other' || sn.kind === 'revived') && opIdSet.size > 0 && opIdSet.has(sn.id)) return 'conflict';

    return 'confirmed';
  };

  const immediate = evaluate();
  if (immediate) return Promise.resolve(immediate);

  return new Promise<BusyCommandOutcome>(resolve => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let unsubStatus: (() => void) | undefined;
    let unsubStore: (() => void) | undefined;
    const onAbort = () => finish('waiting');
    const finish = (outcome: BusyCommandOutcome) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(poll);
      unsubStatus?.();
      unsubStore?.();
      signal?.removeEventListener('abort', onAbort);
      resolve(outcome);
    };
    const check = () => {
      const next = evaluate();
      if (next) finish(next);
    };
    if (signal?.aborted) { finish('waiting'); return; }
    signal?.addEventListener('abort', onAbort, { once: true });
    if (typeof store.subscribeStatus === 'function') unsubStatus = store.subscribeStatus(check);
    if (typeof store.subscribe === 'function') unsubStore = store.subscribe(check);
    check();
    if (done) return;
    poll = setInterval(check, 50);
    if (timeoutMs !== undefined) {
      timer = setTimeout(() => finish('waiting'), timeoutMs);
    }
  });
}

/**
 * Waits until a committed busy-today command is confirmed (200), conflicted, rejected (400 -> held), or waiting (503/offline).
 */
export function waitForBusyCommand(
  store: Partial<Pick<TuStore, 'deviceId' | 'sendState' | 'localOpState' | 'isRejected' | 'subscribeStatus' | 'subscribe' | 'getHeld' | 'getConflicts' | 'getSyncNotice' | 'getCommandReceipt'>>,
  firstOpId: string,
  entityIds: readonly string[],
  timeoutMs = 15_000,
  prevConflictStamps?: ReadonlySet<string>,
): Promise<BusyCommandOutcome> {
  return watchBusyCommand(store, [firstOpId], entityIds, {
    prevConflictStamps,
    returnOnWaiting: true,
    timeoutMs,
  });
}

/**
 * Discards a rejected (400) busy-today command from held so the local row immediately reflects its real server state.
 * Never sends an inverse command (503/offline stays queued as '연결되면 저장돼요').
 */
export async function discardRejectedBusyCommand(
  store: Pick<TuStore, 'readOnly' | 'getHeld' | 'discardHeld'>,
  opIds: readonly string[],
  cmdId?: string | null,
): Promise<void> {
  if (store.readOnly || typeof store.discardHeld !== 'function') return;
  const opIdSet = new Set(opIds);
  const held = store.getHeld?.() ?? [];
  const matches = held.filter(cmd =>
    !cmd.previousEpoch && ((cmdId && cmd.cmdId === cmdId) || cmd.ops.some(op => opIdSet.has(op.opId))),
  );
  for (const match of matches) {
    try {
      await store.discardHeld(match.cmdId);
    } catch {
      /* Already discarded by D4Snackbar or another handler. */
    }
  }
}

/**
 * next14e #b (Codex next14c r3 #2): the sheet's moves are remembered on this device (op ids, per owner) until their result is
 * known, so a 400 that arrives after the page was left or reloaded ends as it does in the open sheet: the command is dropped
 * from held and the row reads its server date again (back in '밀린 일 정리'), instead of a '저장 못 함' card that only cleared
 * on [다시 시도]. Same store calls as the open sheet (discardHeld); nothing new is sent.
 */
type BusySentStorage = Pick<Storage, 'getItem' | 'setItem'> & { removeItem?: Storage['removeItem'] };
const BUSY_SENT_KEY = (owner: string) => 'flowme:tu-busy-sent:v1:' + owner;
const BUSY_SENT_MAX = 200;

export function readBusySent(owner: string, storage: BusySentStorage | null = rewardStorage()): string[] {
  try {
    const parsed = JSON.parse(storage?.getItem(BUSY_SENT_KEY(owner)) ?? '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeBusySent(owner: string, ids: readonly string[], storage: BusySentStorage | null): void {
  try {
    if (!storage) return;
    if (ids.length || !storage.removeItem) storage.setItem(BUSY_SENT_KEY(owner), JSON.stringify(ids.slice(-BUSY_SENT_MAX)));
    else storage.removeItem(BUSY_SENT_KEY(owner));
  } catch { /* storage full or blocked: the open sheet still handles its own result */ }
}

export function rememberBusySent(owner: string, opIds: readonly string[], storage: BusySentStorage | null = rewardStorage()): void {
  const ids = readBusySent(owner, storage);
  writeBusySent(owner, [...ids.filter(id => !opIds.includes(id)), ...opIds], storage);
}

export function forgetBusySent(owner: string, opIds: readonly string[], storage: BusySentStorage | null = rewardStorage()): void {
  const ids = readBusySent(owner, storage);
  if (!ids.length) return;
  const drop = new Set(opIds);
  const next = ids.filter(id => !drop.has(id));
  if (next.length !== ids.length) writeBusySent(owner, next, storage);
}

/** A refusal is left this long to a sheet still watching it (in another tab of this device) before another sheet drops it. */
export const BUSY_SETTLE_GRACE_MS = 2000;
const BUSY_WATCH_LOCK = 'flowme:tu-busy-watch:';

// The issuing tab owns the result even when Chrome suspends its timers. Navigating away releases the lock.
function watchBusyInTab(ids: readonly string[]): () => void {
  let release = () => {};
  const finished = new Promise<void>(resolve => { release = resolve; });
  void globalThis.navigator?.locks?.request(BUSY_WATCH_LOCK + ids.join(','), () => finished).catch(() => {});
  return release;
}

/**
 * Drops held (400) sheet moves that no open sheet is watching (`live`), once held for BUSY_SETTLE_GRACE_MS, and forgets op ids
 * that have left this device. `recheckIn`: ms until a newer refusal is due.
 */
export async function settleBusySent(
  store: Pick<TuStore, 'owner' | 'readOnly' | 'getHeld' | 'discardHeld' | 'localOpState' | 'readQueuedOpIds'>,
  live: ReadonlySet<string>,
  storage: BusySentStorage | null = rewardStorage(),
  now = Date.now(),
): Promise<{ dropped: number; recheckIn: number | null }> {
  if (store.readOnly) return { dropped: 0, recheckIn: null };
  const ids = readBusySent(store.owner, storage);
  if (!ids.length) return { dropped: 0, recheckIn: null };
  let locks: LockManagerSnapshot | undefined;
  try { locks = await globalThis.navigator?.locks?.query(); }
  catch { return { dropped: 0, recheckIn: BUSY_SETTLE_GRACE_MS }; }
  const watched = new Set([...(locks?.held ?? []), ...(locks?.pending ?? [])].flatMap(lock =>
    lock.name?.startsWith(BUSY_WATCH_LOCK) ? lock.name.slice(BUSY_WATCH_LOCK.length).split(',') : []));
  const mine = new Set(ids.filter(id => !live.has(id) && !watched.has(id)));
  const matched = (store.getHeld?.() ?? []).filter(cmd => !cmd.previousEpoch && cmd.ops.some(op => mine.has(op.opId)));
  const rejected = matched.filter(cmd => now - cmd.heldAt >= BUSY_SETTLE_GRACE_MS);
  const fresh = matched.filter(cmd => now - cmd.heldAt < BUSY_SETTLE_GRACE_MS);
  const watchedElsewhere = (store.getHeld?.() ?? []).some(cmd => cmd.ops.some(op => watched.has(op.opId) && !live.has(op.opId)));
  const recheckIn = fresh.length ? Math.max(50, Math.min(...fresh.map(cmd => BUSY_SETTLE_GRACE_MS - (now - cmd.heldAt))))
    : watchedElsewhere ? BUSY_SETTLE_GRACE_MS : null;
  const done = new Set<string>();
  let dropped = 0;
  for (const cmd of rejected) {
    try {
      await store.discardHeld(cmd.cmdId);
      dropped++;
      for (const op of cmd.ops) done.add(op.opId);
    } catch { /* keep the marker when the local transaction failed */ }
  }
  const absent = [...mine].filter(id => !done.has(id) && store.localOpState?.(id) === null);
  if (absent.length && store.readQueuedOpIds) {
    const queued = await store.readQueuedOpIds();
    for (const id of absent) if (!queued.has(id)) done.add(id);
  }
  if (done.size) forgetBusySent(store.owner, [...done], storage);
  return { dropped, recheckIn };
}

export type BusyTodayToast = {
  text: string;
  undo?: { firstOpId: string; entityIds?: readonly string[] };
  undoConfirmed?: () => void;
  error?: boolean;
  duration?: number;
};

type BusyPendingEntry = {
  id: string;
  sourceTab: BusyTodayTab;
  phase: BusyRowPhase;
  yEntry?: { item: Pick<OverdueItem, 'id' | 'parentId' | 'parentTitle' | 'groupedUnderParent'>; row: TuTask };
  dRow?: TuTask;
};

export type BusyTodayOverdueProps = {
  store: TuStore;
  askItems: readonly Pick<OverdueItem, 'id' | 'parentId' | 'parentTitle' | 'groupedUnderParent'>[];
  dueItems: readonly Pick<OverdueItem, 'id'>[];
  tasks: readonly TuTask[];
  folders: readonly TuFolder[];
  today: string;
  /** PC/wide renders '밀린 일 정리' as a 420px right side panel; phone renders a bottom sheet. */
  wide?: boolean;
  openDetail?: (id: string) => void;
  /** Test hooks. */
  largeText?: boolean;
  initialOpen?: boolean;
  initialTab?: BusyTodayTab;
  initialToast?: BusyTodayToast | null;
  currentDay?: () => string;
};

/**
 * next14c 2차 C + r2 #4/#5 (바쁜 오늘):
 * - Combined yesterday + late-due >= 4 (>= 2 at 150%): 1-line chip '어제 못 한 일 N · 지난 마감 M ›' (only non-zero side; hidden at 0).
 * - Chip opens '밀린 일 정리' (phone bottom sheet / PC 420px right panel via SheetSection) with 2 tabs, [오늘로][날짜 빼기] per row,
 *   check circle = complete on late-due rows, '어제 일 모두 오늘로' bulk footer with 5s undo toast,
 *   server-confirmed success notices only, 400/503 rollback keeping rows intact, command-scoped undo (firstOpId),
 *   and workspace/task-text-aware 150% detection.
 */
export function BusyTodayOverdue({
  store,
  askItems,
  dueItems,
  tasks,
  folders,
  today,
  wide = false,
  openDetail,
  largeText: largeTextProp,
  initialOpen = false,
  initialTab,
  initialToast = null,
  currentDay = localToday,
}: BusyTodayOverdueProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chipRef = useRef<HTMLButtonElement>(null);
  const [measuredLarge, setMeasuredLarge] = useState(() => largeTextProp ?? isLargeTextScale());
  const largeText = largeTextProp ?? measuredLarge;

  useEffect(() => {
    if (largeTextProp === undefined) return observeLargeTextScale(() => hostRef.current, setMeasuredLarge);
  }, [largeTextProp]);

  const byId = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  const folderById = useMemo(() => new Map(folders.filter(f => !f.deleted_at).map(f => [f.id, f])), [folders]);

  const [pendingEntries, setPendingEntries] = useState<readonly BusyPendingEntry[]>([]);
  const pendingById = useMemo(() => new Map(pendingEntries.map(e => [e.id, e])), [pendingEntries]);
  const pendingIdsRef = useRef<Set<string>>(new Set());
  const abortRef = useRef<AbortController | null>(null);

  const rawYesterdayEntries = useMemo(() => (
    askItems
      .map(item => ({ item, row: store.getTask(item.id) ?? byId.get(item.id) }))
      .filter((e): e is { item: typeof askItems[number]; row: TuTask } => !!e.row && !e.row.deleted_at && e.row.status === 'open')
  ), [askItems, store, byId]);

  const rawLateDueEntries = useMemo(() => (
    dueItems
      .map(item => byId.get(item.id) ?? store.getTask(item.id))
      .filter((t): t is TuTask => !!t && !t.deleted_at && (!t.parent_id || !!liveParentAndRoot(byId, t)) && t.status === 'open' && !ownPlaceOnList(t, today) && !!dueLateLabel(t.due_date, today))
  ), [dueItems, byId, store, today]);

  // Keep rows visible while sending ('저장 중') or queued offline/503 ('연결되면 저장돼요').
  const yesterdayEntries = useMemo(() => {
    const extras = pendingEntries
      .filter((e): e is BusyPendingEntry & { yEntry: NonNullable<BusyPendingEntry['yEntry']> } => e.sourceTab === 'yest' && !!e.yEntry)
      .map(e => e.yEntry);
    if (!extras.length) return rawYesterdayEntries;
    const present = new Set(rawYesterdayEntries.map(e => e.row.id));
    const missing = extras.filter(e => !present.has(e.row.id));
    return missing.length ? [...rawYesterdayEntries, ...missing] : rawYesterdayEntries;
  }, [rawYesterdayEntries, pendingEntries]);

  const lateDueEntries = useMemo(() => {
    const extras = pendingEntries
      .filter((e): e is BusyPendingEntry & { dRow: TuTask } => e.sourceTab === 'over' && !!e.dRow)
      .map(e => e.dRow);
    if (!extras.length) return rawLateDueEntries;
    const present = new Set(rawLateDueEntries.map(t => t.id));
    const missing = extras.filter(t => !present.has(t.id));
    return missing.length ? [...rawLateDueEntries, ...missing] : rawLateDueEntries;
  }, [rawLateDueEntries, pendingEntries]);

  const yCount = yesterdayEntries.length;
  const dCount = lateDueEntries.length;
  const total = yCount + dCount;
  const collapsed = shouldCollapseBusyToday(yCount, dCount, largeText);
  const chipLabel = busyTodayChipLabel(yCount, dCount);
  const monday = I3_WEEK_PICK && weekday(today) === 1;
  const weekEntries = monday ? yesterdayEntries.filter(e => e.row.do_unit === 'week') : [];
  const [expandedWeek, setExpandedWeek] = useState<string | null>(null);

  const [sheetOpen, setSheetOpen] = useState(initialOpen);
  const wasOpenRef = useRef(initialOpen);
  const [tab, setTab] = useState<BusyTodayTab>(() => initialTab ?? defaultBusyTodayTab(yCount, dCount));
  const [sheetToast, setSheetToast] = useState<BusyTodayToast | null>(initialToast);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const ac = new AbortController();
    abortRef.current = ac;
    return () => {
      mountedRef.current = false;
      ac.abort();
      clearTimeout(toastTimer.current);
    };
  }, []);

  // next14e #b: moves this sheet watches itself; others it remembered before a reload or leaving are settled below.
  const liveOpsRef = useRef<Set<string>>(new Set());
  const sheetOpenRef = useRef(initialOpen);
  sheetOpenRef.current = sheetOpen;
  useEffect(() => {
    if (store.readOnly || typeof store.subscribeStatus !== 'function') return;
    let alive = true, busy = false, again = false;
    let awaitingResult = readBusySent(store.owner).length > 0;
    let recheck: ReturnType<typeof setTimeout> | undefined;
    const settle = (first: boolean) => {
      if (!first && !awaitingResult && !(store.getHeld?.() ?? []).length) return;
      if (busy) { again = true; return; }
      busy = true;
      void settleBusySent(store, liveOpsRef.current).then(({ dropped, recheckIn }) => {
        if (!alive) return;
        if (awaitingResult) awaitingResult = readBusySent(store.owner).length > 0;
        if (recheckIn !== null) { clearTimeout(recheck); recheck = setTimeout(() => settle(false), recheckIn); }
        if (!dropped) return;
        if (sheetOpenRef.current) pushToast({ text: BUSY_SAVE_FAILED, error: true, duration: BUSY_TODAY_ROW_TOAST_MS });
        else snack({ text: BUSY_SAVE_FAILED });
      }, () => {}).finally(() => {
        busy = false;
        if (alive && again) { again = false; settle(false); }
      });
    };
    settle(true);
    const off = store.subscribeStatus(() => settle(false));
    return () => { alive = false; clearTimeout(recheck); off(); };
  }, [store]);

  function addPending(entries: readonly BusyPendingEntry[]) {
    for (const e of entries) pendingIdsRef.current.add(e.id);
    setPendingEntries(prev => {
      const next = new Map(prev.map(e => [e.id, e]));
      for (const e of entries) next.set(e.id, e);
      return [...next.values()];
    });
  }

  function updatePendingPhase(ids: readonly string[], phase: BusyRowPhase) {
    if (!mountedRef.current) return;
    const idSet = new Set(ids);
    setPendingEntries(prev => {
      let changed = false;
      const next = prev.map(e => {
        if (!idSet.has(e.id) || e.phase === phase) return e;
        changed = true;
        return { ...e, phase };
      });
      return changed ? next : prev;
    });
  }

  function clearPending(ids: readonly string[]) {
    for (const id of ids) pendingIdsRef.current.delete(id);
    if (!mountedRef.current) return;
    const idSet = new Set(ids);
    setPendingEntries(prev => prev.filter(e => !idSet.has(e.id)));
  }

  // Ensure closing the PC/phone organizer returns focus to the chip if focus fell to document.body.
  useEffect(() => {
    const prev = wasOpenRef.current;
    wasOpenRef.current = sheetOpen;
    if (prev && !sheetOpen && typeof document !== 'undefined') {
      const active = document.activeElement;
      if ((!active || active === document.body) && chipRef.current?.isConnected) {
        chipRef.current.focus({ preventScroll: true });
      }
    }
  }, [sheetOpen]);

  function pushToast(next: BusyTodayToast) {
    clearTimeout(toastTimer.current);
    setSheetToast(next);
    const ms = next.duration ?? BUSY_TODAY_ROW_TOAST_MS;
    toastTimer.current = setTimeout(() => setSheetToast(null), ms);
  }

  function openOrganizer() {
    setTab(defaultBusyTodayTab(yCount, dCount));
    setSheetOpen(true);
  }

  function closeOrganizer() {
    clearTimeout(toastTimer.current);
    setSheetToast(null);
    setSheetOpen(false);
  }

  async function actMove(row: TuTask, how: 'today' | 'undate', inSheet: boolean, sourceTab: BusyTodayTab) {
    if (store.readOnly || pendingIdsRef.current.has(row.id)) return;
    if (how === 'undate' && !canUndateTask(row)) return;
    if (monday && sourceTab === 'yest' && row.do_unit === 'week') {
      const entry = yesterdayEntries.find(e => e.row.id === row.id);
      if (entry) await moveMonday([entry], how, inSheet);
      return;
    }
    const when: TuWhen = how === 'today'
      ? { do_unit: 'day', do_date: today, do_time: row.do_unit === 'day' ? row.do_time : null }
      : { do_unit: 'none', do_date: null, do_time: null };
    const ops = overdueMoveOps(row, when, today, store.getTimeBlocks?.());
    if (!ops.length) return;
    const firstOpId = ops[0].opId;
    const opIds = ops.map(o => o.opId);
    const prevConflictStamps = captureConflictStamps(store);
    const ySnap = sourceTab === 'yest' ? yesterdayEntries.find(e => e.row.id === row.id) : undefined;
    addPending([{
      id: row.id,
      sourceTab,
      phase: 'sending',
      ...(ySnap ? { yEntry: ySnap } : {}),
      ...(sourceTab === 'over' ? { dRow: row } : {}),
    }]);
    for (const id of opIds) liveOpsRef.current.add(id);
    const releaseWatch = watchBusyInTab(opIds);
    try {
      await store.commitOps(checkCommand(ops));
      rememberBusySent(store.owner, opIds);
      kickStoppedSync(store);
      const outcome = await watchBusyCommand(store, opIds, ops.map(op => op.id), {
        prevConflictStamps,
        onPhase: phase => updatePendingPhase([row.id], phase),
        signal: abortRef.current?.signal,
      });
      // Left or reloaded while waiting: stay remembered, the next sheet settles it.
      if (!mountedRef.current) return;
      if (outcome !== 'confirmed') {
        if (outcome === 'rejected') await discardRejectedBusyCommand(store, opIds);
        forgetBusySent(store.owner, opIds);
        if (!mountedRef.current) return;
        clearPending([row.id]);
        if (inSheet) pushToast({ text: busyFailText(outcome), error: true, duration: BUSY_TODAY_ROW_TOAST_MS });
        else snack({ text: busyFailText(outcome) });
        return;
      }
      forgetBusySent(store.owner, opIds);
      clearPending([row.id]);
      const undo = { firstOpId, entityIds: [row.id] };
      const text = how === 'today'
        ? movedText(today, 1)
        : (row.parent_id ? `'${row.title.trim() || '제목 없음'}' 날짜를 뺐어요. 위 할 일을 따라가요` : undatedNotice(row.title));
      if (inSheet) {
        pushToast({ text: how === 'today' ? '오늘로 옮겼어요.' : '날짜를 뺐어요.', undo, duration: BUSY_TODAY_ROW_TOAST_MS });
      } else {
        snack(how === 'today'
          ? { text, pending: movingText(today, 1), sub: '“' + row.title + '”', view: today, undo: { firstOpId } }
          : { text, undo: { firstOpId } });
      }
    } catch {
      clearPending([row.id]);
      if (!mountedRef.current) return;
      if (inSheet) pushToast({ text: '저장하지 못했어요. 다시 시도해 주세요.', error: true, duration: BUSY_TODAY_ROW_TOAST_MS });
      else snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    } finally {
      for (const id of opIds) liveOpsRef.current.delete(id);
      releaseWatch();
    }
  }

  async function actDoneDue(row: TuTask, inSheet: boolean) {
    if (store.readOnly || pendingIdsRef.current.has(row.id)) return;
    const op: TuOp = {
      kind: 'task.set',
      group: 'done',
      id: row.id,
      opId: newOpId(),
      at: Date.now(),
      base: row.seq,
      value: { status: 'done', percent: 100, done_on: today },
    };
    const prevConflictStamps = captureConflictStamps(store);
    addPending([{ id: row.id, sourceTab: 'over', phase: 'sending', dRow: row }]);
    try {
      await store.commitOps([op]);
      kickStoppedSync(store);
      const outcome = await watchBusyCommand(store, [op.opId], [row.id], {
        prevConflictStamps,
        onPhase: phase => updatePendingPhase([row.id], phase),
        signal: abortRef.current?.signal,
      });
      if (!mountedRef.current) return;
      if (outcome !== 'confirmed') {
        if (outcome === 'rejected') await discardRejectedBusyCommand(store, [op.opId]);
        if (!mountedRef.current) return;
        clearPending([row.id]);
        if (inSheet) pushToast({ text: busyFailText(outcome), error: true, duration: BUSY_TODAY_ROW_TOAST_MS });
        else snack({ text: busyFailText(outcome) });
        return;
      }
      clearPending([row.id]);
      const undo = { firstOpId: op.opId, entityIds: [row.id] };
      if (inSheet) {
        pushToast({ text: '마감 일을 끝냈어요.', undo, duration: BUSY_TODAY_ROW_TOAST_MS });
      } else {
        snack({ text: doneText(row.title, true), undo: { firstOpId: op.opId } });
      }
    } catch {
      clearPending([row.id]);
      if (!mountedRef.current) return;
      if (inSheet) pushToast({ text: '저장하지 못했어요. 다시 시도해 주세요.', error: true, duration: BUSY_TODAY_ROW_TOAST_MS });
      else snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  }

  async function actBulkToday() {
    const eligible = yesterdayEntries.filter(e => !pendingIdsRef.current.has(e.row.id));
    if (store.readOnly || !eligible.length) return;
    if (monday && eligible.some(e => e.row.do_unit === 'week')) {
      await moveMonday(eligible, 'period', true);
      return;
    }
    const allOps = eligible.flatMap(({ row }) => {
      const when: TuWhen = { do_unit: 'day', do_date: today, do_time: row.do_unit === 'day' ? row.do_time : null };
      return overdueMoveOps(row, when, today, store.getTimeBlocks?.());
    });
    if (!allOps.length) return;
    const firstOpId = allOps[0].opId;
    const opIds = allOps.map(o => o.opId);
    const ids = eligible.map(e => e.row.id);
    const movedCount = eligible.length;
    const prevConflictStamps = captureConflictStamps(store);
    addPending(eligible.map(e => ({ id: e.row.id, sourceTab: 'yest' as const, phase: 'sending' as const, yEntry: e })));
    for (const id of opIds) liveOpsRef.current.add(id);
    const releaseWatch = watchBusyInTab(opIds);
    try {
      await store.commitOps(checkCommand(allOps));
      rememberBusySent(store.owner, opIds);
      kickStoppedSync(store);
      const outcome = await watchBusyCommand(store, opIds, allOps.map(op => op.id), {
        prevConflictStamps,
        onPhase: phase => updatePendingPhase(ids, phase),
        signal: abortRef.current?.signal,
      });
      if (!mountedRef.current) return;
      if (outcome !== 'confirmed') {
        if (outcome === 'rejected') await discardRejectedBusyCommand(store, opIds);
        forgetBusySent(store.owner, opIds);
        if (!mountedRef.current) return;
        clearPending(ids);
        pushToast({ text: busyFailText(outcome), error: true, duration: BUSY_TODAY_ROW_TOAST_MS });
        return;
      }
      forgetBusySent(store.owner, opIds);
      clearPending(ids);
      const undo = { firstOpId, entityIds: ids };
      const text = `어제 일 ${movedCount}개를 오늘로 옮겼어요.`;
      pushToast({ text, undo, duration: BUSY_TODAY_BULK_TOAST_MS });
      snack({ text, duration: BUSY_TODAY_BULK_TOAST_MS, undo: { firstOpId } });
    } catch {
      clearPending(ids);
      if (!mountedRef.current) return;
      pushToast({ text: '저장하지 못했어요. 다시 시도해 주세요.', error: true, duration: BUSY_TODAY_ROW_TOAST_MS });
    } finally {
      for (const id of opIds) liveOpsRef.current.delete(id);
      releaseWatch();
    }
  }

  /**
   * [되돌리기] on a confirmed sheet command: a new command (store.undo), judged by its own receipt. Its rows read '저장 중'
   * (or '연결되면 저장돼요') and stay locked until then; a refusal drops the held undo so the rows are drawn from what is
   * stored again, with '되돌리지 못했어요.'.
   */
  async function runSheetUndo(undo: NonNullable<BusyTodayToast['undo']>) {
    if (store.readOnly) return;
    const ids = (undo.entityIds ?? []).filter(id => !pendingIdsRef.current.has(id));
    if ((undo.entityIds?.length ?? 0) > ids.length) return;
    clearTimeout(toastTimer.current);
    setSheetToast(null);
    const sourceTab = tab;
    let undoCmdId: string | undefined;
    addPending(ids.map(id => ({ id, sourceTab, phase: 'sending' as const })));
    try {
      await store.undo({ firstOpId: undo.firstOpId }, id => { undoCmdId = id; });
    } catch {
      clearPending(ids);
      if (mountedRef.current) pushToast({ text: BUSY_UNDO_FAILED, error: true, duration: BUSY_TODAY_ROW_TOAST_MS });
      return;
    }
    kickStoppedSync(store);
    const outcome = undoCmdId
      ? await watchBusyCommand(store, [], ids, {
        cmdId: undoCmdId,
        onPhase: phase => updatePendingPhase(ids, phase),
        signal: abortRef.current?.signal,
      })
      : 'confirmed';
    if (!mountedRef.current) return;
    if (outcome !== 'confirmed') {
      if (undoCmdId) await discardRejectedBusyCommand(store, [], undoCmdId);
      clearPending(ids);
      if (mountedRef.current) pushToast({ text: BUSY_UNDO_FAILED, error: true, duration: BUSY_TODAY_ROW_TOAST_MS });
      return;
    }
    clearPending(ids);
  }

  async function moveMonday(entries: typeof yesterdayEntries, how: 'today' | 'undate' | 'period', inSheet: boolean) {
    if (store.readOnly || !entries.length || entries.some(e => pendingIdsRef.current.has(e.row.id))) return;
    const rows = entries.map(e => e.row);
    const blocks = store.getTimeBlocks?.();
    const ops = rows.flatMap(row => {
      const when: TuWhen = how === 'undate' ? { do_unit: 'none', do_date: null, do_time: null }
        : how === 'period' && row.do_unit === 'week' ? { do_unit: 'week', do_date: startOfWeek(today), do_time: null }
        : { do_unit: 'day', do_date: today, do_time: row.do_unit === 'day' ? row.do_time : null };
      return overdueMoveOps(row, when, today, blocks);
    });
    const ids = rows.map(row => row.id);
    const weeks = how === 'period' ? rows.filter(row => row.do_unit === 'week').length : 0;
    const days = rows.length - weeks;
    const text = how === 'undate' ? `할 일 ${rows.length}개의 날짜를 뺐어요.`
      : [weeks && `${weeks}개를 이번 주로`, days && `${days}개를 오늘로`].filter(Boolean).join(', ') + ' 옮겼어요.';
    addPending(entries.map(e => ({ id: e.row.id, sourceTab: 'yest', phase: 'sending', yEntry: e })));
    await submitI3(store, {
      rows, ops, text,
      validate: () => {
        if (currentDay() !== today) return false;
        const list = overdueList(store.getTasks(), today, [], true, store.getTimeBlocks?.());
        const ask = new Set(list.items.filter(item => overdueWay(item) === 'ask').map(item => item.id));
        return ids.every(id => ask.has(id));
      },
      onPhase: phase => updatePendingPhase(ids, phase),
      onSettled: () => clearPending(ids),
      notice: message => {
        if (!inSheet || !mountedRef.current || !sheetOpenRef.current) return false;
        pushToast({ text: message.text, error: message.error, undoConfirmed: message.undo, duration: BUSY_TODAY_BULK_TOAST_MS });
        // Keep the five-second undo available if the sheet closes after a move.
        return !!message.error && !message.undo;
      },
    });
  }

  function renderYesterday(inSheet: boolean) {
    if (!weekEntries.length) return yesterdayEntries.map(e => renderYesterdayRow(e, inSheet));
    const expanded = expandedWeek === today;
    const pending = weekEntries.find(e => pendingById.has(e.row.id));
    const locked = store.readOnly || !!pending;
    return <>
      <div className={s.askRow + ' ' + v4.weekAsk} data-i3-week-ask={weekEntries.length}>
        <button type="button" className={s.askText} aria-expanded={expanded} data-i3-week-toggle=""
          onClick={() => setExpandedWeek(expanded ? null : today)}>
          <span>지난주 안에 · {weekEntries.length}개 <span aria-hidden="true">{expanded ? '⌄' : '›'}</span></span>
          {pending && <span className={s.busyRowStatus} role="status">{pendingById.get(pending.row.id)?.phase === 'waiting' ? '연결되면 저장돼요' : '저장 중'}</span>}
        </button>
        <div className={s.askBt}>
          <button type="button" className={s.btn + ' ' + s.btnS + ' ' + s.btnSm} disabled={locked} data-i3-roll-week=""
            onClick={() => void moveMonday(weekEntries, 'period', inSheet)}>이번 주로</button>
          <button type="button" className={s.btn + ' ' + s.btnTx + ' ' + s.btnSm} disabled={locked} data-i3-undate-week=""
            onClick={() => void moveMonday(weekEntries, 'undate', inSheet)}>날짜 빼기</button>
        </div>
      </div>
      {expanded && weekEntries.map(e => renderYesterdayRow(e, inSheet))}
      {yesterdayEntries.filter(e => e.row.do_unit !== 'week').map(e => renderYesterdayRow(e, inSheet))}
    </>;
  }

  function renderYesterdayRow(entry: { item: typeof askItems[number]; row: TuTask }, inSheet: boolean) {
    const { item, row } = entry;
    const pending = pendingById.get(row.id);
    const rowLocked = store.readOnly || !!pending;
    const isSub = !!row.parent_id;
    const parent = row.parent_id ? (store.getTask(row.parent_id) ?? byId.get(row.parent_id)) : undefined;
    const sameGroup = !weekEntries.length || (parent?.do_unit === 'week') === (row.do_unit === 'week');
    const indented = !inSheet && isSub && !!item.groupedUnderParent && sameGroup;
    const parentId = item.parentId ?? row.parent_id;
    const parentTitle = item.parentTitle ?? parent?.title ?? '';
    const folder = row.folder_id ? folderById.get(row.folder_id) : undefined;
    const period = row.do_unit === 'week' || row.do_unit === 'month' || row.do_unit === 'year'
      ? todayPeriodLabel(row.do_unit, row.do_date ?? today, today, true) + ' 안에'
      : null;
    const time = row.do_unit === 'day' && row.do_time ? row.do_time.slice(0, 5) : null;
    const whenMeta = period ?? (time ? `어제 ${time}` : '어제');
    const meta = [whenMeta, folder?.title ?? null].filter(Boolean).join(' · ');
    const statusText = pending ? (pending.phase === 'waiting' ? '연결되면 저장돼요' : '저장 중') : null;
    return (
      <div
        key={row.id}
        className={s.askRow}
        style={indented ? { paddingInlineStart: 18 } : undefined}
        data-v14-ask-row={row.id}
        data-v14-busy-yest-row={row.id}
        data-v14-busy-row-state={pending?.phase}
      >
        {isSub && !indented && parentId ? (
          <div className={s.askText}>
            <button
              type="button"
              style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%' }}
              onClick={() => openDetail?.(row.id)}
            >
              <span className={s.rowTitle}>{row.title.trim() || '제목 없음'}</span>
            </button>
            <span className={s.askMeta}>
              {whenMeta} ·{' '}
              <button
                type="button"
                data-v14-ask-parent={parentId}
                style={{ all: 'unset', cursor: 'pointer', fontWeight: 600 }}
                onClick={() => openDetail?.(parentId)}
              >
                {subtaskTail(parentTitle)} ›
              </button>
            </span>
            {statusText && <span className={s.busyRowStatus} data-v14-busy-row-status={pending!.phase}>{statusText}</span>}
          </div>
        ) : (
          <button type="button" className={s.askText} onClick={() => openDetail?.(row.id)}>
            <span className={s.rowTitle}>{row.title.trim() || '제목 없음'}</span>
            <span className={s.askMeta}>{meta}</span>
            {statusText && <span className={s.busyRowStatus} data-v14-busy-row-status={pending!.phase}>{statusText}</span>}
          </button>
        )}
        <div className={s.askBt}>
          <button
            type="button"
            className={s.btn + ' ' + s.btnS + ' ' + s.btnSm}
            disabled={rowLocked}
            data-v14-ask-today={row.id}
            onClick={() => void actMove(row, 'today', inSheet, 'yest')}
          >
            오늘로
          </button>
          <button
            type="button"
            className={s.btn + ' ' + s.btnTx + ' ' + s.btnSm}
            disabled={rowLocked}
            data-v14-ask-undate={row.id}
            onClick={() => void actMove(row, 'undate', inSheet, 'yest')}
          >
            날짜 빼기
          </button>
        </div>
      </div>
    );
  }

  function renderLateDueRow(t: TuTask, inSheet: boolean) {
    const pending = pendingById.get(t.id);
    const rowLocked = store.readOnly || !!pending;
    const statusText = pending ? (pending.phase === 'waiting' ? '연결되면 저장돼요' : '저장 중') : null;
    const anc = t.parent_id ? liveParentAndRoot(byId, t) : null;
    const folderId = anc ? (anc.root.folder_id ?? t.folder_id) : t.folder_id;
    const folder = folderId ? folderById.get(folderId) : undefined;
    return (
      <div
        key={t.id}
        className={inSheet ? s.busyDueRow : s.row}
        data-v14-due-late-task={t.id}
        data-v14-busy-due-row={t.id}
        data-v14-busy-row-state={pending?.phase}
      >
        <button
          type="button"
          className={inSheet ? s.busyRowCk : s.rowCk}
          data-tu-check="" aria-label={taskActionLabel(t.title, '끝내기')}
          aria-pressed="false"
          data-v14-busy-due-check={t.id}
          disabled={rowLocked}
          onClick={() => void actDoneDue(t, inSheet)}
        >
          <i aria-hidden="true" />
        </button>
        <button type="button" className={inSheet ? s.askText : s.rowBodyBtn} onClick={() => openDetail?.(t.id)}>
          <div className={s.rowTitle}>{t.title}</div>
          <div className={s.rowMeta}>
            <span className={s.info + ' ' + s.busyLate} data-v14-due-late="">{dueLateLabel(t.due_date, today)}</span>
            {anc && <span data-v14-due-sub-parent={anc.parent.id}>· {subtaskTail(anc.parent.title)}</span>}
            {folder && <FolderMark folder={folder} />}
          </div>
          {statusText && <span className={s.busyRowStatus} data-v14-busy-row-status={pending!.phase}>{statusText}</span>}
        </button>
        {inSheet && (
          <div className={s.askBt}>
            <button
              type="button"
              className={s.btn + ' ' + s.btnS + ' ' + s.btnSm}
              disabled={rowLocked}
              data-v14-due-today={t.id}
              onClick={() => void actMove(t, 'today', true, 'over')}
            >
              오늘로
            </button>
            {canUndateTask(t) && (
              <button
                type="button"
                className={s.btn + ' ' + s.btnTx + ' ' + s.btnSm}
                disabled={rowLocked}
                data-v14-due-undate={t.id}
                onClick={() => void actMove(t, 'undate', true, 'over')}
              >
                날짜 빼기
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  if (total === 0 && !sheetOpen) return null;

  const organizerInner = (
    <>
      <div className={s.busyHead}>
        <h3>밀린 일 정리</h3>
        <button type="button" className={s.busyClose} data-v14-busy-close="" onClick={closeOrganizer}>닫기</button>
      </div>
      <div className={s.busyTabs} role="tablist" aria-label="밀린 일 분류">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'yest'}
          className={s.busyTab}
          data-v14-busy-tab="yest"
          onClick={() => setTab('yest')}
        >
          어제 못 한 일 <span className={s.busyTabNum}>{yCount}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'over'}
          className={s.busyTab}
          data-v14-busy-tab="over"
          onClick={() => setTab('over')}
        >
          지난 마감 <span className={s.busyTabNum}>{dCount}</span>
        </button>
      </div>
      <div className={s.sbody} data-v14-busy-list={tab}>
        {tab === 'yest'
          ? (yesterdayEntries.length
              ? renderYesterday(true)
              : <p className={s.busyEmpty}>어제 못 한 일이 없어요.</p>)
          : (lateDueEntries.length
              ? lateDueEntries.map(t => renderLateDueRow(t, true))
              : <p className={s.busyEmpty}>지난 마감 일이 없어요.</p>)}
      </div>
      {sheetToast && (
        <div
          className={s.busyToast + (sheetToast.error ? ' ' + s.busyToastErr : '')}
          role="status"
          aria-live="polite"
          data-v14-busy-toast=""
        >
          <span className={s.busyToastMsg}>{sheetToast.text}</span>
          <span className={s.busyToastActs}>
            {(sheetToast.undo || sheetToast.undoConfirmed) && (
              <button
                type="button"
                className={s.busyToastUndo}
                data-v14-busy-toast-undo=""
                onClick={() => {
                  if (sheetToast.undoConfirmed) {
                    setSheetToast(null);
                    snack({text: '', dismissAction: sheetToast.undoConfirmed});
                    sheetToast.undoConfirmed();
                  } else if (sheetToast.undo) void runSheetUndo(sheetToast.undo);
                }}
              >
                되돌리기
              </button>
            )}
            <button
              type="button"
              className={s.busyToastX}
              aria-label="알림 닫기"
              onClick={() => { clearTimeout(toastTimer.current); setSheetToast(null); }}
            >
              ✕
            </button>
          </span>
        </div>
      )}
      {tab === 'yest' && yesterdayEntries.length > 0 && (
        <div className={s.sfoot} data-v14-busy-foot="">
          <button
            type="button"
            className={s.btn + ' ' + s.btnP + ' ' + s.btnW}
            disabled={store.readOnly || yesterdayEntries.every(e => pendingById.has(e.row.id))}
            data-v14-busy-bulk-today=""
            onClick={() => void actBulkToday()}
          >
            어제 일 모두 오늘로
          </button>
        </div>
      )}
    </>
  );

  return (
    <div ref={hostRef} data-v14-busy-host="">
      {total > 0 && collapsed && chipLabel ? (
        <button
          ref={chipRef}
          type="button"
          className={s.busyChip}
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          data-v14-busy-chip=""
          data-v14-busy-counts={`${yCount}:${dCount}`}
          onClick={openOrganizer}
        >
          <span className={s.busyChipTxt}>
            {yCount > 0 && <span>어제 못 한 일 <b className={s.busyChipNum}>{yCount}</b></span>}
            {yCount > 0 && dCount > 0 && <span aria-hidden="true"> · </span>}
            {dCount > 0 && <span>지난 마감 <b className={s.busyChipNum}>{dCount}</b></span>}
          </span>
          <span className={s.busyChipGo} aria-hidden="true">›</span>
        </button>
      ) : total > 0 ? (
        <>
          <section className={s.ask} aria-label={busyTodayInlineHeading(yCount, dCount)} data-v14-busy-inline={total}>
            <div className={s.askHead} data-v14-busy-heading="">
              <b>{busyTodayInlineHeading(yCount, dCount)}</b>
            </div>
            {renderYesterday(false)}
            {lateDueEntries.map(t => renderLateDueRow(t, false))}
          </section>
          <div className={v4.askSep} data-v14-ask-sep="" aria-hidden="true" />
        </>
      ) : null}

      {sheetOpen && (wide ? (
        <SheetSection
          close={closeOrganizer}
          still
          className={s.busySidePanel}
          role="dialog"
          aria-modal="false"
          aria-label="밀린 일 정리"
          data-v14-busy-sheet="pc"
          data-v4-sheet=""
        >
          {organizerInner}
        </SheetSection>
      ) : (
        <div className={s.scrim} data-v4-scrim="" onClick={closeOrganizer}>
          <SheetSection
            close={closeOrganizer}
            className={s.sheet + ' ' + s.sheetTall + ' ' + s.sheetHasFoot}
            role="dialog"
            aria-modal="true"
            aria-label="밀린 일 정리"
            data-v14-busy-sheet="phone"
            data-v4-sheet=""
            onClick={e => e.stopPropagation()}
          >
            {organizerInner}
          </SheetSection>
        </div>
      ))}
    </div>
  );
}

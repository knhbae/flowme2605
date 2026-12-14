'use client';
// 자세히·옮기기 v1 5절 (묶음 5, 12/1 밤): a subtask with its own date ('따로 정하기' in 자세히) also shows on that day's list,
// its own name with '하위 · 위 제목' (오늘 화면 정리 2 — D3; it stays under the task above it too, and shows only there when
// that task is on the same list). Its own date gets a full writing line. Extra timetable pieces show the individual slot.
// Lazy (v4-parts). Today mixes these rows into its list. Other days show them at the top.
import { taskActionLabel } from '../line/task-action-label';
import { lazy, Suspense, useSyncExternalStore, type ReactNode } from 'react';
import type { StandaloneDayRow } from '../../../../lib/flow/task-unit/compute/today-repeat-done';
import { checkCommand, children } from '../../../../lib/flow/task-unit/actions/commands';
import type { TodayLineOrder } from './today-line-order';
import { TuLineList } from '../line/TuLineList';
import { recordTask } from '../line/TuLine';
import { ownDatedOn, subtaskTail } from '../../../../lib/flow/task-unit/compute/subtask-date';
import { finishFreedText, type TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import { blockRowsOn } from '../../../../lib/flow/task-unit/model/time-block-ops';
import { buildUncheckTaskOp } from '../../../../lib/flow/task-unit/compute/task-detail';
import { doneText } from '../../../../lib/flow/task-unit/compute/today-d4';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask, TuUnit } from '../../../../lib/flow/task-unit/model/types';
import { useOptionalTaskActions } from '../actions/TaskActions';
import { snack, usePreview } from './preview-context';
import { finishSub } from './sub-finish-entry';
import dd from './TaskDetail.module.css';
import line from '../line/TuLine.module.css';
import { RowWhen } from '../line/RowWhen';
import { rowWhen } from '../../../../lib/flow/task-unit/compute/row-when';
import { eventEnd, isEventRow } from '../../../../lib/flow/task-unit/model/event-read';
import { EventMark } from '../line/EventMark';

const name = (t: string) => t.trim() || '제목 없음';
const NO_BLOCKS: readonly TuTimeBlock[] = [];
const RecordSlot = lazy(() => import('./record/RecordSlots').then(m => ({ default: m.RecordSlot })));

type SubDayProps = {
  store: TuStore; unit: TuUnit; date: string | null; today: string; openDetail?: (id: string) => void;
  /** Rows in this block's inline tree, including nested parents. */
  shownParents?: ReadonlySet<string>;
  /** Optional folder filter (e.g. calendar filtered by folder). */
  folderId?: string | null;
  /** 일정 the day's band already shows (Codex 4차 3: an ID shows once). */
  hide?: ReadonlySet<string>;
};

export function SubDayRows(props: SubDayProps) {
  const { rows, render } = useSubDayRows(props);
  return rows.length ? render(rows) : null;
}

/** Read one snapshot per day, even when standalone rows are interleaved with ordinary tasks. */
export function useSubDayRows({ store, unit, date, today, openDetail, shownParents, folderId = null, hide }: SubDayProps) {
  const tasks = useSyncExternalStore(store.subscribe, store.getTasks, store.getTasks);
  const actions = useOptionalTaskActions();
  const preview = usePreview();
  const readBlocks = () => store.getTimeBlocks?.() ?? NO_BLOCKS;
  const blocks = useSyncExternalStore(store.subscribe, readBlocks, readBlocks);
  // B 1단계 (mockup B ③): a task placed on this day by a time block shows here too, '19:00–20:00 · 2/2' (blockRowsOn).
  const rows: StandaloneDayRow[] = [...ownDatedOn(tasks, unit, date, shownParents),
    ...(preview && unit === 'day' && date ? blockRowsOn(tasks, blocks, date, shownParents) : [])];
  // fix2 (12/8 Codex closure, P1-4 OPEN; 다음 묶음 E 위험 '날짜 있는 하위는 접혀도 오늘·다가오는 일에 따로 나온다', rule A): a
  // 하위 할 일 with a date or a time slot on this day shows here even when the task above is 하는 중 — folded or not, as on any
  // other day (was: left to the 하는 중 list under today, D1, which shows it only while unfolded).
  const visible = rows.filter(s => (!folderId || (s.root.folder_id ?? s.task.folder_id) === folderId) && !hide?.has(s.task.id));
  const toggle = async (task: TuTask) => {
    const now = store.getTask(task.id);
    if (!now || store.readOnly) return;
    const done = now.status === 'done';
    // fix1 P1-6: a 하위 할 일 ends through the one 하위 끝내기 (its 끝내기 막대 and the question about the task above).
    if (!done && now.parent_id) {
      try { await finishSub(store, now.id, today); } catch { snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' }); }
      return;
    }
    const op: TuOp = done ? buildUncheckTaskOp(now)
      : { kind: 'task.set', group: 'done', id: now.id, opId: newOpId(), at: Date.now(), base: now.seq, value: { status: 'done', percent: 100, done_on: today } };
    try {
      const ops = checkCommand([op]);
      const freed = done ? null : finishFreedText(ops, store);
      await store.commitOps(ops);
      snack({ text: doneText(name(now.title), !done), ...(freed ? { sub: freed } : {}), undo: { firstOpId: ops[0].opId } });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  };
  const open = preview ? (openDetail ?? actions?.openDetail) : openDetail;
  const render = (subs: readonly StandaloneDayRow[], tag?: ReactNode, todayOrder?: TodayLineOrder) => (
    <div className={dd.subDay} data-v4-subday="">
      {subs.map(({ task, parent, slotText }) => {
        const done = task.status === 'done';
        const time = slotText ?? (task.do_time ? task.do_time.slice(0, 5) : '');
        // Codex next6 r1 FIX 6/7 (12/4): the row is a line to TaskActions — data-tu-line makes it one of the chosen lines
        // (Ctrl/Shift click, [고르기] tap, data-tu-select-line), data-tu-drag lets a phone long press lift it over its buttons
        // (as a 하는 중 row) and the ⋮⋮ grip drags it on PC. A drop goes through the same deliver → transferTasks own-day
        // move as an indented subtask line (it stays a subtask; snack + 되돌리기). A plain tap still opens 자세히.
        const movable = !store.readOnly;
        // 일정 줄 2a (Codex FIX 13): a 하위 일정 here shows the calendar (no 끝냄; it opens 언제) and the purple pill.
        const ev = isEventRow(task) ? { end: eventEnd(task) } : null;
        const parentLink = parent && <button type="button" className={dd.subParentLink} disabled={!open} data-v4-subday-parent={parent.id}
          aria-label={'위 할 일 열기 · ' + name(parent.title)} onClick={() => open?.(parent.id)}>{subtaskTail(parent.title)} ›</button>;
        // Use the same edit, board, record ring and memo as the indented line. Siblings on other days still
        // bound the insertion key for Enter and 아래에 할 일 추가. A time piece must keep its own time label.
        if (preview && parent && !slotText && movable) {
          const siblings = todayOrder ? undefined : children(tasks, parent.id);
          const before = siblings?.slice(siblings.findIndex(t => t.id === task.id) + 1).map(t => t.id);
          return <div key={task.id} className={dd.subLine} data-v4-subday-row={task.id}>
            <TuLineList store={store} ids={[task.id]} todayOrder={todayOrder} before={before} place={{ do_unit: unit, do_date: date, folder_id: null, parent_id: parent.id }}
              onMenu={actions?.openMenu} memoTaskId={actions?.memoId} onMemoClose={actions?.closeMemo} />
            {tag && <span className={dd.subFolder} data-v4-folder-tag="">{tag}</span>}
            {parentLink}
          </div>;
        }
        return (
          <div key={task.id} className={dd.subRow} data-v4-subday-row={task.id} data-tu-line={task.id} data-tu-drag={movable ? task.id : undefined}>
            {movable && <span data-tu-grip="" aria-hidden="true">⋮⋮</span>}
            {ev ? <EventMark className={dd.subCheck} disabled={store.readOnly} onOpen={actions ? () => actions.openWhen(task.id) : open ? () => open(task.id) : undefined} />
              : recordTask(task) ? <Suspense fallback={<button type="button" className={dd.subCheck} disabled aria-label="기록 불러오는 중" />}>
                <RecordSlot part="ring" store={store} id={task.id} disabled={store.readOnly} />
              </Suspense>
              : <button type="button" className={dd.subCheck} aria-pressed={done} aria-label={(done ? '끝냄 취소 · ' : '끝냄 · ') + name(task.title)}
              disabled={store.readOnly} onClick={() => void toggle(task)}><span aria-hidden="true">✓</span></button>}
            {/* 제목과 위 할 일은 각각 44px. 시각은 제목 오른쪽에 둔다. */}
            <div className={dd.subBody}>
              <button type="button" className={dd.subMain} disabled={!open} onClick={() => open?.(task.id)}>
                <span className={done ? dd.subDone : undefined}>{name(task.title)}</span>
              </button>
              {tag && <span data-v4-folder-tag="">{tag}</span>}
              {parentLink}
            </div>
            {/* A row here by its time piece on this day reads that piece (not its own day elsewhere). */}
            {(!done || ev) && <RowWhen view={rowWhen({ ...(slotText ? { ...task, do_unit: unit, do_date: date } : task), event: ev }, { unit, date }, time || null, today)} disabled={store.readOnly}
              onOpen={actions ? part => actions.openWhen(task.id, part) : undefined} />}
            {/* 12/8 use check d5: its ⋯ as on any line — the same menu where its day was set (시간 정하기 › 위를 따르기). */}
            {actions && <button type="button" className={line.menu} data-tu-handle="" aria-label={taskActionLabel(task.title, '메뉴')} disabled={store.readOnly}
              onClick={() => actions.openMenu(task.id)}>⋯</button>}
            <button type="button" className={line.selectLine} data-tu-select-line="" aria-label={name(task.title) + ' 선택'} aria-pressed="false">✓</button>
          </div>
        );
      })}
    </div>
  );
  return { rows: visible, render, blocks };
}

'use client';
// today2 D2 (12/4): 폴더 탭 '날짜 없는 일' 화면 (mockup today2-v2.html s6list / s6sheet).
// Reuses compute/undated (built over compute/today-window buildTaskBlocks) and existing commands only.
// Loaded lazily inside the v4-parts chunk.
import { taskActionLabel } from '../line/task-action-label';
import { useMemo, useState, type ReactNode } from 'react';
import { checkless, rowMark } from '../../../../lib/flow/task-unit/model/event-read';
import { EventCalendar, eventSlotClass, BaseDayIcon } from '../line/EventMark';
import { createPortal } from 'react-dom';
import { batchTasks, checkCommand, transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import { doneText, slashDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import {
  buildUndatedGroups,
  UNDATED_GROUP_PREVIEW_LIMIT,
  UNDATED_UNFILED_KEY,
  undatedGroupKeyForTask,
  undatedMoveToast,
  undatedQuickWhen,
  type UndatedQuickKey,
} from '../../../../lib/flow/task-unit/compute/undated';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import { ONGOING_WRITE } from '../../../../lib/flow/task-unit/model/ongoing-read';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

import type { TuFolder, TuTask, TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { useOptionalTaskActions } from '../actions/TaskActions';
import { DateSheet } from '../line/DateSheet';
import { recordTask } from '../line/TuLine';
import { menuIcons, TaskMenuSheet, type MenuRowSpec, type MenuTileSpec } from '../today/LineMenu';
import { snack } from '../today/preview-context';
import { parentDoneSnack } from '../actions/parent-done-snack';
import { SheetHead, SheetSection } from '../today/SheetShell';
import styles from '../today/TuToday.module.css';
import v4 from '../today/TuTodayV4.module.css';
import { FolderIcon } from './FolderIcon';
import u from './UndatedView.module.css';

function Portal({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(<div className={v4.root}>{children}</div>, document.body);
}

/** Row action sheet for '날짜 없는 일' (mockup s6sheet). Exported for unit/SSR tests. */
export function UndatedTaskSheet({
  task,
  folderName,
  readOnly,
  ongoingAllowed = ONGOING_WRITE,
  onDetail,
  onDone,
  onOngoing,
  onMemo,
  onDelete,
  onQuickWhen,
  onPickDate,
  onPickFolder,
  close,
  error,
}: {
  task: TuTask;
  folderName: string | null;
  readOnly: boolean;
  ongoingAllowed?: boolean;
  onDetail?: () => void;
  onDone: () => void;
  onOngoing: () => void;
  onMemo?: () => void;
  onDelete: () => void;
  onQuickWhen: (key: UndatedQuickKey) => void;
  onPickDate: () => void;
  onPickFolder?: () => void;
  close: () => void;
  error?: string;
}) {
  const flag = checkless(task);
  const tiles: MenuTileSpec[] = [
    { key: 'done', label: '끝내기', glyph: menuIcons.done, disabled: readOnly || flag, onClick: onDone },
    { key: 'ongoing', label: '하는 중', glyph: menuIcons.progress, disabled: readOnly || !ongoingAllowed, onClick: onOngoing },
    { key: 'memo', label: '메모', glyph: menuIcons.memo, disabled: !onMemo, onClick: () => onMemo?.() },
    { key: 'delete', label: '지우기', glyph: menuIcons.trash, disabled: readOnly, onClick: onDelete },
  ];
  const rows: MenuRowSpec[] = onPickFolder
    ? [{ key: 'folder-pick', label: '폴더 옮기기', em: folderName ?? '폴더 없음', glyph: menuIcons.move, disabled: readOnly, onClick: onPickFolder }]
    : [];
  return (
    <TaskMenuSheet
      kind="normal"
      label={'날짜 없는 일 · ' + task.title}
      title={task.title}
      meta={'날짜 없음 · ' + (folderName ?? '폴더 없음')}
      detail={onDetail}
      tiles={tiles}
      date={{
        label: '날짜 정하기',
        chips: [
          { key: 'today', label: '오늘', disabled: readOnly, onClick: () => onQuickWhen('today') },
          { key: 'this-week', label: '이번 주', disabled: readOnly, onClick: () => onQuickWhen('this-week') },
          { key: 'next-month', label: '다음 달', disabled: readOnly, onClick: () => onQuickWhen('next-month') },
          { key: 'pick', label: '날짜 고르기', disabled: readOnly, onClick: onPickDate },
        ],
      }}
      rows={rows}
      danger={[]}
      close={close}
      escape
      error={error ? <p role="alert" className={u.error}>{error}</p> : undefined}
    />
  );
}

/** '날짜 없는 일' screen inside the folders tab (mockup s6list). */
export function UndatedView({
  store,
  folders,
  tasks,
  today,
  focusTaskId = null,
}: {
  store: TuStore;
  folders: readonly TuFolder[];
  tasks: readonly TuTask[];
  today: string;
  /** Task ID jumped to from 찾기: its group starts expanded so the row is immediately visible & highlighted. */
  focusTaskId?: string | null;
}) {
  const actions = useOptionalTaskActions();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [sheetTaskId, setSheetTaskId] = useState<string | null>(null);
  const [datePickTaskId, setDatePickTaskId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const data = useMemo(() => buildUndatedGroups(tasks, folders), [tasks, folders]);
  const focusGroupKey = useMemo(
    () => (focusTaskId ? undatedGroupKeyForTask(data, focusTaskId) : null),
    [data, focusTaskId],
  );
  const folderNameById = useMemo(
    () => new Map(folders.filter(f => !f.deleted_at).map(f => [f.id, f.title])),
    [folders],
  );

  const expandGroup = (key: string) => {
    setExpanded(prev => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  async function finishTask(task: TuTask) {
    if (store.readOnly || checkless(task)) return;
    setError('');
    try {
      if (recordTask(task)) {
        const mod = await import('../today/record/RecordSlots');
        await mod.ringTask(store, task.id);
      } else {
        await store.setDone(task.id, true, today);
      }
      setSheetTaskId(null);
      snack(parentDoneSnack(store, task.id, task.title, true, { text: doneText(task.title, true), undo: 'last', redoDone: task.id, finish: { taskId: task.id, day: today } }));
    } catch {
      setError('저장하지 못했어요. 다시 시도해 주세요.');
    }
  }

  async function moveToOngoing(task: TuTask) {
    if (store.readOnly || !ONGOING_WRITE) return;
    setError('');
    try {
      const m = await import('../../../../lib/flow/task-unit/model/ongoing');
      const op = m.startOngoingOp(task, { opId: newOpId(), at: Date.now(), today });
      const ops = checkCommand([op]);
      await store.commitOps(ops);
      setSheetTaskId(null);
      snack({
        text: '하는 중으로 옮겼어요',
        sub: '“' + task.title + '” · 시작 ' + slashDay(task.first_date ?? task.do_date ?? today),
        undo: { firstOpId: ops[0].opId },
      });
    } catch {
      setError('저장하지 못했어요. 다시 시도해 주세요.');
    }
  }

  async function deleteTask(task: TuTask) {
    if (store.readOnly) return;
    setError('');
    try {
      const ops = checkCommand(batchTasks(store, [task.id], 'delete', today));
      if (!ops.length) return;
      await store.commitOps(ops);
      setSheetTaskId(null);
      snack({ text: '지웠어요', sub: '“' + task.title + '”', undo: { firstOpId: ops[0].opId } });
    } catch {
      setError('저장하지 못했어요. 다시 시도해 주세요.');
    }
  }

  async function moveTaskToWhen(task: TuTask, when: TuWhen) {
    if (store.readOnly || when.do_unit === 'none') return;
    setError('');
    try {
      const ops = checkCommand(transferTasks(store, [task.id], { when }, 'move', today));
      if (!ops.length) return;
      await store.commitOps(ops);
      setSheetTaskId(null);
      setDatePickTaskId(null);
      snack({
        text: undatedMoveToast(task.title, when, today),
        view: when.do_unit === 'day' && when.do_date ? when.do_date : undefined,
        undo: { firstOpId: ops[0].opId },
      });
    } catch (e) {
      setError(e instanceof RangeError ? e.message : '저장하지 못했어요. 다시 시도해 주세요.');
    }
  }

  function renderRow(task: TuTask) {
    const flag = checkless(task);
    return (
      <div key={task.id} className={u.row} data-tu-line={task.id} data-v4-undated-row={task.id}>
        <button
          type="button"
          className={u.ck + (rowMark(task) === 'event' ? ' ' + eventSlotClass : '')}
          data-tu-check={rowMark(task) === 'event' || flag ? undefined : ''}
          aria-label={rowMark(task) === 'event' ? '일정' : flag ? '기준 날' : taskActionLabel(task.title, '끝내기')}
          aria-pressed="false"
          disabled={store.readOnly || flag}
          onClick={() => void finishTask(task)}
        >
          <i aria-hidden="true">{rowMark(task) === 'event' ? <EventCalendar /> : flag ? <BaseDayIcon /> : null}</i>
        </button>
        <button
          type="button"
          className={u.main}
          data-v4-undated-open={task.id}
          onClick={() => { setError(''); setSheetTaskId(task.id); }}
        >
          <span className={u.title}>{task.title}</span>
          {task.due_date && <span className={u.meta}>마감 {slashDay(task.due_date)}</span>}
        </button>
        <button
          type="button"
          className={u.dots}
          aria-haspopup="dialog"
          aria-label={task.title + ' 메뉴'}
          onClick={() => { setError(''); setSheetTaskId(task.id); }}
        >
          ···
        </button>
      </div>
    );
  }

  function renderGroup(groupKey: string, title: string, icon: string | null, color: string | null, list: readonly TuTask[]) {
    const isExpanded = expanded.has(groupKey) || focusGroupKey === groupKey;
    const shown = isExpanded ? list : list.slice(0, UNDATED_GROUP_PREVIEW_LIMIT);
    const hidden = list.length - shown.length;
    return (
      <section key={groupKey} className={u.group} data-v4-undated-group={groupKey} aria-label={title}>
        <div className={u.gh}>
          <FolderIcon icon={icon ?? 'folder'} color={color ?? 'slate'} size={18} />
          <span className={u.ghName}>{title}</span>
          <span className={u.ghCount}>{list.length}</span>
        </div>
        {shown.map(renderRow)}
        {hidden > 0 && (
          <button
            type="button"
            className={u.more}
            data-v4-undated-more={groupKey}
            onClick={() => expandGroup(groupKey)}
          >
            {hidden}개 더 보기
          </button>
        )}
      </section>
    );
  }

  const allUndatedTasks = useMemo(
    () => [...data.groups.flatMap(g => g.tasks), ...data.unfiled],
    [data],
  );
  const sheetTask = sheetTaskId ? allUndatedTasks.find(t => t.id === sheetTaskId) ?? null : null;
  const datePickTask = datePickTaskId ? allUndatedTasks.find(t => t.id === datePickTaskId) ?? null : null;

  return (
    <section
      className={styles.folderDetail + ' ' + v4.fpage + ' ' + u.wrap}
      data-tu-pane=""
      data-v4-undated-view=""
      aria-label="날짜 없는 일"
    >
      {data.total > 0 ? (
        <>
          <p className={u.lead} data-v4-undated-lead="">
            {data.total}개 · 날짜를 정하면 그날로 가요
          </p>
          {data.groups.map(g => renderGroup(g.id, g.title, g.icon, g.color, g.tasks))}
          {data.unfiled.length > 0 && renderGroup(UNDATED_UNFILED_KEY, '폴더 없음', 'folder', 'slate', data.unfiled)}
        </>
      ) : (
        <p className={u.empty} data-v4-undated-empty="">
          날짜 없는 일이 없어요. 날짜가 없는 할 일을 쓰면 여기 폴더별로 모여요.
        </p>
      )}

      {sheetTask && (
        <Portal>
          <UndatedTaskSheet
            task={sheetTask}
            folderName={sheetTask.folder_id ? folderNameById.get(sheetTask.folder_id) ?? null : null}
            readOnly={store.readOnly}
            onDetail={actions ? () => { const id = sheetTask.id; setSheetTaskId(null); actions.openDetail(id); } : undefined}
            onDone={() => void finishTask(sheetTask)}
            onOngoing={() => void moveToOngoing(sheetTask)}
            onMemo={actions ? () => { const id = sheetTask.id; setSheetTaskId(null); actions.openDetail(id); } : undefined}
            onDelete={() => void deleteTask(sheetTask)}
            onQuickWhen={key => void moveTaskToWhen(sheetTask, undatedQuickWhen(key, today))}
            onPickDate={() => { const id = sheetTask.id; setSheetTaskId(null); setDatePickTaskId(id); }}
            onPickFolder={actions ? () => { const id = sheetTask.id; setSheetTaskId(null); actions.pickFolder(id); } : undefined}
            close={() => setSheetTaskId(null)}
            error={error}
          />
        </Portal>
      )}

      {datePickTask && (
        <Portal>
          <div className={styles.overlay} data-v4-scrim="" onClick={() => setDatePickTaskId(null)}>
            <SheetSection
              close={() => setDatePickTaskId(null)}
              className={styles.sheet}
              role="dialog"
              aria-modal="true"
              aria-label={'날짜 고르기 · ' + datePickTask.title}
              data-v4-sheet="box"
              data-v4-undated-date-sheet=""
              onClick={e => e.stopPropagation()}
            >
              <SheetHead title={'날짜 정하기 · ' + datePickTask.title} close={() => setDatePickTaskId(null)} />
              <DateSheet
                calendarOpen
                value={null}
                when={{ do_unit: 'none', do_date: null, do_time: null }}
                chooseWhen={when => {
                  if (when.do_unit === 'none') { setDatePickTaskId(null); return; }
                  void moveTaskToWhen(datePickTask, when);
                }}
              />
              {error && <p role="alert" className={u.error}>{error}</p>}
            </SheetSection>
          </div>
        </Portal>
      )}
    </section>
  );
}

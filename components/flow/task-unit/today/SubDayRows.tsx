'use client';
// 자세히·옮기기 v1 5절 (묶음 5, 12/1 밤): a subtask with its own date ('따로 정하기' in 자세히) also shows on that day's list as
// '위 제목 › 하위 제목' (it stays under the task above it too). Not a writing line: the circle finishes it, the row opens 자세히.
// Preview accounts only, lazy (v4-parts); DayBlock puts it at the top of the day. Rules: compute/subtask-date.ts.
import { useSyncExternalStore } from 'react';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import { ownDatedOn } from '../../../../lib/flow/task-unit/compute/subtask-date';
import { buildUncheckTaskOp } from '../../../../lib/flow/task-unit/compute/task-detail';
import { doneText } from '../../../../lib/flow/task-unit/compute/today-d4';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask, TuUnit } from '../../../../lib/flow/task-unit/model/types';
import { useOptionalTaskActions } from '../actions/TaskActions';
import { snack } from './preview-context';
import dd from './TaskDetail.module.css';

const name = (t: string) => t.trim() || '제목 없음';

export function SubDayRows({ store, unit, date, today, openDetail }: {
  store: TuStore; unit: TuUnit; date: string | null; today: string; openDetail?: (id: string) => void;
}) {
  const tasks = useSyncExternalStore(store.subscribe, store.getTasks, store.getTasks);
  const folders = useSyncExternalStore(store.subscribe, store.getFolders, store.getFolders);
  const actions = useOptionalTaskActions();
  const subs = ownDatedOn(tasks, unit, date);
  if (!subs.length) return null;
  const toggle = async (task: TuTask) => {
    const now = store.getTask(task.id);
    if (!now || store.readOnly) return;
    const done = now.status === 'done';
    const op: TuOp = done ? buildUncheckTaskOp(now)
      : { kind: 'task.set', group: 'done', id: now.id, opId: newOpId(), at: Date.now(), base: now.seq, value: { status: 'done', percent: 100, done_on: today } };
    try {
      const ops = checkCommand([op]);
      await store.commitOps(ops);
      snack({ text: doneText(name(now.title), !done), undo: { firstOpId: ops[0].opId } });
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
    }
  };
  const open = openDetail ?? actions?.openDetail;
  return (
    <div className={dd.subDay} data-v4-subday="">
      {subs.map(({ task, parent, root }) => {
        const done = task.status === 'done';
        const folder = folders.find(f => f.id === root.folder_id && !f.deleted_at)?.title ?? '';
        const meta = [task.do_time ? task.do_time.slice(0, 5) : '', '하위', folder].filter(Boolean).join(' · ');
        return (
          <div key={task.id} className={dd.subRow} data-v4-subday-row={task.id}>
            <button type="button" className={dd.subCheck} aria-pressed={done} aria-label={(done ? '끝냄 취소 · ' : '끝냄 · ') + name(task.title)}
              disabled={store.readOnly} onClick={() => void toggle(task)}><span aria-hidden="true">✓</span></button>
            <button type="button" className={dd.subMain} disabled={!open} onClick={() => open?.(task.id)}>
              <span className={done ? dd.subDone : undefined}><span className={dd.subParent}>{name(parent.title) + ' › '}</span>{name(task.title)}</span>
              <small className={dd.subMeta}>{meta}</small>
            </button>
          </div>
        );
      })}
    </div>
  );
}

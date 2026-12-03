'use client';
import { useMemo, useSyncExternalStore } from 'react';
import { flowFolderIds, overdueItem, overdueList, splitOverdue, type OverdueItem } from '../../../../lib/flow/task-unit/compute/overdue';
import { useFlows } from '../flows/FlowContext';
import { groupTitle, shortDay } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord } from '../../../../lib/flow/task-unit/model/types';
import { repeatUnit } from '../../../../lib/flow/task-unit/repeat/engine';
import { missedRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { useWorkspaceTasks } from '../use-workspace-tasks';
import { isMilestone } from '../../../../lib/flow/task-unit/model/task-base';
import { V14_UI } from '../v14-flag';
import styles from './Daily.module.css';

/**
 * 밀린 일. `split` (오늘 화면 정리 2 — D4, V14_UI preview): a task whose due date passed ('due', on today's list with
 * '마감 지남') and a one-off task asked about today ('ask', '어제 못 한 일') leave the count and the list; they come back as
 * `due` / `ask`. Missed repeat occurrences leave the count and the list for good (today's '놓친 반복 N ›' line shows
 * them). A Flow folder's steps stay as they were.
 */
export function useOverdue(store: TuStore, today: string, paused?: ReadonlySet<string>, split = false) {
  const tasks = useWorkspaceTasks(store);
  const repeats = useSyncExternalStore(store.subscribe, store.getRepeats, store.getRepeats);
  const occurrences = useSyncExternalStore(store.subscribe, store.getOccurrences, store.getOccurrences);
  const folders = useSyncExternalStore(store.subscribe, store.getFolders, store.getFolders);
  const flows = useFlows();
  const imports = flows?.imports;
  return useMemo(() => {
    const missed: OverdueItem[] = [];
    for (const { repeat, day, occurrence } of missedRepeats(repeats, occurrences, today)) {
      if (repeat.folder_id && paused?.has(repeat.folder_id)) continue;
      const item = overdueItem({
        id: repeat.id,
        title: occurrence?.title_snapshot ?? repeat.title,
        do_date: day,
        do_unit: repeatUnit(repeat.rule),
        due_date: null,
        postpone_count: 0,
      }, today, 'repeat');
      if (item) missed.push(item);
    }
    const candidateTasks = paused?.size ? tasks.filter(t => !t.folder_id || !paused.has(t.folder_id)) : tasks;
    // v1.4 §12: when V14_UI is on, tasks with a future/today due_date (>= today) are NOT overdue
    // (<=3d surface as '곧 마감', >3d fold into '마감 남은 일'); milestones are never overdue (P2).
    const filteredTasks = V14_UI
      ? candidateTasks.filter(t => !(!t.deleted_at && !t.parent_id && isMilestone(t.own_values)) && (!t.due_date || t.due_date < today))
      : candidateTasks;
    const list = overdueList(filteredTasks, today, missed);
    if (!split) return { ...list, split: false, ask: [] as OverdueItem[], due: [] as OverdueItem[] };
    const flowFolders = flowFolderIds(folders, (imports ?? []).filter(i => !i.undone).map(i => i.folderId));
    const byId = new Map(filteredTasks.map(t => [t.id, t]));
    return { ...splitOverdue(list, id => byId.get(id)?.folder_id ?? null, flowFolders), split: true };
  }, [tasks, repeats, occurrences, today, paused, split, folders, imports]);
}

export function DayHistory({ entries, today, day }: { entries: readonly { title: string; record: TuDayRecord }[]; today: string; day: string }) {
  if (day >= today) return null;
  const delayed = entries.filter(({ record }) => !record.deleted_at && record.moved_unit !== null && !(record.percent && record.percent > 0) && !record.late_days);
  const other = entries.filter(entry => !entry.record.deleted_at && !delayed.includes(entry));
  const destination = (r: TuDayRecord) => r.moved_to ? r.moved_unit === 'day' ? shortDay(r.moved_to) : groupTitle(r.moved_unit ?? 'day', r.moved_to) : '날짜 없음';
  return <div className={styles.history}>{other.map(({ title, record }) => <p key={record.task_id}>→ {title}
    {record.percent !== null && (record.percent > 0 || !record.moved_unit) ? ' · ' + record.percent + '%까지 함' : record.moved_unit ? ' → ' + destination(record) : ''}
    {record.late_days ? ' (' + record.late_days + '일 밀린 뒤)' : ''}{record.memo ? ' · ' + record.memo : ''}</p>)}
    {!!delayed.length && <details><summary>이날 미룬 일 {delayed.length}</summary>{delayed.map(({ title, record }) => <p key={record.task_id}>{title} → {destination(record)}</p>)}</details>}
  </div>;
}

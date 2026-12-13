import { baseHead, folderBaseDays } from '../../../../lib/flow/task-unit/compute/base-snap';
import { shortDayWithWeekday } from '../../../../lib/flow/task-unit/compute/workspace';
import { isBaseDay } from '../../../../lib/flow/task-unit/model/event-read';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { DailyTarget } from '../daily/daily-target';
import type { NextFlow } from '../flows/run-model';
import v4 from './TuTodayV4.module.css';

export function todayBaseHints(folders: readonly TuFolder[], tasks: readonly TuTask[], today: string, paused: ReadonlySet<string>) {
  const byFolder = new Map<string, TuTask[]>();
  for (const task of tasks) {
    if (!task.folder_id || !isBaseDay(task) || task.deleted_at || task.parent_id) continue;
    const group = byFolder.get(task.folder_id);
    if (group) group.push(task);
    else byFolder.set(task.folder_id, [task]);
  }
  return folders.flatMap(folder => {
    const rows = byFolder.get(folder.id);
    if (!rows || folder.deleted_at || folder.closed_on || paused.has(folder.id)) return [];
    const head = baseHead(folderBaseDays(rows, folder.id), today);
    return head?.kind === 'next' ? [{ folderId: folder.id, folderTitle: folder.title, head }] : [];
  }).sort((a, b) => a.head.date.localeCompare(b.head.date) || a.folderId.localeCompare(b.folderId)).slice(0, 2);
}

export function FlowHints({ rows, go, bases = [], openFolder }: {
  rows: readonly NextFlow[];
  go: (target: DailyTarget) => void;
  bases?: ReturnType<typeof todayBaseHints>;
  openFolder?: (id: string) => void;
}) {
  const remaining = rows.filter(row => !bases.some(base => base.folderId === row.folderId));
  const hintClass = v4.f3 + ' ' + v4.flowHint;
  const links = remaining.map(row => <button type="button" className={hintClass} key={row.folderId} onClick={() => go(row)}>
    {row.folderTitle} · {row.late ? '밀린 일' : '다음'}: {shortDayWithWeekday(row.day)} {row.title}
  </button>);
  return <div aria-label={bases.length ? '기준 날과 다음 Flow 할 일' : '다음 Flow 할 일'}>
    {bases.map(({ folderId, folderTitle, head }) => <button key={folderId} className={hintClass + ' ' + v4.baseHint} type="button"
      aria-label={head.label + ' · ' + folderTitle + ' 폴더 열기'} data-i3-base-hint={folderId} onClick={() => openFolder?.(folderId)}>
      {head.n === 0 && '오늘이 '}<span>{head.title}</span>{head.n > 0 && ' D-' + head.n}
    </button>)}
    {remaining.length > 3 ? <details><summary>진행 중 {remaining.length}개</summary>{links}</details> : links}
  </div>;
}

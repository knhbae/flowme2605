import { addDays, startOfWeek, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { readLink, rowsById } from '../../../../lib/flow/task-unit/compute/linked-dates';
import { slashDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import { noCheckStored } from '../../../../lib/flow/task-unit/model/event-read';
import { isOpenOngoing } from '../../../../lib/flow/task-unit/model/ongoing-read';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

export function weekPickRows(tasks: readonly TuTask[], folderId: string): TuTask[] {
  const byId = rowsById(tasks);
  return tasks.filter(row => row.folder_id === folderId && !row.deleted_at && !row.delete_batch && !row.parent_id &&
    row.status === 'open' && row.do_unit === 'none' && !row.do_date && !row.repeat_from &&
    !noCheckStored(row) && !isOpenOngoing(row) && readLink(byId, row).kind !== 'linked');
}

export function weekPickPeriod(today: string) {
  const next = weekday(today) === 7;
  const start = addDays(startOfWeek(today), next ? 7 : 0);
  const end = addDays(start, 6);
  return { start, label: (next ? '다음 주 안에 ' : '이번 주 안에 ') + slashDay(start) + '~' + slashDay(end) };
}

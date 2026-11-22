import type { TuAskGroup, TuGroup, TuGroupValues, TuTask } from './types';

export const TU_GROUP_FIELDS = {
  title: ['title'], memo: ['memo'], when: ['do_unit', 'do_date', 'do_time'],
  done: ['status', 'percent', 'done_on'], due: ['due_date'], folder: ['folder_id'],
  order: ['sort_key'], notify: ['notify_off'], parent: ['parent_id', 'sort_key'], extra: ['own_values'],
} as const satisfies { [G in TuGroup]: readonly (keyof TuGroupValues[G])[] };

export const TU_ASK_GROUPS = ['title', 'memo', 'when'] as const;
export const TU_LATER_GROUPS = ['done', 'due', 'folder', 'order', 'notify', 'parent', 'extra'] as const;
export function isAskGroup(group: TuGroup): group is TuAskGroup {
  return group === 'title' || group === 'memo' || group === 'when';
}
export function groupValue<G extends TuGroup>(row: TuTask, group: G): TuGroupValues[G] {
  return Object.fromEntries(TU_GROUP_FIELDS[group].map(key => [key, row[key]])) as TuGroupValues[G];
}

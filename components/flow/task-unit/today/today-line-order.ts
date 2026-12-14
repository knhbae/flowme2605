import type { ReactNode } from 'react';
import { isOpenOngoing } from '../../../../lib/flow/task-unit/model/ongoing-read';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { isMigratedRepeatSource } from '../../../../lib/flow/task-unit/repeat/source';

type Group = Pick<TuPlace, 'parent_id' | 'folder_id'>;

/** Hidden siblings still bound a write. Never filter them out to find a more convenient neighbour. */
function sibling(row: TuTask, place: Group) {
  return !row.deleted_at && row.parent_id === place.parent_id &&
    (place.parent_id !== null || row.folder_id === place.folder_id && !isMigratedRepeatSource(row));
}

/** The rendered list nominates one line. The store can veto it, never substitute a different one.
 * Only an unsaved line uses its draft placement. Equal keys are not a safe merge boundary. */
export function confirmedAbove(store: TuStore, id: string, place: TuPlace, drawn: string | undefined) {
  if (!drawn || drawn === id) return null;
  const row = store.getTask(id);
  if (row && (row.deleted_at || row.status !== 'open' || isOpenOngoing(row) || isMigratedRepeatSource(row))) return null;
  const anchor = row ?? { ...place, id };
  const previous = store.getTask(drawn);
  if (!previous || !sibling(previous, anchor) || previous.sort_key >= anchor.sort_key ||
    previous.status !== 'open' || isOpenOngoing(previous)) return null;
  const between = store.getTasks().some(other => sibling(other, anchor) &&
    compareOrder(previous, other) < 0 && compareOrder(other, anchor) < 0);
  return between ? null : drawn;
}

export function todayLineOrder(store: TuStore, timedAbove: ReadonlyMap<string, string>, folderTag: (id: string | null) => ReactNode) {
  const siblings = (place: Group) => store.getTasks().filter(row => sibling(row, place)).sort(compareOrder);
  function following(id: string, place: TuPlace) {
    const anchor = { id, sort_key: place.sort_key };
    return siblings(place).filter(row => row.id !== id && compareOrder(row, anchor) > 0);
  }
  return { siblings, timedAbove, following, folderTag };
}
export type TodayLineOrder = ReturnType<typeof todayLineOrder>;

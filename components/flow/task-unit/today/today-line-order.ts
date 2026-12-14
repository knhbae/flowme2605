import type { ReactNode } from 'react';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { isMigratedRepeatSource } from '../../../../lib/flow/task-unit/repeat/source';

type Group = Pick<TuPlace, 'parent_id' | 'folder_id'>;

/** One manual order for the whole day, independent of time slots, pinned rows and folds.
 * Children share their parent's ordering across days. Use the store even while the view
 * is frozen: the previous Enter may have just created the next neighbour. */
export function todayLineOrder(store: TuStore, day: string, projected: ReadonlySet<string>, folderTag: (id: string | null) => ReactNode) {
  function siblings(place: Group) {
    return store.getTasks().filter(row => !row.deleted_at && row.parent_id === place.parent_id &&
      (place.parent_id !== null || row.folder_id === place.folder_id && !isMigratedRepeatSource(row))).sort(compareOrder);
  }
  function above(id: string, place: TuPlace) {
    const anchor = { id, sort_key: place.sort_key };
    // A different day's key bounds insertion, but cannot take today's memo or Backspace.
    return siblings(place).findLast(row => row.status === 'open' && row.id !== id && compareOrder(row, anchor) < 0 &&
      (projected.has(row.id) || row.do_unit === 'day' && row.do_date === day || row.parent_id && row.do_unit === 'none'))?.id ?? null;
  }
  function following(id: string, place: TuPlace) {
    const anchor = { id, sort_key: place.sort_key };
    return siblings(place).filter(row => row.id !== id && compareOrder(row, anchor) > 0);
  }
  return { siblings, above, following, folderTag };
}
export type TodayLineOrder = ReturnType<typeof todayLineOrder>;

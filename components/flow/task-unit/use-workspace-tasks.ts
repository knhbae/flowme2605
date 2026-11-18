import { useMemo,useSyncExternalStore } from 'react';
import type { TuStore } from '../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../lib/flow/task-unit/model/types';
export function isMigratedRepeatSource(row:TuTask):boolean {
  const link=row.repeat_from;
  return !!link&&typeof link==='object'&&!Array.isArray(link)&&link.migration_series===row.id;
}
/** The legacy task remains as the anchor for original progress and the migration ledger.
 * Its repeat template supplies the visible occurrences. */
export function useWorkspaceTasks(store:TuStore){
  const rows=useSyncExternalStore(store.subscribe,store.getTasks,store.getTasks);
  return useMemo(()=>rows.some(isMigratedRepeatSource)?rows.filter(row=>!isMigratedRepeatSource(row)):rows,[rows]);
}

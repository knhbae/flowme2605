import type { TuTask } from '../model/types';

/** Migration keeps the source task for its records. Its repeat template owns the visible row. */
export function isMigratedRepeatSource(row:TuTask):boolean {
  const link=row.repeat_from;
  return !!link&&typeof link==='object'&&!Array.isArray(link)&&link.migration_series===row.id;
}

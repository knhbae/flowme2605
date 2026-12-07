/** Rows have their database names. Authenticated RPCs remove owner_id before transport. */
export type TuJson = null | boolean | number | string | TuJson[] | { [key: string]: TuJson };
export type TuJsonObject = { [key: string]: TuJson };
export type TuUnit = 'none' | 'day' | 'week' | 'month' | 'year';
export type TuStatus = 'open' | 'done' | 'skipped';
export type TuGroup = 'title' | 'memo' | 'when' | 'done' | 'due' | 'folder' | 'order' | 'notify' | 'parent' | 'extra';
export type TuAskGroup = 'title' | 'memo' | 'when';
export type TuMark = { s: number; t: number; d: string };
export type TuGroups = Partial<Record<TuGroup, TuMark>>;
export type TuWhen = { do_unit: TuUnit; do_date: string | null; do_time: string | null };

type TimeColumns = { seq: number; created_at: string; updated_at: string };
type SoftDeleted = TimeColumns & { deleted_at: string | null };
type OrderedRow = SoftDeleted & {
  id: string; parent_id: string | null; title: string; sort_key: string; groups: TuGroups;
  ext: TuJsonObject; delete_batch: string | null;
};

export type TuTask = OrderedRow & TuWhen & {
  folder_id: string | null; memo: string | null; status: TuStatus; percent: number;
  done_on: string | null; due_date: string | null; wait_since: string | null; first_date: string | null;
  postpone_count: number; moved_by_hand: boolean; notify_off: boolean;
  repeat_from: TuJson; origin: TuJson; own_values: TuJson;
};
export type TuFolder = OrderedRow & {
  color: string | null; icon: string | null; end_date: string | null; pinned: boolean;
  closed_on: string | null; source: TuJson;
};
export type TuDayRecord = SoftDeleted & {
  task_id: string; day: string; percent: number | null; moved_to: string | null;
  moved_unit: TuUnit | null; late_days: number | null; memo: string | null; do_time: string | null;
  done_subtask_ids: TuJson; source: 'user' | 'migration'; ext: TuJsonObject;
  at_ms: number | null; device_id: string | null;
  /** 기록 종류 v3 (model/goal.ts, 20261124140000): the task's recorded number as of this day (a one-off task carries it
   *  to the end, like percent), a running timer's start, and how a done task ended. Absent or null on older rows. */
  amount?: number | null; started_at?: string | null; done_kind?: import('./goal').TuDoneKind | null;
};
export type TuGroupValues = {
  title: Pick<TuTask, 'title'>; memo: Pick<TuTask, 'memo'>; when: TuWhen;
  done: Pick<TuTask, 'status' | 'percent' | 'done_on'>; due: Pick<TuTask, 'due_date'>;
  folder: Pick<TuTask, 'folder_id'>; order: Pick<TuTask, 'sort_key'>; notify: Pick<TuTask, 'notify_off'>;
  parent: Pick<TuTask, 'parent_id' | 'sort_key'>;
  /** 장소 · 비용 · 준비물 · 걸리는 시간 (model/task-extra.ts), in own_values. */
  extra: Pick<TuTask, 'own_values'>;
};
export type TuConflictValue = TuGroupValues[TuAskGroup];
export type TuOtherValue = { d: string; t: number; v: TuConflictValue };
export type TuConflict = TimeColumns & {
  id: string; entity: 'task' | 'folder'; entity_id: string; grp: TuAskGroup; kept: TuConflictValue;
  other: TuOtherValue[]; ext: TuJsonObject; resolved_at: string | null;
  resolution: 'kept' | 'other' | 'both' | null; resolved_by: string | null;
};
export type TuAccountMode = 'legacy' | 'moved' | 'returned';
export type TuAccountState = TimeColumns & {
  owner_id: string; state: TuAccountMode; epoch: number; purge_floor: number; schema_version: number;
  migration_id: string | null; moved_at: string | null; return_until: string | null; settings: TuJsonObject;
};
export type TuOwned<Row> = Row & { owner_id: string };
export type * from './stage3';
export type TuRows = { tasks: TuTask[]; folders: TuFolder[]; dayRecords: TuDayRecord[];
  repeats?:import('./stage3').TuRepeat[];occurrences?:import('./stage3').TuOccurrence[];
  recordNotes?:import('./stage3').RecordNote[];
  /** 시간 조각 (tu_time_blocks_v1, 20261202110000): sent only once an account has one. */
  timeBlocks?:import('./time-blocks').TuTimeBlock[];
  /** 날짜 미정 일정 보관 (tu_anchor_series_v1, 20261207130000): sent only once an account has one; read level 4. */
  anchorSeries?:import('./anchor-series').TuAnchorSeries[];
  dayMemos?:import('./stage3').TuDayMemo[];preferences?:import('./stage3').TuPreferenceRow[] };

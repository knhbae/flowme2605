import type { ProgramPrivateSpace } from '../../integrated-poc/contract';
import type { ProgramRepeatRule } from '../../integrated-poc/repeat-line';
import type { TextProgressRecord } from '../../integrated-poc/text-workspace';
import type { TuTask, TuFolder, TuDayRecord } from '../model/types';

/** A read-only v11 projection. There is deliberately no owner ID or persistence capability here. */
export type MigrationAccount = { space: ProgramPrivateSpace };
export type Answers = {
  /** Each displayed pair must be answered, including an explicit 'both'. */
  documents?: { pair: [string, string]; keep: 'both' | string }[];
  partialDuplicates?: { pair: [string,string]; keep:'once'|'both' }[];
  pendingFolders?: 'match' | 'keep-without';
  mergeFolders?: { from: string; into: string }[];
};
export type DuplicateQuestion = {
  pair: [string, string]; differentLines: number; progressCounts: [number, number]; taskCounts: [number, number];
};
export type PartialDuplicateQuestion={pair:[string,string];taskCounts:[number,number];overlap:number};
export type Questions = { duplicates: DuplicateQuestion[]; partialDuplicates?:PartialDuplicateQuestion[]; folderLines: number };
export type SourceRef = { doc_id: string; line_index: number; line_id: string; raw: string };
export type Kind = 'date-header' | 'blank' | 'folder-line' | 'folder-name-line' | 'task' | 'empty-task' |
  'subtask' | 'task-memo' | 'field' | 'day-memo' | 'legacy-only' | 'day-record' | 'repeat' | 'link-line' | 'duplicate-document';
export type Destination = 'task' | 'subtask' | 'task-memo' | 'day-memo' | 'day-record' | 'folder' | 'repeat' | 'field' | 'review' | 'none';
export type LedgerRow = SourceRef & { kind: Kind; dest: Destination; dest_id: string | null; dest_field?: string; note?: string };
export type ReviewReason = 'bad-date-header' | 'scope-mismatch' | 'subtask-with-date' | 'bad-property' | 'due-before-date' |
  'no-place-text' | 'continuation-unmatched' | 'repeat-off' | 'link-differs' | 'folder-name-ambiguous' | 'device-leftover' | 'legacy-series-preserved' |
  'legacy-order-preserved' | 'repeat-history-preserved' | 'legacy-settings-preserved' | 'superseded-property' | 'progress-differs' |
  'time-needs-date' | 'long-memo' | 'missing-linked-task' | 'unattached-subcheck' | 'duplicate-folder';
export type Review = SourceRef & { id: string; reason: ReviewReason };
export type PreservedReason='legacy-order-preserved'|'repeat-history-preserved'|'legacy-settings-preserved';
export const isPreservedSetting=(reason:ReviewReason):reason is PreservedReason=>
  reason==='legacy-order-preserved'||reason==='repeat-history-preserved'||reason==='legacy-settings-preserved';
export type ProjectedTask = Pick<TuTask,'id'|'parent_id'|'folder_id'|'title'|'memo'|'status'|'percent'|'done_on'|
  'do_unit'|'do_date'|'do_time'|'due_date'|'wait_since'|'sort_key'|'first_date'|'postpone_count'> &
  { origin: { legacy: { doc_id: string; line_index: number }; step_id?: string } };
export type ProjectedFolder = Pick<TuFolder,'id'|'title'|'parent_id'|'sort_key'|'color'|'icon'>;
export type ProjectedRecord = Pick<TuDayRecord,'task_id'|'day'|'percent'|'memo'|'do_time'|'source'> & {done_subtask_ids: string[] | null};
export type DayMemo = {id: string; day: string | null; folder_id: string | null; text: string};
export type Repeat = {id: string; title: string; rule: ProgramRepeatRule; next_date: string | null;
  occurrences: {day: string; done: true; title_snapshot: string}[]};
export type FlowImport = {id: string; folder_id: string; flow_ref: {legacy: {flowId: string; baseVersionId: string}};
  anchor_date: string | null; items: {step_id: string; task_id: string; date: string | null; done: boolean}[]};
export type SchemaGap = 'migration-ledger' | 'review-items' | 'day-memos' | 'repeats-and-occurrences' | 'flow-imports';
export type MigrationPlan = {
  rulesVersion: 1; ledger: LedgerRow[]; tasks: ProjectedTask[]; folders: ProjectedFolder[]; dayRecords: ProjectedRecord[];
  dayMemos: DayMemo[]; reviews: Review[]; repeats: Repeat[]; imports: FlowImport[]; needsTables: SchemaGap[];
  /** A dropped document keeps all its original records in v11. */
  excludedProgress: TextProgressRecord[];
  retainedRepeatDays: {line_id: string; days: string[]}[];
  folderMerges: {from: string; into: string}[];
  /** A length, representability, or ownership conflict prevents this preview from being used as a migration. */
  blockers: { code: string; sourceId?: string }[];
  counts: { lines: number; tasks: number; subtasks: number; done: number; folders: number; dayRecords: number; dayMemos: number; review: number };
};
export type PlanResult = {status: 'unsupported'; reasons: string[]; source: MigrationAccount} |
  {status: 'questions'; questions: Questions} | {status: 'preview'; questions: Questions; plan: MigrationPlan};
export type Checks = Record<'lines'|'tasks'|'completion'|'progress'|'fields'|'repeatsAndImports'|'characters'|'roundTrip'|'deterministic', boolean>;

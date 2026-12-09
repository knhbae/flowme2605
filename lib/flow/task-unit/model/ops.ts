import type { TuGroupValues, TuUnit, TuWhen } from './types';

export type TuPutRow = {
  title: string; memo?: string | null; parent_id?: string | null; folder_id?: string | null;
  do_unit: TuUnit; do_date?: string | null; do_time?: string | null; due_date?: string | null;
  sort_key: string;
};
type OpHead<K extends string> = { opId: string; kind: K; id: string; at: number };
export type TuPutOp = OpHead<'task.put'> & { row: TuPutRow };
export type TuSetGroup = Exclude<keyof TuGroupValues, 'when'>;
export type TuSetOp = {
  [G in TuSetGroup]: OpHead<'task.set'> & { base: number; group: G; value: TuGroupValues[G] }
}[TuSetGroup];
export type TuMoveOp = OpHead<'task.move'> & {
  base: number; today: string; to: TuWhen; sort_key: string; undoOf?: string;
};
export type TuDeleteOp = OpHead<'task.delete'> & { base: number; deleteBatch: string };
export type TuRestoreOp = OpHead<'task.restore'>;
/** closed_on: 폴더 보관 (묶음 v1.4, mockup M1) — the day the folder was put away, null to open it again. Written only with
 * FLOWME_TU_DATES_WRITE on (server/read-gate.ts carriesV14; SQL tu_folder_stage2 from 20261204100000). */
export type TuFolderPatch = Partial<{title:string;sort_key:string;memo:string|null;color:string|null;icon:string|null;end_date:string|null;pinned:boolean;
  closed_on:string|null}>;
export type TuFolderPutOp = OpHead<'folder.put'> & { row: {title:string;sort_key:string} & TuFolderPatch };
export type TuFolderOp = TuFolderPutOp | (OpHead<'folder.set'> & {base:number;value:TuFolderPatch}) |
  (OpHead<'folder.delete'> & {base:number;withTasks:boolean;deleteBatch:string}) | (OpHead<'folder.restore'> & {deleteBatch?:string});
/**
 * record.put. percent as before (older devices send only this). 기록 종류 v3 (20261124140000, model/goal.ts) adds:
 * - amount: the number as of this day, kept against base (a number typed in);
 * - add: added to the number the task holds when it lands (+1, +10분, a stopped timer), so two devices both count and a
 *   resent op (same opId) counts once; not with amount;
 * - started: a timer starts ({from:null,to:now}) or stops ({from:start,to:null}); written only while the stored start is
 *   still from. A stopped timer's minutes come as add on the day it started (at most TIMER_MAX_MINUTES);
 * - end: 'full' (goal met, or the circle filling it), 'partial' (여기까지), 'open' (완료 풀기). Without it a goal task
 *   ends when the number meets the goal and opens again below it; 진행률 (unit %) follows percent 100 as before.
 * With a goal the server writes percent from the number (at most 100) for the older screens and the folder ring.
 */
export type TuRecordOp = OpHead<'record.put'> & {base:number;day:string;percent:number;undoOf?:string;
  amount?:number;add?:number;started?:{from:string|null;to:string|null};end?:'full'|'partial'|'open'};
/**
 * task.ongoing ('하는 중' 1단계, model/ongoing.ts; SQL tu_task_ongoing_op_v1). today: the device's day (start/resume dates).
 * return carries the picked place (never none) and its sort_key; undo carries undoOf (the device's own task.ongoing).
 */
export type TuOngoingOp = OpHead<'task.ongoing'> & {base:number;today:string} & (
  {action:'start'|'pause'|'resume'} | {action:'return';to:TuWhen;sort_key:string} | {action:'undo';undoOf:string});
/**
 * task.kind (일정 줄 2a, model/event.ts; SQL tu_task_kind_op_v1): 할 일 ↔ 일정. set carries to (and end for a 여러 날 일정);
 * undo carries undoOf (server side only for now: the device undoes with a set back).
 */
export type TuKindOp = OpHead<'task.kind'> & {base:number} & ({action:'set';to:'event'|'task';end?:string} | {action:'undo';undoOf:string});
export type TuResolveOp = OpHead<'conflict.resolve'> & { choose: 'kept' | 'other' | 'both'; otherDevice?: string; copyId?:string };
export type TuReopenOp=OpHead<'conflict.reopen'> & {undoOf:string};
export type TuOp = TuPutOp | TuSetOp | TuMoveOp | TuOngoingOp | TuKindOp | TuDeleteOp | TuRestoreOp | TuFolderOp | TuResolveOp | TuRecordOp | TuReopenOp | import('./stage3').Stage3Op;
export type TuCommand<Op = TuOp> = { cmdId: string; ops: Op[] };
export type TuBatch<Op = TuOp> = {
  schema: 'flowme-tu-batch/1'; epoch: number; deviceId: string; batchId: string; cursor: number;
  commands: TuCommand<Op>[];
};
export const TU_REASONS = ['shape', 'id', 'exists', 'missing', 'parent-missing', 'parent-cycle',
  'folder-missing', 'folder-name', 'date', 'today', 'undo-missing', 'conflict-missing', 'limit', 'idempotency-conflict', 'internal'] as const;
export type TuRejectReason = (typeof TU_REASONS)[number];
export type TuOutcome = 'applied' | 'noop' | 'conflict' | 'kept-other' | 'revived' | 'rejected';
export type TuOpResult = { opId: string; result: TuOutcome; reason?: TuRejectReason | null; conflictId?: string };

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
export type TuFolderPutOp = OpHead<'folder.put'> & { row: { title: string; sort_key: string } };
export type TuResolveOp = OpHead<'conflict.resolve'> & { choose: 'kept' | 'other'; otherDevice?: string };
export type TuOp = TuPutOp | TuSetOp | TuMoveOp | TuDeleteOp | TuRestoreOp | TuFolderPutOp | TuResolveOp;
export type TuCommand<Op = TuOp> = { cmdId: string; ops: Op[] };
export type TuBatch<Op = TuOp> = {
  schema: 'flowme-tu-batch/1'; epoch: number; deviceId: string; batchId: string; cursor: number;
  commands: TuCommand<Op>[];
};
export const TU_REASONS = ['shape', 'id', 'exists', 'missing', 'parent-missing', 'parent-cycle',
  'folder-missing', 'date', 'today', 'undo-missing', 'conflict-missing', 'limit', 'idempotency-conflict', 'internal'] as const;
export type TuRejectReason = (typeof TU_REASONS)[number];
export type TuOutcome = 'applied' | 'noop' | 'conflict' | 'kept-other' | 'revived' | 'rejected';
export type TuOpResult = { opId: string; result: TuOutcome; reason?: TuRejectReason | null; conflictId?: string };

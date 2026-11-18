import type { TuOp, TuPutRow } from './ops';
import type { TuConflict, TuDayRecord, TuFolder, TuTask, TuUnit, TuWhen } from './types';

export type TuPlace = { do_unit: TuUnit; do_date: string | null; folder_id: string | null; parent_id: string | null; sort_key: string };
export type TuJournalEntry = { text: string; caret: number; base: number; at: number; place: TuPlace };
export type TuSaveState = 'saved' | 'saving' | 'offline' | 'failed' | 'conflict';
export type TuSaveStatus = { state: TuSaveState; count: number };
export type TuHeldCommand = {
  cmdId: string; ops: TuOp[]; reason: string; heldAt: number; previousEpoch?: boolean; superseded?: string[];
  /** Original input that exceeded the title limit. Kept locally for copying, with no operation to replay. */
  source?: {journalId:string; text:string};
};
export function activeHeldOps(command: TuHeldCommand): TuOp[] {
  const superseded = command.superseded;
  return superseded ? command.ops.filter(op => !superseded.includes(op.opId)) : command.ops;
}
export type TuConsumedInput = { id: string; entry: TuJournalEntry };
export type TuUnsubscribe = () => void;

/** Commands change the in-memory view immediately and report the local transaction's completion.
 * Reads return stable snapshots between changes (useSyncExternalStore).
 */
export interface TuStore {
  readonly deviceId: string;
  readonly readOnly: boolean;
  getTask(id: string): TuTask | undefined;
  getTasks(): readonly TuTask[];
  getFolders(): readonly TuFolder[];
  getConflicts(): readonly TuConflict[];
  getDayRecords(taskId: string): readonly TuDayRecord[];
  getStatus(): TuSaveStatus;
  /** Commands and original values for the save-status sheet. subscribeStatus covers these changes. */
  getHeld(): readonly TuHeldCommand[];
  retryHeld(cmdId: string): Promise<void>;
  discardHeld(cmdId: string): Promise<void>;
  retrySync(): Promise<void>;
  subscribeTask(id: string, notify: () => void): TuUnsubscribe;
  subscribe(notify: () => void): TuUnsubscribe;
  subscribeStatus(notify: () => void): TuUnsubscribe;
  putTask(id: string, row: TuPutRow): Promise<void>;
  setTitle(id: string, title: string): Promise<void>;
  setMemo(id: string, memo: string | null): Promise<void>;
  setDone(id: string, done: boolean, today: string): Promise<void>;
  setFolder(id: string, folderId: string | null): Promise<void>;
  moveTask(id: string, to: TuWhen, sortKey: string, today: string): Promise<void>;
  deleteTasks(ids: readonly string[]): Promise<void>;
  restoreTasks(ids: readonly string[]): Promise<void>;
  putFolder(id: string, title: string, sortKey: string): Promise<void>;
  resolveConflict(id: string, choose: 'kept' | 'other', otherDevice?: string): Promise<void>;
  /** Split, merge, paste and folder creation share one local transaction, split into wire commands of at most 500 ops. */
  commitOps(ops: readonly TuOp[], consumedInput?: TuConsumedInput): Promise<void>;
  undo(): Promise<void>;
  beginEdit(id: string): void;
  /** The journal key for a memo input is 'memo:' + its task id. */
  noteInput(id: string, entry: TuJournalEntry, composing?: boolean): void;
  endEdit(id: string): void;
}

import type { TuDayMemo,TuDayMemoDraft,TuOccurrence,TuRepeat,TuPreferences,TuSettingsPatch } from './stage3';
import type { TuFolderPatch, TuOp, TuPutRow } from './ops';
import type { TuConflict, TuDayRecord, TuFolder, TuTask, TuUnit, TuWhen } from './types';

export type TuPlace = { do_unit: TuUnit; do_date: string | null; do_time?:string|null; due_date?:string|null; folder_id: string | null; parent_id: string | null; sort_key: string };
/** series-refused (날짜 미정 일정 보관 규칙 10): another device set the 이정표's date first; taskId is that 이정표. */
/** repeat-kept (12/8): the server stopped a repeat this device deleted, for a record another device wrote; taskId is the repeat. */
export type TuSyncNotice = {id:string;kind:'kept-other'|'revived'|'folder-removed'|'series-refused'|'repeat-kept';taskId:string;
  /** series-refused from a save an older build made (it named no series): the date was not saved and is set again by hand. */
  stale?:true;
  /** r5b: series-refused for a delete of a folder or 이정표 a live series points at (it waits for 규칙 먼저 끄기). */
  deleted?:true};
export type TuJournalEntry = { text: string; caret: number; base: number; at: number; place: TuPlace };
export type TuSaveState = 'saved' | 'saving' | 'offline' | 'failed' | 'conflict' | 'memo-draft';
export type TuDayMemoEdit = {id:string;body:string;base:number};
export type CommandReceipt = 'applied' | 'noop' | 'kept-other' | 'rejected' | 'unknown';
/** Results of one date command, after restoring the rows that did not apply. */
export type DateReceipt = { changed: string[]; conflicts: string[]; rejected: string[]; revived?: string[] };
export type DateGuard = {
  rows: readonly TuTask[];
  validate?: () => boolean;
  queued: (cmdId: string) => void;
};
export type TuWaitingNote = { opId: string; target: 'task' | 'repeat'; id: string; day: string; text: string };
export type TuSendState = 'sending' | 'waiting' | 'unknown' | 'sent';
export type TuHeldNoteState = 'sending' | 'waiting' | null;
export type TuSaveStatus = { state: TuSaveState; count: number; unconfirmed?:number; stopped?:'invalid'|'origin-denied'|'signing-config'|'refused';
  /** '하는 중' 1단계: commands holding a 하는 중 change that wait on this device (switch off, or not sent yet). */
  ongoingWaiting?:number };
export type TuHeldCommand = {
  cmdId: string; ops: TuOp[]; reason: string; heldAt: number; previousEpoch?: boolean; superseded?: string[];
  recoveryNote?: string;
  copyBeforeDiscard?: boolean;
  supersededFields?:Record<string,string[]>;
  /** Original input that exceeded the title limit. Kept locally for copying, with no operation to replay. */
  source?: {journalId:string; text:string};
  /** r4 rule 2 (Codex r3 P1-09): refused as a series command (compute/anchor-series-rule seriesRefusal), read when it was refused.
   * r5 rule 3: such a command, or one holding a series op, has no 다시 시도 (heldRetryable), only 버리기. */
  series?: true;
};
/** r5 rule 3 (Codex r4 P0-01, P0-03): a command the server refused for a series (a conflict or the rule) is not sent
 * again; a transient failure never holds a command (the outbox sends the same bytes again, store/sender). */
export const heldRetryable = (command: TuHeldCommand): boolean =>
  command.reason !== 'move-rejected' && !command.series && !command.ops.some(op => op.kind.startsWith('series.') ||
    // 일정 줄 (event-fix 20261215, Codex P0): a 할 일 ↔ 일정 command is never sent again (store/sender drops a refused one).
    op.kind === 'task.kind');
export function activeHeldOps(command: TuHeldCommand): TuOp[] {
  const superseded = command.superseded;
  const ops=superseded ? command.ops.filter(op => !superseded.includes(op.opId)) : command.ops;
  if(!command.supersededFields)return ops;
  return ops.map(op=>{
    const saved=command.supersededFields?.[op.opId];
    if(!saved || op.kind!=='folder.set')return op;
    return {...op,value:Object.fromEntries(Object.entries(op.value).filter(([k])=>!saved.includes(k)))};
  });
}
export type TuConsumedInput = { id: string; entry: TuJournalEntry };
export type TuFolderUndoTarget = {folderId:string;deleteBatch:string};
export type TuCommandUndoTarget = {firstOpId:string};
export type TuUnsubscribe = () => void;

/** Commands change the in-memory view immediately and report the local transaction's completion.
 * Reads return stable snapshots between changes (useSyncExternalStore).
 */
export interface TuStore {
  readonly repeatScope?: import('../repeat/scope-client').RepeatScopeTransport;
  readonly account?: {epoch:number;cursor:number;state:string};
  flush?(): Promise<void>;
  readonly owner: string;
  /** End pending command watches when this account's store closes. */
  readonly closeSignal?: AbortSignal;
  readonly deviceId: string;
  readonly readOnly: boolean;
  readonly durable?: boolean;
  getTask(id: string): TuTask | undefined;
  getTasks(): readonly TuTask[];
  getFolders(): readonly TuFolder[];
  getConflicts(): readonly TuConflict[];
  getDayRecords(taskId: string): readonly TuDayRecord[];
  getRepeats():readonly TuRepeat[];
  getOccurrences():readonly TuOccurrence[];
  getRecordNotes():readonly import('./stage3').RecordNote[];
  /** 시간 조각 rows (deleted ones included). Optional: test doubles and older ports may lack it. */
  getTimeBlocks?():readonly import('./time-blocks').TuTimeBlock[];
  /** 날짜 미정 일정 보관 rows (deleted ones included). Optional like getTimeBlocks. */
  getAnchorSeries?():readonly import('./anchor-series').TuAnchorSeries[];
  /** Server capability for new imports only. Never rewrite assigned batches. */
  readonly seriesWrite?:boolean;
  getDayMemos():readonly TuDayMemo[];
  getSettings():TuPreferences;
  /** 시각 알림 r4 원칙 4 (Codex r3 P1-10): the settings as the server last answered them; a change still on the way is not laid
   * over (getSettings lays it over). Same object until it changes; subscribe covers it. Optional: test doubles may lack it. */
  getConfirmedSettings?():TuPreferences;
  /** r6 (Codex r5 9): the task as the server last answered it (null: the server has none); a change still on its way or
   * refused and kept here is not laid over. Read again on subscribe and subscribeStatus. Optional: test doubles may lack it. */
  getConfirmedTask?(id:string):TuTask|null;
  getHasUnsent(publishFolderId?:string):boolean;
  getDayMemoDrafts():readonly TuDayMemoEdit[];
  editDayMemoDraft(id:string,body:string,base:number):void;
  saveDayMemoDraft(id:string):Promise<void>;
  /** r6 원칙 2 (Codex r5 2): base is the account version the editor showed when it opened (settingsBase then); the store never
   * puts the latest one in its place. */
  updateSettings(value:TuSettingsPatch,base:number):Promise<void>;
  /** 시각 알림 r3 규칙 4 (Codex r2 P1-10): the same change, answered per command: resolves with its command id once it is on
   * this device; getCommandReceipt(id) then says what the server did with that command (a refused one is never overlaid). */
  updateSettingsTracked?(value:TuSettingsPatch,base:number):Promise<string>;
  /** r5 원칙 2 (Codex r4 P1-4): the account version this device holds now. An editor that stays open reads it when it opens
   * and sends it with what it changed (updateSettingsTracked), so a change made elsewhere meanwhile is not written over. */
  settingsBase?():number;
  putDayMemo(id:string,row:TuDayMemoDraft):Promise<void>;
  updateDayMemo(id:string,body:string,expectedBase?:number):Promise<void>;
  deleteDayMemo(id:string):Promise<void>;
  restoreDayMemo(id:string):Promise<void>;
  purgeExpired():Promise<void>;
  getStatus(): TuSaveStatus;
  getSyncNotice(): TuSyncNotice|null;
  /** Commands and original values for the save-status sheet. subscribeStatus covers these changes. */
  getHeld(): readonly TuHeldCommand[];
  /** Whether a held note card already has a queued compare-save awaiting server receipt. subscribeStatus covers changes. */
  heldNoteState?(cmdId: string): TuHeldNoteState;
  /** Recheck the durable card after acquiring its editor lock, even if the other tab's notification is still in flight. */
  readHeldNoteForReview?(cmdId: string): Promise<TuHeldCommand | null>;
  /** 'queued' when this op id is durably in the local queue or held list, 'pending' while its local commit is still in flight. */
  localOpState?(opId: string): 'queued' | 'pending' | null;
  /** Recheck IDs in durable storage before another tab's stale memory can forget a pending marker. */
  readQueuedOpIds?(): Promise<ReadonlySet<string>>;
  /** 저장 믿음 (12/1): where this device's changes to these rows stand on the way to the server. 'sending' while one is
   * being written or waits to go, 'waiting' when it waits because the server cannot be reached (offline, sign-in, a stop),
   * 'unknown' when it went but its reply was lost, 'sent' when none is left (also a store with no server). A rejected one
   * moves to getHeld(). */
  sendState?(ids: readonly string[]): TuSendState;
  /** 저장 믿음 (12/1, Codex r2): true when one of these ops is in a command the server turned down. Screens with their own
   * history (폴더 정리) drop such a step; nothing undoes it. */
  isRejected?(opIds: readonly string[]): boolean;
  /** The rows an undoable command touched (its undo entry): the last one, or the one that starts with firstOpId. */
  commandIds?(target: { firstOpId: string } | 'last'): string[] | null;
  /** Notes (a day's 한 줄) written on this device that wait to go: the save-status sheet shows and copies them. */
  waitingNotes?(): readonly TuWaitingNote[];
  retryHeld(cmdId: string): Promise<void>;
  getSavedNote(target:'task'|'repeat',id:string,day:string):{expected:string|null;text:string};
  resolveHeldNote(cmdId:string,edit:{expected:string|null;text:string;confirmed?:boolean}):Promise<void>;
  /** Automatic rollback may discard only its own command and any edits the date rule added to it. */
  discardHeld(cmdId: string, copiedText?:string, watchedOps?:ReadonlySet<string>): Promise<void>;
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
  setProgress(id:string,percent:number,day:string):Promise<void>;
  putFolder(id: string, title: string, sortKey: string, properties?:Omit<TuFolderPatch,'title'|'sort_key'>): Promise<void>;
  updateFolder(id:string,patch:TuFolderPatch):Promise<void>;
  deleteFolder(id:string,withTasks:boolean,deleteBatch?:string):Promise<void>;
  restoreFolder(id:string):Promise<void>;
  resolveConflict(id: string, choose: 'kept' | 'other' | 'both', otherDevice?: string): Promise<void>;
  /** Split, merge, paste and folder creation share one local transaction, split into wire commands of at most 500 ops. */
  /** replacesHeld (next22 FIX 1d): a refused command this one carries whole; it leaves 저장 못 한 변경 in the same write as
   *  this one enters the queue, so the device never holds both (or neither). */
  commitOps(ops: readonly TuOp[], consumedInput?: TuConsumedInput, options?: { replacesHeld?: string; i3?: DateGuard }): Promise<void>;
  /** Independent wire commands, each with its own inverse, committed in one local transaction. */
  keepLegacyNote(op: TuOp): Promise<void>;
  commitRecordCommands(commands: readonly TuOp[][]): Promise<string[]>;
  getDateReceipt?(cmdId: string): DateReceipt | undefined;
  getCommandReceipt(cmdId: string): CommandReceipt | undefined;
  canUndoCommand(target:TuCommandUndoTarget):boolean;
  /** today-v4 D (11/23): the rows the next plain undo() would touch, for "최근 변경 되돌리기 · 제목". Read only.
   * firstOpId (끝낼 때 한 줄 v2): that command as an undo target, so a later note does not take its place. */
  peekUndo?():{ids:string[];firstOpId?:string;guardedDate?:boolean}|null;
  /** 보상 장치 v1 r3: the most recent local user completion command (not-done → done) committed on this device.
   * Never updated by undo, remote sync, move, delete, restore, or uncheck. Read only. */
  peekLocalCheck?():{opId:string;ids:string[]}|null;
  undo(target?:TuFolderUndoTarget|TuCommandUndoTarget, onQueued?:(cmdId:string)=>void): Promise<void>;
  /** 기록 한곳 (12/8): undoes these commands together, newest first, in one local transaction; throws and changes nothing
   * when one of them can no longer be undone. Optional: test doubles may lack it. */
  undoGroup?(targets: readonly TuCommandUndoTarget[]): Promise<void>;
  beginEdit(id: string): void;
  /** The journal key for a memo input is 'memo:' + its task id. */
  noteInput(id: string, entry: TuJournalEntry, composing?: boolean): void;
  /** Persist the current line locally while keeping its editor and journal available on failure. */
  finishLineEdit?(id: string): Promise<void>;
  endEdit(id: string): void;
}

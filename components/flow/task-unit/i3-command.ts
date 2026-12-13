import { checkCommand } from '../../../lib/flow/task-unit/actions/commands';
import type { TuOp } from '../../../lib/flow/task-unit/model/ops';
import type { DateReceipt, TuStore } from '../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../lib/flow/task-unit/model/types';
import { changedDates } from '../../../lib/flow/task-unit/store/date-guard';
import { snack } from './today/preview-context';

type Notice = { text: string; error?: boolean; undo?: () => void };
type Request = {
  rows: readonly TuTask[];
  ops: TuOp[];
  text: string;
  validate?: () => boolean;
  onPhase?: (phase: 'sending' | 'waiting') => void;
  onSettled?: (success: boolean) => void;
  /** Return true when the open sheet has handled this notice exclusively. */
  notice?: (message: Notice) => boolean;
};
type Feedback = Pick<Request, 'rows' | 'notice' | 'onPhase'> & { text?: string };
const undoMs = 5000;
const failed = '저장하지 못했어요. 다시 시도해 주세요.';
const stale = '바뀐 일이 있어요. 확인하고 다시 골라 주세요.';

function announce(request: Feedback, message: Notice) {
  if (request.notice?.(message)) return;
  snack({text: message.text, duration: message.undo ? undoMs : message.error ? 8000 : 5000,
    ...(message.undo ? { action: { label: '되돌리기', run: message.undo } } : {})});
}

// Status subscriptions outlive the selection bar and the organize sheet. A missing receipt
// (including a 503 or a dropped connection) is never treated as an acknowledgement.
function watch(store: TuStore, cmdId: string, request: Feedback, finish: (result: DateReceipt) => void) {
  let waiting = false;
  const ids = request.rows.map(t => t.id);
  const check = () => {
    const receipt = store.getDateReceipt?.(cmdId);
    const held = store.getHeld().find(q => q.cmdId === cmdId);
    if (receipt || held) {
      stop();
      if (held && !held.previousEpoch) {
        void store.discardHeld(cmdId, undefined, new Set(held.ops.map(op => op.opId))).catch(() => {});
      }
      finish(receipt ?? { changed: [], conflicts: [], rejected: ids });
      return;
    }
    const phase = store.sendState?.(ids);
    const next = phase === 'waiting' || phase === 'unknown';
    if (next !== waiting) {
      waiting = next;
      request.onPhase?.(waiting ? 'waiting' : 'sending');
      if (waiting) announce(request, { text: '연결되면 저장돼요.' });
    }
  };
  const stop = store.subscribeStatus(check);
  check();
  if (store.getStatus().stopped) void store.retrySync().catch(() => {});
}

function resultText(store: TuStore, request: Feedback, receipt: DateReceipt, undo: boolean) {
  const name = (id: string) => request.rows.find(t => t.id === id)?.title || store.getTask(id)?.title || '시간표';
  const names = (ids: string[]) => [...new Set(ids)].map(id => '“' + name(id) + '”').join(', ');
  if (undo && receipt.rejected.length) {
    const unit = names([...request.rows.map(row => row.id), ...receipt.rejected]);
    return {text: '되돌리지 못했어요 · ' + unit + (receipt.changed.length ? ' 일부만 되돌렸어요.' : ''), error: true};
  }
  const parts: string[] = [];
  if (receipt.revived?.length) parts.push('삭제한 일이 서버에서 되살아났어요. 확인해 주세요 · ' + names(receipt.revived));
  if (receipt.conflicts.length) parts.push('다른 기기의 변경을 유지했어요 · ' + names(receipt.conflicts));
  if (receipt.rejected.length) parts.push((undo ? '되돌리지 못했어요 · ' : '저장하지 못해 원래대로 돌렸어요 · ') + names(receipt.rejected));
  if (parts.length) {
    if (receipt.changed.length) parts.unshift(undo ? '일부만 되돌렸어요.' : '일부만 저장했어요.');
    return {text: parts.join(' '), error: true};
  }
  if (!receipt.changed.length) return {text: undo ? '되돌리지 못했어요. 바뀐 일이 없어요.' : '저장된 변경이 없어요.', error: true};
  return {text: undo ? '되돌렸어요.' : request.text ?? '저장했어요.'};
}

export async function undoDates(store: TuStore, firstOpId: string, request: Feedback) {
  let cmdId: string | undefined;
  try {
    await store.undo({firstOpId}, id => { cmdId = id; });
    if (!cmdId) throw new Error('undo-missing');
    watch(store, cmdId, request, receipt => announce(request, resultText(store, request, receipt, true)));
  } catch {
    announce(request, {text: '되돌리지 못했어요. 변경된 일을 확인해 주세요.', error: true});
  }
}

/** Resolves at the local transaction. Only a definitive receipt can offer the one-shot undo. */
export async function submitI3(store: TuStore, request: Request): Promise<boolean> {
  const {rows, ops, validate} = request;
  let cmdId = '';
  try {
    if (!rows.length || !ops.length || store.readOnly || !store.getDateReceipt) throw new Error('date-changed');
    const changed = changedDates(rows, store.getTask);
    if (changed.length) {
      request.onSettled?.(false);
      announce(request, {text: '고른 뒤 바뀐 일 · ' + changed.map(t => t.title).join(', '), error: true});
      return false;
    }
    if (validate?.() === false) throw new Error('date-changed');
    request.onPhase?.('sending');
    await store.commitOps(checkCommand(ops), undefined, {i3: {rows, validate, queued: id => { cmdId = id; }}});
    if (!cmdId) throw new Error('not-queued');
  } catch (e) {
    const text = e instanceof RangeError && e.message === 'date-link-edit'
      ? '기준 날과 연결된 일이 있어요. 해당 줄에서 날짜를 바꿔 주세요.'
      : e instanceof RangeError && e.message === 'linked-too-many'
      ? '연결된 일까지 500건을 넘었어요. 더 적게 골라 주세요.'
      : e instanceof RangeError && e.message.startsWith('한 번에') ? e.message
      : e instanceof Error && e.message === 'date-changed' ? stale : failed;
    request.onSettled?.(false);
    announce(request, {text, error: true});
    return false;
  }
  const firstOpId = ops[0].opId;
  watch(store, cmdId, request, receipt => {
    const message: Notice = resultText(store, request, receipt, false);
    if (receipt.changed.length && store.canUndoCommand({firstOpId})) {
      const expires = Date.now() + undoMs;
      let used = false;
      message.undo = () => {
        if (used || Date.now() >= expires) return;
        used = true;
        void undoDates(store, firstOpId, request);
      };
    }
    request.onSettled?.(!message.error);
    announce(request, message);
  });
  return true;
}

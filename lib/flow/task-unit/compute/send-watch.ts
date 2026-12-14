// 저장 믿음 (12/1 평가): a notice that follows a change waits for the server before it says the change is done.
// FlowMe writes on this device first and sends a moment later, so "12월 2일로 옮겼어요" right after the tap only meant
// "kept on this device". A 400 or a 503 still showed it (codex-eval-r1-a 2절 1, 4절). Now the notice reads the change's
// way to the server: 보내는 중 → done text, or 기기에 보관 / 저장하지 못했어요 with the save-status sheet one tap away.
import type { TuSendState, TuStore, TuSyncNotice } from '../model/store-port';

export type SendWatch = {
  /** The rows the change touched (task, repeat or folder ids). */
  ids: readonly string[];
  /** The change's own first op: a rejection that comes back before the notice is read still counts. */
  firstOpId?: string;
  /** Earliest possible queue position of the watched edit, even before commit. */
  key?: number;
  /** Held commands that were there before: an older failure on the same row is not this change's. */
  heldBefore: ReadonlySet<string>;
};
export type SendPhase = TuSendState | 'failed';
/** While a change is still on its way after this long, the notice says it is kept on this device. */
export const SEND_SLOW_MS = 15_000;

export const SEND_SENDING_TEXT = '보내는 중이에요';
export const SEND_WAITING_TEXT = '기기에 보관했어요. 연결되면 보내요';
export const SEND_UNKNOWN_TEXT = '보냈지만 저장 결과를 확인하지 못했어요';
export const SEND_FAILED_TEXT = '저장하지 못했어요';
export const SAVE_STATUS_LABEL = '저장 상태';

type WatchStore = Pick<TuStore, 'getHeld' | 'sendState'> & Partial<Pick<TuStore, 'getStatus'>> & {
  sendWatchKey?(firstOpId: string): number | undefined;
};

export function startSendWatch(store: WatchStore, ids: readonly string[] | null | undefined, firstOpId?: string): SendWatch | null {
  if (!ids?.length || !store.sendState) return null;
  const key = firstOpId ? store.sendWatchKey?.(firstOpId) : undefined;
  return { ids: [...ids], ...(firstOpId ? { firstOpId } : {}),
    ...(key !== undefined ? { key } : {}),
    heldBefore: new Set(store.getHeld().map(h => h.cmdId)) };
}

export function sendPhase(store: WatchStore, watch: SendWatch | null): SendPhase {
  if (!watch || !store.sendState) return 'sent';
  const ids = new Set(watch.ids);
  const failed = store.getHeld().some(h => {
    if (h.previousEpoch) return false;
    if (watch.firstOpId && h.ops.some(op => op.opId === watch.firstOpId)) return true;
    if (watch.heldBefore.has(h.cmdId) || !h.ops.some(op => ids.has(op.id))) return false;
    // A repaired command keeps its queue position. Only an earlier move's
    // late refusal can be ignored, even if another undo is still available.
    const move = h.reason === 'move-rejected' || h.ops.some(op => op.kind === 'task.move');
    return !(move && watch.key !== undefined && 'key' in h && typeof h.key === 'number' && h.key < watch.key);
  });
  if (failed) return 'failed';
  const phase = store.sendState(watch.ids);
  // No automatic replay after an HTTP refusal. Do not promise "연결되면 보내요".
  return (phase === 'waiting' || phase === 'unknown') && store.getStatus?.().stopped === 'refused' ? 'failed' : phase;
}

/** A change still sending after SEND_SLOW_MS reads as kept on this device. */
export function shownSendPhase(phase: SendPhase, slow: boolean): SendPhase {
  return phase === 'sending' && slow ? 'waiting' : phase;
}

/**
 * 12/8 (반복 P2 QA): the server held a 할 일 지우기 for what another place wrote that this device had not read (kept-other)
 * and the task came back, while the notice said '지웠습니다.'. Once the server has the delete, the notice says it was kept.
 */
export const DELETE_KEPT_TEXT = '다른 곳에서 쓴 기록이 있어 남겨 뒀어요';
/** True when the server kept one of these task.delete ops: the sync notice store/sender sets from its kept-other answer. */
export function deleteKept(notice: TuSyncNotice | null | undefined, deleteOpIds: readonly string[] | undefined): boolean {
  return !!notice && notice.kind === 'kept-other' && !!deleteOpIds?.includes(notice.id);
}

/** The notice's main line for a phase: the change's own text once the server has it. */
export function sendNoticeText(phase: SendPhase, done: string, pending?: string): string {
  if (phase === 'sending') return pending ?? SEND_SENDING_TEXT;
  if (phase === 'waiting') return SEND_WAITING_TEXT;
  if (phase === 'unknown') return SEND_UNKNOWN_TEXT;
  if (phase === 'failed') return SEND_FAILED_TEXT;
  return done;
}

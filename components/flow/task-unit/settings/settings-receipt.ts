// 시각 알림 r3 규칙 4 (Codex r2 P1-10): a settings save waits for the server's answer to that one command (its own receipt,
// store/sender.ts acknowledge), never for the queue as a whole. Kept apart from AlarmSettings.tsx so it can be tested alone.
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

/** 'refused': the server turned this command down (it is held, never laid over the screen); 'unknown': its reply was lost,
 * no answer came in time while the server could be reached, or the screen closed first. */
export type Settled = 'sent' | 'refused' | 'unknown';
type ReceiptStore = Pick<TuStore, 'getCommandReceipt' | 'subscribe' | 'subscribeStatus'> & Partial<Pick<TuStore, 'sendState'>>;

/** r4 원칙 4 (Codex r3 P1-10): resolves only with the server's answer. While the change waits on this device (offline,
 * sign-in) it keeps listening and no clock runs, so a refusal that comes once the device is back still reaches the screen;
 * the clock starts again once it can go. signal: the screen closed (stop listening). */
export function settleCommand(store: ReceiptStore, cmdId: string, timeoutMs = 20_000, signal?: AbortSignal): Promise<Settled> {
  return new Promise(resolve => {
    let done = false, timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (out: Settled) => {
      if (done) return;
      done = true; clearTimeout(timer); stopA(); stopB(); signal?.removeEventListener('abort', closed); resolve(out);
    };
    const closed = () => finish('unknown');
    const check = () => {
      if (done) return;
      const receipt = store.getCommandReceipt(cmdId);
      const out: Settled | null = receipt === 'applied' || receipt === 'noop' ? 'sent'
        : receipt === 'rejected' || receipt === 'kept-other' ? 'refused'
        : receipt === 'unknown' ? 'unknown' : null;
      if (out) return finish(out);
      if (store.sendState?.(['account']) === 'waiting') { clearTimeout(timer); timer = undefined; }
      else timer ??= setTimeout(() => finish('unknown'), timeoutMs);
    };
    const stopA = store.subscribe(check), stopB = store.subscribeStatus(check);
    signal?.addEventListener('abort', closed);
    if (signal?.aborted) finish('unknown'); else check();
  });
}

// 시각 알림 r3 규칙 4 (Codex r2 P1-10): a settings save waits for the server's answer to that one command (its own receipt,
// store/sender.ts acknowledge), never for the queue as a whole. Kept apart from AlarmSettings.tsx so it can be tested alone.
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

/** 'refused': the server turned this command down (it is held, never laid over the screen); 'waiting': it waits on this
 * device (offline, sign-in); 'unknown': its reply was lost or no answer came in time. */
export type Settled = 'sent' | 'refused' | 'waiting' | 'unknown';
type ReceiptStore = Pick<TuStore, 'getCommandReceipt' | 'subscribe' | 'subscribeStatus'> & Partial<Pick<TuStore, 'sendState'>>;

export function settleCommand(store: ReceiptStore, cmdId: string, timeoutMs = 20_000): Promise<Settled> {
  return new Promise(resolve => {
    let done = false;
    const check = () => {
      if (done) return;
      const receipt = store.getCommandReceipt(cmdId);
      const out: Settled | null = receipt === 'applied' || receipt === 'noop' ? 'sent'
        : receipt === 'rejected' || receipt === 'kept-other' ? 'refused'
        : receipt === 'unknown' ? 'unknown'
        : store.sendState?.(['account']) === 'waiting' ? 'waiting' : null;
      if (out) finish(out);
    };
    const finish = (out: Settled) => { done = true; clearTimeout(timer); stopA(); stopB(); resolve(out); };
    const timer = setTimeout(() => finish('unknown'), timeoutMs);
    const stopA = store.subscribe(check), stopB = store.subscribeStatus(check);
    check();
  });
}

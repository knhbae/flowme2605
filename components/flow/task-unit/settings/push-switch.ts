// The device switch itself (turn on, turn off). Only 알림 settings (lazy) uses it, so the first load carries just
// push-client's check and sign-out parts (시각 알림 1단계, 12/7: moved out of push-client.ts unchanged).
import { currentSubscription, noteDevice, PUSH_SCOPE, pushSupported, subscriptionJson, type PushCall } from './push-client';

export const PUSH_WORKER = '/alpha/sw.js';
export const WORKER_WAIT_MS = 10_000;

export function keyBytes(base64url: string): Uint8Array {
  const s = base64url.replace(/-/g, '+').replace(/_/g, '/'), raw = atob(s + '='.repeat((4 - s.length % 4) % 4));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

/**
 * Waits until the registration this page made has an active worker. navigator.serviceWorker.ready cannot be used: it
 * waits for a registration whose scope covers the page, and /alpha is outside the /alpha/ scope (Codex QA a0011803 P1-1).
 */
export function waitActive(reg: ServiceWorkerRegistration, timeoutMs = WORKER_WAIT_MS): Promise<void> {
  if (reg.active) return Promise.resolve();
  const worker = reg.installing ?? reg.waiting;
  if (!worker) return Promise.reject(new Error('worker-missing'));
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => { clearTimeout(timer); worker.removeEventListener('statechange', check); fn(); };
    const check = () => {
      if (worker.state === 'activated' || reg.active) done(resolve);
      else if (worker.state === 'redundant') done(() => reject(new Error('worker-redundant')));
    };
    const timer = setTimeout(() => done(() => reject(new Error('worker-timeout'))), timeoutMs);
    worker.addEventListener('statechange', check);
    check();
  });
}

/** timed: the server also sends this device 시각 있는 할 일 (a device switched on here says yes to both, with set.timed).
 * live: the new schedule is switched on (otherwise 시작 전 알림 is 준비 중). */
export type TurnOnResult = { ok: true; timed: boolean; live: boolean } | { ok: false; reason: 'unsupported' | 'denied' | 'no-key' | 'server' | 'worker' };
/**
 * Switch on: register the worker, wait for it, ask permission, subscribe, save the subscription on the server.
 * A subscription left on this browser (another account, or an earlier switch) is dropped first, so each account that
 * turns the switch on gets its own endpoint; the old endpoint answers 404/410 and the server forgets it.
 */
export async function turnOn(call: PushCall, publicKey: string | null, signal: AbortSignal, owner?: string): Promise<TurnOnResult> {
  if (!pushSupported()) return { ok: false, reason: 'unsupported' };
  if (!publicKey) return { ok: false, reason: 'no-key' };
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, reason: 'denied' };
  let reg: ServiceWorkerRegistration;
  try { reg = await navigator.serviceWorker.register(PUSH_WORKER, { scope: PUSH_SCOPE }); await waitActive(reg); }
  catch { return { ok: false, reason: 'worker' }; }
  const old = await reg.pushManager.getSubscription();
  await old?.unsubscribe().catch(() => false);
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  const reply = await call({ kind: 'set', timed: true, subscription: subscriptionJson(sub) }, signal);
  if (reply.ok) {
    const timed = reply.value.timedDevice === true, live = reply.value.live === true;
    noteDevice(owner, true, timed, live);
    return { ok: true, timed, live };
  }
  await sub.unsubscribe().catch(() => false);
  return { ok: false, reason: 'server' };
}
/**
 * Switch off: remove the server copy first, then unsubscribe this browser. The worker stays (it only shows pushes).
 * 시각 알림 1단계: with no subscription on this browser, this device is already off; nothing is asked of the server (the
 * old endpoint-less remove deleted every device of the account). r2 (Codex P1-9): a browser that cannot say whether it has
 * a subscription has not been switched off; false, and this device's note stays. r5 원칙 5 (Codex r4 P1-11): off only when
 * the server answers on:false for this subscription and the browser's unsubscribe() succeeds; anything else is false
 * (끄지 못했어요, 다시 시도), and the note stays.
 */
export async function turnOff(call: PushCall, signal: AbortSignal, owner?: string): Promise<boolean> {
  let sub: PushSubscription | null;
  try { sub = await currentSubscription(); } catch { return false; }
  if (sub) {
    let subscription;
    try { subscription = subscriptionJson(sub); } catch { return false; }
    const reply = await call({ kind: 'remove', subscription }, signal);
    if (!reply.ok || reply.value.on !== false) return false;
    if (await sub.unsubscribe().catch(() => false) !== true) return false;
  }
  noteDevice(owner, false);
  return true;
}

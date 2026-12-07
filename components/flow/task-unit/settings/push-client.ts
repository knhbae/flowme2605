// Browser side of the morning summary switch (step 1). Nothing here runs until the person turns the switch on:
// no service worker is registered for anyone who never does.
import type { PushReply, PushRequest } from '../../../../lib/flow/task-unit/server/push-handler';

export type PushCall = (body: PushRequest, signal: AbortSignal) => Promise<PushReply>;
export const PUSH_WORKER = '/alpha/sw.js';
export const PUSH_SCOPE = '/alpha/';
export const WORKER_WAIT_MS = 10_000;

/**
 * 시각 알림 1단계: this browser's note of its own state for the account ('timed': it takes 시각 알림 too, 'morning': only the
 * summary), written whenever the server answers about this device, so 자세히 can say "기기 알림이 꺼져 있어요" without a
 * request (alarm-device.ts reads it). The key is the account's 'notifications' key, so deleting the account clears it.
 */
export const deviceNoteKey = (owner: string) => 'flowme:tu:notifications:' + owner + ':device';
export function noteDevice(owner: string | undefined, on: boolean, timed = false) {
  if (!owner) return;
  try { if (on) localStorage.setItem(deviceNoteKey(owner), timed ? 'timed' : 'morning'); else localStorage.removeItem(deviceNoteKey(owner)); } catch { /* private mode */ }
}

type Env = { navigator: Navigator; Notification?: typeof Notification; PushManager?: unknown; isSecureContext: boolean };
const env = (): Env => globalThis as unknown as Env;

/** Can this browser take web push at all (and is the page a secure context)? */
export function pushSupported(e: Env = env()): boolean {
  return !!e.isSecureContext && 'serviceWorker' in e.navigator && !!e.PushManager && !!e.Notification;
}
export function keyBytes(base64url: string): Uint8Array {
  const s = base64url.replace(/-/g, '+').replace(/_/g, '/'), raw = atob(s + '='.repeat((4 - s.length % 4) % 4));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
const b64url = (buf: ArrayBuffer | null) => {
  if (!buf) return '';
  let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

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

/** The subscription already on this browser, if a worker for /alpha/ was registered before. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration(PUSH_SCOPE);
  return reg ? reg.pushManager.getSubscription() : null;
}
/** timed: the server also sends this device 시각 있는 할 일 (a device switched on here says yes to both). */
export type TurnOnResult = { ok: true; timed: boolean } | { ok: false; reason: 'unsupported' | 'denied' | 'no-key' | 'server' | 'worker' };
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
  const reply = await call({ kind: 'set', subscription: { endpoint: sub.endpoint, p256dh: b64url(sub.getKey('p256dh')), auth: b64url(sub.getKey('auth')) } }, signal);
  if (reply.ok) { const timed = reply.value.timedDevice === true; noteDevice(owner, true, timed); return { ok: true, timed }; }
  await sub.unsubscribe().catch(() => false);
  return { ok: false, reason: 'server' };
}
/**
 * Switch off: remove the server copy first, then unsubscribe this browser. The worker stays (it only shows pushes).
 * 시각 알림 1단계: with no subscription on this browser, this device is already off; nothing is asked of the server (the
 * old endpoint-less remove deleted every device of the account).
 */
export async function turnOff(call: PushCall, signal: AbortSignal, owner?: string): Promise<boolean> {
  const sub = await currentSubscription().catch(() => null);
  if (sub) {
    const reply = await call({ kind: 'remove', endpoint: sub.endpoint }, signal);
    if (!reply.ok) return false;
    await sub.unsubscribe().catch(() => false);
  }
  noteDevice(owner, false);
  return true;
}
/**
 * Opening the new screen: a subscription on this browser that the server does not hold for this account (it was another
 * account's, or it was removed elsewhere) is dropped here, so this browser never shows someone else's summary.
 * Only a clear "not on" answer drops it; a failed check leaves it for next time.
 */
export async function reconcileDevice(call: PushCall, signal: AbortSignal, owner?: string): Promise<'kept' | 'dropped' | 'none'> {
  const sub = await currentSubscription().catch(() => null);
  if (!sub) { noteDevice(owner, false); return 'none'; }
  const reply = await call({ kind: 'state', endpoint: sub.endpoint }, signal);
  if (signal.aborted || !reply.ok) return 'kept';
  noteDevice(owner, reply.value.on, reply.value.timedDevice === true);
  if (reply.value.on) return 'kept';
  await sub.unsubscribe().catch(() => false);
  return 'dropped';
}
/**
 * Signing out: this browser stops receiving the account's summary. The server copy is removed while the session still
 * works (best effort, a few seconds at most); the browser subscription is dropped either way, so a later push to it
 * fails and the server forgets it. Does nothing when this browser never subscribed.
 */
export async function forgetDevice(call: PushCall, timeoutMs = 4000, owner?: string): Promise<void> {
  noteDevice(owner, false);
  const sub = await currentSubscription().catch(() => null);
  if (!sub) return;
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  try { await call({ kind: 'remove', endpoint: sub.endpoint }, controller.signal); } catch { /* the endpoint dies below */ }
  finally { clearTimeout(timer); }
  await sub.unsubscribe().catch(() => false);
}

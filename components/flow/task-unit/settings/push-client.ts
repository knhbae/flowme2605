// Browser side of the morning summary switch (step 1). Nothing here runs until the person turns the switch on:
// no service worker is registered for anyone who never does.
import type { PushReply, PushRequest } from '../../../../lib/flow/task-unit/server/push-handler';

export type PushCall = (body: PushRequest, signal: AbortSignal) => Promise<PushReply>;
export const PUSH_WORKER = '/alpha/sw.js';
export const PUSH_SCOPE = '/alpha/';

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
/** The subscription already on this browser, if a worker for /alpha/ was registered before. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration(PUSH_SCOPE);
  return reg ? reg.pushManager.getSubscription() : null;
}
export type TurnOnResult = { ok: true } | { ok: false; reason: 'unsupported' | 'denied' | 'no-key' | 'server' };
/** Switch on: register the worker, ask permission, subscribe, save the subscription on the server. */
export async function turnOn(call: PushCall, publicKey: string | null, signal: AbortSignal): Promise<TurnOnResult> {
  if (!pushSupported()) return { ok: false, reason: 'unsupported' };
  if (!publicKey) return { ok: false, reason: 'no-key' };
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, reason: 'denied' };
  const reg = await navigator.serviceWorker.register(PUSH_WORKER, { scope: PUSH_SCOPE });
  await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  const reply = await call({ kind: 'set', subscription: { endpoint: sub.endpoint, p256dh: b64url(sub.getKey('p256dh')), auth: b64url(sub.getKey('auth')) } }, signal);
  return reply.ok ? { ok: true } : { ok: false, reason: 'server' };
}
/** Switch off: remove the server copy first, then unsubscribe this browser. The worker stays (it only shows pushes). */
export async function turnOff(call: PushCall, signal: AbortSignal): Promise<boolean> {
  const sub = await currentSubscription().catch(() => null);
  const reply = await call(sub ? { kind: 'remove', endpoint: sub.endpoint } : { kind: 'remove' }, signal);
  if (!reply.ok) return false;
  await sub?.unsubscribe().catch(() => false);
  return true;
}

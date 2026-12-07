// Browser side of the morning summary switch (step 1). Nothing here runs until the person turns the switch on:
// no service worker is registered for anyone who never does. The switch itself (turnOn/turnOff) is in push-switch.ts,
// which only the lazy 알림 settings load; this file keeps what the first load needs (the check and sign-out).
import type { PushReply, PushRequest, PushSubscriptionJson } from '../../../../lib/flow/task-unit/server/push-handler';

export type PushCall = (body: PushRequest, signal: AbortSignal) => Promise<PushReply>;
export const PUSH_SCOPE = '/alpha/';

const b64url = (buf: ArrayBuffer | null) => {
  if (!buf) return '';
  let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
/** This browser's subscription as the server keeps it. r4 원칙 7: switching off sends it whole, so the server deletes only
 * this copy (endpoint and keys), never the same endpoint's renewed keys. */
export const subscriptionJson = (sub: PushSubscription): PushSubscriptionJson =>
  ({ endpoint: sub.endpoint, p256dh: b64url(sub.getKey('p256dh')), auth: b64url(sub.getKey('auth')) });

/**
 * 시각 알림 1단계: this browser's note of its own state for the account ('timed': it takes 시각 알림 too, 'morning': only the
 * summary), written whenever the server answers about this device, so 자세히 can say "기기 알림이 꺼져 있어요" without a
 * request (alarm-device.ts reads it). The key is the account's 'notifications' key, so deleting the account clears it.
 * r2 (Codex P1-8): ':soon' when the server said the new schedule is not switched on yet (시작 전 알림 준비 중).
 */
export const deviceNoteKey = (owner: string) => 'flowme:tu:notifications:' + owner + ':device';
export function noteDevice(owner: string | undefined, on: boolean, timed = false, live = false) {
  if (!owner) return;
  try {
    if (on) localStorage.setItem(deviceNoteKey(owner), (timed ? 'timed' : 'morning') + (live ? '' : ':soon'));
    else localStorage.removeItem(deviceNoteKey(owner));
  } catch { /* private mode */ }
}

type Env = { navigator: Navigator; Notification?: typeof Notification; PushManager?: unknown; isSecureContext: boolean };
const env = (): Env => globalThis as unknown as Env;

/** Can this browser take web push at all (and is the page a secure context)? */
export function pushSupported(e: Env = env()): boolean {
  return !!e.isSecureContext && 'serviceWorker' in e.navigator && !!e.PushManager && !!e.Notification;
}

/** The subscription already on this browser, if a worker for /alpha/ was registered before. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration(PUSH_SCOPE);
  return reg ? reg.pushManager.getSubscription() : null;
}
/**
 * Opening the new screen: a subscription on this browser that the server does not hold for this account (it was another
 * account's, or it was removed elsewhere) is dropped here, so this browser never shows someone else's summary.
 * Only a clear "not on" answer drops it; a failed check leaves it (and this device's note) for next time. r2 (Codex P1-9):
 * a browser that cannot say whether it has a subscription is a failed check too, not "none".
 */
export async function reconcileDevice(call: PushCall, signal: AbortSignal, owner?: string): Promise<'kept' | 'dropped' | 'none'> {
  let sub: PushSubscription | null;
  try { sub = await currentSubscription(); } catch { return 'kept'; }
  if (!sub) { noteDevice(owner, false); return 'none'; }
  const reply = await call({ kind: 'state', endpoint: sub.endpoint }, signal);
  if (signal.aborted || !reply.ok) return 'kept';
  noteDevice(owner, reply.value.on, reply.value.timedDevice === true, reply.value.live === true);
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
  try { await call({ kind: 'remove', subscription: subscriptionJson(sub) }, controller.signal); } catch { /* the endpoint dies below */ }
  finally { clearTimeout(timer); }
  await sub.unsubscribe().catch(() => false);
}

// 시각 알림 1단계 (12/7): this device's alarm state for 알림 settings and 자세히. Lazy (only AlarmSettings and TaskDetail
// import it), so the first load carries only push-client's check and sign-out.
import type { PushReply } from '../../../../lib/flow/task-unit/server/push-handler';
import { currentSubscription, deviceNoteKey, noteDevice, pushSupported, type PushCall } from './push-client';

/** 'soon' (r2, Codex P1-8): this device is on, but the server's new schedule is not switched on yet (시작 전 알림 준비 중). */
export type DeviceNote = 'on' | 'off' | 'timed-off' | 'soon';
/** What 자세히 says about this device, from the note the last server answer left for this account (no request). */
export function readDeviceNote(owner: string): DeviceNote {
  try {
    if (!owner || !pushSupported() || Notification.permission !== 'granted') return 'off';
    const note = localStorage.getItem(deviceNoteKey(owner));
    return note === 'timed' ? 'on' : note === 'morning' ? 'timed-off' : note?.endsWith(':soon') ? 'soon' : 'off';
  } catch { return 'off'; }
}
/** What the server holds for this device: on, its 시각 알림 consent, the key needed to switch it on, and whether the new
 * schedule is on (live). r2 (Codex P1-9): a browser that cannot say whether it has a subscription is an error, not "off". */
export async function deviceState(call: PushCall, signal: AbortSignal, owner: string): Promise<{ on: boolean; timed: boolean; publicKey: string | null; live: boolean }> {
  const sub = await currentSubscription();
  const reply = await call(sub ? { kind: 'state', endpoint: sub.endpoint } : { kind: 'state' }, signal);
  if (!reply.ok) throw new Error(reply.reason);
  const on = !!sub && reply.value.on, timed = on && reply.value.timedDevice === true, live = reply.value.live === true;
  if (!signal.aborted) noteDevice(owner, on, timed, live);
  return { on, timed, publicKey: reply.value.publicKey, live };
}
/** A device that took only the morning summary also takes 시각 있는 할 일 from now on (its owner said yes here). */
export async function enableTimed(call: PushCall, signal: AbortSignal, owner: string): Promise<boolean> {
  const sub = await currentSubscription();
  if (!sub) return false;
  const reply = await call({ kind: 'enable-timed', endpoint: sub.endpoint }, signal);
  if (!reply.ok || !reply.value.on) return false;
  noteDevice(owner, true, reply.value.timedDevice === true, reply.value.live === true);
  return reply.value.timedDevice === true;
}
/** The test goes to this device only; one request id per tap (a repeated delivery shows once). */
export async function sendTest(call: PushCall, signal: AbortSignal, requestId: string): Promise<PushReply> {
  const sub = await currentSubscription().catch(() => null);
  if (!sub) return { ok: false, reason: 'no-subscription' };
  return call({ kind: 'test', endpoint: sub.endpoint, requestId }, signal);
}
/** Where the device stands for the help line under the switch. */
export type DeviceKind = 'ios-browser' | 'phone' | 'pc';
export function deviceKind(): DeviceKind {
  if (typeof navigator === 'undefined') return 'pc';
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const standalone = (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) || (navigator as { standalone?: boolean }).standalone === true;
  if (ios && !standalone) return 'ios-browser';
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 'phone' : 'pc';
}

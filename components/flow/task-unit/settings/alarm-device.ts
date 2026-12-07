// 시각 알림 1단계 (12/7): this device's alarm state for 알림 settings and 자세히. Lazy (only AlarmSettings and TaskDetail
// import it), so the first load carries only push-client's switch-off and check.
import type { PushReply } from '../../../../lib/flow/task-unit/server/push-handler';
import { alarmScope } from '../../../../lib/flow/task-unit/compute/alarm-scope';
import { currentSubscription, DEVICE_NOTE, noteDevice, pushSupported, type PushCall } from './push-client';

export type DeviceNote = 'on' | 'off' | 'timed-off';
/** What 자세히 says about this device, from the note the last server answer left (no request). */
export function readDeviceNote(owner: string): DeviceNote {
  try {
    if (!pushSupported() || Notification.permission !== 'granted') return 'off';
    const note = JSON.parse(localStorage.getItem(DEVICE_NOTE) ?? 'null') as { scope?: string; timed?: boolean } | null;
    return note?.scope !== alarmScope(owner) ? 'off' : note.timed ? 'on' : 'timed-off';
  } catch { return 'off'; }
}
/** What the server holds for this device: on, its 시각 알림 consent, and the key needed to switch it on. */
export async function deviceState(call: PushCall, signal: AbortSignal, owner: string): Promise<{ on: boolean; timed: boolean; publicKey: string | null }> {
  const sub = await currentSubscription().catch(() => null);
  const reply = await call(sub ? { kind: 'state', endpoint: sub.endpoint } : { kind: 'state' }, signal);
  if (!reply.ok) throw new Error(reply.reason);
  const on = !!sub && reply.value.on, timed = on && reply.value.timedDevice === true;
  if (!signal.aborted) noteDevice(owner, on, timed);
  return { on, timed, publicKey: reply.value.publicKey };
}
/** A device that took only the morning summary also takes 시각 있는 할 일 from now on (its owner said yes here). */
export async function enableTimed(call: PushCall, signal: AbortSignal, owner: string): Promise<boolean> {
  const sub = await currentSubscription().catch(() => null);
  if (!sub) return false;
  const reply = await call({ kind: 'enable-timed', endpoint: sub.endpoint }, signal);
  if (!reply.ok || !reply.value.on) return false;
  noteDevice(owner, true, reply.value.timedDevice === true);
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

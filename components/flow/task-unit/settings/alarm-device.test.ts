// 시각 알림 1단계 r2 (Codex P1-8, P1-9): this device's note and switch with a browser that fails or a server not switched on.
import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { PushReply, PushRequest } from '../../../../lib/flow/task-unit/server/push-handler';
import { deviceNoteKey, forgetDevice, reconcileDevice } from './push-client';
import { turnOff } from './push-switch';
import { deviceState, readDeviceNote } from './alarm-device';

const owner = '00000000-0000-4000-8000-0000000000a1';
const keys = ['navigator', 'localStorage', 'isSecureContext', 'PushManager', 'Notification'] as const;
let saved: Record<string, PropertyDescriptor | undefined> = {};
let store: Map<string, string>;
let getRegistration: () => Promise<unknown>;
const unsubscribed: string[] = [];
const subscription = (endpoint: string) => ({ endpoint, unsubscribe: async () => { unsubscribed.push(endpoint); return true; } });
const set = (key: string, value: unknown) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });

beforeEach(() => {
  saved = Object.fromEntries(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  store = new Map();
  unsubscribed.length = 0;
  getRegistration = async () => null;
  set('navigator', { serviceWorker: { getRegistration: () => getRegistration() } });
  set('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
  set('isSecureContext', true);
  set('PushManager', function PushManager() {});
  set('Notification', { permission: 'granted' });
});
afterEach(() => {
  for (const k of keys) { const d = saved[k]; if (d) Object.defineProperty(globalThis, k, d); else delete (globalThis as Record<string, unknown>)[k]; }
});
const withSub = (endpoint: string) => { getRegistration = async () => ({ pushManager: { getSubscription: async () => subscription(endpoint) } }); };
const server = (value: Extract<PushReply, { ok: true }>['value']) => {
  const calls: PushRequest[] = [];
  return { calls, call: async (body: PushRequest) => { calls.push(body); return { ok: true, value } as PushReply; } };
};

test('P1-9: a browser that cannot say whether it has a subscription is a failed check, not "off"', async () => {
  store.set(deviceNoteKey(owner), 'timed');
  getRegistration = async () => { throw new Error('InvalidStateError'); };
  const s = server({ on: false, publicKey: 'k' });
  assert.equal(await reconcileDevice(s.call, new AbortController().signal, owner), 'kept');
  assert.equal(await turnOff(s.call, new AbortController().signal, owner), false, 'the switch did not turn off');
  await assert.rejects(deviceState(s.call, new AbortController().signal, owner), /InvalidStateError/, '설정 shows an error, not 꺼짐');
  assert.deepEqual(s.calls, [], 'nothing was asked of the server');
  assert.equal(store.get(deviceNoteKey(owner)), 'timed', "this device's note stays");
  assert.equal(readDeviceNote(owner), 'on');
});

test('P1-8: a device on while the new schedule is not switched on reads 준비 중; once live it reads on', async () => {
  withSub('https://push.example/a');
  const soon = server({ on: true, publicKey: 'k', timedDevice: true, live: false });
  assert.deepEqual(await deviceState(soon.call, new AbortController().signal, owner), { on: true, timed: true, publicKey: 'k', live: false });
  assert.equal(store.get(deviceNoteKey(owner)), 'timed:soon');
  assert.equal(readDeviceNote(owner), 'soon');
  const live = server({ on: true, publicKey: 'k', timedDevice: true, live: true });
  assert.equal(await reconcileDevice(live.call, new AbortController().signal, owner), 'kept');
  assert.equal(readDeviceNote(owner), 'on');
  // An older server (no live key) is read as not switched on: never a promise of a time it may not keep.
  const old = server({ on: true, publicKey: 'k', timedDevice: true });
  await deviceState(old.call, new AbortController().signal, owner);
  assert.equal(readDeviceNote(owner), 'soon');
});

test('r4 원칙 7: switching off and signing out send this browser\'s whole subscription, encoded like set', async () => {
  const key = (n: number) => new Uint8Array(n).fill(0xfb).buffer;
  getRegistration = async () => ({ pushManager: { getSubscription: async () => ({ ...subscription('https://push.example/a'), getKey: (k: string) => key(k === 'auth' ? 16 : 65) }) } });
  const s = server({ on: false, publicKey: 'k', live: true });
  assert.equal(await turnOff(s.call, new AbortController().signal, owner), true);
  await forgetDevice(s.call, 1000, owner);
  const want = { endpoint: 'https://push.example/a', p256dh: Buffer.from(key(65)).toString('base64url'), auth: Buffer.from(key(16)).toString('base64url') };
  assert.deepEqual(s.calls, [{ kind: 'remove', subscription: want }, { kind: 'remove', subscription: want }]);
  assert.deepEqual(unsubscribed, ['https://push.example/a', 'https://push.example/a']);
});

test('P1-1/P1-9: with no subscription, state asks without an endpoint and off is a real answer', async () => {
  store.set(deviceNoteKey(owner), 'timed');
  const s = server({ on: false, publicKey: 'k', timedDevice: false, live: true });
  assert.deepEqual(await deviceState(s.call, new AbortController().signal, owner), { on: false, timed: false, publicKey: 'k', live: true });
  assert.deepEqual(s.calls, [{ kind: 'state' }]);
  assert.equal(store.has(deviceNoteKey(owner)), false);
  assert.equal(await turnOff(s.call, new AbortController().signal, owner), true, 'already off: nothing to remove');
  assert.equal(s.calls.length, 1, 'no endpoint-less remove');
  assert.deepEqual(unsubscribed, []);
});

test('r5 원칙 5 (Codex r4 P1-11): 껐어요 only when the server says off and the browser unsubscribed', async () => {
  const key = (n: number) => new Uint8Array(n).fill(0xfb).buffer;
  let drops = true;
  getRegistration = async () => ({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example/a', getKey: (k: string) => key(k === 'auth' ? 16 : 65),
    unsubscribe: async () => { unsubscribed.push('https://push.example/a'); if (!drops) throw new Error('fail'); return true; } }) } });
  const signal = new AbortController().signal;
  store.set(deviceNoteKey(owner), 'timed');
  // The server kept the row (other keys on the same endpoint): on:true is not off.
  assert.equal(await turnOff(server({ on: true, publicKey: 'k', live: true }).call, signal, owner), false);
  assert.deepEqual(unsubscribed, [], 'nothing dropped while the server still sends here');
  // A refusal is not off either.
  assert.equal(await turnOff(async () => ({ ok: false, reason: 'not-ready' }), signal, owner), false);
  // The server said off but the browser could not unsubscribe.
  drops = false;
  assert.equal(await turnOff(server({ on: false, publicKey: 'k', live: true }).call, signal, owner), false);
  assert.equal(store.get(deviceNoteKey(owner)), 'timed', "this device's note stays until it is really off");
  drops = true;
  assert.equal(await turnOff(server({ on: false, publicKey: 'k', live: true }).call, signal, owner), true);
  assert.equal(store.has(deviceNoteKey(owner)), false);
});
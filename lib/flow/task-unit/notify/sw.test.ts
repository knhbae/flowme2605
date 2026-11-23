import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

// public/alpha/sw.js in a fake worker scope: it shows the pushed summary and opens /alpha?from=morning on tap.
function worker() {
  const listeners = new Map<string, (event: unknown) => void>();
  const shown: { title: string; options: Record<string, unknown> }[] = [], opened: string[] = [], navigated: string[] = [];
  const clients = { list: [] as { url: string; focus: () => Promise<void>; navigate: (u: string) => Promise<void> }[] };
  const self = {
    location: { origin: 'https://alpha.example' },
    addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
    skipWaiting: () => undefined,
    registration: { showNotification: async (title: string, options: Record<string, unknown>) => { shown.push({ title, options }); } },
    clients: { claim: async () => undefined, matchAll: async () => clients.list, openWindow: async (u: string) => { opened.push(u); } },
  };
  vm.runInNewContext(readFileSync(join(process.cwd(), 'public/alpha/sw.js'), 'utf8'), { self, URL });
  const fire = async (type: string, event: Record<string, unknown>) => {
    let wait: Promise<unknown> = Promise.resolve();
    listeners.get(type)!({ ...event, waitUntil: (p: Promise<unknown>) => { wait = p; } });
    await wait;
  };
  return { listeners, shown, opened, navigated, clients, fire };
}

test('the worker shows the pushed two-line summary and caches nothing', async () => {
  const w = worker();
  assert.deepEqual([...w.listeners.keys()].sort(), ['activate', 'install', 'notificationclick', 'push'], 'no fetch handler');
  await w.fire('push', { data: { json: () => ({ title: '오늘 마감 1개', body: '마감: 서류', url: '/alpha?from=morning', tag: 'morning' }) } });
  assert.equal(w.shown[0].title, '오늘 마감 1개');
  assert.equal(w.shown[0].options.body, '마감: 서류');
  // Objects made inside the worker's context: compare by value.
  assert.equal(JSON.stringify(w.shown[0].options.data), '{"url":"/alpha?from=morning"}');
  await w.fire('push', { data: { json: () => ({ title: 'x', url: 'https://evil.example/' }) } });
  assert.equal(JSON.stringify(w.shown[1].options.data), '{"url":"/alpha?from=morning"}', 'only FlowMe paths are opened');
});

test('tapping opens /alpha?from=morning, reusing an open FlowMe window', async () => {
  const w = worker();
  let closed = 0;
  await w.fire('notificationclick', { notification: { close: () => { closed++; }, data: { url: '/alpha?from=morning' } } });
  assert.deepEqual(w.opened, ['https://alpha.example/alpha?from=morning']);
  w.clients.list.push({ url: 'https://alpha.example/alpha', focus: async () => undefined, navigate: async (u: string) => { w.navigated.push(u); } });
  await w.fire('notificationclick', { notification: { close: () => { closed++; }, data: { url: '/alpha?from=morning' } } });
  assert.deepEqual(w.navigated, ['https://alpha.example/alpha?from=morning']);
  assert.equal(closed, 2);
});

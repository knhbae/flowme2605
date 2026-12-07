import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

// public/alpha/sw.js in a fake worker scope: it shows the pushed summary and opens /alpha?from=morning on tap.
type Client = { url: string; focus: () => Promise<void>; navigate: (u: string) => Promise<void>; postMessage?: (m: unknown, ports: MessagePort[]) => void };
function worker(extra: Record<string, unknown> = {}) {
  const listeners = new Map<string, (event: unknown) => void>();
  const shown: { title: string; options: Record<string, unknown> }[] = [], opened: string[] = [], navigated: string[] = [];
  const clients = { list: [] as Client[] };
  const self = {
    location: { origin: 'https://alpha.example' },
    addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
    skipWaiting: () => undefined,
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) => { shown.push({ title, options }); },
      getNotifications: async ({ tag }: { tag: string }) => shown.filter(s => s.options.tag === tag).map(s => ({ data: s.options.data })),
    },
    clients: { claim: async () => undefined, matchAll: async () => clients.list, openWindow: async (u: string) => { opened.push(u); } },
  };
  vm.runInNewContext(readFileSync(join(process.cwd(), 'public/alpha/sw.js'), 'utf8'), { self, URL, URLSearchParams, ...extra });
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

test('tapping opens /alpha?from=morning; an open FlowMe window that cannot be asked is left as it is (r3, Codex r2 P2-7)', async () => {
  const w = worker();
  let closed = 0;
  await w.fire('notificationclick', { notification: { close: () => { closed++; }, data: { url: '/alpha?from=morning' } } });
  assert.deepEqual(w.opened, ['https://alpha.example/alpha?from=morning']);
  w.clients.list.push({ url: 'https://alpha.example/alpha', focus: async () => undefined, navigate: async (u: string) => { w.navigated.push(u); } });
  await w.fire('notificationclick', { notification: { close: () => { closed++; }, data: { url: '/alpha?from=morning' } } });
  assert.deepEqual(w.navigated, [], 'never moved: it may hold typing');
  assert.deepEqual(w.opened, ['https://alpha.example/alpha?from=morning', 'https://alpha.example/alpha?from=morning']);
  assert.equal(closed, 2);
});

const timedUrl = '/alpha?from=timed&kind=task&id=t-1&day=2026-12-07&scope=0a1b2c3d';
test('시각 알림 1단계: a 시작 전 notice rings again (renotify) under its own tag; the same delivery twice replaces it quietly', async () => {
  const w = worker();
  const payload = { kind: 'timed', title: '14:00 치과 예약', body: '10분 뒤 시작해요', url: timedUrl, tag: 'task:task-0a1b2c3d-1:2026-12-07T14:00', eventId: 't:1' };
  await w.fire('push', { data: { json: () => payload } });
  await w.fire('push', { data: { json: () => ({ ...payload, tag: 'task:task-0a1b2c3d-2:2026-12-07T14:00', eventId: 't:2', title: '14:00 약 먹기' }) } });
  await w.fire('push', { data: { json: () => payload } });
  assert.deepEqual(w.shown.map(s => [s.options.tag, s.options.renotify, s.options.silent ?? null]), [
    ['task:task-0a1b2c3d-1:2026-12-07T14:00', true, null],
    ['task:task-0a1b2c3d-2:2026-12-07T14:00', true, null],
    ['task:task-0a1b2c3d-1:2026-12-07T14:00', false, true],
  ]);
  assert.equal(JSON.stringify(w.shown[0].options.data), JSON.stringify({ url: timedUrl, eventId: 't:1' }));
  // The morning summary keeps its quiet replace; the test rings.
  await w.fire('push', { data: { json: () => ({ kind: 'morning', title: '오늘 할 일 2개', url: '/alpha?from=morning', tag: 'morning:0a1b2c3d:2026-12-07', eventId: 'm:1' }) } });
  await w.fire('push', { data: { json: () => ({ kind: 'test', title: 'FlowMe 알림이 잘 와요', url: '/alpha?from=push-test', tag: 'test:abcdefgh', eventId: 'x:abcdefgh' }) } });
  assert.deepEqual(w.shown.slice(3).map(s => s.options.renotify), [false, true]);
});

test('only the allowed addresses are opened: timed with its five keys, push-test alone, else the morning home', async () => {
  const w = worker();
  const open = async (url: string) => { await w.fire('push', { data: { json: () => ({ title: 'x', url }) } }); return JSON.parse(JSON.stringify(w.shown.at(-1)!.options.data)).url; };
  assert.equal(await open(timedUrl), timedUrl);
  assert.equal(await open('/alpha?from=timed&kind=repeat&id=r_1&day=2026-12-08&scope=0a1b2c3d'), '/alpha?from=timed&kind=repeat&id=r_1&day=2026-12-08&scope=0a1b2c3d');
  assert.equal(await open('/alpha?from=push-test'), '/alpha?from=push-test');
  // r2 (Codex P2-5): any id the store accepts (up to 160 code points, spaces and Korean too) opens its own address.
  for (const id of ['x'.repeat(160), '가'.repeat(160), '치과 예약-1']) {
    const url = '/alpha?' + new URLSearchParams({ from: 'timed', kind: 'task', id, day: '2026-12-07', scope: '0a1b2c3d' }).toString();
    assert.equal(await open(url), url, id);
  }
  for (const bad of [timedUrl.replace('id=t-1', 'id=' + 'x'.repeat(161)), timedUrl.replace('id=t-1', 'id=%20'), timedUrl + '&x=1', timedUrl.replace('kind=task', 'kind=folder'), timedUrl.replace('scope=0a1b2c3d', 'scope=XYZ'),
    timedUrl.replace('day=2026-12-07', 'day=12/7'), '/alpha?from=push-test&id=1', '/alpha/tu?from=timed', '/alphax?from=push-test',
    '//evil.example/alpha?from=push-test', '/alpha?from=timed&from=morning'])
    assert.equal(await open(bad), '/alpha?from=morning', bad);
});

test('tapping with FlowMe open: the window is asked to go there itself (its answer keeps what is being written)', async () => {
  const w = worker({ MessageChannel, setTimeout, clearTimeout });
  const posted: unknown[] = [];
  w.clients.list.push({ url: 'https://alpha.example/alpha', focus: async () => undefined, navigate: async (u: string) => { w.navigated.push(u); },
    postMessage: (m, ports) => { posted.push(m); ports[0].postMessage(true); } });
  await w.fire('notificationclick', { notification: { close: () => {}, data: { url: timedUrl } } });
  assert.equal(JSON.stringify(posted), JSON.stringify([{ type: 'flowme-open', url: timedUrl }]));
  assert.deepEqual([w.navigated, w.opened], [[], []]);
  // r3 (Codex r2 P2-7): a window that does not answer (/alpha/old, a tab without the listener) is never moved, even when it
  // could be; a new window opens. The next window that answers is used.
  const quiet = worker({ MessageChannel, setTimeout: (fn: () => void) => setTimeout(fn, 5), clearTimeout });
  quiet.clients.list.push({ url: 'https://alpha.example/alpha/old', focus: async () => undefined, navigate: async (u: string) => { quiet.navigated.push(u); }, postMessage: () => {} });
  await quiet.fire('notificationclick', { notification: { close: () => {}, data: { url: timedUrl } } });
  assert.deepEqual([quiet.navigated, quiet.opened], [[], ['https://alpha.example' + timedUrl]]);
  const asked: string[] = [];
  quiet.clients.list.push({ url: 'https://alpha.example/alpha', focus: async () => undefined, navigate: async (u: string) => { quiet.navigated.push(u); },
    postMessage: (_m, ports) => { asked.push('second'); ports[0].postMessage(true); } });
  await quiet.fire('notificationclick', { notification: { close: () => {}, data: { url: timedUrl } } });
  assert.deepEqual([quiet.navigated, quiet.opened.length, asked], [[], 1, ['second']], 'the second window answered and went there itself');
});

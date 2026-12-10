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

test('the worker shows the pushed two-line summary, caches nothing, and answers only the share POST', async () => {
  const w = worker();
  // 공유 입구 (share-target): the one fetch handler answers only a same-origin POST /alpha/share; every other request
  // goes to the network untouched (nothing is cached or served from the worker).
  assert.deepEqual([...w.listeners.keys()].sort(), ['activate', 'fetch', 'install', 'notificationclick', 'push']);
  const fetchFn = w.listeners.get('fetch')!;
  for (const [method, url] of [['GET', 'https://alpha.example/alpha'], ['GET', 'https://alpha.example/alpha/share'], ['POST', 'https://alpha.example/api/alpha/tasks'], ['POST', 'https://other.example/alpha/share']]) {
    let answered = false;
    fetchFn({ request: { method, url }, respondWith: () => { answered = true; } });
    assert.equal(answered, false, method + ' ' + url);
  }
  assert.doesNotMatch(readFileSync(join(process.cwd(), 'public/alpha/sw.js'), 'utf8'), /\bcaches\.(?:open|match|keys|delete)\b|\bcache\.put\b/);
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

test('r4 원칙 6 (Codex r3 새 위험 5): a notice past its absolute end (exp) is dropped right before it would show', async () => {
  let now = Date.parse('2026-12-14T04:59:58Z');
  const w = worker({ Date: { now: () => now } });
  const exp = Date.parse('2026-12-14T05:00:00Z'); // 14:00 KST: the round starts
  const payload = (eventId: string) => ({ kind: 'timed', title: '14:00 치과 예약', body: '지금 시작해요', url: timedUrl, tag: 'task:x:' + eventId, eventId, exp });
  await w.fire('push', { data: { json: () => payload('t:1') } });
  assert.equal(w.shown.length, 1, 'before its end: shown');
  now = exp + 2000; // delivered 4 s late
  await w.fire('push', { data: { json: () => payload('t:2') } });
  assert.equal(w.shown.length, 1, 'after its end: dropped');
  // Checked again after looking for the same delivery (the last step before showing).
  assert.equal(readFileSync(join(process.cwd(), 'public/alpha/sw.js'), 'utf8').split('if (over()) return;').length - 1, 2);
  // An older payload (no exp) shows as before.
  await w.fire('push', { data: { json: () => ({ ...payload('t:4'), exp: undefined }) } });
  assert.equal(w.shown.length, 2);
  // The Edge's messages carry the ledger row's end.
  const { ledgerMessage, testMessage } = await import('../../../../supabase/functions/_shared/morning/summary');
  const row = { kind: 'task', item: 't-1', day: '2026-12-14', startMin: 840, owner: '00000000-0000-4000-8000-0000000000a1', content: { title: '치과', time: '14:00:00', lead: 0 }, expiresAt: '2026-12-14T05:00:00+00:00' };
  assert.equal(ledgerMessage(row)!.exp, exp);
  assert.equal(ledgerMessage({ ...row, expiresAt: undefined })!.exp, undefined);
  assert.equal(testMessage('req-1', exp).exp, exp);
});

test('r4 원칙 10 (Codex r3 P2-7): the windows are asked first; then one window action — focus the one that answered, or open one', async () => {
  const actions: string[] = [];
  const tab = (name: string, answers: boolean): Client => ({ url: 'https://alpha.example/alpha', navigate: async () => { actions.push('navigate:' + name); },
    focus: async () => { actions.push('focus:' + name); }, postMessage: (_m, ports) => { actions.push('ask:' + name); if (answers) ports[0].postMessage(true); } });
  const w = worker({ MessageChannel, setTimeout: (fn: () => void) => setTimeout(fn, 5), clearTimeout });
  w.clients.list.push(tab('old', false), tab('new', true), tab('third', true));
  await w.fire('notificationclick', { notification: { close: () => {}, data: { url: timedUrl } } });
  assert.deepEqual([actions, w.opened], [['ask:old', 'ask:new', 'focus:new'], []], 'no focus before an answer, one focus after');
  actions.length = 0; w.clients.list.length = 0;
  w.clients.list.push(tab('a', false), tab('b', false));
  await w.fire('notificationclick', { notification: { close: () => {}, data: { url: timedUrl } } });
  assert.deepEqual([actions, w.opened], [['ask:a', 'ask:b'], ['https://alpha.example' + timedUrl]], 'nobody answered: one new window, nothing focused');
  const src = readFileSync(join(process.cwd(), 'public/alpha/sw.js'), 'utf8');
  assert.ok(src.includes('const ASK_MS = 1500, ASK_ALL_MS = 3000;') && src.includes('Math.min(ASK_MS, end - Date.now())'), 'asking stops after 3 s in all');
});

test('tapping with FlowMe open: the window is asked to go there itself (its answer keeps what is being written)', async () => {
  const w = worker({ MessageChannel, setTimeout, clearTimeout });
  const posted: unknown[] = [];
  w.clients.list.push({ url: 'https://alpha.example/alpha', focus: async () => undefined, navigate: async (u: string) => { w.navigated.push(u); },
    postMessage: (m, ports) => { posted.push(m); ports[0].postMessage(true); } });
  await w.fire('notificationclick', { notification: { close: () => {}, data: { url: timedUrl } } });
  const [sent] = posted as { type: string; url: string; until: number }[];
  assert.deepEqual([posted.length, sent.type, sent.url, typeof sent.until], [1, 'flowme-open', timedUrl, 'number']);
  assert.ok(sent.until > Date.now() && sent.until <= Date.now() + 1500, 'r5 (Codex r4 P2-19): until = when the worker stops waiting for this window');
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

// 공유 입구: the worker keeps a share in IndexedDB and redirects to /alpha?from=share&s=<id>; a share with nothing in it
// (title, text and url all empty) is not kept and goes to s= — the app then shows '공유를 받지 못했어요'.
test('share POST: words are kept and named in the address; an all-empty share keeps nothing and goes to s=', async () => {
  const puts: { id: string; record: Record<string, unknown> }[] = [];
  let opens = 0;
  const indexedDB = {
    open: () => {
      opens++;
      const req: Record<string, unknown> = {};
      const store = { put: (record: Record<string, unknown>, id: string) => { puts.push({ id, record }); queueMicrotask(() => (tx.oncomplete as () => void)()); } };
      const tx: Record<string, unknown> = { objectStore: () => store };
      const db = { objectStoreNames: { contains: () => true }, transaction: () => tx, close: () => undefined };
      queueMicrotask(() => { req.result = db; (req.onsuccess as () => void)(); });
      return req;
    },
  };
  const Response = { redirect: (url: string, status: number) => ({ url, status }) };
  const w = worker({ indexedDB, Response, setTimeout, clearTimeout, queueMicrotask });
  const post = async (fields: Record<string, string>) => {
    let answer: Promise<{ url: string; status: number }> | null = null;
    w.listeners.get('fetch')!({
      request: { method: 'POST', url: 'https://alpha.example/alpha/share', formData: async () => ({ get: (k: string) => fields[k] ?? null }) },
      respondWith: (p: Promise<{ url: string; status: number }>) => { answer = p; },
    });
    assert.ok(answer, 'the share POST is answered');
    return answer!;
  };
  const kept = await post({ title: '장보기', text: '우유\n계란', url: '' });
  assert.equal(kept.status, 303);
  assert.match(kept.url, /^\/alpha\?from=share&s=[A-Za-z0-9-]+$/);
  assert.equal(puts.length, 1);
  assert.equal(kept.url, '/alpha?from=share&s=' + puts[0].id);
  assert.equal(puts[0].record.text, '우유\n계란');
  for (const fields of [{}, { title: '', text: '', url: '' }, { title: '  ', text: '\n \n', url: ' ' }, { url: 'javascript:alert(1)' }]) {
    const empty = await post(fields);
    assert.deepEqual({ ...empty }, { url: '/alpha?from=share&s=', status: 303 }, JSON.stringify(fields));
  }
  assert.equal(opens, 1, 'an empty share never opens the store');
  assert.equal(puts.length, 1);
});

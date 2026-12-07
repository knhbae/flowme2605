import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { takeMorningArrival } from './morning-arrival';
import { morningGlow, wireAlarm, type AlarmHost } from './alarm-arrival';

test('r4 (G-02): the first load reads the address; the glow is in the lazy alarm kit', () => {
  const today = readFileSync(new URL('../today/TuToday.tsx', import.meta.url), 'utf8');
  const first = readFileSync(new URL('./morning-arrival.ts', import.meta.url), 'utf8');
  const kit = readFileSync(new URL('./alarm-arrival.ts', import.meta.url), 'utf8');
  assert.ok(today.includes("import { useMorningArrival } from '../settings/morning-arrival';") && today.includes('const morning=useMorningArrival(preview);'));
  assert.ok(today.includes('area:app,morning};'), 'TuToday hands its main area and the flag to the kit');
  assert.ok(!first.includes('animate') && !first.includes('querySelectorAll'), 'no tint code on the first load');
  assert.ok(!kit.includes("from './morning-arrival'"), 'the kit does not import the first-load module (it stays in its first-load group)');
  assert.ok(kit.includes("t.due_date === h.today && t.status === 'open' && !t.deleted_at"), 'the same rows as before: open, due today');
});

test('the kit glows once when the flag is set, and not after it stops', async () => {
  const g = globalThis as Record<string, unknown>;
  const saved = { location: g.location, window: g.window };
  const calls: string[] = [];
  const el = { dataset: { tuLine: 't1' }, textContent: '', getClientRects: () => [1], getAttribute: () => null,
    setAttribute: (k: string) => { calls.push('set ' + k); }, removeAttribute: () => {} };
  const root = { querySelectorAll: (q: string) => (q === '[data-tu-line]' ? [el] : []) };
  const tasks = [{ id: 't1', due_date: '2026-12-07', status: 'open', deleted_at: null }];
  const host = (morning: boolean) => ({ current: { store: { getTasks: () => tasks }, today: '2026-12-07', area: { current: root }, morning: { current: morning } } as unknown as AlarmHost });
  g.location = { search: '', href: 'https://alpha.example/alpha' };
  g.window = { addEventListener: () => {}, removeEventListener: () => {} };
  try {
    const a = host(true);
    const stopA = wireAlarm(a);
    assert.equal(a.current!.morning.current, false, 'taken once');
    await new Promise(r => setTimeout(r, 400));
    assert.deepEqual(calls, ['set data-morning-glow']);
    stopA();
    const again = wireAlarm(a); again();
    const b = host(true); wireAlarm(b)();
    const off = host(false); wireAlarm(off)();
    await new Promise(r => setTimeout(r, 400));
    assert.deepEqual(calls, ['set data-morning-glow'], 'taken flag, stopped wire and no flag: no more glow');
  } finally { g.location = saved.location; g.window = saved.window; }
});

test('the glow marks the due rows and 밀린 일 on screen, then lets go', async () => {
  const el = (attrs: Record<string, string>, text = '', shown = true) => {
    const a = new Map(Object.entries(attrs));
    return { dataset: { tuLine: attrs['data-tu-line'] }, textContent: text, getClientRects: () => (shown ? [1] : []),
      getAttribute: (k: string) => a.get(k) ?? null, setAttribute: (k: string, v: string) => { a.set(k, v); }, removeAttribute: (k: string) => { a.delete(k); },
      has: (k: string) => a.has(k) };
  };
  const due = el({ 'data-tu-line': 't1' }), other = el({ 'data-tu-line': 't2' }), hidden = el({ 'data-tu-line': 't3' }, '', false);
  const late = el({ 'aria-label': '밀린 일' }), button = el({}, '밀린 일 3');
  const root = { querySelectorAll: (q: string) => q === '[data-tu-line]' ? [due, other, hidden] : [late, button] } as unknown as ParentNode;
  const glowed = (e: ReturnType<typeof el>) => e.has('data-morning-glow');
  morningGlow(root, ['t1', 't3']);
  assert.deepEqual([due, other, hidden, late, button].map(glowed), [true, false, false, true, true]);
  await new Promise(r => setTimeout(r, 2900));
  assert.deepEqual([due, late, button].map(glowed), [false, false, false]);
});

test('opened from the morning summary: true once, and "from" leaves the address', () => {
  const calls: string[] = [];
  const hist = { state: { k: 1 }, replaceState: (_s: unknown, _t: string, url?: string | URL | null) => { calls.push(String(url)); } } as Pick<History, 'replaceState' | 'state'>;
  assert.equal(takeMorningArrival({ href: 'https://alpha.example/alpha?from=morning&task=t1#x' }, hist), true);
  assert.deepEqual(calls, ['/alpha?task=t1#x']);
  assert.equal(takeMorningArrival({ href: 'https://alpha.example/alpha' }, hist), false);
  assert.equal(takeMorningArrival({ href: 'https://alpha.example/alpha?from=other' }, hist), false);
  assert.equal(calls.length, 1);
});

test('r5 (Codex r4 P2-19): a window that wakes after the worker stopped waiting ignores the tap', () => {
  const g = globalThis as Record<string, unknown>;
  const saved = { location: g.location, window: g.window, nav: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
  let listener: ((e: MessageEvent) => void) | undefined;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: {
    addEventListener: (_t: string, fn: (e: MessageEvent) => void) => { listener = fn; }, removeEventListener: () => {} } } });
  g.location = { search: '', href: 'https://alpha.example/alpha', origin: 'https://alpha.example', pathname: '/alpha' };
  g.window = { addEventListener: () => {}, removeEventListener: () => {} };
  try {
    const stop = wireAlarm({ current: { store: { getTasks: () => [] }, morning: { current: false } } as unknown as AlarmHost });
    const answers: unknown[] = [];
    const send = (until?: number) => listener!({ data: { type: 'flowme-open', url: '/alpha', ...(until === undefined ? {} : { until }) },
      ports: [{ postMessage: (v: unknown) => answers.push(v) }] } as unknown as MessageEvent);
    send(Date.now() - 1);
    assert.deepEqual(answers, [], 'late: no answer, no move');
    send(Date.now() + 1500); send();
    assert.deepEqual(answers, [true, true], 'in time, or an older worker without until: taken');
    stop();
  } finally {
    g.location = saved.location; g.window = saved.window;
    if (saved.nav) Object.defineProperty(globalThis, 'navigator', saved.nav); else delete g.navigator;
  }
});
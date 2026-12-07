// 폴더 고침 r2 P2-1·P2-2 (Codex QA inbox/codex-qa-folder-add-fix-r2-20261207.md, 12/8): 묶음 안 행 아래에서 쓴 줄은 붙여 넣은
// 둘째·셋째 줄까지 그 묶음에 들고, 묶음 정보의 로컬 쓰기가 실패하면 넘기지 않고 다시 시도한다 (세 번 실패하면 '다시 시도').
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { readTaskSection } from '../v14-view';
import { resetSectionQueue, SECTION_WAITS, settleSections, wantSection } from './section-queue';

const F = 'folder-00000000-0000-4000-8000-000000001208';
const task = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: F, title: id, sort_key: 'M', groups: {}, ext: {}, delete_batch: null,
  do_unit: 'none', do_date: null, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, ...over,
});

function fakeStore(rows: TuTask[], fails = 0) {
  const commits: TuOp[][] = [];
  const listeners = new Set<() => void>();
  let failing = fails;
  const store = {
    deviceId: 'device-ab', readOnly: false,
    getTask: (id: string) => rows.find(t => t.id === id),
    subscribe(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); },
    async commitOps(ops: readonly TuOp[]) {
      commits.push([...ops]);
      if (failing > 0) { failing--; throw new DOMException('quota', 'QuotaExceededError'); }
      for (const op of ops) {
        if (op.kind !== 'task.set' || op.group !== 'extra') continue;
        const i = rows.findIndex(t => t.id === op.id);
        rows[i] = { ...rows[i], own_values: op.value.own_values, seq: rows[i].seq + 1 };
      }
      for (const fn of listeners) fn();
    },
  } as unknown as TuStore;
  return { store, commits, listeners, add(row: TuTask) { rows.push(row); for (const fn of listeners) fn(); } };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

function withWindow(t: TestContext) {
  const shown: { text: string; action?: { label: string; run: () => void } }[] = [];
  const data = new Map<string, string>();
  const before = Object.getOwnPropertyDescriptor(globalThis, 'window'), storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { dispatchEvent: (e: CustomEvent) => { shown.push(e.detail); return true; } } });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } } });
  t.after(() => {
    resetSectionQueue();
    if (before) Object.defineProperty(globalThis, 'window', before); else Reflect.deleteProperty(globalThis, 'window');
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage); else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  return { shown, data };
}

test('P2-1 붙여 넣은 줄까지: 아직 저장되지 않은 줄은 저장되는 대로, 한 번씩 그 묶음에 넣는다', async t => {
  withWindow(t);
  resetSectionQueue();
  const s = fakeStore([task('p1')]);
  wantSection(s.store, ['p1', 'p2', 'p3'], 'pack');
  await settleSections(s.store);
  assert.deepEqual(s.commits.map(ops => ops.map(op => op.id)), [['p1']]);
  // 둘째·셋째 줄이 저장되면 (가게 알림) 그 둘도.
  s.add(task('p2')); s.add(task('p3'));
  await tick(); await tick();
  assert.deepEqual(s.commits.map(ops => ops.map(op => op.id)), [['p1'], ['p2', 'p3']]);
  for (const id of ['p1', 'p2', 'p3']) assert.equal(readTaskSection(s.store.getTask(id)!.own_values), 'pack', id);
  await settleSections(s.store);
  assert.equal(s.commits.length, 2, '이미 넣은 줄은 다시 쓰지 않는다');
  assert.equal(s.listeners.size, 0, '할 일이 없으면 가게를 듣지 않는다');
});

test('P2-1 이미 그 묶음이거나 지운 줄, 사용자가 바꾼 줄은 쓰지 않는다', async t => {
  withWindow(t);
  resetSectionQueue();
  const s = fakeStore([task('in', { own_values: { section: 'pack' } }), task('gone', { deleted_at: '2026-12-08T00:00:00Z' })]);
  wantSection(s.store, ['in', 'gone'], 'pack');
  await settleSections(s.store);
  assert.equal(s.commits.length, 0);
});

test('P2-2 로컬 쓰기 실패: 제목만 남기지 않고 2·5초 뒤 다시 시도, 세 번 실패하면 알리고 [다시 시도]로 넣는다', async t => {
  const { shown } = withWindow(t);
  resetSectionQueue();
  const s = fakeStore([task('q1')], 3);
  const start = Date.now();
  wantSection(s.store, ['q1'], 'pack');
  await tick();
  assert.equal(s.commits.length, 1);
  await settleSections(s.store, start + SECTION_WAITS[0] - 100);
  assert.equal(s.commits.length, 1, '기다리는 동안은 쓰지 않는다');
  assert.equal(shown.length, 0);
  await settleSections(s.store, start + SECTION_WAITS[0] + 100);
  assert.equal(s.commits.length, 2);
  await settleSections(s.store, start + SECTION_WAITS[0] + SECTION_WAITS[1] + 200);
  assert.equal(s.commits.length, 3);
  assert.equal(readTaskSection(s.store.getTask('q1')!.own_values), null);
  const notice = shown.find(n => n.text === '묶음에 넣지 못했어요');
  assert.ok(notice?.action, '세 번 실패하면 알린다');
  assert.equal(notice!.action!.label, '다시 시도');
  await settleSections(s.store, start + 3_600_000);
  assert.equal(s.commits.length, 3, '알린 뒤에는 스스로 다시 쓰지 않는다');
  notice!.action!.run();
  await tick();
  assert.equal(s.commits.length, 4);
  assert.equal(readTaskSection(s.store.getTask('q1')!.own_values), 'pack');
});

test('P2-2 새로고침 뒤에도: 넣을 묶음은 기기에 남아 다음에 폴더를 열 때 넣는다', async t => {
  const { data } = withWindow(t);
  resetSectionQueue();
  const s = fakeStore([], 0);
  wantSection(s.store, ['later'], 'pack');
  assert.ok([...data.values()].some(v => v.includes('later')));
  resetSectionQueue({ keepSaved: true });
  s.add(task('later'));
  await settleSections(s.store);
  assert.equal(readTaskSection(s.store.getTask('later')!.own_values), 'pack');
  assert.ok(![...data.values()].some(v => v.includes('later')), '넣은 뒤에는 지운다');
});

test('P1-2 두 탭: 다른 탭의 대기열을 지우지 않고(읽기·합치기·쓰기), 새로고침 뒤 둘 다 넣으며, storage 이벤트로 다른 탭 것도 받는다', async t => {
  const { data } = withWindow(t);
  resetSectionQueue();
  // Each tab is its own copy of the module (its own wishes) over the one localStorage, with its own 'storage' listener.
  const heard: { tab: string; fn: (e: { key: string | null }) => void }[] = [];
  let opening = '';
  Object.assign(globalThis.window, {
    addEventListener: (type: string, fn: (e: { key: string | null }) => void) => { if (type === 'storage') heard.push({ tab: opening, fn }); },
    removeEventListener: (type: string, fn: unknown) => { const i = heard.findIndex(h => h.fn === fn); if (i >= 0) heard.splice(i, 1); },
  });
  const req = createRequire(__filename), file = req.resolve('./section-queue');
  const tab = async (name: string, store: TuStore) => {
    delete req.cache[file];
    const queue = req('./section-queue') as typeof import('./section-queue');
    opening = name;
    await queue.settleSections(store); // the folder page opens: the tab reads the list once
    t.after(() => queue.resetSectionQueue({ keepSaved: true }));
    return queue;
  };
  const saved = () => Object.keys(JSON.parse(data.get('flowme.tu.folder-section.v1') ?? '{}')).sort();
  // Tab A's line is saved but its 묶음 write keeps failing; tab B (opened before) writes a line under the same 묶음.
  const a = fakeStore([task('a1')], 99), b = fakeStore([task('b1')], 99);
  const tabA = await tab('A', a.store), tabB = await tab('B', b.store);
  tabA.wantSection(a.store, ['a1'], 'pack');
  await tick();
  assert.deepEqual(saved(), ['a1']);
  tabB.wantSection(b.store, ['b1'], 'pack');
  await tick();
  assert.deepEqual(saved(), ['a1', 'b1'], "B keeps A's wish (it used to replace the list with its own)");
  // A is closed and B reloaded: the new B writes both 묶음.
  const reloaded = fakeStore([task('a1'), task('b1')]);
  const tabC = await tab('C', reloaded.store);
  await tick();
  for (const id of ['a1', 'b1']) assert.equal(readTaskSection(reloaded.store.getTask(id)!.own_values), 'pack', id);
  assert.deepEqual(saved(), [], 'written: gone from the list');
  // A tab that is open takes in another tab's new wish from the storage event and writes it there.
  tabA.wantSection(a.store, ['a2'], 'pack');
  reloaded.add(task('a2'));
  await tick();
  for (const h of heard.filter(h => h.tab === 'C')) h.fn({ key: 'flowme.tu.folder-section.v1' });
  await tick();
  assert.equal(readTaskSection(reloaded.store.getTask('a2')!.own_values), 'pack');
  void tabC;
});

test('FolderV2Detail: 행 아래 줄이 만든 할 일(Enter·붙여 넣기)과 쓴 줄을 묶음 대기열에 넣는다', () => {
  const detail = fs.readFileSync(path.join(__dirname, 'FolderV2Detail.tsx'), 'utf8');
  assert.match(detail, /onCreated=\{ids => \{ if \(below\?\.section\) wantSection\(store, ids, below\.section\);/);
  assert.match(detail, /useEffect\(\(\) => \{ if \(!store\.readOnly\) void settleSections\(store\); \}, \[store\]\);/);
  assert.doesNotMatch(detail, /sectioned\.current/, '쓰기 전에 끝난 것으로 적던 자리는 없다');
});

// 메뉴 4차 4b-1 (12/11, MENU-R4-v1 8절) + Codex QA loopa-p0 4번: 폴더 화면(FolderV2Detail) 줄을 오늘 화면 줄과 같은 길에
// 잇는다. ① 고르기·옮기기·강조가 찾는 [data-tu-line]과 고른 표시 단추 ② 고르는 중 원은 끝냄이 아니라 고르기 ③ 줄 끌기
// (폰 길게 누르기, PC ⋮⋮ 손잡이)로 순서를 바꾸고, 저장은 오늘 화면과 같은 transferTasks의 sort_key.
// 렌더한 줄을 작은 DOM 흉내에 올려 진짜 gestures.ts로 누르고 끈다 (이 저장소에는 브라우저 DOM 시험 도구가 없다).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test, { mock } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transferTasks, type Destination } from '../../../../lib/flow/task-unit/actions/commands';
import { LONG_PRESS_MS } from '../../../../lib/flow/task-unit/actions/move-v2';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuOp, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { listenGestures, type DragView } from '../actions/gestures';
import { buildFolderDateGroups } from '../v14-view';

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy({}, {
  get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key),
});
req.extensions['.css'] = m => { m.exports = cssNames; };
Object.assign(globalThis, { React });
const { FolderV2Detail } = req('./FolderV2Detail') as typeof import('./FolderV2Detail');
const { TaskActionsProvider } = req('../actions/TaskActions') as typeof import('../actions/TaskActions');
const { PreviewContext } = req('../today/preview-context') as typeof import('../today/preview-context');
const src = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8');

const TODAY = '2026-12-11';
const F = 'folder-00000000-0000-4000-8000-000000001211';
const folder: TuFolder = {
  id: F, parent_id: null, title: '블로그', sort_key: 'J', color: null, icon: null, end_date: null, pinned: false, closed_on: null,
  source: null, seq: 1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, delete_batch: null, ext: {}, groups: {},
};
const task = (id: string, key: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: F, title: id, sort_key: key, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, ...over,
});
// Codex QA 4번의 9줄 폴더: 오늘 화면에서 1→3→2→4… 로 바꿔 둔 순서 (키 순서가 화면 순서).
const nine = () => [task('t1', 'B'), task('t3', 'C'), task('t2', 'D'), task('t4', 'E'), task('t5', 'F'), task('t6', 'G'),
  task('t7', 'H'), task('t8', 'I'), task('t9', 'K')];
const storeOf = (tasks: TuTask[], readOnly = false): TuStore => ({
  deviceId: 'device-ab', readOnly, getFolders: () => [folder], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
  getRecordNotes: () => [], getDayRecords: () => [], getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [],
  getHeld: () => [], getTimeBlocks: () => [], subscribe: () => () => {}, subscribeTask: () => () => {}, subscribeStatus: () => () => {}, commitOps: async () => {},
} as unknown as TuStore);
const detail = (tasks: TuTask[], readOnly = false) => React.createElement(FolderV2Detail, {
  folder, store: storeOf(tasks, readOnly), tasks, today: TODAY, viewMode: 'date', onChangeViewMode: () => {},
});
/** 운영처럼: 미리 보기 계정, 오늘 화면의 TaskActions 안에 폴더 화면. */
const inToday = (tasks: TuTask[], readOnly = false) => renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
  React.createElement(TaskActionsProvider, { store: storeOf(tasks, readOnly), children: detail(tasks, readOnly) })));

// A DOM stand-in just big enough for gestures.ts (as actions/rule-a-next6-ui.test.ts), with void and self-closing tags.
class FakeEl {
  parent: FakeEl | null = null; children: FakeEl[] = []; dataset: Record<string, string> = {};
  listeners: Record<string, ((e: unknown) => void)[]> = {};
  constructor(public tagName: string, public attrs: Map<string, string> = new Map()) {
    for (const [k, v] of attrs) if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())] = v;
  }
  hasAttribute(name: string) { return this.attrs.has(name); }
  getAttribute(name: string) { return this.attrs.get(name) ?? null; }
  matches(selectors: string) {
    return selectors.split(',').some(sel => {
      const m = /^([a-z0-9]*)((?:\[[^\]]+\])*)$/i.exec(sel.trim());
      if (!m) throw new Error('selector not supported here: ' + sel);
      if (m[1] && m[1].toLowerCase() !== this.tagName) return false;
      return [...m[2].matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)].every(([, name, value]) =>
        this.attrs.has(name) && (value === undefined || this.attrs.get(name) === value));
    });
  }
  closest(sel: string): FakeEl | null { for (let e: FakeEl | null = this; e; e = e.parent) if (e.matches(sel)) return e; return null; }
  querySelector(sel: string): FakeEl | null {
    for (const c of this.children) { if (c.matches(sel)) return c; const r = c.querySelector(sel); if (r) return r; }
    return null;
  }
  all(sel: string): FakeEl[] { return this.children.flatMap(c => [...(c.matches(sel) ? [c] : []), ...c.all(sel)]); }
  contains(o: FakeEl | null) { for (let e = o; e; e = e.parent) if (e === this) return true; return false; }
  addEventListener(type: string, fn: (e: unknown) => void) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener() {}
  fire(type: string, e: Record<string, unknown>) { for (const fn of this.listeners[type] ?? []) fn({ cancelable: false, preventDefault() {}, ...e }); }
}
const VOID = new Set(['input', 'br', 'img', 'hr', 'meta', 'link', 'area', 'col', 'source', 'wbr']);
function parse(html: string, root = new FakeEl('div')) {
  let at = root;
  for (const m of html.matchAll(/<(\/?)([a-zA-Z0-9]+)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?)>/g)) {
    if (m[1]) { at = at.parent!; continue; }
    const el = new FakeEl(m[2].toLowerCase(), new Map([...m[3].matchAll(/([^\s=]+)(?:="([^"]*)")?/g)].map(a => [a[1], a[2] ?? ''] as [string, string])));
    el.parent = at; at.children.push(el);
    if (!m[4] && !VOID.has(el.tagName)) at = el;
  }
  return root;
}
const rowOf = (scope: FakeEl, id: string) => scope.all('[data-v14-task="' + id + '"]')[0];
const circleOf = (row: FakeEl) => row.children.find(c => c.tagName === 'button' && /rowCk/.test(c.getAttribute('class') ?? ''))!;
const bodyOf = (row: FakeEl) => row.children.find(c => c.tagName === 'button' && /rowBodyBtn/.test(c.getAttribute('class') ?? ''))!;

test('① 폴더 줄은 고르기·옮기기가 찾는 줄이다: data-tu-line·끌기 표시·고른 표시 단추, 줄 안 어느 단추든 그 할 일', () => {
  const tasks = [...nine(), task('s1', 'A', { parent_id: 't1', do_unit: 'none', do_date: null })];
  const scope = parse(inToday(tasks));
  for (const id of ['t1', 't3', 's1']) {
    const row = rowOf(scope, id);
    assert.ok(row, id + ' 줄이 그려진다');
    assert.equal(row.dataset.tuLine, id, '고르기·Ctrl/Shift·놓을 자리가 읽는 [data-tu-line]');
    assert.equal(row.dataset.tuDrag, id, '폰 길게 누르기가 줄의 단추 위에서도 들어 올린다 (SubDayRows와 같은 [data-tu-drag])');
    const choose = row.children.find(c => c.hasAttribute('data-tu-select-line'));
    assert.ok(choose && choose.tagName === 'button' && choose.getAttribute('class') === 'selectLine' && choose.getAttribute('aria-pressed') === 'false',
      '고른 표시 단추는 줄의 바로 아래 자식 (:has(> button[data-tu-select-line][aria-pressed="true"])가 고른 줄을 칠한다)');
    for (const b of row.all('button')) assert.equal(b.closest('[data-tu-line]')?.dataset.tuLine, id, '원·제목·⋯·언제 모두 이 할 일');
    const grip = row.all('[data-tu-grip]');
    assert.equal(grip.length, 1, 'PC ⋮⋮ 손잡이 하나');
    assert.ok(!row.children.some(c => c.hasAttribute('data-tu-grip')),
      '손잡이는 바로 아래 자식이 아니다: TaskActions.module.css의 :has(> [data-tu-grip]) 여백 규칙이 폴더 줄 왼쪽 여백(원 자리)을 덮지 않게');
  }
  // 읽기 전용: 줄로는 읽히되 끌 것은 없다.
  const ro = rowOf(parse(inToday(nine(), true)), 't1');
  assert.equal(ro.dataset.tuLine, 't1');
  assert.ok(!ro.hasAttribute('data-tu-drag') && !ro.all('[data-tu-grip]').length);
  // 오늘 화면 밖(TaskActions 없음)에서 그린 폴더 화면은 지금처럼 제 단추만.
  const alone = rowOf(parse(renderToStaticMarkup(detail(nine()))), 't1');
  assert.ok(!alone.hasAttribute('data-tu-line') && !alone.hasAttribute('data-tu-drag') && !alone.all('[data-tu-select-line]').length);
});

test('② 고르는 중 원은 끝냄이 아니다: 원 누름은 고르기가 가로채고, 원은 안 보이며, 원 자체도 끝내지 않는다', () => {
  const row = rowOf(parse(inToday(nine())), 't2');
  // TaskActions capture: 고르는 중 누름은 closest('[data-tu-line]')의 할 일을 넣고 빼며 그 누름을 멈춘다 (원의 onClick까지 가지 않음).
  const actions = src('../actions/TaskActions.tsx');
  assert.match(actions, /if\(selecting\)\{\s*const id=e\.target\.closest<HTMLElement>\('\[data-tu-line\]'\)\?\.dataset\.tuLine;if\(!id \|\| !store\.getTask\(id\)\)return;\s*e\.preventDefault\(\);e\.stopPropagation\(\);toggle\(id\);/);
  assert.equal(circleOf(row).closest('[data-tu-line]')?.dataset.tuLine, 't2', '원 누름이 고르기로 간다');
  assert.equal(circleOf(row).getAttribute('aria-label'), '「t2」 끝내기');
  // 고르는 중에는 원 자리를 비운다 (일정·기준 날·소제목 표시까지; 끝냄 원은 TaskActions.module.css도 숨긴다).
  assert.match(src('../v14-ui.module.css'), /:global\(\[data-tu-selecting\]\) \.rowCk \{ visibility: hidden; \}/);
  // 원 자체도 고르는 중에는 끝내지 않는다 (어떤 길로 눌려도).
  assert.match(src('./FolderV2Detail.tsx'), /onClick=\{\(\) => taskActions\?\.selecting \? undefined : rowMark\(task\) === 'event'/);
});

function harness(tasks: TuTask[], over: { at?: () => FakeEl } = {}) {
  const scope = parse(inToday(tasks));
  const win = new FakeEl('window'), body = new FakeEl('body');
  const saved = { Element: (globalThis as Record<string, unknown>).Element, document: (globalThis as Record<string, unknown>).document, window: (globalThis as Record<string, unknown>).window };
  const target = rowOf(scope, 't3');
  Object.assign(globalThis, { Element: FakeEl, window: win,
    document: { body, activeElement: body, elementFromPoint: () => (over.at ? over.at() : bodyOf(target)), addEventListener() {}, removeEventListener() {} } });
  const log = { drops: [] as [string, Destination][], holds: [] as string[], lifts: [] as string[], done: [] as string[], moves: [] as string[] };
  const view: DragView = { lift: (_s, id) => { log.lifts.push(id); }, move() {}, stop() {} };
  const store = storeOf(tasks);
  const off = listenGestures(scope as unknown as HTMLElement, { store, active: () => true, lift() {},
    drop: (id, d) => log.drops.push([id, d]), move: id => log.moves.push(id), done: id => log.done.push(id), view,
    hold: id => log.holds.push(id), selecting: () => false });
  return { scope, win, log, target, restore: () => { off(); Object.assign(globalThis, saved); } };
}

test('③ 폰: 줄(원·제목 위 어디든)을 길게 눌러 다른 줄에 놓으면 그 줄 뒤로 옮긴다; 짧게 누르기·옆으로 밀기는 끝냄이 아니다', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(nine());
  try {
    const row = rowOf(h.scope, 't1');
    const on = (el: FakeEl) => (type: string, x: number, y: number) => h.scope.fire(type, { target: el, touches: [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }] });
    const circle = on(circleOf(row)), name = on(bodyOf(row));
    name('touchstart', 80, 20); name('touchend', 80, 20); mock.timers.tick(LONG_PRESS_MS);
    assert.deepEqual([h.log.lifts, h.log.drops, h.log.holds], [[], [], []], '짧은 누름은 단추에 맡긴다 (자세히)');
    // 오른쪽으로 민 손가락: 오늘 줄의 '밀어서 끝냄'이 폴더 줄에서는 일어나지 않는다 (끌기 전용 줄).
    name('touchstart', 80, 20); name('touchmove', 200, 22); name('touchend', 200, 22);
    assert.deepEqual([h.log.done, h.log.moves], [[], []]);
    name('touchstart', 80, 20); mock.timers.tick(LONG_PRESS_MS); name('touchend', 80, 20);
    assert.deepEqual(h.log.holds, ['t1'], '제자리에서 떼면 자세히 (오늘 줄과 같은 규칙)');
    circle('touchstart', 20, 20); mock.timers.tick(LONG_PRESS_MS); circle('touchmove', 40, 120); circle('touchend', 40, 120);
    assert.deepEqual(h.log.lifts, ['t1', 't1']);
    assert.deepEqual(h.log.drops, [['t1', { rowId: 't3' }]], '원 위에서 시작해도 끌기 · 놓을 자리는 3번 줄');
    assert.equal(h.target.dataset.tuDrop, undefined, '놓은 뒤 표시가 남지 않는다');
  } finally { h.restore(); mock.timers.reset(); }
});

test('③ PC: ⋮⋮ 손잡이를 끌면 옮기고, 제목을 마우스로 누르는 것은 그냥 누름이다', () => {
  const h = harness(nine());
  try {
    const row = rowOf(h.scope, 't1');
    h.scope.fire('pointerdown', { pointerType: 'mouse', button: 0, target: bodyOf(row), clientX: 80, clientY: 20 });
    h.win.fire('pointermove', { clientX: 90, clientY: 120 });
    h.win.fire('pointerup', { clientX: 90, clientY: 120 });
    assert.deepEqual([h.log.lifts, h.log.drops], [[], []]);
    const grip = row.all('[data-tu-grip]')[0];
    h.scope.fire('pointerdown', { pointerType: 'mouse', button: 0, target: grip, clientX: 6, clientY: 20 });
    h.win.fire('pointermove', { clientX: 60, clientY: 120 });
    assert.deepEqual(h.log.lifts, ['t1']);
    assert.equal(h.target.dataset.tuDrop, 'true', '3번 줄에 놓을 자리 표시');
    h.win.fire('pointerup', { clientX: 60, clientY: 120 });
    assert.deepEqual(h.log.drops, [['t1', { rowId: 't3' }]]);
  } finally { h.restore(); }
});

/** Ops into rows, as the store applies them (order and move only; enough here). */
function apply(rows: TuTask[], ops: readonly TuOp[]) {
  return rows.map(r => ops.filter(o => o.id === r.id).reduce((t, o) => {
    if (o.kind === 'task.set' && o.group === 'order') return { ...t, ...(o.value as { sort_key: string }) };
    if (o.kind === 'task.move') return { ...t, ...o.to, sort_key: o.sort_key };
    if (o.kind === 'task.set') return { ...t, ...(o.value as Partial<TuTask>) };
    return t;
  }, r));
}
const shown = (rows: TuTask[]) => buildFolderDateGroups(rows.filter(t => t.folder_id === F && !t.parent_id && !t.deleted_at), [], [], TODAY)
  .groups.flatMap(g => g.items.map(i => (i.kind === 'task' ? i.task.id : 'repeat')));

const undated = { do_unit: 'none', do_date: null } as const;
const three = () => [task('t1', 'B', undated), task('t3', 'C', undated), task('t2', 'D', undated)];

test('날짜만 바꾸면 날짜별로 보이되 수동 순서는 그대로다. 날짜를 빼면 원래 자리로 돌아온다', () => {
  let rows = three();
  for (const when of [{ do_unit: 'day', do_date: TODAY }, { do_unit: 'week', do_date: '2026-12-14' }, undated] as const) {
    const ops = transferTasks(storeOf(rows), ['t3'], { when }, 'move', TODAY);
    assert.deepEqual(ops.map(o => o.kind === 'task.move' && [o.id, o.sort_key]), [['t3', 'C']]);
    rows = apply(rows, ops).reverse();
    assert.deepEqual(shown(rows), when.do_date ? ['t3', 't1', 't2'] : ['t1', 't3', 't2']);
  }
  assert.deepEqual(transferTasks(storeOf(rows), ['t3'], { when: undated }, 'move', TODAY), []);
  const copy = transferTasks(storeOf(rows), ['t3'], { when: undated }, 'copy', TODAY);
  assert.ok(copy[0].kind === 'task.put' && copy[0].row.sort_key < 'B');
});

test('날짜 없음에서 손잡이로 같은 줄의 위·아래를 오가면 표시와 실제 삽입 위치가 함께 바뀐다', () => {
  const rows = three(), h = harness(rows);
  try {
    Object.assign(h.target, { getBoundingClientRect: () => ({ top: 100, height: 40 }) });
    const grip = rowOf(h.scope, 't2').all('[data-tu-grip]')[0];
    h.scope.fire('pointerdown', { pointerType: 'mouse', button: 0, target: grip, clientX: 6, clientY: 160 });
    for (const [y, edge] of [[132, 'after'], [105, 'before']] as const) {
      h.win.fire('pointermove', { clientX: 60, clientY: y });
      assert.equal(h.target.dataset.tuDropEdge, edge);
    }
    h.win.fire('pointerup', { clientX: 60, clientY: 105 });
    assert.equal(h.target.dataset.tuDropEdge, undefined);
    const [[id, dest]] = h.log.drops;
    const moved = apply(rows, transferTasks(storeOf(rows), [id], dest, 'move', TODAY));
    assert.deepEqual(shown(moved.reverse()), ['t1', 't2', 't3']);
    assert.deepEqual(transferTasks(storeOf(moved), [id], dest, 'move', TODAY), [], '같은 자리에는 저장·성공 알림 없음');
  } finally { h.restore(); }
});

test('날짜 없음 맨 위와 맨 아래로 옮기기, 이미 같은 자리인 여러 줄은 그대로 두기', () => {
  const rows = three();
  const first = apply(rows, transferTasks(storeOf(rows), ['t3'], { rowId: 't1', rowEdge: 'before' }, 'move', TODAY));
  assert.deepEqual(shown(first), ['t3', 't1', 't2']);
  assert.deepEqual(transferTasks(storeOf(first), ['t1', 't2'], { rowId: 't3' }, 'move', TODAY), []);
  const last = apply(first, transferTasks(storeOf(first), ['t3'], { rowId: 't2', rowEdge: 'after' }, 'move', TODAY));
  assert.deepEqual(shown(last), ['t1', 't2', 't3']);
});

test('③ 저장 (QA 4번): 폴더에서 1번을 3번에 놓으면 sort_key 하나만 바뀌고 3→1→2→4…, 새로고침(읽는 순서 바뀜) 뒤에도 같다', () => {
  const rows = nine();
  assert.deepEqual(shown(rows), ['t1', 't3', 't2', 't4', 't5', 't6', 't7', 't8', 't9']);
  // 폴더 줄의 놓기는 오늘 줄과 같은 길: TaskActions drop → deliver → transferTasks(store, ids, {rowId}).
  const ops = transferTasks(storeOf(rows), ['t1'], { rowId: 't3' }, 'move', TODAY);
  assert.deepEqual(ops.map(o => [o.kind, o.id, o.kind === 'task.set' ? o.group : '']), [['task.set', 't1', 'order']], '날짜·폴더는 그대로, 순서 키만');
  const after = apply(rows, ops);
  const order = ['t3', 't1', 't2', 't4', 't5', 't6', 't7', 't8', 't9'];
  assert.deepEqual(shown(after), order, '폴더 화면');
  assert.deepEqual(shown([...after].reverse()), order, '새로고침으로 읽어 온 순서가 달라도');
  // 폴더 화면 줄도 그 순서로 그려진다.
  const scope = parse(inToday(after));
  assert.deepEqual(scope.all('[data-v14-task]').map(e => e.dataset.v14Task), order);
});

// Codex QA folder-rows-aca15e47 FIX 3건 (12/11 밤).
test('FIX 6a PC ⋯ 메뉴: 줄 첫 자식이 상자 없는 손잡이 감싸개면 줄 자체를 기준으로 줄 아래에 연다', () => {
  const row = rowOf(parse(inToday(nine())), 't1');
  const first = row.children[0];
  assert.equal(first.getAttribute('class'), 'rowGrip', '폴더 줄의 첫 자식은 ⋮⋮ 감싸개');
  assert.match(src('../v14-ui.module.css'), /\.rowGrip \{ display: contents; \}/, '상자가 없다 (getClientRects 0개, 크기 0)');
  // LineMenu는 첫 자식에 상자가 있을 때만 그것(오늘 쓰기 줄의 .main)을, 아니면 줄을 잰다 (크기 0이면 화면 맨 위 y=6에 떴다).
  const menu = src('../today/LineMenu.tsx');
  assert.match(menu, /const first=row\.firstElementChild,at=first && first\.getClientRects\(\)\.length\?first:row;/);
  assert.match(menu, /const fit=\(\)=>\{const r=at\.getBoundingClientRect\(\),/);
  assert.doesNotMatch(menu, /row\.firstElementChild\?\?row\)\.getBoundingClientRect/);
});

test('FIX 6b 오른쪽 자세히가 연 줄: TuToday가 다는 data-v4-sel을 폴더 줄이 받아 회색으로 보인다', () => {
  const row = rowOf(parse(inToday(nine())), 't2');
  // TuToday: area.querySelectorAll('[data-tu-line="'+id+'"]') 에 data-v4-sel (오른쪽 칸 [data-v4-side] 밖).
  assert.match(src('../today/TuToday.tsx'), /area\.querySelectorAll<HTMLElement>\('\[data-tu-line="'\+CSS\.escape\(id\)\+'"\]'\)\]\.filter\(el=>!el\.closest\('\[data-v4-side\]'\)\);\s*for\(const el of rows\)el\.setAttribute\('data-v4-sel',''\);/);
  assert.ok(row.matches('[data-tu-line="t2"]'), '폴더 줄이 그 선택자에 잡힌다');
  // 오늘 줄 규칙은 첫 div를 칠한다 (폴더 줄의 첫 자식은 감싸개·단추라 안 맞음): 폴더 줄은 줄 자체를 칠한다.
  assert.match(src('../today/TuTodayV4.module.css'), /\.root :global\(\[data-v4-sel\]\) > div:first-child \{ background: var\(--v4-accbg\); border-radius: 8px; \}/);
  assert.notEqual(row.children[0].tagName, 'div');
  assert.match(src('../v14-ui.module.css'), /\.row\[data-v4-sel\] \{ background: var\(--v4-accbg\); border-radius: 8px; \}/);
});

test('FIX 4 자기 하위 줄: 상위 줄을 끌어 자기 하위 줄 위에 가면 놓을 자리로 칠하지 않고, 놓으면 제자리 (데이터 그대로)', () => {
  const tasks = [...nine(), task('s1', 'A', { parent_id: 't1', do_unit: 'none', do_date: null }),
    task('s1a', 'A', { parent_id: 's1', do_unit: 'none', do_date: null })];
  const { underLifted } = req('../actions/gestures') as typeof import('../actions/gestures');
  const store = storeOf(tasks);
  assert.equal(underLifted(store, 't1', 's1'), true);
  assert.equal(underLifted(store, 't1', 's1a'), true, '두 단계 아래도');
  assert.equal(underLifted(store, 't2', 's1'), false, '남의 하위 줄은 아님 (그 놓기는 지금처럼 안내)');
  assert.equal(underLifted(store, 't1', undefined), false, '날짜 자리 등 줄이 아닌 곳');
  assert.deepEqual(transferTasks(store, ['t1'], { rowId: 's1' }, 'move', TODAY), [], '놓아도 바뀌는 것이 없는 자리');
  let at = 's1';
  const h = harness(tasks, { at: () => bodyOf(rowOf(h.scope, at)) });
  try {
    const drag = (id: string) => {
      const grip = rowOf(h.scope, id).all('[data-tu-grip]')[0];
      h.scope.fire('pointerdown', { pointerType: 'mouse', button: 0, target: grip, clientX: 6, clientY: 20 });
      h.win.fire('pointermove', { clientX: 60, clientY: 70 });
    };
    drag('t1');
    assert.deepEqual(h.log.lifts, ['t1']);
    assert.equal(rowOf(h.scope, 's1').dataset.tuDrop, undefined, '자기 하위 줄은 놓을 자리 표시가 없다');
    h.win.fire('pointerup', { clientX: 60, clientY: 70 });
    assert.deepEqual(h.log.drops, [], '놓아도 아무 명령이 없다 (제자리)');
    at = 's1a'; drag('t1'); h.win.fire('pointerup', { clientX: 60, clientY: 70 });
    assert.deepEqual(h.log.drops, []);
    // 다른 상위 줄을 그 하위 줄에 놓는 것은 그대로 놓기 → transferTasks가 '같은 할 일 안에서만' 안내.
    at = 's1'; drag('t2');
    assert.equal(rowOf(h.scope, 's1').dataset.tuDrop, 'true');
    h.win.fire('pointerup', { clientX: 60, clientY: 70 });
    assert.deepEqual(h.log.drops, [['t2', { rowId: 's1' }]]);
    assert.throws(() => transferTasks(store, ['t2'], { rowId: 's1' }, 'move', TODAY), /하위 할 일은 같은 할 일 안에서만 옮길 수 있습니다\./);
  } finally { h.restore(); }
});

test('③ 놓기는 TaskActions의 같은 길이다: 폴더 줄도 오늘 줄과 같은 drop/deliver, 고른 줄 함께 끌기', () => {
  const actions = src('../actions/TaskActions.tsx');
  assert.match(actions, /drop:\(id,d\)=>act\.current\.deliver\(\{ids:dragIds\(id,chosen\.current,act\.current\.lineOrder\(\)\),mode:'move',direct:true\},d\)/);
  assert.match(src('../actions/gestures.ts'), /if\(closest\.dataset\.tuLine && store\.getTask\(closest\.dataset\.tuLine\)\)return \{element:closest,target:\{rowId:closest\.dataset\.tuLine\}\};/);
});

/**
 * Flow 흐름 v1 (12/1, FLOW-FLOW-v1.md 6번, 사용자 답 1): 밀린 일 grouped by Flow. A birthday Flow keeps its steps on their
 * own days with '밀림' and has no 전체 미루기; a move Flow offers it; 일반 · 반복 below under '골라 옮기기'. Rendered with
 * react-dom/server and a store stand-in, like today/save-trust-ui.test.ts.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OVERDUE_SAVE_FAILED, overdueList } from '../../../../lib/flow/task-unit/compute/overdue';
import type { FlowImport } from '../../../../lib/flow/task-unit/flow/api';
import type { FlowPublic } from '../../../../lib/flow/task-unit/flow/types';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { FlowAccess } from '../flows/FlowContext';

const req = createRequire(__filename); req.extensions['.css'] = (m) => { m.exports = {}; };
(globalThis as { React?: typeof React }).React = React;
const { OverduePanel } = req('./OverduePanel') as typeof import('./OverduePanel');
const { FlowDelaySheet } = req('../flows/FlowDelaySheet') as typeof import('../flows/FlowDelaySheet');
const { FlowContext } = req('../flows/FlowContext') as typeof import('../flows/FlowContext');
const { PreviewContext } = req('../today/preview-context') as typeof import('../today/preview-context');
const TODAY = '2026-12-08';

function folder(id: string, title: string, importId: string | null): TuFolder {
  return { id, parent_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null, color: null, icon: null, end_date: null, pinned: false,
    closed_on: null, source: importId ? { import_id: importId } : null, seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null };
}
function task(id: string, folder_id: string | null, title: string, do_date: string, over: Partial<TuTask> = {}): TuTask {
  return { id, parent_id: null, folder_id, title, sort_key: id, groups: {}, ext: {}, delete_batch: null, do_unit: 'day', do_date, do_time: null, memo: null,
    status: 'open', percent: 0, done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false,
    repeat_from: null, origin: null, own_values: null, seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
    ...over } as TuTask;
}
function flow(id: string, title: string, planText: string, steps: [string, string, number][]): FlowPublic {
  return { flowId: id, versionId: 'v-' + id, number: 1, publishedAt: '2026-11-01T00:00:00Z', title, summary: '', authorLabel: '',
    source: { kind: 'mine', label: '', url: '' }, anchor: 'last', planText,
    steps: steps.map(([sid, t, offset]) => ({ id: sid, title: t, description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day' as const, offset },
      time: null, dueOffset: null, subchecks: [], repeat: null })) };
}
const folders = [folder('f-move', '이사 준비', 'imp-move'), folder('f-baby', '영유아 예방접종', 'imp-baby'), folder('f-life', '생활', null)];
const tasks = [
  task('m1', 'f-move', '업체 견적 받기', '2026-12-02', { origin: { import_id: 'imp-move' } }),
  task('m2', 'f-move', '계약하고 날짜 잡기', '2026-12-03', { origin: { import_id: 'imp-move' } }),
  task('m3', 'f-move', '짐 싸기', '2026-12-21', { origin: { import_id: 'imp-move' } }),
  task('b1', 'f-baby', '1차 접종 2가지', '2026-11-27', { origin: { import_id: 'imp-baby' } }),
  task('l1', 'f-life', '파일 정리', '2026-12-07'),
];
const imports: FlowImport[] = [
  { id: 'imp-move', folderId: 'f-move', flowId: 'flow-move', versionId: 'v-flow-move', anchor: '2026-12-24', pausedAt: null, pushChoice: null, seq: 4, undone: false, canRepeat: true,
    flow: flow('flow-move', '이사 준비', '이사 준비\n기준 날: 이사 날\n\n  업체 견적 받기', [['s1', '업체 견적 받기', -22], ['s2', '계약하고 날짜 잡기', -21], ['s3', '짐 싸기', -3]]),
    items: [{ id: 'm1', kind: 'task', stepId: 's1', createdSeq: 1 }, { id: 'm2', kind: 'task', stepId: 's2', createdSeq: 1 }, { id: 'm3', kind: 'task', stepId: 's3', createdSeq: 1 }] },
  { id: 'imp-baby', folderId: 'f-baby', flowId: 'flow-baby', versionId: 'v-flow-baby', anchor: '2026-11-27', pausedAt: null, pushChoice: null, seq: 2, undone: false, canRepeat: true,
    flow: flow('flow-baby', '영유아 예방접종', '영유아 예방접종\n기준 날: 아기 생일\n\n  1차 접종', [['b', '1차 접종 2가지', 0]]),
    items: [{ id: 'b1', kind: 'task', stepId: 'b', createdSeq: 1 }] },
];
const noop = () => () => {};
const store = { readOnly: false, deviceId: 'd', subscribe: noop, subscribeStatus: noop, canUndoCommand: () => false, getTasks: () => tasks,
  getTask: (id: string) => tasks.find((t) => t.id === id), getFolders: () => folders, getRepeats: () => [], getOccurrences: () => [] } as unknown as TuStore;
let shifted: unknown[] = [];
const flows = { base: '/alpha/f', state: null, imports, publishing: true, shiftAnchor: async (...args: unknown[]) => { shifted = args; return { ok: true, clamped: 0 }; } } as unknown as FlowAccess;
const wrap = (node: React.ReactElement) => React.createElement(PreviewContext.Provider, { value: true },
  React.createElement(FlowContext.Provider, { value: flows }, node));
const model = overdueList(tasks, TODAY);

test('Flow 단계는 Flow별 카드, 일반·반복은 아래 골라 옮기기; 아무것도 저절로 옮기지 않는다', () => {
  const html = renderToStaticMarkup(wrap(React.createElement(OverduePanel, { store, today: TODAY, model })));
  assert.ok(html.includes('Flow 단계 3'), html);
  assert.ok(html.indexOf('data-overdue-flow="imp-baby"') < html.indexOf('data-overdue-flow="imp-move"'), 'earliest late Flow first');
  assert.ok(html.includes('아기 생일 11/27 기준 · 밀린 1') && html.includes('이사 날 12/24 기준 · 밀린 2'));
  assert.equal((html.match(/data-overdue-late=""/g) ?? []).length, 3, 'every Flow step keeps its day with 밀림');
  assert.ok(html.includes('계획 12월 2일'), 'the original day stays');
  assert.match(html, /data-overdue-delay="imp-move"/);
  assert.ok(!html.includes('data-overdue-delay="imp-baby"'), 'answer 1: no 전체 미루기 on a birthday Flow');
  assert.ok(html.includes('아기 생일은 그대로예요'));
  assert.ok(html.includes('일반·반복 1') && html.includes('골라 옮기기'));
  assert.ok(!html.includes('role="checkbox"'), 'checks only after 골라 옮기기');
  assert.ok(html.indexOf('파일 정리') > html.indexOf('data-overdue-flow="imp-move"'), '일반 below the Flow cards');
});

test('screen: its own screen with ‹ 오늘 and 밀린 일 N', () => {
  const html = renderToStaticMarkup(wrap(React.createElement(OverduePanel, { store, today: TODAY, model, screen: { onClose: () => {} } })));
  assert.match(html, /data-overdue-back="">‹ 오늘</);
  assert.ok(html.includes('밀린 일 4</h2>'));
  assert.match(html, /role="dialog" aria-modal="true" aria-label="밀린 일"/);
});

test('phone screen shows a late refusal of A after moving B without closing the panel', async () => {
  const listeners = new Set<() => void>(), committed: string[] = [];
  let refused = '';
  const device: TuStore = {...store, getHeld: () => [], sendState: () => 'sending',
    subscribeStatus: fn => {listeners.add(fn); return () => listeners.delete(fn);},
    async commitOps(ops) {committed.push(ops[0].opId);}, async discardHeld() {},
    canUndoCommand: () => true, isRejected: ids => ids.includes(refused)};
  // Drive the panel's own move callbacks and watcher, retaining hook state across renders.
  const hooks = (React as unknown as {__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {H: unknown}})
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const values: unknown[] = [], refs: {current: unknown}[] = [];
  function render() {
    const previous = hooks.H;
    let i = 0, r = 0;
    hooks.H = {
      useState(initial: unknown) {
        const k = i++;
        if (!(k in values)) values[k] = initial;
        return [values[k], (v: unknown) => {values[k] = v;}];
      },
      useRef: (current: unknown) => refs[r++] ??= {current},
      useCallback: (fn: unknown) => fn, useEffect: () => {}, useContext: (c: unknown) => c === PreviewContext ? true : null,
      useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
    };
    try {
      const tree = OverduePanel({store: device, today: TODAY, model, screen: {onClose() {}}});
      return tree.props.children[0].props as {notice: string; move: (items: typeof model.items, day: string) => Promise<void>};
    } finally {hooks.H = previous;}
  }
  await render().move([model.items[0]], TODAY);
  await render().move([model.items[1]], TODAY);
  assert.equal(committed.length, 2);
  refused = committed[0];
  listeners.forEach(fn => fn());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(render().notice, OVERDUE_SAVE_FAILED);
  assert.equal(listeners.size, 1);
});

test('전체 미루기 시트: 6일 · 오늘부터 / 2주 / 날짜 고르기, 바뀌는 날짜 미리보기, [6일 미루기]', () => {
  const html = renderToStaticMarkup(wrap(React.createElement(FlowDelaySheet, { store, today: TODAY, folderId: 'f-move', title: '이사 준비',
    anchorName: '이사 날', anchor: '2026-12-24', firstLate: '2026-12-02', onClose: () => {}, onDone: () => {} })));
  for (const words of ['이사 준비 미루기', '6일 · 오늘부터', '2주', '날짜 고르기', '이사 날도 함께 바뀌어요', '12/24(목) → <b>12/30(수)</b>', '6일 미루기'])
    assert.ok(html.includes(words), words);
  assert.ok(html.includes('업체 견적 받기') && html.includes('12/2 → <b>12/8(화) 오늘</b>'), html);
  assert.equal(shifted.length, 0, 'nothing is sent before the button');
});

test('Codex r1 FIX 1: 손으로 옮긴 밀린 일은 오늘부터 계산에서 빠진다 (12/8, 직접 옮긴 12/1 · 옮길 첫 단계 12/6 → 2일)', () => {
  const moved = [
    task('h1', 'f-move', '직접 옮긴 일', '2026-12-01', { moved_by_hand: true }),
    task('h2', 'f-move', '첫 이동 단계', '2026-12-06'),
    task('h3', 'f-move', '끝낸 단계', '2026-11-30', { status: 'done', done_on: '2026-11-30' }),
  ];
  const run: FlowImport = { ...imports[0], id: 'imp-h', items: [
    { id: 'h1', kind: 'task', stepId: 's1', createdSeq: 1 }, { id: 'h2', kind: 'task', stepId: 's2', createdSeq: 1 },
    { id: 'h3', kind: 'task', stepId: 's3', createdSeq: 1 }],
    flow: flow('flow-move', '이사 준비', '이사 준비\n기준 날: 이사 날', [['s1', '직접 옮긴 일', -23], ['s2', '첫 이동 단계', -18], ['s3', '끝낸 단계', -24]]) };
  const hStore = { ...store, getTasks: () => moved, getTask: (id: string) => moved.find((t) => t.id === id) } as unknown as TuStore;
  const hFlows = { ...flows, imports: [run] } as unknown as FlowAccess;
  const html = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(FlowContext.Provider, { value: hFlows }, React.createElement(FlowDelaySheet, { store: hStore, today: TODAY, folderId: 'f-move',
      title: '이사 준비', anchorName: '이사 날', anchor: '2026-12-24', firstLate: '2026-12-01', onClose: () => {}, onDone: () => {} }))));
  assert.ok(html.includes('2일 · 오늘부터'), html);
  assert.ok(!html.includes('7일 · 오늘부터'));
  assert.ok(html.includes('12/6 → <b>12/8(화) 오늘</b>'), 'the first moving step lands today, not 12/13');
  assert.ok(!html.includes('직접 옮긴 일</span>'), 'the hand-moved step is not in the preview');
});

test('Codex 합친 후보 r2 FIX 1: 가져온 사본에서 기준일 이름을 못 읽으면 못 움직임; 사본의 기준 날 줄과 내 Flow 원본은 읽는다', () => {
  const strip = (i: FlowImport): FlowImport => { const { planText: _t, ...rest } = i.flow; return { ...i, flow: rest as FlowPublic }; };
  // The import form saves its suggested name by itself (the step on the day, else '마지막 날'); not a name the person gave.
  const saved: Record<string, string> = { 'flowme:tu:flow-anchor-name:imp-baby': '1차 접종 2가지', 'flowme:tu:flow-anchor-name:imp-move': '마지막 날' };
  const was = (globalThis as { localStorage?: unknown }).localStorage;
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => saved[k] ?? null, setItem: () => {} };
  const render = (list: FlowImport[], state: unknown = null) => renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(FlowContext.Provider, { value: { ...flows, imports: list, state } as unknown as FlowAccess },
      React.createElement(OverduePanel, { store, today: TODAY, model }))));
  try {
    // Before the fix: the copy had no plan text, so both read '마지막 날' and both offered 전체 미루기.
    const unknown = render(imports.map(strip));
    assert.ok(!unknown.includes('data-overdue-delay="imp-baby"'), 'birthday Flow without its name: no 전체 미루기');
    assert.ok(!unknown.includes('data-overdue-delay="imp-move"'), 'any Flow without a readable name: no 전체 미루기 (답 1, safe side)');
    // The copy keeps only its 기준 날 line now (importCopy): the birthday stays fixed, the move day can move.
    const kept = render(imports.map(i => ({ ...i, flow: { ...strip(i).flow, planText: i.id === 'imp-baby' ? '기준 날: 아기 생일' : '기준 날: 이사 날' } })));
    assert.ok(!kept.includes('data-overdue-delay="imp-baby"') && kept.includes('아기 생일 11/27 기준'));
    assert.match(kept, /data-overdue-delay="imp-move"/);
    // An old copy of the person's own Flow reads the published original.
    const own = render(imports.map(strip), { flows: [{ id: 'flow-move', published: imports[0].flow }] });
    assert.match(own, /data-overdue-delay="imp-move"/);
    assert.ok(!own.includes('data-overdue-delay="imp-baby"'));
  } finally { (globalThis as { localStorage?: unknown }).localStorage = was; }
});
test("today2 r1 P3: with split on the group under the Flow cards is '할 일 N' (missed repeats have left), N = its rows", async () => {
  const { splitOverdue, overdueItem } = await import('../../../../lib/flow/task-unit/compute/overdue');
  const late = [...tasks, task('l2', 'f-life', '서류 보내기', '2026-12-05')];
  const missed = overdueItem({ id: 'r1', title: '물 주기', do_date: '2026-12-06', do_unit: 'day', due_date: null, postpone_count: 0 }, TODAY, 'repeat');
  assert.ok(missed, 'a missed repeat occurrence');
  const all = overdueList(late, TODAY, [missed!]);
  const byId = new Map(late.map(t => [t.id, t]));
  const split = { ...splitOverdue(all, id => byId.get(id)?.folder_id ?? null, new Set(['f-move', 'f-baby'])), split: true };
  const splitStore = { ...store, getTasks: () => late, getTask: (id: string) => late.find(t => t.id === id) } as unknown as TuStore;
  const html = renderToStaticMarkup(wrap(React.createElement(OverduePanel, { store: splitStore, today: TODAY, model: split })));
  assert.ok(!html.includes('물 주기') && !html.includes('일반·반복'), 'no repeat row and no 반복 in the head');
  assert.match(html, /data-overdue-rest-head="">할 일 1<\/h3>/, "'서류 보내기' only ('파일 정리' is asked about on today)");
  assert.equal((html.match(/data-v4-overdue-row="l\d"/g) ?? []).length, 1);
  const whole = renderToStaticMarkup(wrap(React.createElement(OverduePanel, { store: splitStore, today: TODAY, model: all })));
  assert.match(whole, /data-overdue-rest-head="">일반·반복 3<\/h3>/, 'split off: the group keeps its name (tasks and the repeat)');
});

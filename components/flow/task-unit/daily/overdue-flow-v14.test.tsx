/**
 * E261 (12/9, Codex event-line r5 B): in a folder taken from a v1.4 link, 밀린 일 [전체 미루기] → [4일 미루기] sent
 * import.anchor, which the server refuses for a v1.4 import (HTTP 400 'state'); nothing moved. Now that Flow's 이정표 task
 * moves by N days as an ordinary task move, the link rule takes the steps counted from it in the same command, and one
 * 되돌리기 brings all back. Synthetic rows only (Codex's repro: 이삿날 12/10, E261 짐 싸기 12/5, today 12/9).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { overdueList } from '../../../../lib/flow/task-unit/compute/overdue';
import type { FlowImport } from '../../../../lib/flow/task-unit/flow/api';
import type { FlowPublic } from '../../../../lib/flow/task-unit/flow/types';
import { newFolderId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { loadLinkRule } from '../../../../lib/flow/task-unit/store/link-rule';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import type { FlowAccess } from '../flows/FlowContext';

const req = createRequire(__filename); req.extensions['.css'] = (m) => { m.exports = {}; };
(globalThis as { React?: typeof React }).React = React;
const { OverduePanel } = req('./OverduePanel') as typeof import('./OverduePanel');
const { FlowDelaySheet, v14DelayOps, v14Milestones } = req('../flows/FlowDelaySheet') as typeof import('../flows/FlowDelaySheet');
const { FlowContext } = req('../flows/FlowContext') as typeof import('../flows/FlowContext');
const { PreviewContext } = req('../today/preview-context') as typeof import('../today/preview-context');
const TODAY = '2026-12-09';

const folder: TuFolder = { id: 'f-move', parent_id: null, title: 'E261 이사 준비', sort_key: 'f', groups: {}, ext: {}, delete_batch: null, color: null,
  icon: null, end_date: null, pinned: false, closed_on: null, source: { import_id: 'imp-v14' }, seq: 1, created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z', deleted_at: null } as TuFolder;
function task(id: string, title: string, do_date: string | null, own_values: unknown, over: Partial<TuTask> = {}): TuTask {
  return { id, parent_id: null, folder_id: 'f-move', title, sort_key: id, groups: {}, ext: {}, delete_batch: null, do_unit: do_date ? 'day' : 'none', do_date,
    do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
    moved_by_hand: false, notify_off: false, repeat_from: null, origin: { import_id: 'imp-v14' }, own_values, seq: 5, created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z', deleted_at: null, ...over } as TuTask;
}
const ms = task('ms', '이삿날', '2026-12-10', { milestone: true });
const pack = task('pack', 'E261 짐 싸기', '2026-12-05', { base: { id: 'ms', gap: { months: 0, days: -5 } } });
const flow = { flowId: 'flow-e261', versionId: 'v1', number: 1, publishedAt: '2026-12-01T00:00:00Z', title: 'E261 이사 준비', summary: '', authorLabel: '',
  source: { kind: 'mine', label: '', url: '' }, anchor: 'last', planText: '기준 날: 이삿날',
  steps: [{ id: 's1', title: 'E261 짐 싸기', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: -5 }, time: null,
    dueOffset: null, subchecks: [], repeat: null }] } as unknown as FlowPublic;
const imp: FlowImport = { id: 'imp-v14', folderId: 'f-move', flowId: 'flow-e261', versionId: 'v1', anchor: '2026-12-10', pausedAt: null, pushChoice: null,
  seq: 4, undone: false, canRepeat: true, v14: true, flow,
  items: [{ id: 'ms', kind: 'task', stepId: '#default', createdSeq: 1 }, { id: 'pack', kind: 'task', stepId: 's1', createdSeq: 1 }] } as FlowImport;
let shifted = 0;
const flows = { base: '/alpha/f', state: null, imports: [imp], publishing: true,
  shiftAnchor: async () => { shifted++; return { ok: false, message: 'state' }; } } as unknown as FlowAccess;
const noop = () => () => {};
const standIn = (tasks: TuTask[]) => ({ readOnly: false, deviceId: 'd', subscribe: noop, subscribeStatus: noop, canUndoCommand: () => false,
  getTasks: () => tasks, getTask: (id: string) => tasks.find((t) => t.id === id), getFolders: () => [folder], getRepeats: () => [],
  getOccurrences: () => [] }) as unknown as TuStore;
const wrap = (node: React.ReactElement) => React.createElement(PreviewContext.Provider, { value: true },
  React.createElement(FlowContext.Provider, { value: flows }, node));

test('E261 패널: v1.4 폴더도 [전체 미루기]를 보이고, 기준일은 이정표 할 일의 날짜를 읽는다', () => {
  const tasks = [ms, pack];
  const html = renderToStaticMarkup(wrap(React.createElement(OverduePanel, { store: standIn(tasks), today: TODAY, model: overdueList(tasks, TODAY) })));
  assert.ok(html.includes('이삿날 12/10 기준 · 밀린 1'), html);
  assert.match(html, /data-overdue-delay="imp-v14"/);
  // An 이정표 with no day yet (나중에 정하기): nothing moves it, so the card says to move steps one by one instead of a button that fails.
  const later = [task('ms', '이삿날', null, { milestone: true }), pack];
  const none = renderToStaticMarkup(wrap(React.createElement(OverduePanel, { store: standIn(later), today: TODAY, model: overdueList(later, TODAY) })));
  assert.ok(!none.includes('data-overdue-delay="imp-v14"'), none);
  assert.ok(none.includes('밀린 단계는 하나씩 옮겨 주세요'));
});

test('E261 시트: 이정표만 옮기는 명령이고, 미리보기는 따라오는 단계까지 보여 준다 (import.anchor는 보내지 않음)', async () => {
  await loadLinkRule();
  const tasks = [ms, pack];
  assert.deepEqual(v14Milestones(imp, tasks).map((t) => t.id), ['ms']);
  const ops = v14DelayOps(v14Milestones(imp, tasks), 4, TODAY);
  assert.equal(ops.length, 1);
  assert.deepEqual([ops[0].kind, ops[0].id, (ops[0] as Extract<TuOp, { kind: 'task.move' }>).to.do_date], ['task.move', 'ms', '2026-12-14']);
  const html = renderToStaticMarkup(wrap(React.createElement(FlowDelaySheet, { store: standIn(tasks), today: TODAY, folderId: 'f-move', title: 'E261 이사 준비',
    anchorName: '이삿날', anchor: '2026-12-10', firstLate: '2026-12-05', onClose: () => {}, onDone: () => {} })));
  for (const words of ['4일 · 오늘부터', '남은 할 일 1개를 같이 미뤄요', '12/10(목) → <b>12/14(월)</b>', 'E261 짐 싸기', '12/5 → <b>12/9(수) 오늘</b>', '4일 미루기'])
    assert.ok(html.includes(words), words + '\n' + html);
  assert.ok(!/data-flow-delay-go=""[^>]*disabled/.test(html) && !/disabled=""[^>]*data-flow-delay-go/.test(html), 'the button can be pressed');
  assert.equal(shifted, 0);
});

test('E261 저장: 이정표 이동 한 명령에 단계가 같이 옮겨지고 서버에 그대로 가며, 되돌리기 한 번에 둘 다 돌아온다', async () => {
  const owner = 'synthetic-e261';
  const now = Date.UTC(2026, 11, 9, 3);
  const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
  const server = new TuMemoryBackend([owner], () => now);
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  const store = await createTuStore({ owner, open, database: memoryDatabase({ durable: true }), storage,
    transport: async r => server.handle(owner, r), autoSync: false, now: () => now, online: () => true, wait: async () => {} });
  try {
    const f = newFolderId(), [m, p] = [newTaskId(), newTaskId()];
    await store.commitOps([{ kind: 'folder.put', id: f, opId: newOpId(), at: now, row: { title: 'E261 이사 준비', sort_key: 'F' } } as unknown as TuOp]);
    await store.putTask(m, { do_unit: 'day', do_date: '2026-12-10', do_time: null, folder_id: f, parent_id: null, sort_key: 'K0', title: '이삿날' } as never);
    await store.putTask(p, { do_unit: 'day', do_date: '2026-12-05', do_time: null, folder_id: f, parent_id: null, sort_key: 'K1', title: 'E261 짐 싸기' } as never);
    const extra = (id: string, own: unknown) => ({ kind: 'task.set', group: 'extra', id, base: store.getTask(id)!.seq, opId: newOpId(), at: now,
      value: { own_values: own } }) as unknown as TuOp;
    await store.commitOps([extra(m, { milestone: true }), extra(p, { base: { id: m, gap: { months: 0, days: -5 } } })]);
    const item = { ...imp, folderId: f, items: [{ id: m, kind: 'task', stepId: '#default', createdSeq: 1 }, { id: p, kind: 'task', stepId: 's1', createdSeq: 1 }] } as FlowImport;
    const ops = v14DelayOps(v14Milestones(item, store.getTasks()), 4, TODAY, now), target = { firstOpId: ops[0].opId };
    await store.commitOps(checkCommand(ops));
    assert.equal(store.getTask(m)!.do_date, '2026-12-14');
    assert.equal(store.getTask(p)!.do_date, '2026-12-09', 'the step counted from the 이정표 moved in the same command');
    assert.ok(store.getTask(p)!.own_values && (store.getTask(p)!.own_values as { base?: unknown }).base, 'and it still counts from it');
    await store.flush();
    const rows = server.inspectMigration(owner).rows.tasks;
    assert.deepEqual([m, p].map(id => rows.find(t => t.id === id)!.do_date), ['2026-12-14', '2026-12-09'], 'the server took it');
    assert.ok(store.canUndoCommand(target));
    await store.undo(target);
    assert.deepEqual([m, p].map(id => store.getTask(id)!.do_date), ['2026-12-10', '2026-12-05'], 'one 되돌리기 brings both back');
    await store.flush();
    const back = server.inspectMigration(owner).rows.tasks;
    assert.deepEqual([m, p].map(id => back.find(t => t.id === id)!.do_date), ['2026-12-10', '2026-12-05']);
  } finally { store.close(); }
});

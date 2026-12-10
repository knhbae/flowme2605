/**
 * 기준 날 합치기 × E261 (Codex basedate 14143f4d P2-5): on the branch with next16b's E261 fix merged, 밀린 일 [전체 미루기]
 * of a v1.4 folder whose 이정표 is a moved 기준 날 (own_values.milestone + ext.event {v:1}) reads its day, moves it with the
 * step counted from it in one command, and one 되돌리기 brings both back — the same as with the old 이정표 (overdue-flow-v14).
 * Synthetic rows only (이삿날 12/10, 짐 싸기 12/5, today 12/9).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { overdueList } from '../../../../lib/flow/task-unit/compute/overdue';
import type { FlowImport } from '../../../../lib/flow/task-unit/flow/api';
import { kindOp } from '../../../../lib/flow/task-unit/model/event';
import { isBaseDay, isEventStored } from '../../../../lib/flow/task-unit/model/event-read';
import { newBatchId, newCmdId, newFolderId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { loadLinkRule } from '../../../../lib/flow/task-unit/store/link-rule';
import type { FlowAccess } from '../flows/FlowContext';
import { setBaseFollowForTest } from '../../../../lib/flow/task-unit/model/event-read';
// 따라가기 is off in the app (BASE_FOLLOW, next20); these tests check it working, so they run with it on.
setBaseFollowForTest(true);

const req = createRequire(__filename); req.extensions['.css'] = (m) => { m.exports = {}; };
(globalThis as { React?: typeof React }).React = React;
const { OverduePanel } = req('./OverduePanel') as typeof import('./OverduePanel');
const { delayV14, v14Milestones } = req('../flows/FlowDelaySheet') as typeof import('../flows/FlowDelaySheet');
const { FlowContext } = req('../flows/FlowContext') as typeof import('../flows/FlowContext');
const { PreviewContext } = req('../today/preview-context') as typeof import('../today/preview-context');
const TODAY = '2026-12-09';

test('기준 날 × E261: 옮긴 기준 날(일정 표식)도 [전체 미루기]가 보이고, 한 명령으로 단계와 같이 미뤄지며, 되돌리기 한 번에 돌아온다', async () => {
  await loadLinkRule();
  const owner = 'synthetic-basedate-e261';
  const now = Date.UTC(2026, 11, 9, 3);
  const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
  const server = new TuMemoryBackend([owner], () => now);
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  const store = await createTuStore({ owner, open, database: memoryDatabase({ durable: true }), storage,
    transport: async r => server.handle(owner, r), autoSync: false, now: () => now, online: () => true, wait: async () => {} });
  try {
    const f = newFolderId(), [m, p] = [newTaskId(), newTaskId()];
    await store.commitOps([{ kind: 'folder.put', id: f, opId: newOpId(), at: now, row: { title: '이사 준비', sort_key: 'F' } } as unknown as TuOp]);
    await store.putTask(m, { do_unit: 'day', do_date: '2026-12-10', do_time: null, folder_id: f, parent_id: null, sort_key: 'K0', title: '이삿날' } as never);
    await store.putTask(p, { do_unit: 'day', do_date: '2026-12-05', do_time: null, folder_id: f, parent_id: null, sort_key: 'K1', title: '짐 싸기' } as never);
    const extra = (id: string, own: unknown) => ({ kind: 'task.set', group: 'extra', id, base: store.getTask(id)!.seq, opId: newOpId(), at: now,
      value: { own_values: own } }) as unknown as TuOp;
    await store.commitOps([extra(m, { milestone: true }), extra(p, { base: { id: m, gap: { months: 0, days: -5 } } })]);
    await store.flush();
    // The move SQL (20261210110000) as another writer: the 이정표 gets the 일정 marker on the server; this device pulls it.
    server.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, deviceId: 'device-00000000-0000-4000-8000-0000000000cc',
      batchId: newBatchId(), commands: [{ cmdId: newCmdId(), ops: [kindOp(store.getTask(m)!, 'event', { opId: newOpId(), at: now })] }] } } as never);
    await store.flush(); await store.flush();
    assert.deepEqual([isBaseDay(store.getTask(m)), isEventStored(store.getTask(m)), store.getTask(m)!.ext.event], [true, false, { v: 1 }], 'a moved 기준 날');

    const folder = store.getFolders().find(x => x.id === f) as TuFolder;
    const item = { id: 'imp-v14', folderId: f, flowId: 'flow-1', versionId: 'v1', anchor: '2026-12-10', pausedAt: null, pushChoice: null, seq: 4,
      undone: false, canRepeat: true, v14: true, flow: { title: '이사 준비', planText: '기준 날: 이삿날', steps: [] },
      items: [{ id: m, kind: 'task', stepId: '#default', createdSeq: 1 }, { id: p, kind: 'task', stepId: 's1', createdSeq: 1 }] } as unknown as FlowImport;
    const tasks = store.getTasks() as TuTask[];
    const flows = { base: '/alpha/f', state: null, imports: [item], publishing: true, shiftAnchor: async () => ({ ok: false, message: 'state' }) } as unknown as FlowAccess;
    const html = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true }, React.createElement(FlowContext.Provider, { value: flows },
      React.createElement(OverduePanel, { store: { ...store, getFolders: () => [{ ...folder, source: { import_id: 'imp-v14' } }] } as unknown as TuStore,
        today: TODAY, model: overdueList(tasks, TODAY) }))));
    assert.ok(html.includes('이삿날 12/10 기준 · 밀린 1'), html);
    assert.match(html, /data-overdue-delay="imp-v14"/);

    assert.deepEqual(v14Milestones(item, tasks).map(t => t.id), [m]);
    const undo = await delayV14(store, v14Milestones(item, store.getTasks()), 4, TODAY);
    assert.ok(undo, 'saved');
    assert.deepEqual([m, p].map(id => store.getTask(id)!.do_date), ['2026-12-14', '2026-12-09']);
    assert.deepEqual(store.getTask(m)!.ext.event, { v: 1 }, 'still a 기준 날');
    await store.flush();
    const rows = server.inspectMigration(owner).rows.tasks;
    assert.deepEqual([m, p].map(id => rows.find(t => t.id === id)!.do_date), ['2026-12-14', '2026-12-09'], 'the server took it');
    await store.undo(undo!);
    assert.deepEqual([m, p].map(id => store.getTask(id)!.do_date), ['2026-12-10', '2026-12-05'], 'one 되돌리기 brings both back');
    await store.flush();
    const back = server.inspectMigration(owner).rows.tasks;
    assert.deepEqual([m, p].map(id => back.find(t => t.id === id)!.do_date), ['2026-12-10', '2026-12-05']);
  } finally { store.close(); }
});

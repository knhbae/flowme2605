// Codex int-v14 r1 FIX 3 (12/3): the 이정표 move toast follows the 12/1 save-trust rule. Synthetic rows only.
// '…옮겼어요' and the moved counts only after the server applied the move; before that '보내는 중이에요'; a 503 or a
// lost connection reads '기기에 보관했어요…', a refusal (a peer conflict rejects the whole move, FIX 1) '저장하지 못했어요'
// with 저장 상태 and no 되돌리기.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SEND_FAILED_TEXT, SEND_SENDING_TEXT, SEND_WAITING_TEXT, sendPhase, shownSendPhase, startSendWatch, type SendPhase } from '../../../../lib/flow/task-unit/compute/send-watch';
import { newBatchId, newCmdId, newDeviceId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import type { TuTransport } from '../../../../lib/flow/task-unit/store/sender';
import { setBaseFollowForTest } from '../../../../lib/flow/task-unit/model/event-read';
// 따라가기 is off in the app (BASE_FOLLOW, next20); these tests check it working, so they run with it on.
setBaseFollowForTest(true);

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy({}, { get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key) });
req.extensions['.css'] = m => { m.exports = cssNames; };
Object.assign(globalThis, { React });
const { V14ChangeToast, moveToastDue } = req('./FolderV2Detail') as typeof import('./FolderV2Detail');

const owner = 'synthetic-milestone-toast';
const now = Date.UTC(2026, 11, 3, 3);
const TODAY = '2026-12-03';
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
const LINE1 = '이삿날을 12/24 → 12/31로 옮겼어요', LINE2 = '같이 움직인 일 2';
const toast = (phase: SendPhase) => renderToStaticMarkup(React.createElement(V14ChangeToast, {
  line1: LINE1, line2: LINE2, phase, onView() {}, onUndo() {}, onSaveStatus() {}, onDismiss() {},
}));

async function setup(transport?: (server: TuMemoryBackend) => TuTransport) {
  const server = new TuMemoryBackend([owner], () => now);
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  const store = await createTuStore({ owner, open, database: memoryDatabase({ durable: true }), storage,
    transport: transport ? transport(server) : async r => server.handle(owner, r), autoSync: false, now: () => now, online: () => true, wait: async () => {} });
  const [ms, a, b] = [newTaskId(), newTaskId(), newTaskId()];
  for (const [i, id] of [ms, a, b].entries())
    await store.putTask(id, { do_unit: 'day', do_date: '2026-12-24', do_time: null, folder_id: null, parent_id: null, sort_key: 'K' + i, title: 't' + i } as never);
  const own = (id: string, value: unknown) => ({ kind: 'task.set', group: 'extra', id, base: store.getTask(id)!.seq, opId: newOpId(), at: now,
    value: { own_values: value } }) as unknown as TuOp;
  await store.commitOps([own(ms, { milestone: true }), own(a, { base: { id: ms, gap: { months: 0, days: 0 } } }), own(b, { base: { id: ms, gap: { months: 0, days: -1 } } })]);
  await store.flush();
  const moveMs = async () => {
    const move = { kind: 'task.move', id: ms, opId: newOpId(), at: now, base: store.getTask(ms)!.seq, today: TODAY,
      to: { do_unit: 'day', do_date: '2026-12-31', do_time: null }, sort_key: 'K0' } as TuOp;
    await store.commitOps([move]);
    // As FolderV2Detail does after its commit.
    return startSendWatch(store, store.commandIds?.({ firstOpId: move.opId }), move.opId);
  };
  return { server, store, ms, a, b, moveMs };
}

test('FIX 3: 보내는 중이에요 until the server applied the move; then the done text and the moved counts', async () => {
  const { store, ms, a, b, moveMs } = await setup();
  try {
    const watch = await moveMs();
    assert.deepEqual(new Set(watch?.ids), new Set([ms, a, b]), 'the watch covers the followers the link rule moved');
    assert.equal(sendPhase(store, watch), 'sending');
    const sending = toast('sending');
    assert.ok(sending.includes(SEND_SENDING_TEXT) && !sending.includes('옮겼어요') && !sending.includes(LINE2));
    assert.ok(!sending.includes('data-v14-toast-status'), 'no 저장 상태 while sending');
    await store.flush();
    assert.equal(sendPhase(store, watch), 'sent');
    const sent = toast('sent');
    assert.ok(sent.includes(LINE1) && sent.includes(LINE2) && sent.includes('>보기<') && sent.includes('>되돌리기<'));
  } finally { store.close(); }
});

test('FIX 3: a 503 never reads 옮겼어요 — it stays 보내는 중, then 기기에 보관 with 저장 상태', async () => {
  let down = false;
  const { store, moveMs } = await setup(server => async r => down && r.kind === 'apply' ? { ok: false, reason: 'unavailable' } as never : server.handle(owner, r));
  try {
    down = true;
    const watch = await moveMs();
    await store.flush().catch(() => {});
    const phase = sendPhase(store, watch);
    assert.notEqual(phase, 'sent');
    const shown = shownSendPhase(phase, true);
    assert.equal(shown, 'waiting');
    const html = toast(shown);
    assert.ok(html.includes(SEND_WAITING_TEXT) && !html.includes('옮겼어요') && html.includes('저장 상태') && html.includes('>되돌리기<'));
    down = false;
    await store.retrySync();
    await store.flush();
    assert.equal(sendPhase(store, watch), 'sent');
  } finally { store.close(); }
});

test('r2 FIX 1: the move notice follows its command: closed at 503 via 저장 상태, it comes back with 옮겼어요 once the retry is applied', async () => {
  let down = false;
  const { store, moveMs } = await setup(server => async r => down && r.kind === 'apply' ? { ok: false, reason: 'unavailable' } as never : server.handle(owner, r));
  try {
    down = true;
    const watch = await moveMs();
    const move = { firstOpId: watch!.firstOpId! };
    let announced: string | null = null;
    const phaseNow = () => shownSendPhase(sendPhase(store, watch), true);
    assert.equal(moveToastDue(move, 'sending', announced), false, 'not while it is on its way');
    await store.flush().catch(() => {});
    assert.equal(phaseNow(), 'waiting');
    assert.equal(moveToastDue(move, phaseNow(), announced), false, '503: 기기에 보관했어요, no 옮겼어요');
    // The person taps 저장 상태 (the toast closes), then 다시 시도: the server applies the move.
    down = false;
    await store.retrySync();
    await store.flush();
    assert.equal(phaseNow(), 'sent');
    assert.equal(moveToastDue(move, phaseNow(), announced), true, 'the closed toast opens again');
    announced = move.firstOpId;
    const html = toast('sent');
    assert.ok(html.includes(LINE1) && html.includes(LINE2) && html.includes('>보기<') && html.includes('>되돌리기<'));
    assert.equal(moveToastDue(move, 'sent', announced), false, 'said once');
    assert.equal(moveToastDue(null, 'sent', null), false, 'a move undone is not said');
    assert.equal(moveToastDue(move, 'failed', null), false, 'a refused move never reads 옮겼어요');
  } finally { store.close(); }
});

test('FIX 3 + FIX 1: a peer conflict on one follower rejects the whole move: 저장하지 못했어요, 저장 상태, no 되돌리기', async () => {
  const { server, store, a, moveMs } = await setup();
  try {
    const peerRow = server.inspectMigration(owner).rows.tasks.find(t => t.id === a)!;
    const peer = server.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, deviceId: newDeviceId(), batchId: newBatchId(),
      cursor: 0, commands: [{ cmdId: newCmdId(), ops: [{ kind: 'task.move', id: a, opId: newOpId(), at: now, base: peerRow.seq, today: TODAY,
        to: { do_unit: 'day', do_date: '2026-12-26', do_time: null }, sort_key: peerRow.sort_key }] }] } } as never) as { ok: boolean };
    assert.ok(peer.ok);
    const watch = await moveMs();
    await store.flush();
    assert.equal(sendPhase(store, watch), 'failed');
    const html = toast('failed');
    assert.ok(html.includes(SEND_FAILED_TEXT) && html.includes('저장 상태') && !html.includes('되돌리기') && !html.includes('옮겼어요'));
    const rows = server.inspectMigration(owner).rows.tasks;
    assert.deepEqual(rows.filter(t => t.id !== a).map(t => t.do_date), ['2026-12-24', '2026-12-24'], 'the server kept nothing of the move');
  } finally { store.close(); }
});

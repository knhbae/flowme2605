import assert from 'node:assert/strict';
import test from 'node:test';
import { createTuTransport } from '../../../../components/flow/task-unit/tu-transport';
import { buildCalendar } from '../export/calendar';
import { buildTaskText } from '../export/text';
import { newBatchId, newCmdId, newDeviceId, newOpId, newRepeatId, newTaskId, newTimeBlockId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { droppedOwnKeys, nextExtra, nextGoal, unknownOwnKeys } from '../model/task-extra';
import type { TuLink } from '../model/task-links';
import type { TuTask } from '../model/types';
import { isTuPullResult, TU_READ_LEVEL, type TuBatch } from '../model/wire';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { TuMemoryBackend } from './memory-backend';
import { createBackupHandler } from './backup-handler';
import { createMigrationHandler } from './migration-handler';
import { carriesNewFields, readTuReadGate, timeBlocksGateOn, tuGateRefusal, tuReadLevel } from './read-gate';
import { createTuTasksHandler } from './tasks-handler';

// Codex r2 FIX (12/1): the 링크 · 시간 조각 deploy order enforced by the server, no silent own_values loss, the old screen's
// return closed while block writes may be on, and occurrence links in TXT / calendar.
const TODAY = '2026-12-02';
const CLOCK = Date.parse(TODAY + 'T10:00:00Z');
const ECLASS: TuLink = { url: 'https://eclass.school.ac.kr/assign/2931', label: '기말 과제 제출' };
const DRIVE: TuLink = { url: 'https://drive.google.com/drive/folders/abc' };
const origin = 'http://localhost:3104';
const owner = '00000000-0000-4000-8000-' + '7'.padStart(12, '0');
const fixture = 'Bearer tu-local-fixture.' + owner;
const localEnv = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_BACKEND: 'memory', FLOWME_ALPHA_STAGE: 'development' };
const noNetwork: typeof fetch = async () => { throw new Error('Unexpected external request'); };
const on = { FLOWME_TU_MIN_READ: '2', FLOWME_TU_FIELDS_WRITE: 'on', FLOWME_TU_TIME_BLOCKS_WRITE: 'on', FLOWME_ALPHA_OLD_SCREEN: 'closed' };

function req(body: unknown, level?: string, path = '/api/alpha/tasks') {
  return new Request(origin + path, { method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', authorization: fixture, ...(level === undefined ? {} : { 'x-flowme-tu-read': level }) } });
}
const batch = (ops: unknown[]): TuBatch => ({ schema: 'flowme-tu-batch/1', epoch: 1, batchId: newBatchId(), deviceId: newDeviceId(), cursor: 0,
  commands: [{ cmdId: newCmdId(), ops: ops as TuOp[] }] });
const blockPut = () => ({ kind: 'block.put', id: newTimeBlockId(), opId: newOpId(), at: CLOCK, target: 'task', targetId: newTaskId(), day: TODAY, start: 600, minutes: 30 });
const linkSet = () => ({ kind: 'task.set', group: 'extra', id: newTaskId(), base: 1, opId: newOpId(), at: CLOCK, value: { own_values: { links: [ECLASS] } } });
const plain = () => ({ kind: 'task.set', group: 'extra', id: newTaskId(), base: 1, opId: newOpId(), at: CLOCK, value: { own_values: { place: '도서관' } } });

test('읽기 수준 게이트: parsing, the level header, and which ops carry links', () => {
  assert.deepEqual(readTuReadGate({}), { minRead: 0, fields: false, timeBlocks: false, oldScreenClosed: false });
  assert.equal(readTuReadGate({ FLOWME_TU_MIN_READ: 'two' }).minRead, 0, 'not a number: every app, but no link/block writes either');
  assert.deepEqual(readTuReadGate({ ...localEnv, ...on }), { minRead: 2, fields: true, timeBlocks: true, oldScreenClosed: true });
  assert.equal(tuReadLevel(new Headers()), 0);
  assert.equal(tuReadLevel(new Headers({ 'X-FlowMe-TU-Read': '2' })), 2);
  assert.equal(tuReadLevel(new Headers({ 'X-FlowMe-TU-Read': '2; drop' })), 0);
  assert.ok(carriesNewFields(linkSet()));
  assert.ok(carriesNewFields({ kind: 'occ.put', value: { own_values: { links: [] } } }), 'an empty override is a link write too');
  assert.ok(carriesNewFields({ kind: 'repeat.put', row: { own_values: { links: [DRIVE] } } }));
  assert.ok(!carriesNewFields(plain()));
  // r4: 이어진 일 and 하위 항목 메모 ride the same switch.
  assert.ok(carriesNewFields({ kind: 'task.set', group: 'extra', value: { own_values: { after: 'task-1' } } }));
  assert.ok(carriesNewFields({ kind: 'occ.put', value: { own_values: { item_memos: { i1: 'x' } } } }));
  assert.ok(carriesNewFields({ kind: 'repeat.split', row: { checklist: [{ id: 'i1', title: 'a', memo: 'b' }] } }));
  assert.ok(!carriesNewFields({ kind: 'repeat.put', row: { checklist: [{ id: 'i1', title: 'a' }] } }));
  assert.ok(!timeBlocksGateOn({ FLOWME_TU_TIME_BLOCKS_WRITE: 'on' }), 'blocks need the read floor too');
  assert.ok(timeBlocksGateOn({ FLOWME_TU_TIME_BLOCKS_WRITE: 'on', FLOWME_TU_MIN_READ: '2' }));
  const gate = readTuReadGate({ ...localEnv, ...on });
  assert.equal(tuGateRefusal(gate, TU_READ_LEVEL, { kind: 'apply', batch: batch([blockPut()]) }), null);
  assert.equal(tuGateRefusal({ ...gate, oldScreenClosed: false }, TU_READ_LEVEL, { kind: 'apply', batch: batch([blockPut()]) }), 'time-blocks-off');
});

test('읽기 수준 게이트 on the tasks route: old apps wait at the floor; link and block writes wait for their switch', async () => {
  const send = async (env: Record<string, string>, body: unknown, level?: string) => {
    const r = await createTuTasksHandler({ ...localEnv, ...env }, noNetwork)(req(body, level));
    return { status: r.status, gate: r.headers.get('x-flowme-tu-gate'), body: await r.json() as { ok: boolean; reason?: string } };
  };
  // Today (nothing set): every app is served, ordinary writes pass, link and block writes wait.
  assert.equal((await send({}, { kind: 'open' })).status, 200, 'an app from before 12/1 is still served');
  assert.equal((await send({}, { kind: 'apply', batch: batch([plain()]) }, '2')).gate, null);
  for (const [ops, reason] of [[[linkSet()], 'fields-off'], [[blockPut()], 'time-blocks-off'], [[plain(), blockPut()], 'time-blocks-off']] as const) {
    const r = await send({}, { kind: 'apply', batch: batch([...ops]) }, '2');
    assert.deepEqual([r.status, r.gate, r.body], [503, reason, { ok: false, reason: 'unavailable' }], reason);
  }
  // A switch alone is not enough: the floor must be raised first (old apps gone).
  assert.equal((await send({ FLOWME_TU_FIELDS_WRITE: 'on' }, { kind: 'apply', batch: batch([linkSet()]) }, '2')).gate, 'fields-off');
  // Floor raised: an app without the header (or a lower one) waits for everything, open included; level 2 is served.
  const floor = { FLOWME_TU_MIN_READ: '2' };
  for (const level of [undefined, '1']) {
    const r = await send(floor, { kind: 'open' }, level);
    assert.deepEqual([r.status, r.gate, r.body.reason], [503, 'read-level', 'unavailable'], String(level));
  }
  assert.equal((await send(floor, { kind: 'open' }, '2')).status, 200);
  // All on: link and block writes reach the backend (answered there; the task is missing, which is not the gate).
  const links = await send(on, { kind: 'apply', batch: batch([linkSet()]) }, '2');
  assert.deepEqual([links.status, links.gate], [200, null]);
  const blocks = await send(on, { kind: 'apply', batch: batch([blockPut()]) }, '2');
  assert.deepEqual([blocks.status, blocks.gate], [200, null]);
  assert.equal((await send({ ...on, FLOWME_ALPHA_OLD_SCREEN: 'open' }, { kind: 'apply', batch: batch([blockPut()]) }, '2')).gate, 'time-blocks-off',
    'blocks never while the old screen could take an account back');
});

test('시간 조각: no return to the old screen while block writes may be on', async () => {
  const body = { kind: 'return', id: '00000000-0000-4000-8000-000000000071', expectedCursor: 0, exportDigest: 'a'.repeat(64) };
  const call = async (env: Record<string, string>) => {
    const r = await createMigrationHandler({ ...localEnv, ...env }, noNetwork)(req(body, '2', '/api/alpha/tasks/migration'));
    return { status: r.status, reason: (await r.json() as { reason?: string }).reason };
  };
  assert.deepEqual(await call({ FLOWME_TU_MIN_READ: '2', FLOWME_TU_TIME_BLOCKS_WRITE: 'on', FLOWME_ALPHA_OLD_SCREEN: 'open' }), { status: 409, reason: 'return-closed' });
  assert.notEqual((await call({})).reason, 'return-closed', 'without blocks the return path is as before');
});

test('백업 (Codex r4 FIX 1): the backup route keeps the same floor; an old app waits instead of a file it cannot read', async () => {
  const value = { synthetic: true };
  const call = async (env: Record<string, string>, level?: string) => {
    const r = await createBackupHandler({ ...localEnv, ...env }, noNetwork, () => value)(req({ kind: 'backup' }, level, '/api/alpha/tasks/backup'));
    return { status: r.status, gate: r.headers.get('x-flowme-tu-gate'), reason: (await r.json() as { reason?: string }).reason };
  };
  for (const level of [undefined, '1']) assert.deepEqual(await call({ FLOWME_TU_MIN_READ: '2' }, level), { status: 503, gate: 'read-level', reason: 'unavailable' }, String(level));
  // Level 2, or no floor: past the gate (this synthetic value then fails the document check, as any bad reply would).
  for (const [env, level] of [[{ FLOWME_TU_MIN_READ: '2' }, '2'], [{}, undefined]] as const) assert.equal((await call(env, level)).gate, null);
});

test('the app names its read level on every TU request', async () => {
  const seen: Headers[] = [];
  const auth = {
    getSession: async () => ({ data: { session: { access_token: 'token-1234567890abcdefghij', user: { id: owner, is_anonymous: false } } }, error: null }),
    refreshSession: async () => ({ data: { session: null }, error: null }),
  } as never;
  const fetcher: typeof fetch = async (_input, init) => { seen.push(new Headers(init?.headers)); return Response.json({ ok: false, reason: 'not-enabled' }); };
  await createTuTransport(auth, owner, new AbortController().signal, () => true, fetcher)({ kind: 'open' });
  assert.equal(seen[0]?.get('x-flowme-tu-read'), String(TU_READ_LEVEL));
});

test('own_values from a newer build: this build refuses the edit instead of dropping what it cannot read', async () => {
  assert.deepEqual(unknownOwnKeys({ place: 'A', links: [], goal: { target: 1, unit: '%' }, future_field: { text: 'stored' } }), ['future_field']);
  assert.deepEqual(droppedOwnKeys({ place: 'A', future_field: 1 }, nextExtra({ place: 'A', future_field: 1 }, 'place', 'B')), ['future_field']);
  assert.deepEqual(droppedOwnKeys({ place: 'A' }, null), []);
  const OWNER = 'read-gate-20261202-synthetic';
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const device = newDeviceId();
  const id = newTaskId();
  const put = backend.handle(OWNER, { kind: 'apply', batch: { ...batch([{ kind: 'task.put', opId: newOpId(), id, at: CLOCK,
    row: { title: '과제', do_unit: 'day', do_date: TODAY, sort_key: 'J' } }]), deviceId: device } });
  assert.ok(put.ok && !!put.value && 'results' in put.value && put.value.results[0].result === 'applied', JSON.stringify(put));
  // A newer build wrote a key this one does not know (its validator would refuse it, so plant it in the test server).
  const accounts = (backend as unknown as { accounts: Map<string, { tasks: Map<string, TuTask> }> }).accounts;
  const row = accounts.get(OWNER)!.tasks.get(id)!;
  row.own_values = { place: 'A', links: [ECLASS], future_field: { text: 'stored' } } as never;
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async r => backend.handle(OWNER, r), wait: async () => {},
  });
  try {
    await store.flush();
    const task = store.getTask(id)!;
    assert.ok(task, 'pulled');
    const extra = (own: unknown) => ({ kind: 'task.set', group: 'extra', id, base: task.seq, opId: newOpId(), at: CLOCK, value: { own_values: own } }) as TuOp;
    await assert.rejects(store.commitOps([extra(nextExtra(task.own_values, 'place', 'B'))]), /unknown-fields/);
    await assert.rejects(store.commitOps([extra(nextGoal(task.own_values, { target: 3, unit: '회' }))]), /unknown-fields/);
    await store.commitOps([{ kind: 'task.set', group: 'title', id, base: task.seq, opId: newOpId(), at: CLOCK, value: { title: '과제 2' } } as TuOp]);
    await store.flush();
    assert.equal(store.getTask(id)!.title, '과제 2', 'other edits of the row still save');
    assert.deepEqual((store.getTask(id)!.own_values as Record<string, unknown>).future_field, { text: 'stored' }, 'nothing was dropped');
  } finally {
    store.close();
  }
});

test('회차 링크 in exports: TXT names the day; the calendar splits only days whose memo or links differ', () => {
  const OWNER = 'read-gate-export-synthetic';
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const rep = newRepeatId();
  const occ = (day: string, value: object) => ({ kind: 'occ.put', id: rep, opId: newOpId(), at: CLOCK, base: 0, day, value });
  const r = backend.handle(OWNER, { kind: 'apply', batch: batch([
    { kind: 'repeat.put', id: rep, opId: newOpId(), at: CLOCK, row: { title: '회의', rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' }, own_values: { links: [DRIVE] } } },
    occ(TODAY, { percent: 50 }), occ('2026-12-03', { own_values: { links: [] } }), occ('2026-12-04', { own_values: { links: [ECLASS] } }),
  ]) });
  assert.ok(r.ok && !!r.value && 'results' in r.value && r.value.results.every((x: { result: string }) => x.result === 'applied'), JSON.stringify(r));
  const pulled = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 });
  assert.ok(isTuPullResult(pulled) && pulled.ok);
  const rows = pulled.ok ? pulled.value.rows : null;
  const text = buildTaskText({ rows, today: TODAY, scope: { kind: 'all' } } as never).text;
  assert.match(text, /- 링크: https:\/\/drive\.google\.com\/drive\/folders\/abc\n {2}- 2026-12-03 링크: 없음\n {2}- 2026-12-04 링크: 기말 과제 제출 https:\/\/eclass/);
  const ics = buildCalendar({ rows, today: TODAY, scope: { kind: 'all' } } as never).text.replace(/\r\n /g, '');
  const ids = [...ics.matchAll(/RECURRENCE-ID[^:]*:(\d{8})/g)].map(m => m[1]).sort();
  assert.deepEqual(ids, ['20261203', '20261204'], 'a day with only a number keeps the series; the two link days split');
  assert.match(ics, /링크: 기말 과제 제출 https:\/\/eclass\.school\.ac\.kr\/assign\/2931/);
});

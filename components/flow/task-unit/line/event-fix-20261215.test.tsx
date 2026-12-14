// event-fix 20261215 (Codex event-write review of 94805ea5: 2 P0 + 6 P1 + 2 P2): two devices on one memory backend,
// synthetic rows only. One test per finding; the principle each test pins is in its title.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { planTodayDoneItems } from '../../../../lib/flow/task-unit/compute/today-repeat-done';
import { decide } from '../../../../lib/flow/task-unit/model/conflict';
import { KIND_STALE_TEXT, kindOp, toEventLossText, toEventOps, toTaskOps } from '../../../../lib/flow/task-unit/model/event';
import { eventMarker, isEventRow } from '../../../../lib/flow/task-unit/model/event-read';
import { newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { heldRetryable, type TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { detailChips } from '../today/detail-layout';

const req = createRequire(__filename);
req.extensions['.css'] = (m) => { m.exports = {}; };
Object.assign(globalThis, { React });
const { commitEventEnd, commitEventStart, commitKindSwitch } = req('./WhenSheet') as typeof import('./WhenSheet');

const TODAY = '2026-12-14';
const OPEN: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
let clock = Date.parse(TODAY + 'T03:00:00Z');
const tick = () => (clock += 1000);

/** One device: its own store (own deviceId), a switch for its connection. */
async function device(owner: string, backend: TuMemoryBackend) {
  const net = { on: true };
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner, database: memoryDatabase({ durable: true }), tabs: {}, now: () => tick(), autoSync: false,
    online: () => net.on, open: OPEN,
    transport: async r => { if (!net.on) throw new TypeError('Failed to fetch'); return backend.handle(owner, r); },
    wait: async () => {},
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
  });
  return { store, net };
}
const server = (b: TuMemoryBackend, owner: string, id: string) =>
  b.inspectBackup(owner).rows.tasks.find(r => r.id === id) as unknown as TuTask;
async function twoDevices(owner: string) {
  const backend = new TuMemoryBackend([owner], () => clock);
  const a = await device(owner, backend), b = await device(owner, backend);
  return { backend, a, b, close: () => { a.store.close(); b.store.close(); } };
}
const quiet = () => {};
async function sync(...stores: TuStore[]) { for (const s of stores) { await s.flush?.(); await s.retrySync(); } }

test('P0-1: undo of a switch made offline never writes the old 마감 over another device\'s newer one', async () => {
  const owner = 'event-fix-p0-1';
  const { backend, a, b, close } = await twoDevices(owner);
  try {
    const id = newTaskId();
    await a.store.putTask(id, { title: '리허설', sort_key: 'A', do_unit: 'day', do_date: TODAY, do_time: null, due_date: '2026-12-19' });
    await sync(a.store, b.store);
    a.net.on = false;
    const notes: { undo?: { firstOpId: string } }[] = [];
    assert.equal(await commitKindSwitch({ store: a.store, id, toEvent: true, notify: s => notes.push(s) }), true);
    await b.store.commitOps([{ kind: 'task.set', id, opId: newOpId(), at: tick(), base: b.store.getTask(id)!.seq, group: 'due', value: { due_date: '2026-12-22' } } as TuOp]);
    await sync(b.store);
    await a.store.undo(notes[0].undo!);
    assert.equal(a.store.getTask(id)?.due_date, '2026-12-19', 'offline, A sees its own undo');
    a.net.on = true;
    await sync(a.store);
    const row = server(backend, owner, id);
    assert.equal(row.due_date, '2026-12-22', "B's 마감 stays on the server");
    assert.equal(eventMarker(row.ext), null);
    assert.equal(a.store.getTask(id)?.due_date, '2026-12-22', 'A now shows the server row');
    assert.equal(a.store.getHeld().length, 0, 'nothing held for 다시 시도');
  } finally { close(); }
});

test('P0-1b: undo after another device switched it back is refused whole (kind still what the switch left, or nothing)', async () => {
  const owner = 'event-fix-p0-1b';
  const { backend, a, b, close } = await twoDevices(owner);
  try {
    const id = newTaskId();
    await a.store.putTask(id, { title: '회의', sort_key: 'A', do_unit: 'day', do_date: TODAY, do_time: null, due_date: '2026-12-19' });
    await a.store.setDone(id, true, TODAY);
    const notes: { undo?: { firstOpId: string } }[] = [];
    await commitKindSwitch({ store: a.store, id, toEvent: true, notify: s => notes.push(s) });
    await sync(a.store, b.store);
    assert.ok(eventMarker(server(backend, owner, id).ext));
    // B makes it a 할 일 again and gives it a new 마감; A, not yet read, takes back its switch.
    await b.store.commitOps(toTaskOps(b.store.getTask(id)!, () => ({ opId: newOpId(), at: tick() })));
    await b.store.commitOps([{ kind: 'task.set', id, opId: newOpId(), at: tick(), base: b.store.getTask(id)!.seq, group: 'due', value: { due_date: '2026-12-30' } } as TuOp]);
    await sync(b.store);
    await a.store.undo(notes[0].undo!);
    await sync(a.store);
    const row = server(backend, owner, id);
    assert.equal(row.due_date, '2026-12-30', "B's 마감 kept");
    assert.equal(row.status, 'open', 'the old 끝냄 did not come back over B\'s row');
    assert.equal(a.store.getHeld().length, 0);
  } finally { close(); }
});

test('P0-2: a refused switch is never resent with a fresh seq — dropped, no 다시 시도, never shown as saved', async () => {
  const owner = 'event-fix-p0-2';
  const { backend, a, b, close } = await twoDevices(owner);
  try {
    const id = newTaskId(), plain = newTaskId();
    await a.store.putTask(id, { title: '리허설', sort_key: 'A', do_unit: 'day', do_date: TODAY, do_time: null, due_date: '2026-12-19' });
    await a.store.putTask(plain, { title: '장보기', sort_key: 'B', do_unit: 'day', do_date: TODAY, do_time: null });
    await sync(a.store, b.store);
    a.net.on = false;
    await commitKindSwitch({ store: a.store, id, toEvent: true, notify: quiet });
    await commitKindSwitch({ store: a.store, id: plain, toEvent: true, notify: quiet });
    // B changes the 마감 of one and adds a 마감 and a 끝냄 to the other (A saw neither).
    for (const [tid, value] of [[id, { due_date: '2026-12-22' }], [plain, { due_date: '2026-12-23' }]] as const)
      await b.store.commitOps([{ kind: 'task.set', id: tid, opId: newOpId(), at: tick(), base: b.store.getTask(tid)!.seq, group: 'due', value } as TuOp]);
    await b.store.setDone(plain, true, TODAY);
    await sync(b.store);
    a.net.on = true;
    await sync(a.store);
    assert.equal(a.store.getHeld().length, 0, 'no held card, so no 다시 시도 to press');
    for (const [tid, due] of [[id, '2026-12-22'], [plain, '2026-12-23']] as const) {
      const row = server(backend, owner, tid);
      assert.equal(eventMarker(row.ext), null, tid + ' stays a 할 일');
      assert.equal(row.due_date, due);
      assert.equal(isEventRow(a.store.getTask(tid)!), false, 'A does not show an 일정 the server does not hold');
    }
    assert.equal(server(backend, owner, plain).status, 'done');
    // A held kind command (an older build) has no 다시 시도 either.
    assert.equal(heldRetryable({ cmdId: 'c', ops: [kindOp({ id, seq: 1 }, 'event', { opId: 'o', at: 1 })], reason: 'exists', heldAt: 1 } as never), false);
    const src = fs.readFileSync(new URL('../../../../lib/flow/task-unit/store/sender.ts', import.meta.url), 'utf8');
    assert.match(src, /q\.ops\.some\(op=>op\.kind==='task\.kind'\)\)\{\s*s\.held\.delete/);
  } finally { close(); }
});

test('P1-2: an 일정 never holds 끝냄 or 진행률 — a stale device\'s 끝냄 is refused; 끝낸 일 leaves 일정 out', async () => {
  const owner = 'event-fix-p1-2';
  const { backend, a, b, close } = await twoDevices(owner);
  try {
    const id = newTaskId();
    await a.store.putTask(id, { title: '11:15 진료', sort_key: 'A', do_unit: 'day', do_date: TODAY, do_time: '11:15' });
    await sync(a.store, b.store);
    b.net.on = false;
    await b.store.setDone(id, true, TODAY);
    await commitKindSwitch({ store: a.store, id, toEvent: true, notify: quiet });
    await sync(a.store);
    b.net.on = true;
    await sync(b.store);
    const row = server(backend, owner, id);
    assert.ok(eventMarker(row.ext));
    assert.equal(row.status, 'open');
    assert.equal(row.percent, 0);
    // The rule itself (memory backend = SQL 20261215100000): only open · 0 · no day goes on an 일정.
    const ev = { ...row, ext: { event: { v: 1 } } } as TuTask;
    const set = (value: object) => decide(ev, { kind: 'task.set', id, opId: newOpId(), at: 1, base: ev.seq, group: 'done', value } as TuOp, 'dev', 1, null, {});
    assert.equal(set({ status: 'done', percent: 100, done_on: TODAY }).reason, 'shape');
    assert.equal(set({ status: 'open', percent: 45, done_on: null }).reason, 'shape');
    assert.notEqual(set({ status: 'open', percent: 0, done_on: null }).result, 'rejected');
    assert.equal(decide(ev, { kind: 'record.put', id, opId: newOpId(), at: 1, base: ev.seq, day: TODAY, percent: 100 } as TuOp, 'dev', 1, null, {}).reason, 'shape');
    // 끝낸 일: an 일정 stored done (an older app) is not listed.
    const doneEvent = { ...ev, status: 'done', done_on: TODAY } as TuTask;
    const items = planTodayDoneItems({ doneUnfiled: [{ task: doneEvent, depth: 0 }], doneFolders: [], doneRepeats: [], folders: [] });
    assert.equal(items.length, 0);
    const sql = fs.readFileSync(new URL('../../../../supabase/migrations/20261215100000_flowme_tu_event_done_guard_v1.sql', import.meta.url), 'utf8');
    assert.match(sql, /FLOWME-EVENT-DONE-BEGIN/);
  } finally { close(); }
});

test('P1-3: the switch says what it took off; 되돌리기 is in the sheet (first tap); 할 일로 바꾸기 never puts a 마감 back', async () => {
  assert.equal(toEventLossText({ status: 'done', percent: 100, done_on: TODAY, due_date: '2026-12-19' }), '마감·완료 표시를 뺐어요');
  assert.equal(toEventLossText({ status: 'open', percent: 0, done_on: null, due_date: '2026-12-19' }), '마감을 뺐어요');
  assert.equal(toEventLossText({ status: 'done', percent: 100, done_on: TODAY, due_date: null }), '완료 표시를 뺐어요');
  assert.equal(toEventLossText({ status: 'open', percent: 45, done_on: null, due_date: null }), '진행률을 뺐어요');
  assert.equal(toEventLossText({ status: 'open', percent: 0, done_on: null, due_date: null }), null);
  const owner = 'event-fix-p1-3';
  const { a, close } = await twoDevices(owner);
  try {
    const id = newTaskId();
    await a.store.putTask(id, { title: '보고서', sort_key: 'A', do_unit: 'day', do_date: TODAY, do_time: null, due_date: '2026-12-19' });
    await a.store.setProgress(id, 45, TODAY);
    const ops = toEventOps(a.store.getTask(id)!, () => ({ opId: newOpId(), at: tick() }));
    assert.deepEqual(ops.map(o => o.kind + (o.kind === 'task.set' ? ':' + o.group : '')), ['task.kind', 'task.set:done', 'task.set:due']);
    let done: { firstOpId: string; text: string; sub?: string } | null = null;
    await commitKindSwitch({ store: a.store, id, toEvent: true, onCommitted: d => { done = d; }, notify: quiet });
    assert.equal(done!.sub, '마감·진행률을 뺐어요');
    assert.equal(a.store.getTask(id)!.percent, 0);
    await commitKindSwitch({ store: a.store, id, toEvent: false, notify: quiet });
    assert.equal(a.store.getTask(id)!.due_date, null, '할 일로 바꾸기 alone leaves the 마감 off');
    const src = fs.readFileSync(new URL('./WhenSheet.tsx', import.meta.url), 'utf8');
    assert.match(src, /data-when-kind-undo/);
  } finally { close(); }
});

test('P1-4: moving a 여러 날 일정\'s 시작 keeps its length (one command, one undo); a receipt undo is never refused for the date', async () => {
  const owner = 'event-fix-p1-4';
  const { backend, a, close } = await twoDevices(owner);
  try {
    const id = newTaskId();
    await a.store.putTask(id, { title: '여행', sort_key: 'A', do_unit: 'day', do_date: '2026-12-14', do_time: null });
    await a.store.commitOps([kindOp(a.store.getTask(id)!, 'event', { opId: newOpId(), at: tick() }, '2026-12-16')]);
    const notes: { undo?: { firstOpId: string } }[] = [];
    assert.equal(await commitEventStart({ store: a.store, id, to: { do_unit: 'day', do_date: '2026-12-18' }, notify: s => notes.push(s) }), true);
    let row = a.store.getTask(id)!;
    assert.equal(row.do_date, '2026-12-18');
    assert.equal(eventMarker(row.ext)?.end, '2026-12-20');
    await sync(a.store);
    assert.equal(eventMarker(server(backend, owner, id).ext)?.end, '2026-12-20');
    await a.store.undo(notes[0].undo!);
    await sync(a.store);
    row = server(backend, owner, id);
    assert.equal(row.do_date, '2026-12-14');
    assert.equal(eventMarker(row.ext)?.end, '2026-12-16');
    // An older app moved the start past the end; 할 일로 바꾸기 then 되돌리기 brings the 일정 back (no 'date' refusal).
    await a.store.moveTask(id, { do_unit: 'day', do_date: '2026-12-18', do_time: null }, row.sort_key, TODAY);
    const sw: { undo?: { firstOpId: string } }[] = [];
    await commitKindSwitch({ store: a.store, id, toEvent: false, notify: s => sw.push(s) });
    await sync(a.store);
    await a.store.undo(sw[0].undo!);
    await sync(a.store);
    assert.ok(eventMarker(server(backend, owner, id).ext), 'the 일정 is back');
    assert.equal(a.store.getHeld().length, 0);
  } finally { close(); }
});

test('P1-5: what a switch needs loads before anything is saved, and a failed load is said quietly (never thrown)', () => {
  const src = fs.readFileSync(new URL('./WhenSheet.tsx', import.meta.url), 'utf8');
  assert.match(src, /import\('\.\/LineV21'\)/);
  assert.match(src, /useEffect\(\(\) => \{ if \(eventWrite && !store\.readOnly\) void preloadKindSwitch\(\); \}/);
  assert.match(src, /if \(!evMod\) \{ notify\(\{ text: KIND_OFFLINE_TEXT \}\); return false; \}/);
});

test('P1-6: 자세히 of an 일정 has no + 반복 or 하는 중으로; 복사 keeps the kind and the length', async () => {
  const base = { kind: 'task' as const, readOnly: false, subtasksShown: false, dueShown: false, repeatFrom: false, kindChip: false, emptyExtras: [] as string[], extrasLocked: false, hasLink: false };
  assert.ok(detailChips(base).some(c => c.key === 'repeat'));
  assert.ok(!detailChips({ ...base, noRepeat: true }).some(c => c.key === 'repeat'));
  const detail = fs.readFileSync(new URL('../today/TaskDetail.tsx', import.meta.url), 'utf8');
  assert.match(detail, /actions\?\.toOngoing && ongoingMenuNote\(taskRow, today\) !== null && rowMark\(taskRow\) !== 'event'/);
  const owner = 'event-fix-p1-6';
  const { a, close } = await twoDevices(owner);
  try {
    const id = newTaskId();
    await a.store.putTask(id, { title: '여행', sort_key: 'A', do_unit: 'day', do_date: '2026-12-14', do_time: null });
    await a.store.commitOps([kindOp(a.store.getTask(id)!, 'event', { opId: newOpId(), at: tick() }, '2026-12-16')]);
    const ops = transferTasks(a.store, [id], { when: { do_unit: 'day', do_date: '2026-12-20', do_time: null } }, 'copy', TODAY);
    const kind = ops.find(o => o.kind === 'task.kind') as Extract<TuOp, { kind: 'task.kind'; action: 'set' }> | undefined;
    assert.ok(kind, 'the copy carries task.kind');
    assert.equal(kind!.to, 'event');
    assert.equal(kind!.end, '2026-12-22', 'same length from the copy\'s start');
    await a.store.commitOps(ops);
    const copy = a.store.getTasks().find(t => t.id !== id && !t.deleted_at)!;
    assert.equal(eventMarker(copy.ext)?.end, '2026-12-22');
  } finally { close(); }
});

test('P1-7 / P2: the 끝 pick goes only on an 일정, and a kind another device changed first says so', async () => {
  const owner = 'event-fix-p1-7';
  const { backend, a, b, close } = await twoDevices(owner);
  try {
    const id = newTaskId();
    await a.store.putTask(id, { title: '여행', sort_key: 'A', do_unit: 'day', do_date: '2026-12-14', do_time: null });
    await a.store.commitOps([kindOp(a.store.getTask(id)!, 'event', { opId: newOpId(), at: tick() })]);
    await sync(a.store, b.store);
    // B makes it a 할 일 with a 마감; A, not yet read, picks an end: the server keeps B's (kept-other).
    await b.store.commitOps(toTaskOps(b.store.getTask(id)!, () => ({ opId: newOpId(), at: tick() })));
    await b.store.commitOps([{ kind: 'task.set', id, opId: newOpId(), at: tick(), base: b.store.getTask(id)!.seq, group: 'due', value: { due_date: '2026-12-20' } } as TuOp]);
    await sync(b.store);
    assert.equal(await commitEventEnd({ store: a.store, id, end: '2026-12-18', notify: quiet }), true);
    await sync(a.store);
    const row = server(backend, owner, id);
    assert.equal(eventMarker(row.ext), null, 'not made an 일정 again');
    assert.equal(row.due_date, '2026-12-20');
    assert.equal(isEventRow(a.store.getTask(id)!), false);
    assert.equal(a.store.getHeld().length, 0);
    // Now A has read it: the 끝 pick on a 할 일 says KIND_STALE_TEXT and sends nothing.
    const said: { text: string }[] = [];
    assert.equal(await commitEventEnd({ store: a.store, id, end: '2026-12-18', notify: s => said.push(s) }), false);
    assert.equal(said[0].text, KIND_STALE_TEXT);
    const sender = fs.readFileSync(new URL('../../../../lib/flow/task-unit/store/sender.ts', import.meta.url), 'utf8');
    assert.match(sender, /if\(q\.ops\[i\]\?\.kind==='task\.kind'\)s\.meta\.kindStale=/);
  } finally { close(); }
});

test('P2-8: a parent\'s progress does not count an 일정 under it', () => {
  const t = (id: string, over: Partial<TuTask>): TuTask => ({
    id, title: id, memo: null, parent_id: null, folder_id: null, do_unit: 'day', do_date: TODAY, do_time: null, due_date: null,
    status: 'open', percent: 0, done_on: null, sort_key: id, seq: 1, groups: {}, ext: {}, own_values: {}, deleted_at: null,
    delete_batch: null, created_at: '', updated_at: '', first_date: TODAY, postpone_count: 0, notify_off: false, origin: null,
    moved_by_hand: false, wait_since: null, repeat_from: null, ...over,
  } as unknown as TuTask);
  const parent = t('p', {}), child = t('c', { parent_id: 'p', do_date: '2026-12-15', ext: { event: { v: 1 } } });
  const parentLine = (rows: TuTask[]) => [...buildTaskBlocks(rows, []).values()].flatMap(b => b.unfiled).find(l => l.task.id === 'p');
  const line = parentLine([parent, child]);
  assert.ok(line, 'parent line found');
  assert.equal(line!.otherDaySubtasks, undefined, "no '다른 날 1'");
  assert.equal(line!.subtaskCount, undefined, "no '하위 0/1'");
  // The same child as a 할 일 still counts (the rule is the kind, not the day).
  const asTask = parentLine([parent, { ...child, ext: {} }]);
  assert.equal(asTask!.otherDaySubtasks, 1);
  assert.deepEqual(asTask!.subtaskCount, { done: 0, total: 1 });
});

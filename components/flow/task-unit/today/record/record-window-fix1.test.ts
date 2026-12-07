// fix1 P0-1 (Codex QA 12/8, reply10 · reply47): the record window holds, per part, what it had when its editing started and
// sends only a part that changed since, with that version as its base. Another device's 회고 · 지난 글 · 메모 written in
// between is never written over: an untouched part goes nowhere, a touched one meets the server's version check.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newTaskId } from '../../../../../lib/flow/task-unit/model/ids';
import type { TuOpenValue } from '../../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../../lib/flow/task-unit/store/idb';
import { recordNoteOp } from './record-model';
import { gatherRecords, lineOpened, planWindow } from './record-window';

const owner = 'synthetic-record-window-fix1', now = Date.UTC(2026, 11, 8, 3);
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
async function device(server: TuMemoryBackend) {
  const local = new Map<string, string>();
  return createTuStore({ owner, open, database: memoryDatabase({ durable: true }), tabs: {},
    storage: { getItem: k => local.get(k) ?? null, setItem: (k, v) => { local.set(k, v); }, removeItem: k => { local.delete(k); } },
    transport: async req => server.handle(owner, req), autoSync: false, now: () => now, online: () => true, wait: async () => {} });
}
const sync = async (...stores: { flush(): Promise<void> }[]) => { for (const s of stores) { await s.flush(); await s.flush(); } };
const note = (store: Awaited<ReturnType<typeof device>>, id: string, day: string, values: Record<string, string>) =>
  store.commitRecordCommands([[recordNoteOp('task', id, day, lineOpened(store, id, day).version, values, true)!]]);

test('P0-1 phone: a 회고 opened and closed untouched sends nothing; another device\'s text and feel stay', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const pc = await device(server), phone = await device(server);
  try {
    const t = newTaskId(), DAY = '2026-12-07';
    await pc.putTask(t, { do_unit: 'day', do_date: DAY, do_time: null, folder_id: null, parent_id: null, sort_key: 'K', title: '발표 자료 만들기' });
    await pc.setDone(t, true, DAY);
    await note(pc, t, DAY, { feel: 'easy', note: '처음 회고' });
    await sync(pc, phone);
    // The phone opens 12/7's 회고: what the window shows is what it holds.
    const opened = lineOpened(phone, t, DAY);
    const retro = { id: t, day: DAY, feel: opened.fields.feel ?? null, note: opened.fields.note ?? '', opened };
    assert.deepEqual([retro.feel, retro.note], ['easy', '처음 회고']);
    // Meanwhile the PC rewrites the 회고, and the phone learns it before closing.
    await note(pc, t, DAY, { feel: 'hard', note: 'PC가 고친 회고' });
    await sync(pc, phone);
    const plan = planWindow(phone, { rootId: t, today: '2026-12-08', opened: {}, lines: gatherRecords(phone, t, '2026-12-08'), edit: { steps: {}, retro } });
    assert.deepEqual(plan.commands, [], 'closing without touching the 회고 writes nothing');
    // Touching it goes with the version it opened with: the server keeps the PC's row.
    const typed = planWindow(phone, { rootId: t, today: '2026-12-08', opened: {}, lines: [], edit: { steps: {}, retro: { ...retro, note: '폰에서 덧붙임' } } });
    assert.equal(typed.commands.length, 1);
    assert.equal((typed.commands[0][0] as { expected: string | null }).expected, opened.version, 'the base is the version the window opened with');
    await phone.commitRecordCommands(typed.commands);
    await sync(phone, pc);
    for (const s of [pc, phone]) assert.deepEqual(lineOpened(s, t, DAY).fields, { feel: 'hard', note: 'PC가 고친 회고' }, 'the other device\'s 회고 is kept');
  } finally { pc.close(); phone.close(); }
});

test('P0-1 PC: an earlier line and the memo being fixed meet another device\'s change; neither is written over', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const pc = await device(server), other = await device(server);
  try {
    const t = newTaskId(), DAY = '2026-12-06', TODAY = '2026-12-08';
    await other.putTask(t, { do_unit: 'day', do_date: TODAY, do_time: null, folder_id: null, parent_id: null, sort_key: 'K', title: '보고서' });
    await other.setMemo(t, '처음 메모');
    await note(other, t, DAY, { note: '서론 정리' });
    await sync(other, pc);
    // The PC opens the window: the memo as shown (with the task's seq), then taps the 12/6 line to fix it.
    const memoOpened = { text: pc.getTask(t)!.memo ?? '', base: pc.getTask(t)!.seq };
    const line = gatherRecords(pc, t, TODAY).find(l => l.day === DAY)!;
    const pastOpened = { id: line.id, day: line.day, fields: line.fields, version: line.version };
    // The other device changes both while the PC types.
    await note(other, t, DAY, { feel: 'easy', note: '다른 기기가 고친 줄' });
    await other.setMemo(t, '다른 기기 메모');
    await sync(other, pc);
    const plan = planWindow(pc, { rootId: t, today: TODAY, opened: {}, lines: gatherRecords(pc, t, TODAY), edit: { steps: {},
      memo: { opened: memoOpened.text, text: 'PC 메모', base: memoOpened.base },
      past: { [line.key]: { note: 'PC가 고친 줄', opened: pastOpened } } } });
    const past = plan.commands.flat().find(op => op.kind === 'note.put') as { expected: string | null; values: Record<string, string> };
    assert.equal(past.expected, line.version, 'the line goes with the version its editing started from');
    assert.deepEqual(past.values, { note: 'PC가 고친 줄' }, 'over the fields it started from, not the other device\'s feel');
    const memo = plan.commands.flat().find(op => op.kind === 'task.set') as { base: number };
    assert.equal(memo.base, memoOpened.base, 'the memo goes with the seq it was shown at');
    await pc.commitRecordCommands(plan.commands);
    await sync(pc, other);
    for (const s of [pc, other]) assert.deepEqual(lineOpened(s, t, DAY).fields, { feel: 'easy', note: '다른 기기가 고친 줄' }, 'the other line is kept');
    assert.equal(other.getTask(t)!.memo, '다른 기기 메모', 'the other memo is kept on the server');
    assert.ok(pc.getConflicts().some(c => c.entity_id === t && c.grp === 'memo'), 'the PC gets the usual memo conflict to choose from');
  } finally { pc.close(); other.close(); }
});

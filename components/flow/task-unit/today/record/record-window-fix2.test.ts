// fix2 (Codex closure 12/8, reply68): after a save in the middle (pagehide), only what that save sent gets a new starting
// point. A part it did not send keeps what it held when the window opened, so 완료 never takes another device's line, read
// in between, for this window's and writes over it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newTaskId } from '../../../../../lib/flow/task-unit/model/ids';
import type { TuOpenValue } from '../../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../../lib/flow/task-unit/store/idb';
import { recordNoteOp } from './record-model';
import { gatherRecords, lineOpened, openStep, planWindow, stepsAfterSave } from './record-window';

const owner = 'synthetic-record-window-fix2', now = Date.UTC(2026, 11, 8, 3), TODAY = '2026-12-08';
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
async function device(server: TuMemoryBackend) {
  const local = new Map<string, string>();
  return createTuStore({ owner, open, database: memoryDatabase({ durable: true }), tabs: {},
    storage: { getItem: k => local.get(k) ?? null, setItem: (k, v) => { local.set(k, v); }, removeItem: k => { local.delete(k); } },
    transport: async req => server.handle(owner, req), autoSync: false, now: () => now, online: () => true, wait: async () => {} });
}
type Store = Awaited<ReturnType<typeof device>>;
const sync = async (...stores: Store[]) => { for (const s of stores) { await s.flush(); await s.flush(); } };
const note = (store: Store, id: string, day: string, values: Record<string, string>) =>
  store.commitRecordCommands([[recordNoteOp('task', id, day, lineOpened(store, id, day).version, values, true)!]]);

test('fix2 (reply68): memo saved on pagehide, then 완료 — today\'s line the window never touched stays the other device\'s', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const pc = await device(server), other = await device(server);
  try {
    const t = newTaskId();
    await pc.putTask(t, { do_unit: 'day', do_date: TODAY, do_time: null, folder_id: null, parent_id: null, sort_key: 'K', title: '발표 자료 만들기' });
    await sync(pc, other);
    // The PC opens the window (no line for today yet) and fixes only the memo.
    const opened = { [t]: openStep(pc, t, TODAY)! };
    const steps = { [t]: { amount: opened[t].amount, note: opened[t].fields.note ?? '' } };
    const base = pc.getTask(t)!.seq;
    // Another device writes today's line and feel; the PC learns it while its window stays open.
    await note(other, t, TODAY, { note: '다른 기기의 오늘 글', feel: 'hard' });
    await sync(other, pc);
    // pagehide: the memo alone goes.
    const mid = planWindow(pc, { rootId: t, today: TODAY, opened, lines: gatherRecords(pc, t, TODAY),
      edit: { steps, memo: { opened: '', text: '내가 고친 메모만', base } } });
    assert.deepEqual(mid.kinds.map(k => k.kind), ['memo']);
    await pc.commitRecordCommands(mid.commands);
    const after = stepsAfterSave(pc, opened, mid, TODAY);
    assert.deepEqual([after[t].fields, after[t].noteVersion], [opened[t].fields, opened[t].noteVersion], 'the unsent line keeps its start');
    // The earlier rule (every step read again from the store) took the other device's line as the start: 완료 then sent a
    // note.put over it with the feel alone (the line's text gone).
    const reread = planWindow(pc, { rootId: t, today: TODAY, opened: { [t]: openStep(pc, t, TODAY)! }, lines: gatherRecords(pc, t, TODAY),
      edit: { steps, memo: { opened: '내가 고친 메모만', text: '내가 고친 메모만', base } } });
    assert.deepEqual(reread.commands.flat().map(op => op.kind), ['note.put'], 'control: the old start writes the line over');
    // 완료 with the same screen sends nothing more.
    const end = planWindow(pc, { rootId: t, today: TODAY, opened: after, lines: gatherRecords(pc, t, TODAY),
      edit: { steps, memo: { opened: '내가 고친 메모만', text: '내가 고친 메모만', base } } });
    assert.deepEqual(end.commands, []);
    await sync(pc, other);
    for (const s of [pc, other]) assert.deepEqual(lineOpened(s, t, TODAY).fields, { note: '다른 기기의 오늘 글', feel: 'hard' });
    assert.equal(other.getTask(t)!.memo, '내가 고친 메모만');
  } finally { pc.close(); other.close(); }
});

test('fix2: a number and a line this save sent start again from what it sent; the line\'s version is the sent op', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const pc = await device(server);
  try {
    const t = newTaskId();
    await pc.putTask(t, { do_unit: 'day', do_date: TODAY, do_time: null, folder_id: null, parent_id: null, sort_key: 'K', title: '보고서' });
    await sync(pc);
    const opened = { [t]: openStep(pc, t, TODAY)! };
    const mid = planWindow(pc, { rootId: t, today: TODAY, opened, lines: gatherRecords(pc, t, TODAY),
      edit: { steps: { [t]: { amount: 60, note: 'PC 줄' } } } });
    assert.deepEqual(mid.kinds.map(k => k.kind).sort(), ['line', 'root-value']);
    await pc.commitRecordCommands(mid.commands);
    const after = stepsAfterSave(pc, opened, mid, TODAY);
    const sentLine = mid.commands.flat().find(op => op.kind === 'note.put')!;
    assert.equal(after[t].amount, 60);
    assert.deepEqual([after[t].fields, after[t].noteVersion], [{ note: 'PC 줄' }, sentLine.opId]);
    // Nothing changed since: 완료 sends nothing.
    const end = planWindow(pc, { rootId: t, today: TODAY, opened: after, lines: gatherRecords(pc, t, TODAY),
      edit: { steps: { [t]: { amount: 60, note: 'PC 줄' } } } });
    assert.deepEqual(end.commands, []);
  } finally { pc.close(); }
});

// 끝낼 때 한 줄 v2 · 내 할 일 미니바: the pure rules, the feel field on notes v2 (switch on, as the server will be after the
// migration), the device-local ignore count, and the SQL files.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  decideFinishPrompt, FINISH_BURST_MS, FINISH_DAY_OFF_TEXT, FINISH_FEEL_WRITE, finishArrowIndex, finishEngaged, finishEnterSaves,
  FINISH_SAVE_FAILED, finishDock, finishIgnored, finishMemoryFor, finishNoteOp, finishPlacement, finishTypedNoteOp, finishUndoNoteOp, runFinishUndo, freshFinishClock, readFinishAsk, readFinishMemory, writeFinishAsk,
  writeFinishMemory, type FinishCheck, type FinishClock, type FinishMemory, type FinishStorage,
} from './finish-prompt';
import { submittedDetail } from './held-text';
import { buildTaskProgressTimeline } from './progress-notes';
import { buildTaskText } from '../export/text';
import { newBatchId, newCmdId, newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { isValidRecordValues, nextRecordValues, readRecordValues, recordNoteLine, RECORD_KEYS } from '../model/record-extra';
import type { RecordNote } from '../model/stage3';
import type { TuRows, TuTask } from '../model/types';
import { isTuApplyResult, isTuOp } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';

const DAY = '2026-11-30', NEXT = '2026-12-01';
const CLOCK = Date.parse(DAY + 'T03:00:00Z');
const OWNER = 'finish-note-v2-20261130-synthetic';
const check = (now: number, over: Partial<FinishCheck> = {}): FinishCheck => ({ now, day: DAY, quiet: false, ask: true, canSave: true, ...over });
const note = (taskId: string, fields: Record<string, string>, version = 'v1', deleted = false): RecordNote => ({ target_type: 'task', target_id: taskId,
  day: DAY, fields, version, device_id: 'd', at_ms: CLOCK, seq: 3, created_at: '', updated_at: '', deleted_at: deleted ? 'x' : null });

/** Runs checks through the rules like D4Snackbar does; returns which ones got the bar. */
function run(times: readonly (number | [number, Partial<FinishCheck>])[], memory: FinishMemory | null = null) {
  let clock: FinishClock = freshFinishClock();
  return times.map(t => {
    const [now, over] = Array.isArray(t) ? t : [t, {}];
    const d = decideFinishPrompt(memory, clock, check(now, over));
    clock = d.clock;
    return d.show ? 'bar' : d.burst ? 'burst' : 'snack';
  });
}

test('switch: the feel is on in this build (안 1 approved); the note write stays on', () => {
  assert.equal(FINISH_FEEL_WRITE, true);
});

test('show / no show: one check of a task shows; a repeat or 하위 할 일 (quiet), the setting off, or nothing to save with does not', () => {
  assert.deepEqual(run([0]), ['bar']);
  assert.deepEqual(run([[0, { quiet: true }]]), ['snack']);
  assert.deepEqual(run([[0, { ask: false }]]), ['snack']);
  assert.deepEqual(run([[0, { canSave: false }]]), ['snack']);
  assert.deepEqual(run([0], { day: DAY, ignores: 3, off: true }), ['snack'], 'the day is off');
});

test('burst: a second check within 3 s closes the bar and none shows until the checks stop for 3 s; quiet checks count too; no ignore', () => {
  assert.deepEqual(run([0, 1000, 2500, 5400, 9000]), ['bar', 'burst', 'burst', 'burst', 'bar']);
  assert.deepEqual(run([0, [2000, { quiet: true }], 4500]), ['bar', 'burst', 'burst'], 'a repeat round in between keeps the burst going');
  assert.deepEqual(run([0, FINISH_BURST_MS]), ['bar', 'bar'], 'exactly 3 s later is a new check');
  const d = decideFinishPrompt(null, { lastCheck: 0, burstUntil: 0 }, check(500));
  assert.deepEqual(d.memory, { day: DAY, ignores: 0, off: false }, 'a burst does not count as an ignore');
});

test('3 ignores in a row → "오늘은 더 묻지 않을게요" once, off for the rest of the day; a chip or a line resets; the next day starts over', () => {
  let m: FinishMemory | null = null;
  const ignore = () => { const r = finishIgnored(m, DAY); m = r.memory; return r.announce; };
  assert.deepEqual([ignore(), ignore()], [false, false]);
  m = finishEngaged(m, DAY);
  assert.deepEqual(m, { day: DAY, ignores: 0, off: false });
  assert.deepEqual([ignore(), ignore(), ignore()], [false, false, true]);
  assert.equal(FINISH_DAY_OFF_TEXT, '오늘은 더 묻지 않을게요');
  assert.equal(ignore(), false, 'announced once');
  assert.deepEqual(run([0], m), ['snack'], 'the 4th check that day: no bar');
  assert.deepEqual(finishMemoryFor(m, NEXT), { day: NEXT, ignores: 0, off: false });
  const tomorrow = decideFinishPrompt(m, freshFinishClock(), check(0, { day: NEXT }));
  assert.equal(tomorrow.show, true, 'the next day asks again');
});

test('device storage: per account, never throws, bad data reads as none; the setting defaults to on', () => {
  const map = new Map<string, string>();
  const storage: FinishStorage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); } };
  assert.equal(readFinishMemory(storage, 'a'), null);
  writeFinishMemory(storage, 'a', { day: DAY, ignores: 2, off: false });
  assert.deepEqual(readFinishMemory(storage, 'a'), { day: DAY, ignores: 2, off: false });
  assert.equal(readFinishMemory(storage, 'b'), null, 'another account on the same device starts fresh');
  map.set([...map.keys()][0], '{"day":1}');
  assert.equal(readFinishMemory(storage, 'a'), null);
  assert.equal(readFinishAsk(storage, 'a'), true);
  writeFinishAsk(storage, 'a', false);
  assert.equal(readFinishAsk(storage, 'a'), false);
  writeFinishAsk(storage, 'a', true);
  assert.equal(readFinishAsk(storage, 'a'), true);
  const broken: FinishStorage = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('quota'); } };
  assert.doesNotThrow(() => writeFinishMemory(broken, 'a', { day: DAY, ignores: 1, off: false }));
  assert.doesNotThrow(() => writeFinishAsk(broken, 'a', false));
  assert.equal(readFinishMemory(broken, 'a'), null);
  assert.equal(readFinishAsk(broken, 'a'), true);
  assert.equal(readFinishAsk(null, 'a'), true);
});

test('IME guard: Enter saves only after composing ends; ←/→ wrap between the bar buttons', () => {
  assert.equal(finishEnterSaves({ key: 'Enter' }), true);
  assert.equal(finishEnterSaves({ key: 'Enter', isComposing: true }), false);
  assert.equal(finishEnterSaves({ key: 'Enter', keyCode: 229 }), false);
  assert.equal(finishEnterSaves({ key: 'Enter', nativeEvent: { isComposing: true } }), false);
  assert.equal(finishEnterSaves({ key: 'Enter' }, true), false, 'tracked compositionstart without end');
  assert.equal(finishEnterSaves({ key: 'Process' }), false);
  assert.equal(finishEnterSaves({ key: 'a' }), false);
  assert.deepEqual([finishArrowIndex(0, 4, 'ArrowRight'), finishArrowIndex(3, 4, 'ArrowRight'), finishArrowIndex(0, 4, 'ArrowLeft'),
    finishArrowIndex(1, 4, 'Tab')], [1, 0, 3, null]);
});

test('note command: the existing note.put on that day, carrying the other field; switch off ignores the feel', () => {
  const id = newTaskId();
  assert.equal(finishNoteOp([], id, DAY, { feel: 'hard' }, { feelWrite: false }), null, 'switch off: a feel writes nothing');
  const first = finishNoteOp([], id, DAY, { note: '  영수증\n정리  ' }) as Extract<TuOp, { kind: 'note.put' }>;
  assert.equal(first.kind, 'note.put');
  assert.deepEqual([first.target, first.day, first.expected, first.values], ['task', DAY, null, { note: '영수증 정리' }]);
  const rows = [note(id, { note: '영수증 정리', feel: 'hard' }, 'v7')];
  const keep = finishNoteOp(rows, id, DAY, { note: '30분 더 걸림' }) as Extract<TuOp, { kind: 'note.put' }>;
  assert.deepEqual([keep.expected, keep.values], ['v7', { note: '30분 더 걸림', feel: 'hard' }], 'a note keeps the feel already there');
  const on = finishNoteOp([note(id, { note: '영수증 정리' })], id, DAY, { feel: 'easy' }, { feelWrite: true }) as Extract<TuOp, { kind: 'note.put' }>;
  assert.deepEqual(on.values, { note: '영수증 정리', feel: 'easy' });
  assert.equal(finishNoteOp([note(id, { feel: 'easy' })], id, DAY, { feel: 'easy' }, { feelWrite: true }), null, 'same: nothing to send');
  const emptied = finishNoteOp([note(id, { note: '영수증 정리' })], id, DAY, { note: '   ' });
  assert.equal(emptied?.kind, 'note.delete', 'emptying the only field deletes the row (notes v2 rule)');
  assert.equal(finishNoteOp([], id, DAY, { note: '한 줄' }, { writeNotes: false }), null);
  assert.ok(isTuOp(first) && isTuOp(on));
});

test('undo semantics: unchecking removes the feel this bar chose and keeps the note', () => {
  const id = newTaskId();
  const both = finishUndoNoteOp([note(id, { note: '영수증 정리', feel: 'hard' })], id, DAY, 'hard') as Extract<TuOp, { kind: 'note.put' }>;
  assert.deepEqual(both.values, { note: '영수증 정리' });
  assert.equal(finishUndoNoteOp([note(id, { feel: 'hard' })], id, DAY, 'hard')?.kind, 'note.delete');
  assert.equal(finishUndoNoteOp([note(id, { feel: 'ok' })], id, DAY, 'hard'), null, 'changed since (자세히): left alone');
  assert.equal(finishUndoNoteOp([note(id, { note: '한 줄' })], id, DAY, null), null, 'no chip chosen: the note stays as it is');
});

test('registry: feel is easy | ok | hard on the notes v2 fields, read as 수월/적당/힘듦 before the note', () => {
  assert.equal(RECORD_KEYS.feel.type, 'choice');
  for (const ok of [{ feel: 'easy' }, { feel: 'ok' }, { feel: 'hard', note: '한 줄' }]) assert.equal(isValidRecordValues(ok, { allowNull: false }), true);
  for (const bad of [{ feel: 'great' }, { feel: '' }, { feel: 1 }, { feel: ['hard'] }, { feel: 'HARD' }]) assert.equal(isValidRecordValues(bad), false);
  assert.deepEqual(readRecordValues({ feel: 'great', note: '한 줄' }), { note: '한 줄' });
  assert.deepEqual(nextRecordValues({ note: '한 줄' }, 'feel', 'hard'), { note: '한 줄', feel: 'hard' });
  assert.deepEqual(nextRecordValues({ note: '한 줄', feel: 'hard' }, 'note', '고침'), { note: '고침', feel: 'hard' }, '자세히 note edit keeps the feel');
  assert.deepEqual(nextRecordValues({ feel: 'hard' }, 'feel', 'nope'), null);
  assert.equal(recordNoteLine({ feel: 'hard', note: '영수증 정리하다 30분 더 걸림' }), '힘듦 · 영수증 정리하다 30분 더 걸림');
  assert.equal(recordNoteLine({ feel: 'easy' }), '수월');
  assert.equal(recordNoteLine({}), null);
  const op = { kind: 'note.put', id: 'x', opId: 'o', at: 1, target: 'task', day: DAY, expected: null, values: { note: '한 줄', feel: 'ok' } } as TuOp;
  assert.equal(submittedDetail(op), '오늘 한 것: 한 줄\n어땠는지: 적당');
});

const task = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: '장보기', sort_key: 'M', groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'done', percent: 100, done_on: DAY, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over });

test('where it shows: 자세히 date line "11/30 · 힘듦 · …" and the TXT export (feel only too)', () => {
  const a = task('t-a'), b = task('t-b', { title: '세탁기 돌리기' });
  const notes = [note(a.id, { feel: 'hard', note: '영수증 정리하다 30분 더 걸림' }), note(b.id, { feel: 'easy' })];
  const line = buildTaskProgressTimeline(a, [], DAY, notes);
  assert.deepEqual(line.map(e => [e.dayLabel, e.note]), [['11/30', '힘듦 · 영수증 정리하다 30분 더 걸림']]);
  assert.deepEqual(buildTaskProgressTimeline(b, [], DAY, notes).map(e => e.note), ['수월']);
  const rows: TuRows = { tasks: [a, b], folders: [], dayRecords: [], recordNotes: notes };
  const text = buildTaskText({ rows, today: DAY, scope: { kind: 'all' } }).text;
  assert.match(text, /- 2026-11-30 · 장보기 · 힘듦 · 영수증 정리하다 30분 더 걸림/);
  assert.match(text, /- 2026-11-30 · 세탁기 돌리기 · 수월/);
});

test('in-memory server with the switch on: feel lands on the same tu_record_notes_v1 row; anything else is refused like SQL will', () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const apply = (ops: TuOp[]) => {
    const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: 'device-fn-1',
      commands: [{ cmdId: newCmdId(), ops }] } });
    assert.ok(isTuApplyResult(r) && r.ok);
    return r.value.results.map(x => x.result);
  };
  const id = newTaskId();
  assert.deepEqual(apply([{ kind: 'task.put', id, opId: newOpId(), at: CLOCK, row: { title: '장보기', do_unit: 'day', do_date: DAY, sort_key: 'M' } }]), ['applied']);
  const feel = finishNoteOp([], id, DAY, { feel: 'hard' }, { feelWrite: true, at: CLOCK })!;
  assert.deepEqual(apply([feel]), ['applied']);
  const rows = () => backend.inspectBackup(OWNER).rows.recordNotes ?? [];
  assert.deepEqual(rows().map(n => [n.target_type, n.target_id, n.day, n.fields]), [['task', id, DAY, { feel: 'hard' }]]);
  const both = finishNoteOp(rows(), id, DAY, { note: '영수증 정리' }, { feelWrite: true, at: CLOCK })!;
  assert.deepEqual(apply([both]), ['applied']);
  assert.deepEqual(rows()[0].fields, { feel: 'hard', note: '영수증 정리' });
  const bad = { kind: 'note.put', id, opId: newOpId(), at: CLOCK, target: 'task', day: DAY, expected: rows()[0].version, values: { feel: 'great' } };
  assert.equal(isTuOp(bad), false);
  assert.deepEqual(apply([bad as TuOp]), ['rejected']);
  const undo = finishUndoNoteOp(rows(), id, DAY, 'hard', { at: CLOCK })!;
  assert.deepEqual(apply([undo]), ['applied']);
  assert.deepEqual(rows()[0].fields, { note: '영수증 정리' }, 'unchecking took the feel away, the note stays');
});

const finishCurrentNote = (rows: readonly RecordNote[], id: string) => rows.find(n => n.target_id === id && n.day === DAY && !n.deleted_at)?.fields.note;

async function withStore(work: (store: TuActiveStore, backend: TuMemoryBackend) => Promise<void>) {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => backend.handle(OWNER, req), wait: async () => {},
  });
  try { await work(store, backend); } finally { store.close(); }
}

test('bar 되돌리기 on a store: the check undoes by its own target after the chip and the line; the feel goes, the note stays', async () => {
  await withStore(async (store, backend) => {
    const id = newTaskId();
    await store.putTask(id, { title: '장보기', do_unit: 'day', do_date: DAY, sort_key: 'M', folder_id: null, parent_id: null });
    await store.flush();
    await store.setDone(id, true, DAY);
    const peek = store.peekUndo?.();
    assert.ok(peek?.firstOpId && peek.ids.length === 1 && peek.ids[0] === id, 'the check is the last command, with its first op id');
    const target = { firstOpId: peek!.firstOpId! };
    await store.commitOps([finishNoteOp(store.getRecordNotes(), id, DAY, { feel: 'hard' }, { feelWrite: true })!]);
    await store.commitOps([finishNoteOp(store.getRecordNotes(), id, DAY, { note: '영수증 정리' }, { feelWrite: true })!]);
    assert.equal(store.canUndoCommand(target), true, 'a later note does not block undoing the check');
    await store.undo(target);
    await store.commitOps([finishUndoNoteOp(store.getRecordNotes(), id, DAY, 'hard')!]);
    assert.equal(store.getTask(id)?.status, 'open');
    await store.flush();
    const server = backend.inspectBackup(OWNER).rows;
    assert.equal(server.tasks.find(t => t.id === id)?.status, 'open');
    assert.deepEqual(server.recordNotes?.find(n => n.target_id === id)?.fields, { note: '영수증 정리' });
  });
});

test('PC dock (Codex 12/01): inside the list column, 24px from its right edge, min(440, column − 48) wide, never off the viewport', () => {
  const box = (vw: number, d: { right: number; width: number }) => [vw - d.right - d.width, vw - d.right];
  const at1280 = finishDock({ left: 200, right: 680 }, 1280)!;
  assert.deepEqual(at1280, { right: 624, width: 432 });
  assert.deepEqual(box(1280, at1280), [224, 656], 'the 1280px case that sat at x=−264..176 now sits in the column 200..680');
  assert.deepEqual(finishDock({ left: 200, right: 1000 }, 1440), { right: 464, width: 440 });
  const wide = finishDock({ left: 200, right: 1400 }, 1280)!;
  assert.deepEqual(box(1280, wide), [832, 1272], 'a column past the viewport: the bar stays 8px inside');
  assert.equal(finishDock({ left: 200, right: 420 }, 1280), null, 'too narrow: the phone placement');
  assert.equal(finishDock(null, 1280), null);
  for (const [l, r, vw] of [[0, 600, 600], [-300, 500, 1024], [100, 2000, 1920]]) {
    const d = finishDock({ left: l, right: r }, vw);
    if (d) { const [x0, x1] = box(vw, d); assert.ok(x0 >= 8 && x1 <= vw - 8 && x0 >= l && x1 <= r, [l, r, vw].join()); }
  }
});

test('되돌리기 while writing (Codex 12/01): the typed line is saved first, then the check and the feel go; the line stays', async () => {
  await withStore(async (store, backend) => {
    const id = newTaskId();
    await store.putTask(id, { title: '장보기', do_unit: 'day', do_date: DAY, sort_key: 'M', folder_id: null, parent_id: null });
    await store.setDone(id, true, DAY);
    const target = { firstOpId: store.peekUndo!()!.firstOpId! };
    await store.commitOps([finishNoteOp(store.getRecordNotes(), id, DAY, { feel: 'hard' })!]);
    assert.equal(finishTypedNoteOp(store.getRecordNotes(), id, DAY, '   '), null, 'empty field: nothing');
    assert.equal(finishTypedNoteOp(store.getRecordNotes(), id, DAY, null), null, 'not writing: nothing');
    // FinishBar.undoCheck: typed line → undo the check → this bar's feel.
    await store.commitOps([finishTypedNoteOp(store.getRecordNotes(), id, DAY, '영수증 정리하다 30분 더')!]);
    await store.undo(target);
    await store.commitOps([finishUndoNoteOp(store.getRecordNotes(), id, DAY, 'hard')!]);
    await store.flush();
    const rows = backend.inspectBackup(OWNER).rows;
    assert.equal(rows.tasks.find(t => t.id === id)?.status, 'open');
    assert.deepEqual(rows.recordNotes?.find(n => n.target_id === id)?.fields, { note: '영수증 정리하다 30분 더' });
  });
  const src = fs.readFileSync(path.resolve(__dirname, '../../../../components/flow/task-unit/today/FinishBar.tsx'), 'utf8');
  const undo = src.slice(src.indexOf('async function undoCheck'));
  assert.ok(undo.indexOf('finishTypedNoteOp(') > 0 && undo.indexOf('finishTypedNoteOp(') < undo.indexOf('store.undo(target.undo)'), 'the bar saves the typed line before the undo');
  assert.ok(src.includes("finishPlacement(ws?.getAttribute('data-v4-layout'), column?.getBoundingClientRect()"), 'docks to the list column');
});

test('되돌리기 when the typed line cannot be saved (Codex r2): nothing is undone; the bar keeps the text and says so', async () => {
  const steps: string[] = [];
  const run = (saved: boolean, undoThrows = false) => runFinishUndo({
    saveTyped: async () => { steps.push('save'); return saved; },
    undoCheck: async () => { steps.push('undo'); if (undoThrows) throw new Error('kept-other'); },
    removeFeel: () => { steps.push('feel'); },
  });
  assert.equal(await run(false), 'save-failed');
  assert.deepEqual(steps.splice(0), ['save'], 'a failed save: no undo, the feel stays');
  assert.equal(await run(true), 'undone');
  assert.deepEqual(steps.splice(0), ['save', 'undo', 'feel']);
  assert.equal(await run(true, true), 'undo-failed');
  assert.deepEqual(steps.splice(0), ['save', 'undo'], 'the check could not be undone: the feel stays too');
  assert.equal(FINISH_SAVE_FAILED, '저장하지 못했어요.');
  // A store whose local write fails (IndexedDB quota): the check stays done, and the typed text is still the bar's to retry.
  await withStore(async store => {
    const id = newTaskId();
    await store.putTask(id, { title: '장보기', do_unit: 'day', do_date: DAY, sort_key: 'M', folder_id: null, parent_id: null });
    await store.setDone(id, true, DAY);
    const target = { firstOpId: store.peekUndo!()!.firstOpId! };
    const op = finishTypedNoteOp(store.getRecordNotes(), id, DAY, '영수증 정리하다 30분 더')!;
    const result = await runFinishUndo({
      saveTyped: () => Promise.reject(new DOMException('quota', 'QuotaExceededError')).then(() => true, () => false),
      undoCheck: () => store.undo(target), removeFeel: () => {},
    });
    assert.equal(result, 'save-failed');
    assert.equal(store.getTask(id)?.status, 'done', 'still done: nothing was undone');
    assert.equal(store.canUndoCommand(target), true, 'the retry can still undo it');
    assert.deepEqual(await runFinishUndo({ saveTyped: () => store.commitOps([op]).then(() => true, () => false),
      undoCheck: () => store.undo(target), removeFeel: () => {} }), 'undone');
    assert.equal(store.getTask(id)?.status, 'open');
    assert.equal(finishCurrentNote(store.getRecordNotes(), id), '영수증 정리하다 30분 더');
  });
  const src = fs.readFileSync(path.resolve(__dirname, '../../../../components/flow/task-unit/today/FinishBar.tsx'), 'utf8').replace(/\r/g, '');
  const undo = src.slice(src.indexOf('async function undoCheck'), src.indexOf('// 4 s, then down'));
  assert.ok(undo.includes("if (result === 'save-failed') { saveFailed(); return; }"), 'failed save: the bar stays');
  assert.ok(undo.indexOf("saveFailed(); return;") < undo.indexOf('ended.current = true'), 'it returns before the bar is ended');
  assert.ok(undo.includes(', false),'), 'the failure is shown in the bar, not as a notice that the next one replaces');
  assert.ok(src.includes('role="alert" data-v4-finish-error=""'));
  const save = src.slice(src.indexOf('async function saveLine'), src.indexOf('function removeChosenFeel'));
  assert.ok(save.indexOf('if (!ok) { saveFailed(); return; }') < save.indexOf("finish('closed')"), '남기기 keeps the text on a failed save too');
});

test('store (Codex r3): a failed local write leaves no optimistic note; the same line retried is written', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  let failNext = false;
  const database = memoryDatabase({ durable: true, beforeComplete: () => {
    if (failNext) { failNext = false; throw new DOMException('quota', 'QuotaExceededError'); }
  } });
  const map = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER, database, autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); }, removeItem: k => { map.delete(k); } },
    transport: async req => backend.handle(OWNER, req), wait: async () => {},
  });
  try {
    const id = newTaskId();
    await store.putTask(id, { title: '장보기', do_unit: 'day', do_date: DAY, sort_key: 'M', folder_id: null, parent_id: null });
    await store.setDone(id, true, DAY);
    const line = '영수증 정리하다 30분 더';
    failNext = true;
    await assert.rejects(store.commitOps([finishNoteOp(store.getRecordNotes(), id, DAY, { note: line })!]));
    assert.equal(finishCurrentNote(store.getRecordNotes(), id), undefined, 'memory went back: the failed line is not shown as stored');
    assert.equal(store.getTask(id)?.status, 'done', 'earlier stored changes stay');
    const retry = finishNoteOp(store.getRecordNotes(), id, DAY, { note: line });
    assert.ok(retry, 'the same line makes a command again');
    await store.commitOps([retry!]);
    assert.equal(finishCurrentNote(store.getRecordNotes(), id), line);
    await store.flush();
    assert.equal(backend.inspectBackup(OWNER).rows.recordNotes?.find(n => n.target_id === id)?.fields.note, line);
  } finally { store.close(); }
});

test('FinishBar retry (Codex r3): after a failed save the same line is written again, never counted as saved because it only looks stored', () => {
  const id = newTaskId();
  const looksStored = [note(id, { note: '영수증 정리' }, 'v3')];
  assert.equal(finishNoteOp(looksStored, id, DAY, { note: '영수증 정리' }), null, 'no failure before: an unchanged line sends nothing');
  const again = finishNoteOp(looksStored, id, DAY, { note: '영수증 정리' }, { force: true }) as Extract<TuOp, { kind: 'note.put' }>;
  assert.deepEqual([again.kind, again.expected, again.values], ['note.put', 'v3', { note: '영수증 정리' }]);
  assert.equal(finishTypedNoteOp(looksStored, id, DAY, '영수증 정리', { force: true })?.kind, 'note.put', '되돌리기 retry writes it too');
  assert.equal(finishNoteOp([], id, DAY, { note: '  ' }, { force: true }), null, 'nothing to write is still nothing');
  const src = fs.readFileSync(path.resolve(__dirname, '../../../../components/flow/task-unit/today/FinishBar.tsx'), 'utf8').replace(/\r/g, '');
  const save = src.slice(src.indexOf('async function saveLine'), src.indexOf('function removeChosenFeel'));
  assert.match(save, /submitFinishNote\(store,\s*\{[^}]*\bforce:\s*failed\.current\b/, '남기기 passes the failed-save flag to the submission helper');
  const undo = src.slice(src.indexOf('async function undoCheck'), src.indexOf('// 4 s, then down'));
  assert.ok(undo.includes('force: failed.current }'), '되돌리기 retry is forced');
  const storeSrc = fs.readFileSync(path.resolve(__dirname, '../store/create-store.ts'), 'utf8');
  assert.ok(storeSrc.includes('if(failed)show(snapshot,false,new Set(failed.ops.map(op=>op.id)));'));
});

test('placement follows the layout on every change (Codex r2 P3): 1280 → 1024 → 1280 goes dock → CSS spot → dock', () => {
  const column = { left: 200, right: 680 };
  const steps = [finishPlacement('pc', column, 1280, 0), finishPlacement('tablet', { left: 200, right: 1024 }, 1024, 0), finishPlacement('pc', column, 1280, 0)];
  assert.deepEqual(steps, [
    { left: 'auto', right: 624, width: 432, maxWidth: 'none', bottom: 20, margin: 0 }, undefined,
    { left: 'auto', right: 624, width: 432, maxWidth: 'none', bottom: 20, margin: 0 }]);
  assert.equal(finishPlacement('phone', column, 390, 0), undefined);
  assert.deepEqual(finishPlacement('phone', column, 390, 254), { bottom: 262 }, 'writing on a phone: above the keyboard');
  assert.equal(finishPlacement('pc', { left: 200, right: 420 }, 1280, 0), undefined, 'a narrow column falls back to the CSS spot');
  const src = fs.readFileSync(path.resolve(__dirname, '../../../../components/flow/task-unit/today/FinishBar.tsx'), 'utf8');
  assert.ok(src.includes("attributeFilter: ['data-v4-layout']") && src.includes('new ResizeObserver(place)') && src.includes('requestAnimationFrame(place)'),
    'recomputed when the workspace switches layout, the column resizes, and a frame after the resize event');
});

test('SQL 20261201090000: replaces only tu_record_values_valid_v2, pinned to its applied body; feel is easy | ok | hard; rollback guards rows; verify is read-only', () => {
  const root = path.resolve(__dirname, '../../../../supabase');
  const name = '20261201090000_flowme_tu_finish_feel_v1';
  const up = fs.readFileSync(path.join(root, 'migrations', name + '.sql'), 'utf8');
  const down = fs.readFileSync(path.join(root, 'rollback', name + '.sql'), 'utf8');
  const verify = fs.readFileSync(path.join(root, 'operator', name + '_verify.sql'), 'utf8');
  const base = fs.readFileSync(path.join(root, 'migrations', '20261127100000_flowme_tu_record_notes_v2.sql'), 'utf8');
  const crypto = require('node:crypto') as typeof import('node:crypto');
  const body = (sql: string) => { const t = sql.replace(/\r/g, ''), a = t.indexOf('$recval$') + 8; return t.slice(a, t.indexOf('$recval$', a)); };
  const md5 = (s: string) => crypto.createHash('md5').update(s).digest('hex');
  const BEFORE = '45e4d804a1ff9535372b3840bc93fb52', AFTER = '8f4cfb0a3b1488d99de19227c790c8fb';
  assert.equal(md5(body(base)), BEFORE, 'the 20261127100000 body is the one pinned there as applied');
  assert.equal(md5(body(up)), AFTER);
  assert.equal(md5(body(down)), BEFORE, 'rollback puts back the exact 20261127100000 body');
  assert.match(up, new RegExp(`got is distinct from '${BEFORE}' and got is distinct from '${AFTER}'`));
  assert.equal((up.match(/create or replace function/g) ?? []).length, 1);
  assert.match(up, /create or replace function flowme_private\.tu_record_values_valid_v2\(val jsonb\)/);
  assert.match(up, /\('feel', 'choice', null, null, null\)/);
  assert.match(up, /not in \('easy', 'ok', 'hard'\)/);
  assert.deepEqual(Object.keys((RECORD_KEYS.feel as { options: Record<string, string> }).options), ['easy', 'ok', 'hard'], 'app and SQL list the same values');
  assert.doesNotMatch(up.replace(/--.*$/gm, ''), /\b(alter|drop|insert|update|delete|grant)\b/i);
  assert.match(up, /revoke all on function flowme_private\.tu_record_values_valid_v2\(jsonb\) from public,anon,authenticated,service_role;/);
  assert.match(down, /FEEL_ROWS_EXIST/);
  assert.match(down, new RegExp(`got is distinct from '${AFTER}' and got is distinct from '${BEFORE}'`));
  assert.match(verify, /begin read only/i);
  assert.match(verify, new RegExp(`got is distinct from '${AFTER}' then`));
  assert.match(verify, /actor\(role_name\)/);
  assert.doesNotMatch(verify.replace(/--.*$/gm, ''), /\b(insert|update|delete|create|drop|alter)\b/i);
  assert.match(verify, /rollback;\s*$/);
});

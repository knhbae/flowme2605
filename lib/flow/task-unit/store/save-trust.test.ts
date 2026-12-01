// 저장 믿음 (12/1 평가): synthetic save faults (rejection, 503-like sign-in loss, a lost reply) and two devices on one task.
// A notice after a change reads sendPhase(); it must never read 'sent' (the done text) while the server has not taken it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { finishNoteOp } from '../compute/finish-prompt';
import { conflictHeading, openConflictItems } from '../compute/conflict-list';
import { movedText, movingText } from '../compute/today-d4';
import { SEND_FAILED_TEXT, SEND_WAITING_TEXT, sendNoticeText, sendPhase, shownSendPhase, startSendWatch } from '../compute/send-watch';
import { newTaskId } from '../model/ids';
import type { TuOpenValue, TuRequest } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from './create-store';
import { memoryDatabase } from './idb';
import type { TuTransport } from './sender';

const owner = 'synthetic-save-trust';
const now = Date.UTC(2026, 11, 1, 3);
const TODAY = '2026-12-01';
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
const row = (title: string) => ({ do_unit: 'day' as const, do_date: TODAY, do_time: null, folder_id: null, parent_id: null, sort_key: 'K', title });
const tomorrow = { do_unit: 'day' as const, do_date: '2026-12-02', do_time: null };

function device(server: TuMemoryBackend, transport?: TuTransport) {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  return createTuStore({ owner, open, database: memoryDatabase({ durable: true }), storage,
    transport: transport ?? (async req => server.handle(owner, req)), autoSync: false, now: () => now, online: () => true, wait: async () => {} });
}
async function withTask(server: TuMemoryBackend, transport?: TuTransport) {
  const store = await device(server, transport);
  const id = newTaskId();
  await store.putTask(id, row('장보기'));
  return { store, id };
}
/** The move notice's text the way D4Snackbar picks it. */
const moveNotice = (phase: ReturnType<typeof sendPhase>) => sendNoticeText(phase, movedText('2026-12-02', 1), movingText('2026-12-02', 1));

test('저장 믿음: a move says 옮기는 중 until the server has it, then 12월 2일로 옮겼어요', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const { store, id } = await withTask(server);
  try {
    await store.flush();
    await store.moveTask(id, tomorrow, 'K', TODAY);
    const watch = startSendWatch(store, store.commandIds?.('last'));
    assert.deepEqual(watch?.ids, [id]);
    assert.equal(sendPhase(store, watch), 'sending');
    assert.equal(moveNotice(sendPhase(store, watch)), '12월 2일로 옮기는 중이에요');
    await store.flush();
    assert.equal(sendPhase(store, watch), 'sent');
    assert.equal(moveNotice(sendPhase(store, watch)), '12월 2일로 옮겼어요');
  } finally { store.close(); }
});

test('저장 믿음: a move the server turns down (400) never reads 옮겼어요', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const { store, id } = await withTask(server);
  try {
    await store.flush();
    // A move the server rejects (a malformed "when", as a 400 would): it goes to the held list.
    await store.moveTask(id, { do_unit: 'day', do_date: '2026-12-02' } as never, 'K', TODAY);
    const firstOpId = store.peekUndo?.()?.firstOpId;
    const watch = startSendWatch(store, store.commandIds?.('last'), firstOpId);
    await store.flush();
    assert.equal(store.getHeld().length, 1);
    assert.equal(sendPhase(store, watch), 'failed');
    assert.equal(moveNotice(sendPhase(store, watch)), SEND_FAILED_TEXT);
  } finally { store.close(); }
});

test('저장 믿음: a whole batch refused (invalid envelope) reads failed, not done', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  let refuse = false;
  const { store, id } = await withTask(server, async req => refuse && req.kind === 'apply' ? { ok: false, reason: 'invalid' } : server.handle(owner, req));
  try {
    await store.flush();
    refuse = true;
    await store.moveTask(id, tomorrow, 'K', TODAY);
    const watch = startSendWatch(store, store.commandIds?.('last'), store.peekUndo?.()?.firstOpId);
    await store.flush();
    assert.equal(sendPhase(store, watch), 'failed');
  } finally { store.close(); }
});

test('저장 믿음: 503-like sign-in loss and a dropped connection read 기기에 보관, and the note waits copyable', async () => {
  for (const fault of ['unauthenticated', 'network'] as const) {
    const server = new TuMemoryBackend([owner], () => now);
    let down = false;
    const transport: TuTransport = async req => {
      if (down && req.kind !== 'open') { if (fault === 'network') throw new Error('offline'); return { ok: false, reason: 'unauthenticated' }; }
      return server.handle(owner, req);
    };
    const { store, id } = await withTask(server, transport);
    try {
      await store.setDone(id, true, TODAY);
      await store.flush();
      down = true;
      const note = finishNoteOp(store.getRecordNotes(), id, TODAY, { note: '생각보다 빨리 끝남' }, { writeNotes: true });
      assert.ok(note);
      await store.commitOps([note!]);
      const watch = startSendWatch(store, [id]);
      await store.flush();
      const phase = sendPhase(store, watch);
      assert.equal(phase, 'waiting', fault);
      assert.equal(sendNoticeText(phase, '한 줄 남겼어요', '한 줄 보내는 중이에요'), SEND_WAITING_TEXT);
      assert.deepEqual(store.waitingNotes?.().map(n => n.text), ['생각보다 빨리 끝남'], fault);
      assert.equal(store.waitingNotes?.(), store.waitingNotes?.(), 'same array while nothing changed (useSyncExternalStore)');
      down = false;
      await store.retrySync();
      await store.flush();
      assert.equal(sendPhase(store, watch), 'sent', fault);
      assert.deepEqual(store.waitingNotes?.(), []);
    } finally { store.close(); }
  }
});

test('저장 믿음: a reply lost after the server saved never reads failed, and settles to sent', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  let drop = 0;
  const transport: TuTransport = async (req: TuRequest) => {
    const reply = await server.handle(owner, req);
    if (req.kind === 'apply' && drop > 0) { drop--; throw new Error('reply lost'); }
    return reply;
  };
  const { store, id } = await withTask(server, transport);
  try {
    await store.flush();
    drop = 1;
    await store.moveTask(id, tomorrow, 'K', TODAY);
    const watch = startSendWatch(store, store.commandIds?.('last'), store.peekUndo?.()?.firstOpId);
    await store.flush();
    assert.notEqual(sendPhase(store, watch), 'failed');
    await store.flush();
    assert.equal(sendPhase(store, watch), 'sent');
    assert.equal(store.getTask(id)?.do_date, '2026-12-02');
  } finally { store.close(); }
});

test('저장 믿음: a change still sending after the slow limit reads as kept on this device', () => {
  assert.equal(shownSendPhase('sending', false), 'sending');
  assert.equal(shownSendPhase('sending', true), 'waiting');
  assert.equal(shownSendPhase('failed', true), 'failed');
  assert.equal(shownSendPhase('sent', true), 'sent');
});

test('저장 믿음: an older held failure on the same task is not this change’s', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const { store, id } = await withTask(server);
  try {
    await store.flush();
    await store.moveTask(id, { do_unit: 'day', do_date: '2026-12-02' } as never, 'K', TODAY);
    await store.flush();
    assert.equal(store.getHeld().length, 1);
    await store.setTitle(id, '장보기 2');
    const watch = startSendWatch(store, store.commandIds?.('last'), store.peekUndo?.()?.firstOpId);
    await store.flush();
    assert.equal(sendPhase(store, watch), 'sent');
  } finally { store.close(); }
});

test('두 기기에서 고침: each device lists the open conflicts by task and field (L1 P1)', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const phone = await device(server), pc = await device(server);
  const id = newTaskId();
  try {
    await phone.putTask(id, row('두 화면 같은 할 일'));
    await phone.flush(); await pc.flush();
    await phone.moveTask(id, tomorrow, 'K', TODAY);
    await pc.moveTask(id, { do_unit: 'day', do_date: '2026-12-03', do_time: null }, 'K', TODAY);
    await phone.setTitle(id, '폰 제목');
    await pc.setTitle(id, 'PC 제목');
    await phone.flush(); await pc.flush(); await phone.flush(); await pc.flush();
    for (const [name, store] of [['phone', phone], ['pc', pc]] as const) {
      const items = openConflictItems(store.getConflicts(), store.getTask, store.getFolders());
      assert.deepEqual(items.map(i => i.field).sort(), ['날짜', '제목'], name);
      // The screen keeps its own value while the conflict is open, and says it is not saved.
      assert.equal(store.getStatus().state, 'conflict', name);
      assert.ok(items.every(i => conflictHeading(i) === '“' + store.getTask(id)!.title + '”의 ' + i.field), name);
    }
  } finally { phone.close(); pc.close(); }
});

test('Codex FIX: 정리 모드 moving a task to another folder, refused (400), reads failed; the folder stays on the server', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  let refuse = false;
  const store = await device(server, async req => refuse && req.kind === 'apply' ? { ok: false, reason: 'invalid' } : server.handle(owner, req));
  const life = 'folder-' + newTaskId().slice(5), work = 'folder-' + newTaskId().slice(5), id = newTaskId();
  try {
    await store.putFolder(life, '생활', 'A'); await store.putFolder(work, '일', 'B');
    await store.putTask(id, { ...row('장보기'), folder_id: life });
    await store.flush();
    refuse = true;
    const ops = [{ id, opId: 'op-' + newTaskId().slice(5), at: now, kind: 'task.set' as const, group: 'folder' as const, base: store.getTask(id)!.seq, value: { folder_id: work } }];
    const watch = startSendWatch(store, [...new Set(ops.map(o => o.id))], ops[0].opId);
    await store.commitOps(ops);
    assert.equal(sendPhase(store, watch), 'sending');
    await store.flush();
    assert.equal(sendPhase(store, watch), 'failed');
    assert.equal(sendNoticeText(sendPhase(store, watch), '일에 옮겼어요'), SEND_FAILED_TEXT);
  } finally { store.close(); }
});

// Codex r2 (12/1): a command the server turned down leaves every undo path; undoing it never makes a new command.
function refusing(server: TuMemoryBackend) {
  const state = { refuse: false };
  const transport: TuTransport = async req => state.refuse && req.kind === 'apply' ? { ok: false, reason: 'invalid' } : server.handle(owner, req);
  return { state, transport };
}
test('Codex r2: a refused move leaves the undo history; 되돌리기 / Ctrl+Z make no command', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const { state, transport } = refusing(server);
  const { store, id } = await withTask(server, transport);
  try {
    await store.flush();
    state.refuse = true;
    await store.moveTask(id, tomorrow, 'K', TODAY);
    const target = { firstOpId: store.peekUndo!()!.firstOpId! };
    assert.equal(store.canUndoCommand(target), true, 'undoable while it is on its way');
    await store.flush();
    assert.equal(store.getHeld().length, 1);
    assert.equal(store.isRejected?.([target.firstOpId]), true);
    assert.equal(store.canUndoCommand(target), false);
    assert.deepEqual(store.commandIds?.(target), null);
    // The put of the task was accepted earlier: it is the last undoable change now, not the refused move.
    assert.notEqual(store.peekUndo?.()?.firstOpId, target.firstOpId);
    const before = store.getHeld().length;
    await assert.rejects(store.undo(target), /되돌릴 수 없습니다/);
    assert.equal(store.getHeld().length, before);
    assert.equal(store.sendState?.([id]), 'sent', 'nothing new queued for the task');
  } finally { store.close(); }
});

test('Codex r2: edits merged into one queued command all leave the history when it is refused', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const { state, transport } = refusing(server);
  const { store, id } = await withTask(server, transport);
  try {
    await store.flush();
    const accepted = store.peekUndo?.()?.firstOpId;
    state.refuse = true;
    await store.setTitle(id, '장보기 1');
    const first = store.peekUndo!()!.firstOpId!;
    await store.setTitle(id, '장보기 2');
    const second = store.peekUndo!()!.firstOpId!;
    assert.notEqual(first, second);
    await store.flush();
    assert.equal(store.getHeld().length, 1);
    assert.equal(store.isRejected?.([first]), true, 'the absorbed edit counts as refused');
    assert.equal(store.canUndoCommand({ firstOpId: first }), false);
    assert.equal(store.canUndoCommand({ firstOpId: second }), false);
    assert.equal(store.peekUndo?.()?.firstOpId, accepted);
  } finally { store.close(); }
});

test('Codex r2: a 정리 모드 step refused by the server reads as rejected; an accepted one does not', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const { state, transport } = refusing(server);
  const store = await device(server, transport);
  const life = 'folder-' + newTaskId().slice(5), work = 'folder-' + newTaskId().slice(5), id = newTaskId();
  try {
    await store.putFolder(life, '생활', 'A'); await store.putFolder(work, '일', 'B');
    await store.putTask(id, { ...row('장보기'), folder_id: life });
    await store.flush();
    const move = (folder: string) => [{ id, opId: 'op-' + newTaskId().slice(5), at: now, kind: 'task.set' as const, group: 'folder' as const, base: store.getTask(id)!.seq, value: { folder_id: folder } }];
    const ok = move(work);
    await store.commitOps(ok); await store.flush();
    assert.equal(store.isRejected?.(ok.map(o => o.opId)), false);
    state.refuse = true;
    const refused = move(life);
    await store.commitOps(refused); await store.flush();
    assert.equal(store.isRejected?.(refused.map(o => o.opId)), true);
    assert.equal(store.canUndoCommand({ firstOpId: ok[0].opId }), true, 'the accepted step keeps its undo');
  } finally { store.close(); }
});

test('Codex r2: an undo entry for a refusal held before this rule goes when the store opens', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const { state, transport } = refusing(server);
  const database = memoryDatabase({ durable: true });
  const open1 = () => createTuStore({ owner, open, database, transport, autoSync: false, now: () => now, online: () => true, wait: async () => {},
    storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });
  const first = await open1();
  const id = newTaskId();
  await first.putTask(id, row('장보기'));
  await first.flush();
  state.refuse = true;
  await first.moveTask(id, tomorrow, 'K', TODAY);
  await first.flush();
  const refusedOp = first.getHeld()[0].ops[0].opId;
  first.close();
  // As an older build left it: the refused command's undo entry still in the history.
  await database.change('meta', s => { s.meta.undo = [...s.meta.undo, { ops: [], firstOpId: refusedOp }]; });
  const again = await open1();
  try {
    assert.equal(again.canUndoCommand({ firstOpId: refusedOp }), false);
  } finally { again.close(); }
});

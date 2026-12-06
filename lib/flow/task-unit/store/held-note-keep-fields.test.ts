import assert from 'node:assert/strict';
import test from 'node:test';
import { finishNoteOp } from '../compute/finish-prompt';
import { newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuOpenValue } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore, type TuActiveStore } from './create-store';
import { memoryDatabase } from './idb';
import type { TuTransport } from './sender';

// next14c r4 (Codex r3 #1): saving from a held ("보관") note card changes only what the person changed; every other field
// keeps its current server value, on the version they compared against. A later save of the same text clears the card.
const owner = 'synthetic-r4-held-fields';
const TODAY = '2026-12-06';
const now = Date.UTC(2026, 11, 6, 9);
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
type NotePut = Extract<TuOp, { kind: 'note.put' }>;

function world() {
  const server = new TuMemoryBackend([owner], () => now);
  /** What happens to an apply carrying a note text from device A: 'ok', HTTP 400 ('invalid') or 503 ('unavailable'). */
  let mode: 'ok' | 'invalid' | 'unavailable' = 'ok';
  const sent: Array<{ kind: string; expected: string | null; values?: Record<string, string> }> = [];
  const transport: TuTransport = async req => {
    if (req.kind === 'apply') {
      const notes = req.batch.commands.flatMap(c => c.ops).filter(op => op.kind === 'note.put' || op.kind === 'note.delete');
      for (const op of notes) sent.push({ kind: op.kind, expected: op.expected, ...(op.kind === 'note.put' ? { values: { ...op.values } } : {}) });
      if (mode !== 'ok' && notes.some(op => op.kind === 'note.put' && op.values.note)) return { ok: false, reason: mode };
    }
    return server.handle(owner, req);
  };
  const storage = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  };
  const databaseA = memoryDatabase({ durable: true }), storageA = storage();
  const startA = () => createTuStore({ owner, open, database: databaseA, storage: storageA, transport, tabs: {},
    autoSync: false, now: () => now, online: () => true, wait: async () => {} });
  const startB = () => createTuStore({ owner, open, database: memoryDatabase({ durable: true }), storage: storage(), tabs: {},
    transport: async req => server.handle(owner, req), autoSync: false, now: () => now, online: () => true, wait: async () => {} });
  const serverFields = (taskId: string) => server.inspectBackup(owner).rows.recordNotes?.find(r => r.target_id === taskId && r.day === TODAY && !r.deleted_at)?.fields;
  return { server, sent, transport, startA, startB, serverFields, setMode: (m: typeof mode) => { mode = m; } };
}

/** A done task whose feel ('힘듦') is on the server, then a note text that the server refuses (HTTP 400): one held card. */
async function feelSavedThenNote400(w: ReturnType<typeof world>, store: TuActiveStore, text: string) {
  const id = newTaskId();
  await store.putTask(id, { do_unit: 'day', do_date: TODAY, do_time: null, folder_id: null, parent_id: null, sort_key: 'K', title: '장보기' });
  await store.setDone(id, true, TODAY);
  await store.flush();
  await store.commitOps([finishNoteOp(store.getRecordNotes(), id, TODAY, { feel: 'hard' }, { writeNotes: true, feelWrite: true })!]);
  await store.flush();
  assert.deepEqual(w.serverFields(id), { feel: 'hard' }, '힘듦이 먼저 서버에 저장됨');
  w.setMode('invalid');
  const note = finishNoteOp(store.getRecordNotes(), id, TODAY, { note: text }, { writeNotes: true, feelWrite: true }) as NotePut;
  assert.deepEqual(note.values, { feel: 'hard', note: text });
  await store.commitRecordCommands([[note]]);
  await store.flush();
  assert.equal(store.getStatus().stopped, 'invalid');
  const held = store.getHeld();
  assert.equal(held.length, 1, '거절된 글은 보관 카드 1개');
  assert.deepEqual(w.serverFields(id), { feel: 'hard' });
  w.setMode('ok');
  return { id, note, card: held[0], feelVersion: store.getSavedNote('task', id, TODAY).expected };
}

test('r4: [이 글로 덮어쓰기] from a held card keeps the saved feel (server row has feel + text)', async () => {
  const w = world(), store = await w.startA();
  try {
    const { id, card, feelVersion } = await feelSavedThenNote400(w, store, '영수증 정리까지 끝');
    w.sent.length = 0;
    await store.resolveHeldNote(card.cmdId, { expected: feelVersion, text: '영수증 정리까지 끝', confirmed: true });
    await store.retrySync();
    assert.deepEqual(w.sent, [{ kind: 'note.put', expected: feelVersion, values: { feel: 'hard', note: '영수증 정리까지 끝' } }],
      '같은 기준 버전에 느낌과 글을 함께 보낸다');
    assert.deepEqual(w.serverFields(id), { feel: 'hard', note: '영수증 정리까지 끝' });
    assert.equal(store.getHeld().length, 0);
    assert.equal(store.getStatus().state, 'saved');
  } finally { store.close(); }
});

test('r4: editing the text and [저장] keeps the saved feel; [메모 지우기] removes only the text', async () => {
  const w = world(), store = await w.startA();
  try {
    const { id, card, feelVersion } = await feelSavedThenNote400(w, store, '처음 쓴 글');
    await store.resolveHeldNote(card.cmdId, { expected: feelVersion, text: '고쳐 쓴 글', confirmed: false });
    await store.retrySync();
    assert.deepEqual(w.serverFields(id), { feel: 'hard', note: '고쳐 쓴 글' });
    assert.equal(store.getHeld().length, 0);

    // A second card on the same day, now against the row that has both fields: clearing the text leaves the feel.
    w.setMode('invalid');
    const again = finishNoteOp(store.getRecordNotes(), id, TODAY, { note: '또 거절될 글' }, { writeNotes: true, feelWrite: true }) as NotePut;
    await store.commitRecordCommands([[again]]); await store.flush();
    w.setMode('ok');
    const card2 = store.getHeld()[0];
    const saved = store.getSavedNote('task', id, TODAY);
    await assert.rejects(store.resolveHeldNote(card2.cmdId, { expected: saved.expected, text: '' }), /confirm-note/);
    w.sent.length = 0;
    await store.resolveHeldNote(card2.cmdId, { expected: saved.expected, text: '', confirmed: true });
    await store.retrySync();
    assert.deepEqual(w.sent, [{ kind: 'note.put', expected: saved.expected, values: { feel: 'hard' } }], '글만 빼고 느낌은 그대로 보낸다');
    assert.deepEqual(w.serverFields(id), { feel: 'hard' });
    assert.equal(store.getHeld().length, 0);
  } finally { store.close(); }
});

test('r4: a 503 retry that goes through after a reload clears the old card; a second 400 leaves an active card that keeps feel', async () => {
  const w = world();
  let store = await w.startA();
  try {
    const { id, note, card } = await feelSavedThenNote400(w, store, '503 뒤 보관 글');
    // 다시 시도 = the original command again (same expected, feel and text), as FinishBar submitFinishNote sends it. 503.
    w.setMode('unavailable');
    const retry: NotePut = { ...note, opId: newOpId(), at: now };
    await store.commitRecordCommands([[retry]]);
    await store.retrySync();
    assert.equal(store.getHeld().length, 1);
    assert.equal(store.heldNoteState?.(card.cmdId), null);
    // Reopen, the queued retry goes through (200).
    store.close();
    w.setMode('ok');
    store = await w.startA();
    await store.flush();
    assert.deepEqual(w.serverFields(id), { feel: 'hard', note: '503 뒤 보관 글' });
    assert.equal(store.getHeld().length, 0, '성공한 재시도와 같은 글의 옛 보관 카드는 정리된다');
    assert.equal(store.getStatus().state, 'saved');
    await assert.rejects(store.resolveHeldNote(card.cmdId, { expected: store.getSavedNote('task', id, TODAY).expected, text: '503 뒤 보관 글', confirmed: true }),
      /review-note/, '정리된 카드로는 다시 보낼 수 없다');
    assert.deepEqual(w.serverFields(id), { feel: 'hard', note: '503 뒤 보관 글' });

    // The retry is refused too (400): the newest card stays active, and saving its edited text keeps feel.
    const w2 = world(), other = await w2.startA();
    try {
      const first = await feelSavedThenNote400(w2, other, '두 번 거절될 글');
      w2.setMode('invalid');
      await other.commitRecordCommands([[{ ...first.note, opId: newOpId(), at: now }]]);
      await other.retrySync();
      w2.setMode('ok');
      const active = other.getHeld();
      assert.equal(active.length, 1, '같은 글 카드는 하나로');
      assert.ok(!active[0].superseded?.length);
      w2.sent.length = 0;
      await other.resolveHeldNote(active[0].cmdId, { expected: first.feelVersion, text: '글만 바꿔 저장', confirmed: false });
      await other.retrySync();
      assert.deepEqual(w2.sent.map(s => s.values), [{ feel: 'hard', note: '글만 바꿔 저장' }]);
      assert.deepEqual(w2.serverFields(first.id), { feel: 'hard', note: '글만 바꿔 저장' });
      assert.equal(other.getHeld().length, 0);
    } finally { other.close(); }
  } finally { store.close(); }
});

test('r4: another device moved the note: no blind overwrite; a reviewed overwrite keeps that device\'s feel; an older other-text card is copy-only', async () => {
  const w = world(), a = await w.startA(), b = await w.startB();
  try {
    const { id, card, feelVersion } = await feelSavedThenNote400(w, a, '내 원래 글');
    await b.flush();
    await b.commitOps([finishNoteOp(b.getRecordNotes(), id, TODAY, { feel: 'easy', note: '다른 기기 글' }, { writeNotes: true, feelWrite: true })!]);
    await b.flush();
    await a.retrySync();
    const peer = a.getSavedNote('task', id, TODAY);
    assert.equal(peer.text, '다른 기기 글');
    assert.notEqual(peer.expected, feelVersion);
    // The card was opened before the other device wrote: its version no longer matches.
    await assert.rejects(a.resolveHeldNote(card.cmdId, { expected: feelVersion, text: '내 원래 글', confirmed: true }), /note-changed/);

    // Compared against the other device's text and queued, but that device writes again before it is sent: kept-other.
    await a.resolveHeldNote(card.cmdId, { expected: peer.expected, text: '합친 글', confirmed: false });
    await b.flush();
    await b.commitOps([finishNoteOp(b.getRecordNotes(), id, TODAY, { note: '다른 기기 두 번째 글' }, { writeNotes: true, feelWrite: true })!]);
    await b.flush();
    await a.flush();
    assert.deepEqual(w.serverFields(id), { feel: 'easy', note: '다른 기기 두 번째 글' }, '서버가 바뀐 뒤 덮어쓰지 않는다');
    const merged = a.getHeld().find(h => h.ops[0]?.kind === 'note.put' && h.ops[0].values.note === '합친 글');
    assert.ok(merged, '내 글은 보관 카드로 남는다');
    assert.ok(a.getHeld().some(h => h.cmdId === card.cmdId), '처음 보관 카드도 남는다');

    // Reviewed again and overwritten: the text is mine, the feel is the one now on the server (easy), not my old one.
    const latest = a.getSavedNote('task', id, TODAY);
    w.sent.length = 0;
    await a.resolveHeldNote(merged.cmdId, { expected: latest.expected, text: '합친 글', confirmed: true });
    await a.flush();
    assert.deepEqual(w.sent, [{ kind: 'note.put', expected: latest.expected, values: { feel: 'easy', note: '합친 글' } }]);
    assert.deepEqual(w.serverFields(id), { feel: 'easy', note: '합친 글' });
    // The first card held another text ('내 원래 글'): it stays copyable, but cannot be sent again.
    const old = a.getHeld();
    assert.deepEqual(old.map(h => h.cmdId), [card.cmdId]);
    assert.ok(old[0].superseded?.length, '나중 저장에 밀린 다른 글 카드는 복사 전용');
    await assert.rejects(a.resolveHeldNote(card.cmdId, { expected: a.getSavedNote('task', id, TODAY).expected, text: '내 원래 글', confirmed: true }), /superseded/);
    assert.deepEqual(w.serverFields(id), { feel: 'easy', note: '합친 글' });
    await a.discardHeld(card.cmdId);
    assert.equal(a.getHeld().length, 0);
  } finally { a.close(); b.close(); }
});

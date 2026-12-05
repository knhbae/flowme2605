// 다음 할 일 v1 B-6 (12/5, mockup next-task-link-v1 ⑦): moving a task others follow asks once; 같이 옮기기 moves the open
// followers by the same days, keeping their times, in one command; one 되돌리기 takes back both.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { taskAfterOp } from './after-commands';
import { followAskText, followDoneText, followMoveOps, followMoveTargets, followOffer, leaderDelta, linkDays, movedLinks } from './after-move';

const TODAY = '2026-12-05', CLOCK = Date.parse(TODAY + 'T03:00:00Z'), OWNER = 'after-move-fixture';
const task = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over });

test('찾기: a leader\'s day change is found (not a follower\'s alone, not a move to no date); followers through a chain', () => {
  const a = task('a', '데려다주기', { do_time: '08:00:00' });
  const b = task('b', '데리고 오기', { do_time: '12:00:00', own_values: { after: 'a' } });
  const c = task('c', '정리', { do_date: '2026-12-06', own_values: { after: 'b' } });
  const done = task('d', '끝낸 뒤 일', { status: 'done', own_values: { after: 'a' } });
  const before = linkDays([a, b, c, done]);
  assert.deepEqual([...before.leaders].sort(), ['a', 'b']);
  assert.deepEqual([...before.days.keys()].sort(), ['a', 'b', 'c']);
  const after = [{ ...a, do_date: '2026-12-06' }, b, c, done];
  const found = movedLinks(before, id => after.find(t => t.id === id));
  assert.deepEqual(found.moves, [{ id: 'a', from: TODAY, to: '2026-12-06' }]);
  assert.equal(leaderDelta(found.moves[0]), 1);
  assert.deepEqual(followMoveTargets(after, 'a', found.changed).map(t => t.id), ['b', 'c'], '사슬이면 뒤 일 2개 (not the done one)');
  assert.equal(followAskText(followMoveTargets(after, 'a')), '뒤 일 2개도 옮길까요?');
  assert.equal(followAskText([b]), '뒤 일 ‘데리고 오기’도 옮길까요?');
  assert.equal(followDoneText([b]), '뒤 일 ‘데리고 오기’도 옮겼어요');
  // A follower moved in the same change is not moved again.
  const both = [{ ...a, do_date: '2026-12-06' }, { ...b, do_date: '2026-12-06' }, c, done];
  const f2 = movedLinks(before, id => both.find(t => t.id === id));
  assert.deepEqual([...f2.changed].sort(), ['a', 'b']);
  assert.deepEqual(followMoveTargets(both, 'a', f2.changed).map(t => t.id), ['c']);
  // To no date or to a week: nothing asked.
  assert.deepEqual(movedLinks(before, id => id === 'a' ? { ...a, do_unit: 'none', do_date: null } : undefined).moves, []);
  assert.deepEqual(movedLinks(before, id => id === 'a' ? { ...a, do_unit: 'week', do_date: '2026-11-30' } : undefined).moves, []);
  // No open follower: not a leader.
  assert.equal(linkDays([a, done]).days.size, 0);
});

test('같이 옮기기 ops: the same day difference, times kept, places kept; nothing for 0 days or a finished one', () => {
  const b = task('b', '데리고 오기', { do_time: '12:00:00', seq: 4, sort_key: 'K' });
  const c = task('c', '정리', { do_date: '2026-12-06', seq: 2 });
  const gone = task('g', '끝남', { status: 'done' });
  const all = [b, c, gone];
  const data = { getTask: (id: string) => all.find(t => t.id === id) };
  const ops = followMoveOps(data, ['b', 'c', 'g', 'missing'], 2, TODAY, 1);
  assert.deepEqual(ops.map(op => op.kind === 'task.move' ? [op.id, op.base, op.to.do_date, op.to.do_time, op.sort_key] : op.kind),
    [['b', 4, '2026-12-07', '12:00:00', 'K'], ['c', 2, '2026-12-08', null, 'c']]);
  assert.deepEqual(followMoveOps(data, ['b'], 0, TODAY), []);
  assert.deepEqual(followMoveOps(data, ['b'], -1, TODAY).map(op => op.kind === 'task.move' ? op.to.do_date : ''), ['2026-12-04'], 'back a day too');
});

test('이 기기의 새 명령만 묻는다: another device\'s change and a 되돌리기 ask nothing', () => {
  const a = task('a', '데려다주기'), b = task('b', '데리고 오기', { own_values: { after: 'a' } });
  const tasks = [{ ...a, do_date: '2026-12-06' }, b];
  const p = (seen: string[]) => ({ moves: [{ id: 'a', from: TODAY, to: '2026-12-06' }], changed: new Set(['a']), seenBefore: new Set(seen), at: 0 });
  const store = (peek: { ids: string[]; firstOpId?: string } | null) => ({ getTasks: () => tasks, peekUndo: () => peek });
  const offer = followOffer(store({ ids: ['a'], firstOpId: 'op-new' }), p(['op-old']));
  assert.deepEqual(offer, { ids: ['b'], delta: 1, ask: '뒤 일 ‘데리고 오기’도 옮길까요?', done: '뒤 일 ‘데리고 오기’도 옮겼어요', firstOpId: 'op-new' });
  assert.equal(followOffer(store({ ids: ['a'], firstOpId: 'op-old' }), p(['op-old'])), null, 'the newest command was there before (a 되돌리기 or another device)');
  assert.equal(followOffer(store({ ids: ['z'], firstOpId: 'op-new' }), p(['op-old'])), null, 'the newest command did not touch it');
  assert.equal(followOffer(store(null), p([])), null, 'nothing of this device');
});

test('round trip: move the previous task, 같이 옮기기 (one command), and one 되돌리기 takes both back', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => backend.handle(OWNER, req),
    wait: async () => {},
  });
  try {
    const a = newTaskId(), b = newTaskId(), c = newTaskId();
    await store.putTask(a, { title: '데려다주기', do_unit: 'day', do_date: TODAY, do_time: '08:00', sort_key: 'A', folder_id: null, parent_id: null });
    await store.putTask(b, { title: '데리고 오기', do_unit: 'day', do_date: TODAY, do_time: '12:00', sort_key: 'B', folder_id: null, parent_id: null });
    await store.putTask(c, { title: '정리', do_unit: 'day', do_date: '2026-12-06', do_time: null, sort_key: 'C', folder_id: null, parent_id: null });
    await store.commitOps([taskAfterOp(store.getTask(b), a, true)!]);
    await store.commitOps([taskAfterOp(store.getTask(c), b, true)!]);
    const before = linkDays(store.getTasks()), seenBefore = new Set([store.peekUndo?.()?.firstOpId ?? '']);
    // 데려다주기를 내일로 (any path: here the plain move command).
    const row = store.getTask(a)!;
    const move: TuOp = { kind: 'task.move', id: a, opId: newOpId(), at: CLOCK, base: row.seq, today: TODAY,
      to: { do_unit: 'day', do_date: '2026-12-06', do_time: row.do_time }, sort_key: row.sort_key };
    await store.commitOps([move]);
    const found = movedLinks(before, id => store.getTask(id));
    const offer = followOffer(store, { ...found, seenBefore, at: 0 });
    assert.ok(offer, 'asked');
    assert.deepEqual([offer.ids, offer.delta, offer.ask, offer.firstOpId], [[b, c], 1, '뒤 일 2개도 옮길까요?', move.opId]);
    // Nothing moved by itself.
    assert.equal(store.getTask(b)?.do_date, TODAY);
    const ops = followMoveOps(store, offer.ids, offer.delta, TODAY);
    await store.commitOps(ops);
    assert.deepEqual([store.getTask(b)?.do_date, store.getTask(b)?.do_time?.slice(0, 5), store.getTask(c)?.do_date],
      ['2026-12-06', '12:00', '2026-12-07'], 'the same day difference, the time kept');
    assert.equal(store.peekUndo?.()?.firstOpId, ops[0].opId, 'one command');
    // 되돌리기 on "뒤 일 2개도 옮겼어요": the followers, then the move itself (D4Snackbar undo + undoAlso).
    await store.undo({ firstOpId: ops[0].opId });
    await store.undo({ firstOpId: offer.firstOpId! });
    assert.deepEqual([store.getTask(a)?.do_date, store.getTask(b)?.do_date, store.getTask(c)?.do_date], [TODAY, TODAY, '2026-12-06']);
  } finally {
    store.close();
  }
});

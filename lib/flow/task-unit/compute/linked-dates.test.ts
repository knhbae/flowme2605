import assert from 'node:assert/strict';
import test from 'node:test';
import { newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';
import { isTuOp } from '../model/wire';
import {
  countedWhen, detachFromOps, isLinkedOp, linkedDateChanges, linkRuleOps, readLink, rowsById, type LinkRow,
} from './linked-dates';
import { setBaseFollowForTest } from '../model/event-read';
// 따라가기 is off in the app (BASE_FOLLOW, next20); these tests check it working, so they run with it on.
setBaseFollowForTest(true);

// 묶음 v1.4 이어진 날짜 (sim propagate / checkOpAsserts / checkInvariants, with §12). Synthetic rows only.
const TODAY = '2026-12-03';
const AT = Date.parse(TODAY + 'T09:00:00Z');
const gap = (months: number, days: number) => ({ months, days });
function row(id: string, date: string | null, own: Record<string, unknown> = {}, extra: Partial<TuTask> = {}): LinkRow {
  return { id, seq: 3, folder_id: 'move', deleted_at: null, status: 'open', do_unit: date ? 'day' : 'none', do_date: date, do_time: null,
    due_date: null, sort_key: 'M', own_values: own as never, ...extra } as LinkRow;
}
const on = (id: string, g = gap(0, 0)) => ({ base: { id, gap: g } });
const moveOp = (r: LinkRow, date: string | null): TuOp => ({ id: r.id, opId: newOpId(), at: AT, kind: 'task.move', base: r.seq, today: TODAY,
  to: date ? { do_unit: 'day', do_date: date, do_time: null } : { do_unit: 'none', do_date: null, do_time: null }, sort_key: r.sort_key });
const ownOf = (ops: TuOp[], id: string) => (ops.find(o => o.id === id && o.kind === 'task.set' && o.group === 'extra') as
  Extract<TuOp, { kind: 'task.set' }> | undefined)?.value as { own_values: Record<string, unknown> | null } | undefined;
const moveTo = (ops: TuOp[], id: string) => (ops.find(o => o.id === id && o.kind === 'task.move') as Extract<TuOp, { kind: 'task.move' }> | undefined)?.to;

// 이사: 이삿날 3/1 (이정표) ← 잔금일 같은 날 (이정표, 사슬) ← 짐 싸기 2주 전; 계약 확인 1개월 전 (3/31 −1 → 2/28 말일 맞춤).
function moving() {
  const ms = row('ms', '2027-03-31', { milestone: true });
  const pay = row('pay', '2027-03-31', { milestone: true, ...on('ms') });
  const pack = row('pack', '2027-03-17', on('pay', gap(0, -14)));
  const contract = row('contract', '2027-02-28', on('ms', gap(-1, 0)));
  const bill = row('bill', '2027-03-21', { place: '구청', ...on('ms', gap(0, -10)) }, { due_date: '2027-03-28' });
  const due = row('due', '2027-03-01', { due_base: { id: 'ms', gap: gap(0, -3) } }, { due_date: '2027-03-28' });
  const done = row('done', '2027-03-24', on('ms', gap(0, -7)), { status: 'done' });
  const afterDone = row('afterDone', '2027-03-25', on('done', gap(0, 1)));
  const fixed = row('fixed', '2027-03-10');
  return [ms, pay, pack, contract, bill, due, done, afterDone, fixed];
}

test('readLink: linked, waiting (base without a date), and broken links that keep the stored date', () => {
  const rows = moving();
  const byId = rowsById(rows);
  assert.deepEqual(readLink(byId, byId.get('pack')!), { kind: 'linked', base: 'pay', date: '2027-03-17' });
  assert.deepEqual(readLink(byId, byId.get('contract')!), { kind: 'linked', base: 'ms', date: '2027-02-28' });
  assert.deepEqual(readLink(byId, byId.get('fixed')!), { kind: 'none' });
  assert.deepEqual(readLink(byId, byId.get('due')!, 'due_base'), { kind: 'linked', base: 'ms', date: '2027-03-28' });
  const waiting = rowsById([row('m', null, { milestone: true }), row('s', null, on('m', gap(0, -14)))]);
  assert.deepEqual(readLink(waiting, waiting.get('s')!), { kind: 'linked', base: 'm', date: null }, '날짜 기다림');
  // Two devices saved a→b and b→a; another folder; a deleted base; a chain deeper than 32.
  const loop = rowsById([row('a', '2027-01-01', on('b')), row('b', '2027-01-01', on('a')), row('c', '2027-01-01', on('a'))]);
  assert.equal(readLink(loop, loop.get('a')!).kind === 'broken' && (readLink(loop, loop.get('a')!) as { reason: string }).reason, 'cycle');
  assert.equal((readLink(loop, loop.get('c')!) as { reason?: string }).reason, 'cycle', 'below a loop is unlinked too');
  const other = rowsById([row('o', '2027-01-01', {}, { folder_id: 'trip' }), row('s', '2027-01-01', on('o'))]);
  assert.equal((readLink(other, other.get('s')!) as { reason?: string }).reason, 'other-folder');
  const gone = rowsById([row('g', '2027-01-01', {}, { deleted_at: '2026-12-01T00:00:00Z' }), row('s', '2027-01-01', on('g'))]);
  assert.equal((readLink(gone, gone.get('s')!) as { reason?: string }).reason, 'missing');
  const chain = Array.from({ length: 34 }, (_, i) => row('n' + i, '2027-01-01', i ? on('n' + (i - 1)) : {}));
  const deep = rowsById(chain);
  assert.equal(readLink(deep, deep.get('n32')!).kind, 'linked', '32 steps up');
  assert.equal((readLink(deep, deep.get('n33')!) as { reason?: string }).reason, 'too-deep');
  // A missing task above the direct base only ends the chain.
  const top = rowsById([row('x', '2027-01-05', on('gone-above')), row('y', '2027-01-06', on('x', gap(0, 1)))]);
  assert.deepEqual(readLink(top, top.get('y')!), { kind: 'linked', base: 'x', date: '2027-01-06' });
});

test('P3: moving a milestone recounts its chain from the base; done tasks stay and stop the chain; fixed tasks stay', () => {
  const byId = rowsById(moving());
  const changes = linkedDateChanges(byId, new Map([['ms', '2027-04-30']]));
  const by = Object.fromEntries(changes.map(c => [c.id + ':' + c.field, c.date]));
  assert.deepEqual(by, {
    'pay:do': '2027-04-30', 'contract:do': '2027-03-30', 'bill:do': '2027-04-20', 'due:due': '2027-04-27', 'pack:do': '2027-04-16',
  });
  assert.ok(!changes.some(c => ['done', 'afterDone', 'fixed', 'ms'].includes(c.id)), 'done stays, the chain stops there, fixed and the moved one are not here');
  // 3/31 → 4/30 → back to 3/31: always from the base, so 1개월 전 lands on 2/28 again, not 2/27 or 3/30.
  const back = linkedDateChanges(rowsById(moving().map(r => r.id === 'contract' ? { ...r, do_date: '2027-03-30' } : r)), new Map([['ms', '2027-03-31']]));
  assert.equal(back.find(c => c.id === 'contract')!.date, '2027-02-28');
  // A milestone's date removed: its followers wait (no date), their followers too.
  const waiting = linkedDateChanges(byId, new Map([['ms', null]]));
  assert.ok(waiting.filter(c => c.field === 'do').every(c => c.date === null) && waiting.some(c => c.id === 'pack' && c.date === null));
  // Unchanged dates stop the walk; nothing to do when the base keeps its day.
  assert.deepEqual(linkedDateChanges(byId, new Map([['ms', '2027-03-31']])), []);
  // A stored loop cannot spin.
  const loop = rowsById([row('a', '2027-01-01', on('b', gap(0, 1))), row('b', '2027-01-02', on('a', gap(0, 1)))]);
  assert.ok(linkedDateChanges(loop, new Map([['a', '2027-02-01']])).length <= 1);
  // Another folder's task naming this one does not move.
  const cross = rowsById([row('m', '2027-01-01'), row('s', '2027-01-01', on('m'), { folder_id: 'trip' })]);
  assert.deepEqual(linkedDateChanges(cross, new Map([['m', '2027-02-01']])), []);
});

test('countedWhen keeps a week or month row on its period start and a day row\'s time', () => {
  assert.deepEqual(countedWhen({ do_unit: 'day', do_time: '09:00' }, '2027-03-17'), { do_unit: 'day', do_date: '2027-03-17', do_time: '09:00' });
  assert.deepEqual(countedWhen({ do_unit: 'week', do_time: null }, '2027-03-17'), { do_unit: 'week', do_date: '2027-03-15', do_time: null });
  assert.deepEqual(countedWhen({ do_unit: 'month', do_time: null }, '2027-03-17'), { do_unit: 'month', do_date: '2027-03-01', do_time: null });
  assert.deepEqual(countedWhen({ do_unit: 'day', do_time: '09:00' }, null), { do_unit: 'none', do_date: null, do_time: null });
});

test('store rule: a milestone moved by hand takes its followers along in the same command; a chained one comes unlinked', () => {
  const rows = moving();
  const byId = rowsById(rows);
  const ops = linkRuleOps([moveOp(byId.get('pay')!, '2027-04-10')], rows, TODAY, AT);
  assert.deepEqual(ownOf(ops, 'pay')?.own_values, { milestone: true }, '이어진 이정표를 손으로 바꾸면 박힘');
  assert.equal(moveTo(ops, 'pack')?.do_date, '2027-03-27');
  assert.ok(!moveTo(ops, 'contract'), 'siblings on the other milestone stay');
  assert.ok(ops.every(op => isLinkedOp(op) && isTuOp(op)));
  const msOps = linkRuleOps([moveOp(byId.get('ms')!, '2027-04-30')], rows, TODAY, AT);
  assert.ok(!ownOf(msOps, 'ms'), 'a milestone with no base keeps its own_values');
  assert.deepEqual(['pay', 'contract', 'bill', 'pack'].map(id => moveTo(msOps, id)?.do_date), ['2027-04-30', '2027-03-30', '2027-04-20', '2027-04-16']);
  const dueSet = msOps.find(o => o.id === 'due' && o.kind === 'task.set') as Extract<TuOp, { kind: 'task.set' }>;
  assert.deepEqual(dueSet.value, { due_date: '2027-04-27' }, 'due_base follows');
  assert.ok(msOps.every(op => isTuOp(op)));
});

test('store rule: a date or due set by hand drops only that link (other keys kept); a command that writes own_values decides itself', () => {
  const rows = moving();
  const byId = rowsById(rows);
  const ops = linkRuleOps([moveOp(byId.get('bill')!, '2027-03-25')], rows, TODAY, AT);
  assert.deepEqual(ops.map(o => o.kind), ['task.set']);
  assert.deepEqual(ownOf(ops, 'bill')?.own_values, { place: '구청' });
  const dueOp: TuOp = { id: 'due', opId: newOpId(), at: AT, kind: 'task.set', group: 'due', base: 3, value: { due_date: '2027-03-20' } };
  assert.equal(ownOf(linkRuleOps([dueOp], rows, TODAY, AT), 'due')?.own_values, null, 'nothing left: null');
  const own: TuOp = { id: 'bill', opId: newOpId(), at: AT, kind: 'task.set', group: 'extra', base: 3,
    value: { own_values: { base: { id: 'ms', gap: gap(0, -5) } } } };
  assert.deepEqual(linkRuleOps([own, moveOp(byId.get('bill')!, '2027-03-26')], rows, TODAY, AT), [], 'linking and its counted move together');
  // An undo is never a hand move; rule-made ops are not read again.
  const undo = { ...moveOp(byId.get('bill')!, '2027-03-25'), undoOf: newOpId() } as TuOp;
  assert.deepEqual(linkRuleOps([undo], rows, TODAY, AT), []);
  const made = linkRuleOps([moveOp(byId.get('ms')!, '2027-04-30')], rows, TODAY, AT);
  assert.deepEqual(linkRuleOps(made, rows, TODAY, AT), []);
  // No link anywhere: nothing to do.
  assert.deepEqual(linkRuleOps([moveOp(byId.get('fixed')!, '2027-03-11')], [byId.get('fixed')!], TODAY, AT), []);
});

test('store rule: a task moved to another folder drops its links; its followers keep their dates and drop theirs', () => {
  const rows = moving();
  const toTrip: TuOp = { id: 'pay', opId: newOpId(), at: AT, kind: 'task.set', group: 'folder', base: 3, value: { folder_id: 'trip' } };
  const ops = linkRuleOps([toTrip], rows, TODAY, AT);
  assert.deepEqual(ownOf(ops, 'pay')?.own_values, { milestone: true });
  assert.equal(ownOf(ops, 'pack')?.own_values, null);
  assert.ok(!ops.some(o => o.kind === 'task.move'), 'dates stay');
  const same: TuOp = { ...toTrip, value: { folder_id: 'move' } } as TuOp;
  assert.deepEqual(linkRuleOps([same], rows, TODAY, AT), []);
});

test('§12: a milestone that goes away fixes its direct followers at their counted date; without a date: no date + 확인', () => {
  const rows = moving();
  const del: TuOp = { id: 'ms', opId: newOpId(), at: AT, kind: 'task.delete', base: 3, deleteBatch: newOpId() };
  const ops = linkRuleOps([del], rows, TODAY, AT);
  assert.deepEqual(ownOf(ops, 'pay')?.own_values, { milestone: true });
  assert.deepEqual(ownOf(ops, 'bill')?.own_values, { place: '구청' });
  assert.equal(ownOf(ops, 'due')?.own_values, null);
  assert.ok(!ownOf(ops, 'pack'), 'the chain below a follower keeps counting from that follower');
  assert.deepEqual(ownOf(ops, 'done')?.own_values, null, 'a done follower loses the link and keeps its date');
  assert.ok(!ops.some(o => o.kind === 'task.move'), 'stored dates already equal the counted ones');
  // Stored dates that drifted (another device): fixed at the counted date.
  const drifted = moving().map(r => r.id === 'bill' ? { ...r, do_date: '2027-01-01' } : r);
  assert.equal(moveTo(linkRuleOps([del], drifted, TODAY, AT), 'bill')?.do_date, '2027-03-21');
  // A milestone without a date: its followers get no date and a '확인' no-base, other checks kept, and keep their link to it
  // (r3 rule 8, Codex r2 #15: back from the trash on a day, or 날짜 정하기, it dates them again).
  const undated = [row('m', null, { milestone: true }), row('s', null, { checks: ['ampm'], ...on('m', gap(0, -14)) }),
    row('t', '2027-01-09', on('m', gap(0, 2)))];
  const gone = detachFromOps(rowsById(undated), new Set(['m']), TODAY, AT);
  assert.deepEqual(ownOf(gone, 's')?.own_values, { checks: ['ampm', 'no-base'], ...on('m', gap(0, -14)) });
  assert.deepEqual(ownOf(gone, 't')?.own_values, { checks: ['no-base'], ...on('m', gap(0, 2)) });
  assert.deepEqual(moveTo(gone, 't'), { do_unit: 'none', do_date: null, do_time: null });
  assert.ok(gone.every(op => isTuOp(op)));
  // Followers deleted in the same command are left alone.
  const both: TuOp[] = [del, { ...del, id: 'bill', opId: newOpId() } as TuOp];
  assert.ok(!ownOf(linkRuleOps(both, rows, TODAY, AT), 'bill'));
});

test('store: moveTask on a milestone moves its follower in one command; a hand move of the follower drops its link', async () => {
  const { createTuStore } = await import('../store/create-store');
  const { memoryDatabase } = await import('../store/idb');
  const { newTaskId } = await import('../model/ids');
  const store = await createTuStore({ owner: 'synthetic-linked-dates', database: memoryDatabase({ durable: true }), autoSync: false, now: () => AT,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: () => null, setItem() {}, removeItem() {} }, tabs: {} } as never);
  try {
    const ms = newTaskId(), pack = newTaskId();
    await store.putTask(ms, { title: '이사 날', sort_key: 'A', do_unit: 'day', do_date: '2027-03-31' } as never);
    await store.putTask(pack, { title: '짐 싸기', sort_key: 'B', do_unit: 'day', do_date: '2027-03-17' } as never);
    const setOwn = (id: string, own: unknown) => store.commitOps([{ kind: 'task.set', group: 'extra', id, base: store.getTask(id)!.seq, opId: newOpId(),
      at: AT, value: { own_values: own } } as never]);
    await setOwn(ms, { milestone: true });
    await setOwn(pack, { base: { id: ms, gap: gap(0, -14) } });
    await store.moveTask(ms, { do_unit: 'day', do_date: '2027-04-30', do_time: null }, 'A', TODAY);
    assert.equal(store.getTask(ms)!.do_date, '2027-04-30');
    assert.equal(store.getTask(pack)!.do_date, '2027-04-16', 'the follower recounts from the moved milestone');
    assert.deepEqual(store.getTask(pack)!.own_values, { base: { id: ms, gap: gap(0, -14) } }, 'and keeps its link');
    // A hand move of the follower drops its link (P3 manual edit).
    await store.moveTask(pack, { do_unit: 'day', do_date: '2027-04-20', do_time: null }, 'B', TODAY);
    assert.equal(store.getTask(pack)!.own_values, null);
  } finally { store.close(); }
});

test('int-v14: a move or due that lands on the counted date is not a hand edit — a screen may send the followers itself', () => {
  const rows = moving();
  const byId = rowsById(rows);
  const msNew = '2027-04-30';
  // The screen moves the milestone, the chained milestone, and pack (counted from pay's new date), and sets due's due.
  const dueSet: TuOp = { id: 'due', opId: newOpId(), at: AT, kind: 'task.set', group: 'due', base: 3, value: { due_date: '2027-04-27' } };
  const asked = [moveOp(byId.get('ms')!, msNew), moveOp(byId.get('pay')!, msNew), moveOp(byId.get('pack')!, '2027-04-16'), dueSet];
  const ops = linkRuleOps(asked, rows, TODAY, AT);
  for (const id of ['pay', 'pack', 'due']) assert.ok(!ownOf(ops, id), id + ' keeps its link');
  assert.ok(!moveTo(ops, 'pack') && !ops.some(o => o.id === 'due' && o.kind === 'task.set' && o.group === 'due'), 'nothing moved twice');
  assert.deepEqual(['contract', 'bill'].map(id => moveTo(ops, id)?.do_date), ['2027-03-30', '2027-04-20'], 'the rest still follow');
  // A follower moved anywhere else is a hand move: its link goes.
  const hand = linkRuleOps([moveOp(byId.get('ms')!, msNew), moveOp(byId.get('pack')!, '2027-04-18')], rows, TODAY, AT);
  assert.deepEqual(ownOf(hand, 'pack')?.own_values, null);
  const handDue = linkRuleOps([{ ...dueSet, value: { due_date: '2027-03-30' } } as TuOp], rows, TODAY, AT);
  assert.deepEqual(ownOf(handDue, 'due')?.own_values, null, 'a due set by hand drops due_base');
});

test('store: one command moves the milestone; the followers ride in it, and one undo puts them all back', async () => {
  const { createTuStore } = await import('../store/create-store');
  const { memoryDatabase } = await import('../store/idb');
  const { newTaskId } = await import('../model/ids');
  const store = await createTuStore({ owner: 'synthetic-linked-undo', database: memoryDatabase({ durable: true }), autoSync: false, now: () => AT,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: () => null, setItem() {}, removeItem() {} }, tabs: {} } as never);
  try {
    const ms = newTaskId(), pack = newTaskId(), due = newTaskId();
    await store.putTask(ms, { title: '이사 날', sort_key: 'A', do_unit: 'day', do_date: '2027-03-31' } as never);
    await store.putTask(pack, { title: '짐 싸기', sort_key: 'B', do_unit: 'day', do_date: '2027-03-17' } as never);
    await store.putTask(due, { title: '전입 신고', sort_key: 'C', do_unit: 'none', do_date: null, due_date: '2027-04-14' } as never);
    const setOwn = (id: string, own: unknown) => store.commitOps([{ kind: 'task.set', group: 'extra', id, base: store.getTask(id)!.seq, opId: newOpId(),
      at: AT, value: { own_values: own } } as never]);
    await setOwn(ms, { milestone: true });
    await setOwn(pack, { base: { id: ms, gap: gap(0, -14) } });
    await setOwn(due, { due_base: { id: ms, gap: gap(0, 14) } });
    const move: TuOp = { kind: 'task.move', id: ms, opId: newOpId(), at: AT, base: store.getTask(ms)!.seq, today: TODAY,
      to: { do_unit: 'day', do_date: '2027-04-30', do_time: null }, sort_key: 'A' };
    await store.commitOps([move]);
    assert.deepEqual([store.getTask(pack)!.do_date, store.getTask(due)!.due_date], ['2027-04-16', '2027-05-14']);
    await store.undo({ firstOpId: move.opId });
    assert.deepEqual([store.getTask(ms)!.do_date, store.getTask(pack)!.do_date, store.getTask(due)!.due_date], ['2027-03-31', '2027-03-17', '2027-04-14']);
    assert.deepEqual(store.getTask(pack)!.own_values, { base: { id: ms, gap: gap(0, -14) } }, 'the link survives the undo');
  } finally { store.close(); }
});

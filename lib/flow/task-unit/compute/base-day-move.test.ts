// 기준 날 옮기기 (FOLDER-FINITE-v1 2절 '날짜 바꾸기', 결정 4; compute/base-day-move.ts). Synthetic rows only.
// 1. Which rows move: the folder's open one-time tasks with a day (mine in a received folder too, 하위 with their own day),
//    by the same days; the linked ones are left to the link rule; done, 일정, other 기준 날, repeats' rows, period rows,
//    undated rows and other folders stay. Before today lands on today; an own 마감 moves along, never before the new day.
// 2. On a device store: the 기준 날 and those tasks go in one command, the linked task follows by its gap, and one 되돌리기
//    puts every one of them back (완료 기준 2).
import assert from 'node:assert/strict';
import test from 'node:test';
import { BASEDAY_MOVES_OPEN, baseDayPlan, baseDayPlanOps, baseDayShiftOps, baseDayShifts } from './base-day-move';
import type { TuTask } from '../model/types';
import type { TuOp } from '../model/ops';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { newFolderId, newOpId, newTaskId } from '../model/ids';

const TODAY = '2026-12-10', CLOCK = Date.parse('2026-12-10T01:00:00Z');
let n = 0;
const row = (id: string, extra: Partial<TuTask> = {}): TuTask => ({
  id, folder_id: 'folder-move', parent_id: null, title: id, memo: null, status: 'open', percent: 0, done_on: null, do_unit: 'day',
  do_date: '2027-02-10', do_time: null, due_date: null, wait_since: null, sort_key: 'k' + String(++n).padStart(3, '0'), first_date: null,
  postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, ext: {}, groups: {},
  seq: 3, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, delete_batch: null, ...extra,
} as TuTask);
const MS = { milestone: true } as TuTask['own_values'];
const rows = () => [
  row('m1', { do_date: '2027-02-20', own_values: MS }),
  row('f1', { do_date: '2027-02-13', own_values: { base: { id: 'm1', gap: { months: 0, days: -7 } } } as TuTask['own_values'] }),
  row('t1', { do_date: '2027-02-10', due_date: '2027-02-12' }),
  row('t2-mine', { do_date: '2027-02-15', origin: null }),
  row('t3-received', { do_date: '2027-02-16', origin: { import_id: 'import-1', step_id: 'step-1', offset: -4 } } as Partial<TuTask>),
  row('s1-sub', { folder_id: null, parent_id: 't1', do_date: '2027-02-11' }),
  row('d1-done', { status: 'done', done_on: '2026-12-09' }),
  row('e1-event', { ext: { event: { v: 1 } } }),
  row('m2-other-base', { do_date: '2027-03-01', own_values: MS }),
  row('r1-from-repeat', { repeat_from: { repeat_id: 'repeat-1', day: '2027-02-10' } } as Partial<TuTask>),
  row('w1-week', { do_unit: 'week', do_date: '2027-02-08' }),
  row('u1-undated', { do_unit: 'none', do_date: null }),
  row('x1-trash', { deleted_at: '2026-12-05T00:00:00Z' }),
  row('o1-other-folder', { folder_id: 'folder-other' }),
];

test('기준 날 옮기기 1: the folder\'s open one-time tasks move by the same days; the rest stay', () => {
  assert.equal(BASEDAY_MOVES_OPEN, false, 'the screen switch waits for the 기준 날 sheet');
  const shifts = baseDayShifts(rows(), 'm1', '2027-02-20', '2027-02-27', TODAY);
  assert.deepEqual(shifts.map(s => [s.task.id, s.to, s.dueTo]), [
    ['f1', '2027-02-20', null],
    ['t1', '2027-02-17', '2027-02-19'],
    ['t2-mine', '2027-02-22', null],
    ['t3-received', '2027-02-23', null],
    ['s1-sub', '2027-02-18', null],
  ]);
  // back by 30 days: before today lands on today; the 마감 never before the new day
  const back = baseDayShifts(rows(), 'm1', '2027-02-20', '2027-01-21', TODAY);
  assert.deepEqual(back.find(s => s.task.id === 't1') && [back.find(s => s.task.id === 't1')!.to, back.find(s => s.task.id === 't1')!.dueTo],
    ['2027-01-11', '2027-01-13']);
  const far = baseDayShifts(rows(), 'm1', '2027-02-20', '2026-12-01', TODAY);
  assert.ok(far.every(s => s.to === TODAY), JSON.stringify(far.map(s => s.to)));
  assert.equal(far.find(s => s.task.id === 't1')!.dueTo, TODAY);
  // nothing moves without two days, on the same day, or for a row that is not a 기준 날
  for (const [id, from, to] of [['m1', null, '2027-02-27'], ['m1', '2027-02-20', null], ['m1', '2027-02-20', '2027-02-20'], ['t1', '2027-02-10', '2027-02-17']] as const)
    assert.deepEqual(baseDayShifts(rows(), id, from, to, TODAY), [], `${id} ${from} ${to}`);
  // the ops: a move per task, a 마감 op only where one moved
  const ops = baseDayShiftOps(shifts, TODAY, () => ({ opId: newOpId(), at: CLOCK }));
  assert.deepEqual(ops.map(o => [o.kind, o.id]), [['task.move', 'f1'], ['task.move', 't1'], ['task.set', 't1'], ['task.move', 't2-mine'], ['task.move', 't3-received'], ['task.move', 's1-sub']]);
});

test('기준 날 옮기기 1b (Codex P2-4): linked tasks follow the same conditions; [할 일은 그대로 두기] keeps them all', () => {
  const link = (days: number) => ({ base: { id: 'm1', gap: { months: 0, days } } }) as TuTask['own_values'];
  const more = () => [...rows(),
    row('le-event', { own_values: link(-1), ext: { event: { v: 1 } } }),
    row('lr-repeat', { own_values: link(-2), repeat_from: { repeat_id: 'repeat-1', day: '2027-02-18' } } as Partial<TuTask>),
    row('ld-done', { own_values: link(-3), status: 'done', done_on: '2026-12-09' }),
    row('lw-week', { own_values: link(-14), do_unit: 'week', do_date: '2027-02-01' }),
    row('ldue', { do_date: '2027-02-14', own_values: { due_base: { id: 'm1', gap: { months: 0, days: 2 } } } as TuTask['own_values'] }),
  ];
  // moving: a linked 일정 and a row from a repeat stay and stop counting; a done one and a week row are not touched here
  const go = baseDayPlan(more(), 'm1', '2027-02-20', '2027-02-27', TODAY);
  assert.deepEqual(go.unlinks.map(u => [u.task.id, u.drop]), [['le-event', ['base']], ['lr-repeat', ['base']]]);
  assert.ok(go.shifts.some(x => x.task.id === 'f1' && x.to === '2027-02-20'));
  assert.ok(go.shifts.some(x => x.task.id === 'ldue' && x.to === '2027-02-21' && x.dueTo === null), 'its 마감 is left to the link rule');
  assert.ok(!go.shifts.some(x => ['ld-done', 'lw-week', 'le-event', 'lr-repeat'].includes(x.task.id)));
  // before today: the linked one lands on today too
  assert.equal(baseDayPlan(more(), 'm1', '2027-02-20', '2026-12-11', TODAY).shifts.find(x => x.task.id === 'f1')!.to, TODAY);
  // keep: nothing moves, every open linked task stops counting (done ones keep their link, as the link rule ignores them)
  const keep = baseDayPlan(more(), 'm1', '2027-02-20', '2027-02-27', TODAY, true);
  assert.deepEqual(keep.shifts, []);
  assert.deepEqual(keep.unlinks.map(u => [u.task.id, u.drop]),
    [['f1', ['base']], ['le-event', ['base']], ['lr-repeat', ['base']], ['lw-week', ['base']], ['ldue', ['due_base']]]);
  const ops = baseDayPlanOps(keep, TODAY, () => ({ opId: newOpId(), at: CLOCK }));
  assert.ok(ops.every(o => o.kind === 'task.set' && o.group === 'extra'));
  assert.deepEqual((ops[0] as { value: { own_values: unknown } }).value.own_values, null, 'f1 had only the link');
});

const owner = '00000000-0000-4000-8000-' + 'c'.padStart(12, '0');
async function device(db: TuMemoryBackend) {
  const storage = new Map<string, string>();
  return createTuStore({
    owner, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => db.handle(owner, req), wait: async () => {},
  });
}

test('기준 날 옮기기 2: one command with the 기준 날, the linked task follows by its gap, one 되돌리기 puts all back', async () => {
  const db = new TuMemoryBackend([owner], () => CLOCK);
  const store = await device(db);
  try {
    const head = () => ({ opId: newOpId(), at: CLOCK });
    const folder = newFolderId(), [m1, f1, t1, t2, d1] = [newTaskId(), newTaskId(), newTaskId(), newTaskId(), newTaskId()];
    const put = (id: string, date: string, key: string, due: string | null = null) =>
      store.putTask(id, { do_unit: 'day', do_date: date, do_time: null, folder_id: folder, parent_id: null, sort_key: key, title: key, ...(due ? { due_date: due } : {}) } as never);
    const own = (id: string, value: unknown): TuOp => ({ kind: 'task.set', id, ...head(), base: store.getTask(id)!.seq, group: 'extra', value: { own_values: value } } as TuOp);
    await store.commitOps([{ kind: 'folder.put', id: folder, ...head(), row: { title: '이사', sort_key: 'A' } } as TuOp]);
    await put(m1, '2027-02-20', 'A'); await put(f1, '2027-02-13', 'B'); await put(t1, '2027-02-10', 'C', '2027-02-12');
    await put(t2, '2027-02-15', 'D'); await put(d1, '2027-02-11', 'E');
    await store.commitOps([own(m1, { milestone: true }), own(f1, { base: { id: m1, gap: { months: 0, days: -7 } } })]);
    await store.commitOps([{ kind: 'task.set', id: d1, ...head(), base: store.getTask(d1)!.seq, group: 'done', value: { status: 'done', percent: 100, done_on: TODAY } } as TuOp]);
    assert.equal(store.getTask(t1)!.due_date, '2027-02-12');
    const before = new Map(store.getTasks().map(t => [t.id, [t.do_date, t.due_date, t.status]]));

    const m = store.getTask(m1)!;
    const shifts = baseDayShifts(store.getTasks(), m1, '2027-02-20', '2027-02-27', TODAY);
    const ops: TuOp[] = [{ kind: 'task.move', id: m1, ...head(), base: m.seq, today: TODAY, sort_key: m.sort_key,
      to: { do_unit: 'day', do_date: '2027-02-27', do_time: null } } as TuOp, ...baseDayShiftOps(shifts, TODAY, head)];
    await store.commitOps(ops);
    const at = (id: string) => [store.getTask(id)!.do_date, store.getTask(id)!.due_date];
    assert.deepEqual([at(m1), at(f1), at(t1), at(t2), at(d1)],
      [['2027-02-27', null], ['2027-02-20', null], ['2027-02-17', '2027-02-19'], ['2027-02-22', null], ['2027-02-11', null]]);
    await store.undo({ firstOpId: ops[0].opId });
    for (const t of store.getTasks()) assert.deepEqual([t.do_date, t.due_date, t.status], before.get(t.id), t.id);
    assert.equal(JSON.stringify(store.getTask(f1)!.own_values), JSON.stringify({ base: { id: m1, gap: { months: 0, days: -7 } } }), 'link back too');

    // [할 일은 그대로 두기]: only the 기준 날 moves; the linked one stays and stops counting; one 되돌리기 brings the link back
    const keepPlan = baseDayPlan(store.getTasks(), m1, '2027-02-20', '2027-03-06', TODAY, true);
    const m1b = store.getTask(m1)!;
    const keepOps: TuOp[] = [{ kind: 'task.move', id: m1, ...head(), base: m1b.seq, today: TODAY, sort_key: m1b.sort_key,
      to: { do_unit: 'day', do_date: '2027-03-06', do_time: null } } as TuOp, ...baseDayPlanOps(keepPlan, TODAY, head)];
    await store.commitOps(keepOps);
    assert.deepEqual([at(m1), at(f1), at(t1), at(t2)], [['2027-03-06', null], ['2027-02-13', null], ['2027-02-10', '2027-02-12'], ['2027-02-15', null]]);
    assert.equal(store.getTask(f1)!.own_values, null);
    await store.undo({ firstOpId: keepOps[0].opId });
    assert.deepEqual([at(m1), at(f1)], [['2027-02-20', null], ['2027-02-13', null]]);
    assert.equal(JSON.stringify(store.getTask(f1)!.own_values), JSON.stringify({ base: { id: m1, gap: { months: 0, days: -7 } } }));

    // back into the past: the linked one lands on today and stops counting (a hand move off its counted day)
    const pastPlan = baseDayPlan(store.getTasks(), m1, '2027-02-20', '2026-12-12', TODAY);
    const m1c = store.getTask(m1)!;
    await store.commitOps([{ kind: 'task.move', id: m1, ...head(), base: m1c.seq, today: TODAY, sort_key: m1c.sort_key,
      to: { do_unit: 'day', do_date: '2026-12-12', do_time: null } } as TuOp, ...baseDayPlanOps(pastPlan, TODAY, head)]);
    assert.deepEqual([at(m1)[0], at(f1)[0], at(t1)[0], at(t2)[0]], ['2026-12-12', TODAY, TODAY, TODAY]);
    assert.equal(store.getTask(f1)!.own_values, null);

    // Codex e5e05c7d P2-4: the linked task is already on today and today is still past its counted day — no move is written
    // for it, and the link rule must not count it to yesterday. 기준 날 12/12 with D−2 on 12/10 (today), moved to 12/11.
    const [m2, f2] = [newTaskId(), newTaskId()];
    await put(m2, '2026-12-12', 'F'); await put(f2, TODAY, 'G');
    await store.commitOps([own(m2, { milestone: true }), own(f2, { base: { id: m2, gap: { months: 0, days: -2 } } })]);
    const samePlan = baseDayPlan(store.getTasks(), m2, '2026-12-12', '2026-12-11', TODAY);
    assert.deepEqual(samePlan.shifts.filter(x => x.task.id === f2).map(x => [x.from, x.to]), [[TODAY, TODAY]]);
    assert.deepEqual(samePlan.unlinks.map(u => [u.task.id, u.drop]), [[f2, ['base']]]);
    const m2r = store.getTask(m2)!;
    const sameOps: TuOp[] = [{ kind: 'task.move', id: m2, ...head(), base: m2r.seq, today: TODAY, sort_key: m2r.sort_key,
      to: { do_unit: 'day', do_date: '2026-12-11', do_time: null } } as TuOp, ...baseDayPlanOps(samePlan, TODAY, head)];
    assert.ok(!sameOps.some(o => o.kind === 'task.move' && o.id === f2), 'no move written for it');
    await store.commitOps(sameOps);
    assert.deepEqual([at(m2)[0], at(f2)[0], store.getTask(f2)!.own_values], ['2026-12-11', TODAY, null], 'stays on today, link gone');
    await store.flush();
    const srv = db.inspectMigration(owner).rows.tasks.find(x => x.id === f2)!;
    assert.deepEqual([srv.do_date, srv.own_values], [TODAY, null], 'the server holds the same');
    await store.undo({ firstOpId: sameOps[0].opId });
    assert.deepEqual([at(m2)[0], at(f2)[0]], ['2026-12-12', TODAY]);
    assert.equal(JSON.stringify(store.getTask(f2)!.own_values), JSON.stringify({ base: { id: m2, gap: { months: 0, days: -2 } } }), 'link back');
  } finally { store.close(); }
});

/**
 * 기록 종류 v3, Codex int-g r3: properties that hold whatever order the commands arrive in and however often one is resent
 * (same opId), on the memory backend (the rules the SQL mirrors, 20261124140000).
 *
 * 1. An undo puts back only what its command wrote, while nobody else has written it since — never another device's number,
 *    percent or ending (a percent from the reading app, 100%, a 완료 on a round).
 * 2. Later days move back by exactly what the undone command moved them (after the 0 bound), and days that followed it move
 *    with the day before them: with adds elsewhere, the end is as if the command had never been.
 * 3. A day's percent is that day's number over the goal and the task's is the last day's (100 when done), the same in every
 *    order.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { newBatchId, newCmdId, newFolderId, newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { nextGoal } from '../model/task-extra';
import { goalPercent } from '../model/goal';
import { TuMemoryBackend } from './memory-backend';

const owner = '00000000-0000-4000-8000-000000000001', T0 = Date.UTC(2026, 10, 24, 3), day = '2026-11-24', day1 = '2026-11-23';
type Step = { device: string; make: (f: Fixture, sent: Map<string, TuOp>) => TuOp; key: string };
type Fixture = ReturnType<typeof fixture>;
function fixture() {
  const db = new TuMemoryBackend([owner], () => T0);
  const apply = (op: TuOp, device: string) => {
    const reply = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: db.flowSnapshot(owner).cursor, batchId: newBatchId(), deviceId: device, commands: [{ cmdId: newCmdId(), ops: [op] }] } });
    assert.ok(reply.ok && reply.value && 'results' in reply.value, JSON.stringify(reply));
    return (reply.value.results as { result: string }[])[0].result;
  };
  const snap = () => db.flowSnapshot(owner);
  const folderId = newFolderId(), id = newTaskId();
  apply({ kind: 'folder.put', id: folderId, opId: newOpId(), at: T0, row: { title: '기록', sort_key: 'A' } }, 'setup');
  apply({ kind: 'task.put', id, opId: newOpId(), at: T0, row: { title: '할 일', folder_id: folderId, do_unit: 'day', do_date: day, sort_key: 'A' } }, 'setup');
  const row = () => snap().tasks.find((t) => t.id === id)!;
  const record = (d = day) => snap().dayRecords.find((r) => r.task_id === id && r.day === d && !r.deleted_at);
  return { db, apply, snap, id, folderId, row, record };
}
const put = (f: Fixture, extra: Record<string, unknown>, d = day) => ({ kind: 'record.put', id: f.id, opId: newOpId(), at: T0, base: 0, day: d, percent: 0, ...extra }) as TuOp;
const goalOp = (f: Fixture, target: number, unit: string) => ({ kind: 'task.set', id: f.id, opId: newOpId(), at: T0, base: 0, group: 'extra',
  value: { own_values: nextGoal(null, { target, unit }) } }) as TuOp;
const undoOf = (f: Fixture, sent: Map<string, TuOp>, key: string, d = day) => put(f, { undoOf: (sent.get(key) as { opId: string }).opId }, d);

/** Every way to interleave the devices' sequences (each device keeps its own order). */
function interleavings(seqs: Step[][]): Step[][] {
  if (seqs.every((s) => !s.length)) return [[]];
  return seqs.flatMap((s, i) => s.length ? interleavings(seqs.map((t, j) => j === i ? t.slice(1) : t)).map((rest) => [s[0], ...rest]) : []);
}
/** Each order three ways: as is, every command sent twice in a row, every command sent again at the end (same opId). */
function run(setup: (f: Fixture, sent: Map<string, TuOp>) => void, seqs: Step[][], check: (f: Fixture, order: string) => void) {
  let runs = 0;
  for (const order of interleavings(seqs)) for (const resend of ['none', 'twice', 'end'] as const) {
    const f = fixture(), sent = new Map<string, TuOp>();
    setup(f, sent);
    const ops: [TuOp, string][] = [];
    for (const step of order) {
      const op = step.make(f, sent); sent.set(step.key, op);
      f.apply(op, step.device); ops.push([op, step.device]);
      if (resend === 'twice') f.apply(op, step.device);
    }
    if (resend === 'end') for (const [op, device] of ops) f.apply(op, device);
    check(f, order.map((s) => s.key).join(' → ') + ' / resend ' + resend);
    runs++;
  }
  return runs;
}
/** Property 3, checked after every run: each day's percent is its number over the goal; the task's is the last day's. */
function percentsFollowNumbers(f: Fixture, target: number, label: string) {
  const records = f.snap().dayRecords.filter((r) => r.task_id === f.id && !r.deleted_at && r.amount != null).sort((a, b) => a.day.localeCompare(b.day));
  for (const r of records) assert.equal(r.percent, goalPercent(r.amount!, { target, unit: '분' }), label + ': ' + r.day);
  const last = records.at(-1)?.amount ?? 0;
  assert.equal(f.row().percent, f.row().status === 'done' ? 100 : goalPercent(last, { target, unit: '분' }), label + ': task');
}

test('property 1: undoing a percent from the reading app never takes another device\'s number, percent or ending', () => {
  // A (reading app, percent only) 30%; B sets 10회 and records 3; A undoes. Every order: 3회, open, 30%, day 30%.
  const thirty: Step[] = [{ device: 'reader-a', key: 'A 30%', make: (f) => put(f, { percent: 30 }) },
    { device: 'reader-a', key: 'A undo', make: (f, sent) => undoOf(f, sent, 'A 30%') }];
  const b: Step[] = [{ device: 'writer-b', key: 'B 10회', make: (f) => goalOp(f, 10, '회') },
    { device: 'writer-b', key: 'B +3', make: (f) => put(f, { add: 3 }) }];
  const n1 = run(() => {}, [thirty, b], (f, order) => {
    assert.deepEqual([f.record()?.amount, f.row().status, f.row().percent, f.record()?.percent], [3, 'open', 30, 30], order);
  });
  // A 100%; B sets 3회 and records 3 (3/3 ends it); A undoes. Every order: 3회, done, 100%, full.
  const hundred: Step[] = [{ device: 'reader-a', key: 'A 100%', make: (f) => put(f, { percent: 100 }) },
    { device: 'reader-a', key: 'A undo', make: (f, sent) => undoOf(f, sent, 'A 100%') }];
  const b3: Step[] = [{ device: 'writer-b', key: 'B 3회', make: (f) => goalOp(f, 3, '회') },
    { device: 'writer-b', key: 'B +3', make: (f) => put(f, { add: 3 }) }];
  const n2 = run(() => {}, [hundred, b3], (f, order) => {
    assert.deepEqual([f.record()?.amount, f.row().status, f.row().percent, f.record()?.done_kind], [3, 'done', 100, 'full'], order);
  });
  // Without a goal: A 30%, B 30% (B sets the very same value itself), A undoes. B's 30% stands in every order: after A it is
  // B's (A no longer owns the ending), before A it is what A's undo puts back, after the undo it is the last word.
  const plain: Step[] = [{ device: 'reader-a', key: 'A 30%', make: (f) => put(f, { percent: 30 }) },
    { device: 'reader-a', key: 'A undo', make: (f, sent) => undoOf(f, sent, 'A 30%') }];
  const same: Step[] = [{ device: 'reader-b', key: 'B 30%', make: (f) => put(f, { percent: 30 }) }];
  const n3 = run(() => {}, [plain, same], (f, order) => {
    assert.deepEqual([f.row().status, f.row().percent], ['open', 30], order);
  });
  assert.ok(n1 === 18 && n2 === 18 && n3 === 9, [n1, n2, n3].join());
});

test('property 1 on a round: undoing a 완료 another device chose since, or one the goal reached since, keeps theirs', () => {
  const runRound = (goal: { target: number; unit: string } | null, bStep: (rid: string) => Record<string, unknown>, expect: (o: Record<string, unknown>) => void) => {
    let runs = 0;
    const a = (rid: string): Step[] => [{ device: 'reader-a', key: 'A done', make: () => ({ kind: 'occ.put', id: rid, opId: newOpId(), at: T0, base: 0, day, value: { status: 'done', done_on: day } }) as TuOp },
      { device: 'reader-a', key: 'A undo', make: (_f, sent) => ({ kind: 'stage3.undo', id: rid, opId: newOpId(), at: T0, undoOf: (sent.get('A done') as { opId: string }).opId }) as TuOp }];
    const b = (rid: string): Step[] => [{ device: 'writer-b', key: 'B', make: () => ({ kind: 'occ.put', id: rid, opId: newOpId(), at: T0, base: 0, day, ...bStep(rid) }) as TuOp }];
    const rid = 'repeat-' + newOpId().slice(3);
    runs += run((f) => {
      f.apply({ kind: 'repeat.put', id: rid, opId: newOpId(), at: T0, row: { title: '보리차', folder_id: f.folderId, rule: { freq: 'daily' }, start_date: day,
        ends: { kind: 'none' }, ...(goal ? { goal } : {}) } } as TuOp, 'setup');
    }, [a(rid), b(rid)], (f, order) => {
      const occ = f.snap().occurrences.find((o) => o.repeat_id === rid && o.day === day && !o.deleted_at);
      expect({ ...occ, order });
    });
    return runs;
  };
  // A checks a 1회 round; B's +1 reaches the goal. However they come, the round ends done (1/1) after A's undo.
  const n1 = runRound({ target: 1, unit: '회' }, () => ({ value: {}, add: 1 }), (o) => assert.deepEqual([o.amount, o.status], [1, 'done'], String(o.order)));
  // No goal: A checks, B checks the same round itself (the same value). B's 완료 stands in every order after A's undo.
  const n2 = runRound(null, () => ({ value: { status: 'done', done_on: day } }), (o) => assert.equal(o.status, 'done', String(o.order)));
  assert.ok(n1 === 9 && n2 === 9);
});

test('property 2: later days move back by exactly what the undone command moved them; with adds elsewhere the end is as if it never ran', () => {
  const steps = (): Step[][] => [[{ device: 'a', key: 'A day1 → 5', make: (f) => put(f, { amount: 5 }, day1) },
    { device: 'a', key: 'A undo', make: (f, sent) => undoOf(f, sent, 'A day1 → 5', day1) }],
    [{ device: 'b', key: 'B day2 +3', make: (f) => put(f, { add: 3 }) }]];
  // Day 1 at 30분, day 2 set to 10분 (below it), on a 60분 goal: A's 5 clamps day 2 at 0; its undo gives back exactly 10.
  const n1 = run((f) => {
    f.apply(goalOp(f, 60, '분'), 'setup');
    f.apply(put(f, { amount: 30 }, day1), 'setup');
    f.apply(put(f, { amount: 10 }), 'setup');
  }, steps(), (f, order) => {
    assert.deepEqual([f.record(day1)?.amount, f.record()?.amount], [30, 13], order);
    percentsFollowNumbers(f, 60, order);
  });
  // Day 2 made only by B's +3 (it follows day 1): as if A's 5 had never been, 30 + 3 = 33.
  const n2 = run((f) => {
    f.apply(goalOp(f, 60, '분'), 'setup');
    f.apply(put(f, { amount: 30 }, day1), 'setup');
  }, steps(), (f, order) => {
    assert.deepEqual([f.record(day1)?.amount, f.record()?.amount], [30, 33], order);
    percentsFollowNumbers(f, 60, order);
  });
  assert.ok(n1 === 9 && n2 === 9);
});

test('property 3: a timer past midnight gives the same days and percents in every order: 30분 · 50%, 40분 · 66%, task 66%', () => {
  const start = '2026-11-23T14:55:00.000Z';
  const a: Step[] = [{ device: 'a', key: 'A start', make: (f) => put(f, { started: { from: null, to: start } }, day1) },
    { device: 'a', key: 'A stop +30', make: (f) => put(f, { add: 30, started: { from: start, to: null } }, day1) }];
  const b: Step[] = [{ device: 'b', key: 'B today +10', make: (f) => put(f, { add: 10 }) }];
  const n1 = run((f) => { f.apply(goalOp(f, 60, '분'), 'setup'); }, [a, b], (f, order) => {
    assert.deepEqual([f.record(day1)?.amount, f.record(day1)?.percent, f.record()?.amount, f.record()?.percent, f.row().percent], [30, 50, 40, 66, 66], order);
    percentsFollowNumbers(f, 60, order);
  });
  // And with the stop undone at the end: day 1 has no number, today 10분 · 16%, the timer runs again.
  const withUndo: Step[] = [...a, { device: 'a', key: 'A undo stop', make: (f, sent) => undoOf(f, sent, 'A stop +30', day1) }];
  const n2 = run((f) => { f.apply(goalOp(f, 60, '분'), 'setup'); }, [withUndo, b], (f, order) => {
    assert.deepEqual([f.record(day1)?.amount ?? null, f.record(day1)?.started_at, f.record()?.amount, f.record()?.percent, f.row().percent], [null, start, 10, 16, 16], order);
    percentsFollowNumbers(f, 60, order);
  });
  assert.ok(n1 === 9 && n2 === 12);
});

test('property 1 (개발-B r4): A\'s +1 fills the goal, B\'s held +1 lands after; undoing A\'s leaves B\'s and the goal decides — 3/3 done, round and task', () => {
  // A round of a 3회 repeat at 2/3. Both devices send the screen's 완료 with their +1; B's has the older client time (held).
  const rid = 'repeat-' + newOpId().slice(3);
  const done = { status: 'done', done_on: day, done_kind: 'full', percent: 100 };
  const a: Step[] = [{ device: 'a', key: 'A +1', make: () => ({ kind: 'occ.put', id: rid, opId: newOpId(), at: T0, base: 0, day, value: done, add: 1 }) as TuOp },
    { device: 'a', key: 'A undo', make: (_f, sent) => ({ kind: 'stage3.undo', id: rid, opId: newOpId(), at: T0, undoOf: (sent.get('A +1') as { opId: string }).opId }) as TuOp }];
  const b: Step[] = [{ device: 'b', key: 'B +1 (held)', make: () => ({ kind: 'occ.put', id: rid, opId: newOpId(), at: T0 - 1, base: 0, day, value: done, add: 1 }) as TuOp }];
  const n1 = run((f) => {
    f.apply({ kind: 'repeat.put', id: rid, opId: newOpId(), at: T0, row: { title: '운동', folder_id: f.folderId, rule: { freq: 'daily' }, start_date: day,
      ends: { kind: 'none' }, goal: { target: 3, unit: '회' } } } as TuOp, 'setup');
    f.apply({ kind: 'occ.put', id: rid, opId: newOpId(), at: T0 - 5, base: 0, day, value: {}, add: 2 } as TuOp, 'setup');
  }, [a, b], (f, order) => {
    const occ = f.snap().occurrences.find((o) => o.repeat_id === rid && o.day === day && !o.deleted_at)!;
    assert.deepEqual([occ.amount, occ.status, occ.done_kind, occ.percent], [3, 'done', 'full', 100], order);
  });
  // The same on a task: A's +1 with 끝냄, B's held +1.
  const ta: Step[] = [{ device: 'a', key: 'A +1 끝냄', make: (f) => put(f, { add: 1, end: 'full', percent: 100 }) },
    { device: 'a', key: 'A undo', make: (f, sent) => undoOf(f, sent, 'A +1 끝냄') }];
  const tb: Step[] = [{ device: 'b', key: 'B +1 (held)', make: (f) => ({ ...put(f, { add: 1 }), at: T0 - 1 }) as TuOp }];
  const n2 = run((f) => {
    f.apply(goalOp(f, 3, '회'), 'setup');
    f.apply({ ...put(f, { add: 2 }), at: T0 - 5 } as TuOp, 'setup');
  }, [ta, tb], (f, order) => {
    assert.deepEqual([f.record()?.amount, f.row().status, f.row().percent, f.record()?.done_kind, f.record()?.percent], [3, 'done', 100, 'full', 100], order);
  });
  assert.ok(n1 === 9 && n2 === 9);
});

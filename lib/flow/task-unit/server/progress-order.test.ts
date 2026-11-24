/**
 * 기록 종류 v3, Codex int-g r3 · r4 (총괄 11/25): properties that hold whatever order the commands arrive in and however often
 * one is resent (same opId), on the memory backend (the rules the SQL mirrors, 20261124140000).
 *
 * 1. An undo either puts the record state back exactly as its command found it or changes nothing. It puts it back when
 *    nobody has changed the record state since the command (a task's ending and every day row; a round), and changes nothing
 *    (kept-other) when somebody has: another device's number, percent or ending always stays. A resent command or undo does
 *    nothing again.
 * 2. A one-off task's day records are cumulative: a change to one day moves the later days, and its undo, when it runs, puts
 *    every day back exactly.
 * 3. A day's percent is that day's number over the goal and the task's is the last day's (100 when done), in every order.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { newBatchId, newCmdId, newFolderId, newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { nextGoal } from '../model/task-extra';
import { goalPercent } from '../model/goal';
import { TuMemoryBackend } from './memory-backend';

const owner = '00000000-0000-4000-8000-000000000001', T0 = Date.UTC(2026, 10, 24, 3), day = '2026-11-24', day1 = '2026-11-23';
type Step = { device: string; make: (f: Fixture, sent: Map<string, TuOp>) => TuOp; key: string; undoes?: string };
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
const undoOf = (f: Fixture, sent: Map<string, TuOp>, key: string, d = day, percent = 0) => put(f, { undoOf: (sent.get(key) as { opId: string }).opId, percent }, d);
const repeatPut = (f: Fixture, rid: string, goal: { target: number; unit: string } | null, start = day) => ({ kind: 'repeat.put', id: rid, opId: newOpId(), at: T0,
  row: { title: '운동', folder_id: f.folderId, rule: { freq: 'daily' }, start_date: start, ends: { kind: 'none' }, ...(goal ? { goal } : {}) } }) as TuOp;
const occPut = (rid: string, value: Record<string, unknown>, extra: Record<string, unknown> = {}, d = day) => ({ kind: 'occ.put', id: rid, opId: newOpId(), at: T0, base: 0, day: d, value, ...extra }) as TuOp;
const stage3Undo = (rid: string, sent: Map<string, TuOp>, key: string) => ({ kind: 'stage3.undo', id: rid, opId: newOpId(), at: T0, undoOf: (sent.get(key) as { opId: string }).opId }) as TuOp;

/** The record state an undo works on: the task's ending and every live day row; every live round. */
function state(f: Fixture) {
  const s = f.snap(), pick = (r: object, keys: string[]) => Object.fromEntries(keys.map((k) => [k, Reflect.get(r, k) ?? null]));
  return {
    task: pick(f.row(), ['status', 'percent', 'done_on']),
    days: s.dayRecords.filter((r) => r.task_id === f.id && !r.deleted_at).sort((a, b) => a.day.localeCompare(b.day))
      .map((r) => pick(r, ['day', 'percent', 'amount', 'started_at', 'done_kind'])),
    rounds: s.occurrences.filter((o) => !o.deleted_at).sort((a, b) => (a.repeat_id + a.day).localeCompare(b.repeat_id + b.day))
      .map((o) => pick(o, ['repeat_id', 'day', 'status', 'percent', 'amount', 'started_at', 'done_kind', 'done_on', 'memo'])),
  };
}
type State = ReturnType<typeof state>;
const applied = (r: string | undefined) => r === 'applied' || r === 'revived';

/** Every way to interleave the devices' sequences (each device keeps its own order). */
function interleavings(seqs: Step[][]): Step[][] {
  if (seqs.every((s) => !s.length)) return [[]];
  return seqs.flatMap((s, i) => s.length ? interleavings(seqs.map((t, j) => j === i ? t.slice(1) : t)).map((rest) => [s[0], ...rest]) : []);
}
type Run = { order: string[]; label: string; results: Map<string, string>; before: Map<string, State> };
/**
 * Each order three ways: as is, every command sent twice in a row, every command sent again at the end (same opId); a resend
 * changes nothing. After each undo, property 1: back exactly as its command found it, or unchanged — back when nothing was
 * written between, unchanged (kept-other) when the record differs from what the command left.
 */
function run(setup: (f: Fixture, sent: Map<string, TuOp>) => void, seqs: Step[][], check: (f: Fixture, r: Run) => void) {
  let runs = 0;
  for (const order of interleavings(seqs)) for (const resend of ['none', 'twice', 'end'] as const) {
    const f = fixture(), sent = new Map<string, TuOp>();
    setup(f, sent);
    const r: Run = { order: order.map((s) => s.key), label: order.map((s) => s.key).join(' → ') + ' / resend ' + resend, results: new Map(), before: new Map() };
    const after = new Map<string, State>(), ops: [TuOp, string][] = [];
    order.forEach((step, i) => {
      const op = step.make(f, sent); sent.set(step.key, op);
      r.before.set(step.key, state(f));
      r.results.set(step.key, f.apply(op, step.device)); ops.push([op, step.device]);
      after.set(step.key, state(f));
      if (resend === 'twice') { f.apply(op, step.device); assert.deepEqual(state(f), after.get(step.key), r.label + ': ' + step.key + ' resent'); }
      if (!step.undoes) return;
      const cmd = step.undoes, where = r.label + ': ' + step.key, pre = r.before.get(step.key)!, post = after.get(step.key)!;
      const back = r.before.get(cmd)!, left = after.get(cmd)!, result = r.results.get(step.key);
      assert.ok(isDeepStrictEqual(post, back) || isDeepStrictEqual(post, pre), where + ': neither back exactly nor unchanged');
      const written = r.order.slice(r.order.indexOf(cmd) + 1, i).filter((k) => applied(r.results.get(k)));
      if (!applied(r.results.get(cmd))) assert.deepEqual(post, pre, where);
      else if (!written.length) assert.deepEqual([applied(result), post], [true, back], where + ': nothing written since → back exactly');
      else if (!isDeepStrictEqual(pre, left)) assert.deepEqual([result, post], ['kept-other', pre], where + ': written since → unchanged');
    });
    if (resend === 'end') { const last = state(f); for (const [op, device] of ops) f.apply(op, device); assert.deepEqual(state(f), last, r.label + ': resent at the end'); }
    check(f, r);
    runs++;
  }
  return runs;
}
/** Whether `other` came after the command and before its undo. */
const between = (r: Run, cmd: string, undo: string, other: string) => r.order.indexOf(other) > r.order.indexOf(cmd) && r.order.indexOf(other) < r.order.indexOf(undo);
/** Property 3, checked after every run: each day's percent is its number over the goal; the task's is the last day's. */
function percentsFollowNumbers(f: Fixture, target: number, label: string) {
  const records = f.snap().dayRecords.filter((r) => r.task_id === f.id && !r.deleted_at && r.amount != null).sort((a, b) => a.day.localeCompare(b.day));
  for (const r of records) assert.equal(r.percent, goalPercent(r.amount!, { target, unit: '분' }), label + ': ' + r.day);
  const last = records.at(-1)?.amount ?? 0;
  assert.equal(f.row().percent, f.row().status === 'done' ? 100 : goalPercent(last, { target, unit: '분' }), label + ': task');
}

test('property 1: undoing a percent from the reading app never takes another device\'s number, percent or ending', () => {
  // A (reading app, percent only) 30%; B sets 10회 (not the record) and records 3; A undoes. Every order: 3회, open, 30%.
  const thirty: Step[] = [{ device: 'reader-a', key: 'A 30%', make: (f) => put(f, { percent: 30 }) },
    { device: 'reader-a', key: 'A undo', make: (f, sent) => undoOf(f, sent, 'A 30%'), undoes: 'A 30%' }];
  const b: Step[] = [{ device: 'writer-b', key: 'B 10회', make: (f) => goalOp(f, 10, '회') },
    { device: 'writer-b', key: 'B +3', make: (f) => put(f, { add: 3 }) }];
  const n1 = run(() => {}, [thirty, b], (f, r) => {
    assert.deepEqual([f.record()?.amount, f.row().status, f.row().percent, f.record()?.percent], [3, 'open', 30, 30], r.label);
    if (between(r, 'A 30%', 'A undo', 'B +3')) assert.equal(r.results.get('A undo'), 'kept-other', r.label);
  });
  // A 100%; B sets 3회 and records 3 (3/3 ends it); A undoes. Every order: 3회, done, 100%, full.
  const hundred: Step[] = [{ device: 'reader-a', key: 'A 100%', make: (f) => put(f, { percent: 100 }) },
    { device: 'reader-a', key: 'A undo', make: (f, sent) => undoOf(f, sent, 'A 100%'), undoes: 'A 100%' }];
  const b3: Step[] = [{ device: 'writer-b', key: 'B 3회', make: (f) => goalOp(f, 3, '회') },
    { device: 'writer-b', key: 'B +3', make: (f) => put(f, { add: 3 }) }];
  const n2 = run(() => {}, [hundred, b3], (f, r) => {
    assert.deepEqual([f.record()?.amount, f.row().status, f.row().percent, f.record()?.done_kind], [3, 'done', 100, 'full'], r.label);
  });
  // Without a goal: A 30%, B 30% (B sets the very same value itself), A undoes. B's 30% stands in every order: written after
  // A it is a change (the undo does nothing), before A it is what A's undo puts back, after the undo it is the last word.
  const plain: Step[] = [{ device: 'reader-a', key: 'A 30%', make: (f) => put(f, { percent: 30 }) },
    { device: 'reader-a', key: 'A undo', make: (f, sent) => undoOf(f, sent, 'A 30%'), undoes: 'A 30%' }];
  const same: Step[] = [{ device: 'reader-b', key: 'B 30%', make: (f) => put(f, { percent: 30 }) }];
  const n3 = run(() => {}, [plain, same], (f, r) => {
    assert.deepEqual([f.row().status, f.row().percent], ['open', 30], r.label);
    if (between(r, 'A 30%', 'A undo', 'B 30%')) assert.equal(r.results.get('A undo'), 'kept-other', r.label);
  });
  assert.ok(n1 === 18 && n2 === 18 && n3 === 9, [n1, n2, n3].join());
});

test('property 1 on a round: undoing a 완료 after another device wrote the round does nothing; theirs stays', () => {
  const runRound = (goal: { target: number; unit: string } | null, bStep: () => Record<string, unknown>, expect: (o: Record<string, unknown>, r: Run) => void) => {
    const rid = 'repeat-' + newOpId().slice(3);
    const a: Step[] = [{ device: 'reader-a', key: 'A done', make: () => occPut(rid, { status: 'done', done_on: day }) },
      { device: 'reader-a', key: 'A undo', make: (_f, sent) => stage3Undo(rid, sent, 'A done'), undoes: 'A done' }];
    const b: Step[] = [{ device: 'writer-b', key: 'B', make: () => ({ ...occPut(rid, {}), ...bStep() }) as TuOp }];
    return run((f) => { f.apply(repeatPut(f, rid, goal), 'setup'); }, [a, b], (f, r) => {
      const occ = f.snap().occurrences.find((o) => o.repeat_id === rid && o.day === day && !o.deleted_at);
      expect({ ...occ }, r);
      if (between(r, 'A done', 'A undo', 'B')) assert.equal(r.results.get('A undo'), 'kept-other', r.label);
    });
  };
  // A checks a 1회 round; B's +1 reaches the goal. However they come, the round ends done (1/1).
  const n1 = runRound({ target: 1, unit: '회' }, () => ({ value: {}, add: 1 }), (o, r) => assert.deepEqual([o.amount, o.status], [1, 'done'], r.label));
  // No goal: A checks, B checks the same round itself (the same value). B's 완료 stands in every order.
  const n2 = runRound(null, () => ({ value: { status: 'done', done_on: day } }), (o, r) => assert.equal(o.status, 'done', r.label));
  assert.ok(n1 === 9 && n2 === 9);
});

test('property 2: an earlier day\'s change moves the later days; its undo puts every day back exactly, or does nothing once a day was written since', () => {
  const steps = (): Step[][] => [[{ device: 'a', key: 'A day1 → 5', make: (f) => put(f, { amount: 5 }, day1) },
    { device: 'a', key: 'A undo', make: (f, sent) => undoOf(f, sent, 'A day1 → 5', day1), undoes: 'A day1 → 5' }],
    [{ device: 'b', key: 'B day2 +3', make: (f) => put(f, { add: 3 }) }]];
  // Day 1 at 30분, day 2 set to 10분 (below it), on a 60분 goal: A's 5 clamps day 2 at 0. Its undo gives back exactly 30 and
  // 10 (B's +3 then makes 13); after B's +3 (0 + 3) it does nothing.
  const n1 = run((f) => {
    f.apply(goalOp(f, 60, '분'), 'setup');
    f.apply(put(f, { amount: 30 }, day1), 'setup');
    f.apply(put(f, { amount: 10 }), 'setup');
  }, steps(), (f, r) => {
    assert.deepEqual([f.record(day1)?.amount, f.record()?.amount], between(r, 'A day1 → 5', 'A undo', 'B day2 +3') ? [5, 3] : [30, 13], r.label);
    percentsFollowNumbers(f, 60, r.label);
  });
  // Day 2 made only by B's +3 (it follows day 1): 30 + 3 = 33 when A's undo runs, 5 + 3 = 8 when it does nothing.
  const n2 = run((f) => {
    f.apply(goalOp(f, 60, '분'), 'setup');
    f.apply(put(f, { amount: 30 }, day1), 'setup');
  }, steps(), (f, r) => {
    assert.deepEqual([f.record(day1)?.amount, f.record()?.amount], between(r, 'A day1 → 5', 'A undo', 'B day2 +3') ? [5, 8] : [30, 33], r.label);
    percentsFollowNumbers(f, 60, r.label);
  });
  assert.ok(n1 === 9 && n2 === 9);
});

test('property 3: a timer past midnight gives the same days and percents in every order: 30분 · 50%, 40분 · 66%, task 66%', () => {
  const start = '2026-11-23T14:55:00.000Z';
  const a: Step[] = [{ device: 'a', key: 'A start', make: (f) => put(f, { started: { from: null, to: start } }, day1) },
    { device: 'a', key: 'A stop +30', make: (f) => put(f, { add: 30, started: { from: start, to: null } }, day1) }];
  const b: Step[] = [{ device: 'b', key: 'B today +10', make: (f) => put(f, { add: 10 }) }];
  const n1 = run((f) => { f.apply(goalOp(f, 60, '분'), 'setup'); }, [a, b], (f, r) => {
    assert.deepEqual([f.record(day1)?.amount, f.record(day1)?.percent, f.record()?.amount, f.record()?.percent, f.row().percent], [30, 50, 40, 66, 66], r.label);
    percentsFollowNumbers(f, 60, r.label);
  });
  // With the stop undone at the end: day 1 has no number, today 10분 · 16%, the timer runs again — unless B's +10 came after
  // the stop, when the undo does nothing.
  const withUndo: Step[] = [...a, { device: 'a', key: 'A undo stop', make: (f, sent) => undoOf(f, sent, 'A stop +30', day1), undoes: 'A stop +30' }];
  const n2 = run((f) => { f.apply(goalOp(f, 60, '분'), 'setup'); }, [withUndo, b], (f, r) => {
    const skipped = between(r, 'A stop +30', 'A undo stop', 'B today +10');
    assert.deepEqual([f.record(day1)?.amount ?? null, f.record(day1)?.started_at, f.record()?.amount, f.record()?.percent, f.row().percent],
      skipped ? [30, null, 40, 66, 66] : [null, start, 10, 16, 16], r.label);
    percentsFollowNumbers(f, 60, r.label);
  });
  assert.ok(n1 === 9 && n2 === 12);
});

test('property 1 (개발-B r4): A\'s +1 fills the goal, B\'s held +1 lands too; A\'s undo after B\'s does nothing (4/3), before it puts 2/3 back (3/3 after B)', () => {
  // A round of a 3회 repeat at 2/3. Both devices send the screen's 완료 with their +1; B's has the older client time (held).
  const rid = 'repeat-' + newOpId().slice(3);
  const done = { status: 'done', done_on: day, done_kind: 'full', percent: 100 };
  const a: Step[] = [{ device: 'a', key: 'A +1', make: () => occPut(rid, done, { add: 1 }) },
    { device: 'a', key: 'A undo', make: (_f, sent) => stage3Undo(rid, sent, 'A +1'), undoes: 'A +1' }];
  const b: Step[] = [{ device: 'b', key: 'B +1 (held)', make: () => ({ ...occPut(rid, done, { add: 1 }), at: T0 - 1 }) as TuOp }];
  const n1 = run((f) => {
    f.apply(repeatPut(f, rid, { target: 3, unit: '회' }), 'setup');
    f.apply({ ...occPut(rid, {}, { add: 2 }), at: T0 - 5 } as TuOp, 'setup');
  }, [a, b], (f, r) => {
    const occ = f.snap().occurrences.find((o) => o.repeat_id === rid && o.day === day && !o.deleted_at)!;
    assert.deepEqual([occ.amount, occ.status, occ.done_kind, occ.percent], [between(r, 'A +1', 'A undo', 'B +1 (held)') ? 4 : 3, 'done', 'full', 100], r.label);
  });
  // The same on a task: A's +1 with 끝냄, B's held +1.
  const ta: Step[] = [{ device: 'a', key: 'A +1 끝냄', make: (f) => put(f, { add: 1, end: 'full', percent: 100 }) },
    { device: 'a', key: 'A undo', make: (f, sent) => undoOf(f, sent, 'A +1 끝냄'), undoes: 'A +1 끝냄' }];
  const tb: Step[] = [{ device: 'b', key: 'B +1 (held)', make: (f) => ({ ...put(f, { add: 1 }), at: T0 - 1 }) as TuOp }];
  const n2 = run((f) => {
    f.apply(goalOp(f, 3, '회'), 'setup');
    f.apply({ ...put(f, { add: 2 }), at: T0 - 5 } as TuOp, 'setup');
  }, [ta, tb], (f, r) => {
    assert.deepEqual([f.record()?.amount, f.row().status, f.row().percent, f.record()?.done_kind, f.record()?.percent],
      [between(r, 'A +1 끝냄', 'A undo', 'B +1 (held)') ? 4 : 3, 'done', 100, 'full', 100], r.label);
  });
  assert.ok(n1 === 9 && n2 === 9);
});

test('Codex int-g r4 counterexamples: A, B, then A\'s undo — B\'s values stay and the undo does nothing; undo before B, or B before A — the end is B alone', () => {
  const rid = 'repeat-' + newOpId().slice(3);
  const n = (f: Fixture, d: string, amount: number, extra: Record<string, unknown> = {}) => put(f, { amount, percent: Math.floor(amount * 100 / 60), ...extra }, d);
  const numbers = (f: Fixture) => { f.apply(goalOp(f, 60, '분'), 'setup'); f.apply(n(f, day1, 30), 'setup'); f.apply(n(f, day, 10), 'setup'); };
  const round = (value: Record<string, unknown>, extra: Record<string, unknown> = {}) => occPut(rid, value, extra, day1);
  const brief = (s: State) => ({ task: [s.task.status, s.task.percent], days: s.days.map((d) => [d.day, d.amount, d.percent, d.done_kind]),
    rounds: s.rounds.map((o) => [o.day, o.amount, o.status, o.done_kind]) });
  type Case = { name: string; setup: (f: Fixture) => void; a: (f: Fixture) => TuOp; b: (f: Fixture) => TuOp; undo?: (f: Fixture, sent: Map<string, TuOp>) => TuOp; abu?: ReturnType<typeof brief> };
  const cases: Case[] = [
    // Codex's counterexample: B's 7 (여기까지) on day 2 stays and day 1 keeps A's 5.
    { name: 'later-absolute', setup: numbers, a: (f) => n(f, day1, 5), b: (f) => n(f, day, 7, { end: 'partial' }),
      abu: { task: ['done', 100], days: [[day1, 5, 8, null], [day, 7, 11, 'partial']], rounds: [] } },
    { name: 'same-absolute', setup: (f) => { f.apply(goalOp(f, 60, '분'), 'setup'); f.apply(n(f, day1, 3), 'setup'); },
      a: (f) => put(f, { add: 1 }, day1), b: (f) => n(f, day1, 7, { end: 'partial' }),
      abu: { task: ['done', 100], days: [[day1, 7, 11, 'partial']], rounds: [] } },
    { name: 'repeat-absolute', setup: (f) => { f.apply(repeatPut(f, rid, { target: 60, unit: '분' }, day1), 'setup'); f.apply(round({}, { add: 3 }), 'setup'); },
      a: () => round({}, { add: 1 }), b: () => round({ amount: 7, status: 'done', done_kind: 'partial', done_on: day1, percent: 11 }),
      undo: (_f, sent) => stage3Undo(rid, sent, 'A'), abu: { task: ['open', 0], days: [], rounds: [[day1, 7, 'done', 'partial']] } },
    { name: 'later-delta', setup: numbers, a: (f) => n(f, day1, 5), b: (f) => put(f, { add: 1 }) },
    { name: 'later-reader', setup: numbers, a: (f) => n(f, day1, 5), b: (f) => put(f, { percent: 100 }) },
    { name: 'reader-later', setup: numbers, a: (f) => put(f, { percent: 100 }, day1), b: (f) => n(f, day, 7, { end: 'partial' }) },
    { name: 'reader-equal', setup: () => {}, a: (f) => put(f, { percent: 30 }, day1), b: (f) => put(f, { percent: 30 }, day1) },
    { name: 'reader-block', setup: () => {}, a: (f) => put(f, { percent: 30 }, day1), b: (f) => put(f, { percent: 20, end: 'open' }) },
    // Codex's counterexample: the reading app's undo of day 1 (sent with the percent it had, 15) after B's 80% on day 2.
    { name: 'reader-day-isolated', setup: (f) => { f.apply(put(f, { percent: 15 }, day1), 'setup'); }, a: (f) => put(f, { percent: 30 }, day1),
      b: (f) => put(f, { percent: 80 }), undo: (f, sent) => undoOf(f, sent, 'A', day1, 15),
      abu: { task: ['open', 80], days: [[day1, null, 30, null], [day, null, 80, null]], rounds: [] } },
  ];
  let runs = 0;
  for (const k of cases) {
    const control = fixture(); k.setup(control); assert.equal(applied(control.apply(k.b(control), 'b')), true, k.name);
    const alone = state(control);
    runs += run((f) => k.setup(f), [[{ device: 'a', key: 'A', make: (f) => k.a(f) },
      { device: 'a', key: 'U', make: (f, sent) => k.undo ? k.undo(f, sent) : undoOf(f, sent, 'A', day1, 100), undoes: 'A' }],
    [{ device: 'b', key: 'B', make: (f) => k.b(f) }]], (f, r) => {
      const where = k.name + ': ' + r.label;
      assert.equal(r.results.get('A'), 'applied', where);
      if (between(r, 'A', 'U', 'B')) {
        assert.deepEqual([r.results.get('U'), state(f)], ['kept-other', r.before.get('U')], where);
        if (k.abu) assert.deepEqual(brief(state(f)), k.abu, where);
      } else assert.deepEqual([r.results.get('U'), state(f)], ['applied', alone], where);
    });
  }
  assert.equal(runs, 81);
});

test('random order (Codex int-g r4): every undo puts the record back exactly as its command found it or changes nothing — tasks', (tc) => {
  let x = 0xf14e25;
  const rnd = (m: number) => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) % m; };
  const tally = { runs: 0, commands: 0, undos: 0, back: 0, unchanged: 0, rejected: 0, resends: 0 };
  type Done = { op: TuOp & { opId: string; day: string }; device: string; before: State; after: State; result: string; at: number; undo: boolean; undone?: boolean };
  for (let k = 0; k < 200; k++) {
    const f = fixture(), goal = rnd(3), trail: string[] = [];
    if (goal) f.apply(goalOp(f, goal === 1 ? 10 : 60, goal === 1 ? '회' : '분'), 'setup');
    const done: Done[] = [];
    for (let i = 0; i < 16; i++) {
      const device = rnd(2) ? 'a' : 'b', pre = state(f), roll = rnd(10), where = () => `run ${k} goal ${goal}: ${trail.join(' | ')}`;
      if (roll === 9 && done.length) {
        const h = done[rnd(done.length)];
        f.apply(h.op, h.device); tally.resends++; trail.push('resend ' + h.at);
        assert.deepEqual(state(f), pre, where() + ': a resend changes nothing');
        continue;
      }
      const mine = done.filter((h) => h.device === device && !h.undo);
      if (roll >= 6 && mine.length) {
        const t = mine[rnd(mine.length)];
        const op = put(f, { undoOf: t.op.opId, percent: rnd(2) ? 0 : 100 }, t.op.day) as Done['op'];
        const result = f.apply(op, device), post = state(f);
        trail.push(`${i}: ${device} undo ${t.at} → ${result}`);
        assert.ok(isDeepStrictEqual(post, t.before) || isDeepStrictEqual(post, pre), where() + ': neither back exactly nor unchanged');
        const since = done.filter((h) => h.at > t.at && applied(h.result));
        if (!applied(t.result) || t.undone) assert.deepEqual([result, post], ['rejected', pre], where());
        else if (!since.length) assert.deepEqual([applied(result), post], [true, t.before], where() + ': nothing written since → back exactly');
        else if (!isDeepStrictEqual(pre, t.after)) assert.deepEqual([result, post], ['kept-other', pre], where() + ': written since → unchanged');
        if (applied(result)) { t.undone = true; tally.back++; } else if (result === 'kept-other') tally.unchanged++; else tally.rejected++;
        tally.undos++;
        done.push({ op, device, before: pre, after: post, result, at: i, undo: true });
        continue;
      }
      const d = rnd(3) ? day : day1, rec = f.record(d), pick = rnd(7);
      const extra = pick === 0 ? { amount: rnd(13) } : pick === 1 ? { add: 1 + rnd(3) } : pick === 2 ? { percent: rnd(101) }
        : pick === 3 ? { end: (['full', 'partial', 'open'] as const)[rnd(3)], percent: rnd(101) } : pick === 4 ? { add: 1 + rnd(2), end: 'full', percent: 100 }
        : pick === 5 ? { amount: rnd(13), end: 'partial' }
        : rec?.started_at ? { add: 5 + rnd(30), started: { from: rec.started_at, to: null } } : { started: { from: null, to: new Date(T0 - 3600000 * (1 + rnd(5))).toISOString() } };
      // Client times and bases vary (Neon review of 17819716): an offline device sends an older base, a clock runs behind.
      const cursor = f.snap().cursor;
      const op = { ...put(f, extra, d), at: T0 - rnd(60), base: rnd(3) ? cursor : Math.max(0, cursor - 1 - rnd(6)) } as Done['op'];
      const result = f.apply(op, device);
      trail.push(`${i}: ${device} ${d.slice(8)} ${JSON.stringify(extra)} → ${result}`);
      done.push({ op, device, before: pre, after: state(f), result, at: i, undo: false });
      tally.commands++;
    }
    tally.runs++;
  }
  tc.diagnostic(JSON.stringify(tally));
  assert.ok(tally.back > 100 && tally.unchanged > 100 && tally.resends > 100, JSON.stringify(tally));
});

test('random order (Codex int-g r4): every undo puts the round back exactly as its command found it or changes nothing; other rounds are not its record', (tc) => {
  let x = 0x51a7c4;
  const rnd = (m: number) => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) % m; };
  const tally = { runs: 0, undos: 0, back: 0, unchanged: 0, rejected: 0, resends: 0 };
  type Done = { op: TuOp & { opId: string }; day: string; device: string; before: State; after: State; result: string; at: number; undo: boolean; undone?: boolean };
  const roundOf = (s: State, d: string) => s.rounds.filter((o) => o.day === d);
  const others = (s: State, d: string) => s.rounds.filter((o) => o.day !== d);
  for (let k = 0; k < 200; k++) {
    const f = fixture(), rid = 'repeat-' + newOpId().slice(3), goal = rnd(2) ? { target: 3, unit: '회' } : null, trail: string[] = [];
    f.apply(repeatPut(f, rid, goal, day1), 'setup');
    const done: Done[] = [];
    for (let i = 0; i < 16; i++) {
      const device = rnd(2) ? 'a' : 'b', pre = state(f), roll = rnd(10), where = () => `run ${k} goal ${!!goal}: ${trail.join(' | ')}`;
      if (roll === 9 && done.length) {
        const h = done[rnd(done.length)];
        f.apply(h.op, h.device); tally.resends++; trail.push('resend ' + h.at);
        assert.deepEqual(state(f), pre, where() + ': a resend changes nothing');
        continue;
      }
      const mine = done.filter((h) => h.device === device && !h.undo);
      if (roll >= 6 && mine.length) {
        const t = mine[rnd(mine.length)];
        const op = { kind: 'stage3.undo', id: rid, opId: newOpId(), at: T0, undoOf: t.op.opId } as Done['op'];
        const result = f.apply(op, device), post = state(f);
        trail.push(`${i}: ${device} undo ${t.at} → ${result}`);
        assert.deepEqual(others(post, t.day), others(pre, t.day), where() + ': other rounds untouched');
        const mineBack = isDeepStrictEqual(roundOf(post, t.day), roundOf(t.before, t.day)), same = isDeepStrictEqual(post, pre);
        assert.ok(mineBack || same, where() + ': neither back exactly nor unchanged');
        const since = done.filter((h) => h.at > t.at && h.day === t.day && applied(h.result));
        if (!applied(t.result) || t.undone) assert.deepEqual([result, same], ['rejected', true], where());
        else if (!since.length) assert.deepEqual([applied(result), mineBack], [true, true], where() + ': nothing written since → back exactly');
        else if (!isDeepStrictEqual(roundOf(pre, t.day), roundOf(t.after, t.day))) assert.deepEqual([result, same], ['kept-other', true], where() + ': written since → unchanged');
        if (applied(result)) { t.undone = true; tally.back++; } else if (result === 'kept-other') tally.unchanged++; else tally.rejected++;
        tally.undos++;
        done.push({ op, day: t.day, device, before: pre, after: post, result, at: i, undo: true });
        continue;
      }
      const d = rnd(3) ? day : day1, pick = rnd(8);
      const value = pick === 0 ? { status: 'done', done_on: d } : pick === 1 ? { status: 'open' } : pick === 2 ? { status: 'skipped' }
        : pick === 3 ? { memo: '메모 ' + rnd(4) } : pick === 4 ? { amount: rnd(5) } : pick === 5 ? { status: 'done', done_on: d, done_kind: 'partial' } : {};
      const add = pick >= 6 ? 1 + rnd(2) : rnd(4) === 0 ? 1 : 0;
      const cursor = f.snap().cursor;
      const op = { ...occPut(rid, value, add ? { add } : {}, d), at: T0 - rnd(60), base: rnd(3) ? cursor : Math.max(0, cursor - 1 - rnd(6)) } as Done['op'];
      const result = f.apply(op, device);
      trail.push(`${i}: ${device} ${d.slice(8)} ${JSON.stringify(value)}${add ? ' +' + add : ''} → ${result}`);
      done.push({ op, day: d, device, before: pre, after: state(f), result, at: i, undo: false });
    }
    tally.runs++;
  }
  tc.diagnostic(JSON.stringify(tally));
  assert.ok(tally.back > 100 && tally.unchanged > 100 && tally.resends > 100, JSON.stringify(tally));
});

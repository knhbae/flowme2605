// 기준 날 합치기 (12/9 밤 사용자 확정, FOLDER-FLOW-GAPS-v1 질문 2; design planning BASEDATE-MERGE-v1.md). Synthetic rows only.
// 1. Reading: an old 이정표 (own_values.milestone only) and a moved one (milestone + ext.event {v:1}) read the same on every
//    test the screens use, and both still read as an 이정표 (flag, never a 소제목, never 여러 날, off the 일정 lists).
// 2. task.kind: an 이정표 may become an 일정 줄 (one day, no end); a row with the '기준' mark never goes back to a 할 일.
// 3. Writing behind the switch: off (today) a new 이정표 is written as before; on, the server import marks it and the
//    device's 받기 adds the task.kind op in the same command.
// 4. The SQL pair 20261210110000: fingerprints match the bodies they carry.
import assert from 'node:assert/strict';
import test from 'node:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { TuTask } from './types';
import type { TuKindOp } from './ops';
import { BASEDATE_WRITE, EVENT_ROW_WRITE, baseDayExt, baseDayWrite, checkless, dueAllowed, endsEvent, eventEnd, eventOf, isBaseDay, isEvent,
  isEventRow, isEventStored, isHeading, noCheck, noCheckStored, rowMark, rowShow } from './event-read';
import { decideKind } from './event';
import { detailChips } from '../../../../components/flow/task-unit/today/detail-layout';
import { endsMilestone, milestoneFlag } from './task-base';
import { decide } from './conflict';
import { eventsOn } from '../compute/event-day';
import { putV14Ops } from '../flow/put-v14';
import type { FlowDraftV14, FlowStepV14, TakeChoiceV14 } from '../flow/types';
import { TuMemoryBackend } from '../server/memory-backend';
import { newBatchId, newCmdId, newDeviceId } from './ids';

const row = (id: string, extra: Partial<TuTask> = {}): TuTask => ({
  id, folder_id: 'folder-a', parent_id: null, title: id, memo: null, status: 'open', percent: 0, done_on: null, do_unit: 'day',
  do_date: '2027-02-20', do_time: null, due_date: null, wait_since: null, sort_key: 'a', first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, ext: {}, groups: {}, seq: 5,
  created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-10T00:00:00Z', deleted_at: null, delete_batch: null, ...extra,
} as TuTask);
const MS = { milestone: true } as TuTask['own_values'];
const old = (extra: Partial<TuTask> = {}) => row('m-old', { own_values: MS, ...extra });
const moved = (extra: Partial<TuTask> = {}) => row('m-new', { own_values: MS, ext: { event: { v: 1 } }, ...extra });
const reads = (t: TuTask) => ({
  base: isBaseDay(t), event: eventOf(t), isEvent: isEvent(t), eventRow: isEventRow(t), stored: isEventStored(t), heading: isHeading(t),
  end: eventEnd(t), checkless: checkless(t), mark: rowMark(t), flag: milestoneFlag(t), noCheck: noCheck(t), noCheckStored: noCheckStored(t),
  endsDone: endsEvent({ kind: 'task.set', group: 'done', value: { status: 'done' } }, t) || endsMilestone({ kind: 'task.set', group: 'done', value: { status: 'done' } }, t.own_values),
  show: rowShow(t), onDay: eventsOn([t], '2027-02-01', '2027-02-28').size,
});

test('기준 날 1: an old 이정표 and a moved one read the same, as an 이정표, on every screen test', () => {
  for (const extra of [{}, { do_unit: 'none', do_date: null }, { status: 'done', done_on: '2026-12-01' }, { parent_id: 'task-1', folder_id: null },
    { do_date: '2027-02-20', ext: {} }] as Partial<TuTask>[]) {
    const a = reads(old(extra)), b = reads(moved({ ...extra, ext: { ...(extra.ext ?? {}), event: { v: 1 } } }));
    assert.deepEqual({ ...b, show: { ...b.show } }, { ...a, show: { ...a.show } }, JSON.stringify(extra));
    assert.equal(a.base, true);
    assert.equal(a.isEvent, false, 'not on the 일정 lists (its flag shows instead)');
    assert.equal(a.heading, false, 'an undated 기준 날 is never a 소제목');
    assert.equal(a.onDay, 0, 'the calendar draws it as an 이정표, not as an 일정 span');
    assert.equal(a.endsDone, true, 'no 끝냄 on a 기준 날');
  }
  // open: the flag, no check; the moved row with a stray end still reads as one day
  assert.deepEqual([rowMark(moved()), checkless(moved())], ['milestone', true]);
  assert.equal(eventEnd(moved({ ext: { event: { v: 1, end: '2027-02-25' } } })), null);
});

test('기준 날 1b: a plain 일정 and a plain 할 일 read as before', () => {
  const ev = row('e', { ext: { event: { v: 1, end: '2027-02-22' } } }), heading = row('h', { do_unit: 'none', do_date: null, ext: { event: { v: 1 } } });
  assert.deepEqual([isEvent(ev), rowMark(ev), eventEnd(ev), eventsOn([ev], '2027-02-01', '2027-02-28').size, isBaseDay(ev)], [true, 'event', '2027-02-22', 3, false]);
  assert.deepEqual([isHeading(heading), isEventRow(heading)], [true, true]);
  const task = row('t');
  assert.deepEqual([isEvent(task), rowMark(task), checkless(task), noCheck(task)], [false, null, false, false]);
});

const mark = { s: 9, t: 0, d: 'devA' };
const kind = (to: 'event' | 'task', end?: string): TuKindOp => ({ kind: 'task.kind', id: 'x', opId: 'op-1', at: 0, base: 5, action: 'set', to, ...(end ? { end } : {}) });
const decideOn = (t: TuTask, op: TuKindOp) => decideKind(t, op, mark, '2026-12-10T00:00:00Z', {} as never);

test('기준 날 2: task.kind — an 이정표 becomes an 일정 줄 (no end); a 기준 줄 never goes back to a 할 일', () => {
  const a = decideOn(old(), kind('event'));
  assert.equal(a.result, 'applied');
  assert.deepEqual((a as { row: TuTask }).row.ext.event, { v: 1 });
  assert.deepEqual((a as { row: TuTask }).row.own_values, MS, 'the 기준 mark stays');
  assert.deepEqual(decideOn(old(), kind('event', '2027-02-22')), { result: 'rejected', reason: 'shape' });
  assert.deepEqual(decideOn(moved(), kind('task')), { result: 'rejected', reason: 'shape' });
  assert.deepEqual(decideOn(old(), kind('task')), { result: 'rejected', reason: 'shape' });
  assert.deepEqual(decideOn(moved(), kind('event')), { result: 'noop' });
  // unchanged for rows without the mark
  assert.equal(decideOn(row('e', { ext: { event: { v: 1 } } }), kind('task')).result, 'applied');
  assert.equal(decideOn(row('t'), kind('event')).result, 'applied');
  // a 기준 일정 줄 takes no 마감, like any 일정 (the SQL of 20261210100000 says the same)
  const due = decide(moved(), { kind: 'task.set', id: 'm-new', opId: 'op-2', at: 0, base: 5, group: 'due', value: { due_date: '2027-03-01' } } as never,
    mark, '2026-12-10T00:00:00Z', {} as never);
  assert.deepEqual(due, { result: 'rejected', reason: 'shape' });
  // Codex 14143f4d P2-3: so no screen offers it — 자세히 has no '+ 마감' on a moved 기준 날 (an old 이정표 keeps it)
  assert.deepEqual([dueAllowed(old()), dueAllowed(moved()), dueAllowed(row('t'))], [true, false, true]);
  const chips = (t: TuTask) => detailChips({ kind: 'task', readOnly: false, subtasksShown: false, dueShown: false, noDue: !dueAllowed(t),
    repeatFrom: false, kindChip: false, emptyExtras: [], extrasLocked: false, hasLink: true }).map(c => c.key);
  assert.ok(chips(old()).includes('due'));
  assert.ok(!chips(moved()).includes('due'));
});

// ───────── 3. writing behind the switch ─────────
const TODAY = '2026-12-10', CLOCK = Date.parse('2026-12-10T01:00:00Z');
const owner = '00000000-0000-4000-8000-' + 'b'.padStart(12, '0');
const step = (id: string, title: string, extra: Partial<FlowStepV14> = {}): FlowStepV14 => ({ id, title, description: '', completion: '', sourceUrl: '', caution: '',
  when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null, ...extra });
const draft: FlowDraftV14 = {
  title: '이사 준비', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first',
  anchors: [{ key: 'm1', label: '이삿날' }],
  steps: [step('step-1', '짐 싸기', { when: { unit: 'day', offset: -7 }, anchorKey: 'm1' })],
};
const choice: TakeChoiceV14 = { anchor: null, anchors: { m1: '2027-02-20' }, selected: ['step-1'], past: {} };

test('기준 날 3: the switch is off today; the write helpers mark an 이정표 only when it is on', () => {
  assert.equal(BASEDATE_WRITE, false);
  assert.equal(EVENT_ROW_WRITE, false);
  assert.equal(baseDayWrite(), false);
  assert.equal(baseDayWrite(true, false), false, 'needs the 일정 줄 write switch too (task.kind waits in the outbox without it)');
  assert.equal(baseDayWrite(true, true), true);
  assert.deepEqual([baseDayExt(true), baseDayExt(true, true), baseDayExt(false, true)], [{}, { event: { v: 1 } }, {}]);
});

test('기준 날 3b: 받기 (put-v14) — off: no task.kind; on: one task.kind per 이정표 in the same command, and the row reads as a 기준 날', () => {
  const empty = { folders: [], tasks: [], repeats: [] };
  const off = putV14Ops(empty, { draft, choice, folderName: '이사', today: TODAY }, CLOCK);
  assert.equal(off.ops.filter(o => o.kind === 'task.kind').length, 0);
  const on = putV14Ops(empty, { draft, choice, folderName: '이사', today: TODAY }, CLOCK, undefined, { baseDay: true });
  const kinds = on.ops.filter(o => o.kind === 'task.kind');
  assert.equal(kinds.length, on.milestones);
  assert.equal(on.milestones, 1);
  const msId = kinds[0].id, at = on.ops.findIndex(o => o.kind === 'task.kind');
  assert.ok(on.ops.findIndex(o => o.id === msId && o.kind === 'task.put') < at, 'after the row is made');
  assert.ok(on.ops.findIndex(o => o.id === msId && o.kind === 'task.set') < at, 'after its own_values (the 기준 mark)');
  // applied on the memory backend as one command
  const db = new TuMemoryBackend([owner], () => CLOCK);
  const reply = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(),
    commands: [{ cmdId: newCmdId(), ops: on.ops }] } } as never) as { ok: boolean; value: { results: { result: string }[] } };
  assert.ok(reply.ok);
  assert.ok(reply.value.results.every(r => r.result === 'applied'), JSON.stringify(reply.value.results));
  const pulled = db.handle(owner, { kind: 'pull', cursor: 0, max: 2000 } as never) as { ok: boolean; value: { rows: { tasks: TuTask[] } } };
  const ms = pulled.value.rows.tasks.find(t => t.id === msId)!;
  assert.deepEqual([ms.ext.event, (ms.own_values as Record<string, unknown>).milestone], [{ v: 1 }, true]);
  assert.deepEqual(reads(ms), reads({ ...ms, ext: {} }), 'reads exactly like the old 이정표');
});

// ───────── 4. SQL 20261210110000 ─────────
const root = path.join(__dirname, '../../../..');
const md5 = (s: string) => crypto.createHash('md5').update(s, 'utf8').digest('hex');
const kindBody = (sql: string) => {
  const a = sql.indexOf('create or replace function flowme_private.tu_task_kind_op_v1(op jsonb, mark jsonb)');
  const i = sql.indexOf('as $kind$', a) + 'as $kind$'.length, j = sql.indexOf('$kind$;', i);
  assert.ok(a >= 0 && i > a && j > i, 'kind_op body');
  return sql.slice(i, j);
};
test('기준 날 4: the move SQL and its rollback carry the bodies their fingerprints name', () => {
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r/g, '');
  const event = read('supabase/migrations/20261210100000_flowme_tu_event_row_v1.sql');
  const mig = read('supabase/migrations/20261210110000_flowme_tu_basedate_merge_v1.sql');
  const rb = read('supabase/rollback/20261210110000_flowme_tu_basedate_merge_v1.sql');
  const BASE = 'c5db1c560d4d143248cf95c42505235c', NEW = '48e995f714e80447f1537f1c0f36f102';
  assert.equal(md5(kindBody(event)), BASE, 'the event-line kind_op');
  assert.equal(md5(kindBody(mig)), NEW, 'the moved kind_op');
  assert.equal(kindBody(rb), kindBody(event), 'the rollback puts back the event-line body byte for byte');
  for (const sql of [mig, rb]) {
    assert.ok(sql.includes(BASE) && sql.includes(NEW));
    assert.match(sql, /^begin;$/m); assert.match(sql, /^commit;$/m);
    // the one drop: the rollback removes the moved-rows list the move made
    const rest = sql.replace('drop table if exists flowme_private.tu_basedate_moved_v1;', '');
    assert.doesNotMatch(rest, /\bdelete\s+from\b|\bdrop\s+(table|function)\b|\btruncate\b|\bgrant\b/i, 'no deletes, drops or grants');
    // Codex 14143f4d P1-2: every account row locked as tu_apply locks it, then the checks again, then the change
    const lock = sql.indexOf('perform 1 from flowme_private.tu_accounts_v1 a order by a.owner_id for update;');
    assert.ok(lock > 0, 'all account rows locked');
    const recheck = sql === mig ? 't.due_date is not null' : "t.ext->'event' ? 'end'";
    const change = sql.indexOf('update flowme_private.tu_tasks_v1 t set ext=', lock);
    assert.ok(sql.indexOf(recheck, lock) > lock && sql.indexOf(recheck, lock) < change, 'checked again under the lock, before the change');
  }
  // Codex 14143f4d P1-1: the rollback undoes only the rows the move listed (a row that was an 일정 before keeps its marker)
  assert.ok(mig.includes('insert into flowme_private.tu_basedate_moved_v1(owner_id,task_id)'));
  assert.ok(rb.slice(rb.indexOf('do $unmove$')).includes('join flowme_private.tu_basedate_moved_v1 m on m.owner_id=t.owner_id and m.task_id=t.id'));
  assert.match(rb, /tu_basedate_moved_v1'\) is null then\s+if got='48e995f714e80447f1537f1c0f36f102' then raise exception 'HOLD/, 'no list after the move: stop');
  // the guard runs the event-line fingerprints and the 마감 stop before any change
  const guard = mig.slice(0, mig.indexOf('create or replace function'));
  for (const s of ['782d6b91b4fa590963d2aedfb2e78094', 'a61ae0bd8ba0d2d44e06d53396b07f4e', '6d4705165b9353664ad5d81115561b4a', 'due_date is not null'])
    assert.ok(guard.includes(s), s);
});

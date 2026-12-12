// G3 (12/8 use check d5 "시간해제가 안되었음", feature map E113·E115·E116, F3.3.3·F3.3.4): a 하위 line's 날짜 panel sets,
// changes and takes away its time the way a task's does (시간 · 시간 빼기 · 날짜 정하기's time field), and a day picked
// alone keeps the time (the task rule: transferTasks keeps do_time on a day, drops it for a week or month).
import assert from 'node:assert/strict';
import test from 'node:test';
import { newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';
import type { TuOpenValue } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { dateChoices } from '../compute/line-input';
import { ownDateOp } from '../compute/subtask-own';
import { effective, transferTasks } from './commands';
import { subLineDateOps, subLineNotice, subTimeDay } from './line-kind';

const DAY = '2026-12-08', NEXT = '2026-12-09', LATER = '2026-12-11', PAST = '2026-12-01';
const clock = (t: string | null | undefined) => t ? t.slice(0, 5) : null;
const mk = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
const sub = (id: string, parent: string, over: Partial<TuTask> = {}) => mk(id, { parent_id: parent, do_unit: 'none', do_date: null, ...over });
const data = (tasks: TuTask[]) => ({ deviceId: 'device-01', getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id), getFolders: () => [] });
const moves = (ops: TuOp[]) => ops.map(op => op.kind === 'task.move' ? [op.id, op.to.do_unit, op.to.do_date, clock(op.to.do_time)] : [op.kind, op.id]);

// ---- a real store; a second device (a reload) reads what the server kept ----
const owner = 'g3-subtask-time-synthetic', now = Date.parse(DAY + 'T03:00:00Z');
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
function world() {
  const server = new TuMemoryBackend([owner], () => now);
  return () => {
    const kept = new Map<string, string>();
    return createTuStore({ owner, open, database: memoryDatabase({ durable: true }), autoSync: false, now: () => now, online: () => true,
      storage: { getItem: k => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); }, removeItem: k => { kept.delete(k); } },
      transport: async r => server.handle(owner, r) });
  };
}

test('G3 완료 기준 1·3: 시간 on a 하위 line sets, changes and takes away its own time; a reload keeps each', async () => {
  const client = world();
  const s = await client();
  const p = newTaskId(), c = newTaskId(), o = newTaskId();
  try {
    await s.putTask(p, { title: '이사 준비', do_unit: 'day', do_date: DAY, sort_key: 'K1' });
    await s.putTask(c, { title: '관리실에 전화하기', parent_id: p, do_unit: 'none', sort_key: 'K1' });
    await s.putTask(o, { title: '견적 받기', parent_id: p, do_unit: 'none', sort_key: 'K2' });
    await s.flush();
    const run = async (id: string, when: Parameters<typeof subLineDateOps>[2]) => {
      const ops = subLineDateOps(s, s.getTask(id)!, when, DAY);
      await s.commitOps(ops); await s.flush();
      assert.deepEqual(s.getHeld().map(h => h.reason), []);
      return ops;
    };
    const at = (id: string) => { const t = s.getTask(id)!; return [t.parent_id, t.do_unit, t.do_date, clock(t.do_time)]; };
    // 견적 받기 on 12/11 at 15:00 of its own (날짜 정하기 with a time).
    await run(o, { do_unit: 'day', do_date: LATER, do_time: '15:00' });
    assert.deepEqual(at(o), [p, 'day', LATER, '15:00']);
    // 정하기: a following 하위 takes the day it shows on (its task's) with that time, and stays under its task.
    assert.equal(subTimeDay(s, s.getTask(c), p, DAY), DAY);
    await run(c, { do_unit: 'day', do_date: DAY, do_time: '14:00' });
    assert.deepEqual(at(c), [p, 'day', DAY, '14:00']);
    // 바꾸기
    await run(c, { do_unit: 'day', do_date: DAY, do_time: '16:30' });
    assert.deepEqual(at(c), [p, 'day', DAY, '16:30']);
    // 지우기 (시간 빼기) on another day than its task's: the day stays, the time goes.
    assert.equal(subTimeDay(s, s.getTask(o), p, DAY), LATER, 'its own day');
    await run(o, { do_unit: 'day', do_date: LATER, do_time: null });
    assert.deepEqual(at(o), [p, 'day', LATER, null]);
    // 지우기 on its task's day (E116, 12/9): only the time goes; the day stays its own, as 자세히's 시간 없음 does.
    await run(c, { do_unit: 'day', do_date: DAY, do_time: null });
    assert.deepEqual(at(c), [p, 'day', DAY, null]);
    assert.deepEqual([s.getTask(p)!.do_date, s.getTask(p)!.do_time], [DAY, null], 'the task above never changes');
    // 도구판 '날짜 정하기' with a time typed in its field (E113): the time is saved with the day.
    await run(c, { do_unit: 'day', do_date: NEXT, do_time: '09:30' });
    assert.deepEqual(at(c), [p, 'day', NEXT, '09:30']);
    // A reload (a fresh device from the server) sees the same.
    const again = await client();
    try {
      await again.flush();
      for (const id of [c, o]) {
        const t = again.getTask(id)!;
        assert.deepEqual([t.parent_id, t.do_unit, t.do_date, clock(t.do_time)], at(id), id);
      }
    } finally { again.close(); }
  } finally { s.close(); }
});

test('G3 완료 기준 2: a day picked alone keeps the 하위’s time, as a task’s (내일 · 다음 주 · 날짜 정하기 with the time untouched)', () => {
  const tasks = [mk('p', { title: '이사 준비' }), sub('own', 'p', { do_unit: 'day', do_date: LATER, do_time: '15:00:00' }),
    mk('top', { do_date: LATER, do_time: '15:00:00' })];
  const d = data(tasks);
  // The task rule (transferTasks on a top-level task): a day keeps the time, a week drops it.
  assert.deepEqual(moves(transferTasks(d, ['top'], { when: { do_unit: 'day', do_date: NEXT } }, 'move', DAY)).filter(m => m[0] === 'top'), [['top', 'day', NEXT, '15:00']]);
  assert.deepEqual(moves(transferTasks(d, ['top'], { when: { do_unit: 'week', do_date: '2026-12-14' } }, 'move', DAY)).filter(m => m[0] === 'top'), [['top', 'week', '2026-12-14', null]]);
  // The 하위 line the same.
  assert.deepEqual(moves(subLineDateOps(d, tasks[1], { do_unit: 'day', do_date: NEXT }, DAY)), [['own', 'day', NEXT, '15:00']]);
  assert.deepEqual(moves(subLineDateOps(d, tasks[1], { do_unit: 'week', do_date: '2026-12-14' }, DAY)), [['own', 'week', '2026-12-14', null]]);
  // A time given with the day wins (the sheet's time changed, or 시간 빼기).
  assert.deepEqual(moves(subLineDateOps(d, tasks[1], { do_unit: 'day', do_date: NEXT, do_time: '08:00' }, DAY)), [['own', 'day', NEXT, '08:00']]);
  assert.deepEqual(moves(subLineDateOps(d, tasks[1], { do_unit: 'day', do_date: LATER, do_time: null }, DAY)), [['own', 'day', LATER, null]]);
  assert.deepEqual(subLineDateOps(d, tasks[1], { do_unit: 'day', do_date: LATER, do_time: '15:00' }, DAY), [], 'the same day and time: nothing');
});

test('G3: the 하위 날짜 panel has 시간 like a task’s; the day its time goes on; the notice', () => {
  assert.deepEqual(dateChoices(DAY, true).map(c => c.key), ['same', 'today', 'tomorrow', 'next-week', 'time', 'pick']);
  assert.deepEqual(dateChoices(DAY, true)[1].when, { do_unit: 'day', do_date: DAY });
  const tasks = [mk('p'), sub('f', 'p'), sub('w', 'p', { do_unit: 'week', do_date: '2026-12-07' }), mk('old', { do_date: PAST }), sub('late', 'old'),
    mk('wk', { do_unit: 'week', do_date: '2026-12-07' }), sub('wf', 'wk'), mk('nd', { do_unit: 'none', do_date: null }), sub('nf', 'nd'), sub('own', 'p', { do_unit: 'day', do_date: LATER })];
  const d = data(tasks), day = (id: string, parent: string) => subTimeDay(d, d.getTask(id), parent, DAY);
  assert.equal(day('f', 'p'), DAY, 'following: its task’s day');
  assert.equal(day('own', 'p'), LATER, 'its own day');
  assert.equal(day('w', 'p'), DAY, 'its own week: today, as a week task’s 시간');
  assert.equal(day('late', 'old'), DAY, 'its task on a past day: today (as ⋯ 시간 정하기)');
  assert.equal(day('wf', 'wk'), DAY, 'its task on a week: today');
  assert.equal(day('nf', 'nd'), DAY, 'its task with no day: today');
  assert.equal(subTimeDay(d, undefined, 'p', DAY), DAY, 'a line not saved yet: its task’s day');
  const own = { do_unit: 'day' as const, do_date: LATER, do_time: '15:00:00' };
  assert.equal(subLineNotice('견적 받기', own, { do_unit: 'day', do_date: LATER, do_time: '16:00' }, DAY), "'견적 받기' 12월 11일 16:00에 놓았어요");
  assert.equal(subLineNotice('견적 받기', own, { do_unit: 'day', do_date: LATER, do_time: null }, DAY), '시간을 뺐어요 · 12월 11일 목록에 있어요');
  assert.equal(subLineNotice('견적 받기', { ...own, do_date: DAY }, { do_unit: 'day', do_date: DAY, do_time: null }, DAY), '시간을 뺐어요 · 오늘 목록에 있어요');
  assert.equal(subLineNotice('견적 받기', own, { do_unit: 'day', do_date: NEXT }, DAY), '견적 받기를 12/9 수요일로 옮겼어요', 'a day alone: the day words');
  assert.equal(subLineNotice('견적 받기', own, null, DAY), '견적 받기는 위 할 일 날짜를 따라가요');
});

test('E116 (Codex P1, 12/9): 시간 없음 · 시간 빼기 on its task’s day keep the 하위’s own day at every entry, as 자세히; only 위를 따르기 lets it follow', async () => {
  const client = world();
  const s = await client();
  const p = newTaskId(), menu = newTaskId(), sheet = newTaskId(), detail = newTaskId(), follow = newTaskId();
  try {
    await s.putTask(p, { title: '발표 준비', do_unit: 'day', do_date: DAY, sort_key: 'K1' });
    for (const [i, id] of [menu, sheet, detail, follow].entries()) await s.putTask(id, { title: '자료 조사', parent_id: p, do_unit: 'none', sort_key: 'K' + i });
    await s.flush();
    const commit = async (ops: TuOp[]) => {
      assert.ok(ops.length, 'a change');
      await s.commitOps(ops); await s.flush();
      assert.deepEqual(s.getHeld().map(h => h.reason), []);
    };
    const at = (id: string) => { const t = s.getTask(id)!; return [t.parent_id, t.do_unit, t.do_date, clock(t.do_time)]; };
    // Each is given its task's day, 12/8, and 13:40 of its own.
    for (const id of [menu, sheet, detail, follow]) {
      await commit(subLineDateOps(s, s.getTask(id)!, { do_unit: 'day', do_date: DAY, do_time: '13:40' }, DAY));
      assert.deepEqual(at(id), [p, 'day', DAY, '13:40']);
    }
    // 줄 ⋯ → 날짜 고르기 → 시간 없음: MoveSheet delivers the day with a null time (transferTasks).
    await commit(transferTasks(s, [menu], { when: { do_unit: 'day', do_date: DAY, do_time: null } }, 'move', DAY));
    // 도구판: 날짜 정하기's 시간 없음 and 시간's 시간 빼기 (subLineDateOps on the day it shows on).
    await commit(subLineDateOps(s, s.getTask(sheet)!, { do_unit: 'day', do_date: subTimeDay(s, s.getTask(sheet), p, DAY), do_time: null }, DAY));
    // 자세히's 시간 없음 (ownDateOp), the rule the others follow.
    await commit([ownDateOp(s.getTask(detail)!, { do_unit: 'day', do_date: DAY, do_time: null }, DAY)]);
    // 위를 따르기 (위 할 일과 같이) still takes the day away too.
    await commit(subLineDateOps(s, s.getTask(follow)!, null, DAY));
    for (const id of [menu, sheet, detail]) assert.deepEqual(at(id), [p, 'day', DAY, null], 'only the time went');
    assert.deepEqual(at(follow), [p, 'none', null, null]);
    // The task above moves to 12/9: the three stay on 12/8; the one following goes with it.
    await commit(transferTasks(s, [p], { when: { do_unit: 'day', do_date: NEXT } }, 'move', DAY));
    for (const id of [menu, sheet, detail]) {
      assert.deepEqual(at(id), [p, 'day', DAY, null]);
      assert.equal(effective(s, s.getTask(id)!).do_date, s.getTask(p)!.do_date, 'still under its task');
    }
    assert.equal(s.getTask(p)!.do_date, NEXT);
    assert.deepEqual(at(follow), [p, 'none', null, null]);
    // A reload sees the same.
    const again = await client();
    try {
      await again.flush();
      for (const id of [menu, sheet, detail, follow]) {
        const t = again.getTask(id)!;
        assert.deepEqual([t.parent_id, t.do_unit, t.do_date, clock(t.do_time)], at(id), id);
      }
    } finally { again.close(); }
  } finally { s.close(); }
});

test('E116: rule A stays where a 하위 is moved onto its task’s day (a move, not only the time taken away)', () => {
  const tasks = [mk('p'), sub('later', 'p', { do_unit: 'day', do_date: LATER, do_time: '15:00:00' }), sub('bare', 'p', { do_unit: 'day', do_date: LATER }),
    sub('same', 'p', { do_unit: 'day', do_date: DAY }), sub('f', 'p')];
  const d = data(tasks);
  // A day alone onto its task's day, with no time of its own: it follows (line chips, MoveSheet, drag).
  assert.deepEqual(moves(subLineDateOps(d, tasks[2], { do_unit: 'day', do_date: DAY }, DAY)), [['bare', 'none', null, null]]);
  assert.deepEqual(moves(transferTasks(d, ['bare'], { when: { do_unit: 'day', do_date: DAY } }, 'move', DAY)), [['bare', 'none', null, null]]);
  // Another day and the time taken away together, onto its task's day: a move, so it follows as before.
  assert.deepEqual(moves(transferTasks(d, ['later'], { when: { do_unit: 'day', do_date: DAY, do_time: null } }, 'move', DAY)), [['later', 'none', null, null]]);
  assert.deepEqual(moves(subLineDateOps(d, tasks[1], { do_unit: 'day', do_date: DAY, do_time: null }, DAY)), [['later', 'none', null, null]]);
  // 시간 없음 on its own day without a time (a time typed, then cleared): nothing — it never starts following.
  assert.deepEqual(subLineDateOps(d, tasks[3], { do_unit: 'day', do_date: DAY, do_time: null }, DAY), []);
  assert.deepEqual(transferTasks(d, ['same'], { when: { do_unit: 'day', do_date: DAY, do_time: null } }, 'move', DAY), []);
  // One following its task: 시간 없음 on that day is no change; 위 할 일과 같이 none either.
  assert.deepEqual(subLineDateOps(d, tasks[4], { do_unit: 'day', do_date: DAY, do_time: null }, DAY), []);
  assert.deepEqual(subLineDateOps(d, tasks[4], null, DAY), []);
});

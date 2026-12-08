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
import { transferTasks } from './commands';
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
    // 지우기 on its task's day: rule A (keptUnder) — the same day without a time of its own is following its task.
    await run(c, { do_unit: 'day', do_date: DAY, do_time: null });
    assert.deepEqual(at(c), [p, 'none', null, null]);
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
  assert.deepEqual(dateChoices(DAY, true).map(c => c.key), ['same', 'tomorrow', 'next-week', 'time', 'pick']);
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

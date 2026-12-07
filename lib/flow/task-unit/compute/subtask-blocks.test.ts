// B 1단계 (12/8 next batch, NOTES B, mockup next-batch-v2 B ①~⑥): one subtask's time on several days, app only.
// Timetable blocks with the whole task's numbers and the task above's band, today's list, 밀린 일 and the in-app alarm plan
// reading the day's blocks. The morning summary and alarm SQL (2단계) do not read blocks yet.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newTimeBlockId } from '../model/ids';
import { blockRowDays, type TuTimeBlock } from '../model/time-blocks';
import { blockRowsOn } from '../model/time-block-ops';
import { notificationDefaults, notificationPlan } from './notification-plan';
import { overdueList } from './overdue';
import type { TuTask } from '../model/types';
import { dayChipLabel, MORE_LENGTHS, moreTimeCheck, moreTimeStart, otherSlots, slotRangeText, timetableDay } from './mobile-timetable';

const TUE = '2026-12-08', WED = '2026-12-09', THU = '2026-12-10', MON = '2026-12-07';
const STAMP = TUE + 'T00:00:00.000Z';

export function mkTask(id: string, title: string, over: Partial<TuTask> = {}): TuTask {
  return {
    id, parent_id: null, folder_id: null, title, memo: null, status: 'open', percent: 0, done_on: null,
    do_unit: 'day', do_date: TUE, do_time: null, due_date: null, wait_since: null, sort_key: id, first_date: TUE,
    postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
    ext: {}, groups: {}, seq: 1, created_at: STAMP, updated_at: STAMP, deleted_at: null, delete_batch: null, ...over,
  } as TuTask;
}
export function mkBlock(taskId: string, day: string, start: number, minutes = 60, over: Partial<TuTimeBlock> = {}): TuTimeBlock {
  return { id: newTimeBlockId(), target_type: 'task', target_id: taskId, day, start_min: start, minutes, at_ms: 0, device_id: 'd',
    seq: 1, created_at: STAMP, updated_at: STAMP, deleted_at: null, ...over };
}
const day = (tasks: TuTask[], blocks: TuTimeBlock[], d: string, today = TUE) =>
  timetableDay({ tasks, repeats: [], occurrences: [], paused: new Set(), day: d, today, timeBlocks: blocks });

test('timetable: a subtask block is drawn with its own name, ↳ the task above, the root folder, the whole-task number and a band', () => {
  const parent = mkTask('p', '발표 자료 만들기', { folder_id: 'f-work' });
  const sub = mkTask('s', '초안', { parent_id: 'p', do_unit: 'none', do_date: null, sort_key: 'a' });
  const tue = mkBlock('s', TUE, 19 * 60, 120), wed = mkBlock('s', WED, 19 * 60, 60);
  const tasks = [parent, sub], blocks = [tue, wed];
  const onTue = day(tasks, blocks, TUE).timed.find(t => t.key === 'blk|' + tue.id);
  assert.ok(onTue && onTue.kind === 'task');
  assert.equal(onTue.title, '초안');
  assert.equal(onTue.subLabel, '↳ 발표 자료 만들기');
  assert.equal(onTue.folderId, 'f-work', "the root's folder colour");
  assert.equal(onTue.band, 'p', 'the band of the task above');
  assert.deepEqual([onTue.slotIndex, onTue.slotTotal], [1, 2], '초안 1/2');
  const onWed = day(tasks, blocks, WED).timed.find(t => t.key === 'blk|' + wed.id);
  assert.ok(onWed && onWed.kind === 'task');
  assert.deepEqual([onWed.slotIndex, onWed.slotTotal], [2, 2], '초안 2/2 on the next day');

  // A subtask whose task above is gone (trash) is not drawn.
  assert.equal(day([{ ...parent, deleted_at: STAMP }, sub], blocks, TUE).timed.length, 0);
});

test('timetable: whole-task numbers across days for an own-dated subtask and an ordinary task; a 하는 중 keeps the day number', () => {
  const parent = mkTask('p', '발표 자료 만들기');
  const own = mkTask('o', '리허설', { parent_id: 'p', do_unit: 'day', do_date: TUE, do_time: '18:00:00' });
  const ob = mkBlock('o', THU, 10 * 60);
  const onTue = day([parent, own], [ob], TUE).timed.find(t => t.key === 'o');
  assert.ok(onTue && onTue.kind === 'task');
  assert.deepEqual([onTue.slotIndex, onTue.slotTotal, onTue.band], [1, 2, 'p'], "its own time is 1/2, ↳ band too");
  const onThu = day([parent, own], [ob], THU).timed.find(t => t.key === 'blk|' + ob.id);
  assert.ok(onThu && onThu.kind === 'task');
  assert.deepEqual([onThu.slotIndex, onThu.slotTotal], [2, 2]);

  const plain = mkTask('t', '보고서', { do_time: '09:00:00' });
  const pb = mkBlock('t', WED, 9 * 60);
  const wedPlain = day([plain], [pb], WED).timed.find(t => t.key === 'blk|' + pb.id);
  assert.ok(wedPlain && wedPlain.kind === 'task');
  assert.deepEqual([wedPlain.slotIndex, wedPlain.slotTotal, wedPlain.faint], [2, 2, false], 'a one-day task with time on another day: 2/2, not faint');
  assert.equal(wedPlain.band, undefined, 'no band on a task that is not a subtask');

  const og = mkTask('g', '영어 공부', { do_unit: 'none', do_date: null, ext: { ongoing: { mode: 'active', started_on: MON, active_since: MON } } });
  const g1 = mkBlock('g', TUE, 7 * 60), g2 = mkBlock('g', WED, 7 * 60);
  const ogTue = day([og], [g1, g2], TUE).timed.find(t => t.key === 'blk|' + g1.id);
  assert.ok(ogTue && ogTue.kind === 'task');
  assert.deepEqual([ogTue.slotIndex, ogTue.slotTotal], [1, 1], "하는 중: the day's own number");
});

test('timetable: a block added on another device after the task was finished shows faint', () => {
  const done = mkTask('d', '초안', { status: 'done', done_on: TUE, percent: 100 });
  const later = mkBlock('d', WED, 19 * 60);
  const item = day([done], [later], WED, WED).timed.find(t => t.key === 'blk|' + later.id);
  assert.ok(item && item.kind === 'task');
  assert.equal(item.done, true);
  assert.equal(item.faint, true);
});

test('시간 더 잡기: chips of the slot day and the next two, the next day picked, the same start and length; 4 a day; other times', () => {
  assert.equal(slotRangeText(WED, 19 * 60, 60), '12/9 (수) 19:00–20:00');
  assert.equal(slotRangeText(TUE, 19 * 60, null), '12/8 (화) 19:00');
  assert.equal(dayChipLabel(WED), '수 9');
  assert.deepEqual(MORE_LENGTHS, [30, 60, 120]);
  assert.deepEqual(moreTimeStart({ day: TUE, startMin: 19 * 60, minutes: 120 }), { days: [TUE, WED, THU], day: WED, start: 19 * 60, minutes: 120 });
  assert.equal(moreTimeStart({ day: TUE, startMin: 600, minutes: null }).minutes, 60, 'no length known: 1시간');
  const sub = mkTask('s', '초안', { parent_id: 'p', do_unit: 'none', do_date: null });
  const four = [600, 700, 800, 900].map(m => mkBlock('s', WED, m, 30));
  assert.deepEqual(moreTimeCheck(sub, four, WED, 19 * 60, 60), { ok: false, message: '이 날은 4칸이 다 찼어요' });
  assert.deepEqual(moreTimeCheck(sub, four, THU, 19 * 60, 60), { ok: true });
  assert.deepEqual(moreTimeCheck(sub, [], THU, 23 * 60 + 30, 60), { ok: false, message: '24:00을 넘을 수 없어요' });
  const week = mkTask('w', '주간 보고', { do_unit: 'week', do_date: MON });
  assert.equal(moreTimeCheck(week, [], '2026-12-14', 600, 30).ok, false, 'a week task stays in its week');
  const t = mkTask('t', '초안', { parent_id: 'p', do_unit: 'none', do_date: null });
  const b1 = mkBlock('t', TUE, 19 * 60, 120), b2 = mkBlock('t', WED, 19 * 60, 60);
  assert.deepEqual(otherSlots(t, [b1, b2], { day: TUE, blockId: b1.id }).map(o => [o.key, o.text]), [['blk|' + b2.id, '2 · 12/9 (수) 19:00–20:00']]);
});

test("오늘 목록 (mockup B ③, 정할 것 1 가): a day's block puts the task on that day's list as '19:00–20:00 · 2/2', unless the list holds it already", () => {
  const parent = mkTask('p', '발표 자료 만들기', { do_unit: 'week', do_date: MON });
  const sub = mkTask('s', '초안', { parent_id: 'p', do_unit: 'none', do_date: null });
  const tue = mkBlock('s', TUE, 19 * 60, 120), wed = mkBlock('s', WED, 19 * 60, 60);
  const rows = (d: string, shown?: Set<string>, tasks = [parent, sub], blocks = [tue, wed]) =>
    blockRowsOn(tasks, blocks, d, shown).map(r => [r.task.id, r.parent?.id ?? null, r.slotText]);
  assert.deepEqual(rows(WED), [['s', 'p', '19:00–20:00 · 2/2']]);
  assert.deepEqual(rows(TUE), [['s', 'p', '19:00–21:00 · 1/2']]);
  assert.deepEqual(rows(WED, new Set(['p'])), [], 'under its task above when that task is on the same list');
  assert.deepEqual(rows(THU), []);
  // A one-day task with another day's time (정할 것 1 가): on that day too; on its own day it is a plain line.
  const plain = mkTask('t', '보고서', { do_time: '09:00:00' }), pb = mkBlock('t', WED, 9 * 60);
  assert.deepEqual(rows(WED, undefined, [plain], [pb]), [['t', null, '09:00–10:00 · 2/2']]);
  assert.deepEqual(rows(TUE, undefined, [plain], [mkBlock('t', TUE, 15 * 60)]), [], 'its own day holds it');
  // An own-dated subtask shows on its own day as before (ownDatedOn); its other day's block adds a row there.
  const own = mkTask('o', '리허설', { parent_id: 'p', do_unit: 'day', do_date: TUE }), ob = mkBlock('o', THU, 20 * 60);
  assert.deepEqual(rows(THU, undefined, [parent, own], [ob]), [['o', 'p', '20:00–21:00']]);
  assert.deepEqual(rows(TUE, undefined, [parent, own], [mkBlock('o', TUE, 8 * 60)]), []);
  // Not: a period task (its period row; today's placed row), a 하는 중, one finished another day, a gone task above.
  const week = mkTask('w', '주간 보고', { do_unit: 'week', do_date: MON });
  const og = mkTask('g', '영어', { do_unit: 'none', do_date: null, ext: { ongoing: { mode: 'active', started_on: MON, active_since: MON } } });
  const doneTue = mkTask('d', '끝낸 일', { status: 'done', done_on: TUE });
  const doneWed = mkTask('e', '수요일에 끝냄', { status: 'done', done_on: WED });
  const blocks = [mkBlock('w', WED, 600), mkBlock('g', WED, 700), mkBlock('d', WED, 800), mkBlock('e', WED, 900)];
  assert.deepEqual(rows(WED, undefined, [week, og, doneTue, doneWed], blocks).map(r => r[0]), ['e']);
  assert.deepEqual(rows(WED, undefined, [{ ...parent, deleted_at: STAMP }, sub]), []);
  // The days that are not empty because of such a row (V4Days subDays).
  assert.deepEqual([...blockRowDays([parent, sub, week], [tue, wed, mkBlock('w', THU, 600)])].sort(), [TUE, WED]);
});

test('밀린 일 (mockup B ③): a task whose day is over stays out while a block of it is still ahead (today or later)', () => {
  const late = mkTask('t', '초안', { do_date: MON });
  const later = mkBlock('t', WED, 19 * 60), today = mkBlock('t', TUE, 19 * 60), past = mkBlock('t', MON, 19 * 60);
  const ids = (blocks?: TuTimeBlock[]) => overdueList([late], TUE, [], true, blocks).items.map(i => i.id);
  assert.deepEqual(ids(), ['t'], 'without blocks: late as before');
  assert.deepEqual(ids([later]), []);
  assert.deepEqual(ids([today]), [], "today's block is still ahead");
  assert.deepEqual(ids([past]), ['t'], 'a past block is a record, not a plan');
  assert.deepEqual(ids([{ ...later, deleted_at: STAMP }]), ['t']);
  const dueLate = mkTask('u', '신청', { do_date: MON, due_date: MON });
  assert.deepEqual(overdueList([dueLate], TUE, [], true, [mkBlock('u', WED, 600)]).items.map(i => i.id), ['u'], 'a passed due date is late anyway');
  const own = mkTask('o', '리허설', { parent_id: 'p', do_date: MON }), p = mkTask('p', '발표', { do_date: MON });
  assert.deepEqual(overdueList([p, own], TUE, [], true, [mkBlock('o', THU, 600)]).items.map(i => i.id), ['p'], 'an own-dated subtask too');
});

test('폰 안 알림 계획 (mockup B ③ 18:50): a block today or tomorrow gets a timed notice with the whole-task number', () => {
  const parent = mkTask('p', '발표 자료 만들기', { do_unit: 'week', do_date: MON });
  const sub = mkTask('s', '초안', { parent_id: 'p', do_unit: 'none', do_date: null });
  const plain = mkTask('t', '보고서', { do_date: TUE, do_time: '09:00:00' });
  const blocks = [mkBlock('s', TUE, 19 * 60, 120), mkBlock('s', WED, 19 * 60, 60), mkBlock('t', WED, 15 * 60), mkBlock('s', THU, 600)];
  const prefs = { ...notificationDefaults, morning: false, evening: false };
  const timed = (day: string, rows = [parent, sub, plain], b = blocks) => notificationPlan(day, rows, 0, prefs, b).map(n => [n.time, n.text, n.targetDay]);
  assert.deepEqual(timed(WED), [
    ['14:50', '15:00 보고서 (2/2)', WED],
    ['18:50', '19:00 초안 (2/3) · ↳ 발표 자료 만들기', WED],
  ]);
  assert.deepEqual(timed(TUE).map(n => n[1]), ['09:00 보고서', '19:00 초안 (1/3) · ↳ 발표 자료 만들기'], 'its own time and its block alike; a block tomorrow evening waits for that day');
  assert.deepEqual(timed(WED, [parent, { ...sub, notify_off: true }, plain]).map(n => n[1]), ['15:00 보고서 (2/2)'], 'its alarm off');
  assert.deepEqual(timed(WED, [parent, { ...sub, status: 'done', done_on: TUE }, plain]).map(n => n[1]), ['15:00 보고서 (2/2)']);
  assert.deepEqual(notificationPlan(WED, [parent, sub, plain], 0, prefs).map(n => n.text), [], 'without blocks: as before');
});
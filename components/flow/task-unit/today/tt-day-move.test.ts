// 시간표 다른 날로 v1.1 (12/9, timetable-move-mockup v1.1 장면 a): the block sheet's '다른 날로' day sheet. Its words (chips,
// the month, the notice with 으로/로), and its move on a real store — the lifted block's other-day drop at the block's own
// time — kept through closing and opening the store again (the same device) and on a second device, with Korean titles.
import assert from 'node:assert/strict';
import test from 'node:test';
import { timetableDay } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { parseTimeMinutes } from '../../../../lib/flow/task-unit/compute/time-grid';
import { newOpId, newRepeatId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { ttDayMoveKind, ttDetachOnce, ttMoveDay, ttSetTime } from './timetable-actions';
import { TT_PROGRESS_STEPS, ttDayAria, ttDayChips, ttDayPickable, ttDotDay, ttMonthTitle, ttMonthWeeks, ttMovedText, ttOnceText, ttOnceTwice,
  ttProgressSavedText, ttRepeatProgressOp } from './tt-day-move';
import { seenSeq } from '../../../../lib/flow/task-unit/store/memory-store';

const TODAY = '2026-12-09', THU = '2026-12-10', NEXT_THU = '2026-12-17';

test('chips: 내일 · 모레 from today, 다음 주 같은 요일 from the block\'s day; none on the block\'s own day', () => {
  assert.deepEqual(ttDayChips(TODAY, TODAY).map(c => [c.label, c.sub, c.date]),
    [['내일', '12.10 목', THU], ['모레', '12.11 금', '2026-12-11'], ['다음 주 수', '12.16', '2026-12-16']]);
  // Looking at tomorrow: 내일 is the block's own day, so it is not offered; 다음 주 is from that day.
  assert.deepEqual(ttDayChips(TODAY, THU).map(c => c.label), ['모레', '다음 주 목']);
  assert.equal(ttDotDay('2026-12-31'), '12.31 목');
});

test('days: today and later can be picked, never the past nor the day it is on', () => {
  assert.equal(ttDayPickable(TODAY, TODAY, THU), true, 'today (looking at another day)');
  assert.equal(ttDayPickable('2026-12-08', TODAY, TODAY), false, 'the past');
  assert.equal(ttDayPickable(TODAY, TODAY, TODAY), false, 'its own day');
  assert.equal(ttDayPickable(NEXT_THU, TODAY, TODAY), true);
});

test('month: Monday first, the other months blank; the title and a day\'s label in Korean', () => {
  const weeks = ttMonthWeeks('2026-12-15');
  assert.equal(ttMonthTitle('2026-12-01'), '2026년 12월');
  assert.deepEqual(weeks[0], [null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'], '12/1 is a Tuesday');
  assert.equal(weeks.flat().filter(Boolean).length, 31);
  assert.ok(weeks.every(w => w.length === 7));
  assert.equal(ttDayAria(NEXT_THU), '12월 17일 목요일');
});

test('the notice says the day and the time, with 으로/로 read from the time', () => {
  assert.equal(ttMovedText(NEXT_THU, 14 * 60), '12월 17일 (목) 14:00으로 옮겼어요');
  assert.equal(ttMovedText(THU, 10 * 60 + 5), '12월 10일 (목) 10:05로 옮겼어요', '오 has no batchim');
  assert.equal(ttMovedText('2027-01-01', 9 * 60 + 30), '1월 1일 (금) 09:30으로 옮겼어요');
});

test('반복 이번만 확인 문장 (v1.1): the day, the time with 으로/로, and when it is back', () => {
  assert.equal(ttOnceText(THU, 10 * 60, { freq: 'weekly' }, TODAY), '12월 10일 (목) 10:00으로 이번만 옮겨요. 다음 주부터는 원래대로 수요일이에요.',
    'the mockup sentence (a Wednesday weekly repeat)');
  assert.equal(ttOnceText(THU, 10 * 60 + 20, { freq: 'daily' }, TODAY), '12월 10일 (목) 10:20으로 이번만 옮겨요. 다음 회차부터는 원래대로예요.');
  assert.equal(ttOnceText(THU, 9 * 60 + 5, { freq: 'weekly', interval: 2 }, TODAY), '12월 10일 (목) 09:05로 이번만 옮겨요. 다음 회차부터는 원래대로예요.',
    'every other week: not "다음 주"');
  const daily = { rule: { freq: 'daily' as const }, start_date: TODAY, ends: { kind: 'none' as const }, stopped_on: null, deleted_at: null };
  assert.equal(ttOnceTwice(daily, THU), true, 'a daily repeat is on that day too');
  assert.equal(ttOnceTwice({ ...daily, rule: { freq: 'weekly', weekdays: [3] } }, THU), false, 'a Wednesday repeat is not on Thursday');
  assert.equal(ttOnceTwice({ ...daily, ends: { kind: 'until', date: TODAY } }, THU), false, 'it has ended by then');
  assert.deepEqual([...TT_PROGRESS_STEPS], [0, 20, 40, 60, 80, 100]);
  assert.equal(ttProgressSavedText(60), '진행률 60%를 저장했어요');
});

// ---- the move on a real store, then closed and opened again ----
const owner = 'tt-day-move-synthetic', now = Date.parse(TODAY + 'T03:00:00Z');
const openValue: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
const hm = (time: string | null | undefined) => { const m = parseTimeMinutes(time); return m === null ? null : String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
function device(server: TuMemoryBackend) {
  const database = memoryDatabase({ durable: true }), data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  return () => createTuStore({ owner, open: openValue, storage, database, autoSync: false, timeBlocksWrite: true, now: () => now, online: () => true,
    wait: async () => {}, transport: async r => server.handle(owner, r) });
}
type Store = Awaited<ReturnType<ReturnType<typeof device>>>;
const timed = (s: Store, day: string) => timetableDay({ tasks: s.getTasks(), repeats: s.getRepeats(), occurrences: s.getOccurrences(), paused: new Set(), day, today: TODAY,
  timeBlocks: s.getTimeBlocks?.() }).timed;
/** What the day sheet commits for a block (MobileTimetable moveToDay): the other-day drop at the block's own time. */
function pickDay(s: Store, key: string, from: string, to: string): TuOp[] {
  const item = timed(s, from).find(t => t.key === key);
  assert.ok(item, 'the block is on ' + from);
  const kind = ttDayMoveKind(item, from, TODAY);
  assert.ok(kind, 'it can move');
  if (kind === 'once') {
    assert.equal(item.kind, 'repeat');
    if (item.kind !== 'repeat') return [];
    const res = ttDetachOnce(s, { kind: 'repeat', repeat: item.repeat, day: from, occurrence: item.occurrence }, to, item.startMin);
    assert.ok(res.ok);
    return res.ok ? res.ops : [];
  }
  const subject = item.kind === 'task' ? { kind: 'task' as const, task: item.task, baseSeq: item.task.seq, block: 'block' in item ? item.block : undefined } : null;
  assert.ok(subject);
  const res = ttMoveDay(s, subject, kind, from, to, item.startMin, TODAY);
  assert.ok(res.ok, 'saved through the existing day move');
  return res.ok ? res.ops : [];
}

test('저장 후 다시 열기: a Korean task moved to 12/17 stays there at 14:00 after the store is closed and opened, and on a second device', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const phone = device(server);
  const title = '보고서 초안 쓰기 — 받침·겹받침 읽기 (닭갈비, 앉다, 값)';
  const id = newTaskId();
  let s = await phone();
  try {
    await s.putTask(id, { title, do_unit: 'day', do_date: TODAY, do_time: '14:00', sort_key: 'K1' }); await s.flush();
    const ops = pickDay(s, id, TODAY, NEXT_THU);
    await s.commitOps(ops); await s.flush();
    assert.ok(!timed(s, TODAY).some(t => t.key === id), 'gone from the day being looked at');
  } finally { s.close(); }
  s = await phone();
  try {
    const row = s.getTask(id)!;
    assert.deepEqual([row.title, row.do_date, hm(row.do_time)], [title, NEXT_THU, '14:00'], 'reopened: the same title, day and time');
    assert.equal(row.title.normalize('NFC'), row.title, 'the Korean title stays composed (NFC)');
    assert.ok(timed(s, NEXT_THU).some(t => t.key === id && t.startMin === 14 * 60));
  } finally { s.close(); }
  const tablet = await device(server)();
  try {
    await tablet.flush();
    const row = tablet.getTask(id);
    assert.deepEqual([row?.title, row?.do_date, hm(row?.do_time)], [title, NEXT_THU, '14:00'], 'another device reads it from the server');
  } finally { tablet.close(); }
});

test('되돌리기 after opening again: the move made before closing is undone back to its day', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const phone = device(server);
  const id = newTaskId();
  let s = await phone();
  let first = '';
  try {
    await s.putTask(id, { title: '세탁소 맡기기', do_unit: 'day', do_date: TODAY, do_time: '10:30', sort_key: 'K1' }); await s.flush();
    const ops = pickDay(s, id, TODAY, THU);
    first = ops[0].opId;
    await s.commitOps(ops); await s.flush();
  } finally { s.close(); }
  s = await phone();
  try {
    assert.equal(s.getTask(id)!.do_date, THU);
    await s.undo({ firstOpId: first }); await s.flush();
    assert.deepEqual([s.getTask(id)!.do_date, hm(s.getTask(id)!.do_time)], [TODAY, '10:30']);
  } finally { s.close(); }
});

test('이 칸만: a second time block moves alone (the task and its own time stay), kept after opening again', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const phone = device(server);
  const id = newTaskId();
  let s = await phone();
  let blockKey = '';
  try {
    await s.putTask(id, { title: '발표 자료 만들기', do_unit: 'day', do_date: TODAY, do_time: '09:00', sort_key: 'K1' }); await s.flush();
    const extra = ttSetTime(s, { kind: 'task', task: s.getTask(id)! }, TODAY, 15 * 60, TODAY, 'place', { forceBlock: true });
    assert.ok(extra.ok);
    if (!extra.ok) return;
    await s.commitOps(extra.ops); await s.flush();
    const block = timed(s, TODAY).find(t => t.kind === 'task' && t.task.id === id && t.slotKind === 'block')!;
    blockKey = block.key;
    assert.equal(ttDayMoveKind(block, TODAY, TODAY), 'block');
    await s.commitOps(pickDay(s, blockKey, TODAY, THU)); await s.flush();
  } finally { s.close(); }
  s = await phone();
  try {
    assert.deepEqual([s.getTask(id)!.do_date, hm(s.getTask(id)!.do_time)], [TODAY, '09:00'], 'the task stays');
    assert.ok(timed(s, THU).some(t => t.kind === 'task' && t.task.id === id && t.startMin === 15 * 60), 'the block is on Thursday at 15:00');
    assert.ok(!timed(s, TODAY).some(t => t.kind === 'task' && t.task.id === id && t.startMin === 15 * 60));
  } finally { s.close(); }
});

test('반복 이번만: the occurrence becomes a task on that day at its time, kept after opening again', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const phone = device(server);
  const rid = newRepeatId();
  let s = await phone();
  try {
    await s.commitOps([{ id: rid, opId: newOpId(), at: now, kind: 'repeat.put', row: { title: '영양제 먹기', folder_id: null, time: '07:00',
      rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' } } } as TuOp]);
    await s.flush();
    const key = timed(s, TODAY).find(t => t.kind === 'repeat')!.key;
    await s.commitOps(pickDay(s, key, TODAY, THU)); await s.flush();
  } finally { s.close(); }
  s = await phone();
  try {
    const made = s.getTasks().find(t => !t.deleted_at && t.title === '영양제 먹기');
    assert.deepEqual([made?.do_date, hm(made?.do_time)], [THU, '07:00']);
    assert.ok(!timed(s, TODAY).some(t => t.kind === 'repeat' && t.repeat.id === rid), "today's occurrence left");
  } finally { s.close(); }
});

test('반복 블록의 기록하기: 20% then 60% saved on a real store, kept after opening again, 되돌리기 brings 20% back; 100% ends that day', async () => {
  const server = new TuMemoryBackend([owner], () => now);
  const phone = device(server);
  const rid = newRepeatId();
  let s = await phone();
  let first = '';
  try {
    await s.commitOps([{ id: rid, opId: newOpId(), at: now, kind: 'repeat.put', row: { title: '스트레칭 — 목·어깨 풀기', folder_id: null, time: '07:00',
      rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' } } } as TuOp]);
    await s.flush();
    const at = () => { const it = timed(s, TODAY).find(t => t.kind === 'repeat'); if (!it || it.kind !== 'repeat') throw new Error('no occurrence'); return it; };
    // (A first record on an occurrence with no row yet is not taken back by 되돌리기 — the store's occ.put undo, the same as the
    // repeat row's 진행률 sheet; reported separately. Here the occurrence already has a record.)
    let item = at();
    await s.commitOps([ttRepeatProgressOp(item.repeat, TODAY, item.occurrence, seenSeq(item.occurrence), 20, TODAY)]); await s.flush();
    item = at();
    const op = ttRepeatProgressOp(item.repeat, TODAY, item.occurrence, seenSeq(item.occurrence), 60, TODAY);
    first = op.opId;
    await s.commitOps([op]); await s.flush();
  } finally { s.close(); }
  s = await phone();
  try {
    const occ = () => s.getOccurrences().find(o => o.repeat_id === rid && o.day === TODAY);
    assert.deepEqual([occ()?.percent, occ()?.status], [60, 'open'], 'reopened: 60%, still open');
    assert.equal(s.getRepeats().find(r => r.id === rid)?.title, '스트레칭 — 목·어깨 풀기', 'the Korean title is intact');
    await s.undo({ firstOpId: first }); await s.flush();
    assert.equal(occ()?.percent, 20, '되돌리기: back to 20%');
    const item = timed(s, TODAY).find(t => t.kind === 'repeat');
    if (!item || item.kind !== 'repeat') return assert.fail('the occurrence is there');
    await s.commitOps([ttRepeatProgressOp(item.repeat, TODAY, item.occurrence, seenSeq(item.occurrence), 100, TODAY)]); await s.flush();
    assert.deepEqual([occ()?.percent, occ()?.status, occ()?.done_on], [100, 'done', TODAY], '100% ends it that day');
  } finally { s.close(); }
});

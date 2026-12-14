// 일정 줄 2a (12/9): the stored marker, the task.kind decision, the switch that keeps it from being sent, and the places
// where an 일정 is never a 할 일 (같이 끝내기, 밀린 일, the [언제] pill, today's band, the morning summary).
import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { decideKind, kindOp, toEventOps, toTaskOps } from './event';
import {
  eventDayOf, eventEnd, eventMarker, eventOnDay, gateKindOpForSend, isEventStored, isHeading, noCheckStored, readEvent, rowMark, waitsForKind,
} from './event-read';
import { isTuOp, isTuTask } from './wire';
import type { TuKindOp } from './ops';
import type { TuMark, TuTask } from './types';
import type { TuDecisionContext } from './conflict';
import { openSubIds } from '../actions/parent-done';
import { overdueList } from '../compute/overdue';
import { rowWhen } from '../compute/row-when';
import { dayEventBand, eventsFirst, todayBlockWithEvents } from '../compute/event-day';
const todayEventBand = (tasks: TuTask[], day: string) => dayEventBand(tasks, { date: day, unfiled: [], folders: [] } as unknown as TuDayBlock);
import type { TuDayBlock, TuTaskLine } from '../compute/today-window';
import { morningText, type MorningDay } from '../../../../supabase/functions/_shared/morning/summary';

const T = '2026-12-24';
const row = (o: Partial<TuTask> & { id: string }): TuTask => ({
  title: o.id, parent_id: null, folder_id: null, memo: null, status: 'open', percent: 0, done_on: null, do_unit: 'day', do_date: T,
  do_time: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false,
  repeat_from: null, origin: null, own_values: null, ext: {}, groups: {}, sort_key: 'a', seq: 1, updated_at: '', deleted_at: null, ...o,
}) as unknown as TuTask;
const ev = (o: Partial<TuTask> & { id: string }, end?: string) => row({ ...o, ext: { event: end ? { v: 1, end } : { v: 1 } } });
const mark = (d: string, s: number): TuMark => ({ d, s, t: 0 }) as TuMark;
const ctx = {} as TuDecisionContext;

test('the marker: shape only, end read only when after the start', () => {
  assert.deepEqual(eventMarker({ event: { v: 1 } }), { v: 1 });
  assert.equal(eventMarker({ event: { v: 2 } }), null);
  assert.equal(eventMarker({ event: true as never }), null);
  assert.equal(eventMarker({}), null);
  assert.deepEqual(readEvent({ event: { v: 1, end: '2026-12-27' } }), { v: 1, end: '2026-12-27' });
  assert.equal(eventEnd(ev({ id: 'a' }, '2026-12-27')), '2026-12-27');
  assert.equal(eventEnd(ev({ id: 'a' }, '2026-12-20')), null, 'an end before the start (an old app moved the start) reads as one day');
  assert.equal(isHeading(ev({ id: 'h', do_unit: 'none', do_date: null })), true, 'an undated 일정 is a 소제목');
  assert.equal(isEventStored(ev({ id: 'a' })), true, 'data-safety reads the stored marker, flag or not');
  assert.equal(isEventStored(ev({ id: 'a', deleted_at: '2026-12-01' })), false, 'a deleted row is nothing');
  assert.equal(noCheckStored(row({ id: 'm', own_values: { milestone: true } })), true);
  assert.equal(rowMark(ev({ id: 'a' })), 'event');
  assert.equal(eventOnDay(ev({ id: 'a', do_date: '2026-12-22' }, '2026-12-26'), T), true);
  assert.equal(eventDayOf(ev({ id: 'a', do_date: '2026-12-22' }, '2026-12-26'), T), '3/5일째');
});

test('task.kind: set, end rules, 이정표 one day only, other device kept, same value noop', () => {
  const t = row({ id: 't', seq: 3 });
  const op = (o: Partial<TuKindOp> = {}) => ({ ...kindOp(t, 'event', { opId: 'o1', at: 0 }), ...o }) as TuKindOp;
  const applied = decideKind(t, op(), mark('devA', 4), 's', ctx);
  assert.equal(applied.result, 'applied');
  assert.deepEqual(applied.result === 'applied' && (applied.row as TuTask).ext, { event: { v: 1 }, kind_mark: mark('devA', 4) });
  // The mark never goes into groups: every app's row check refuses an unknown group key (wire.ts).
  assert.deepEqual(applied.result === 'applied' && (applied.row as TuTask).groups, {});
  assert.equal(applied.result === 'applied' && isTuTask({ ...(applied.row as TuTask), id: 'task_1', created_at: '2026-12-09T00:00:00.000Z', updated_at: '2026-12-09T00:00:00.000Z', delete_batch: null }), true);
  assert.equal(decideKind(t, op({ end: '2026-12-27' } as never), mark('devA', 4), 's', ctx).result, 'applied');
  assert.deepEqual(decideKind(t, op({ end: T } as never), mark('devA', 4), 's', ctx), { result: 'rejected', reason: 'date' });
  assert.deepEqual(decideKind(t, op({ end: '2028-01-01' } as never), mark('devA', 4), 's', ctx), { result: 'rejected', reason: 'date' });
  // 기준 날 합치기 (basedate-merge.test.ts): an 이정표 becomes a one-day 일정 줄; with an end it is still refused.
  assert.equal(decideKind(row({ id: 'm', own_values: { milestone: true } }), op(), mark('devA', 4), 's', ctx).result, 'applied');
  assert.deepEqual(decideKind(row({ id: 'm', own_values: { milestone: true } }), op({ end: '2026-12-27' } as never), mark('devA', 4), 's', ctx), { result: 'rejected', reason: 'shape' });
  assert.deepEqual(decideKind(ev({ id: 'e' }), op(), mark('devA', 4), 's', ctx), { result: 'noop' });
  const other = row({ id: 'e', ext: { event: { v: 1 }, kind_mark: mark('devB', 5) } as never });
  assert.deepEqual(decideKind(other, { ...kindOp({ id: 'e', seq: 3 }, 'task', { opId: 'o2', at: 0 }) }, mark('devA', 6), 's', ctx), { result: 'kept-other' });
  const back = decideKind(row({ id: 'e', ext: { event: { v: 1 }, keep: 1 } as never }), kindOp({ id: 'e', seq: 3 }, 'task', { opId: 'o3', at: 0 }), mark('devA', 6), 's', ctx);
  assert.deepEqual(back.result === 'applied' && (back.row as TuTask).ext, { keep: 1, kind_mark: mark('devA', 6) }, 'to 할 일 drops only the marker');
});

test('wire and send switch: task.kind is valid, but held back while the write switch is off', () => {
  const op = kindOp({ id: 't', seq: 1 }, 'event', { opId: 'op_1', at: 0 }, '2026-12-27');
  assert.equal(isTuOp({ ...op, opId: 'op_00000000000000000000000001' }) || isTuOp(op), true);
  assert.equal(isTuOp({ ...op, end: '2026-02-30' }), false);
  assert.equal(gateKindOpForSend(op, false), null);
  assert.equal(gateKindOpForSend(op, true), op);
  assert.equal(waitsForKind([op], false), true);
  assert.equal(waitsForKind([op], true), false);
});

test('할 일 → 일정 opens a done task and drops its 마감 in the same command; 일정 → 할 일 is the marker alone', () => {
  let n = 0;
  const h = () => ({ opId: 'o' + ++n, at: 0 });
  const done = row({ id: 'd', status: 'done', percent: 100, done_on: '2026-12-20', due_date: '2026-12-25' });
  assert.deepEqual(toEventOps(done, h).map(o => o.kind + ':' + ((o as { group?: string }).group ?? (o as TuKindOp & { to: string }).to)),
    ['task.kind:event', 'task.set:done', 'task.set:due']);
  assert.deepEqual(toTaskOps(ev({ id: 'e' }), h).map(o => o.kind), ['task.kind']);
});

test('위험 1: [같이 끝내기] never counts or ends a 하위 일정', () => {
  const tasks = [row({ id: 'p' }), row({ id: 'c1', parent_id: 'p' }), ev({ id: 'c2', parent_id: 'p' })];
  assert.deepEqual(openSubIds(tasks, 'p'), ['c1']);
});

test('일정 is never late: not in 밀린 일', () => {
  const list = overdueList([row({ id: 'late', do_date: '2026-12-20' }), ev({ id: 'past-event', do_date: '2026-12-20' })], T);
  const ids = JSON.stringify(list);
  assert.ok(ids.includes('late'));
  assert.ok(!ids.includes('past-event'));
});

test('[언제] pill: an 일정 is the purple tone, a 여러 날 일정 shows its span, never 마감', () => {
  const base = { do_unit: 'day', do_date: '2026-12-24', do_time: null, due_date: null, status: 'open' };
  assert.equal(rowWhen({ ...base, event: { end: '2026-12-27' } }, { unit: 'none', date: null }, null, '2026-12-09')?.label, '12/24~27');
  assert.equal(rowWhen({ ...base, do_date: '2026-12-30', event: { end: '2027-01-02' } }, { unit: 'none', date: null }, null, '2026-12-09')?.label, '12/30~1/2');
  assert.equal(rowWhen({ ...base, do_time: '15:00:00', event: { end: null } }, { unit: 'day', date: T }, '15:00', T)?.tone, 'event');
  assert.equal(rowWhen({ ...base, due_date: T, event: { end: null } }, { unit: 'none', date: null }, null, '2026-12-09')?.tone, 'event');
});

test('today: all-day 일정 go to the band, timed 일정 lead their group in time order', () => {
  const tasks = [
    row({ id: 'a1', title: '보고서', sort_key: 'a' }), ev({ id: 'e1', title: '리허설', do_time: '15:00:00', sort_key: 'b' }),
    ev({ id: 'e0', title: '아침 회의', do_time: '09:00:00', sort_key: 'c' }), ev({ id: 'b1', title: '졸업식', sort_key: 'd' }),
    ev({ id: 'trip', title: '여행', do_date: '2026-12-22', sort_key: 'e' }, '2026-12-26'),
    ev({ id: 'kids', title: '행사', sort_key: 'f' }), row({ id: 'k1', parent_id: 'kids' }),
  ];
  const line = (task: TuTask, depth = 0) => ({ task, depth }) as unknown as TuTaskLine;
  const block = { date: T, unit: 'day', unfiled: [line(tasks[0]), line(tasks[1]), line(tasks[2]), line(tasks[3]), line(tasks[5]), line(tasks[6], 1)], folders: [] } as unknown as TuDayBlock;
  const band = dayEventBand(tasks, block);
  assert.deepEqual(band.map(b => [b.id, b.tail]), [['trip', '3/5일째'], ['b1', null]], 'an all-day 일정 with lines under it stays in the list');
  const shown = todayBlockWithEvents(block, new Set(band.map(b => b.id)));
  assert.deepEqual(shown.unfiled.map(l => l.task.id), ['e0', 'e1', 'a1', 'kids', 'k1']);
  assert.deepEqual(eventsFirst([line(tasks[0])]).map(l => l.task.id), ['a1'], 'no 일정: the same list');
});

test('morning summary ①: 일정 are told apart from the 할 일 count', () => {
  const day = (o: Partial<MorningDay>): MorningDay => ({ total: 0, due: 0, overdue: 0, firstDue: null, firstTimed: null, titles: [], ...o });
  const items = [{ time: '15:00', title: '리허설' }, { time: null, title: '여행' }];
  assert.deepEqual(morningText(day({ total: 4, events: 2, eventItems: items, firstTimed: { time: '18:00', title: '장보기' }, titles: ['장보기', '보고서 쓰기'] })),
    { title: '오늘 할 일 2개', body: '18:00 장보기\n일정 2개: 15:00 리허설, 여행' });
  assert.deepEqual(morningText(day({ total: 3, events: 3, eventItems: items })), { title: '오늘 일정 3개', body: '15:00 리허설, 여행 외 1개' });
  assert.deepEqual(morningText(day({ total: 3, events: 1, eventItems: [items[0]], titles: ['a', 'b'], quietExtra: 1 })),
    { title: '오늘 할 일 2개 · 일정 1개', body: '오늘: a, b\n알리지 않는 시간에 있던 할 일 1개도 있어요' });
  // No 일정 (or a server before 20261210100000): as before.
  assert.deepEqual(morningText(day({ total: 2, titles: ['a', 'b'] })), { title: '오늘 할 일 2개', body: '오늘: a, b' });
  // Codex FIX 8: a timed 일정 carried from 알리지 않는 시간 is said as 일정, not 할 일.
  assert.deepEqual(morningText(day({ total: 2, titles: ['a', 'b'], quietExtra: 2, quietEvents: 1 })),
    { title: '오늘 할 일 2개', body: '오늘: a, b\n알리지 않는 시간에 있던 할 일 1개·일정 1개도 있어요' });
  assert.deepEqual(morningText(day({ quietExtra: 1, quietEvents: 1, firstQuiet: '심야 통화' })),
    { title: '알리지 않는 시간에 있던 일정 1개', body: '심야 통화' });
});

test('today: no 일정 → the same block; a group with only repeat rounds (no lines) stays', () => {
  const t = row({ id: 'plain' });
  const block = { date: T, unit: 'day', unfiled: [{ task: t, depth: 0 }], folders: [{ folder: { id: 'f' }, lines: [] }] } as unknown as TuDayBlock;
  assert.equal(todayBlockWithEvents(block, new Set()), block);
  const band = ev({ id: 'b', folder_id: 'g' });
  const withBand = { ...block, folders: [...block.folders, { folder: { id: 'g' }, lines: [{ task: band, depth: 0 }] }] } as unknown as TuDayBlock;
  assert.deepEqual(todayBlockWithEvents(withBand, new Set(['b'])).folders.map(g => (g.folder as { id: string }).id), ['f'], 'the band emptied g; f stays');
});

test('the band draws on both of DayBlock\'s paths (the inline today list too): the lines it holds are taken out of the block', () => {
  const src = readFileSync(new URL('../../../../components/flow/task-unit/today/DayBlock.tsx', import.meta.url), 'utf8');
  assert.match(src, /before=\{bandNode\|\|beforeRows\?<>\{bandNode\}\{beforeRows\}<\/>:undefined\}/);
  assert.match(src, /\{bandNode\}\s*\{beforeRows\}\{group\(/);
});

// Codex 2차 FIX 9–15 (12/9 evening).
test('FIX 9: no [끝내기] offer for an 일정 above, when its last 하위 할 일 ends', async () => {
  const { lastSubParent } = await import('../actions/parent-done');
  const sub = row({ id: 's', parent_id: 'p', status: 'done' });
  assert.equal(lastSubParent([row({ id: 'p' }), sub], 's')?.id, 'p', 'a plain task above is offered');
  assert.equal(lastSubParent([ev({ id: 'p' }), sub], 's'), null, 'an 일정 above is not');
});

test('오늘 목록에서는 일정도 시작 시각순이고 같은 시각에만 할 일보다 앞선다', async () => {
  const { planTodayGroups } = await import('../compute/today-repeat-done');
  const line = (task: TuTask): TuTaskLine => ({ task, depth: 0 }) as unknown as TuTaskLine;
  const plan = planTodayGroups({ unfiledLines: [line(row({ id: 'w', do_time: '09:30' })), line(ev({ id: 'e15', do_time: '15:00' })),
    line(ev({ id: 'tie', do_time: '09:30' })), line(ev({ id: 'e9', do_time: '09:00' }))], folderGroups: [], openRepeats: [], folders: [] });
  assert.deepEqual(plan.timed.map(i => i.item.key), ['e9', 'tie', 'w', 'e15']);
});

test('FIX 15: an 일정 is never 밀림 in folders and calendars; a running one sits with today, an ended one apart', async () => {
  const { classifyOverdueAndDueWaiting, buildFolderDateGroups } = await import('../../../../components/flow/task-unit/v14-view');
  const { isLate } = await import('../compute/workspace');
  const trip = ev({ id: 'trip', do_date: '2026-12-22' }, '2026-12-26'), old = ev({ id: 'old', do_date: '2026-12-10' }), late = row({ id: 'late', do_date: '2026-12-20' });
  assert.deepEqual(classifyOverdueAndDueWaiting([trip, old, late], T).overdue.map(t => t.id), ['late']);
  assert.equal(isLate(trip, T), false);
  assert.equal(isLate(late, T), true);
  const groups = buildFolderDateGroups([trip, old, late], [], [], T).groups;
  const where = (id: string) => groups.find(g => g.items.some(i => i.kind === 'task' && i.task.id === id));
  assert.equal(where('late')?.label, '지난 날짜');
  assert.equal(where('trip')?.label, '이번 주');
  assert.equal(where('trip')?.late, false);
  assert.equal(where('old')?.label, '지난 일정');
});

test('FIX 12–13 (source): band and folder calendar open 언제 or the folder; 하위 일정 rows and 소제목 marks', () => {
  const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
  const day = src('../../../../components/flow/task-unit/today/DayBlock.tsx');
  assert.match(day, /if\(b\.folderId && openFolder\)\{openFolder\(b\.folderId\);return;\}/);
  assert.match(day, /dispatchEvent\(new CustomEvent\('tu-open-when'/);
  const folder = src('../../../../components/flow/task-unit/folders/FolderV2Detail.tsx');
  assert.match(folder, /rowMark\(task\) === 'event' \? \(taskActions\?\.openWhen \?\? openDetail\)\?\.\(task\.id\)/);
  assert.match(folder, /isHeading\(task\) \? '' : rowMark\(task\) === 'event' \? <EventCalendar \/>/);
  const sub = src('../../../../components/flow/task-unit/today/SubDayRows.tsx');
  assert.match(sub, /ev \? <EventMark className=\{dd\.subCheck\}/);
  assert.match(sub, /rowWhen\(\{ \.\.\.\(slotText \? \{ \.\.\.task, do_unit: unit, do_date: date \} : task\), event: ev \}/);
  assert.match(src('../../../../components/flow/task-unit/line/TuLine.tsx'), /row && isHeading\(row\) \? <span className=\{styles\.mark\} aria-hidden="true" data-event-heading-mark="" \/>/);
});

// Codex 3차 (12/9 밤): 원칙 A, D, E, F.
test('3차 원칙 D: rowShow is the one rule — folder from above, circle for a 할 일 only, an 일정 on every day and no count', async () => {
  const { rowShow } = await import('./event-read');
  const top = row({ id: 'p', folder_id: 'f-work' }), sub = ev({ id: 's', parent_id: 'p', folder_id: null, do_date: '2026-12-26' });
  const get = (id: string) => [top, sub].find(t => t.id === id);
  assert.equal(rowShow(sub, get).folderId, 'f-work', 'a 하위 일정 sits in its task\'s folder');
  assert.deepEqual([rowShow(sub).check, rowShow(sub).counts], [false, false]);
  assert.equal(rowShow(ev({ id: 'h', do_unit: 'none', do_date: null })).check, false, 'a 소제목 has no circle');
  assert.deepEqual([rowShow(top).check, rowShow(top).counts], [true, true]);
  assert.deepEqual(rowShow(ev({ id: 'trip', do_date: '2026-12-08' }, '2026-12-11')).days, ['2026-12-08', '2026-12-11']);
  assert.deepEqual(rowShow(row({ id: 't', do_date: '2026-12-08' })).days, ['2026-12-08', '2026-12-08']);
  // The band (FIX 4): a 하위 일정 on today opens its task's folder.
  assert.equal(todayEventBand([top, ev({ id: 's2', parent_id: 'p', folder_id: null, do_date: T })], T)[0]?.folderId, 'f-work');
  // Any day of the span has the band (FIX 6), not only today.
  assert.deepEqual(todayEventBand([ev({ id: 'trip', do_date: '2026-12-08' }, '2026-12-11')], '2026-12-11').map(b => b.tail), ['4/4일째']);
});

test('3차 FIX 6: the calendar shows a 여러 날 일정 every day of its span and never counts it as 남은 일', async () => {
  const { calendarIndex, openTodayCount } = await import('../compute/workspace');
  const { dayMark } = await import('../compute/calendar-v12');
  const { yearMonths } = await import('../compute/calendar-year');
  const trip = ev({ id: 'trip', folder_id: 'f-trip', do_date: '2026-12-08' }, '2026-12-11');
  const { eventsOn } = await import('../compute/event-day');
  const index = calendarIndex([trip], '2026-12-08', 'f-trip');
  assert.equal(calendarIndex([trip], '2026-12-08', 'f-trip', false).days.size, 0, '4차: V12 asks for 할 일 only');
  assert.deepEqual([...eventsOn([trip], '2026-12-01', '2026-12-31', 'f-trip').keys()], ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']);
  assert.equal(eventsOn([trip], '2026-12-01', '2026-12-31', 'f-other').size, 0);
  assert.equal(openTodayCount(index, '2026-12-08'), 0, 'not 남은 일 on its first day');
  const mark = dayMark([{ status: 'open', late: false, event: true }], false);
  assert.deepEqual([mark.kind, mark.event], [null, true]);
  const dec = yearMonths('2026', [trip], 'f-trip', '2026-12-08')[11];
  assert.equal(dec.open, 0);
  assert.deepEqual(dec.days.slice(7, 11), ['event', 'event', 'event', 'event']);
});

test('3차 source: [언제] for an 일정 has no 마감; folder circle, 더보기 count, rollback guard', () => {
  const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
  const when = src('../../../../components/flow/task-unit/line/WhenSheet.tsx');
  // 기준 날 합치기 (Codex 14143f4d P2-3): a moved 기준 날 has no 마감 either.
  assert.match(when, /due=\{ev \|\| (?:baseDay \|\| )?!dueAllowed\(task\) \? undefined : \{/);
  assert.match(when, /kind=\{\s*baseDay\s*\?\s*'기준 날'\s*:\s*ev\s*\?\s*sub\s*\?\s*'하위 일정'\s*:\s*'일정'\s*:/);
  const folder = src('../../../../components/flow/task-unit/folders/FolderV2Detail.tsx');
  assert.match(folder, /data-no-check=\{rowShow\(task\)\.check \? undefined : ''\}/);
  assert.match(folder, /all\.push\(c\.id\); if \(c\.status !== 'done'\) walk\(c\.id\);/);
  const rb = src('../../../../supabase/rollback/20261210100000_flowme_tu_event_row_v1.sql');
  assert.match(rb, /\('tu_event_valid_v1\(jsonb\)',null,'[0-9a-f]{32}'\)/);
  assert.match(rb, /calls a function this rollback drops/);
});

// Codex 4차 FIX 2–4 (재현 셋): one rule for the 일정 of a day (eventsOn); the band, list, head, month and year cells read it.
test('4차 FIX 3 재현: 12/13~16 일정 with a 하위 줄 is in the 12/16 band (not in that list); on 12/13 the list keeps it', async () => {
  const { eventsOn } = await import('../compute/event-day');
  const fair = ev({ id: 'fair', do_date: '2026-12-13', sort_key: 'a' }, '2026-12-16'), kid = row({ id: 'k', parent_id: 'fair', do_unit: 'none', do_date: null });
  const tasks = [fair, kid];
  assert.deepEqual(eventsOn(tasks, '2026-12-16').get('2026-12-16')?.map(t => t.id), ['fair']);
  const block = (date: string, lines: TuTask[]) => ({ date, unit: 'day', unfiled: lines.map((task, i) => ({ task, depth: i ? 1 : 0 })), folders: [] }) as unknown as TuDayBlock;
  assert.deepEqual(dayEventBand(tasks, block('2026-12-16', [])).map(b => [b.id, b.tail]), [['fair', '4/4일째']]);
  assert.deepEqual(dayEventBand(tasks, block('2026-12-13', [fair, kid])), [], 'drawn with its 하위 줄 on its first day');
});

test('4차 FIX 3 재현: a 12/20 하위 일정 (its task on 12/9) shows once — in the band, and the 하위 rows leave it out', () => {
  const p = row({ id: 'p', do_date: '2026-12-09' }), e = ev({ id: 'e', parent_id: 'p', do_date: '2026-12-20' });
  const band = dayEventBand([p, e], { date: '2026-12-20', unit: 'day', unfiled: [], folders: [] } as unknown as TuDayBlock);
  assert.deepEqual(band.map(b => b.id), ['e']);
  const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
  assert.match(src('../../../../components/flow/task-unit/today/DayBlock.tsx'), /folderId=\{scope\} hide=\{bandIds\}/);
  assert.match(src('../../../../components/flow/task-unit/today/SubDayRows.tsx'), /&& !hide\?\.has\(s\.task\.id\)\);/);
  // The list drops a band 일정 at any depth (it has no 하위 줄 drawn there).
  const line = (task: TuTask, depth: number) => ({ task, depth }) as unknown as TuTaskLine;
  const shown = todayBlockWithEvents({ date: '2026-12-20', unit: 'day', unfiled: [line(p, 0), line(e, 1)], folders: [] } as unknown as TuDayBlock, new Set(['e']));
  assert.deepEqual(shown.unfiled.map(l => l.task.id), ['p']);
});

test('4차 FIX 4 재현: 12/31~1/2 shows in the 2027 year cells on 1/1 and 1/2, and is no count there', async () => {
  const { yearMonths } = await import('../compute/calendar-year');
  const ny = ev({ id: 'ny', do_date: '2026-12-31' }, '2027-01-02');
  const jan = yearMonths('2027', [ny], null, '2026-12-09')[0];
  assert.deepEqual(jan.days.slice(0, 3), ['event', 'event', null]);
  assert.equal(jan.open, 0);
  assert.equal(yearMonths('2026', [ny], null, '2026-12-09')[11].days[30], 'event');
});

test('4차 FIX 2 (source): the day head counts 할 일 only and says 일정 N개 for a day of 일정 alone; cells read eventsOn', () => {
  const cal = readFileSync(new URL('../../../../components/flow/task-unit/calendar/CalendarV12.tsx', import.meta.url), 'utf8');
  assert.match(cal, /filter\(line => !line\.depth && rowShow\(line\.task\)\.counts\)/);
  assert.match(cal, /!roots\.length && !daySubTasks\.length && dayEvents \? '일정 ' \+ dayEvents \+ '개'/);
  assert.match(cal, /eventsOn\(tasks, grid\[0\], grid\[grid\.length - 1\], scope\)/);
  // G-02 (4차 FIX 5): the 지우기 sheet and its keep command load on first use.
  const actions = readFileSync(new URL('../../../../components/flow/task-unit/actions/TaskActions.tsx', import.meta.url), 'utf8');
  assert.match(actions, /import\('\.\/EventDeleteSheet'\)/);
  assert.doesNotMatch(actions, /deleteKeepingEvents[,}]/);
});

// Codex 5차 FIX 1 (재현): a 12/8~11 일정 in its own folder showed only on 12/8 in the PC folder's right calendar
// (folder-screen monthGrid) and in the shared index (MonthCalendar). Both read eventsOn now: every day of the span.
test('5차 FIX 1 재현: the folder month calendar and the shared index put a 12/8~11 일정 on each of its days', async () => {
  const { monthGrid } = await import('../compute/folder-screen');
  const { calendarIndex } = await import('../compute/workspace');
  const trip = ev({ id: 'trip', folder_id: 'f-trip', do_date: '2026-12-08' }, '2026-12-11');
  const cells = monthGrid('2026-12', [trip]).filter(c => c.tasks.some(t => t.id === 'trip')).map(c => c.date);
  assert.deepEqual(cells, ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']);
  const index = calendarIndex([trip], '2026-12-08', 'f-trip');
  assert.deepEqual([...index.days.keys()].sort(), ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']);
  assert.equal(calendarIndex([trip], '2026-12-08', 'f-other').days.size, 0);
  assert.equal(calendarIndex([trip], '2026-12-08', 'f-trip', false).days.size, 0, 'V12 reads eventsOn itself');
});

// Codex 5차 FIX 2 (재현): 2 chosen with 2 일정 under them, [지우기] pressed, the 창 still loading; a third task with 1 일정
// joins the selection. The 창 showed '3개 지우기' with '일정 2개'. The press's selection is frozen, and the 창 does not open.
test('5차 FIX 2 재현: the 지우기 창 reads the selection frozen at the press, and skips opening once it changed', async () => {
  const { freezeDeleteAsk, sameSelection } = await import('../actions/delete-ask');
  const a = row({ id: 'a' }), b = row({ id: 'b' }), c = row({ id: 'c' });
  const tasks = [a, b, c, ev({ id: 'ea', parent_id: 'a' }), ev({ id: 'eb', parent_id: 'b' }), ev({ id: 'ec', parent_id: 'c' })];
  const ask = freezeDeleteAsk(tasks, ['a', 'b']);
  assert.deepEqual(ask, { ids: ['a', 'b'], events: 2 });
  assert.equal(sameSelection(ask, ['a', 'b', 'c']), false, 'changed while loading: not opened');
  assert.equal(sameSelection(ask, ['a', 'b']), true);
  const bar = readFileSync(new URL('../../../../components/flow/task-unit/actions/SelectBarV2.tsx', import.meta.url), 'utf8');
  assert.match(bar, /if \(sameSelection\(ask, liveNow\.current\(\)\)\) setEventAsk\(ask\)/);
  assert.match(bar, /count=\{eventAsk\.ids\.length\} events=\{eventAsk\.events\}/);
  assert.match(bar, /deleteKeepingEvents\(store, ask\.ids\)/);
  assert.match(bar, /deleteChosenOps\(store, ask\.ids\)/);
});

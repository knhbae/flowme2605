/**
 * 오늘 화면 정리 2 — D3 오늘 목록 규칙 (TODAY2-PLAN-v3 §2, mockup style-mockup/today2-v3.html s2·s3 scenes): a period task with a
 * time block today is on today's list once and leaves the folded count; a subtask shows once, under the task above it; the
 * timetable names a subtask by its own name with '하위 · 위 할 일'; '올해 안에 N' joins the folded row.
 * Pure rules plus react-dom/server renders, like month-boundary-1201.test.ts.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { blockKey, blockPeriodTail, buildTaskBlocks, pastBlockTail, periodTail, placedTodayIds } from '../../../../lib/flow/task-unit/compute/today-window';
import { ownDatedOn, ownDatedTimedOn, subRowWhenLabel, subtaskTail } from '../../../../lib/flow/task-unit/compute/subtask-date';
import { timetableDay } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { getBlock, rootCount } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { splitSiblingPlace } from '../line/split-merge';
import type { RenderBlock } from './DayBlock';

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy({}, { get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key) });
req.extensions['.css'] = (m) => { m.exports = cssNames; };
(globalThis as { React?: typeof React }).React = React;
const { V4Days } = req('./V4Days') as typeof import('./V4Days');
const { SubDayRows } = req('./SubDayRows') as typeof import('./SubDayRows');
const { DayBlock } = req('./DayBlock') as typeof import('./DayBlock');
const { PreviewContext } = req('./preview-context') as typeof import('./preview-context');

const TODAY = '2026-12-04', WEEK = '2026-11-30', MONTH = '2026-12-01', YEAR = '2026-01-01';

function task(id: string, title: string, over: Partial<TuTask> = {}): TuTask {
  return { id, parent_id: null, folder_id: 'f-work', title, sort_key: 'a' + id, groups: {}, ext: {}, delete_batch: null, do_unit: 'day',
    do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null, wait_since: null, first_date: null,
    postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, seq: 2,
    created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null, ...over } as TuTask;
}
function block(id: string, target: string, day: string, start: number, minutes = 60, over: Partial<TuTimeBlock> = {}): TuTimeBlock {
  return { id, target_type: 'task', target_id: target, day, start_min: start, minutes, at_ms: 0, device_id: 'd', seq: 1,
    created_at: day + 'T00:00:00Z', updated_at: day + 'T00:00:00Z', deleted_at: null, ...over };
}
const folders: TuFolder[] = [{ id: 'f-work', parent_id: null, title: '회사', sort_key: 'a', groups: {}, ext: {}, delete_batch: null, color: 'indigo',
  icon: 'folder', end_date: null, pinned: false, closed_on: null, source: null, seq: 1, created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z', deleted_at: null } as TuFolder];

// s2: '발표 자료 다듬기' (이번 주 안에) has a 15:00–16:30 block today; '주간 회의록' (이번 주 안에) has none.
const slides = task('slides', '발표 자료 다듬기', { do_unit: 'week', do_date: WEEK });
const minutes = task('minutes', '주간 회의록', { do_unit: 'week', do_date: WEEK });
const goal = task('goal', '올해 목표 점검', { do_unit: 'year', do_date: YEAR });
const slidesBlock = block('b-slides', 'slides', TODAY, 900, 90);
const blocksNow = [slidesBlock, block('b-old', 'minutes', '2026-12-03', 900), block('b-older', 'minutes', '2026-12-02', 600)];

test('완료 기준 (가-1): 오늘 칸이 있는 이번 주 안에 일은 오늘 목록에 한 번 올라오고 접힌 줄 수에서 빠진다', () => {
  const tasks = [slides, minutes, goal];
  const placed = placedTodayIds(tasks, blocksNow, TODAY);
  assert.deepEqual([...placed], ['slides'], "only a task whose block is today (minutes' blocks are earlier days)");
  const blocks = buildTaskBlocks(tasks, folders, TODAY, placed);
  const todayIds = getBlock(blocks, 'day', TODAY).folders.flatMap(g => g.lines).map(l => l.task.id);
  assert.deepEqual(todayIds, ['slides'], 'on today once');
  assert.equal(rootCount(getBlock(blocks, 'week', WEEK)), 1, 'the week block (folded row) no longer counts it');
  assert.equal(blocks.get(blockKey('week', WEEK))!.folders[0].lines[0].task.id, 'minutes');
  assert.equal(getBlock(blocks, 'day', TODAY).folders[0].lines[0].task.do_unit, 'week', 'its own unit and date stay (no DB change)');
  // Next day: back in its period.
  const tomorrow = '2026-12-05';
  const next = placedTodayIds(tasks, blocksNow, tomorrow);
  assert.equal(next.size, 0);
  assert.equal(rootCount(getBlock(buildTaskBlocks(tasks, folders, tomorrow, next), 'week', WEEK)), 2, 'the next day it is counted again');
  // No preview set: exactly as before.
  assert.equal(rootCount(getBlock(buildTaskBlocks(tasks, folders, TODAY), 'week', WEEK)), 2);
});

test('placedTodayIds: 이번 달·올해 안에도, 끝낸 일은 오늘 끝낸 것만, 하위·지운 칸·다른 기간·하는 중은 아님', () => {
  const month = task('month', '12월 정산', { do_unit: 'month', do_date: MONTH });
  const year = task('year', '여권 갱신', { do_unit: 'year', do_date: YEAR });
  const doneToday = task('doneToday', '자료 출력', { do_unit: 'week', do_date: WEEK, status: 'done', percent: 100, done_on: TODAY });
  const doneBefore = task('doneBefore', '견적 비교', { do_unit: 'week', do_date: WEEK, status: 'done', percent: 100, done_on: '2026-12-03' });
  const sub = task('sub', '표 그리기', { do_unit: 'week', do_date: WEEK, parent_id: 'slides' });
  const deletedBlock = task('deletedBlock', '삭제된 칸', { do_unit: 'week', do_date: WEEK });
  const nextWeek = task('nextWeek', '다음 주 일', { do_unit: 'week', do_date: '2026-12-07' });
  const undated = task('undated', '날짜 없는 일', { do_unit: 'none', do_date: null });
  const ongoing = task('ongoing', '하는 중 일', { do_unit: 'week', do_date: WEEK, ext: { ongoing: { mode: 'active', started_on: '2026-12-01', active_since: '2026-12-01' } } });
  const rows = [month, year, doneToday, doneBefore, sub, deletedBlock, nextWeek, undated, ongoing];
  const blocks = rows.map(r => block('b-' + r.id, r.id, TODAY, 600, 30, r.id === 'deletedBlock' ? { deleted_at: '2026-12-04T01:00:00Z' } : {}));
  const ids = placedTodayIds(rows, blocks, TODAY);
  for (const id of ['month', 'year', 'doneToday']) assert.ok(ids.has(id), id);
  for (const id of ['doneBefore', 'sub', 'deletedBlock', 'nextWeek', 'undated', 'ongoing']) assert.ok(!ids.has(id), id);
});

test("완료 기준 (가-2): 목록에서 끝내면 칸도 끝냄 — 시간표 칸은 할 일의 끝냄을 따르고, 오늘 끝낸 일은 오늘 목록에 남는다", () => {
  const done = { ...slides, status: 'done' as const, percent: 100, done_on: TODAY };
  const day = timetableDay({ tasks: [done], repeats: [], occurrences: [], paused: new Set(), day: TODAY, today: TODAY, timeBlocks: [slidesBlock] });
  const item = day.timed.find(t => t.key === 'blk|b-slides');
  assert.ok(item && item.done, 'the block shows 끝냄');
  assert.ok(placedTodayIds([done], [slidesBlock], TODAY).has('slides'), 'stays in today (끝냄 취소 in reach)');
  const open = timetableDay({ tasks: [slides], repeats: [], occurrences: [], paused: new Set(), day: TODAY, today: TODAY, timeBlocks: [slidesBlock] });
  const o = open.timed.find(t => t.key === 'blk|b-slides');
  assert.ok(o && o.kind === 'task' && !o.done && o.periodLabel === '이번 주 안에', "s3tt: '15:00–16:30 · 이번 주 안에'");
});

test("꼬리 말: '이번 주 안에' · '12월 안에' · '올해 안에', 펼친 기간 줄의 '어제 15:00 칸'", () => {
  assert.equal(periodTail('week', TODAY), '이번 주 안에');
  assert.equal(periodTail('month', TODAY), '12월 안에');
  assert.equal(periodTail('year', TODAY), '올해 안에');
  assert.equal(periodTail('day', TODAY), null);
  assert.equal(pastBlockTail(minutes, blocksNow, TODAY), '어제 15:00 칸', 'the latest earlier block');
  assert.equal(pastBlockTail(minutes, [blocksNow[2]], TODAY), '12/2 10:00 칸');
  assert.equal(pastBlockTail(minutes, [block('x', 'minutes', '2026-11-27', 600)], TODAY), null, 'a block before its period is not its record');
  assert.equal(pastBlockTail(slides, blocksNow, TODAY), null, "today's own block is not a past one");
  assert.equal(blockPeriodTail(slides, TODAY, TODAY), '이번 주 안에');
  assert.equal(blockPeriodTail(slides, '2026-12-06', TODAY), '이번 주 안에', 'a later day of the same week');
  assert.equal(blockPeriodTail({ ...slides, do_date: '2026-12-07' }, '2026-12-08', TODAY), null, 'next week is not 이번 주');
  assert.equal(blockPeriodTail(task('d', '하루 일'), TODAY, TODAY), null);
});

// s3: '이사 준비' with a subtask '관리실에 전화하기' that has its own time today 14:00.
const move = task('move', '이사 준비', { do_unit: 'week', do_date: WEEK, folder_id: 'f-work' });
const call = task('call', '관리실에 전화하기', { parent_id: 'move', do_unit: 'day', do_date: TODAY, do_time: '14:00:00' });

test('완료 기준 (나-1): 같은 날 하위는 위 할 일 아래 한 번만 — 위 할 일이 오늘 목록에 있으면 따로 줄이 없다', () => {
  const tasks = [move, call];
  assert.deepEqual(ownDatedOn(tasks, 'day', TODAY).map(s => s.task.id), ['call'], 'the parent is in its week: the subtask is its own row today');
  assert.deepEqual(ownDatedOn(tasks, 'day', TODAY, new Set(['move'])), [], 'the parent placed on today: only under it');
  const store = fakeStore(tasks);
  assert.equal(renderToStaticMarkup(React.createElement(SubDayRows, { store, unit: 'day', date: TODAY, today: TODAY, shownParents: new Set(['move']) })), '');
  const html = renderToStaticMarkup(React.createElement(SubDayRows, { store, unit: 'day', date: TODAY, today: TODAY, openDetail: () => {} }));
  assert.match(html, />관리실에 전화하기<\/span>/);
  assert.match(html.replace(/<[^>]+>/g, ''), /↳ 이사 준비 ›14:00/, "Rule A: '↳ 이사 준비 ›' then its time in the [언제] 알약 (핵심 줄 A)");
  // 12/4 live feedback: '하위 · 이사 준비 ›' is its own button that opens the task above; the name opens the subtask.
  const opened: string[] = [];
  // Run the component once with hook stubs (as flow-hub-ui.test) so the click handlers can be called directly.
  const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown } })
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prevH = internals?.H;
  if (internals) internals.H = {
    useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
    useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
  };
  let el: React.ReactElement;
  try { el = SubDayRows({ store, unit: 'day', date: TODAY, today: TODAY, openDetail: (id: string) => { opened.push(id); } }) as React.ReactElement; }
  finally { if (internals) internals.H = prevH; }
  const find = (n: unknown, pred: (p: Record<string, unknown>) => boolean): Record<string, unknown> | null => {
    if (!n || typeof n !== 'object') return null;
    if (Array.isArray(n)) { for (const c of n) { const r = find(c, pred); if (r) return r; } return null; }
    const p = (n as { props?: Record<string, unknown> }).props;
    if (!p) return null;
    if (pred(p)) return p;
    return find(p.children, pred);
  };
  (find(el, p => p['data-v4-subday-parent'] === 'move')?.onClick as () => void)();
  (find(el, p => typeof p.className === 'string' && /subMain/.test(p.className as string))?.onClick as () => void)();
  assert.deepEqual(opened, ['move', 'call']);
});

test('12/9 P0-2 (next17 핵심 줄 A): 다른 날 하위 줄의 시각은 줄 끝 [언제] 알약 — 줄의 일부이고, 누르면 그 할 일의 언제 창; ↳ 위는 그대로 위를 연다', () => {
  const store = fakeStore([move, call]);
  const html = renderToStaticMarkup(React.createElement(SubDayRows, { store, unit: 'day', date: TODAY, today: TODAY, openDetail: () => {} }));
  // The time is in the row's [언제] end, which write-anywhere counts as the row (no gap there: not the new-line picker).
  assert.match(html, /data-v4-subday-parent="move"[^]*?<span[^>]*data-row-when=""[^]*?>14:00</, 'the time sits in the row end');
  assert.ok(readFileSync(join(__dirname, 'write-anywhere.tsx'), 'utf8').includes("'[data-v4-time-above], [data-row-when], ' + REPEAT_ROW_PARTS"),
    'write-anywhere reads [data-row-when] as the row');
  const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown } })
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const find = (n: unknown, pred: (p: Record<string, unknown>) => boolean): Record<string, unknown> | null => {
    if (!n || typeof n !== 'object') return null;
    if (Array.isArray(n)) { for (const c of n) { const r = find(c, pred); if (r) return r; } return null; }
    const p = (n as { props?: Record<string, unknown> }).props;
    if (!p) return null;
    if (pred(p)) return p;
    return find(p.children, pred);
  };
  const opened: string[] = [], whens: string[] = [];
  const actions = { openMenu: () => {}, openWhen: (id: string, part?: string) => { whens.push(id + (part ? ':' + part : '')); } };
  const prevH = internals?.H;
  if (internals) internals.H = {
    useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
    // The TaskActions context (default null) gets `actions`; the preview context keeps its default.
    useContext: (ctx: { _currentValue?: unknown }) => (ctx._currentValue === null ? actions : ctx._currentValue),
  };
  let el: React.ReactElement;
  try { el = SubDayRows({ store, unit: 'day', date: TODAY, today: TODAY, openDetail: (id: string) => { opened.push('detail:' + id); } }) as React.ReactElement; }
  finally { if (internals) internals.H = prevH; }
  const when = find(el, p => typeof p.onOpen === 'function' && !!(p.view as { label?: string } | null)?.label?.includes('14:00'));
  assert.ok(when, 'the 14:00 pill can be pressed');
  (when!.onOpen as (part: undefined, from: null) => void)(undefined, null);
  (find(el, p => p['data-v4-subday-parent'] === 'move')?.onClick as () => void)();
  assert.deepEqual(whens, ['call'], "the time opens that subtask's 언제 window (its own day and time)");
  assert.deepEqual(opened, ['detail:move'], '↳ 위 still opens the task above; the time opens no 자세히');
});

test('중간 부모만 다른 날짜면 손자는 자기 날짜에 한 줄로 보인다', () => {
  const root = task('root', '윗일');
  const parent = task('parent', '중간 일', { parent_id: root.id, do_date: '2026-12-10' });
  const child = task('child', '손자', { parent_id: parent.id });
  const sibling = task('sibling', '같은 날 직계 하위', { parent_id: root.id });
  const tasks = [root, parent, child, sibling];
  const block = getBlock(buildTaskBlocks(tasks, folders), 'day', TODAY);
  const shownParents = new Set(block.folders.flatMap(g => g.lines.map(l => l.task.id)));
  assert.deepEqual([...shownParents], ['root', 'sibling']);
  for (const parents of [shownParents, undefined]) {
    const html = renderToStaticMarkup(React.createElement(SubDayRows, {
      store: fakeStore(tasks, []), unit: 'day', date: TODAY, today: TODAY, shownParents: parents,
    }));
    assert.deepEqual([...html.matchAll(/data-tu-line="([^"]+)"/g)].map(m => m[1]), ['child']);
    assert.match(html, /data-v4-subday-parent="parent"/);
  }
});

test("완료 기준 (나-2): 시간표 칸은 하위 이름 + 작은 '↳ 위 할 일' (폰·PC 같은 자료, 규칙 A)", () => {
  assert.equal(subtaskTail('이사 준비'), '↳ 이사 준비');
  assert.equal(subtaskTail('  '), '↳ 제목 없음');
  assert.deepEqual(ownDatedTimedOn([move, call], TODAY).map(b => [b.title, b.subLabel, b.folderId]), [['관리실에 전화하기', '↳ 이사 준비', 'f-work']]);
  const day = timetableDay({ tasks: [move, call], repeats: [], occurrences: [], paused: new Set(), day: TODAY, today: TODAY });
  const item = day.timed.find(t => t.key === 'call');
  assert.ok(item && item.kind === 'task' && item.title === '관리실에 전화하기' && item.subLabel === '↳ 이사 준비');
  // The phone block puts subLabel where the time goes (s3tt); the PC grid adds it after the time.
  const { MobileTimetable } = req('./MobileTimetable') as typeof import('./MobileTimetable');
  const hour = { duration: '1시간' };
  const tasks = [move, { ...call, own_values: hour }, task('solo', '시간 있는 일', { do_time: '10:00:00', own_values: hour })];
  const mobile = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store: fakeStore(tasks), tasks, repeats: [], occurrences: [], paused: new Set<string>(),
    today: TODAY, day: TODAY, nowMinutes: 600, setDay: () => {}, showLine: () => {},
  }));
  assert.match(mobile, /data-v4-tt-time=""[^>]*>↳ 이사 준비<\/small>/);
  assert.doesNotMatch(mobile, /data-v4-tt-time=""[^>]*>10:00<\/small>/);
  assert.match(mobile, /aria-label="관리실에 전화하기 · ↳ 이사 준비 14:00–15:00/);
  assert.match(mobile, /aria-label="시간 있는 일 10:00–11:00/);
  const pc = readFileSync(join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.ok(pc.includes('subLabel: s.subLabel') && pc.includes('item.subLabel,'));
});

test("완료 기준 (나-3): 다른 날로 옮긴 위 할 일 아래 하위는 자기 날짜 '12/4 14:00', 오늘 목록에선 '오늘 14:00'", () => {
  assert.equal(subRowWhenLabel(call, TODAY, true), '오늘 14:00');
  assert.equal(subRowWhenLabel(call, TODAY, false), '12/4 14:00', 's3next: under the moved task on 12/5');
  assert.equal(subRowWhenLabel({ ...call, do_date: '2026-12-05', do_time: '09:00:00' }, TODAY, true), '내일 09:00');
  assert.equal(subRowWhenLabel({ ...call, do_time: null }, TODAY, false), '12/4');
  assert.equal(subRowWhenLabel({ ...call, do_unit: 'week', do_date: WEEK, do_time: null }, TODAY, true), '이번 주');
  assert.equal(subRowWhenLabel({ ...call, do_unit: 'month', do_date: MONTH, do_time: null }, TODAY, false), '12월');
  assert.equal(subRowWhenLabel({ ...call, do_unit: 'none', do_date: null, do_time: null }, TODAY, true), null, 'follows the task above: nothing');
  assert.equal(subRowWhenLabel({ ...call, parent_id: null }, TODAY, true), null);
});

test("DayBlock: 오늘에 놓인 기간 일은 '이번 주 안에' 꼬리, 펼친 기간 줄은 '어제 15:00 칸', 다른 날 하위는 '하위 0/1 · 다른 날 1'로 접힘 (규칙 A)", () => {
  const moved = { ...move, do_unit: 'day' as const, do_date: '2026-12-05' };
  const tasks = [slides, minutes, moved, call];
  const store = fakeStore(tasks, blocksNow);
  const placed = placedTodayIds(tasks, blocksNow, TODAY);
  const blocks = buildTaskBlocks(tasks, folders, TODAY, placed);
  const dayBlock = (b: ReturnType<typeof getBlock>) => renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(DayBlock, { block: b, today: TODAY, store, showBlank: false, menu: noop, menuBlock: null, childOf: null, memoId: null, onMemoClose: noop,
      editing: noop, heldIds: new Set<string>(), conflicts: new Map(), showHeld: noop, choose: noop, moveGroup: noop })));
  const today = dayBlock(getBlock(blocks, 'day', TODAY));
  assert.match(today, /data-v4-period-tail="">이번 주 안에</);
  // SubDayRows is a lazy part (not rendered by react-dom/server here); its rows are checked above. DayBlock hands it the
  // tasks it lists, so a subtask of one of them is not listed twice.
  const src = readFileSync(join(__dirname, 'DayBlock.tsx'), 'utf8');
  assert.ok(src.includes('shownParents={shownParents}'));
  assert.deepEqual(ownDatedOn(tasks, 'day', TODAY, new Set(['slides'])).map(s => s.task.id), ['call'], 'the subtask whose task moved to 12/5 stays on today as its own row');
  const week = dayBlock(getBlock(blocks, 'week', WEEK));
  assert.match(week, /data-v4-past-block="">어제 15:00 칸</);
  assert.doesNotMatch(week, /발표 자료 다듬기/, 'the placed task is not in the week block');
  const dec5 = dayBlock(getBlock(blocks, 'day', '2026-12-05'));
  assert.match(dec5, /data-v4-other-day-subs="1">하위 0\/1 · 다른 날 1</);
  assert.doesNotMatch(dec5, /관리실에 전화하기/, 'other-day subtask is folded out of the parent block');
});

// V4Days reads the store from the rendered element's props (as in month-boundary-1201.test.ts).
const makeRender = (store = fakeStore([])): RenderBlock => (b, options = {}) => React.createElement('section', { 'data-test-block': (b.unit ?? 'day') + '/' + (b.date ?? ''), store } as Record<string, unknown>,
  options.v4?.head && !options.v4.hideHead ? React.createElement('h2', null, options.v4.head) : null,
  [...b.unfiled, ...b.folders.flatMap(g => g.lines)].filter(l => !l.depth).map(l => React.createElement('div', { key: l.task.id }, l.task.title)),
  // 머리 3단계 v2: today's period fold row sits in today's block (beforeDone).
  options.v4?.beforeDone ?? null);
function days(tasks: TuTask[], phone: boolean, placed?: ReadonlySet<string>, initialFoldOpen = false) {
  return renderToStaticMarkup(React.createElement(V4Days, {
    today: TODAY, start: TODAY, end: '2027-01-31', repeatEnd: '2026-12-31',
    blocks: buildTaskBlocks(tasks, folders, TODAY, placed), render: makeRender(),
    repeats: [], occurrences: [], paused: new Set<string>(), memoDays: new Set<string>(),
    remainingToday: 0, dayOptions: () => ({}), phone, initialFoldOpen,
  }));
}

test('next4 r1 FIX: a day holding only a 하위 할 일 with its own date gets its block (not an empty day)', () => {
  const render = (subDays?: ReadonlySet<string>) => renderToStaticMarkup(React.createElement(V4Days, {
    today: TODAY, start: TODAY, end: '2027-01-31', repeatEnd: '2026-12-31',
    blocks: buildTaskBlocks([slides], folders, TODAY), render: makeRender(),
    repeats: [], occurrences: [], paused: new Set<string>(), memoDays: new Set<string>(), subDays,
    remainingToday: 0, dayOptions: () => ({}), phone: true,
  }));
  assert.ok(!render().includes('data-test-block="day/2026-12-06"'), 'without it the day folds as empty');
  for (const phone of [true, false]) {
    const html = renderToStaticMarkup(React.createElement(V4Days, {
      today: TODAY, start: TODAY, end: '2027-01-31', repeatEnd: '2026-12-31',
      blocks: buildTaskBlocks([slides], folders, TODAY), render: makeRender(),
      repeats: [], occurrences: [], paused: new Set<string>(), memoDays: new Set<string>(), subDays: new Set(['day/2026-12-06']),
      remainingToday: 0, dayOptions: () => ({}), phone,
    }));
    assert.ok(html.includes('data-test-block="day/2026-12-06"'), (phone ? 'phone' : 'PC') + ': the day gets its block');
  }
});

test("완료 기준 (다): 접힌 줄에 '올해 안에 N' (N > 0일 때만), 펼치면 올해 묶음", () => {
  const tasks = [slides, minutes, goal];
  const placed = placedTodayIds(tasks, blocksNow, TODAY);
  const pc = days(tasks, false, placed);
  // 오늘 화면 정리 3 (12/5): the row says what it counts ('기간 할 일') and leaves out the zeros (이번 달 안에 0).
  // 머리 3단계 v2: no bold words; the numbers are lighter spans (phone and PC the same).
  assert.ok(pc.includes('기간 할 일 · 이번 주 안에 <span class="n">1</span> · 올해 안에 <span class="n">1</span>'), 'PC row: the placed one left the count');
  const phone = days(tasks, true, placed);
  assert.match(phone, /올해 안에 <span class="n">1<\/span>/);
  const open = days(tasks, true, placed, true);
  assert.ok(open.includes('data-test-block="year/2026-01-01"'), 'opened: the year block');
  assert.ok(open.includes('올해 목표 점검'));
  const without = days([slides, minutes], false, placed);
  assert.ok(!without.includes('올해 안에'), 'no year tasks: no year part');
  const yearOnly = days([goal], true);
  // 머리 3단계 v2: one period alone reads '올해 안에 · 1 ›' (a level-3 fold row).
  assert.match(yearOnly, /data-v4-fold-only="">올해 안에 · <span class="n">1<\/span><\/span>/, 'phone, year only: its own name and count');
  assert.match(yearOnly, /<span class="chev" aria-hidden="true">›<\/span>/);
});

test('쓰기: 오늘에 놓인 기간 일 뒤에 엔터로 쓴 줄은 그날 일 (접힌 줄로 사라지지 않음)', () => {
  const place = { do_unit: 'week' as const, do_date: WEEK, do_time: null, folder_id: 'f-work', parent_id: null, sort_key: 'a', due_date: null };
  const next = splitSiblingPlace(place, TODAY);
  assert.deepEqual([next.do_unit, next.do_date], ['day', TODAY]);
  assert.equal(splitSiblingPlace(place, null).do_unit, 'week', 'inside the week block it stays a week task');
});

test('연결: TuToday가 시간 칸을 읽어 placedToday를 오늘 목록과 남은 일 수에 쓴다', () => {
  const src = readFileSync(join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(src.includes('placedTodayIds(listed,timeBlocks,today)'));
  assert.ok(src.includes('buildTaskBlocks(display,folders,today,placedToday)'));
  assert.ok(src.includes('openTodayCount(calendar,today)+placedOpen'));
  assert.ok(src.includes("placedToday?.has(row.id) && group.do_date===today?{...group,do_date:row.do_date,do_unit:row.do_unit}"), 'editing keeps its real place');
});

function noop() {}
function fakeStore(tasks: TuTask[], blocks: TuTimeBlock[] = []): TuStore {
  const none = () => () => {};
  return { owner: 'd3', deviceId: 'dev1', readOnly: false, getTask: (id: string) => tasks.find(t => t.id === id), getTasks: () => tasks,
    getFolders: () => folders, getRepeats: () => [], getOccurrences: () => [], getTimeBlocks: () => blocks, getDayRecords: () => [], getDayMemos: () => [],
    getConflicts: () => [], getHeld: () => [], subscribe: none, subscribeTask: none, subscribeStatus: none, canUndoCommand: () => false,
    commitOps: async () => {}, setDone: async () => {}, undo: async () => {}, noteInput: () => {} } as unknown as TuStore;
}

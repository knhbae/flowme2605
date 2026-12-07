import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { ongoingMenuNote } from '../../../../lib/flow/task-unit/model/ongoing';
import type { RecordNote } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { RenderBlock } from './DayBlock';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { V4Days } = req('./V4Days') as typeof import('./V4Days');
const { OngoingSection, OngoingSheet, OngoingTrace, lastRecordText, rowsOf, subtaskText } = req('./OngoingSection') as typeof import('./OngoingSection');
const { LineMenuV4 } = req('./LineMenu') as typeof import('./LineMenu');
const { RecordSheet } = req('./record/RecordParts') as typeof import('./record/RecordParts');
const { planTaskRecordSheetCommands, sheetTaskView, taskView } = req('./record/record-model') as typeof import('./record/record-model');

const TODAY = '2026-12-02';
const task = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null, ...over,
});
const ongoing = (mode: 'active' | 'paused', started = '2026-11-02') => ({ ongoing: { mode, started_on: started, active_since: started } });
const record = (taskId: string, day: string, over: Partial<TuDayRecord> = {}): TuDayRecord => ({ task_id: taskId, day, percent: 45, moved_to: null,
  moved_unit: null, late_days: null, memo: null, do_time: null, done_subtask_ids: null, source: 'user', ext: {}, at_ms: 1, device_id: 'd',
  seq: 2, created_at: '', updated_at: '', deleted_at: null, ...over });

function makeStore(tasks: TuTask[], records: TuDayRecord[] = [], notes: RecordNote[] = []): TuStore {
  return { deviceId: 'device-1', readOnly: false, getFolders: () => [], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getDayRecords: (id: string) => records.filter(r => r.task_id === id), getRecordNotes: () => notes, getRepeats: () => [], getOccurrences: () => [],
    getDayMemos: () => [], getConflicts: () => [], subscribe: () => () => {} } as unknown as TuStore;
}
// V4Days reads the store from the rendered block's props, as TuToday's render passes it.
const makeRender = (store: TuStore): RenderBlock => (block, options = {}) => React.createElement('section', { 'data-test-block': (block.unit ?? 'day') + '/' + (block.date ?? ''), store } as Record<string, unknown>,
  options.v4?.head && !options.v4.hideHead ? React.createElement('h2', null, options.v4.head) : null,
  block.unfiled.filter(l => !l.depth).map(l => React.createElement('div', { key: l.task.id }, l.task.title)),
  // 오늘 화면 정리 3: 하는 중 sits inside today's block, above its done fold (DayBlock's v4.beforeDone).
  options.v4?.beforeDone ?? null);
function days(tasks: TuTask[], extra: Partial<React.ComponentProps<typeof V4Days>> = {}) {
  return renderToStaticMarkup(React.createElement(V4Days, { today: TODAY, start: TODAY, end: '2027-01-31', repeatEnd: '2026-12-30',
    blocks: buildTaskBlocks(tasks, [], TODAY), render: makeRender(makeStore(tasks)), repeats: [], occurrences: [], paused: new Set<string>(), memoDays: new Set<string>(),
    remainingToday: 0, dayOptions: () => ({}), phone: true, ...extra }));
}
const periodTasks = [task('w1', '주간 정리', { do_unit: 'week', do_date: '2026-11-30' }), task('m1', '연말 정산 서류', { do_unit: 'month', do_date: '2026-12-01' })];

test('today v5 (결정 12/1 안 A): 하는 중 is its own open section under today; the folded box holds 이번 주 안에 · 12월 안에', () => {
  const body = React.createElement('div', { 'data-test-ongoing-body': '' }, '도시 산책 에세이 읽기');
  const html = days(periodTasks, { ongoing: { count: 3, body } });
  const at = (s: string) => html.indexOf(s);
  assert.match(html, /data-v4-row="ongoing" data-v4-ongoing-group=""/);
  // 머리 3단계 v2 (12/5): a level-1 head '하는 중 3' (the number a lighter span); the period fold row (level 3) sits
  // under today's lines, above 하는 중.
  assert.match(html, /하는 중 <span>3<\/span>/);
  assert.match(html, /data-test-ongoing-body=""/, 'open, not folded');
  assert.ok(at('data-test-block="day/2026-12-02"') < at('data-v4-row="periods"') && at('data-v4-row="periods"') < at('data-v4-row="ongoing"'),
    'today, then the period fold row, then 하는 중');
  assert.doesNotMatch(html, /data-v4-fold-ongoing/);
  assert.match(html, /기간 할 일 · 이번 주 안에 <span>1<\/span> · 12월 안에 <span>1<\/span></);
  const periods = html.slice(at('data-v4-row="periods"'), html.indexOf('</button>', at('data-v4-row="periods"')));
  assert.doesNotMatch(periods, /하는 중/, 'the box no longer counts 하는 중');
  const open = days(periodTasks, { ongoing: { count: 3, body }, initialFoldOpen: true });
  const o = (s: string) => open.indexOf(s);
  assert.ok(o('이번 주 안에') >= 0 && o('12월 안에') > o('이번 주 안에'), '이번 주 안에, then 12월 안에');
  assert.ok(o('data-v4-row="periods"') < o('data-v4-subhead="ongoing"'), '하는 중 stays below the opened period rows');
});

test('하는 중 alone: its section shows and the period box is one quiet line; without it the list is as before', () => {
  const only = days([], { ongoing: { count: 2, body: null } });
  assert.match(only, /하는 중 <span>2<\/span>/);
  assert.match(only, /data-v4-empty-periods=""[^>]*>[^]*이번 주 안에 · 다음 주 안에/);
  const before = days(periodTasks);
  assert.equal(days(periodTasks, { ongoing: { count: 0, body: null } }), before);
  assert.doesNotMatch(before, /하는 중/);
});

test('하는 중 list (다음 묶음 D①): half circle, the lower line 오늘 45% · 마감, a long one its start; paused ones fold under 잠시 멈춘 일', () => {
  const a = task('a', '도시 산책 에세이 읽기', { do_unit: 'none', do_date: null, folder_id: 'f-read', due_date: '2026-12-05', percent: 45, ext: ongoing('active') });
  const b = task('b', '컴퓨터활용능력 1급 강의', { do_unit: 'none', do_date: null, ext: ongoing('active', '2026-11-01') });
  const c = task('c', '내년 인력 계획안', { do_unit: 'none', do_date: null, ext: ongoing('paused', '2026-11-10') });
  const store = makeStore([a, b, c], [record('a', TODAY), record('b', '2026-11-29')]);
  const folders = [{ id: 'f-read', title: '독서', deleted_at: null } as TuFolder];
  const html = renderToStaticMarkup(React.createElement(OngoingSection, { store, tasks: [a, b, c], folders, today: TODAY, writable: true }));
  assert.match(html, /aria-label="기록 남기기 · 도시 산책 에세이 읽기"/);
  assert.match(html, /data-v4-ongoing-meta="">11\/2 시작 · 오늘 45% · 마감 12\/5</);
  assert.match(html, /data-v4-ongoing-meta="">11\/1 시작 · 오늘 기록 없음</);
  assert.match(html, /독서/);
  assert.doesNotMatch(html, /data-v4-ongoing-logged=/, "'오늘 기록함' moved into the lower line");
  assert.match(html, /잠시 멈춘 일 1 ▾/);
  assert.doesNotMatch(html, /내년 인력 계획안/);
  assert.equal(lastRecordText(null, TODAY), '기록 없음');
  assert.equal(lastRecordText('2026-12-01', TODAY), '어제');
});

test('today trace: one line for a 하는 중 recorded today, none for the others', () => {
  const a = task('a', '도시 산책 에세이 읽기', { do_unit: 'none', do_date: null, percent: 45, ext: ongoing('active') });
  const b = task('b', '긴 보고서', { do_unit: 'none', do_date: null, ext: ongoing('active') });
  const note: RecordNote = { target_type: 'task', target_id: 'a', day: TODAY, fields: { note: '1장 도입부 읽기' }, version: 'v', device_id: 'd', at_ms: 1,
    seq: 3, created_at: '', updated_at: '', deleted_at: null };
  const store = makeStore([a, b], [record('a', TODAY), record('a', TODAY, { day: '2026-11-30' }), record('b', '2026-11-30')], [note]);
  const html = renderToStaticMarkup(React.createElement(OngoingTrace, { store, tasks: [a, b], folders: [], today: TODAY }));
  assert.equal((html.match(/data-v4-ongoing-trace-row=/g) ?? []).length, 1);
  assert.match(html, /오늘 기록 · 45% · 1장 도입부 읽기/);
  assert.equal(renderToStaticMarkup(React.createElement(OngoingTrace, { store: makeStore([b], [record('b', '2026-11-30')]), tasks: [b], folders: [], today: TODAY })), '');
});

test('record sheet: a 하는 중 still on 체크 saves a typed number (진행률); 여기까지 reads 오늘은 여기까지', () => {
  const t = task('t', '독서', { do_unit: 'none', do_date: null, ext: ongoing('active') });
  const plain = task('p', '장보기');
  assert.equal(taskView(t, [], TODAY).mode, 'check');
  const view = sheetTaskView(t, [], TODAY);
  assert.equal(view.mode, 'pct');
  assert.equal(sheetTaskView(plain, [], TODAY).mode, 'check');
  const opened = { amount: view.amount, base: t.seq, noteVersion: null };
  const save = planTaskRecordSheetCommands({ task: t, view, day: TODAY, recordBase: t.seq, opened, result: { amount: 45, done: false } });
  assert.equal(save.length, 1);
  assert.deepEqual(save[0].map(op => [op.kind, (op as { percent?: number }).percent, (op as { end?: string }).end]), [['record.put', 45, undefined]]);
  const part = planTaskRecordSheetCommands({ task: t, view, day: TODAY, recordBase: t.seq, opened, result: { amount: 45, done: true } });
  assert.deepEqual(part[0].map(op => op.kind), ['task.set', 'record.put']);
  assert.equal((part[0][1] as { end?: string }).end, 'partial');
  const props = { view, title: '독서', onSave: () => {}, onClose: () => {} };
  assert.match(renderToStaticMarkup(React.createElement(RecordSheet, { ...props, partLabel: '오늘은 여기까지' })), /data-record-part="">오늘은 여기까지</);
  assert.match(renderToStaticMarkup(React.createElement(RecordSheet, props)), /data-record-part="">여기까지 끝내기</);
});

test('하는 중 list: no record today reads 오늘 기록 없음 once', () => {
  const a = task('a', '새 책', { do_unit: 'none', do_date: null, ext: ongoing('active') });
  const html = renderToStaticMarkup(React.createElement(OngoingSection, { store: makeStore([a]), tasks: [a], folders: [], today: TODAY }));
  assert.match(html, /11\/2 시작 · 오늘 기록 없음</);
  assert.equal((html.match(/기록 없음/g) ?? []).length, 1);
});

test('save status: only 하는 중 changes waiting reads 하는 중 변경 N건 대기', () => {
  const { SaveBadge } = req('./SaveBadge') as typeof import('./SaveBadge');
  const statusStore = (status: object) => ({ subscribeStatus: () => () => {}, subscribe: () => () => {}, getStatus: () => status, getHeld: () => [],
    getOccurrences: () => [], getFolders: () => [], getTask: () => undefined }) as unknown as TuStore;
  const badge = (status: object) => renderToStaticMarkup(React.createElement(SaveBadge, { store: statusStore(status), open: false, setOpen: () => {} }));
  assert.match(badge({ state: 'saving', count: 1, ongoingWaiting: 1 }), /하는 중 변경 1건 대기/);
  assert.match(badge({ state: 'saving', count: 2, ongoingWaiting: 1 }), /저장 중<\/span> 2/);
  assert.doesNotMatch(badge({ state: 'saving', count: 2 }), /하는 중/);
});

test('… menu: 하는 중으로 only for an open top-level task not yet 하는 중; its note says the date and time stay (모델 v2)', () => {
  const t = task('t', '분기 실적 보고서 초안', { do_time: '10:00:00' });
  assert.equal(ongoingMenuNote(t, TODAY), '날짜·시각은 그대로 두고, 지나도 밀리지 않아요');
  assert.equal(ongoingMenuNote({ ...t, do_date: '2026-11-26', do_time: null }, TODAY), '날짜는 그대로 두고, 지나도 밀리지 않아요');
  assert.equal(ongoingMenuNote({ ...t, do_unit: 'none', do_date: null, do_time: null }, TODAY), '날짜 없이 이어 가고, 밀리지 않아요');
  assert.equal(ongoingMenuNote({ ...t, parent_id: 'p' }, TODAY), null);
  assert.equal(ongoingMenuNote({ ...t, status: 'done' }, TODAY), null);
  assert.equal(ongoingMenuNote({ ...t, ext: ongoing('active') }, TODAY), null);
  const props = { task: t, choose: () => {}, when: () => {}, close: () => {}, today: TODAY, nextWeek: '2026-12-07', dayLabel: '12월 2일' };
  assert.match(renderToStaticMarkup(React.createElement(LineMenuV4, { ...props, ongoing: ongoingMenuNote(t, TODAY) })), /data-v4-to-ongoing=""[^]*하는 중으로/);
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(LineMenuV4, { ...props, ongoing: null })), /하는 중으로/);
});
test('하는 중 row (모델 v2): its date first — 오늘 20:00, a past one grey 지난 계획 12/1 (never 밀림), none without a date', () => {
  const a = task('a', '책 읽기', { do_time: '20:00:00', ext: ongoing('active') });
  const b = task('b', '이사 짐 싸기', { do_date: '2026-12-01', ext: ongoing('active') });
  const c = task('c', '블로그 연재', { do_unit: 'none', do_date: null, ext: ongoing('active') });
  const html = renderToStaticMarkup(React.createElement(OngoingSection, { store: makeStore([a, b, c]), tasks: [a, b, c], folders: [], today: TODAY }));
  assert.ok(html.includes('data-v4-ongoing-when="">오늘 20:00</span> · 11/2 시작 · 오늘 기록 없음'));
  assert.ok(html.includes('data-v4-ongoing-when="past">지난 계획 12/1</span>'));
  assert.doesNotMatch(html, /밀림/);
  assert.equal((html.match(/data-v4-ongoing-when=/g) ?? []).length, 2);
});
test('하는 중 row: a start in the future (an older row) reads today', () => {
  const a = task('a', '자동차 보험 등록', { do_unit: 'none', do_date: null, ext: { ongoing: { mode: 'active', started_on: '2026-12-03', active_since: TODAY } } });
  const html = renderToStaticMarkup(React.createElement(OngoingSection, { store: makeStore([a]), tasks: [a], folders: [], today: TODAY }));
  // 다음 묶음 D①: a start shows only after two weeks; a future one counts from today, so none here.
  assert.match(html, /data-v4-ongoing-meta="">오늘 기록 없음</);
  assert.doesNotMatch(html, /12\/3/);
});

// Like DayBlock's v4 head: one button carrying the keyboard stop, its write target and the head click.
const navRender = (store: TuStore): RenderBlock => (block, options = {}) => React.createElement('section', { 'data-test-block': (block.unit ?? 'day') + '/' + (block.date ?? ''), store } as Record<string, unknown>,
  options.v4?.head && !options.v4.hideHead ? React.createElement('h2', null, React.createElement('button', { type: 'button', 'data-v4-nav-stop': options.v4.nav?.stop,
    'data-v4-nav-id': options.v4.nav?.id, 'data-v4-nav-target': options.v4.nav?.target, onClick: options.v4.onHead }, options.v4.head)) : null,
  block.unfiled.filter(l => !l.depth).map(l => React.createElement('div', { key: l.task.id }, l.task.title)),
  // 오늘 화면 정리 3: 하는 중 sits inside today's block, above its done fold (DayBlock's v4.beforeDone).
  options.v4?.beforeDone ?? null);
test('opened row: an empty month reads as a write slot "+ 11월 안에 쓰기" on the same head button (11/30, no month task); a month task shows the sub-head', () => {
  const day = '2026-11-30';
  const open = (tasks: TuTask[]) => renderToStaticMarkup(React.createElement(V4Days, { today: day, start: day, end: '2027-01-31', repeatEnd: '2026-12-28',
    blocks: buildTaskBlocks(tasks, [], day), render: navRender(makeStore(tasks)), repeats: [], occurrences: [], paused: new Set<string>(),
    memoDays: new Set<string>(), remainingToday: 0, dayOptions: () => ({}), phone: true, initialFoldOpen: true,
    ongoing: { count: 1, body: React.createElement('div', null, '자동차 보험 등록') } }));
  const headOf = (html: string, target: string) => {
    const at = html.indexOf('data-v4-nav-target="' + target + '"');
    assert.ok(at >= 0, 'a head button writes into ' + target);
    return html.slice(html.lastIndexOf('<button', at), html.indexOf('</button>', at));
  };
  const week = task('w', '자동차 보험료 알아보기', { do_unit: 'week', do_date: '2026-11-30' });
  const empty = open([week]);
  const monthHead = headOf(empty, 'month/2026-11-01');
  assert.match(monthHead, /data-v4-nav-stop="period"/, 'the same keyboard stop as any period head (Enter writes into it)');
  assert.match(monthHead, /data-v4-nav-id="period\/month\/2026-11-01"/);
  assert.match(monthHead, /data-v4-period-write="">\+ 11월 안에 쓰기</);
  assert.doesNotMatch(monthHead, /· 11월/, 'no range line on the slot');
  assert.match(headOf(empty, 'week/2026-11-30'), /이번 주 안에<\/span><span[^>]*>· /, 'a week with a task keeps its sub-head');
  assert.match(empty, /data-v4-subhead="ongoing"/);
  // The folded summary counts the same tasks: 이번 달 0 is left out of it.
  const folded = renderToStaticMarkup(React.createElement(V4Days, { today: day, start: day, end: '2027-01-31', repeatEnd: '2026-12-28',
    blocks: buildTaskBlocks([week], [], day), render: navRender(makeStore([week])), repeats: [], occurrences: [], paused: new Set<string>(),
    memoDays: new Set<string>(), remainingToday: 0, dayOptions: () => ({}), phone: true,
    ongoing: { count: 1, body: React.createElement('div', null, '자동차 보험 등록') } }));
  // today v5: 하는 중 left the box, so a lone week reads as it did without 하는 중. 머리 3단계 v2: '이번 주 안에 · 1 ›'.
  assert.match(folded, /data-v4-fold-only="">이번 주 안에 · <span>1<\/span><\/span>[^]*?›/);
  assert.doesNotMatch(folded, /월 안에 · /);

  const withMonth = open([week, task('m', '11월 정산', { do_unit: 'month', do_date: '2026-11-01' })]);
  const fullHead = headOf(withMonth, 'month/2026-11-01');
  assert.doesNotMatch(fullHead, /data-v4-period-write/);
  assert.match(fullHead, />11월 안에<\/span><span[^>]*>· 11월/);
});

// ── 12/1 밤: 하는 중 시트에서 자세히로, 하위 할 일 표시 ──

test('하는 중 sheet: 자세히 sits at the top (option) and beside the title (자세히 ›); without TaskActions it is not offered', () => {
  const a = task('a', '블로그 연재', { do_unit: 'none', do_date: null, ext: ongoing('active') });
  const store = makeStore([a]);
  const row = rowsOf(store, [a], [], TODAY)[0];
  const noop = () => {};
  const html = renderToStaticMarkup(React.createElement(OngoingSheet, { store, row, today: TODAY, writable: true, close: noop, record: noop, detail: noop }));
  // today2 D1 (TODAY2-PLAN-v2 §4): 자세히 leaves the head for a full-width '자세히 보기' row after the tiles.
  assert.ok(html.includes('data-v4-menu-kind="ongoing"') && html.includes('data-v4-detail=""') && html.includes('자세히 보기'));
  assert.ok(html.indexOf('data-v4-menu-group="tiles"') < html.indexOf('data-v4-menu-group="detail"'), '자세히 보기 sits after the tiles');
  const none = renderToStaticMarkup(React.createElement(OngoingSheet, { store, row, today: TODAY, writable: true, close: noop, record: noop }));
  assert.ok(!none.includes('data-v4-detail=""'));
  // The section wires it to the shared TaskDetail (closes the sheet, then openDetail).
  const src = require('node:fs').readFileSync(require('node:path').resolve(__dirname, 'OngoingSection.tsx'), 'utf8') as string;
  assert.ok(src.includes('actions.openDetail(open.task.id)'));
});

test('하는 중 row (다음 묶음 E②): subtasks fold under ⌄ with 하위 done/all · 다음 in the lower line; open, they are check rows; none without subtasks', () => {
  const a = task('a', '블로그 연재', { do_unit: 'none', do_date: null, ext: ongoing('active') });
  const kids = [task('k1', '자료 찾기', { parent_id: 'a', do_unit: 'none', do_date: null, status: 'done' }),
    task('k2', '초안', { parent_id: 'a', do_unit: 'none', do_date: null }), task('k3', '지운 것', { parent_id: 'a', deleted_at: '2026-11-30T00:00:00Z' })];
  assert.equal(subtaskText([a, ...kids], 'a'), '하위 1/2');
  assert.equal(subtaskText([a], 'a'), '');
  const folded = renderToStaticMarkup(React.createElement(OngoingSection, { store: makeStore([a, ...kids]), tasks: [a], folders: [], today: TODAY }));
  assert.ok(folded.includes('하위 1/2 · 다음: 초안') && !folded.includes('data-v4-ongoing-sub='));
  const html = renderToStaticMarkup(React.createElement(OngoingSection, { store: makeStore([a, ...kids]), tasks: [a], folders: [], today: TODAY, initialExpandedSubs: ['a'] }));
  assert.ok(html.includes('data-v4-ongoing-sub="k1"') && html.includes('data-v4-ongoing-sub="k2"') && !html.includes('data-v4-ongoing-sub="k3"'));
  assert.ok(!renderToStaticMarkup(React.createElement(OngoingSection, { store: makeStore([a]), tasks: [a], folders: [], today: TODAY })).includes('data-v4-ongoing-sub'));
  // 12/4 live feedback: an open subtask drags onto the timetable (data-tu-drag + ⋮⋮); a done one does not.
  assert.ok(html.includes('data-tu-drag="k2"'), 'open subtask drags');
  assert.ok(!html.includes('data-tu-drag="k1"'), 'done subtask does not drag');
});

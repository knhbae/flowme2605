// 오늘 화면 정리 3 (12/5, TODAY3-REVIEW-20261205.md ①~④ + 하위 한 번만): day heads, done fold under 하는 중, no empty rows,
// the folded period row's words, the grey chosen line, no '폴더 없음' on done rows, a later-dated subtask shown once.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ongoingLaterSummary, splitOngoingSubtasks } from '../../../../lib/flow/task-unit/compute/ongoing-subtasks';
import { FOLD_SUMMARY_HEAD, foldSummaryParts } from '../../../../lib/flow/task-unit/compute/today-v4';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { getBlock } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { RenderBlock } from './DayBlock';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { V4Days } = req('./V4Days') as typeof import('./V4Days');
const { DayBlock } = req('./DayBlock') as typeof import('./DayBlock');
const { OngoingSection } = req('./OngoingSection') as typeof import('./OngoingSection');
const { PreviewContext, loadV4Parts } = req('./preview-context') as typeof import('./preview-context');

const TODAY = '2026-12-05'; // a Saturday
const task = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null, ...over,
});
const store = (tasks: TuTask[]): TuStore => ({
  deviceId: 'device-1', readOnly: false, getFolders: () => [], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
  getDayRecords: () => [], getRecordNotes: () => [], getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [],
  subscribe: () => () => {}, peekUndo: () => null,
} as unknown as TuStore);
const render = (s: TuStore): RenderBlock => (block, options = {}) => React.createElement('section', { 'data-test-block': (block.unit ?? 'day') + '/' + (block.date ?? ''), store: s } as Record<string, unknown>,
  options.v4?.head && !options.v4.hideHead ? React.createElement('h2', null, options.v4.head) : null,
  block.unfiled.filter(l => !l.depth).map(l => React.createElement('div', { key: l.task.id }, l.task.title)),
  // 머리 3단계 v2: today's period fold row and 하는 중 sit in today's block (beforeDone).
  options.v4?.beforeDone ?? null);
function days(tasks: TuTask[], extra: Partial<React.ComponentProps<typeof V4Days>> = {}) {
  return renderToStaticMarkup(React.createElement(V4Days, { today: TODAY, start: TODAY, end: '2027-02-28', repeatEnd: '2027-01-02',
    blocks: buildTaskBlocks(tasks, [], TODAY), render: render(store(tasks)), repeats: [], occurrences: [], paused: new Set<string>(),
    memoDays: new Set<string>(), remainingToday: 0, dayOptions: () => ({}), phone: true, ...extra }));
}
const headOf = (html: string, date: string) => {
  const at = html.indexOf('data-test-block="day/' + date + '"');
  assert.ok(at >= 0, 'day ' + date);
  return html.slice(html.indexOf('<h2>', at), html.indexOf('</h2>', at) + 5).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
};

test('I3 오늘의 이번 주 안에는 일이 있는 주만 기본으로 펼치고 폴더는 일요일까지 이번 주로 표시한다', () => {
  const { buildFolderDateGroups, folderDateUnit } = req('../v14-view') as typeof import('../v14-view');
  const monday = '2026-11-30';
  const weekly = task('week', '항공권 고르기', { do_date: monday, do_unit: 'week' });
  const oneDay = task('day', '하루 일', { do_date: monday, do_unit: 'day' });
  const groups = (today: string) => buildFolderDateGroups([weekly, oneDay], [], [], today).groups;
  assert.equal(groups('2026-11-29')[0].key, '2-next-week');
  for (const day of ['2026-12-01', '2026-12-06']) {
    assert.deepEqual(groups(day).map(g => [g.key, g.items.map(r => r.date)]), [['0-late', [monday]], ['1-this-week', [monday]]]);
    const row = groups(day)[1].items[0];
    assert.equal(row.kind === 'task' && row.task.id, weekly.id);
  }
  assert.equal(groups('2026-12-07').length, 1);
  assert.equal(groups('2026-12-07')[0].key, '0-late');
  assert.equal(folderDateUnit(weekly, monday), 'week');
  for (const phone of [true, false]) {
    const loaded = days([weekly], { phone });
    assert.match(loaded, /aria-expanded="true" data-v4-fold-close=""/);
    assert.match(loaded, /항공권 고르기/);
    assert.doesNotMatch(days([oneDay], { phone }), /aria-expanded="true" data-v4-fold-close=""/);
  }
});

test('① 날짜 머리: "7일 (월)", 다른 달이면 "1월 2일 (토)" (폰·PC 같은 규칙)', () => {
  const tasks = [task('a', '책 B', { do_date: '2026-12-07' }), task('b', '신년 준비', { do_date: '2027-01-02' })];
  for (const phone of [true, false]) {
    const html = days(tasks, { phone, initialOpenBuckets: ['2027-01-01'] });
    // 머리 3단계 v2 (12/5): a date head has no count.
    assert.equal(headOf(html, '2026-12-07'), '7일 (월)');
    assert.equal(headOf(html, '2027-01-02'), '1월 2일 (토)');
  }
});

test('③ 빈 날 묶음과 빈 달은 숨기고 이번 주는 남은 일이 없어도 0을 표시한다', () => {
  const html = days([task('a', '책 B', { do_date: '2026-12-07' }), task('m', '연말 정산', { do_unit: 'month', do_date: '2026-12-01' }),
    task('w', '주간 정리', { do_unit: 'week', do_date: '2026-11-30', status: 'done', done_on: '2026-12-02' })]);
  assert.ok(!html.includes('비어 있음'));
  assert.ok(!/위에 \d+개/.test(html));
  assert.ok(!html.includes('data-v4-bucket="'), 'no empty month rows');
  assert.match(html, /data-v4-fold-only="">이번 주 안에 · <span>0<\/span><\/span>[^]*12월 안에 · <span>1<\/span>/);
  assert.doesNotMatch(html, /끝냄 <span>1/, '이번 주에 끝낸 일을 월 단위로 집계하지 않는다');
  assert.equal(FOLD_SUMMARY_HEAD, '기간 할 일');
  assert.deepEqual(foldSummaryParts({ week: 0, month: 1, year: 0, done: 1 }, '12월 안에'), [['12월 안에', 1], ['끝냄', 1]]);
  assert.deepEqual(foldSummaryParts({ week: 0, month: 0, year: 0, done: 0 }, '12월 안에'), [], 'nothing to count: the row is hidden');
  const pc = days([task('m', '연말 정산', { do_unit: 'month', do_date: '2026-12-01' }), task('w', '주간', { do_unit: 'week', do_date: '2026-11-30' })], { phone: false });
  // 머리 3단계 v2: PC reads the same words as the phone.
  assert.match(pc, /이번 주 안에 · <span>1<\/span>[\s\S]+다가오는 일[\s\S]+12월 안에 · <span>1<\/span>/);
});

test('② 끝낸 일은 하는 중 아래: today block renders v4.beforeDone between its lines and the done fold', async () => {
  await loadV4Parts();
  const tasks = [task('open', '남은 일'), task('done', '끝낸 일', { status: 'done', done_on: TODAY, percent: 100 })];
  const s = store(tasks), noop = () => {};
  const html = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true }, React.createElement(DayBlock, {
    block: getBlock(buildTaskBlocks(tasks, [], TODAY), 'day', TODAY), today: TODAY, store: s, menu: noop, menuBlock: null, childOf: null, memoId: null,
    onMemoClose: noop, editing: noop, heldIds: new Set<string>(), conflicts: new Map(), showHeld: noop, choose: noop, moveGroup: noop, showBlank: false,
    v4: { head: '오늘', headClass: '', onHead: noop, foldDone: true, hideDone: false, todayFoldDone: true, foldClass: '',
      beforeDone: React.createElement('section', { 'data-test-ongoing': '' }, '하는 중') },
  })));
  const og = html.indexOf('data-test-ongoing=""'), done = html.indexOf('data-v4-today-done=""'), line = html.indexOf('data-tu-line="open"');
  assert.ok(line >= 0 && og > line && done > og, '오늘 남은 일 → 하는 중 → 끝낸 일');
  assert.ok(html.includes('오늘 끝낸 일 1 펼치기'));
});

test('④ 선택 줄: data-v4-sel only while 자세히 is the right column; done rows have no 폴더 없음 tail', () => {
  const src = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(src.includes("sideView(sideAsk,actions.detail,tab==='today' && panel==='overdue')==='detail'"));
  assert.ok(src.includes("if(!selShown || !id || !area)return;"));
  const fold = fs.readFileSync(path.join(__dirname, 'TodayDoneFold.tsx'), 'utf8');
  assert.ok(!fold.includes("?? '폴더 없음'") && !fold.includes('|| hasAnyFolder'));
});

test('⑤ 하위는 한 화면에 한 번: a subtask with its own later day leaves 하는 중 for one summary line', () => {
  const parent = task('p', '책 읽기', { do_unit: 'none', do_date: null, ext: { ongoing: { mode: 'active', started_on: '2026-11-20', active_since: '2026-11-20' } } });
  const a = task('s1', '책 A', { parent_id: 'p', do_unit: 'none', do_date: null, status: 'done', done_on: '2026-12-01', sort_key: 'a' });
  const b = task('s2', '책 B', { parent_id: 'p', do_unit: 'day', do_date: '2026-12-07', sort_key: 'b' });
  const c = task('s3', '메모 정리', { parent_id: 'p', do_unit: 'day', do_date: TODAY, sort_key: 'c' });
  const split = splitOngoingSubtasks([a, b, c], TODAY);
  assert.deepEqual(split.here.map(t => t.id), ['s1', 's3'], 'no own date and today stay under the task above');
  assert.deepEqual(split.later.map(t => t.id), ['s2']);
  assert.equal(ongoingLaterSummary([a, b], [b]), '하위 1/2 · 다음 12/7 책 B');
  assert.equal(ongoingLaterSummary([a, { ...b, status: 'done' }], [{ ...b, status: 'done' }]), '하위 2/2', 'no open later one: no 다음');
  const tasks = [parent, a, b];
  // 다음 묶음 E②: 하위 open under ⌄ (one task at a time).
  const html = renderToStaticMarkup(React.createElement(OngoingSection, { store: store(tasks), tasks: [parent], folders: [], today: TODAY, limit: 3, initialExpandedSubs: ['p'] }));
  assert.ok(html.includes('data-v4-ongoing-sub="s1"'));
  assert.ok(!html.includes('data-v4-ongoing-sub="s2"'), '책 B shows on 7일 (월) only');
  assert.match(html, /data-v4-ongoing-sub-later="p"[^>]*>하위 1\/2 · 다음 12\/7 책 B</);
});

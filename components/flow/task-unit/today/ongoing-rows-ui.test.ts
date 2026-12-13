// 다음 묶음 D① · E (next-batch-v2.1): a 하는 중 row is one line — circle, title and the lower line open the record window; ⌄
// opens its 하위 (one task at a time, five then '하위 N개 더'); ⋯ is the menu. Past the first rows '1개 더 · 주간 회고'. A big
// task gets '일이 커졌어요 · 폴더로 옮기기 · 이대로 두기' in its open list only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { OngoingSection } = req('./OngoingSection') as typeof import('./OngoingSection');

const TODAY = '2026-12-07';
const task = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'none', do_date: null, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over });
const ongoing = (started = '2026-12-05') => ({ ongoing: { mode: 'active', started_on: started, active_since: started } });
const record = (task_id: string, day: string, percent: number) => ({ task_id, day, percent, amount: null, ext: {}, seq: 2, deleted_at: null }) as unknown as TuDayRecord;
const kidsOf = (parent: string, n: number, over: (i: number) => Partial<TuTask> = () => ({})) =>
  Array.from({ length: n }, (_, i) => task(parent + '-k' + i, ['자료 조사', '초안', '리허설', '다과', '좌석', '사진', '안내문', '정리'][i] ?? '하위 ' + i,
    { parent_id: parent, sort_key: parent + i, ...over(i) }));
function makeStore(tasks: TuTask[], records: TuDayRecord[] = []): TuStore {
  return { deviceId: 'd', readOnly: false, getFolders: () => [], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getDayRecords: (id: string) => records.filter(r => r.task_id === id), getRecordNotes: () => [], getRepeats: () => [], getOccurrences: () => [],
    getDayMemos: () => [], getConflicts: () => [], subscribe: () => () => {} } as unknown as TuStore;
}
const memory = (kept: string[] = []) => {
  const map = new Map(kept.map(id => ['tu-ongoing-big-kept:' + id, '1']));
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
};
const text = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');

test('D①: one line per task; circle, title and lower line open the record window; ⌄ and ⋯ apart; 하위 folded', () => {
  const p = task('p', '발표 자료 만들기', { ext: ongoing(), percent: 60 });
  const kids = kidsOf('p', 3, i => (i === 0 ? { status: 'done' } : {}));
  const book = task('r', '책 한 권 읽기', { ext: ongoing() });
  const html = renderToStaticMarkup(React.createElement(OngoingSection, { store: makeStore([p, ...kids, book], [record('p', TODAY, 60)]), tasks: [p, book], folders: [], today: TODAY }));
  const t = text(html);
  assert.ok(t.includes('|발표 자료 만들기|하위 1/3 · 다음: 초안 · 오늘 60%|'), t);
  assert.ok(t.includes('|책 한 권 읽기|오늘 기록 없음|'), t);
  assert.match(html, /aria-label="기록 남기기 · 발표 자료 만들기"/);
  assert.equal((html.match(/<\/svg><span[^>]*aria-hidden="true">기록<\/span><\/button>/g) ?? []).length, 2);
  assert.equal((html.match(/data-v4-ongoing-open=""/g) ?? []).length, 2, 'the title and lower line are one button that opens the window');
  assert.match(html, /aria-expanded="false"[^>]*data-v4-ongoing-fold="p"|data-v4-ongoing-fold="p"[^>]*aria-expanded="false"/);
  assert.doesNotMatch(html, /data-v4-ongoing-fold="r"/, 'no 하위: no ⌄ (its place stays empty)');
  assert.match(html, /data-v4-ongoing-menu="p"/);
  assert.match(html, /data-v4-ongoing-menu="r"/);
  assert.doesNotMatch(html, /data-v4-ongoing-sub=/, '하위 start folded');
  assert.doesNotMatch(html, /data-v4-ongoing-logged=|\+ 기록</, "'오늘 기록함' and '+ 기록' moved into the lower line");
});

test('E②: an open task shows five 하위 then 하위 N개 더, its small %, and only one task is open', () => {
  const a = task('a', '행사 준비', { ext: ongoing() });
  const b = task('b', '고객 인터뷰', { ext: ongoing() });
  const kids = [...kidsOf('a', 8, i => (i === 1 ? { percent: 40 } : {})), ...kidsOf('b', 2)];
  const html = renderToStaticMarkup(React.createElement(OngoingSection, { store: makeStore([a, b, ...kids]), tasks: [a, b], folders: [], today: TODAY,
    initialExpandedSubs: ['a', 'b'], storage: memory(), folderConvert: () => {} }));
  const t = text(html);
  assert.equal((html.match(/data-v4-ongoing-sub="a-k\d"/g) ?? []).length, 5);
  assert.doesNotMatch(html, /data-v4-ongoing-sub="b-k/, 'one open at a time');
  assert.ok(t.includes('|하위 3개 더|'), t);
  assert.ok(t.includes('|하위 0/8 · 오늘 기록 없음|'), 'open: no 다음: ' + t);
  assert.match(html, /data-v4-ongoing-sub-pct="">40%</, 'alone it reads 40%; after a time 화 19:00 · 40%');
  assert.match(html, /aria-expanded="true"[^>]*data-v4-ongoing-fold="a"|data-v4-ongoing-fold="a"[^>]*aria-expanded="true"/);
});

test('E③: a big task (하위 6개 이상) gets the nudge in its open list; not folded, not after 이대로 두기, not without 폴더로 옮기기', () => {
  const a = task('a', '이사 준비', { ext: ongoing() });
  const kids = kidsOf('a', 6);
  const props = { store: makeStore([a, ...kids]), tasks: [a], folders: [], today: TODAY };
  const open = renderToStaticMarkup(React.createElement(OngoingSection, { ...props, initialExpandedSubs: ['a'], storage: memory(), folderConvert: () => {} }));
  assert.ok(text(open).includes('|일이 커졌어요 · |폴더로 옮기기| · |이대로 두기|'), text(open));
  assert.match(open, /data-v4-ongoing-big="a"/);
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(OngoingSection, { ...props, storage: memory(), folderConvert: () => {} })), /일이 커졌어요/, 'folded: none');
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(OngoingSection, { ...props, initialExpandedSubs: ['a'], storage: memory(['a']), folderConvert: () => {} })),
    /일이 커졌어요/, '이대로 두기 asked once');
  const old = task('o', '블로그 연재', { ext: ongoing('2026-11-20') });
  const oldHtml = renderToStaticMarkup(React.createElement(OngoingSection, { store: makeStore([old, ...kidsOf('o', 2)]), tasks: [old], folders: [], today: TODAY,
    initialExpandedSubs: ['o'], storage: memory(), folderConvert: () => {} }));
  assert.match(oldHtml, /일이 커졌어요/, 'two weeks and more');
  assert.ok(text(oldHtml).includes('하위 0/2 · 11/20 시작 · 오늘 기록 없음'), text(oldHtml));
});

test('E①: past the first three rows one line by name', () => {
  const tasks = ['발표 자료 만들기', '고객 인터뷰', '행사 준비', '주간 회고'].map((t, i) => task('t' + i, t, { ext: ongoing() }));
  const html = renderToStaticMarkup(React.createElement(OngoingSection, { store: makeStore(tasks), tasks, folders: [], today: TODAY, limit: 3 }));
  assert.match(html, /data-v4-ongoing-more=""[^>]*>1개 더 · 주간 회고</);
  const five = [...tasks, task('t4', '책 읽기', { ext: ongoing() })];
  assert.match(renderToStaticMarkup(React.createElement(OngoingSection, { store: makeStore(five), tasks: five, folders: [], today: TODAY, limit: 3 })),
    />2개 더 · 주간 회고 외 1</);
});

test('오늘 목록은 다음 미완료 하위만 둘째 줄에 두고 예정 시각은 제목 오른쪽에 둔다', () => {
  const parent = task('show', '겨울 사진전 준비', { ext: ongoing(), do_unit: 'day', do_date: TODAY, do_time: '20:00' });
  const children = [task('done','예약', {parent_id:'show', status:'done'}), task('open','액자 색 고르기', {parent_id:'show'})];
  const html = renderToStaticMarkup(React.createElement(OngoingSection, {
    store: makeStore([parent, ...children]), tasks: [parent], folders: [], today: TODAY, todayList: true,
  }));
  assert.match(html, /겨울 사진전 준비[^]*다음은 액자 색 고르기[^]*data-v4-ongoing-time="">20:00<\/span>[^]*data-v4-ongoing-menu/);
  assert.doesNotMatch(html, /오늘 기록 없음|다음은 예약|하위 1\/2/);
});

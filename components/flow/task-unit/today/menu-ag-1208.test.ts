// 다음 묶음 ① A①·G⑥ (12/8, mockup subtask-ongoing-mockup/next-batch-v2.html): the ⋯ menu's first row under the tiles is
// '하위 할 일 추가 · 이 할 일 안에 작은 단계를 넣어요'; '아래에 할 일 추가 · 같은 단계에 새 줄이 생겨요' sits lower on the today
// screen and right under it on a folder row; '다음 할 일 넣기' is now '끝난 뒤 할 일 잇기' in a last '잇기' group (same sheet).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { LineMenuV4 } = req('./LineMenu') as typeof import('./LineMenu');

const TODAY = '2026-12-07';
const task = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: 'f', title: '발표 자료 만들기', sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
const store = (rows: TuTask[], readOnly = false) => ({ deviceId: 'device-1', readOnly, getFolders: () => [], getTasks: () => rows,
  getTask: (id: string) => rows.find(t => t.id === id), getDayRecords: () => [], getRecordNotes: () => [], getRepeats: () => [],
  getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [], getTimeBlocks: () => [], subscribe: () => () => {} }) as unknown as TuStore;
const noop = () => {};
const menu = (t: TuTask, over: Record<string, unknown> = {}) => renderToStaticMarkup(React.createElement(LineMenuV4, {
  task: t, store: store([t]), choose: noop, when: noop, close: noop, today: TODAY, nextWeek: '2026-12-14', dayLabel: '12월 7일 월요일',
  folderName: '이사 준비', ongoing: '날짜는 그대로 두고, 지나도 밀리지 않아요', ...over }));
/** Every menu row and group marker, in page order. */
const order = (html: string) => [...html.matchAll(/data-v4-menu-(group|row|tile)="([^"]+)"/g)].map(m => (m[1] === 'group' ? '#' : m[1] === 'tile' ? 'tile:' : '') + m[2]);
const rowText = (html: string, key: string) => {
  const at = html.indexOf('data-v4-menu-row="' + key + '"');
  return at < 0 ? '' : html.slice(html.indexOf('>', at) + 1, html.indexOf('</button>', at)).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
};

test('A① 오늘 화면 ⋯: 네 칸 → 하위 할 일 추가 → 옮기기 → 폴더 바꾸기 · 하는 중으로 · 아래에 할 일 추가 · 다른 할 일 아래로 → 잇기 → 지우기', () => {
  const html = menu(task('t'));
  const seen = order(html);
  const at = (k: string) => seen.indexOf(k);
  assert.ok(at('#tiles') < at('#lead') && at('#lead') < at('child') && at('child') < at('#date'), seen.join(' '));
  assert.deepEqual(seen.slice(at('#change') + 1, at('#change') + 5), ['folder-pick', 'ongoing', 'below', 'under']);
  assert.ok(at('#link') > at('#change') && at('next-task') === at('#link') + 1 && at('#danger') > at('next-task'), seen.join(' '));
  assert.equal(rowText(html, 'child'), '|하위 할 일 추가|이 할 일 안에 작은 단계를 넣어요|');
  assert.equal(rowText(html, 'ongoing'), '|하는 중으로 바꾸기|날짜는 두고 계속 진행해요|');
  assert.equal(rowText(html, 'below'), '|아래에 할 일 추가|같은 단계에 새 줄이 생겨요|');
  assert.equal(rowText(html, 'under'), '|다른 할 일 아래로|다른 할 일 안으로 옮겨요|');
  assert.match(html, /data-v4-menu-group="link"><div[^>]*>잇기<\/div>/);
  assert.equal(rowText(html, 'next-task'), '|→|끝난 뒤 할 일 잇기|이 일을 끝내면 이어서 할 일을 만들어요|');
  assert.match(html, /data-v4-menu-row="next-task" data-v4-menu-next=""/, 'the same sheet opens (openNextTask)');
  assert.ok(!html.includes('다음 할 일 넣기') && !html.includes('data-v4-menu-group="next"'), 'no row under 자세히 any more');
  // A task with no date keeps its own words (날짜 없이 이어 가고 …): '날짜는 두고' would not be true.
  assert.equal(rowText(menu(task('n', { do_unit: 'none', do_date: null }), { ongoing: '날짜 없이 이어 가고, 밀리지 않아요' }), 'ongoing'),
    '|하는 중으로 바꾸기|날짜 없이 이어 가고, 밀리지 않아요|');
});

test('G⑥ 폴더 줄 ⋯: 하위 할 일 추가 바로 아래 아래에 할 일 추가, 그다음 옮기기 · 폴더 바꾸기, 맨 아래 잇기', () => {
  const html = menu(task('t', { do_unit: 'none', do_date: null }), { inFolder: true });
  const seen = order(html);
  const at = (k: string) => seen.indexOf(k);
  assert.deepEqual(seen.slice(at('#lead'), at('#lead') + 3), ['#lead', 'child', 'below']);
  assert.ok(at('below') < at('#date') && at('#date') < at('#change') && seen[at('#change') + 1] === 'folder-pick', seen.join(' '));
  assert.equal(seen.filter(k => k === 'below').length, 1, 'once');
  assert.ok(at('#link') > at('#change') && at('#danger') > at('#link'));
});

test('잇기 · 하위 할 일 추가: only where they were (open top-level task, a writable store); a 하위 할 일 keeps its rows', () => {
  assert.doesNotMatch(menu(task('d', { status: 'done' })), /data-v4-menu-group="link"/);
  assert.doesNotMatch(menu(task('r'), { store: store([task('r')], true) }), /data-v4-menu-group="link"/);
  const sub = menu(task('s', { parent_id: 'p', do_unit: 'none', do_date: null }));
  assert.doesNotMatch(sub, /data-v4-menu-group="(lead|link)"/);
  const seen = order(sub);
  assert.deepEqual(seen.slice(seen.indexOf('#change') + 1, seen.indexOf('#danger')), ['under', 'detach', 'below']);
  assert.equal(rowText(sub, 'below'), '|아래에 할 일 추가|같은 단계에 새 줄이 생겨요|');
});

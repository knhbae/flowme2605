// next14e #a (Codex next14d 6a/6b): a PC timetable block's time is shown whole or not at all. At 150% an hour block linked to
// an earlier task cut 10:00 by 3–5px (title + 앞 일 연결 + time did not fit 58px); at 100% a 15-minute block (14px) cut 09:00
// by 2–4px. CSS only: the lines stack in a wrapping column (a line that does not fit leaves the block whole), a one-line block
// lower than its line hides the time, and at 150% the 앞 일 연결 line goes before the time.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { PcTimePanel } = req('./PcTimePanel') as typeof import('./PcTimePanel');

const TODAY = '2026-12-07';
const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null,
  ...over,
});
function panel(tasks: TuTask[], largeText: boolean) {
  const store = {
    deviceId: 'd', readOnly: false, getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getFolders: () => [{ id: 'f-home', title: '집', parent_id: null, deleted_at: null, sort_key: 'a', seq: 1 }],
    getDayRecords: () => [], getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [], getHeld: () => [],
    getSyncNotice: () => null, getStatus: () => ({ state: 'saved', count: 0 }), getHasUnsent: () => false, getDayMemoDrafts: () => [],
    subscribe: () => () => {}, subscribeTask: () => () => {}, subscribeStatus: () => () => {},
  } as unknown as TuStore;
  return renderToStaticMarkup(React.createElement(PcTimePanel, {
    store, tasks, repeats: [], occurrences: [], paused: new Set<string>(), today: TODAY,
    monthCalendar: React.createElement('div', null), nowMinutes: 600, initialPref: { view: 'day', folded: false }, largeText,
  })).replace(/<!-- -->/g, '');
}
const blockOf = (html: string, id: string) => {
  const at = html.lastIndexOf('<button', html.indexOf('data-v4-time-block="' + id + '"'));
  assert.ok(at >= 0, 'missing block ' + id);
  return html.slice(at, html.indexOf('</button>', at));
};
const heightOf = (block: string) => Number(/height:(\d+(?:\.\d+)?)px/.exec(block)?.[1]);
const css = fs.readFileSync(path.join(__dirname, 'PcTimePanel.module.css'), 'utf8').replace(/\r\n/g, '\n');

const tasks = [
  mkTask('t-prev', '냉장고 확인', { do_time: '08:00', own_values: { duration: '30분' } }),
  mkTask('t-15', '아주 긴 제목도 시각보다 자리를 내주는 15분 예약', { do_time: '09:00', own_values: { duration: '15분' } }),
  mkTask('t-60', '주간 장보기와 준비할 물건 세 가지 확인', { do_time: '10:00', folder_id: 'f-home', percent: 40, own_values: { duration: '1시간', after: 't-prev' } }),
];

test('15 minutes at 100%: one line lower than its line, so the time is in the one-line row the size rule hides', () => {
  const b15 = blockOf(panel(tasks, false), 't-15');
  // 14px block, 2px padding top and bottom: a 10px content box under a 16.25px line (13px × 1.25).
  assert.equal(heightOf(b15), 14);
  assert.ok(heightOf(b15) - 4 <= 16, 'matches @container (max-height: 16px)');
  assert.match(b15, /<span data-v4-fit=""><span><span>아주 긴 제목도 시각보다 자리를 내주는 15분 예약<\/span><\/span><span data-v4-time-first="">09:00/);
  assert.ok(css.includes('@container (max-height: 16px) {\n  .blockRow > .blockMeta {\n    display: none;\n  }\n}'));
  // A 30-minute block (28px, 24px content) keeps its time: one 16.25px line fits whole.
  assert.ok(28 - 4 > 16);
});

test('an hour linked to an earlier task: at 150% the 앞 일 연결 line (a direct child of the block) goes; at 100% it stays', () => {
  const big = blockOf(panel(tasks, true), 't-60');
  assert.equal(heightOf(big), 58);
  assert.ok(big.includes('data-v4-large-text="true"'));
  const tailAt = big.indexOf('<span data-v4-after-tail="prev"');
  const rowAt = big.indexOf('<span data-v4-fit=""');
  assert.ok(tailAt > 0 && tailAt < rowAt, 'the link has its own line between the title and the time line');
  assert.ok(!big.slice(rowAt).includes('data-v4-after-tail'), 'not inside the time line');
  assert.ok(big.slice(rowAt).includes('10:00'));
  assert.ok(css.includes('@container (max-height: 63px) {\n  .block[data-v4-large-text="true"] > [data-v4-after-tail] {\n    display: none;\n  }\n}'));
  // Line boxes (font × 1.25, the link 15px) against the content box (58 − 4 padding − 2 dark border = 52):
  const line = (px: number) => px * 1.25;
  const content = 58 - 4 - 2;
  assert.ok(line(19.5) + 15 + line(18) > content, '150%: title + link + time cannot all fit');
  assert.ok(line(19.5) + line(18) <= content, '150%: title + time fit whole once the link goes');
  assert.ok(58 - 4 <= 63, '150% hour block matches the 63px rule');
  assert.ok(line(13) + 15 + line(12) <= content, '100%: all three lines fit, so the rule is for 150% only');
  // 100%: the same block keeps its link line.
  const small = blockOf(panel(tasks, false), 't-60');
  assert.ok(!small.includes('data-v4-large-text') && small.includes('data-v4-after-tail="prev"'));
});

test('CSS: blocks stack their lines in a wrapping column (a line that does not fit is not cut); the 45-minute fix stays', () => {
  const block = css.slice(css.indexOf('\n.block {'), css.indexOf('}', css.indexOf('\n.block {')));
  for (const rule of ['container-type: size;', 'display: flex;', 'flex-direction: column;', 'flex-wrap: wrap;', 'align-content: flex-start;', 'column-gap: 24px;', 'overflow: hidden;']) {
    assert.ok(block.includes(rule), rule);
  }
  assert.ok(!block.includes('container-type: inline-size;'));
  // Lines are full width (a wrapped one starts past the 6px end padding) and keep their height; the ✓ and resize handle stay absolute.
  assert.ok(css.includes('.block > :not(.doneMark):not(.resizeHandle) {\n  flex: none;\n  width: 100%;\n}'));
  assert.match(css, /\.doneMark \{\n {2}position: absolute;/);
  assert.match(css, /\.resizeHandle \{\n {2}position: absolute;/);
  // next14d 718e08f1 (45 minutes) unchanged.
  assert.ok(css.includes('.blockRow .blockMeta[data-v4-time-first] {\n  flex: none;\n}'));
  assert.ok(css.includes('.blockSubRow > [data-v4-after-tail] {\n  flex: 0 100 auto;\n  min-width: 0;\n}'));
});

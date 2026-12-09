// B 1단계 (12/8 next batch, mockup next-batch-v2 B ①·②): the phone block sheet of a subtask's time block — '시간 더 잡기'
// (the form: day chips · start · length, 4 a day), '이 칸만 다른 날로', '이 칸 시간 해제', '이 할 일의 다른 시간' — and
// the block's band; a block left on a finished task can still be taken off.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newTimeBlockId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { MobileTimetable } = req('./MobileTimetable') as typeof import('./MobileTimetable');
const { PcTimePanel } = req('./PcTimePanel') as typeof import('./PcTimePanel');
const { SubDayRows } = req('./SubDayRows') as typeof import('./SubDayRows');
const { PreviewContext } = req('./preview-context') as typeof import('./preview-context');

const TUE = '2026-12-08', WED = '2026-12-09';
const STAMP = TUE + 'T00:00:00.000Z';
const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, memo: null, status: 'open', percent: 0, done_on: null,
  do_unit: 'day', do_date: TUE, do_time: null, due_date: null, wait_since: null, sort_key: id, first_date: TUE,
  postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  ext: {}, groups: {}, seq: 1, created_at: STAMP, updated_at: STAMP, deleted_at: null, delete_batch: null, ...over,
} as TuTask);
const mkBlock = (taskId: string, day: string, start: number, minutes = 60): TuTimeBlock => ({ id: newTimeBlockId(), target_type: 'task',
  target_id: taskId, day, start_min: start, minutes, at_ms: 0, device_id: 'd', seq: 1, created_at: STAMP, updated_at: STAMP, deleted_at: null });
const work = { id: 'f-work', title: '회사', sort_key: 'A', color: 'indigo', deleted_at: null } as unknown as TuFolder;
function fakeStore(tasks: TuTask[], blocks: TuTimeBlock[]): TuStore {
  return { owner: 'o', deviceId: 'device-1', readOnly: false, getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getFolders: () => [work], getRepeats: () => [], getOccurrences: () => [], getDayRecords: () => [], getRecordNotes: () => [], getHeld: () => [],
    getTimeBlocks: () => blocks, subscribe: () => () => {}, subscribeStatus: () => () => {}, peekUndo: () => null } as unknown as TuStore;
}
const render = (tasks: TuTask[], blocks: TuTimeBlock[], day: string, initialSheet: import('./MobileTimetable').TtSheet | null, today = TUE) =>
  renderToStaticMarkup(React.createElement(MobileTimetable, { store: fakeStore(tasks, blocks), tasks, repeats: [], occurrences: [],
    paused: new Set<string>(), today, day, setDay: () => {}, showLine: () => {}, nowMinutes: 9 * 60, initialSheet })).replace(/<!-- -->/g, '');

const parent = mkTask('p', '발표 자료 만들기', { folder_id: 'f-work' });
const sub = mkTask('s', '초안', { parent_id: 'p', do_unit: 'none', do_date: null, sort_key: 'a' });
const tue = mkBlock('s', TUE, 19 * 60, 120), wed = mkBlock('s', WED, 19 * 60, 60);

test('폰 블록 창: 시간 더 잡기 · 이 칸만 다른 날로 · 이 칸 시간 해제 · 이 할 일의 다른 시간 (mockup B ①)', () => {
  const html = render([parent, sub], [tue, wed], TUE, { kind: 'block', key: 'blk|' + tue.id });
  assert.match(html, /<h3>초안<\/h3><p class="sub">19:00–21:00 · 1\/2 · ↳ 발표 자료 만들기<\/p>/);
  assert.match(html, /data-v4-tt-act="extra"[^>]*>시간 더 잡기<small>같은 일을 다른 시간에도 놓아요<\/small><\/button>/);
  // 다른 날로 v1.1: the 동작 줄's 다른 날로 moves this block only (its day sheet says '이 칸만 옮겨요').
  assert.match(html, /data-v4-tt-act="date" data-v4-tt-move="block"><i aria-hidden="true">→<\/i>다른 날로<\/button>/);
  assert.match(html, /data-v4-tt-act="unplace"[^>]*>이 칸 시간 해제<small>다른 칸과 목록에는 남아요<\/small><\/button>/);
  assert.doesNotMatch(html, /data-v4-tt-move="task"/, 'a time block does not move the whole task');
  const at = (k: string) => html.indexOf(`data-v4-tt-act="${k}"`);
  assert.ok(at('done') < at('date') && at('date') < at('extra') && at('extra') < at('unplace'), 'the 동작 줄, then the rows');
  assert.ok(html.includes('이 할 일의 다른 시간'));
  assert.match(html, new RegExp(`data-v4-tt-other="blk\\|${wed.id}"[^>]*>2 · 12/9 \\(수\\) 19:00–20:00 ›</button>`));
  // The block itself: 1/2 and the band of the task above.
  const blockAt = html.indexOf(`data-v4-tt-block="blk|${tue.id}"`);
  const open = html.lastIndexOf('<div', blockAt), block = html.slice(open, html.indexOf('</div>', blockAt));
  assert.ok(block.includes('data-v4-tt-band="p"') && / band[ "]/.test(block) && block.includes('1/2'), block);
});

test('시간 더 잡기 창: the next day picked, the same time and length; a full day says 4칸이 다 찼어요 (mockup B ②)', () => {
  const html = render([parent, sub], [tue, wed], TUE, { kind: 'more', key: 'blk|' + tue.id });
  assert.ok(html.includes('data-v4-tt-sheet="more"') && html.includes('aria-label="시간 더 잡기"'));
  assert.ok(html.includes('초안 · 시간 더 잡기<small>지금 잡힌 시간: 12/8 (화) 19:00–21:00</small>'));
  assert.match(html, /aria-pressed="false" data-v4-more-day="2026-12-08">화 8</);
  assert.match(html, /aria-pressed="true" data-v4-more-day="2026-12-09">수 9</);
  assert.match(html, /aria-pressed="false" data-v4-more-day="2026-12-10">목 10</);
  assert.ok(html.includes('날짜 고르기'));
  assert.match(html, /aria-pressed="true" data-v4-more-len="120">2시간</);
  assert.match(html, /data-v4-more-go=""[^>]*>12\/9 \(수\) 19:00–21:00에 놓기</);
  assert.doesNotMatch(html, /data-v4-more-note/);
  const full = [...[600, 700, 800].map(m => mkBlock('s', WED, m, 30)), wed];
  const fullHtml = render([parent, sub], [tue, ...full], TUE, { kind: 'more', key: 'blk|' + tue.id });
  assert.match(fullHtml, /data-v4-more-note="">이 날은 4칸이 다 찼어요</);
  assert.match(fullHtml, /<button type="button" class="go" data-v4-more-go="" disabled=""/);
});

test('끝낸 할 일에 남은 칸 (다른 기기에서 놓음): faint, and 이 칸 시간 해제 still takes it off', () => {
  const done = { ...sub, status: 'done' as const, done_on: TUE, percent: 100 };
  const late = mkBlock('s', WED, 19 * 60, 60);
  const html = render([parent, done], [late], WED, { kind: 'block', key: 'blk|' + late.id }, WED);
  assert.ok(html.includes('data-v4-tt-faint="true"'));
  assert.ok(html.includes('끝냄 취소'));
  assert.match(html, /data-v4-tt-act="unplace"[^>]*>이 칸 시간 해제<small>할 일과 목록은 그대로예요<\/small><\/button>/);
  assert.doesNotMatch(html, /data-v4-tt-act="extra"|data-v4-tt-act="date"/, 'nothing more for a finished task');
});

const pc = (tasks: TuTask[], blocks: TuTimeBlock[], over: Record<string, unknown>, today = TUE) =>
  renderToStaticMarkup(React.createElement(PcTimePanel, { store: fakeStore(tasks, blocks), tasks, repeats: [], occurrences: [], paused: new Set<string>(), today,
    monthCalendar: React.createElement('div', null), nowMinutes: 9 * 60, initialPref: { view: '3day', folded: false }, onOpenTaskDetail: () => {}, ...over })).replace(/<!-- -->/g, '');

test('PC 블록 메뉴: ＋ 시간 더 잡기 · 이 칸 시간 해제 · 자세히 for a subtask block, the whole-task number and band (mockup B ⑥)', () => {
  const html = pc([parent, sub], [tue, wed], { initialPopoverTaskId: 'blk|' + wed.id });
  assert.match(html, /data-v4-block-act="unplace"[^>]*>이 칸 시간 해제</);
  assert.match(html, /data-v4-block-act="detail"[^>]*>자세히</);
  assert.match(html, /data-v4-block-extra=""[^>]*>＋ 시간 더 잡기</);
  assert.ok(html.includes('<b>초안</b> (2/2)'), 'the popover reads 초안 (2/2)');
  const at = html.indexOf(`data-v4-time-block="blk|${wed.id}"`);
  assert.ok(at > 0);
  const open = html.lastIndexOf('<', at), tag = html.slice(open, html.indexOf('>', at));
  assert.ok(tag.includes('data-v4-block-band') && / blockBand[ "]/.test(tag), tag);
  const form = pc([parent, sub], [tue, wed], { initialPopoverTaskId: 'blk|' + wed.id, initialPopoverMoreOpen: true });
  assert.ok(form.includes('초안 · 시간 더 잡기<small>지금 잡힌 시간: 12/9 (수) 19:00–20:00</small>'));
  assert.match(form, /data-v4-more-go=""[^>]*>12\/10 \(목\) 19:00–20:00에 놓기</);
  assert.doesNotMatch(form, /data-v4-block-extra=""/, 'the button gives way to the form');
});

test('PC 끝낸 블록 메뉴: a faint block left on a finished task offers 이 칸 시간 해제', () => {
  const done = { ...sub, status: 'done' as const, done_on: TUE, percent: 100 };
  const late = mkBlock('s', WED, 19 * 60, 60), past = mkBlock('s', TUE, 8 * 60, 60);
  const html = pc([parent, done], [late, past], { initialDonePopoverKey: 'blk|' + late.id }, WED);
  assert.match(html, /data-v4-done-unplace=""[^>]*>이 칸 시간 해제</);
  const onDay = pc([parent, done], [late, past], { initialDonePopoverKey: 'blk|' + past.id }, WED);
  assert.ok(onDay.includes('data-v4-done-pop') && !onDay.includes('data-v4-done-unplace'), 'a block on or before the finish day is a record of the work');
});

test("수요일 목록 (mockup B ③): the day's block puts '초안' on that day's list — '19:00–20:00 · 2/2 · ↳ 발표 자료 만들기 ›'", () => {
  const plain = mkTask('t', '보고서', { do_time: '09:00:00' }), pb = mkBlock('t', WED, 9 * 60);
  const tasks = [parent, sub, plain], blocks = [tue, wed, pb];
  const list = (shownParents?: Set<string>, preview = true) => renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: preview },
    React.createElement(SubDayRows, { store: fakeStore(tasks, blocks), unit: 'day', date: WED, today: WED, shownParents }))).replace(/<!-- -->/g, '');
  const html = list(new Set());
  assert.ok(html.includes('data-v4-subday-row="t"') && html.includes('data-v4-subday-row="s"'));
  assert.ok(html.indexOf('data-v4-subday-row="t"') < html.indexOf('data-v4-subday-row="s"'), 'by the block time');
  // 핵심 줄 A (Codex FIX 2): '↳ 위 ›' beside the name, the time pieces in the row's [언제] 알약.
  assert.match(html, /<button[^>]*data-v4-subday-parent="p"[^>]*>↳ 발표 자료 만들기 ›<\/button><\/div><span[^>]*data-row-when=""[^]*?>19:00–20:00 · 2\/2</);
  assert.match(html, /data-v4-subday-row="t"[^]*?data-row-when=""[^]*?>09:00–10:00 · 2\/2</, 'a task without a task above: no link');
  assert.ok(!/data-v4-subday-row="t"[^]*?data-v4-subday-parent[^]*?data-v4-subday-row="s"/.test(html), 'no link on t');
  assert.ok(!list(new Set(['p', 't'])).includes('data-v4-subday-row'), 'the list holds them already');
  assert.equal(list(new Set(), false), '', 'preview accounts only');
});
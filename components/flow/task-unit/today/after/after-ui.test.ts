// 이어진 일 UI: what 자세히's section, the 다음 할 일 sheet and the 끝낼 때 바's button show, and that they stay in lazy chunks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuStore } from '../../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { AfterSection, afterShown } = req('./AfterSection') as typeof import('./AfterSection');
const { NextTaskSheet, nextTaskNotice } = req('./NextTaskSheet') as typeof import('./NextTaskSheet');
const { FinishBar } = req('../FinishBar') as typeof import('../FinishBar');
const { TodayDoneFold } = req('../TodayDoneFold') as typeof import('../TodayDoneFold');

const DAY = '2026-12-02';
const task = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: id, sort_key: 'M', groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 2, created_at: '', updated_at: '', deleted_at: null, ...over });
const makeStore = (tasks: TuTask[], over: Partial<TuStore> = {}) => ({
  owner: 'o', deviceId: 'device-xy', readOnly: false, durable: true, getTask: (id: string) => tasks.find(t => t.id === id), getTasks: () => tasks,
  getFolders: () => [{ id: 'f1', title: '집안일', deleted_at: null }], getDayRecords: () => [], getRecordNotes: () => [], peekUndo: () => null,
  subscribe: () => () => {}, subscribeStatus: () => () => {}, getCommandReceipt: () => undefined, ...over }) as unknown as TuStore;
const section = (store: TuStore, t: TuTask, tasks: TuTask[], over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(React.createElement(AfterSection, { store, task: t, tasks, today: DAY, readOnly: false, open: false, writeAfter: true, ...over }));

test('자세히 · 이어진 일 (시안 ⑧): ← 앞 일 다음 · → 뒤 일 · 12/8, 끊기 on both, a deleted previous task, and the buttons', () => {
  const prev = task('p', { title: '서류 출력', status: 'done' }), self = task('s', { title: '서명 받기', own_values: { after: 'p' }, status: 'done' });
  const next = task('n', { title: '제출하기', do_date: '2026-12-08', own_values: { after: 's' } });
  const same = task('m', { title: '복사', do_time: '15:00:00', own_values: { after: 's' } });
  const rows = [prev, self, next, same];
  const html = section(makeStore(rows), self, rows);
  assert.match(html, /data-v4-detail-group="after">이어진 일</);
  assert.match(html, /이전: 서류 출력</);
  assert.match(html, /data-v4-after-cut="">끊기</);
  assert.match(html, /다음: 제출하기 · 12\/8</);
  assert.match(html, /다음: 복사 · 15:00</, 'the same day: the time only');
  assert.match(html, /data-v4-after-cut-next="n">끊기</, 'a follower row has 끊기 too');
  assert.match(html, /data-v4-after-cut-next="m">끊기</);
  // 다음 묶음 통합 (12/8): the same name as the ⋯ menu row (A①), '끝난 뒤 할 일 잇기'.
  assert.match(html, /data-v4-after-write-next="">→ 끝난 뒤 할 일 잇기</, 'a done task offers the next one');
  assert.doesNotMatch(html, /다음 할 일 넣기/);
  assert.doesNotMatch(html, /앞 할 일 고르기/, 'it already has one');
  assert.doesNotMatch(html, /에서<|이어짐/, 'the earlier words are gone');
  const gone = section(makeStore([self]), self, [self]);
  assert.match(gone, /지워진 할 일에서/);
  assert.match(gone, /끊기/);
  // An open task offers '→ 끝난 뒤 할 일 잇기' as well (시안 ⑧ "열린 일에도"), before 앞 할 일 고르기.
  const open = task('o', { title: '서명 받기' });
  const opened = section(makeStore([open]), open, [open], { open: true });
  assert.ok(opened.indexOf('data-v4-after-write-next') >= 0 && opened.indexOf('data-v4-after-write-next') < opened.indexOf('data-v4-after-pick'));
  // Read only or switch off: rows stay, nothing to change.
  const ro = section(makeStore(rows), self, rows, { readOnly: true });
  assert.match(ro, /이전: 서류 출력/);
  assert.doesNotMatch(ro, /끊기|끝난 뒤 할 일 잇기/);
  assert.doesNotMatch(section(makeStore(rows), self, rows, { writeAfter: false }), /끊기|끝난 뒤 할 일 잇기/);
});

test('자세히 · 이어진 일: nothing to show is null unless opened; opened shows 앞 할 일 고르기', () => {
  const t = task('t');
  assert.equal(section(makeStore([t]), t, [t]), '');
  assert.equal(afterShown(t, [t], true), false);
  assert.equal(afterShown(task('d', { status: 'done' }), [], true), true);
  assert.match(section(makeStore([t]), t, [t], { open: true }), /data-v4-after-pick="">앞 할 일 고르기</);
  assert.equal(section(makeStore([t]), t, [t], { open: true, writeAfter: false }), '');
});

const sheet = (tasks: TuTask[], over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(React.createElement(NextTaskSheet, { store: makeStore(tasks), fromId: 'f', close: () => {}, today: DAY, ...over }));
const pressed = (html: string) => [...html.matchAll(/aria-pressed="true"[^>]*data-v4-next-when="([^"]+)"[^>]*>([^<]*)</g)].map(m => m[1] + ':' + m[2]);

test('다음 할 일 시트 (시안 ③): head "08:00 앞 일" + 다음에 할 일, chips 같은 날 · 내일 · 3일 뒤 · 7일 뒤 · 고르기 · 날짜 없음, 시각 · 폴더 rows', () => {
  const from = task('f', { title: '아이 학원 데려다주기', folder_id: 'f1', do_time: '08:00:00', status: 'done' });
  const html = sheet([from]);
  assert.match(html, /role="dialog" aria-modal="true" aria-label="다음 할 일"/);
  assert.match(html, /<small class="headFrom" data-v4-next-from="">08:00 아이 학원 데려다주기<\/small>다음에 할 일/);
  assert.match(html, /data-v4-next-title=""[^>]*data-back-original=""/);
  assert.deepEqual([...html.matchAll(/data-v4-next-when="[^"]+">([^<]*)</g)].map(m => m[1]), ['같은 날', '내일', '3일 뒤', '7일 뒤', '고르기', '날짜 없음']);
  assert.deepEqual(pressed(html), ['same:같은 날'], 'today (or a time): 같은 날 first');
  assert.match(html, /data-v4-next-time-row=""/);
  assert.match(html, /aria-pressed="true" data-v4-next-time="none">시각 없음</);
  assert.match(html, /data-v4-next-time="pick">시각 고르기</);
  assert.match(html, /data-v4-next-folder="">집안일 · 바꾸기</);
  assert.match(html, /data-v4-next-save="">넣기</);
  assert.doesNotMatch(html, /← |에서</, 'no earlier caption');

  // A later day with a time: 같은 날 (that day). A later day without a time: the earlier default, its own day (같은 날 too).
  assert.deepEqual(pressed(sheet([{ ...from, do_date: '2026-12-06' }])), ['same:같은 날']);
  assert.deepEqual(pressed(sheet([{ ...from, do_date: '2026-12-06', do_time: null }])), ['same:같은 날']);
  // No date: no 같은 날, 내일 first; no folder: 폴더 없음 · 바꾸기.
  const undated = sheet([{ ...from, do_unit: 'none', do_date: null, do_time: null, folder_id: null }]);
  assert.ok(!undated.includes('data-v4-next-when="same"'));
  assert.deepEqual(pressed(undated), ['in-1d:내일']);
  assert.match(undated, /data-v4-next-folder="">폴더 없음 · 바꾸기</);
  // A past day without a time: today (the 고르기 chip says so).
  assert.deepEqual(pressed(sheet([{ ...from, do_date: '2026-11-30', do_time: null }])), ['pick:오늘']);
  // 날짜 없음 hides the time row; initialWhen 3일 뒤 + initialPick opens the date picker.
  assert.doesNotMatch(sheet([from], { initialWhen: { kind: 'none' } }), /data-v4-next-time-row/);
  const picked = sheet([from], { initialWhen: { kind: 'day', date: '2026-12-05' }, initialPick: true });
  assert.deepEqual(pressed(picked), ['in-3d:3일 뒤'], 'the open picker does not press 고르기 too');
  assert.match(picked, /aria-pressed="false" aria-expanded="true" data-v4-next-when="pick">고르기</);
  assert.match(picked, /data-v4-next-date-picker=""/);
  assert.equal(sheet([]), '');
});

// r1 FIX 8: on 12/5 a previous task on 12/8 pressed [같은 날] and [3일 뒤] both. Here today is 12/2, so 12/5 is 3일 뒤.
test('다음 할 일 시트: a chip on the same date as an earlier one is dropped; exactly one chip pressed', () => {
  const chipsOf = (html: string) => [...html.matchAll(/data-v4-next-when="[^"]+">([^<]*)</g)].map(m => m[1]);
  for (const over of [{ do_time: '08:00:00' }, { do_time: null }]) {
    const html = sheet([task('f', { title: '서류 내기', do_date: '2026-12-05', ...over })]);
    assert.deepEqual(chipsOf(html), ['같은 날', '내일', '7일 뒤', '고르기', '날짜 없음']);
    assert.deepEqual(pressed(html), ['same:같은 날']);
  }
  const tomorrow = sheet([task('f', { do_date: '2026-12-03', do_time: '08:00:00' })]);
  assert.deepEqual(chipsOf(tomorrow), ['같은 날', '3일 뒤', '7일 뒤', '고르기', '날짜 없음']);
  assert.deepEqual(pressed(tomorrow), ['same:같은 날']);
  // A date no chip names: 고르기 alone, showing that date.
  assert.deepEqual(pressed(sheet([task('f')], { initialWhen: { kind: 'day', date: '2026-12-20' } })), ['pick:12/20']);
});

test('다음 할 일 시트: 저장한 뒤 연결한 제목과 선택한 날짜·시각을 보여 준다', () => {
  assert.equal(nextTaskNotice('아이 데리고 오기', { kind: 'day', date: DAY }, DAY), "'아이 데리고 오기'를 이어서 넣었어요");
  assert.equal(nextTaskNotice('아이 데리고 오기', { kind: 'day', date: DAY, time: '12:00' }, DAY), "'아이 데리고 오기'를 이어서 넣었어요 · 12:00");
  assert.equal(nextTaskNotice('답 확인', { kind: 'day', date: '2026-12-08' }, DAY), "'답 확인'을 이어서 넣었어요 · 12/8");
  assert.equal(nextTaskNotice('답 확인', { kind: 'day', date: '2026-12-08', time: '09:30' }, DAY), "'답 확인'을 이어서 넣었어요 · 12/8 09:30");
  assert.equal(nextTaskNotice('정리', { kind: 'none' }, DAY), "'정리'를 이어서 넣었어요");
});

test('끝낼 때 바 (시안 ⑤): + 다음 할 일 opens the sheet at once, no 1·3·7일 뒤 chips', () => {
  const t = task('t1', { title: '장보기', status: 'done' });
  const bar = (store: TuStore, afterWrite: boolean) => renderToStaticMarkup(React.createElement(FinishBar, {
    store, target: { taskId: 't1', day: DAY, title: '장보기', undo: { firstOpId: 'op' } }, afterWrite, end: () => {}, engaged: () => {}, notice: () => {} }));
  const html = bar(makeStore([t]), true);
  assert.match(html, /aria-haspopup="dialog" data-v4-finish-next="">\+ 다음 할 일</);
  assert.doesNotMatch(html, /data-v4-finish-next-chips|1일 뒤|날짜 고르기/);
  assert.doesNotMatch(bar(makeStore([t]), false), /다음 할 일/);
  assert.doesNotMatch(bar(makeStore([t], { readOnly: true }), true), /다음 할 일/);
  assert.doesNotMatch(bar(makeStore([{ ...t, parent_id: 'x' }]), true), /다음 할 일/);
});

test('TodayDoneFold: one "+ 다음 할 일" under the just-finished row only; a done row shows its tail (시안 ①)', () => {
  const t1 = task('t1', { title: '오래전 완료', status: 'done', done_on: DAY });
  const t2 = task('t2', { title: '견적 메일 보내기', status: 'done', done_on: DAY });
  const reply = task('r', { title: '답 확인', do_date: '2026-12-08', own_values: { after: 't2' } });
  const html = renderToStaticMarkup(
    React.createElement(TodayDoneFold, {
      store: makeStore([t1, t2, reply]),
      today: DAY,
      entries: [
        { kind: 'task', key: 't1', task: t1, folderTitle: null, time: null },
        { kind: 'task', key: 't2', task: t2, folderTitle: null, time: null },
      ],
      hasAnyFolder: false,
      open: true,
      onToggle: () => {},
      justFinishedTaskId: 't2',
    }),
  );
  assert.ok(html.includes('data-v4-just-done-next="t2"'), 'under the just-finished task');
  assert.ok(!html.includes('data-v4-just-done-next="t1"'), 'not under an older done task');
  assert.match(html, /data-v4-just-done-open="">\+ 다음 할 일<\/button>/);
  assert.doesNotMatch(html, /1일 뒤|3일 뒤|7일 뒤|날짜 고르기/);
  assert.match(html, /data-v4-after-tails="t2"[^>]*><button type="button" class="tail" data-v4-after-tail="next" data-v4-after-to="r"><span class="tailTitle">다음: 답 확인<\/span><span>· 12\/8<\/span><\/button>/);
  assert.ok(!html.includes('data-v4-after-tails="t1"'), 'no link: no tail');
  assert.match(html, /data-v4-done-item="t2" data-v4-done-kind="task"/, 'a done task row is keyed by the bare task id');
});

test('목록에서 앞뒤가 모두 있으면 다음 일만 보이고 자세히에서는 양쪽을 연다', () => {
  const { AfterTail } = req('./AfterTail') as typeof import('./AfterTail');
  const middle = task('mid', { own_values: { after: 'before' } });
  const rows = [task('before'), middle, task('after', { own_values: { after: 'mid' } })];
  const store = makeStore(rows);
  const html = renderToStaticMarkup(React.createElement(AfterTail, { store, id: middle.id }));
  assert.equal(html.match(/data-v4-after-tail=/g)?.length, 1);
  assert.match(html, /data-v4-after-to="after"/);
  const detail = section(store, middle, rows);
  assert.match(detail, /data-v4-after-prev="before"/);
  assert.match(detail, /data-v4-after-next="after"/);
});

// r1 FIX 6: a tail to a done task shown in the open done fold glows that row (it opened 자세히: the lookup asked for 'task:' + id).
test('꼬리 누르기: the other row is found by the bare task id in every kind of row (list line, done row, timetable block)', () => {
  const { shownRowOf } = req('./AfterTail') as typeof import('./AfterTail');
  type Row = { attrs: Record<string, string>; shown?: boolean; inSheet?: boolean };
  const root = (rows: Row[]) => ({
    querySelectorAll: (sel: string) => {
      const want = [...sel.matchAll(/\[([\w-]+)="([^"]*)"\]/g)].map(m => [m[1], m[2]] as const);
      return rows.filter(r => want.every(([k, v]) => r.attrs[k] === v)).map(r => ({
        attrs: r.attrs, getClientRects: () => (r.shown === false ? [] : [{}]), closest: () => (r.inSheet ? {} : null) }));
    },
  }) as unknown as ParentNode;
  const done = { attrs: { 'data-v4-done-item': 'p1', 'data-v4-done-kind': 'task' } };
  assert.equal((shownRowOf('p1', root([done])) as unknown as Row | null)?.attrs, done.attrs, 'the done fold row (TodayDoneFold keys it by the id)');
  assert.equal(shownRowOf('p1', root([{ attrs: { 'data-v4-done-item': 'task:p1', 'data-v4-done-kind': 'task' } }])), null, 'no prefixed key');
  assert.equal(shownRowOf('p1', root([{ attrs: { 'data-v4-done-item': 'p1', 'data-v4-done-kind': 'repeat' } }])), null, 'not a repeat row');
  assert.equal(shownRowOf('p1', root([{ ...done, shown: false }])), null, 'a folded (hidden) row is not on screen');
  assert.equal(shownRowOf('p1', root([{ ...done, inSheet: true }])), null, 'never inside 자세히 or a sheet');
  const line = { attrs: { 'data-tu-line': 'p1' } }, block = { attrs: { 'data-v4-tt-block': 'p1' } };
  assert.equal((shownRowOf('p1', root([done, line])) as unknown as Row | null)?.attrs, line.attrs, 'the list line first');
  assert.equal((shownRowOf('p1', root([block])) as unknown as Row | null)?.attrs, block.attrs);
  // next12 C: a task on screen only as time blocks ('blk|…' keys) is found by the block's data-v4-block-task.
  const timeBlock = { attrs: { 'data-v4-tt-block': 'blk|b1', 'data-v4-block-task': 'p1' } };
  const pcTimeBlock = { attrs: { 'data-v4-time-block': 'blk|b2', 'data-v4-block-task': 'p1' } };
  assert.equal((shownRowOf('p1', root([timeBlock])) as unknown as Row | null)?.attrs, timeBlock.attrs, 'phone time block');
  assert.equal((shownRowOf('p1', root([pcTimeBlock])) as unknown as Row | null)?.attrs, pcTimeBlock.attrs, 'PC time block');
  assert.equal(shownRowOf('p1', root([{ ...timeBlock, shown: false }])), null, 'a block not drawn is not on screen');
  assert.equal((shownRowOf('p1', root([timeBlock, line])) as unknown as Row | null)?.attrs, line.attrs, 'the list line still first');
});

test('꼬리 누르기 (next12 C): the other task shown only as a time block glows there for 2 s; 자세히 opens only when nothing is shown', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { goToAfter, AFTER_FLASH_MS } = req('./AfterTail') as typeof import('./AfterTail');
  const classes = new Set<string>(), attrs = new Map<string, string>(), scrolled: unknown[] = [];
  const block = {
    getClientRects: () => [{}], closest: () => null, scrollIntoView: (o: unknown) => scrolled.push(o),
    classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) },
    setAttribute: (k: string, v: string) => attrs.set(k, v), removeAttribute: (k: string) => attrs.delete(k),
  };
  const shown = { querySelectorAll: (sel: string) => (sel === '[data-v4-block-task="p1"]' ? [block] : []) };
  const g = globalThis as { document?: unknown };
  const before = g.document;
  g.document = shown;
  try {
    const opened: string[] = [];
    goToAfter('p1', id => opened.push(id));
    assert.equal(opened.length, 0, '자세히 stays closed');
    assert.equal(scrolled.length, 1, 'the block scrolls into view');
    assert.ok(classes.has('flash') && attrs.has('data-v4-after-flash'), 'and glows like a row');
    t.mock.timers.tick(AFTER_FLASH_MS);
    assert.ok(!classes.has('flash') && !attrs.has('data-v4-after-flash'), 'for 2 s');
    g.document = { querySelectorAll: () => [] };
    goToAfter('p1', id => opened.push(id));
    assert.deepEqual(opened, ['p1'], 'nothing on screen: 자세히');
  } finally { g.document = before; }
});

test('꼬리 (시안 ①⑥): under a list row through DayBlock, and a timetable block\'s line or small mark', async () => {
  const { DayBlock } = req('../DayBlock') as typeof import('../DayBlock');
  const { PreviewContext, loadV4Parts } = req('../preview-context') as typeof import('../preview-context');
  const { buildTaskBlocks } = req('../../../../../lib/flow/task-unit/compute/today-window') as typeof import('../../../../../lib/flow/task-unit/compute/today-window');
  const { getBlock } = req('../../../../../lib/flow/task-unit/compute/workspace') as typeof import('../../../../../lib/flow/task-unit/compute/workspace');
  const { AfterGridTail } = req('./AfterTail') as typeof import('./AfterTail');
  await loadV4Parts();
  const drop = task('a', { title: '아이 학원 데려다주기', do_time: '08:00:00', sort_key: 'A' });
  const pick = task('b', { title: '아이 데리고 오기', do_time: '12:00:00', sort_key: 'B', own_values: { after: 'a' } });
  const sub = task('c', { title: '하위', parent_id: 'b', sort_key: 'C' });
  const rows = [drop, pick, sub], store = makeStore(rows, { getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [] }), noop = () => {};
  const html = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true }, React.createElement(DayBlock, {
    block: getBlock(buildTaskBlocks(rows, [], DAY), 'day', DAY), today: DAY, store, menu: noop, menuBlock: null, childOf: null, memoId: null,
    onMemoClose: noop, editing: noop, heldIds: new Set<string>(), conflicts: new Map(), showHeld: noop, choose: noop, moveGroup: noop, showBlank: false })));
  assert.match(html, /data-v4-after-tails="a"[^>]*><button type="button" class="tail" data-v4-after-tail="next" data-v4-after-to="b"><span class="tailTitle">다음: 아이 데리고 오기<\/span><span>· 12:00</);
  assert.match(html, /data-v4-after-tail="prev" data-v4-after-to="a"><span class="tailTitle">이전: 아이 학원 데려다주기<\/span>/);
  assert.ok(html.indexOf('data-tu-line="a"') < html.indexOf('data-v4-after-tails="a"'), 'under its row');
  assert.ok(!html.includes('data-v4-after-tails="c"'), '하위 줄은 해당 없음');
  const block = (t: TuTask, minutes: number, place: 'mark' | 'line', roomy = true) =>
    renderToStaticMarkup(React.createElement(AfterGridTail, { store, task: t, minutes, roomy, place }));
  assert.equal(block(drop, 60, 'line'), '<span class="gridTail" data-v4-after-tail="next" data-v4-after-to="b">→ 12:00 아이 데리고 오기</span>');
  assert.equal(block(pick, 60, 'line'), '<span class="gridTail" data-v4-after-tail="prev" data-v4-after-to="a">← 08:00 아이 학원 데려다주기</span>');
  assert.equal(block(drop, 60, 'mark'), '', 'a tail line, no mark');
  assert.equal(block(drop, 20, 'line'), '', 'under 30 minutes: no line');
  assert.equal(block(drop, 20, 'mark'), '<span class="gridMark" data-v4-after-mark="" aria-hidden="true">→</span>');
  assert.equal(block(pick, 45, 'mark', false), '<span class="gridMark" data-v4-after-mark="" aria-hidden="true">←</span>', 'no room for a second line: the mark');
});

// 다음 묶음 A① (12/8) changed this on purpose: the row is '끝난 뒤 할 일 잇기' in the last group '잇기' (above 지우기), not under 자세히.
// 메뉴 정리 1차 (12/10) changed this on purpose: '끝난 뒤 할 일 잇기' left the line ⋯; 자세히's '+ 이어진 일' opens it.
test('줄 ⋯ 메뉴: no 잇기 group any more (자세히 + 이어진 일 has it)', () => {
  const { LineMenuV4 } = req('../LineMenu') as typeof import('../LineMenu');
  const noop = () => {};
  const menu = (t: TuTask, store = makeStore([t])) => renderToStaticMarkup(React.createElement(LineMenuV4, {
    task: t, store, choose: noop, when: noop, close: noop, today: DAY, nextWeek: '2026-12-07', dayLabel: '오늘' }));
  for (const t of [task('o', { title: '데려다주기' }), task('d', { status: 'done' }), task('s', { parent_id: 'o' })])
    assert.doesNotMatch(menu(t), /data-v4-menu-next|data-v4-menu-group="link"|끝난 뒤 할 일 잇기/);
});

test('wiring: the sheet lives in D4Snackbar\'s lazy chunk; the event file has no imports; tails and the menu row stay lazy', () => {
  const root = path.resolve(__dirname, '../../../../..');
  const src = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
  const snackbar = src('components/flow/task-unit/today/D4Snackbar.tsx');
  assert.match(snackbar, /<NextTaskHost store=\{store\} \/>/);
  assert.match(snackbar, /openNextTask\(nextFrom\)/);
  assert.match(snackbar, /useFollowMove\(store,/);
  assert.doesNotMatch(src('components/flow/task-unit/today/after/next-task-event.ts'), /^import /m);
  for (const f of ['components/flow/task-unit/today/TuToday.tsx', 'components/flow/task-unit/today/preview-context.ts', 'components/flow/task-unit/line/TuLine.tsx',
    'components/flow/task-unit/today/DayBlock.tsx', 'components/flow/task-unit/actions/TaskActions.tsx'])
    assert.doesNotMatch(src(f), /after\/(AfterSection|NextTaskSheet|AfterTail|follow-move)|actions\/(next-task|after-move)|compute\/after-tail/, f);
  // DayBlock (first load) reaches the tail through v4Part only.
  assert.match(src('components/flow/task-unit/today/DayBlock.tsx'), /const AfterTail = v4Part\('AfterTail'\);/);
  assert.match(src('components/flow/task-unit/today/v4-parts.ts'), /export \{ AfterTail \} from '\.\/after\/AfterTail';/);
});

test("next14c #7: 앞 일 지우기 확인 문구에 '뒤 일은 남고 연결만 풀려요'를 보여 주고, 뒤 일이 없으면 기본 문구를 유지한다", async () => {
  const { deleteTaskConfirmText } = await import('../../../../../lib/flow/task-unit/model/task-after');
  const first = task('a', { title: '서류 출력' });
  const follow = task('b', { title: '서명 받기', own_values: { after: 'a' } });
  const deletedFollow = task('c', { title: '삭제된 뒤 일', own_values: { after: 'a' }, deleted_at: '2026-12-02T00:00:00Z' });
  assert.equal(deleteTaskConfirmText([first, follow], 'a'), '이 할 일을 지울까요? 뒤 일은 남고 연결만 풀려요.');
  assert.equal(deleteTaskConfirmText([first, deletedFollow], 'a'), '이 할 일을 지울까요?');
  assert.equal(deleteTaskConfirmText([first, follow], 'b'), '이 할 일을 지울까요?');

  const root = path.resolve(__dirname, '../../../../..');
  const src = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
  assert.match(src('components/flow/task-unit/today/TaskDetail.tsx'), /window\.confirm\(deleteTaskConfirmText\(tasks, taskId\)\)/);
  assert.match(src('components/flow/task-unit/actions/TaskActions.tsx'), /followersOf\(tasks,id\)\.length>0 && !window\.confirm\(deleteTaskConfirmText\(tasks,id\)\)/);
  assert.match(src('components/flow/task-unit/today/OngoingSection.tsx'), /followersOf\(liveTasks, t\.id\)\.length > 0 && !window\.confirm\(deleteTaskConfirmText\(liveTasks, t\.id\)\)/);
});

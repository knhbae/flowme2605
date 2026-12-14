// 다음 묶음 통합 (12/8, ① → ③ → ②): where ③ B 1단계 and ② 기록 한곳 meet on one line.
// - 하위 줄 위 작은 글씨: ③의 시간 조각 뒤에 ②의 작은 % — '화 19:00 · 수 19:00 · 40%' (시안 next-batch-v2 B⑥·C①).
// - 끝내기: 하위 할 일도 끝내기 막대를 받고(②), 앞으로 남은 칸을 비운 끝내기는 그 문구를 알림에 남기려 조용히(③).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { addDays, localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { slotPiecesText, type TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { TuLine } = req('./TuLine') as typeof import('./TuLine');
const { PreviewContext, loadV4Parts } = req('../today/preview-context') as typeof import('../today/preview-context');
const { ttFinish } = req('../today/timetable-actions') as typeof import('../today/timetable-actions');

const STAMP = '2026-12-01T00:00:00Z';
const mkTask = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: id, sort_key: 'J', groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: localToday(), do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: STAMP, updated_at: STAMP, deleted_at: null, ...over,
} as TuTask);
const mkBlock = (target: string, day: string, start: number): TuTimeBlock => ({
  id: 'block-' + target + '-' + day + '-' + start, target_type: 'task', target_id: target, day, start_min: start, minutes: 60,
  at_ms: 0, device_id: 'device-1', seq: 1, created_at: STAMP, updated_at: STAMP, deleted_at: null,
} as TuTimeBlock);
const storeOf = (tasks: TuTask[], blocks: TuTimeBlock[]): TuStore => ({
  deviceId: 'device-1', readOnly: false, getFolders: () => [], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
  getDayRecords: () => [], getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [],
  getTimeBlocks: () => blocks, subscribe: () => () => {}, subscribeTask: () => () => {}, commitOps: async () => {},
} as unknown as TuStore);
const actionsFor = (t: TuTask) => ({
  place: () => ({ do_unit: t.do_unit, do_date: t.do_date, do_time: t.do_time, due_date: t.due_date, folder_id: t.folder_id, parent_id: t.parent_id, sort_key: t.sort_key }),
  above: () => null,
  editing: () => {}, split: () => {}, back: () => {}, finish: () => {}, menu: () => {}, closeMemo: () => {},
});
const line = (store: TuStore, t: TuTask) => renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
  React.createElement(TuLine, { id: t.id, store, actions: actionsFor(t) }))).replace(/<!-- -->/g, '');

test('각 줄의 완료 원과 메뉴는 제목과 동작을 함께 읽는다', async () => {
  await loadV4Parts();
  const parent = mkTask('top', { title: '발표 준비' });
  const child = mkTask('sub', { parent_id: parent.id, title: '사진 고르기', status: 'done', percent: 100, done_on: localToday() });
  const store = storeOf([parent, child], []);
  const top = line(store, parent), sub = line(store, child);
  assert.match(top, /data-tu-check="" aria-label="「발표 준비」 끝내기" aria-pressed="false"/);
  assert.match(top, /data-tu-handle="" aria-label="「발표 준비」 메뉴"/);
  assert.match(sub, /data-tu-check="" aria-label="「사진 고르기」 끝냄 취소" aria-pressed="true"/);
  assert.match(sub, /data-tu-handle="" aria-label="「사진 고르기」 메뉴"/);
});

test('하위 줄: ③ 시간 조각은 [언제] 알약, ② 작은 %는 제목 위 (핵심 줄 A)', async () => {
  // 핵심 줄 A (Codex FIX 8): the line's right end loads with the v4 parts; load them as the app does before reading it.
  await loadV4Parts();
  const today = localToday(), tomorrow = addDays(today, 1);
  const parent = mkTask('task-parent', { title: '초안' });
  const sub = mkTask('task-sub', { parent_id: parent.id, title: '자료 모으기', percent: 40 });
  const blocks = [mkBlock(sub.id, today, 19 * 60), mkBlock(sub.id, tomorrow, 19 * 60)];
  const pieces = slotPiecesText(sub, blocks, today);
  assert.ok(pieces && pieces.includes(' · '), String(pieces));
  const html = line(storeOf([parent, sub], blocks), sub);
  // 핵심 줄 A (12/9): the time pieces are the [언제] pill at the right end; the small % stays above the title, without a dot.
  assert.ok(html.includes('data-tone="plain" aria-label="언제 ' + pieces + '">' + pieces + '</button>'), html);
  assert.ok(html.includes('<span data-v4-line-pct="">40%</span>') && html.indexOf('data-v4-line-pct') < html.indexOf('data-row-when'), html);
  // 칸이 없으면 %만. 이 줄은 오늘 날짜가 있으니 알약 자리는 비운다 (12/9 총괄 규칙, Codex FIX 5: '달력 +'는 날짜 없는 줄만).
  const bare = line(storeOf([parent, sub], []), sub);
  assert.ok(!bare.includes('data-row-when') && bare.includes('<span data-v4-line-pct="">40%</span>'), bare);
  const loose = line(storeOf([parent, { ...sub, do_unit: 'none', do_date: null }], []), { ...sub, do_unit: 'none', do_date: null });
  assert.ok(loose.includes('data-tone="empty"'), 'no date of its own: the faint 달력 +');
  // 목표가 있으면 작은 % 대신 고리 (②), 칸 글씨는 그대로 (③).
  const goal = mkTask('task-sub', { parent_id: parent.id, percent: 40, own_values: { goal: { target: 100, unit: '%' } } });
  const ringed = line(storeOf([parent, goal], blocks), goal);
  assert.ok(ringed.includes('>' + pieces + '</button>') && !ringed.includes('data-v4-line-pct'), ringed);
});

test('시간표 끝내기 (ttFinish): 하위도 끝내기 막대 — fix1 P1-6: 남은 칸을 비워도 막대 (그 문구는 알림에 남김)', () => {
  const today = localToday(), tomorrow = addDays(today, 1);
  const parent = mkTask('task-parent');
  const sub = mkTask('task-sub', { parent_id: parent.id, title: '자료 모으기' });
  const sibling = mkTask('task-sib', { parent_id: parent.id, title: '검토' });
  // The sheet commits, then reads the notice (snack()) from the rows after the commit.
  const finishOn = (blocks: TuTimeBlock[]) => {
    const tasks = [parent, sub, sibling];
    const res = ttFinish(storeOf(tasks, blocks), { kind: 'task', task: sub }, today);
    assert.ok(res.ok && res.snack);
    tasks[1] = { ...sub, status: 'done', done_on: today };
    return res.snack!();
  };
  const plain = finishOn([]);
  assert.deepEqual(plain.finish, { taskId: sub.id, day: today }, '하위 할 일도 끝내기 막대 (②)');
  assert.equal(plain.sub, undefined);
  const freed = finishOn([mkBlock(sub.id, tomorrow, 19 * 60)]);
  assert.deepEqual(freed.finish, { taskId: sub.id, day: today }, 'fix1 P1-6: 하위는 칸을 비워도 막대 (조용히 아님)');
  assert.match(String(freed.sub), /^남은 시간 1칸\(.+\)은 비웠어요$/, '남은 칸 문구는 알림에 남김 (③)');
});

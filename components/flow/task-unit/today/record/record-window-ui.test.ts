// 다음 묶음 C② · D② · F② (next-batch-v2.1, record-one-place-v1 ④): the record window's markup. Head (title, status, 완료), the
// 하위 line, 오늘 어디까지 with step chips, the number and today's line, 기록 (tap to fix), 메모, the buttons. A finished task
// (or 하위) opens on its done day's line instead of 오늘 어디까지.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RecordNote } from '../../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuTask } from '../../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { RecordWindow } = req('./RecordWindow') as typeof import('./RecordWindow');
const { windowTarget } = req('./record-window') as typeof import('./record-window');

const TODAY = '2026-12-07';
const mk = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'none', do_date: null, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 3, created_at: '', updated_at: '', deleted_at: null, ...over });
const ongoing = { ongoing: { mode: 'active', started_on: '2026-12-05', active_since: '2026-12-05' } };
const rec = (task_id: string, day: string, percent: number) => ({ task_id, day, percent, amount: null, deleted_at: null, seq: 4, ext: {} }) as unknown as TuDayRecord;
const note = (id: string, day: string, fields: RecordNote['fields'], updated = day + 'T03:00:00.000Z') =>
  ({ target_type: 'task', target_id: id, day, fields, version: 'v-' + id + day, device_id: 'd', at_ms: 1, seq: 1, created_at: '', updated_at: updated, deleted_at: null }) as RecordNote;

function storeOf(tasks: TuTask[], records: Record<string, TuDayRecord[]> = {}, notes: RecordNote[] = [], readOnly = false): TuStore {
  return {
    owner: 'u', deviceId: 'd', readOnly, durable: true,
    getTask: (id: string) => tasks.find(t => t.id === id), getTasks: () => tasks, getDayRecords: (id: string) => records[id] ?? [],
    getRecordNotes: () => notes, subscribe: () => () => {},
  } as unknown as TuStore;
}
function deck() {
  const tasks = [
    mk('p', { title: '발표 자료 만들기', ext: ongoing, memo: '최종본에 출처 표를 붙이기' }),
    mk('a', { parent_id: 'p', title: '자료 조사', status: 'done', percent: 100, done_on: '2026-12-06', sort_key: 'a' }),
    mk('b', { parent_id: 'p', title: '초안', percent: 40, sort_key: 'b' }),
    mk('c', { parent_id: 'p', title: '리허설', sort_key: 'c' }),
  ];
  const records = { p: [rec('p', '2026-12-06', 45)], b: [rec('b', TODAY, 40)] };
  const notes = [note('p', '2026-12-06', { note: '서론 정리' }), note('a', '2026-12-06', { feel: 'easy', note: '출처 세 곳 대조' }, '2026-12-07T12:00:00.000Z'),
    note('b', TODAY, { note: '서론과 목차까지' })];
  return storeOf(tasks, records, notes);
}
const view = (store: TuStore, id: string) => renderToStaticMarkup(React.createElement(RecordWindow, {
  store, target: windowTarget(store, id)!, close: () => {}, finishRef: { current: null }, writeNotes: true, today: TODAY }));
const text = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/&#x27;/g, "'").replace(/\|+/g, '|');

test('C②: a 하위 opens the window of the task above, its chip chosen, its number and line in place', () => {
  const html = view(deck(), 'b'), t = text(html);
  assert.match(html, /data-record-window=""/);
  assert.match(html, /data-record-sheet=""/, 'the other sheets still see a record window open (Esc guards)');
  assert.ok(t.includes('|발표 자료 만들기|'), t);
  assert.ok(t.includes('◐ 하는 중 · 12/5 시작 · 3일째'), t);
  assert.match(html, /data-record-window-done=""[^>]*>완료</);
  assert.ok(t.includes('하위 1/3 · ✓ 자료 조사 · 초안 40% · 리허설'), t);
  assert.ok(t.includes('|오늘 어디까지|12/7 (월)|'), t);
  assert.deepEqual([...html.matchAll(/data-record-step="([^"]+)"/g)].map(m => m[1]), ['p', 'b', 'c']);
  assert.match(html, /role="radio" aria-checked="true"[^>]*data-record-step="b"|data-record-step="b"[^>]*aria-checked="true"|aria-checked="true"[^>]*data-record-step="b"/);
  assert.match(html, /data-record-value=""[^>]*value="40"|value="40"[^>]*data-record-value=""/);
  assert.match(html, /value="서론과 목차까지"/);
  assert.ok(t.includes('단위: %') && t.includes('바꾸기 ›') === false, 'no 바꾸기 without 자세히');
  assert.ok(t.includes('|기록|눌러서 고쳐요|'), t);
  // Today's line of the chosen step is in the field above, not again in 기록.
  assert.deepEqual([...html.matchAll(/data-record-line="([^"]+)"/g)].map(m => m[1]), ['p:2026-12-06', 'a:2026-12-06']);
  assert.ok(t.includes('|12/6|자료 조사|끝냄 · 수월 · 출처 세 곳 대조|'), t);
  assert.ok(t.includes('|12/6|전체|45% · 서론 정리|'), t);
  assert.ok(t.includes('12/7에 덧붙임'), 'a line written later says when');
  assert.match(html, /data-record-memo=""[^>]*>최종본에 출처 표를 붙이기<\/textarea>/);
  assert.ok(t.includes('|메모|자동 저장|'), t);
  assert.match(html, /data-record-finish=""[^>]*>끝내기</);
  assert.match(html, /data-record-pause=""[^>]*>잠시 멈추기</);
  assert.doesNotMatch(html, /data-record-detail=/, '자세히 › only with the task actions');
  assert.doesNotMatch(html, />저장</, 'no save button (D③)');
});

test('F②: a finished 하위 opens the done day line of the task above, with its feel and line; it is not again in 기록', () => {
  const html = view(deck(), 'a'), t = text(html);
  assert.ok(t.includes('✓ 자료 조사 · 끝낸 날 한 줄'), t);
  assert.ok(t.includes('12/6 기록 · 12/7에 덧붙임'), t);
  assert.match(html, /data-record-feel="easy"[^>]*aria-checked="true"|aria-checked="true"[^>]*data-record-feel="easy"/);
  assert.ok(t.includes('|수월|') && t.includes('|적당|') && t.includes('|힘듦|'), t);
  assert.match(html, /value="출처 세 곳 대조"/);
  assert.doesNotMatch(html, /오늘 어디까지/);
  assert.deepEqual([...html.matchAll(/data-record-line="([^"]+)"/g)].map(m => m[1]), ['b:2026-12-07', 'p:2026-12-06']);
  assert.match(html, /data-record-reopen=""[^>]*>자료 조사 다시 열기</);
  assert.doesNotMatch(html, /data-record-finish=/);
});

test('coordinator 12/8: an old percent with no goal opens prefilled; a task without 하위 has no 하위 line or chips', () => {
  const store = storeOf([mk('x', { title: '보고서 쓰기', percent: 40 })]);
  const html = view(store, 'x'), t = text(html);
  assert.match(html, /data-record-value=""[^>]*value="40"|value="40"[^>]*data-record-value=""/);
  assert.doesNotMatch(html, /data-record-step=/);
  assert.doesNotMatch(html, /data-record-kids=/);
  assert.ok(t.includes('|할 일|'), t);
  assert.doesNotMatch(html, /data-record-pause=/, 'not a 하는 중: no 잠시 멈추기');
  assert.match(html, /data-record-finish=""/);
});

test('F②: a finished task of its own opens on its done day; read-only keeps everything shut', () => {
  const store = storeOf([mk('m', { title: '회의록 공유', status: 'done', percent: 100, done_on: '2026-12-06' })], {}, [note('m', '2026-12-06', { feel: 'ok' })], true);
  const html = view(store, 'm'), t = text(html);
  assert.ok(t.includes('|끝낸 날 한 줄|'), t);
  assert.ok(t.includes('끝냄 · 12/6'), t);
  assert.match(html, /data-record-reopen=""[^>]*disabled=""|disabled=""[^>]*data-record-reopen=""/);
  assert.match(html, /data-record-memo=""[^>]*readOnly=""|readOnly=""[^>]*data-record-memo=""|data-record-memo=""[^>]*readonly=""|readonly=""[^>]*data-record-memo=""/);
});

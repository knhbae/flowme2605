// 묶음 3 Codex r1 FIX 3 (12/2): the [고르기] bar's 날짜 · 폴더 first show what changes (날짜·시간, 폴더, 시간표) and one button,
// like 하위로 (UnderSheet). Nothing is saved before that button: SelectBarV2 and TaskActions only open the sheet.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { chosenDatePreview, chosenFolderPreview } = req('./under-pick') as typeof import('./under-pick');
const { MoveConfirmSheet } = req('./MoveConfirmSheet') as typeof import('./MoveConfirmSheet');

const DAY = '2026-12-01';
const mk = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: 'f-move', title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
const folder = (id: string, title: string) => ({ id, title, sort_key: id, parent_id: null, deleted_at: null, groups: {}, source: null, seq: 1 } as unknown as TuFolder);
const tasks = [mk('quote', '업체 견적 받기', { do_time: '10:00:00' }), mk('pack', '짐 정리', { do_date: '2026-12-02' }), mk('wash', '운동복 세탁', { folder_id: 'f-life' })];
const store = {
  deviceId: 'd', readOnly: false, getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
  getFolders: () => [folder('f-move', '이사 준비'), folder('f-life', '생활')], getRepeats: () => [], subscribe: () => () => {},
} as unknown as TuStore;
const value = (p: { rows: { key: string; value: string }[] }, key: string) => p.rows.find(r => r.key === key)?.value;

test('폴더 미리 보기: 날짜는 그대로, 폴더 이전 → 새 폴더, 버튼에 개수와 폴더', () => {
  const two = chosenFolderPreview(store, ['quote', 'pack'], 'f-life');
  assert.equal(value(two, 'when'), '그대로예요');
  assert.equal(value(two, 'folder'), '이사 준비 → 생활');
  assert.equal(value(two, 'timetable'), '시간이 있는 1개도 그 시간 그대로예요');
  assert.equal(two.button, '2개를 생활로 옮기기');
  const mixed = chosenFolderPreview(store, ['quote', 'wash'], null);
  assert.equal(value(mixed, 'folder'), '2개 모두 폴더 없음');
  const made = chosenFolderPreview(store, ['wash'], 'f-new', '새 폴더');
  assert.equal(value(made, 'folder'), '생활 → 새 폴더');
  assert.equal(made.button, '새 폴더로 옮기기');
});

test('날짜 미리 보기: 이전 → 새 날짜, 시간은 그대로 옮기거나(하루) 빠짐(주·달), 폴더는 그대로', () => {
  const one = chosenDatePreview(store, ['quote'], { do_unit: 'day', do_date: '2026-12-05' });
  const week = chosenDatePreview(store, ['quote', 'pack', 'wash'], { do_unit: 'week', do_date: '2026-12-07' });
  assert.equal(value(one, 'when'), '12/1 10:00 → 12/5 10:00');
  assert.equal(value(one, 'folder'), '이사 준비 그대로');
  assert.equal(value(one, 'timetable'), '같은 시간 칸으로 옮겨요');
  assert.equal(one.button, '12월 5일로 옮기기');
  assert.equal(week.button, '3개를 12/7 주로 옮기기');
  assert.equal(value(week, 'when'), '3개 모두 12/7 주');
  assert.equal(value(week, 'folder'), '그대로예요');
  assert.equal(value(week, 'timetable'), '시간이 있던 1개가 빠져요');
  const none = chosenDatePreview(store, ['pack'], { do_unit: 'none', do_date: null });
  assert.equal(none.button, '날짜 없음으로 옮기기');
});

test('확인 시트: 바뀌는 것 세 줄과 버튼 하나, 버튼 전에는 아무것도 저장하지 않는다; 막대와 날짜 길이 이 시트를 거친다', () => {
  let saved = 0;
  const html = renderToStaticMarkup(React.createElement(MoveConfirmSheet, {
    title: '2개를 폴더로 옮기기', preview: chosenFolderPreview(store, ['quote', 'pack'], 'f-life'), go: () => { saved++; }, close: () => {},
  }));
  for (const words of ['2개를 폴더로 옮기기', '날짜·시간', '이사 준비 → 생활', '시간표', '2개를 생활로 옮기기']) assert.ok(html.includes(words), words);
  assert.equal(saved, 0);
  const bar = fs.readFileSync(path.join(__dirname, 'SelectBarV2.tsx'), 'utf8');
  assert.match(bar, /setConfirm\(\{ preview, go:/, '폴더 opens the confirm sheet instead of saving');
  const actions = fs.readFileSync(path.join(__dirname, 'TaskActions.tsx'), 'utf8');
  assert.match(actions, /moveDate=\{ids=>start\(ids,'move',true\)\}/, '날짜 from the bar asks first');
  assert.match(actions, /transfer\.confirm && kit\?setConfirmMove\(\{t:transfer,d:\{when\}\}\)/);
  assert.match(actions, /transfer\.confirm && kit\?setConfirmMove\(\{t:transfer,d:\{folderId\}\}\)/);
});

test('Codex 합친 후보 r2 FIX 2: 하위로 · 폴더 미리 보기가 열린 동안 고르기 막대는 비켜 있다 (확인 버튼을 가리지 않음)', () => {
  const bar = fs.readFileSync(path.join(__dirname, 'SelectBarV2.tsx'), 'utf8');
  assert.match(bar, /\{step !== 'sub' && !confirm && <div className=\{s\.bar\} role="toolbar"/);
});

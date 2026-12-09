// 12/4 rule A part R2b: the 폴더로 만들기 sheet (mockup s7), the [고르기] bar's and a swipe's 끝냄 offering [같이 끝내기],
// the late hint in 자세히 (s11 가) and the 하위 line's 날짜 panel keeping it a 하위 할 일.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { Snack } from '../today/preview-context';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { FolderConvertSheet } = req('./FolderConvertSheet') as typeof import('./FolderConvertSheet');
const { folderConvertPreview } = req('../../../../lib/flow/task-unit/actions/folder-preview') as typeof import('../../../../lib/flow/task-unit/actions/folder-preview');
const { chosenDoneSnack } = req('./parent-done-snack') as typeof import('./parent-done-snack');
const read = (file: string) => fs.readFileSync(path.join(__dirname, file), 'utf8');

const mk = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: '2026-12-04', do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
const sub = (id: string, parent: string, over: Partial<TuTask> = {}) => mk(id, { parent_id: parent, do_unit: 'none', do_date: null, ...over });

test('폴더로 만들기 sheet: title, the line, three rows, [취소] [폴더로 만들기]; nothing saved before the button', () => {
  const tasks = [mk('p', { title: '이사 준비', do_unit: 'week', do_date: '2026-11-30', due_date: '2026-12-20' }), sub('a', 'p', { title: '짐 목록' }),
    sub('b', 'p', { do_unit: 'day', do_date: '2026-12-05' })];
  let saved = 0;
  const html = renderToStaticMarkup(React.createElement(FolderConvertSheet, {
    preview: folderConvertPreview({ getTasks: () => tasks }, tasks[0], '2026-12-04'), go: () => { saved++; }, close: () => {},
  }));
  for (const words of ['‘이사 준비’를 폴더로 만들까요?', '바뀌는 내용을 확인한 뒤 폴더로 만들어요.', '하위 2개', '폴더 안 할 일', '따로 정한 1개는 그대로',
    '‘짐 목록’은 이번 주(위 할 일 날짜, 시각 없이)', '12/20 → 폴더 끝나는 날', '>취소<', '>폴더로 만들기<']) assert.ok(html.includes(words), words);
  assert.ok(html.includes('role="dialog"') && html.includes('aria-modal="true"'));
  assert.equal(saved, 0);
  // No 하위 할 일, no deadline: title and buttons only.
  const lone = renderToStaticMarkup(React.createElement(FolderConvertSheet, {
    preview: folderConvertPreview({ getTasks: () => [] }, mk('s', { title: '운동' }), '2026-12-04'), go: () => {}, close: () => {} }));
  assert.ok(lone.includes('‘운동’을 폴더로 만들까요?') && !lone.includes('<dl') && !lone.includes('바뀌는 내용'));
  // The sheet holds focus like the other confirm sheets, and TaskActions opens it instead of converting at once.
  assert.match(read('FolderConvertSheet.tsx'), /useSheetClose\(close, box, \{ escape \}\);/);
  const actions = read('TaskActions.tsx');
  assert.match(actions, /if\(action==='folder'\)\{if\(preview && kit\)setFolderAsk\(id\);else void run\(\(\)=>convertToFolder\(store,task\),'폴더로 만들었습니다\.'\);return;\}/);
  assert.match(actions, /<kit\.FolderConvertSheet preview=\{shown\}/);
  assert.match(read('move-v2-drag.ts'), /FolderConvertSheet,\r?\n  folderConvertPreview,/, 'it rides in the preview kit, not the first load');
  assert.ok(!/^import .*FolderConvertSheet/m.test(actions));
});

test('고르기 막대 끝냄: one notice with [같이 끝내기] for open 하위 할 일 of the ended tasks (chosen ones skipped); that is one command', async () => {
  const tasks = [mk('p', { title: '이사 준비', status: 'done' }), sub('a', 'p', { sort_key: 'a' }), sub('b', 'p', { sort_key: 'b', status: 'done' }),
    mk('q', { title: '보고서', status: 'done' }), sub('c', 'q'), mk('r', { status: 'done' })];
  const committed: TuOp[][] = [], said: Snack[] = [];
  const store = { deviceId: 'device-01', readOnly: false, getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id), getFolders: () => [],
    commitOps: async (ops: TuOp[]) => { committed.push(ops); } } as unknown as TuStore;
  const done = (ids: string[]) => ids.map(id => ({ kind: 'task.set', group: 'done', id, opId: 'op-' + id, at: 0, base: 1, value: { status: 'done', percent: 100, done_on: '2026-12-04' } }) as TuOp);
  const base: Snack = { text: '3개를 끝냈어요', undo: { firstOpId: 'op-p' } };
  const s = chosenDoneSnack(store, ['p', 'q', 'r', 'b'], done(['p', 'q', 'r', 'b']), base, x => said.push(x));
  assert.equal(s.text, '할 일 4개를 끝냈어요 · 안 끝낸 하위 2개가 남았어요');
  assert.equal(s.action?.label, '같이 끝내기');
  assert.deepEqual(s.undo, { firstOpId: 'op-p' }, '되돌리기 stays on the bar’s command');
  s.action!.run();
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(committed[0].map(op => op.id), ['a', 'c']);
  assert.equal(said[0].text, '하위 2개도 끝냈어요');
  const one = chosenDoneSnack(store, ['p'], done(['p']), base);
  assert.equal(one.text, '“이사 준비”를 끝냈어요 · 안 끝낸 하위 1개가 남았어요');
  assert.equal(chosenDoneSnack(store, ['r'], done(['r']), base), base, 'nothing open below: the plain notice');
  assert.match(read('SelectBarV2.tsx'), /\(ops, base\) => chosenDoneSnack\(store, ids, ops, base\)/);
});

test('swipe 끝냄 offers [같이 끝내기] like the other 끝냄 paths (preview accounts)', () => {
  const actions = read('TaskActions.tsx');
  const helper = read('parent-done-snack.ts');
  assert.match(actions, /done:id=>act\.current\.swipeDone\(id\),/);
  assert.match(actions, /const offer=preview && openSubIds\(store\.getTasks\(\),id\)\.length>0;/);
  assert.match(actions, /useD4\?target=>swipeDoneSnack\(store,id,title,target,\{preview,phone:!wide,reward:REWARD_V1\}\)!:undefined/);
  assert.match(helper, /parentDoneSnack\(store, id, title, true, \{ text: doneText\(title\.trim\(\) \|\| '할 일', true\), undo: target \}, notify\)/);
});

test('자세히: the late hint sits under an own date; a 하위 line\'s 날짜 panel keeps it a 하위 할 일', () => {
  const detail = read('../today/TaskDetail.tsx');
  assert.match(detail, /const lateNote = taskRow && isSub && subOwn \? lateSubNote\(taskRow, parentRow\) : null;/);
  assert.match(detail, /\{lateNote && <small className=\{dd\.cap\} data-v4-sub-late="">\{lateNote\}<\/small>\}/);
  const line = read('../line/LineV21.tsx');
  assert.ok(!line.includes('다른 날이라 할 일로 뺐어요'), 'no detaching from the 날짜 panel any more');
  // G3: the day chips and 날짜 정하기 of a 하위 line go through subDate (pickDate, subPick).
  assert.match(line, /if \(kind\.k === 'sub'\) \{ setPanel\(null\); subDate\(\{ do_unit: choice\.when\.do_unit, do_date: choice\.when\.do_date \}\); return; \}/);
  assert.match(line, /chooseWhen=\{\(w, timeChanged\) => sub \? subPick\(w, timeChanged\) : moveTo\(w\)\}/);
  assert.match(line, /ops = subLineDateOps\(store, now, when, localToday\(\)\);/);
  assert.match(line, /if \(kind\.k === 'sub' && ownRow\) \{ subDate\(null\); return; \}/);
  assert.match(line, /undo: \{ firstOpId: ops\[0\]\.opId \}/);
});

// 옮기기 v2 (11/27 결정): the 고르기 bars and the folder drop sheet as rendered, and the wiring that keeps them preview-only
// and keeps Korean typing safe (no lift while a title is written or composed).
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
const { SelectBarV2 } = req('./SelectBarV2') as typeof import('./SelectBarV2');
const { FolderDropSheet } = req('../folders/FolderDrag') as typeof import('../folders/FolderDrag');

const day = '2026-11-27';
const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: day, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
const mkFolder = (id: string, title: string): TuFolder => ({ id, title, sort_key: id, parent_id: null, deleted_at: null, groups: {}, source: null, seq: 1 } as unknown as TuFolder);
function store(tasks: TuTask[], folders: TuFolder[] = []): TuStore {
  return { deviceId: 'device-1', readOnly: false, getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getFolders: () => folders, getRepeats: () => [] } as unknown as TuStore;
}
const noop = () => {};
/** The opening tag of the button with this attribute. */
const tag = (html: string, attr: string) => html.match(new RegExp('<button[^>]*' + attr + '[^>]*>'))?.[0] ?? '';

test('고르기 bar: "N개 고름 · 모두 고르기 · 취소" and 날짜 · 폴더 · 하위로 · 지우기; 날짜 off for a lone 하위 할 일', () => {
  const tasks = [mkTask('a', '보고서 초안'), mkTask('b', '장보기'), mkTask('k', '영수증', { parent_id: 'a', do_date: null, do_unit: 'none' })];
  const html = renderToStaticMarkup(React.createElement(SelectBarV2, { store: store(tasks), selected: new Set(['a', 'b']), setSelected: noop,
    order: () => ['a', 'k', 'b'], cancel: noop, moveDate: noop }));
  assert.ok(html.includes('data-tu-action-bar=""'), 'clicks inside the bar do not choose lines');
  assert.ok(html.includes('2개 고름') && html.includes('모두 고르기') && html.includes('취소'));
  for (const [act, label] of [['date', '날짜'], ['folder', '폴더'], ['sub', '하위로'], ['delete', '지우기']]) {
    assert.match(html, new RegExp('data-v2-act="' + act + '"[^>]*>(<span[^>]*>[^<]*</span>)?' + label));
    assert.ok(!tag(html, 'data-v2-act="' + act + '"').includes('disabled'), act + ' is on');
  }
  assert.ok(html.includes('Shift 범위 · Ctrl(Cmd) 추가'), 'the PC hint (shown on wide screens)');
  const lone = renderToStaticMarkup(React.createElement(SelectBarV2, { store: store(tasks), selected: new Set(['k']), setSelected: noop,
    order: () => ['a', 'k', 'b'], cancel: noop, moveDate: noop }));
  assert.ok(tag(lone, 'data-v2-act="date"').includes('disabled'));
  assert.ok(!tag(lone, 'data-v2-act="delete"').includes('disabled'));
  const all = renderToStaticMarkup(React.createElement(SelectBarV2, { store: store(tasks), selected: new Set(['a', 'k', 'b']), setSelected: noop,
    order: () => ['a', 'k', 'b'], cancel: noop, moveDate: noop }));
  assert.ok(all.includes('모두 해제'));
});

test('folder on folder sheet: 안으로 넣기 shown but off (needs the server), 합치기 with the name to keep', () => {
  const s = store([mkTask('t', '영어 단어', { folder_id: 'f2' })], [mkFolder('f1', '업무'), mkFolder('f2', '공부')]);
  const html = renderToStaticMarkup(React.createElement(FolderDropSheet, { store: s, drop: { source: 'f2', target: 'f1' }, published: new Set<string>(), close: noop }));
  assert.ok(tag(html, 'data-v2-nest').includes('disabled') && html.includes('>안으로 넣기</button>'));
  assert.ok(html.includes('폴더 안에 폴더 넣기는 아직 준비 중이에요'));
  assert.ok(html.includes('aria-pressed="true">업무</button>'), 'the folder dropped on keeps its name by default');
  assert.ok(html.includes('할 일 <b>1개</b>') && html.includes('폴더는 복구함으로 가요'));
  assert.ok(!tag(html, 'data-v2-merge').includes('disabled'), '합치기 is on');
});

test('wiring: preview-only, 0.45 s lift guarded against writing and composing, touch long press no longer double-fires 자세히', () => {
  const read = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8');
  const gestures = read('gestures.ts'), actions = read('TaskActions.tsx'), today = read('../today/TuToday.tsx'), line = read('../line/TuLine.tsx');
  assert.ok(gestures.includes('hold=setTimeout(()=>lift(true),LONG_PRESS_MS)') && gestures.includes('canLiftLine({editing,composing,'));
  assert.ok(gestures.includes("document.addEventListener('compositionstart',compose,true)"), 'composition anywhere blocks the lift');
  assert.ok(gestures.includes('navigator.vibrate?.(LIFT_VIBRATE_MS)'));
  assert.ok(actions.includes("...(preview?{v2:true,hold:"), 'the long-press drag, ghost and labels are preview-only');
  assert.ok(actions.includes("if(e.pointerType==='touch'){stop();return;}"), 'the old 0.5 s 자세히 timer leaves fingers to the drag');
  assert.ok(actions.includes('{preview && selecting && !transfer && <SelectBarV2'));
  assert.ok(today.includes("{tab==='today' && !desktop && !store.readOnly && <button type=\"button\" className={d4.menuBtn} data-v4-select-start=\"\" onClick={actions.beginSelect}>고르기</button>}"));
  assert.ok(line.includes('{preview && row && !store.readOnly && <span data-tu-handle="" data-tu-grip="" aria-hidden="true">⋮⋮</span>}'));
});

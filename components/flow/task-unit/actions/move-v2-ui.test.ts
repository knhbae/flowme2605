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

test('고르기 bar: "N개 고름 · 모두 고르기 · 취소" and 날짜 · 폴더 · 하위로 · 지우기; a lone 하위 할 일: 날짜 · 끝냄 · 지우기 (rule A)', () => {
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
  for (const act of ['date', 'done', 'delete']) assert.ok(tag(lone, 'data-v2-act="' + act + '"') && !tag(lone, 'data-v2-act="' + act + '"').includes('disabled'), act + ' is on');
  assert.match(lone, /data-v2-act="done"[^>]*>(<span[^>]*>[^<]*<\/span>)?끝냄/);
  assert.ok(!lone.includes('data-v2-act="folder"') && !lone.includes('data-v2-act="sub"') && !lone.includes('따로 떼어 내기'), 'no 폴더 · 하위로 · 떼어 내기');
  const all = renderToStaticMarkup(React.createElement(SelectBarV2, { store: store(tasks), selected: new Set(['a', 'k', 'b']), setSelected: noop,
    order: () => ['a', 'k', 'b'], cancel: noop, moveDate: noop }));
  assert.ok(all.includes('모두 해제'));
});

test('folder on folder sheet: a plain merge confirmation ("업무에 합칠까요?") with the name to keep; no 안으로 넣기 yet', () => {
  const s = store([mkTask('t', '영어 단어', { folder_id: 'f2' })], [mkFolder('f1', '업무'), mkFolder('f2', '공부')]);
  const html = renderToStaticMarkup(React.createElement(FolderDropSheet, { store: s, drop: { source: 'f2', target: 'f1' }, published: new Set<string>(), close: noop }));
  assert.ok(html.includes('<h2>업무에 합칠까요?</h2>'));
  assert.ok(!html.includes('안으로 넣기'), 'step 2 (a folder.parent op) is not shown');
  assert.ok(html.includes('aria-pressed="true">업무</button>'), 'the folder dropped on keeps its name by default');
  assert.ok(html.includes('할 일 <b>1개</b>') && html.includes('폴더는 휴지통으로 가요'));
  assert.ok(!tag(html, 'data-v2-merge').includes('disabled'), '합치기 is on');
});

test('first load: the TU path from TuApp carries only the tiny move-v2 helpers; the drag look, bars and folder drop are lazy', () => {
  const root = path.resolve(__dirname, '../../../..');
  const seen = new Set<string>();
  const resolve = (from: string, spec: string) => {
    const base = path.resolve(path.dirname(from), spec);
    for (const c of [base, base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')])
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    return null;
  };
  // Static value imports and re-exports only (as the ongoing G-02 test); import()/lazy()/v4Part and type imports are not initial.
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm)) {
      if (/.css$/.test(m[1])) continue;
      const next = resolve(file, m[1]);
      if (next) walk(next);
    }
  };
  walk(path.join(root, 'components/flow/task-unit/TuApp.tsx'));
  const files = [...seen].map(f => path.relative(root, f).split(path.sep).join('/'));
  assert.ok(files.includes('components/flow/task-unit/actions/gestures.ts') && files.includes('lib/flow/task-unit/actions/move-v2.ts'), 'walk reached the gestures');
  for (const lazy of ['components/flow/task-unit/actions/move-v2-drag.ts', 'components/flow/task-unit/actions/SelectBarV2.tsx',
    'components/flow/task-unit/folders/FolderDrag.tsx', 'lib/flow/task-unit/actions/move-v2-select.ts', 'lib/flow/task-unit/actions/organize.ts',
    // 폴더 고르기 v1 (G-02): the 칩 줄 + 찾기 창 and its rules load with the preview parts only (MoveSheet goes through v4Part).
    'components/flow/task-unit/line/FolderPicker.tsx', 'lib/flow/task-unit/compute/folder-picker.ts'])
    assert.equal(files.includes(lazy), false, lazy);
  const helpers = fs.readFileSync(path.join(root, 'lib/flow/task-unit/actions/move-v2.ts'), 'utf8');
  assert.equal(/^import\s/m.test(helpers), false, 'move-v2.ts imports nothing');
});

test('wiring: preview-only, 0.45 s lift guarded against writing and composing, touch long press no longer double-fires 자세히', () => {
  const read = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8');
  const gestures = read('gestures.ts'), actions = read('TaskActions.tsx'), today = read('../today/TuToday.tsx'), line = read('../line/TuLine.tsx');
  assert.ok(gestures.includes('hold=setTimeout(()=>lift(true),LONG_PRESS_MS)') && gestures.includes('canLiftLine({editing,composing,'));
  assert.ok(gestures.includes("document.addEventListener('compositionstart',compose,true)"), 'composition anywhere blocks the lift');
  assert.ok(read('move-v2-drag.ts').includes('navigator.vibrate?.(LIFT_VIBRATE_MS)'));
  assert.ok(actions.includes('...(preview && kit?{view:kit.dragView('), 'the long-press drag, ghost and labels are preview-only and lazy');
  assert.ok(actions.includes("if(e.pointerType==='touch'){stop();return;}"), 'the old 0.5 s 자세히 timer leaves fingers to the drag');
  assert.ok(actions.includes('{preview && selecting && !transfer && <SelectBarV2'));
  assert.ok(today.includes("{tab==='today' && !desktop && !store.readOnly && <button type=\"button\" className={d4.menuBtn} data-v4-select-start=\"\" onClick={actions.beginSelect}>고르기</button>}"));
  assert.ok(line.includes('{preview && !store.readOnly && <span data-tu-grip="" aria-hidden="true">⋮⋮</span>}'));
});

test('Codex r1: chosen titles stay readable, the grip never covers the 끝냄 circle, 하는 중 rows drag, the merge sheet takes taps', () => {
  const read = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8');
  const css = read('TaskActions.module.css'), line = read('../line/TuLine.tsx'), gestures = read('gestures.ts');
  // #1: the button over a chosen line stays clear; the tint is on the line, behind its text.
  assert.ok(css.includes(':global([data-tu-line] button[data-tu-select-line][aria-pressed="true"]){background:transparent}'));
  assert.ok(css.includes(':global([data-tu-line]:has(> button[data-tu-select-line][aria-pressed="true"])){background:var(--v4-tint'));
  // #2 hit order (r2: inside the line's own box): the grip is not a [data-tu-handle] (whose ⋯ rule is 44px wide). It takes
  // [start, start+width) from the line's left edge, never negative (so the list column never clips it); the line's first
  // row (.main, whose first 44px column is the 끝냄 circle) moves right by at least that much, so the two never overlap.
  assert.ok(line.includes('<span data-tu-grip="" aria-hidden="true">⋮⋮</span>') && !line.includes('data-tu-handle="" data-tu-grip'));
  const grip = css.match(/:global\(\[data-tu-grip\]\)\{display:flex[^}]*?inset-inline-start:(-?\d+)(?:px)?;top:0;\s*width:(\d+)px[^}]*user-select:none\}/);
  assert.ok(grip, 'grip box in CSS');
  const [start, width] = [Number(grip![1]), Number(grip![2])];
  assert.ok(start >= 0, 'inside the line box (' + start + 'px)');
  const shift = css.match(/:global\(\[data-tu-line\]:has\(> \[data-tu-grip\]\) > div:first-child\)\{margin-inline-start:(\d+)px\}/);
  assert.ok(shift && Number(shift[1]) >= start + width, 'the 끝냄 circle starts after the grip ends');
  const mainCol = read('../line/TuLine.module.css').match(/\.main \{ display: grid;[^}]*grid-template-columns: (\d+)px/);
  assert.ok(mainCol && Number(mainCol[1]) === 44, 'first column is 44px');
  assert.ok(Number(shift![1]) >= start + width && Number(shift![1]) + Number(mainCol![1]) > start + width, '44px 끝냄 column sits after grip without overlap');
  assert.ok(gestures.includes("const grab=(e:Event)=>{if(e.target instanceof Element && e.target.closest('[data-tu-grip]') && e.cancelable)e.preventDefault();};")
    && gestures.includes("scope.addEventListener('mousedown',grab)"), 'a grip press never starts a text selection');
  // r2 #2: the dragged folder rides below the finger, narrow, on the card's left; the place's words sit at its top right.
  const drag = read('../folders/FolderDrag.tsx');
  assert.ok(drag.includes('top: press.y + GHOST_BELOW') && drag.includes('ghost.style.top = y + GHOST_BELOW') && drag.includes('Math.min(180, Math.round(box.width * 0.45))'));
  assert.ok(css.includes(':global([data-tu-drop-label])::after{content:attr(data-tu-drop-label);position:absolute;z-index:3;inset-inline-end:8px;top:6px;'));
  assert.ok(gestures.includes("target.closest('[data-tu-handle],[data-tu-grip]')"));
  assert.ok(read('../today/PcTimePanel.tsx').includes("e.target.closest('[data-tu-handle], [data-tu-grip]')"));
  // #4: 하는 중 rows are drag sources (no swipes) with a grip.
  const ongoing = read('../today/OngoingSection.tsx');
  assert.ok(ongoing.includes('data-tu-drag={store.readOnly ? undefined : r.task.id}') && ongoing.includes('<span data-tu-grip="" aria-hidden="true">⋮⋮</span>'));
  assert.ok(gestures.includes("closest<HTMLElement>('[data-tu-line],[data-tu-drag]')") && gestures.includes('actions.selecting?.() || p.only?null:swipeAction('));
  // #3: after a drop only a card's click is swallowed, never one inside the merge sheet.
  assert.ok(read('../folders/FolderDrag.tsx').includes('!e.target.closest(CARD)) return;'));
});

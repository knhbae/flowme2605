// 끝낼 때 한 줄 v2 · 내 할 일 미니바: which checks get the bar, what it shows with the feel switch off / on, and that it stays
// out of the first load (lazy v4 chunk only).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { freshFinishClock, type FinishStorage } from '../../../../lib/flow/task-unit/compute/finish-prompt';
import type { RecordNote } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { Snack } from './preview-context';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { FinishBar, planFinishBar, finishUndoTarget } = req('./FinishBar') as typeof import('./FinishBar');

const DAY = '2026-11-30';
const task = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: '장보기', sort_key: 'M', groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'done', percent: 100, done_on: DAY, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 2, created_at: '', updated_at: '', deleted_at: null, ...over });
function makeStore(tasks: TuTask[], over: Partial<TuStore> = {}, notes: RecordNote[] = [], last: { ids: string[]; firstOpId?: string } | null = { ids: ['t1'], firstOpId: 'op-check' }): TuStore {
  return { owner: 'owner-1', deviceId: 'device-1', readOnly: false, durable: true, getTask: (id: string) => tasks.find(t => t.id === id),
    getTasks: () => tasks, getDayRecords: () => [], getRecordNotes: () => notes, peekUndo: () => last, subscribe: () => () => {}, ...over } as unknown as TuStore;
}
const memStorage = (): FinishStorage => { const m = new Map<string, string>(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); } }; };
const finishSnack = (over: Partial<Snack> = {}): Snack => ({ text: '“장보기”를 끝냈어요', undo: 'last', redoDone: 't1', finish: { taskId: 't1', day: DAY }, ...over });
const plan = (store: TuStore, s: Snack, storage = memStorage()) => planFinishBar(store, s, freshFinishClock(), { now: 10_000, storage });

test('a single check of a top-level task gets the bar, undone by that check\'s own command', () => {
  const p = plan(makeStore([task('t1')]), finishSnack());
  assert.deepEqual(p.target, { taskId: 't1', day: DAY, title: '장보기', undo: { firstOpId: 'op-check' }, redoDone: 't1' });
  const given = plan(makeStore([task('t1')], {}, [], null), finishSnack({ undo: { firstOpId: 'op-block' }, redoDone: undefined }));
  assert.deepEqual(given.target?.undo, { firstOpId: 'op-block' }, '시간표 블록: the target it was given');
});

test('no bar: a repeat round or 하위 할 일 (quiet), select-bar or record-sheet notices (no finish), read-only, no durable storage, unknown undo, not done', () => {
  const store = makeStore([task('t1')]);
  assert.equal(plan(store, finishSnack({ finish: { quiet: true } })).target, null);
  assert.equal(plan(store, { text: '2개 끝냈어요', undo: 'last' }).target, null);
  assert.equal(plan(makeStore([task('t1', { parent_id: 'p' })]), finishSnack()).target, null);
  assert.equal(plan(makeStore([task('t1')], { readOnly: true }), finishSnack()).target, null);
  assert.equal(plan(makeStore([task('t1')], { durable: false }), finishSnack()).target, null);
  assert.equal(plan(makeStore([task('t1', { status: 'open' })]), finishSnack()).target, null);
  assert.equal(plan(makeStore([task('t1', { deleted_at: 'x' })]), finishSnack()).target, null);
  assert.equal(plan(makeStore([task('t1')], {}, [], { ids: ['t1', 't2'], firstOpId: 'op' }), finishSnack()).target, null, 'last command was not this check alone');
  assert.equal(plan(makeStore([task('t1')], {}, [], { ids: ['t1'] }), finishSnack()).target, null);
  assert.equal(finishUndoTarget(makeStore([]), 't1', undefined), null);
});

test('setting off and the day off are read from this device; a burst gives the plain notice', () => {
  const store = makeStore([task('t1')]);
  const off = memStorage();
  off.setItem('flowme:tu-finish-ask:v1:owner-1', 'off');
  assert.equal(plan(store, finishSnack(), off).target, null);
  const dayOff = memStorage();
  dayOff.setItem('flowme:tu-finish-bar:v1:owner-1', JSON.stringify({ day: DAY, ignores: 3, off: true }));
  assert.equal(plan(store, finishSnack(), dayOff).target, null);
  const next = planFinishBar(store, finishSnack({ finish: { taskId: 't1', day: '2026-12-01' } }), freshFinishClock(), { now: 1, storage: dayOff });
  assert.ok(next.target, 'the next day asks again');
  const first = planFinishBar(store, finishSnack(), freshFinishClock(), { now: 1000, storage: memStorage() });
  const second = planFinishBar(store, finishSnack(), first.clock, { now: 2500, storage: memStorage() });
  assert.deepEqual([!!first.target, second.burst, second.target], [true, true, null]);
  const fallback = planFinishBar(store, finishSnack(), freshFinishClock(), { now: 1, storage: null, fallback: { day: DAY, ignores: 3, off: true } });
  assert.equal(fallback.target, null, 'no localStorage: the session copy still turns the day off');
});

const bar = (store: TuStore, feelWrite?: boolean, showInList?: () => void) => renderToStaticMarkup(React.createElement(FinishBar, {
  store, target: { taskId: 't1', day: DAY, title: '장보기', undo: { firstOpId: 'op-check' } }, end: () => {}, engaged: () => {}, notice: () => {},
  showInList, ...(feelWrite === undefined ? {} : { feelWrite }) }));

test('phone timetable immediately offers the note field, save and the completed list', () => {
  const html = bar(makeStore([task('t1')]), true, () => {});
  assert.ok(html.includes('끝낸 한 줄 남기기 (선택)') && html.includes('data-v4-finish-input'));
  assert.ok(html.includes('>저장</button>') && html.includes('목록에서 보기 ›'));
  assert.ok(!html.includes('data-v4-finish-pen') && html.includes('data-v4-finish-undo'));
});

test('switch off: no feel chips, only "✎ 한 줄"; 되돌리기 and ✕ are there', () => {
  const html = bar(makeStore([task('t1')]), false);
  assert.ok(html.includes('data-v4-finish-bar=""'));
  assert.ok(html.includes('<b class="title">장보기</b> 끝냈어요 · 한 줄 남길까요?'));
  assert.equal(html.includes('data-v4-finish-feel'), false);
  assert.ok(html.includes('data-v4-finish-pen="">✎ 한 줄</button>'));
  assert.ok(html.includes('data-v4-finish-undo="">되돌리기</button>') && html.includes('aria-label="닫기"'));
  assert.ok(html.includes('animation-duration:4000ms'), '4 s with the shrinking line');
});

test('switch on: 수월 · 적당 · 힘듦 then ✎; a line already written that day reads "✎ 한 줄 있음"', () => {
  const html = bar(makeStore([task('t1')]), true);
  assert.deepEqual([...html.matchAll(/data-v4-finish-feel="(\w+)"[^>]*>([^<]+)</g)].map(m => [m[1], m[2]]), [['easy', '수월'], ['ok', '적당'], ['hard', '힘듦']]);
  assert.ok(html.includes('끝냈어요 · 어땠어요?'));
  const noted = makeStore([task('t1')], {}, [{ target_type: 'task', target_id: 't1', day: DAY, fields: { note: '영수증 정리' }, version: 'v', device_id: 'd',
    at_ms: 1, seq: 1, created_at: '', updated_at: '', deleted_at: null }]);
  assert.ok(bar(noted, true).includes('✎ 한 줄 있음'));
  assert.ok(bar(makeStore([task('t1')], { readOnly: true }), false).includes('data-v4-finish-undo') === false, 'read-only: no 되돌리기');
});

test('first load: TuApp\'s static path never reaches the bar or its rules (lazy v4 chunk only)', () => {
  const root = path.resolve(__dirname, '../../../..');
  const seen = new Set<string>();
  const resolve = (from: string, spec: string) => {
    const base = path.resolve(path.dirname(from), spec);
    for (const c of [base, base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')])
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    return null;
  };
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
  assert.ok(files.includes('components/flow/task-unit/line/TuLine.tsx') && files.includes('components/flow/task-unit/today/preview-context.ts'), 'walk reached the line');
  for (const lazy of ['components/flow/task-unit/today/FinishBar.tsx', 'lib/flow/task-unit/compute/finish-prompt.ts', 'components/flow/task-unit/today/D4Snackbar.tsx'])
    assert.equal(files.includes(lazy), false, lazy);
  const parts = fs.readFileSync(path.join(root, 'components/flow/task-unit/today/v4-parts.ts'), 'utf8');
  assert.match(parts, /export \{ FinishAskSetting \} from '\.\/FinishBar';/);
});

test('wiring: which checks carry `finish`, and the bar takes the notice\'s place in D4Snackbar', () => {
  const root = path.resolve(__dirname, '../../../..');
  const src = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
  assert.match(src('components/flow/task-unit/line/TuLine.tsx'), /finish: sub \? \{ quiet: true \} as const : \{ taskId: id, day \}/);
  assert.match(src('components/flow/task-unit/actions/TaskActions.tsx'), /finish:sub\?\{quiet:true\} as const:\{taskId:id,day\}/);
  assert.match(src('components/flow/task-unit/today/PcTimePanel.tsx'), /finish: task\.parent_id \? \{ quiet: true \} as const : \{ taskId, day: today \}/);
  assert.match(src('components/flow/task-unit/today/OngoingSection.tsx'), /undo: 'last', finish: \{ taskId: t\.id, day: today \}/);
  assert.match(src('components/flow/task-unit/repeat/RepeatRowV4.tsx'), /finish: \{ quiet: true \} as const/);
  // Bulk finishes (고르기 막대), the record sheet's 100% and 자세히 never ask.
  for (const f of ['components/flow/task-unit/actions/SelectBarV2.tsx', 'components/flow/task-unit/today/record/RecordSlots.tsx',
    'components/flow/task-unit/today/record/RecordParts.tsx', 'components/flow/task-unit/today/TaskDetail.tsx'])
    assert.equal(/\bfinish:/.test(src(f)), false, f);
  const snackbar = src('components/flow/task-unit/today/D4Snackbar.tsx');
  assert.match(snackbar, /if \(plan\.target\) \{ setShown\(null\); setBar/);
  assert.match(snackbar, /if \(r\.announce\) present\(\{ text: FINISH_DAY_OFF_TEXT/);
  assert.match(src('components/flow/task-unit/today/TuToday.tsx'), /\{preview && !store\.readOnly && <FinishAskSetting owner=\{store\.owner\}\/>\}/);
});

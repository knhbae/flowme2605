// next14d 6 (Codex eval r3 A #10 · next14c r2): PC timetable time lines drop their extras instead of cutting words, and a
// 30–59 minute block puts 앞 일 연결 on the time line so the start time is not pushed out of the cell.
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
const { fitPieces, useBlockFit } = req('./block-fit') as typeof import('./block-fit');
const { PcTimePanel } = req('./PcTimePanel') as typeof import('./PcTimePanel');

/** A stand-in line: `need` px that always show (title, start time) plus its pieces; cut while it needs more than `width`. */
type Piece = { w: number; hidden: boolean; name: string; hasAttribute: (n: string) => boolean; getAttribute: (n: string) => string | null };
const piece = (name: string, w: number, attrs: Record<string, string>): Piece =>
  ({ name, w, hidden: false, hasAttribute: n => n in attrs, getAttribute: n => attrs[n] ?? null });
function line(width: number, need: number, pieces: Piece[], text = '') {
  return {
    width, pieces, textContent: text, isConnected: true, children: [],
    get clientWidth() { return this.width; },
    get scrollWidth() { return need + this.pieces.filter(p => !p.hidden).reduce((a, p) => a + p.w, 0); },
    querySelectorAll: () => pieces,
  };
}
const shown = (l: { pieces: Piece[] }) => l.pieces.filter(p => !p.hidden).map(p => p.name);
const fit = (l: ReturnType<typeof line>) => fitPieces(l as unknown as HTMLElement);

test('09:30 · 길이 미정 · 30%: the start time stays, 길이 미정 goes first, then the rest from the end, then the folder', () => {
  const extras = () => [piece('길이 미정', 55, { 'data-v4-fit-drop': '3' }), piece('30%', 30, { 'data-v4-fit-drop': '' }), piece('이번 주 안에', 70, { 'data-v4-fit-drop': '' })];
  // Title 80 + time 37 = 117 always shown.
  const wide = line(400, 117, extras());
  fit(wide);
  assert.deepEqual(shown(wide), ['길이 미정', '30%', '이번 주 안에'], 'room for all: nothing goes');
  const mid = line(220, 117, extras());
  fit(mid);
  assert.deepEqual(shown(mid), ['30%', '이번 주 안에'], '길이 미정 first');
  const tight = line(160, 117, extras());
  fit(tight);
  assert.deepEqual(shown(tight), ['30%'], 'then from the end');
  const none = line(120, 117, extras());
  fit(none);
  assert.deepEqual(shown(none), [], 'only the title and the start time');
  // Wider again: everything comes back and is fitted anew.
  none.width = 400;
  fit(none);
  assert.deepEqual(shown(none), ['길이 미정', '30%', '이번 주 안에']);
  // A sub line: folder · 09:15 · 이번 주 안에 · ← 08:00 냉장고 확인: the extra goes before the folder name; the start time never.
  const sub = line(180, 37 + 120, [piece('집', 30, { 'data-v4-block-folder': '' }), piece('이번 주 안에', 70, { 'data-v4-fit-drop': '' })]);
  fit(sub);
  assert.deepEqual(shown(sub), []);
  const sub2 = line(200, 37 + 120, [piece('집', 30, { 'data-v4-block-folder': '' }), piece('이번 주 안에', 70, { 'data-v4-fit-drop': '' })]);
  fit(sub2);
  assert.deepEqual(shown(sub2), ['집']);
});

const hooks = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } })
  .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
function render(fn: () => void) {
  const effects: (() => void | (() => void))[] = [];
  const prev = hooks.H;
  hooks.H = { useLayoutEffect: (e: () => void) => { effects.push(e); }, useEffect: () => {} };
  try { fn(); } finally { hooks.H = prev; }
  for (const e of effects) e();
}

test('useBlockFit: a new line is fitted by its first size report, a changed one at once, a resized one on its report', () => {
  const g = globalThis as Record<string, unknown>;
  const before = g.ResizeObserver;
  let report: ((list: { target: unknown; contentRect: { width: number } }[]) => void) | null = null;
  const observed: unknown[] = [];
  g.ResizeObserver = class { constructor(cb: never) { report = cb; } observe(el: unknown) { observed.push(el); } unobserve() {} };
  try {
    const row = line(160, 117, [piece('길이 미정', 55, { 'data-v4-fit-drop': '3' }), piece('30%', 30, { 'data-v4-fit-drop': '' })], '09:30 · 길이 미정 · 30%');
    const root = { querySelectorAll: () => [row] };
    render(() => useBlockFit({ current: root } as never, false));
    assert.deepEqual(observed, [row]);
    assert.deepEqual(shown(row), ['길이 미정', '30%'], 'not before the first size report');
    report!([{ target: row, contentRect: { width: 160 } }]);
    assert.deepEqual(shown(row), ['30%']);
    // Same words, same size: left alone. New words: fitted now.
    row.pieces.forEach(p => { p.hidden = false; });
    render(() => useBlockFit({ current: root } as never, false));
    assert.deepEqual(shown(row), ['길이 미정', '30%'], 'nothing changed, no work');
    row.textContent = '09:30 · 길이 미정 · 40%';
    render(() => useBlockFit({ current: root } as never, false));
    assert.deepEqual(shown(row), ['30%']);
    // 150% changes the words' size: fitted again.
    row.width = 400;
    render(() => useBlockFit({ current: root } as never, true));
    assert.deepEqual(shown(row), ['길이 미정', '30%']);
    // Narrower: the size report fits it.
    row.width = 120;
    report!([{ target: row, contentRect: { width: 120 } }]);
    assert.deepEqual(shown(row), []);
    assert.equal(observed.length, 1, 'observed once');
  } finally { g.ResizeObserver = before; }
});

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
  const at = html.indexOf('data-v4-time-block="' + id + '"');
  assert.ok(at >= 0, 'missing block ' + id);
  return html.slice(at, html.indexOf('</button>', at));
};

test('blocks: the extras are separate pieces after a whole start time; 45 minutes puts 앞 일 연결 on the time line', () => {
  const tasks = [
    mkTask('t-prev', '냉장고 확인', { do_time: '08:00', own_values: { duration: '30분' } }),
    mkTask('t-u', '서류 정리', { do_time: '11:30', percent: 30 }),
    mkTask('t-45', '이메일 답장', { do_time: '09:15', folder_id: 'f-home', own_values: { duration: '45분', after: 't-prev' } }),
    mkTask('t-60', '장보기 정리', { do_time: '13:00', folder_id: 'f-home', own_values: { duration: '1시간', after: 't-prev' } }),
  ];
  const pc = panel(tasks, false);
  // A 30-minute block with no length: one line, the time first and whole, then 길이 미정 (goes first) and 30%.
  assert.match(blockOf(pc, 't-u'), /<span data-v4-fit=""><span><span>서류 정리<\/span><\/span><span data-v4-time-first="">11:30<span data-v4-fit-drop="3"> · 길이 미정<\/span><span data-v4-fit-drop=""> · 30%<\/span><\/span><\/span>/);
  // 45 minutes: title, then one line 집 · 09:15 · ← 08:00 냉장고 확인 (no line of its own for the link).
  const b45 = blockOf(pc, 't-45');
  assert.equal(b45.split('data-v4-after-tail=').length - 1, 1);
  assert.match(b45, /<span data-v4-fit="" data-v4-tail-row=""><span data-v4-block-folder="">집<\/span><span>09:15<\/span><span data-v4-after-tail="prev" data-v4-after-to="t-prev">← 08:00 냉장고 확인<\/span><\/span>/);
  // An hour keeps the link on its own line between the title and the folder · time line.
  const b60 = blockOf(pc, 't-60');
  assert.ok(b60.indexOf('data-v4-after-tail="prev"') < b60.indexOf('data-v4-fit=""') && !b60.includes('data-v4-tail-row'));
  // 150%: the 45-minute block is one line with its start time whole (the title gives way); the link is hidden.
  const big = blockOf(panel(tasks, true), 't-45');
  assert.match(big, /<span data-v4-fit=""><span><span>이메일 답장<\/span><\/span><span data-v4-time-first="">09:15<\/span><\/span>/);
  assert.ok(!big.includes('data-v4-after-tail'));
});

test('CSS and wiring: the time stays whole, the link gives way first, a hidden folder leaves no dot; PcTimePanel (lazy) fits', () => {
  const css = fs.readFileSync(path.join(__dirname, 'PcTimePanel.module.css'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(css.includes('.blockRow .blockMeta[data-v4-time-first] {\n  flex: none;\n}'));
  assert.ok(css.includes('.blockSubRow > [data-v4-after-tail] {\n  flex: 0 100 auto;\n  min-width: 0;\n}'));
  assert.ok(css.includes('.blockFolderLine:not([hidden]) + .blockSub::before,'));
  assert.ok(css.includes('.blockSubRow > .blockSub + [data-v4-after-tail]::before,'));
  const src = fs.readFileSync(path.join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.ok(src.includes("import { useBlockFit } from './block-fit';") && src.includes('useBlockFit(panelRef, largeText);'));
  assert.ok(src.includes('const tailInRow = taskPriority.showTail && activeDurMin < 60;'));
  const users = fs.readdirSync(__dirname).filter(f => /\.tsx?$/.test(f) && !/\.test\./.test(f)
    && fs.readFileSync(path.join(__dirname, f), 'utf8').includes("from './block-fit'"));
  assert.deepEqual(users, ['PcTimePanel.tsx'], 'only the lazy PC panel loads it');
});

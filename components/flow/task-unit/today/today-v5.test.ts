// today v5 (묶음 4): the phone 오늘 top (오늘 · ◷ 밀린 일 N · ⋯, + round button), the one-line date head with '✓ N',
// 하는 중 open under today (3 + 'N개 더'), the empty account's first line on today, a later day's head opening its
// screen, and today's folders folding only when the person folds them (kept on this device).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { RenderBlock } from './DayBlock';

const req = createRequire(__filename);
// CSS module names come back as themselves (so markup can be checked by class); 'default' is the module itself.
const cssNames: Record<string, unknown> = new Proxy({}, { get: (_t, key) => key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key });
req.extensions['.css'] = m => { m.exports = cssNames; };
Object.assign(globalThis, { React });
const { markDonePop } = req('./done-count') as typeof import('./done-count');
const { readFoldedFolders, toggleFoldedFolder, FOLDED_FOLDERS_KEY } = req('./folder-fold') as typeof import('./folder-fold');
const { TopMenu } = req('./D4Parts') as typeof import('./D4Parts');
const { V4Days } = req('./V4Days') as typeof import('./V4Days');
const { OngoingSection } = req('./OngoingSection') as typeof import('./OngoingSection');

const TODAY = '2026-12-02';
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, m }; };
const task = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null, ...over,
});
const store = (tasks: TuTask[]) => ({ deviceId: 'd', readOnly: false, owner: 'o', getFolders: () => [], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
  getDayRecords: () => [], getRecordNotes: () => [], getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [],
  subscribe: () => () => {}, undo: async () => {}, peekUndo: () => null }) as unknown as TuStore;

test('날짜 머리에 완료 수와 설정을 두지 않고 완료 묶음이 없을 때 기록 메뉴를 연다', () => {
  const src = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.doesNotMatch(src, /<DoneCount|doneCountOn|끝낸 개수/);
  assert.match(src, /!hasDoneRows.*key:'today-record',label:'오늘의 기록 보기'/);
  const css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.root :global\(button\[data-v4-pop\]\) \{ animation: none; \}/);
});

test('the check circle pops only for a 끝냄 press, for a moment', () => {
  const attrs = new Map<string, string>();
  const button = { setAttribute: (k: string, v: string) => attrs.set(k, v), removeAttribute: (k: string) => attrs.delete(k) };
  class FakeElement { closest(sel: string) { return sel === 'button[data-tu-check][aria-pressed="false"]' ? button : null; } }
  const prior = (globalThis as { Element?: unknown }).Element;
  (globalThis as { Element?: unknown }).Element = FakeElement;
  try {
    markDonePop(new FakeElement());
    assert.equal(attrs.has('data-v4-pop'), true);
    markDonePop(null);
  } finally { (globalThis as { Element?: unknown }).Element = prior; }
});

test("today's folders fold only by hand and stay folded on this device", () => {
  const s = memory();
  assert.deepEqual([...readFoldedFolders(s)], []);
  let set = toggleFoldedFolder(readFoldedFolders(s), 'f1', s);
  assert.deepEqual([...set], ['f1']);
  assert.deepEqual(JSON.parse(s.m.get(FOLDED_FOLDERS_KEY)!), ['f1']);
  assert.deepEqual([...readFoldedFolders(s)], ['f1'], 'kept for the next visit');
  set = toggleFoldedFolder(set, 'f1', s);
  assert.deepEqual([...readFoldedFolders(s)], []);
  assert.deepEqual([...readFoldedFolders({ getItem: () => '{bad', setItem: () => {} })], [], 'broken storage: nothing folded');
  const src = fs.readFileSync(path.join(__dirname, 'TodayInlineBlock.tsx'), 'utf8');
  // 머리 3단계 v2: the folder head itself folds (v4 only), with the same storage.
  assert.match(src, /const closed = !!v4 && foldedFolders\.has\(folder\.id\) && !writingHere;/, 'a folder being written in stays open');
  assert.match(src, /if \(!closed && !body\) body = renderMixedGroup\(/);
});

test('⋯ (phone 오늘): 되돌리기 first, then 고르기 · 오늘의 기록 보기', () => {
  let closed = 0, picked = '';
  const rows = [{ key: 'select', label: '고르기', onClick: () => { picked = 'select'; } }, { key: 'today-record', label: '오늘의 기록 보기', onClick: () => { picked = 'count'; } }];
  const el = TopMenu({ store: store([]), close: () => { closed++; }, pc: false, titleOf: () => null, rows });
  const html = renderToStaticMarkup(el as React.ReactElement);
  assert.ok(html.indexOf('data-v4-undo-last') < html.indexOf('data-v4-top-row="select"'));
  assert.match(html, /data-v4-top-row="today-record"><span>오늘의 기록 보기</);
  assert.doesNotMatch(html, /role="switch"/);
  assert.doesNotMatch(renderToStaticMarkup(TopMenu({ store: store([]), close: () => {}, pc: true, titleOf: () => null }) as React.ReactElement), /data-v4-top-row/, 'PC/tablet: the menu is as before');
  void closed; void picked;
});

test('하는 중 under today: three rows, then 2개 더 · 하는 중 d 외 1 (다음 묶음 E①); rows say 오늘 기록 없음 below', () => {
  const ongoing = (id: string) => task(id, '하는 중 ' + id, { do_unit: 'none', do_date: null, ext: { ongoing: { mode: 'active', started_on: '2026-11-20', active_since: '2026-11-20' } } as TuTask['ext'] });
  const rows = ['a', 'b', 'c', 'd', 'e'].map(ongoing);
  const html = renderToStaticMarkup(React.createElement(OngoingSection, { store: store(rows), tasks: rows, folders: [], today: TODAY, writable: true, limit: 3 }));
  assert.equal((html.match(/data-v4-ongoing="/g) ?? []).length, 3);
  assert.match(html, /data-v4-ongoing-more="" aria-expanded="false">2개 더 · 하는 중 d 외 1</);
  assert.match(html, /오늘 기록 없음</);
  const all = renderToStaticMarkup(React.createElement(OngoingSection, { store: store(rows), tasks: rows, folders: [], today: TODAY, writable: true }));
  assert.equal((all.match(/data-v4-ongoing="/g) ?? []).length, 5, 'without a limit (other places) every row shows');
});

// V4Days with a render that keeps each block's head click, as TuToday's DayBlock does.
function days(tasks: TuTask[], extra: Record<string, unknown> = {}) {
  const heads = new Map<string, () => void>(), tops = new Map<string, React.ReactNode>();
  const render: RenderBlock = (block, options = {}) => {
    const key = (block.unit ?? 'day') + '/' + (block.date ?? '');
    if (options.v4?.onHead) heads.set(key, () => options.v4!.onHead({ currentTarget: null } as never));
    if (options.before) tops.set(key, options.before);
    return React.createElement('section', { 'data-test-block': key, store: store(tasks) } as Record<string, unknown>,
      options.v4?.head && !options.v4.hideHead ? React.createElement('h2', null, options.v4.head) : null, options.before ?? null,
      block.unfiled.filter(l => !l.depth).map(l => React.createElement('div', { key: l.task.id }, l.task.title)),
      // 머리 3단계 v2: today's period rows sit in today's block (beforeDone).
      options.v4?.beforeDone ?? null);
  };
  const html = renderToStaticMarkup(React.createElement(V4Days, { today: TODAY, start: TODAY, end: '2027-01-31', repeatEnd: '2026-12-30',
    blocks: buildTaskBlocks(tasks, [], TODAY), render, repeats: [], occurrences: [], paused: new Set<string>(), memoDays: new Set<string>(),
    remainingToday: 0, dayOptions: () => ({}), phone: true, ...extra } as React.ComponentProps<typeof V4Days>));
  return { html, heads };
}

test("a later day's head opens that day's screen (›) instead of a write line; today's and periods' heads are as before", () => {
  const opened: string[] = [];
  const { html, heads } = days([task('t', '오늘 일'), task('x', '모레 일', { do_date: '2026-12-04' })], { onDayScreen: (d: string) => opened.push(d) });
  assert.match(html, /모레 일/);
  heads.get('day/2026-12-04')?.();
  assert.deepEqual(opened, ['2026-12-04']);
  // 머리 3단계 v2 (12/5): a date head shows no › (no fold mark on date heads); the press still opens the day.
  assert.match(html, /<h2>[^]*?4일[^]*?<\/h2>/);
  assert.doesNotMatch(html, /dayGo|›<\/span><\/h2>/);
  const wide = days([task('x', '모레 일', { do_date: '2026-12-04' })], { phone: false, onDayScreen: (d: string) => opened.push(d) });
  assert.doesNotMatch(wide.html, /dayGo/, 'tablet/PC heads still write');
});

test('the empty account starts with a single write row', () => {
  const { html } = days([]);
  assert.match(html, /오늘 할 일을 써 보세요/);
  assert.doesNotMatch(html, /빈 곳을 눌러 할 일을 시작해요/);
  assert.doesNotMatch(html, /data-v4-empty-periods|data-v4-week-write|data-v4-today-spacer/);
  assert.equal(html.split('data-wa-start').length - 1, 1);
  const src = fs.readFileSync(path.join(__dirname, 'V4Days.tsx'), 'utf8');
  assert.match(src, /<StartLine onOpen=\{button => phone \? write\(key, button\) : openHead\(key, button\)\} \/>/, 'the phone start line writes on today at once');
});

test('TuToday (phone 오늘): 오늘 · ◷ 밀린 일 N · ⋯, one date head and [목록 | 시간표], + round button, a day screen', () => {
  const src = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  const top = src.slice(src.indexOf('data-v4-top="v5"'), src.indexOf("</header>:preview?<header"));
  assert.match(top, /className=\{v4\.lateChip\}/);
  assert.match(top, /aria-label="더 보기" data-v4-top-menu=""/);
  for (const gone of ['data-v4-select-start', 'data-v4-past-history', "'+ 할 일'"]) assert.ok(!top.includes(gone), gone + ' left the phone top');
  assert.match(src, /className=\{v4\.fab5\} data-v4-add="" data-v4-fab=""/);
  assert.match(src, /data-v4-day-screen=\{dayScreen\}/);
  assert.match(src, /\[data-v4-day-screen\] \[data-tu-place\]\[data-tu-parent-id=""\]\[data-tu-folder-id=""\] textarea\[data-tu-blank="true"\]/, '+ on a day screen writes on that day');
  const css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  assert.match(css, /\.root:has\(textarea:focus, input:focus:not\(\[data-plus-entry\] input\)\) \.fab5 \{ display: none; \}/, '+ steps aside while the keyboard is up');
});

test('ux-eval 12/9 A-T2: with the phone + shown, the list and a day screen leave room under the last row (+ 72px up, 56px tall, 16px air)', () => {
  const css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  const fab = css.match(/\.root \.fab5 \{ position: fixed; right: 16px; bottom: max\(calc\((\d+)px \+ env\(safe-area-inset-bottom\)\)[^}]*height: (\d+)px;/);
  assert.ok(fab, 'the + keeps its place and size');
  const room = css.match(/\.root:has\(\.fab5\) \.dhead5 ~ :global\(\[data-tu-scroll="days"\]\), \.root:has\(\.fab5\) \.dayScreen \{ padding-bottom: max\(calc\((\d+)px \+ env\(safe-area-inset-bottom\)\), calc\(var\(--v4-list-room, 0px\) \+ (\d+)px\)\); \}/);
  assert.ok(room, 'the room rule');
  assert.ok(Number(room![1]) >= Number(fab![1]) + Number(fab![2]) + 16, 'the last row clears the + even when the list runs to the screen bottom');
  // QA 12/9 FIX 1: a finish bar lifts the + to --v4-fab-bar-top; the room follows it (56px + 16px over the lifted +).
  assert.ok(Number(room![2]) >= Number(fab![2]) + 16, 'the last row clears the lifted + over a finish bar');
  const plain = '.dhead5 ~ :global([data-tu-scroll="days"]) { padding-bottom: max(120px, calc(var(--v4-list-room, 0px) + 16px)); }';
  assert.ok(css.includes(plain), 'without the +, the list still clears a bottom bar');
  assert.ok(css.includes('.dayScreen { padding-bottom: max(120px, calc(var(--v4-list-room, 0px) + 16px)); }'));
  assert.ok(css.indexOf(room![0]) > css.indexOf(plain), 'it wins over the plain rule');
});

test('폰 오늘 목록의 마지막 메뉴는 저장 안내가 없을 때도 + 왼쪽에 놓인다', () => {
  const css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  const fab = css.match(/\.root \.fab5 \{ position: fixed; right: (\d+)px;[^}]*width: (\d+)px;/);
  const row = css.match(/[^{}]*\[data-v4-layout="phone"\][^{}]*\[data-v4-drop-day\][^{}]*:nth-last-child\(1 of [^{}]*\{[^{}]*margin-inline-end: (\d+)px;/);
  assert.ok(fab && row, 'reserve horizontal space on the last row even at scrollTop 0');
  assert.match(row[0], /data-tu-line/);
  assert.match(row[0], /data-v4-repeat-row/);
  assert.doesNotMatch(row[0], /data-v4-snack|data-v4-fab-lifted/);
  assert.ok(Number(row[1]) >= Number(fab[1]) + Number(fab[2]) + 8);
});

test('마지막 하위 줄 뒤에 형제나 상위 목록의 다른 줄이 있으면 + 여백을 두지 않는다', () => {
  const css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  const rule = css.match(/[^{}]*\[data-v4-drop-day\][^{}]*\{\s*margin-inline-end: 80px;/)?.[0] ?? '';
  // A child list follows its parent as a sibling. Count it when selecting the last row,
  // then exclude descendants of any earlier list, including an expanded folder's pinned items.
  assert.match(rule, /:nth-last-child\(1 of :has\(\[data-tu-handle\]:enabled, \[data-tu-repeat-menu\]:enabled\)\)/);
  assert.match(rule, /:not\(\[data-tu-place\]:has\(~ \* :is\(\[data-tu-handle\], \[data-tu-repeat-menu\]\):enabled\) \*\)/);
});

test('Codex today-v5 FIX: later day heads are named 그날 보기; done blocks quiet by colour; dark settings fields; the summary row shrinks', () => {
  const verbs = new Map<string, string | undefined>();
  const render: RenderBlock = (block, options = {}) => {
    verbs.set((block.unit ?? 'day') + '/' + (block.date ?? ''), options.v4?.headVerb);
    return React.createElement('section', { store: store([]) } as Record<string, unknown>);
  };
  renderToStaticMarkup(React.createElement(V4Days, { today: TODAY, start: TODAY, end: '2027-01-31', repeatEnd: '2026-12-30',
    blocks: buildTaskBlocks([task('x', '모레 일', { do_date: '2026-12-04' })], [], TODAY), render, repeats: [], occurrences: [], paused: new Set<string>(),
    memoDays: new Set<string>(), remainingToday: 0, dayOptions: () => ({}), phone: true, onDayScreen: () => {} } as React.ComponentProps<typeof V4Days>));
  assert.equal(verbs.get('day/2026-12-04'), '그날 보기');
  const day = fs.readFileSync(path.join(__dirname, 'DayBlock.tsx'), 'utf8');
  assert.match(day, /aria-label=\{dayName\+' '\+\(v4\.headVerb\?\?'할 일 쓰기'\)\}/);
  const tt = fs.readFileSync(path.join(__dirname, 'MobileTimetable.module.css'), 'utf8'), pc = fs.readFileSync(path.join(__dirname, 'PcTimePanel.module.css'), 'utf8');
  const rule = (css: string, sel: string) => css.slice(css.indexOf(sel), css.indexOf('}', css.indexOf(sel)));
  assert.doesNotMatch(rule(tt, '.done {'), /opacity/);
  assert.match(tt, /\.done \.t \{[^}]*color: var\(--v4-ink2\)/);
  assert.doesNotMatch(rule(pc, '.blockDone {'), /opacity/);
  assert.match(rule(tt, '.adr b {'), /min-width: 0;[^}]*text-overflow: ellipsis/);
  const settings = fs.readFileSync(path.join(__dirname, '../settings/Settings.module.css'), 'utf8');
  assert.match(settings, /\.sheet select,\.sheet input\{background:var\(--v4-field,Field\);color:var\(--v4-ink,FieldText\)/);
});

test('QA 12/9 re-check: the list keeps its room over a closed finish bar until giving it back moves nothing', async () => {
  const src = fs.readFileSync(path.join(__dirname, 'bottom-space.ts'), 'utf8');
  const lift = src.slice(src.indexOf('export function useFabBarLift'), src.indexOf('export function listRoomFree'));
  assert.ok(lift.includes('holdListRoom(host, barHeight + 12)'), 'the room grows with the bar');
  assert.ok(!lift.includes("removeProperty('--v4-list-room')"), 'closing the bar (pointerdown on another row) does not drop the room');
  const { listRoomFree } = await import('./bottom-space');
  assert.equal(listRoomFree({ scrollHeight: 2000, scrollTop: 1100, clientHeight: 800 }), 100);
  assert.equal(listRoomFree({ scrollHeight: 2000, scrollTop: 1200, clientHeight: 800 }), 0, 'at the end: keep the room');
});

test('phone save notice clears the last menu and 언제 without jumping to offscreen tasks', async () => {
  const { lastTaskShift } = await import('./bottom-space');
  assert.equal(lastTaskShift({ top: 612, bottom: 656 }, 790, 621), 43);
  assert.equal(lastTaskShift({ top: 569, bottom: 613 }, 790, 621), 0, 'already clear after the first measurement');
  assert.equal(lastTaskShift({ top: 612, bottom: 656 }, 790, 716), 0, 'normal +');
  assert.equal(lastTaskShift({ top: 1212, bottom: 1256 }, 790, 621), 0, 'long list');
});

test('dismissed save notice restores only its own list movement', async () => {
  const { shiftListForSnack } = await import('./bottom-space');
  const list = Object.assign(new EventTarget(), { scrollTop: 0 });
  const scroll = (top: number) => {
    list.scrollTop = top;
    list.dispatchEvent(new Event('scroll'));
  };
  for (const [start, shift] of [[0, 135], [24, 43]]) {
    list.scrollTop = start;
    const dismiss = shiftListForSnack(list, shift);
    assert.equal(list.scrollTop, start + shift);
    list.dispatchEvent(new Event('scroll'));
    dismiss();
    assert.equal(list.scrollTop, start);
  }
  const moved = shiftListForSnack(list, 43);
  scroll(15);
  moved();
  assert.equal(list.scrollTop, 15);
  const returned = shiftListForSnack(list, 43);
  scroll(30);
  scroll(58);
  returned();
  assert.equal(list.scrollTop, 58, 'user scrolled away and back');
  const pending = shiftListForSnack(list, 43);
  list.scrollTop = 70;
  pending();
  assert.equal(list.scrollTop, 70, 'scroll event still pending');
});

// 폰 달력 날짜 누르기 (12/2 사용자 피드백 "날짜 클릭했을 때 할일쓰기가 활성화… 키보드가 올라와서 뭘 볼 수 없는"):
// GEMINI-REVIEW-PHONE-CALENDAR-TAP-20261202 + 총괄 판단, a11y-batch6 brief 3회차 1~6번. Phone only; PC keeps its rules.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  calendarDayEmpty, calendarDraftPending, calendarFolded, calendarSavedNotice, calendarWriteLabel, calendarWritePlaceholder,
} from '../../../../lib/flow/task-unit/compute/calendar-v12';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { BlockOptions } from '../today/DayBlock';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { CalendarV12 } = req('./CalendarV12') as typeof import('./CalendarV12');

const TODAY = '2026-12-02';
const read = (rel: string) => fs.readFileSync(path.join(__dirname, rel), 'utf8');

test('2·3·4·5번 rules: empty day, the write line words, folding, what counts as typed, the saved notice', () => {
  assert.equal(calendarDayEmpty({ tasks: 0, repeats: 0, periods: 0 }), true);
  assert.equal(calendarDayEmpty({ tasks: 0, repeats: 1, periods: 0 }), false, 'a repeat-only day is not empty');
  assert.equal(calendarDayEmpty({ tasks: 0, repeats: 0, periods: 2 }), false, 'a 이번 주·이번 달-only day is not empty');
  assert.equal(calendarWritePlaceholder('2026-12-05', TODAY), '12월 5일에 할 일 쓰기');
  assert.equal(calendarWritePlaceholder(TODAY, TODAY), '12월 2일에 할 일 쓰기');
  assert.equal(calendarWritePlaceholder('2026-12-01', TODAY), '12월 1일에 한 일 적기', 'a past day records what was done');
  assert.equal(calendarWriteLabel('2026-12-05', TODAY), '12월 5일에 할 일 쓰기');
  assert.equal(calendarFolded({ annual: false, writing: '2026-12-05', day: '2026-12-05', full: false }), true);
  assert.equal(calendarFolded({ annual: false, writing: null, day: '2026-12-05', full: false }), false);
  assert.equal(calendarFolded({ annual: false, writing: '2026-12-05', day: '2026-12-05', full: true }), false, '달력 전체 보기');
  assert.equal(calendarFolded({ annual: true, writing: '2026-12-05', day: '2026-12-05', full: false }), false);
  assert.equal(calendarDraftPending('장보기', ''), true, 'typed on the write line');
  assert.equal(calendarDraftPending('   ', ''), false);
  assert.equal(calendarDraftPending('보고서', '보고서'), false, 'a task focused and left as it was');
  assert.equal(calendarDraftPending('보고서 초안', '보고서'), true);
  assert.equal(calendarSavedNotice('2026-12-05'), '12/5에 저장했어요');
});

const task = (id: string, over: Partial<TuTask>): TuTask => ({
  id, parent_id: null, folder_id: null, title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null,
  origin: null, own_values: null, seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});

function renderCalendar(day: string, tasks: TuTask[], phone: boolean, repeats: TuRepeat[] = []) {
  const calls: BlockOptions[] = [];
  const g = globalThis as { window?: unknown };
  const before = g.window;
  g.window = phone ? { matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) } : undefined;
  try {
    const html = renderToStaticMarkup(React.createElement(CalendarV12, {
      day, today: TODAY, select: () => {}, tasks, folders: [], blocks: buildTaskBlocks(tasks, []), repeats, occurrences: [],
      store: { getTask: () => undefined } as unknown as TuStore,
      render: (_block, options = {}) => {
        calls.push(options);
        return React.createElement('div', { 'data-test-block': '', 'data-placeholder': options.blankPlaceholder ?? '' },
          options.v4?.head, options.v4?.headAction);
      },
    }));
    return { html, calls };
  } finally { g.window = before; }
}

test('3번 phone: an empty day shows its write line with its date and a + at its head; pressing the day writes nothing', () => {
  const { html, calls } = renderCalendar('2026-12-05', [], true);
  assert.equal(calls.length, 1, 'the empty day is drawn with its write line (no press needed)');
  assert.equal(calls[0].blankPlaceholder, '12월 5일에 할 일 쓰기');
  assert.match(html, /data-v12-write-plus=""/);
  assert.match(html, /aria-label="12월 5일에 할 일 쓰기"/);
  assert.match(html, /이 날은 비어 있습니다/);
  // The past day: the same, in its words.
  const past = renderCalendar('2026-12-01', [], true);
  assert.equal(past.calls[0].blankPlaceholder, '12월 1일에 한 일 적기');
  assert.match(past.html, /data-v12-write-plus=""/);
});

test('2번 phone: a day with only a 이번 주 task is not called empty', () => {
  const week = task('weekly', { do_unit: 'week', do_date: '2026-11-30' });
  const { html } = renderCalendar('2026-12-05', [week], true);
  assert.doesNotMatch(html, /이 날은 비어 있습니다/);
});

test("12/9 P0-3: a day showing only repeat rows is not called empty — PC and phone, one rule", () => {
  const base = { folder_id: null, time: null, memo: null, rule: { freq: 'daily' as const }, start_date: TODAY, ends: { kind: 'none' as const },
    stopped_on: null, prev_repeat_id: null, checklist: [], goal: null, notify_off: false, origin: null,
    ext: {}, delete_batch: null, groups: {}, seq: 1, created_at: '', updated_at: '', deleted_at: null };
  // 12/18 in the QA data: 산책 · 물 주기 · 체조, no task of its own.
  const repeats = ['산책', '물 주기', '체조'].map((title, i) => ({ ...base, id: 'r' + i, title })) as unknown as TuRepeat[];
  for (const phone of [false, true]) {
    const { html, calls } = renderCalendar('2026-12-18', [], phone, repeats);
    assert.equal(calls.length, 1, (phone ? 'phone' : 'PC') + ': the day is drawn (its repeat rows are inside it)');
    assert.doesNotMatch(html, /이 날은 비어 있습니다/, (phone ? 'phone' : 'PC') + ': no empty notice over its repeats');
  }
  // A truly empty day keeps the notice on the phone (PC draws nothing until pressed, as before).
  assert.match(renderCalendar('2026-12-18', [], true).html, /이 날은 비어 있습니다/);
  assert.equal(renderCalendar('2026-12-18', [], false).calls.length, 0);
});

test('PC keeps its rules: no + at the head, no dated write line, an empty day waits for a press', () => {
  const { html, calls } = renderCalendar('2026-12-05', [], false);
  assert.equal(calls.length, 0, 'as before: an empty future day opens on a press');
  assert.doesNotMatch(html, /data-v12-write-plus/);
  const filled = renderCalendar(TODAY, [task('a', {})], false);
  assert.equal(filled.calls[0].blankPlaceholder, undefined);
  assert.equal(filled.calls[0].v4?.headAction, undefined);
});

test('1·4·5·6번 phone press: no focus, the line being written is blurred (saved on its day) before the day changes', () => {
  const src = read('CalendarV12.tsx');
  const body = src.slice(src.indexOf('function pickOnPhone'), src.indexOf('function writeOnPhone'));
  assert.doesNotMatch(body, /\.focus\(/, '1·6번: a press never focuses a line');
  assert.ok(body.indexOf('active.blur()') > 0 && body.indexOf('active.blur()') < body.indexOf('select(date)'), '5번: blur (save) before the day changes');
  assert.match(body, /calendarDraftPending\(active\.value, before\)/);
  assert.match(body, /snack\(\{ text: calendarSavedNotice\(from\)/, "5번: '12/5에 저장했어요' names the day it was saved on");
  assert.match(body, /scrollTop = 0/, '1번: the day list starts at the top');
  assert.match(src, /if \(phone\) \{ pickOnPhone\(date\); return; \}/);
  // The press keeps focus where it is, so the line is still the active one when pick runs (Android moves focus on a press).
  assert.match(src, /onPointerDown=\{phone \? event => event\.preventDefault\(\) : undefined\}/);
  // 4번: writing folds the month to its week; its blur unfolds it.
  assert.match(src, /onFocusCapture=\{e => \{[\s\S]*?if \(writing !== day\) setWriting\(day\);/);
  assert.match(src, /const folded = calendarFolded\(\{ annual, writing, day, full \}\);/);
});

test('the dated write line words reach the line itself', () => {
  assert.match(read('../line/TuLine.tsx'), /placeholder=\{row \? undefined : blankPlaceholder \?\? '할 일 쓰기'\}/);
  assert.match(read('../line/TuLineList.tsx'), /blankPlaceholder=\{props\.blankPlaceholder\}/);
  assert.match(read('../today/DayBlock.tsx'), /blankPlaceholder=\{blank && base\.folder_id===scope && !base\.parent_id \? blankPlaceholder : undefined\}/);
});

// Codex int-20261202b r2 P2 (390px capture): the head's words stood one letter per line under a '+' stretched to 390px,
// and the write line said 할 일 쓰기 (preview lines take their hint from LineV21, which rewrote it).
test('r2: a preview write line shows the day\'s words where it would say 할 일 쓰기; folder and sub lines keep theirs', async () => {
  const { lineHint } = await import('../../../../lib/flow/task-unit/compute/line-input');
  const plain = { kind: 'task' as const, above: false, folder: null, leftFolder: false };
  assert.equal(lineHint(plain, '12월 5일에 할 일 쓰기', true), '12월 5일에 할 일 쓰기');
  assert.equal(lineHint({ ...plain, above: true }, '12월 5일에 할 일 쓰기', true), '12월 5일에 할 일 쓰기', 'the end of a filled day too');
  assert.equal(lineHint(plain, undefined, true), '할 일 쓰기', 'PC and other lists: as before');
  assert.equal(lineHint({ ...plain, folder: '회사' }, '12월 5일에 할 일 쓰기', true), '회사에 할 일 쓰기', 'a folder line names its folder');
  assert.equal(lineHint({ ...plain, kind: 'sub' }, '12월 5일에 할 일 쓰기', true), '하위 할 일');
  assert.equal(lineHint({ ...plain, kind: 'memo' }, '12월 5일에 할 일 쓰기', true), '메모');
  assert.match(read('../line/LineV21.tsx'), /const placeholder = lineHint\(slotNow\(\), ctx\.blankPlaceholder, !row\);/);
  assert.match(read('../line/TuLine.tsx'), /onAnchor: [^\n]*, blankPlaceholder,/, 'TuLine hands the words to LineV21');
});

test('r2: the head\'s + is a 48px button at the right, never stretched over the words', () => {
  const css = read('CalendarV12.module.css');
  const rule = /\.headSplit > \.headAdd \{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.match(rule, /width: 48px;/);
  assert.match(rule, /min-width: 48px;/);
  assert.match(rule, /min-height: 48px;/);
  assert.match(rule, /padding: 0;/);
  assert.match(rule, /flex: none;/);
  // Two classes outrank the shared '.dh > button' (one class and one element), which sets width: 100%.
  assert.match(read('../today/TuTodayV4.module.css'), /\.dh > button \{[^}]*width: 100%/);
  assert.match(css, /\.headSplit > \[data-v4-head-words\] \{[^}]*flex: 1;[^}]*min-width: 0;/);
});

test('next14c #4 (Gemini 7a): selected today circle keeps --v4-onacc number color over weekday/Saturday pressed rules', () => {
  const css = read('CalendarV12.module.css');
  assert.match(css, /\.cells button\[aria-pressed="true"\]:not\(\[data-day-tone\]\):not\(\[aria-current="date"\]\) > b \{ color: var\(--v4-accd\); \}/);
  assert.match(css, /\.cells button\[aria-pressed="true"\]\[data-day-tone="sat"\]:not\(\[aria-current="date"\]\) > b \{ color: var\(--v4-sat, var\(--fc-indigo\)\); \}/);
  assert.match(css, /\.cells button\[aria-pressed="true"\]\[aria-current="date"\] > b \{ background: var\(--v4-acc\); color: var\(--v4-onacc\); font-weight: 700; \}/);
});

test('next14c #4 (Gemini 7b): calendar right list groups folder repeats under folder heads (including repeat-only folders) without duplicates', async () => {
  const { projectRepeats } = await import('../../../../lib/flow/task-unit/repeat/projection');
  const { DayBlock } = req('../today/DayBlock') as typeof import('../today/DayBlock');
  const { RepeatList } = req('../repeat/RepeatList') as typeof import('../repeat/RepeatList');
  const folder = {
    id: 'f-read', title: '운동과 독서', parent_id: null, color: null, end_date: null,
    icon: null, pinned: false, closed_on: null, source: null, groups: {}, ext: {}, delete_batch: null,
    sort_key: 'a', seq: 1, created_at: '', updated_at: '', deleted_at: null,
  };
  const repeatA = {
    id: 'r-book', folder_id: 'f-read', title: '잠들기 전 책 읽기', time: null, memo: null,
    rule: { freq: 'daily' as const }, start_date: TODAY, ends: { kind: 'none' as const },
    stopped_on: null, prev_repeat_id: null, checklist: [], goal: null, notify_off: false, origin: null,
    ext: {}, delete_batch: null, groups: {}, seq: 1, created_at: '', updated_at: '', deleted_at: null,
  };
  const repeatB = { ...repeatA, id: 'r-walk', title: '동네 한 바퀴 걷기' };
  const repeatUnfiled = { ...repeatA, id: 'r-free', folder_id: null, title: '스트레칭' };
  const repeats = [repeatA, repeatB, repeatUnfiled];
  const store = {
    deviceId: 'd1',
    readOnly: false,
    subscribe: () => () => {},
    getTasks: () => [],
    getTask: () => undefined,
    getFolders: () => [folder],
    getRepeats: () => repeats,
    getOccurrences: () => [],
    getDayRecords: () => [],
    getRecordNotes: () => [],
    getTimeBlocks: () => [],
    getConflicts: () => [],
    getHeld: () => [],
  } as unknown as TuStore;
  const block = buildTaskBlocks([], [folder]).get('day:' + TODAY) ?? { unit: 'day' as const, date: TODAY, unfiled: [], folders: [] };
  const projected = projectRepeats(store.getRepeats(), store.getOccurrences(), TODAY, TODAY, TODAY)
    .filter(r => r.unit === 'day' && !!r.repeat.folder_id);
  const omitFolders = new Map(projected.map(r => [r.repeat.folder_id!, true]));
  const html = renderToStaticMarkup(React.createElement(DayBlock, {
    block, store, today: TODAY, editing: () => {}, menu: () => {}, moveGroup: () => {},
    menuBlock: null, childOf: null, memoId: null, onMemoClose: () => {},
    heldIds: new Set<string>(), conflicts: new Map(), showHeld: () => {}, choose: () => {},
    flowFolders: [folder], flowRepeats: projected,
    children: React.createElement(RepeatList, { store, from: TODAY, to: TODAY, unit: 'day', omitFolders, today: TODAY }),
  }));
  assert.match(html, /data-tu-folder="f-read"[\s\S]*?<h3>운동과 독서<\/h3>/, 'repeat-only folder gets a folder head');
  assert.equal((html.match(/>잠들기 전 책 읽기</g) ?? []).length, 1, 'folder repeat renders once inside its folder');
  assert.equal((html.match(/>동네 한 바퀴 걷기</g) ?? []).length, 1, 'second folder repeat renders once inside its folder');
  assert.equal((html.match(/>스트레칭</g) ?? []).length, 1, 'unfiled repeat renders once in RepeatList');
  for (const { title } of repeats) {
    assert.ok(html.includes('aria-label="「' + title + '」 끝내기"'));
    assert.ok(html.includes('aria-label="「' + title + '」 반복 할 일 메뉴"'));
  }
  assert.ok(html.indexOf('운동과 독서') < html.indexOf('잠들기 전 책 읽기'), 'folder head precedes its repeats');
  const todaySrc = read('../today/TuToday.tsx');
  assert.match(todaySrc, /const calRepeats=tab==='calendar'/, 'TuToday passes calendar folder repeats to DayBlock and omits them from RepeatList');
  assert.match(todaySrc, /omitFolders=\{calOmit\?\?/);
});

// 오늘 화면 정리 2 — D6b (TODAY2-PLAN-v3 §7): the '지난 날' door. The phone's today date head is ‹ 12월 4일 금 ✓ 2 › as a day
// screen's — ‹ opens 지난 날 (yesterday at the top), › tomorrow's day screen. The ✓ '지난 기록 보기' button is gone; the ⋯ rows
// '지난 날 보기' · '지난 기록 보기' are one row, '지난 날'. CompletedSheet stays (settings' '끝낸 기록' still opens it).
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
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { PastDays } = req('./PastDays') as typeof import('./PastDays');
const { TopMenu } = req('./D4Parts') as typeof import('./D4Parts');

const TODAY = '2026-12-04';
const src = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, 'TodayD4.module.css'), 'utf8');

test('완료 기준 1: today’s date head is ‹ date ✓ N ›; ‹ opens 지난 날, › opens tomorrow’s day screen', () => {
  const head = src.slice(src.indexOf('data-v4-today-nav=""'), src.indexOf('data-v4-phone-view={key}'));
  assert.ok(head.length > 0, 'the today group sits in the one date head, before [목록 | 시간표]');
  const order = ['data-v4-today-step="past"', 'data-v4-phone-head-host=""', '<DoneCount n={doneToday}/>', 'data-v4-today-step="next"'].map(k => head.indexOf(k));
  assert.ok(order.every(i => i >= 0) && order.every((i, n) => n === 0 || order[n - 1] < i), '‹ · date · ✓ N · › in that order: ' + order);
  assert.ok(head.includes('aria-label="지난 날" onClick={openPast}>‹</button>'));
  assert.ok(head.includes('aria-label="내일" onClick={()=>openDayScreen(addDays(today,1))}>›</button>'));
  assert.ok(src.includes('<div className={d4.todayNav} data-v4-today-nav="" hidden={ttOn || !!dayScreen}>'), 'not on the timetable, not on a day screen (that has its own ‹ date ›)');
  assert.ok(src.includes('function openPast(){setDayScreen(null);setCompact(false);setPast(true);}'));
  // A day screen keeps its own ‹ date ›; ‹ from tomorrow comes back to today (openDayScreen of today).
  assert.ok(src.includes('<button type="button" aria-label="앞 날" onClick={()=>openDayScreen(addDays(dayScreen,-1))}>‹</button>'));
});

test('완료 기준 1: 지난 날 opens with yesterday at the top', () => {
  const t = (id: string, day: string): TuTask => ({ id, parent_id: null, folder_id: null, title: id, sort_key: id, groups: {}, ext: {}, delete_batch: null,
    do_unit: 'day', do_date: day, do_time: null, memo: null, status: 'done', percent: 100, done_on: day, due_date: null, wait_since: null,
    first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, seq: 1,
    created_at: '', updated_at: '', deleted_at: null } as TuTask);
  const tasks = [t('그저께 일', '2026-12-02'), t('어제 일', '2026-12-03'), t('지난주 일', '2026-11-27')];
  const store = { owner: 'd6b', deviceId: 'device-1', readOnly: false, getFolders: () => [], getTasks: () => tasks, getTask: (id: string) => tasks.find(x => x.id === id),
    getDayRecords: () => [], getRecordNotes: () => [], getRepeats: () => [], getOccurrences: () => [], getDayMemos: () => [], getConflicts: () => [],
    getTimeBlocks: () => [], subscribe: () => () => {}, subscribeTask: () => () => {}, subscribeStatus: () => () => {} } as unknown as TuStore;
  const html = renderToStaticMarkup(React.createElement(PastDays, { store, tasks, today: TODAY, overdue: 0, openOverdue: () => {},
    history: new Map(), memos: new Map(), percentOn: () => null }));
  const at = (day: string) => html.indexOf('data-tu-past-day="' + day + '"');
  assert.ok(at('2026-12-03') >= 0 && at('2026-12-03') < at('2026-12-02') && at('2026-12-02') < at('2026-11-27'), 'newest first: ' + [at('2026-12-03'), at('2026-12-02'), at('2026-11-27')]);
  assert.ok(html.indexOf('>어제<') > at('2026-12-03') && html.indexOf('>어제<') < at('2026-12-02'), 'the top day says 어제');
});

test('완료 기준 2: no ✓ icon and no 지난 기록 보기 row; the ⋯ row 지난 날 opens the same screen', () => {
  assert.ok(!src.includes('data-v4-past-history') && !src.includes('pastHistoryBtn') && !src.includes('지난 기록 보기'));
  assert.ok(!css.includes('pastHistoryBtn'), 'its styles are gone too');
  // 머리 3단계 v2 r1: the menu rows are on the today tab of every screen size (PC gets the folder 'N건 옮기기' rows only).
  const rows = src.slice(src.indexOf("rows={tab==='today'?["), src.indexOf(']:undefined}/>}'));
  assert.ok(rows.includes("...(!wide?[{key:'past',label:'지난 날',onClick:openPast},"));
  assert.ok(!rows.includes("key:'history'") && !rows.includes('지난 날 보기'));
  const html = renderToStaticMarkup(React.createElement(TopMenu, { store: { readOnly: false } as unknown as TuStore, close: () => {}, pc: false, titleOf: () => null,
    rows: [{ key: 'select', label: '고르기', onClick: () => {} }, { key: 'past', label: '지난 날', onClick: () => {} }] }));
  assert.equal((html.match(/data-v4-top-row="past"/g) ?? []).length, 1);
  assert.match(html, /data-v4-top-row="past"[^>]*>[^]*?지난 날/);
  // CompletedSheet stays: settings' 끝낸 기록 (and non-preview accounts) still open it. PC keeps its 지난 날 보기 › row.
  assert.ok(src.includes("{sheet==='completed' && <CompletedSheet"));
  assert.ok(src.includes('preview && wide && <button type="button" className={v4.pastRow0}'));
});

test('styles: ‹ › are 44px touch targets with existing tokens only; the date keeps its room at 375px', () => {
  const rule = (sel: string) => css.slice(css.indexOf(sel), css.indexOf('}', css.indexOf(sel)) + 1);
  const step = rule('.dayStep.dayStep {');
  assert.match(step, /width: 44px; min-width: 44px; height: 44px; min-height: 44px;/);
  assert.match(step, /color: var\(--v4-ink2\)/);
  assert.match(rule('.dayStep:active {'), /background: var\(--v4-press\)/);
  assert.match(rule('.todayNav:not([hidden]) {'), /gap: 0; flex: 0 0 auto; max-width: 100%; min-width: 0;/);
  assert.match(rule('.todayNav > :global([data-v4-phone-head-host]) {'), /min-width: 0;/);
  for (const sel of ['.todayNav', '.dayStep']) {
    const block = css.slice(css.indexOf(sel), css.indexOf('/* ----', css.indexOf(sel)));
    assert.doesNotMatch(block, /#[0-9a-f]{3,8}\b|rgba?\(/i, sel + ': no new colours');
  }
});

/**
 * 오늘 화면 정리 2 — D4 밀린 일 세 갈래 (TODAY2-PLAN-v3 §1, mockup style-mockup/today2-v3.html s1a/s1c/s1d/s1e), rendered
 * with react-dom/server and a store stand-in like daily/overdue-flow-panel.test.tsx.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { overdueList } from '../../../../lib/flow/task-unit/compute/overdue';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy({}, { get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key) });
req.extensions['.css'] = (m) => { m.exports = cssNames; };
(globalThis as { React?: typeof React }).React = React;
const { YesterdayAsk, LateDueRows, MissedRepeatsBanner } = req('./TodayV14Parts') as typeof import('./TodayV14Parts');
const { OverduePanel } = req('../daily/OverduePanel') as typeof import('../daily/OverduePanel');
const { useOverdue } = req('../daily/overdue-core') as typeof import('../daily/overdue-core');
const { PreviewContext } = req('./preview-context') as typeof import('./preview-context');
const { missedRepeatLineText, planMissedRepeats, undatedNotice } = req('../v14-view') as typeof import('../v14-view');

function task(id: string, title: string, over: Partial<TuTask> = {}): TuTask {
  return { id, parent_id: null, folder_id: 'f-work', title, sort_key: 'a' + id, groups: {}, ext: {}, delete_batch: null, do_unit: 'day',
    do_date: '2026-12-03', do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null, wait_since: null, first_date: null,
    postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, seq: 2,
    created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null, ...over } as TuTask;
}
function folder(id: string, title: string, importId: string | null = null): TuFolder {
  return { id, parent_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null, color: 'indigo', icon: 'folder', end_date: null, pinned: false,
    closed_on: null, source: importId ? { import_id: importId } : null, seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null };
}
function repeat(id: string, title: string, over: Partial<TuRepeat> = {}): TuRepeat {
  return { id, folder_id: 'f-home', title, memo: null, time: null, checklist: [], rule: { freq: 'weekly', weekdays: [4] }, start_date: '2026-11-20',
    ends: { kind: 'none' }, notify_off: false, stopped_on: null, prev_repeat_id: null, ext: {}, delete_batch: null, origin: null, own_values: {}, groups: {},
    seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null, ...over } as TuRepeat;
}
function done(repeat_id: string, day: string): TuOccurrence {
  return { repeat_id, day, status: 'done', percent: 100, time: null, done_on: day, title_snapshot: repeat_id, done_item_ids: [], detached_task_id: null,
    memo: null, ext: {}, at_ms: 0, device_id: 'd', seq: 1, created_at: day + 'T00:00:00Z', updated_at: day + 'T00:00:00Z', deleted_at: null } as TuOccurrence;
}
const folders = [folder('f-work', '회사'), folder('f-home', '집'), folder('f-move', '이사 준비', 'imp-1')];
function fakeStore(tasks: TuTask[], repeats: TuRepeat[] = [], occurrences: TuOccurrence[] = []): TuStore {
  const noop = () => () => {};
  return { owner: 'd4', deviceId: 'dev1', readOnly: false, getTask: (id: string) => tasks.find(t => t.id === id), getTasks: () => tasks,
    getFolders: () => folders, getRepeats: () => repeats, getOccurrences: () => occurrences, getTimeBlocks: () => [], subscribe: noop, subscribeTask: noop,
    subscribeStatus: noop, canUndoCommand: () => false, commitOps: async () => {}, setDone: async () => {}, undo: async () => {} } as unknown as TuStore;
}
const preview = (node: React.ReactElement) => renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true }, node));

// s1a: two one-off tasks from 12/3 (no due), one late due (12/2), one Flow step from 12/3.
const report = task('report', '분기 보고서 표 정리');
const laundry = task('laundry', '세탁소 맡기기', { folder_id: 'f-home' });
const tax = task('tax', '세금 신고 서류 내기', { do_date: '2026-12-01', due_date: '2026-12-02' });
const step = task('step', '업체 견적 받기', { folder_id: 'f-move' });
const all = [report, laundry, tax, step];

function probe(today: string, splitOn = true) {
  let out: ReturnType<typeof useOverdue> | null = null;
  function Probe() { out = useOverdue(fakeStore(all), today, undefined, splitOn); return null; }
  renderToStaticMarkup(React.createElement(Probe));
  return out as unknown as ReturnType<typeof useOverdue>;
}

test('완료 기준 1 (useOverdue): 12/4 오늘 맨 위에서 묻는 일(어제 Flow 단계 포함)은 밀린 일 칩 수에서 빠지고, 12/5에는 칩에만 있다 (next14c #5)', () => {
  const d4 = probe('2026-12-04');
  assert.deepEqual(d4.ask.map(i => i.id).sort(), ['laundry', 'report', 'step'], 'yesterday Flow step joins 어제 못 한 일 with no duplication');
  assert.deepEqual(d4.due.map(i => i.id), ['tax']);
  assert.deepEqual(d4.items.map(i => i.id), [], 'no duplication with 밀린 일');
  assert.equal(d4.total, 0);
  const d5 = probe('2026-12-05');
  assert.deepEqual(d5.ask, []);
  assert.deepEqual(d5.items.map(i => i.id).sort(), ['laundry', 'report', 'step']);
  assert.equal(d5.total, 3, "mockup s1c: '밀린 일' holds all three tasks from 12/5 on");
  const off = probe('2026-12-04', false);
  assert.equal(off.total, 4, 'split off (not V14 preview): as before');
  assert.deepEqual([off.ask, off.due], [[], []]);
});

test('D4 후속: 놓친 반복은 \'밀린 일 N\' 칩 수와 밀린 일 목록에 없고, \'놓친 반복 N ›\' 한 줄에만 있다 (s1c \'밀린 일 2\')', () => {
  // 점심 산책 (Thursdays, from 11/20): 11/26 done, 12/3 missed.
  const walk = repeat('walk', '점심 산책');
  const occ = [done('walk', '2026-11-26')];
  const run = (today: string, splitOn = true) => {
    let out: ReturnType<typeof useOverdue> | null = null;
    function Probe() { out = useOverdue(fakeStore([report, laundry, tax], [walk], occ), today, undefined, splitOn); return null; }
    renderToStaticMarkup(React.createElement(Probe));
    return out as unknown as ReturnType<typeof useOverdue>;
  };
  const d5 = run('2026-12-05');
  assert.deepEqual(d5.items.map(i => i.id).sort(), ['laundry', 'report'], 'the two one-off tasks only');
  assert.equal(d5.total, 2, "mockup s1c: '밀린 일 2' without the missed repeat");
  assert.ok(![...d5.items, ...d5.older, ...d5.ask, ...d5.due].some(i => i.kind === 'repeat'));
  // The panel does not list it either.
  const panel = preview(React.createElement(OverduePanel, { store: fakeStore([report, laundry, tax], [walk], occ), today: '2026-12-05', model: d5 }));
  assert.ok(!panel.includes('점심 산책'), panel);
  assert.ok(panel.includes('분기 보고서 표 정리'));
  // The quiet line still shows it, and which days count as missed did not change.
  const line = preview(React.createElement(MissedRepeatsBanner, { store: fakeStore([], [walk], occ), repeats: [walk], occurrences: occ, today: '2026-12-05' }));
  assert.ok(line.includes('놓친 반복 1'), line);
  assert.deepEqual(planMissedRepeats([walk], occ, '2026-12-05').groups[0].missedDays, ['2026-12-03']);
  // Split off (not the V14 preview): as before, it counts.
  const off = run('2026-12-05', false);
  assert.equal(off.total, 4, 'the two one-offs, the late due one and the missed repeat');
  assert.ok(off.items.some(i => i.kind === 'repeat' && i.id === 'walk'));
});

test('완료 기준 1 (화면): \'어제 못 한 일 2\' 묶음에 [오늘로][날짜 빼기]와 안내 한 줄 (s1a)', () => {
  const html = preview(React.createElement(YesterdayAsk, { store: fakeStore(all), items: [{ id: 'report' }, { id: 'laundry' }], folders, today: '2026-12-04' }));
  assert.ok(html.includes('어제 못 한 일 2'), html);
  assert.ok(html.includes('<span>12/3</span>'), 'yesterday on the right');
  assert.ok(html.includes('분기 보고서 표 정리') && html.includes('세탁소 맡기기'));
  assert.ok(html.includes('>회사<') && html.includes('>집<'), 'folder name under the title');
  assert.equal((html.match(/>오늘로</g) ?? []).length, 2);
  assert.equal((html.match(/>날짜 빼기</g) ?? []).length, 2);
  assert.ok(html.includes('오늘만 물어요. 그냥 두면 내일부터 &#x27;밀린 일&#x27;에만 있어요'), html);
  assert.ok(!html.includes('aria-pressed'), 'no check circle in the ask box (s1a)');
  // Done or gone in the meantime: nothing to ask.
  assert.equal(preview(React.createElement(YesterdayAsk, { store: fakeStore([{ ...report, status: 'done' }]), items: [{ id: 'report' }], folders, today: '2026-12-04' })), '');
  // A period task says which period it was.
  const week = task('week', '보고서 초안', { do_unit: 'week', do_date: '2026-11-23' });
  const weekHtml = preview(React.createElement(YesterdayAsk, { store: fakeStore([week]), items: [{ id: 'week' }], folders, today: '2026-11-30' }));
  assert.ok(weekHtml.includes('지난주 안에 · 회사'), weekHtml);
});

test('[날짜 빼기] 토스트 문구는 시안 s1e 그대로', () => {
  assert.equal(undatedNotice('세탁소 맡기기'), "'세탁소 맡기기' 날짜를 뺐어요. 폴더 탭 '날짜 없는 일'에 있어요");
});

test('완료 기준 2 (화면): 지난 날짜의 마감 지난 일은 오늘 맨 위 줄에 \'마감 12/2 · 2일 지남\' (s1a)', () => {
  const today = task('today-late', '오늘 줄에 있는 일', { do_date: '2026-12-04', due_date: '2026-12-03' });
  const html = preview(React.createElement(LateDueRows, { store: fakeStore([tax, today]), items: [{ id: 'tax' }, { id: 'today-late' }], tasks: [tax, today], folders, today: '2026-12-04' }));
  assert.ok(html.includes('세금 신고 서류 내기'), html);
  assert.ok(html.includes('마감 12/2 · 2일 지남'));
  assert.ok(html.includes('data-v14-due-late=""'));
  assert.ok(html.includes('aria-label="끝냄"'), 'it can be checked here until done');
  assert.ok(!html.includes('오늘 줄에 있는 일'), 'a task on today keeps its own line (the line shows the same words)');
  const later = preview(React.createElement(LateDueRows, { store: fakeStore([tax]), items: [{ id: 'tax' }], tasks: [tax], folders, today: '2026-12-05' }));
  assert.ok(later.includes('마감 12/2 · 3일 지남'), 'still there the next day');
  const finished = { ...tax, status: 'done' as const };
  assert.equal(preview(React.createElement(LateDueRows, { store: fakeStore([finished]), items: [{ id: 'tax' }], tasks: [finished], folders, today: '2026-12-05' })), '');
});

test('완료 기준 3: 놓친 반복은 1개여도 조용한 한 줄 \'놓친 반복 1 · 점심 산책 12/3 ›\', 다음 날부터 \'놓친 반복 1 ›\'', () => {
  const walk = repeat('walk', '점심 산책');
  const occ = [done('walk', '2026-11-26')];
  const d4 = preview(React.createElement(MissedRepeatsBanner, { store: fakeStore([], [walk], occ), repeats: [walk], occurrences: occ, today: '2026-12-04' }));
  assert.ok(d4.includes('놓친 반복 1 · 점심 산책 12/3'), d4);
  assert.ok(d4.includes('›'));
  assert.ok(d4.includes('data-v14-missed-line=""') && d4.includes('aria-haspopup="dialog"'), 'a tap opens the existing sheet');
  assert.ok(!d4.includes('한 번 했음') && !d4.includes('넘기기'), 'no big card: the buttons are in the sheet');
  const d5 = preview(React.createElement(MissedRepeatsBanner, { store: fakeStore([], [walk], occ), repeats: [walk], occurrences: occ, today: '2026-12-05' }));
  // 12/4 피드백: an older miss still names the repeat and its day.
  assert.ok(d5.includes('놓친 반복 1 · 점심 산책 12/3</span>'), d5);
  // The plan and its ops are unchanged (planMissedRepeats); the text only reads it.
  const plan = planMissedRepeats([walk], occ, '2026-12-04');
  assert.equal(plan.totalRepeats, 1);
  assert.equal(missedRepeatLineText(plan, '2026-12-04'), '놓친 반복 1 · 점심 산책 12/3');
  assert.equal(missedRepeatLineText(plan, '2026-12-05'), '놓친 반복 1 · 점심 산책 12/3');
  assert.equal(missedRepeatLineText({ totalRepeats: 0, groups: [] }, '2026-12-05'), '놓친 반복 0');
});

test('연결: 오늘 맨 위 어제 못 한 일 → 마감 지난 일, 놓친 반복은 접힌 줄 아래 한 줄; 줄 자체도 마감 지남을 말한다', () => {
  const src = (p: string) => readFileSync(join(__dirname, p), 'utf8');
  const today = src('TuToday.tsx');
  assert.ok(today.includes('useOverdue(store,today,paused,V14_UI && preview)'), 'the split is on for V14 preview only');
  assert.ok(today.indexOf('<YesterdayAsk ') < today.indexOf('<LateDueRows ') && today.indexOf('<LateDueRows ') < today.indexOf('<DueSoonPastRows '));
  assert.match(today, /todayEnd=\{V14_UI\?<MissedRepeatsBanner /);
  // 12/4 rule A R1: the fold filter moved to compute/workspace.ts foldDueTasks (it also counts 하위 할 일 with a due).
  assert.ok(today.includes('foldDueTasks(listed,today,V14_UI)') && src('../../../../lib/flow/task-unit/compute/workspace.ts').includes('if(v14Ui && row.due_date<today)return false;'), 'a late due leaves the folded row (shown on today instead)');
  const days = src('V4Days.tsx');
  // 머리 3단계 v2: the missed-repeats line still follows the folded row, now inside today's block (phone and PC).
  assert.ok(days.includes('{foldRow()}{todayEnd}'), 'after the folded row');
  assert.ok(src('../line/TuLine.tsx').includes('v14Due ?? v14Late ??'), "a line on its own day reads '마감 12/2 · 2일 지남' too");
});

test('밀린 일 화면 줄: 한 번짜리 일 앞에 [오늘로][날짜 빼기], Flow 단계·반복은 그대로 (s1d)', () => {
  const model = { ...overdueList(all, '2026-12-05'), split: true };
  const html = preview(React.createElement(OverduePanel, { store: fakeStore(all), today: '2026-12-05', model }));
  assert.ok(html.includes('data-overdue-today="report"') && html.includes('data-overdue-undate="report"'), html);
  assert.ok(html.includes('data-overdue-today="laundry"'));
  assert.ok(html.indexOf('data-overdue-today="report"') < html.indexOf('>끝냄<', html.indexOf('data-overdue-today="report"')), 'the two buttons come first');
  assert.ok(html.includes('날짜가 지났고 마감이 없는 일이에요. 하나씩 정하거나 그냥 두세요.'));
});

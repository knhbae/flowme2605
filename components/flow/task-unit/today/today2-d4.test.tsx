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
const { YesterdayAsk, LateDueRows, MissedRepeatsBanner, BusyTodayOverdue } = req('./TodayV14Parts') as typeof import('./TodayV14Parts');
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
  assert.ok(today.indexOf('<BusyTodayOverdue ') >= 0 && today.indexOf('<BusyTodayOverdue ') < today.indexOf('<DueSoonPastRows '));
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

test('next14c 2차 C (바쁜 오늘): 임계치(보통 4 / 150% 2), 한쪽 0 칩, 지난 일 N 펼침, 폰 바텀시트 / PC 420px 패널, 5초 일괄 알림, 중립색, 사이 안내 제거', () => {
  const {
    BUSY_TODAY_BULK_TOAST_MS, busyTodayChipLabel, busyTodayInlineHeading, defaultBusyTodayTab, shouldCollapseBusyToday,
  } = req('../../../../lib/flow/task-unit/compute/busy-today') as typeof import('../../../../lib/flow/task-unit/compute/busy-today');

  // Threshold: 4 at 100%, 2 at 150%
  assert.equal(shouldCollapseBusyToday(2, 1, false), false);
  assert.equal(shouldCollapseBusyToday(2, 2, false), true);
  assert.equal(shouldCollapseBusyToday(1, 0, true), false);
  assert.equal(shouldCollapseBusyToday(1, 1, true), true);
  assert.equal(BUSY_TODAY_BULK_TOAST_MS, 5000, 'bulk move undo toast lasts 5 seconds');

  // Chip label: both sides, single side, 0 hidden
  assert.equal(busyTodayChipLabel(14, 23), '어제 못 한 일 14 · 지난 마감 23');
  assert.equal(busyTodayChipLabel(3, 0), '어제 못 한 일 3');
  assert.equal(busyTodayChipLabel(0, 5), '지난 마감 5');
  assert.equal(busyTodayChipLabel(0, 0), null);
  assert.equal(busyTodayInlineHeading(2, 1), '지난 일 3');
  assert.equal(defaultBusyTodayTab(0, 4), 'over');
  assert.equal(defaultBusyTodayTab(2, 4), 'yest');

  const y1 = task('y1', '어제 일 1');
  const y2 = task('y2', '어제 일 2', { folder_id: 'f-home' });
  const y3 = task('y3', '어제 일 3');
  const d1 = task('d1', '지난 마감 1', { do_date: '2026-12-01', due_date: '2026-12-02' });
  const d2 = task('d2', '지난 마감 2', { do_date: '2026-12-01', due_date: '2026-12-01' });
  const five = [y1, y2, y3, d1, d2];

  // Combined 3 (<=3 at 100%) -> inline expanded with unified '지난 일 3' and '어제' meta
  const inlineHtml = preview(React.createElement(BusyTodayOverdue, {
    store: fakeStore([y1, y2, d1]),
    askItems: [{ id: 'y1' }, { id: 'y2' }],
    dueItems: [{ id: 'd1' }],
    tasks: [y1, y2, d1],
    folders,
    today: '2026-12-04',
    largeText: false,
  })).replace(/<!-- -->/g, '');
  assert.ok(inlineHtml.includes('data-v14-busy-inline="3"') && inlineHtml.includes('<b>지난 일 3</b>'));
  assert.ok(inlineHtml.includes('어제 · 회사') && inlineHtml.includes('어제 · 집'), 'yesterday rows show 어제 meta');
  assert.ok(inlineHtml.includes('class="info busyLate"') && !inlineHtml.includes('infoLate'), 'late due uses neutral tone, not red');

  // Same 3 items at 150% (>=2) -> collapsed chip!
  const largeChipHtml = preview(React.createElement(BusyTodayOverdue, {
    store: fakeStore([y1, y2, d1]),
    askItems: [{ id: 'y1' }, { id: 'y2' }],
    dueItems: [{ id: 'd1' }],
    tasks: [y1, y2, d1],
    folders,
    today: '2026-12-04',
    largeText: true,
  })).replace(/<!-- -->/g, '');
  assert.ok(largeChipHtml.includes('data-v14-busy-chip=""') && largeChipHtml.includes('어제 못 한 일 <b class="busyChipNum">2</b>'));
  assert.ok(largeChipHtml.includes('지난 마감 <b class="busyChipNum">1</b>'));

  // One side 0 -> chip shows ONLY the non-zero side
  const onlyDueHtml = preview(React.createElement(BusyTodayOverdue, {
    store: fakeStore([d1, d2]),
    askItems: [],
    dueItems: [{ id: 'd1' }, { id: 'd2' }],
    tasks: [d1, d2],
    folders,
    today: '2026-12-04',
    largeText: true,
  })).replace(/<!-- -->/g, '');
  assert.ok(onlyDueHtml.includes('지난 마감 <b class="busyChipNum">2</b>') && !onlyDueHtml.includes('어제 못 한 일'));

  // Combined 0 -> renders empty (chip disappears)
  assert.equal(preview(React.createElement(BusyTodayOverdue, {
    store: fakeStore([]),
    askItems: [],
    dueItems: [],
    tasks: [],
    folders,
    today: '2026-12-04',
  })), '');

  // Phone bottom sheet: 2 tabs, [오늘로][날짜 빼기], bulk '어제 일 모두 오늘로', in-sheet toast
  const phoneSheet = preview(React.createElement(BusyTodayOverdue, {
    store: fakeStore(five),
    askItems: [{ id: 'y1' }, { id: 'y2' }, { id: 'y3' }],
    dueItems: [{ id: 'd1' }, { id: 'd2' }],
    tasks: five,
    folders,
    today: '2026-12-04',
    wide: false,
    largeText: false,
    initialOpen: true,
    initialTab: 'yest',
    initialToast: { text: '어제 일 3개를 오늘로 옮겼어요.', undo: { firstOpId: 'op1' } },
  })).replace(/<!-- -->/g, '');
  assert.ok(phoneSheet.includes('data-v14-busy-sheet="phone"') && phoneSheet.includes('<h3>밀린 일 정리</h3>'));
  assert.ok(phoneSheet.includes('data-v14-busy-tab="yest"') && phoneSheet.includes('data-v14-busy-tab="over"'));
  assert.ok(phoneSheet.includes('data-v14-busy-bulk-today=""') && phoneSheet.includes('어제 일 모두 오늘로'));
  assert.ok(phoneSheet.includes('data-v14-busy-toast=""') && phoneSheet.includes('되돌리기'));

  // Late due tab: check circle = complete (aria-pressed="false"), plus [오늘로] and [날짜 빼기]
  const dueTabHtml = preview(React.createElement(BusyTodayOverdue, {
    store: fakeStore(five),
    askItems: [{ id: 'y1' }, { id: 'y2' }, { id: 'y3' }],
    dueItems: [{ id: 'd1' }, { id: 'd2' }],
    tasks: five,
    folders,
    today: '2026-12-04',
    wide: true,
    largeText: false,
    initialOpen: true,
    initialTab: 'over',
  })).replace(/<!-- -->/g, '');
  assert.ok(dueTabHtml.includes('data-v14-busy-sheet="pc"'), 'PC opens 420px right side panel');
  assert.ok(dueTabHtml.includes('data-v14-busy-due-check="d1"') && dueTabHtml.includes('aria-pressed="false"'));
  assert.ok(dueTabHtml.includes('data-v14-due-today="d1"') && dueTabHtml.includes('data-v14-due-undate="d1"'));
  assert.ok(!dueTabHtml.includes('data-v14-busy-bulk-today'), 'bulk yesterday button hidden on late due tab');

  // CSS & source invariants: PC 420px panel, neutral late color, wrappable 150% toast, WriteGuide removed
  const v14Css = readFileSync(join(__dirname, '../v14-ui.module.css'), 'utf8');
  assert.ok(v14Css.includes('.busySidePanel') && v14Css.includes('width: 420px;'), 'PC panel width 420px');
  assert.ok(v14Css.includes('.busyToast') && v14Css.includes('flex-wrap: wrap;') && v14Css.includes('overflow-wrap: anywhere;'), 'in-sheet toast wraps cleanly at 150%');
  assert.ok(v14Css.includes('.busyLate') && !v14Css.slice(v14Css.indexOf('.busyLate'), v14Css.indexOf('}', v14Css.indexOf('.busyLate'))).includes('red'));
  const { WriteGuide } = req('./write-anywhere') as typeof import('./write-anywhere');
  assert.equal(renderToStaticMarkup(React.createElement(WriteGuide, { show: true, writing: false, gapWrites: 0 })), '', '할 일 사이를 누르면… tip line removed');
});

test('next14c r2 #4/#5: 서버 확인 뒤 성공·400/503 롤백·명령 단위 되돌리기·날짜 없는 지난 마감 버튼 숨김·작업영역 150% 감지', async () => {
  const { waitForBusyCommand, revertFailedBusyCommand, BusyTodayOverdue } = req('./TodayV14Parts') as typeof import('./TodayV14Parts');
  const { overdueMoveOps } = await import('../../../../lib/flow/task-unit/compute/overdue');
  const { canUndateTask } = await import('../../../../lib/flow/task-unit/compute/busy-today');
  const { isLargeTextScale } = await import('../../../../lib/flow/task-unit/compute/time-block-ui');
  const { newOpId, newTaskId } = await import('../../../../lib/flow/task-unit/model/ids');
  const { TuMemoryBackend } = await import('../../../../lib/flow/task-unit/server/memory-backend');
  const { createTuStore } = await import('../../../../lib/flow/task-unit/store/create-store');
  const { memoryDatabase } = await import('../../../../lib/flow/task-unit/store/idb');

  const TODAY = '2026-12-06';
  const YEST = '2026-12-05';
  const owner = 'owner-r2-busy';
  let clock = Date.parse('2026-12-06T05:00:00Z');
  let mode: 'ok' | '400' | '503' = 'ok';
  const backend = new TuMemoryBackend([owner], () => clock);
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    autoSync: false,
    tabs: {},
    now: () => clock,
    online: () => true,
    transport: async req => {
      if (req.kind === 'apply' && mode === '400') return { ok: false, reason: 'invalid' as const };
      if (req.kind === 'apply' && mode === '503') return { ok: false, reason: 'unavailable' as const };
      return backend.handle(owner, req);
    },
    wait: async () => {},
  });

  try {
    const tYest = newTaskId();
    const tDueDated = newTaskId();
    const tDueUndated = newTaskId();
    const tOther = newTaskId();
    await store.putTask(tYest, { title: '어제 일', do_unit: 'day', do_date: YEST, folder_id: null, sort_key: 'A' });
    await store.putTask(tDueDated, { title: '날짜 있는 지난 마감', do_unit: 'day', do_date: '2026-12-02', due_date: '2026-12-03', folder_id: null, sort_key: 'B' });
    await store.putTask(tDueUndated, { title: '날짜 없는 지난 마감', do_unit: 'none', do_date: null, due_date: '2026-12-03', folder_id: null, sort_key: 'C' });
    await store.putTask(tOther, { title: '오늘 다른 일', do_unit: 'day', do_date: TODAY, folder_id: null, sort_key: 'D' });
    await store.flush();

    // 1) 지난 마감 '날짜 빼기': 날짜 없는 지난 마감은 버튼 미표시, 날짜 있는 지난 마감만 표시
    assert.equal(canUndateTask(store.getTask(tDueDated)!), true);
    assert.equal(canUndateTask(store.getTask(tDueUndated)!), false);
    const overHtml = preview(React.createElement(BusyTodayOverdue, {
      store,
      askItems: [{ id: tYest }],
      dueItems: [{ id: tDueDated }, { id: tDueUndated }],
      tasks: store.getTasks(),
      folders: [],
      today: TODAY,
      wide: true,
      initialOpen: true,
      initialTab: 'over',
    })).replace(/<!-- -->/g, '');
    assert.ok(overHtml.includes(`data-v14-due-undate="${tDueDated}"`), '날짜 있는 지난 마감에는 날짜 빼기 표시');
    assert.ok(!overHtml.includes(`data-v14-due-undate="${tDueUndated}"`), '이미 날짜 없는 지난 마감에는 날짜 빼기 숨김');

    // 2) 400 거절: 오늘로 이동 실패 시 행이 원래 어제 날짜로 유지되고 성공으로 처리되지 않음
    mode = '400';
    const move400Ops = overdueMoveOps(store.getTask(tYest)!, { do_unit: 'day', do_date: TODAY, do_time: null }, TODAY);
    await store.commitOps(move400Ops);
    const wait400 = waitForBusyCommand(store, move400Ops[0].opId, [tYest], 1_000);
    await store.flush();
    assert.equal(await wait400, 'rejected');
    await revertFailedBusyCommand(store, move400Ops[0].opId, 'rejected');
    assert.equal(store.getTask(tYest)?.do_date, YEST, '400 뒤 어제 행이 그대로 남음');
    mode = 'ok';
    await store.retrySync();

    // 3) 503 실패: 마감 완료가 503이면 실패 판정 + undo 롤백되어 open 상태 유지 (재연결 뒤에도 open 유지, 1초 안에 즉시 반환)
    mode = '503';
    const done503Op = {
      kind: 'task.set' as const,
      group: 'done' as const,
      id: tDueDated,
      opId: newOpId(),
      at: clock,
      base: store.getTask(tDueDated)!.seq,
      value: { status: 'done' as const, percent: 100, done_on: TODAY },
    };
    await store.commitOps([done503Op]);
    const t503Start = Date.now();
    const wait503 = waitForBusyCommand(store, done503Op.opId, [tDueDated], 1_000);
    await store.flush();
    assert.equal(await wait503, 'failed');
    assert.ok(Date.now() - t503Start < 500, '503 실패는 타임아웃 없이 즉시 판정되어야 함');
    await revertFailedBusyCommand(store, done503Op.opId, 'failed');
    assert.equal(store.getTask(tDueDated)?.status, 'open', '503 뒤 마감 행은 완료되지 않고 그대로 남음');
    mode = 'ok';
    await store.flush();
    assert.equal(store.getTask(tDueDated)?.status, 'open', '재연결 뒤에도 503 실패 마감은 open 유지');

    // 4) 200 확정 + 다른 할 일 체크 후 명령 단위 되돌리기: 마감만 open으로 돌아가고 다른 할 일은 done 유지
    const done200Op = {
      kind: 'task.set' as const,
      group: 'done' as const,
      id: tDueDated,
      opId: newOpId(),
      at: clock,
      base: store.getTask(tDueDated)!.seq,
      value: { status: 'done' as const, percent: 100, done_on: TODAY },
    };
    let settled = false;
    await store.commitOps([done200Op]);
    const wait200 = waitForBusyCommand(store, done200Op.opId, [tDueDated], 1_000).then(r => { settled = true; return r; });
    await Promise.resolve();
    assert.equal(settled, false, '서버 응답 전에는 성공 확정되지 않음');
    await store.flush();
    assert.equal(await wait200, 'confirmed');
    assert.equal(store.getTask(tDueDated)?.status, 'done');

    // 다른 할 일(tOther)을 추가로 체크한 뒤 마감 완료의 firstOpId로 되돌리기
    await store.setDone(tOther, true, TODAY);
    await store.flush();
    assert.equal(store.getTask(tOther)?.status, 'done');
    await store.undo({ firstOpId: done200Op.opId });
    await store.flush();
    assert.equal(store.getTask(tDueDated)?.status, 'open', '되돌리기 대상인 마감만 open으로 복구');
    assert.equal(store.getTask(tOther)?.status, 'done', '다른 할 일 체크는 건드리지 않음');

    // 5) 150% 판단: html root=16px이어도 작업 영역/할 일 제목 글자가 24px이면 150%로 감지
    const g = globalThis as Record<string, unknown>;
    const prevWin = g.window, prevDoc = g.document, prevGcs = g.getComputedStyle;
    const htmlEl = { id: 'html' } as unknown as Element;
    const bodyEl = { id: 'body' } as unknown as Element;
    const wsEl = { id: 'ws' } as unknown as Element;
    const titleEl = { id: 'title' } as unknown as Element;
    g.window = {};
    g.document = {
      documentElement: htmlEl,
      body: bodyEl,
      querySelector: (sel: string) => (sel.includes('textarea') ? titleEl : sel.includes('[data-tu-workspace]') ? wsEl : null),
    };
    g.getComputedStyle = (el: Element) => ({ fontSize: el === titleEl ? '24px' : '16px' });
    try {
      assert.equal(isLargeTextScale(), true, '루트 16px + 할 일 글자 24px이면 150%로 판단');
    } finally {
      g.window = prevWin;
      g.document = prevDoc;
      g.getComputedStyle = prevGcs;
    }
  } finally {
    store.close();
  }
});

test('2건 칩은 루트 16px에서 제목만 24px로 바꿔도 나타나고 제목을 교체하면 다시 사라진다', async t => {
  const { observeLargeTextScale } = await import('../../../../lib/flow/task-unit/compute/time-block-ui');
  const { shouldCollapseBusyToday } = await import('../../../../lib/flow/task-unit/compute/busy-today');
  class El {
    px = 16;
    constructor(readonly parent?: El) {}
    contains(el: El): boolean { return this === el || Boolean(el.parent && this.contains(el.parent)); }
  }
  const html = new El(), body = new El(html), workspace = new El(body), other = new El(workspace);
  let title = new El(workspace);
  const doc = Object.assign(new EventTarget(), { documentElement: html, body,
    querySelector: (selector: string) => selector.includes('textarea') ? title : workspace });
  const observed = new Map<El, MutationObserverInit>();
  let notify: (records: unknown[]) => void;
  class Observer {
    constructor(callback: typeof notify) { notify = callback; }
    observe(el: El, options: MutationObserverInit) { observed.set(el, options); }
    disconnect() { observed.clear(); }
  }
  function deliver(target: El, type: 'childList' | 'attributes', addedNodes: El[] = []) {
    if ([...observed].some(([root, opts]) => opts[type] && (root === target || (opts.subtree && root.contains(target)))
      && (type !== 'attributes' || !opts.attributeFilter || opts.attributeFilter.includes('style')))) {
      notify([{ type, target, addedNodes }]);
    }
  }
  const reads: El[] = [];
  const globals = globalThis as Record<string, unknown>;
  for (const [key, value] of Object.entries({
    document: doc, window: new EventTarget(), MutationObserver: Observer,
    getComputedStyle: (el: El) => { reads.push(el); return { fontSize: el.px + 'px' }; },
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globals, key);
    t.after(() => { if (descriptor) Object.defineProperty(globals, key, descriptor); else delete globals[key]; });
    globals[key] = value;
  }

  const collapsed: boolean[] = [];
  const stop = observeLargeTextScale(() => null, large => collapsed.push(shouldCollapseBusyToday(2, 0, large)));
  assert.deepEqual(collapsed, [false]);
  reads.length = 0;
  deliver(other, 'attributes');
  assert.equal(reads.length, 0);
  title.px = 24;
  deliver(title, 'attributes');
  assert.deepEqual(reads, [title]);
  assert.deepEqual(collapsed, [false, true]);
  title = new El(workspace);
  deliver(workspace, 'childList', [title]);
  assert.deepEqual(collapsed, [false, true, false]);
  stop?.();
  title.px = 24;
  deliver(title, 'attributes');
  assert.deepEqual(collapsed, [false, true, false]);
});

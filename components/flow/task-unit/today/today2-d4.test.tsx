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
import { overdueMoveOps, overdueList, splitOverdue } from '../../../../lib/flow/task-unit/compute/overdue';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy({}, { get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key) });
req.extensions['.css'] = (m) => { m.exports = cssNames; };
(globalThis as { React?: typeof React }).React = React;
const { YesterdayAsk, LateDueRows, MissedRepeatsBanner, BusyTodayOverdue } = req('./TodayV14Parts') as typeof import('./TodayV14Parts');
const { OverduePanel } = req('../daily/OverduePanel') as typeof import('../daily/OverduePanel');
const { useOverdue } = req('../daily/overdue-core') as typeof import('../daily/overdue-core');
const { PreviewContext, SNACK_EVENT } = req('./preview-context') as typeof import('./preview-context');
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

test('I3 월요일에는 원래 개수로 접고 날짜가 지난 주 단위 줄만 한 번 묶는다', () => {
  const monday = '2026-12-14';
  const week = (id: string) => task(id, id, { do_unit: 'week', do_date: '2026-12-07' });
  const rows = [week('항공권'), week('숙소'), task('세탁', '세탁', { do_date: '2026-12-13' }),
    { ...week('마감 있음'), due_date: '2026-12-18' }];
  const split = (tasks: TuTask[], day: string) => splitOverdue(overdueList(tasks, day), () => null, new Set());
  const view = (tasks: TuTask[], largeText = false, initialOpen = false) => {
    const { ask, due } = split(tasks, monday);
    return preview(React.createElement(BusyTodayOverdue, { store: fakeStore(tasks), tasks, folders,
      today: monday, askItems: ask, dueItems: due, largeText, initialOpen }));
  };
  const inline = view(rows);
  assert.match(inline, /data-v14-busy-inline="3"/);
  assert.match(inline, /지난주 안에 · 2개/);
  assert.doesNotMatch(inline, /data-v14-ask-row="항공권"|data-v14-ask-row="숙소"/);
  assert.match(inline, /data-v14-ask-row="세탁"/);
  assert.match(view(rows.slice(0, 2), true), /data-v14-busy-counts="2:0"/);
  const sheet = view([...rows, week('지도')], false, true);
  assert.match(sheet, /data-v14-busy-counts="4:0"/);
  assert.equal(sheet.match(/data-i3-week-ask="3"/g)?.length, 1);
  const tuesday = split(rows, '2026-12-15');
  assert.equal(tuesday.ask.length, 0);
  assert.deepEqual(tuesday.items.map(i => i.id).sort(), ['항공권', '숙소', '세탁'].sort());
});

test('I3 오늘 상단은 폴더마다 가까운 기준 날 하나를 읽고 두 폴더만 열어 준다', () => {
  const { todayBaseHints, FlowHints } = req('./FlowHints') as typeof import('./FlowHints');
  const today = '2026-12-14';
  const base = (id: string, name: string, f: string, day: string | null) => task(id, name, {
    folder_id: f, do_unit: day ? 'day' : 'none', do_date: day, own_values: { milestone: true },
  });
  const list = ['면접', '여행', '이사', '러닝', '보관', '일시정지'].map(id => folder(id, id));
  list[4].closed_on = today;
  const bases = todayBaseHints(list, [
    base('a1', '필기', '면접', today), base('a2', '실기', '면접', '2027-01-17'), base('a0', '신청', '면접', '2026-11-30'),
    base('b', '출발', '여행', '2026-12-17'), base('c', '입주', '이사', '2026-12-18'), base('d', '훈련', '러닝', null),
    base('e', '보관됨', '보관', today), base('f', '일시정지됨', '일시정지', today),
  ], today, new Set(['일시정지']));
  assert.deepEqual(bases.map(b => [b.folderId, b.head.label]), [['면접', '오늘이 필기'], ['여행', '출발 D-3']]);
  const next = (folderId: string) => ({ id: '다음' + folderId, title: '다음' + folderId, day: '2026-12-16',
    unit: 'day' as const, kind: 'task' as const, folderId, folderTitle: folderId });
  let opened = '';
  const view = FlowHints({ rows: [next('면접'), next('러닝')], bases, go() {}, openFolder(id) { opened = id; } });
  const html = renderToStaticMarkup(view);
  assert.doesNotMatch(html, /다음면접/);
  assert.match(html, /다음러닝/);
  const buttons = React.Children.toArray(view.props.children).filter(React.isValidElement) as React.ReactElement<{
    'data-i3-base-hint'?: string; onClick(): void;
  }>[];
  buttons.find(b => b.props['data-i3-base-hint'] === '면접')!.props.onClick();
  assert.equal(opened, '면접');
  assert.equal(todayBaseHints(list, [base('past', '필기', '면접', today)], '2026-12-15', new Set()).length, 0);
});

for (const close of [false,true]) test('I3 부분 복원 실패를 ' + (close ? '정리 창을 닫으면 화면에' : '열린 정리 창에만') + ' 한 번 알린다', async t => {
  const events = new EventTarget(), snacks: string[] = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {configurable:true, value:events});
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'window', previous); else Reflect.deleteProperty(globalThis, 'window'); });
  let action: (() => void) | undefined;
  events.addEventListener(SNACK_EVENT, e => {
    const message = (e as CustomEvent<import('./preview-context').Snack>).detail;
    if (message.dismissAction === action && action) action = undefined;
    if (message.action) action = message.action.run;
    snacks.push(message.text);
  });
  const rows = ['a','b','c','d'].map((id, i) => task(id, id, i < 2
    ? {do_unit:'week', do_date:'2026-12-07'} : {do_date:'2026-12-13'}));
  const store = fakeStore(rows);
  store.commitOps = async (_ops, _input, opts) => opts?.i3?.queued('move');
  store.undo = async (_target, queued) => queued?.('undo');
  store.canUndoCommand = () => true;
  store.getHeld = () => [];
  store.getStatus = () => ({state:'saved',count:0});
  store.getDateReceipt = id => ({changed:rows.map(r=>r.id),conflicts:[],rejected:id==='undo'?['c']:[]});
  const ui = mountBusySheet(store, '2026-12-14');
  t.after(() => ui.unmount());
  ui.click('data-v14-busy-bulk-today');
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(action);
  ui.click('data-v14-busy-toast-undo');
  assert.equal(action, undefined);
  if (close) ui.click('data-v14-busy-close');
  await new Promise(resolve => setImmediate(resolve));
  const sheet = ui.textOf(ui.find('data-v14-busy-toast'));
  assert.equal(sheet.includes('일부만 되돌렸어요'), !close);
  assert.equal(snacks.filter(text=>text.includes('일부만 되돌렸어요')).length, close ? 1 : 0);
});

test('I3 정리 창의 묶음·개별·혼합 이동은 같은 ID에 저장하고 한 번에 되돌린다', async () => {
  const { TuMemoryBackend } = await import('../../../../lib/flow/task-unit/server/memory-backend');
  const { createTuStore } = await import('../../../../lib/flow/task-unit/store/create-store');
  const { memoryDatabase } = await import('../../../../lib/flow/task-unit/store/idb');
  const { newTaskId } = await import('../../../../lib/flow/task-unit/model/ids');
  const monday = '2026-12-14', lastWeek = '2026-12-07', sunday = '2026-12-13';
  const owner = 'i3-monday', backend = new TuMemoryBackend([owner]);
  const store = await createTuStore({ owner, database: memoryDatabase({ durable: true }), tabs: {}, autoSync: false,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    transport: async req => backend.handle(owner, req) });
  const ids = Array.from({ length: 4 }, () => newTaskId());
  let ui: ReturnType<typeof mountBusySheet> | undefined;
  try {
    for (const [i, id] of ids.entries()) await store.putTask(id, { title: '할 일 ' + (i + 1), folder_id: null,
      do_unit: i < 2 ? 'week' : 'day', do_date: i < 2 ? lastWeek : sunday, do_time: i < 2 ? null : '10:30', sort_key: 'ABCD'[i] });
    await store.flush();
    let clockDay = monday;
    ui = mountBusySheet(store, monday, { currentDay: () => clockDay });
    const settle = async (pred: () => boolean) => {
      for (let n = 0; n < 100; n++) {
        await new Promise(resolve => setTimeout(resolve, 10));
        await store.flush();
        if (pred()) return;
      }
      assert.fail('정리 명령 응답을 받지 못했습니다.');
    };
    const dates = () => ids.map(id => {
      const { do_unit, do_date, do_time } = store.getTask(id)!;
      return [do_unit, do_date, do_time];
    });
    const original = dates();
    const clickAndUndo = async (attr: string, expected: (string | null)[][], id?: string) => {
      ui!.click(attr, id);
      await settle(() => !!ui!.find('data-v14-busy-toast-undo'));
      assert.deepEqual(dates(), expected);
      ui!.click('data-v14-busy-toast-undo');
      await settle(() => JSON.stringify(dates()) === JSON.stringify(original));
      assert.deepEqual(dates(), original);
    };
    ui.click('data-i3-week-toggle');
    ui.rerender();
    assert.ok(ui.find('data-v14-ask-row', ids[0]));
    assert.ok(ui.find('data-v14-ask-row', ids[1]));
    await clickAndUndo('data-v14-ask-today', [['day', monday, null], ...original.slice(1)], ids[0]);
    await clickAndUndo('data-i3-undate-week', [['none', null, null], ['none', null, null], ...original.slice(2)]);
    await clickAndUndo('data-i3-roll-week', [['week', monday, null], ['week', monday, null], ...original.slice(2)]);
    await clickAndUndo('data-v14-busy-bulk-today', [['week', monday, null], ['week', monday, null],
      ['day', monday, original[2][2]], ['day', monday, original[3][2]]]);
    clockDay = '2026-12-15';
    ui.click('data-i3-roll-week');
    await settle(() => ui!.textOf(ui!.find('data-v14-busy-toast')).includes('다시 골라'));
    assert.deepEqual(dates(), original);
  } finally {
    ui?.unmount();
    store.close();
  }
});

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
  assert.ok(html.includes('aria-label="「세금 신고 서류 내기」 끝내기"'), 'it can be checked here until done');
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
  assert.ok(days.includes("{foldRow('week')}{todayAfter}{todayEnd}"), 'after the folded row');
  // 핵심 줄 A: the line's due is in the [언제] pill (red); the pill's label reads '마감 12/2 · 2일 지남'.
  assert.ok(src('../line/TuLine.tsx').includes('due_date:props.due_date??null') && src('../../../../lib/flow/task-unit/compute/row-when.ts').includes('일 지남'), "a line on its own day reads '마감 12/2 · 2일 지남' too");
});

test('밀린 일 화면 줄: 한 번짜리 일 앞에 [오늘로][날짜 빼기], Flow 단계·반복은 그대로 (s1d)', () => {
  const model = { ...overdueList(all, '2026-12-05'), split: true };
  const html = preview(React.createElement(OverduePanel, { store: fakeStore(all), today: '2026-12-05', model }));
  assert.ok(html.includes('data-overdue-today="report"') && html.includes('data-overdue-undate="report"'), html);
  assert.ok(html.includes('data-overdue-today="laundry"'));
  assert.match(html, /<button[^>]*data-primary=""[^>]*data-overdue-today="report"/);
  const colors = readFileSync(join(__dirname, 'TodayD4.module.css'), 'utf8');
  assert.match(colors, /\.mini\[data-primary\]:is\(:hover, :active, :focus-visible\)\s*\{[^}]*background:\s*var\(--v4-acc\)[^}]*color:\s*var\(--v4-onacc\)/,
    '탭 후 다음 줄에 hover가 남아도 오늘로 버튼의 배경과 글자색을 함께 유지한다');
  assert.doesNotMatch(colors, /\.cardActions\s+\.mini\s*\{[^}]*background:\s*var\(--v4-sheet\)/,
    'the card background must not override the accent behind 오늘로 while its text uses onacc');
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

/** Stateful React 19 mount harness so tests click actual rendered buttons on BusyTodayOverdue. */
function mountBusySheet(
  store: TuStore,
  today: string,
  options: { wide?: boolean; initialOpen?: boolean; initialTab?: 'yest' | 'over'; currentDay?: () => string } = {},
) {
  const hooks = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown } })
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const memos: Array<{ value: unknown; deps?: readonly unknown[] }> = [];
  const effects: Array<{ fn: () => void | (() => void); deps?: readonly unknown[]; cleanup?: () => void }> = [];
  const unsubs = new Map<number, () => void>();
  let tree: React.ReactNode = null;
  let pendingRender = false;
  let unmounted = false;
  const sameDeps = (a?: readonly unknown[], b?: readonly unknown[]) =>
    Boolean(a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));

  // The same split TuToday feeds BusyTodayOverdue with (daily/overdue-core.tsx useOverdue, V14 split, no Flow folders).
  const computeProps = () => {
    const tasks = store.getTasks();
    const folders = store.getFolders();
    const taskById = new Map(tasks.map(t => [t.id, t]));
    const { ask, due } = splitOverdue(overdueList(tasks, today, [], true), id => taskById.get(id)?.folder_id ?? null, new Set());
    return {
      store,
      askItems: ask,
      dueItems: due,
      tasks,
      folders,
      today,
      wide: options.wide ?? true,
      currentDay: options.currentDay ?? (() => today),
      largeText: false,
      initialOpen: options.initialOpen ?? true,
      initialTab: options.initialTab ?? 'yest',
    };
  };

  function render(): React.ReactNode {
    if (unmounted) return tree;
    let sIdx = 0, rIdx = 0, mIdx = 0, eIdx = 0, extIdx = 0;
    const prev = hooks?.H;
    const pendingEffects: number[] = [];
    if (hooks) {
      hooks.H = {
        useState: (init: unknown) => {
          const i = sIdx++;
          if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
          const set = (next: unknown) => {
            const val = typeof next === 'function' ? (next as (p: unknown) => unknown)(states[i]) : next;
            if (!Object.is(val, states[i])) {
              states[i] = val;
              scheduleRender();
            }
          };
          return [states[i], set];
        },
        useMemo: (fn: () => unknown, deps?: readonly unknown[]) => {
          const i = mIdx++;
          const prevMemo = memos[i];
          if (prevMemo && sameDeps(prevMemo.deps, deps)) return prevMemo.value;
          const value = fn();
          memos[i] = { value, deps };
          return value;
        },
        useCallback: (fn: unknown, deps?: readonly unknown[]) => {
          const i = mIdx++;
          const prevMemo = memos[i];
          if (prevMemo && sameDeps(prevMemo.deps, deps)) return prevMemo.value;
          memos[i] = { value: fn, deps };
          return fn;
        },
        useRef: (init: unknown) => {
          const i = rIdx++;
          if (!refs[i]) refs[i] = { current: init };
          return refs[i];
        },
        useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
          const i = eIdx++;
          const prevEff = effects[i];
          if (!prevEff || !sameDeps(prevEff.deps, deps)) {
            effects[i] = { fn, deps, cleanup: prevEff?.cleanup };
            pendingEffects.push(i);
          }
        },
        useLayoutEffect: () => {},
        useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
        useSyncExternalStore: (sub: (fn: () => void) => () => void, getSnap: () => unknown) => {
          const i = extIdx++;
          if (!unsubs.has(i)) unsubs.set(i, sub(() => scheduleRender()));
          return getSnap();
        },
      };
    }
    try {
      tree = BusyTodayOverdue(computeProps());
    } finally {
      if (hooks) hooks.H = prev;
    }
    for (const i of pendingEffects) {
      effects[i].cleanup?.();
      const res = effects[i].fn();
      effects[i].cleanup = typeof res === 'function' ? res : undefined;
    }
    return tree;
  }

  function scheduleRender() {
    if (pendingRender || unmounted) return;
    pendingRender = true;
    queueMicrotask(() => {
      pendingRender = false;
      render();
    });
  }

  const offStore = store.subscribe(() => scheduleRender());
  const offStatus = store.subscribeStatus(() => scheduleRender());

  type El = React.ReactElement<Record<string, unknown>>;
  function findAttr(node: unknown, attr: string, val?: string): El | null {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const c of node) { const h = findAttr(c, attr, val); if (h) return h; } return null; }
    if (!React.isValidElement<Record<string, unknown>>(node)) return null;
    if (node.props?.[attr] !== undefined && (val === undefined || String(node.props[attr]) === val)) return node;
    for (const v of Object.values(node.props ?? {})) {
      if (v && typeof v === 'object' && (Array.isArray(v) || '$$typeof' in v)) { const h = findAttr(v, attr, val); if (h) return h; }
    }
    return null;
  }
  function textOf(node: unknown): string {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join('');
    if (React.isValidElement<Record<string, unknown>>(node)) return textOf(node.props?.children);
    return '';
  }

  // Everything is looked up inside the open '밀린 일 정리' sheet/panel: with 1-3 overdue rows the inline list renders the same
  // row buttons first (inSheet=false), and a click there would test the inline path instead of the sheet's.
  const sheetRoot = () => findAttr(tree, 'data-v14-busy-sheet') ?? tree;

  render();
  return {
    rerender: () => render(),
    find: (attr: string, val?: string) => findAttr(sheetRoot(), attr, val),
    textOf,
    click(attr: string, val?: string) {
      render();
      const el = findAttr(sheetRoot(), attr, val);
      assert.ok(el, `button [${attr}${val !== undefined ? `="${val}"` : ''}] should exist`);
      assert.notEqual(el.props.disabled, true, `button [${attr}${val !== undefined ? `="${val}"` : ''}] should be enabled`);
      (el.props.onClick as () => void)();
    },
    unmount() {
      unmounted = true;
      offStore();
      offStatus();
      for (const eff of effects) eff?.cleanup?.();
      for (const off of unsubs.values()) off();
      unsubs.clear();
    },
  };
}

test('next14c r3 #2: 밀린 일 시트 실제 버튼 클릭 — 오늘로·날짜 빼기·어제 일 모두 오늘로·마감 완료 × 400·503 8조건 + 날짜 충돌 + 되돌리기 거절 + 150% 감지', async () => {
  const { canUndateTask } = await import('../../../../lib/flow/task-unit/compute/busy-today');
  const { isLargeTextScale } = await import('../../../../lib/flow/task-unit/compute/time-block-ui');
  const { newTaskId } = await import('../../../../lib/flow/task-unit/model/ids');
  const { TuMemoryBackend } = await import('../../../../lib/flow/task-unit/server/memory-backend');
  const { createTuStore } = await import('../../../../lib/flow/task-unit/store/create-store');
  const { memoryDatabase } = await import('../../../../lib/flow/task-unit/store/idb');

  const TODAY = '2026-12-06';
  const YEST = '2026-12-05';
  const openVal = { exists: true as const, state: 'moved' as const, epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
  const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));

  async function setup(owner: string, autoSync = false) {
    let clock = Date.parse('2026-12-06T05:00:00Z');
    let mode: 'ok' | '400' | '503' = 'ok';
    let applyCount = 0;
    const backend = new TuMemoryBackend([owner], () => clock);
    const store = await createTuStore({
      owner,
      database: memoryDatabase({ durable: true }),
      open: openVal,
      autoSync,
      tabs: {},
      now: () => clock,
      online: () => true,
      transport: async req => {
        if (req.kind === 'apply') {
          applyCount++;
          if (mode === '400') return { ok: false, reason: 'invalid' as const };
          if (mode === '503') return { ok: false, reason: 'unavailable' as const };
        }
        return backend.handle(owner, req);
      },
      wait: async () => {},
    });
    const peer = await createTuStore({
      owner,
      database: memoryDatabase({ durable: true }),
      open: openVal,
      autoSync: false,
      tabs: {},
      now: () => clock,
      online: () => true,
      transport: async req => backend.handle(owner, req),
      wait: async () => {},
    });
    return {
      store,
      peer,
      backend,
      setMode: (m: 'ok' | '400' | '503') => { mode = m; },
      bumpClock: () => { clock += 1000; },
      getApplyCount: () => applyCount,
      resetApplyCount: () => { applyCount = 0; },
    };
  }

  // ---- 조건 1~4: 400 거절 후 행 유지·버튼 재활성·재클릭 시 새 요청 200 확정 (오늘로 · 날짜 빼기 · 어제 일 모두 오늘로 · 마감 완료) ----
  {
    const env = await setup('owner-r3-busy-400', true);
    const { store, peer } = env;
    // Discard clears the invalid stop. A new click uses the normal 400 ms sender, without a forced retrySync.
    async function waitForNewApply() {
      for (let i = 0; i < 100 && !env.getApplyCount(); i++) await tick(20);
      await tick();
      assert.equal(env.getApplyCount(), 1, '거절 뒤 다시 누른 요청만 한 번 전송');
    }
    const tToday = newTaskId();
    const tUndate = newTaskId();
    const tBulk1 = newTaskId();
    const tBulk2 = newTaskId();
    const tDueDated = newTaskId();
    const tDueUndated = newTaskId();
    await store.putTask(tToday, { title: '어제 오늘로', do_unit: 'day', do_date: YEST, folder_id: null, sort_key: 'A' });
    await store.putTask(tUndate, { title: '어제 날짜빼기', do_unit: 'day', do_date: YEST, folder_id: null, sort_key: 'B' });
    await store.putTask(tBulk1, { title: '일괄1', do_unit: 'day', do_date: YEST, folder_id: null, sort_key: 'C' });
    await store.putTask(tBulk2, { title: '일괄2', do_unit: 'day', do_date: YEST, folder_id: null, sort_key: 'D' });
    await store.putTask(tDueDated, { title: '날짜 있는 지난 마감', do_unit: 'day', do_date: '2026-12-02', due_date: '2026-12-03', folder_id: null, sort_key: 'E' });
    await store.putTask(tDueUndated, { title: '날짜 없는 지난 마감', do_unit: 'none', do_date: null, due_date: '2026-12-03', folder_id: null, sort_key: 'F' });
    await store.flush();

    const ui = mountBusySheet(store, TODAY, { initialOpen: true, initialTab: 'yest' });
    try {
      // (1) 오늘로 × 400 -> 재클릭 200
      env.setMode('400');
      ui.click('data-v14-ask-today', tToday);
      await tick();
      ui.rerender();
      assert.equal(ui.find('data-v14-ask-today', tToday)?.props.disabled, true, '보내는 중 버튼 잠김');
      assert.equal(ui.find('data-v14-busy-row-status', 'sending') != null, true, '보내는 중 표시');
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.equal(store.getTask(tToday)?.do_date, YEST, '400 뒤 행 원래 날짜 유지');
      assert.ok(ui.find('data-v14-busy-yest-row', tToday), '400 뒤 행이 시트에 그대로');
      assert.equal(ui.find('data-v14-busy-row-status'), null, '400 뒤 저장 중 표시 해제');
      assert.equal(ui.find('data-v14-ask-today', tToday)?.props.disabled, false, '400 뒤 버튼 다시 활성화');
      assert.ok(ui.textOf(ui.find('data-v14-busy-toast')).includes('저장하지 못했어요'), '실패 알림 표시');
      assert.equal(ui.find('data-v14-busy-toast-undo'), null, '실패 알림에 되돌리기 없음');

      env.setMode('ok');
      env.resetApplyCount();
      ui.click('data-v14-ask-today', tToday);
      await waitForNewApply();
      ui.rerender();
      assert.equal(store.getTask(tToday)?.do_date, TODAY, '재클릭 200 뒤 오늘로 이동');
      await peer.flush();
      assert.equal(peer.getTask(tToday)?.do_date, TODAY, '서버에도 오늘로 저장됨');
      assert.equal(ui.find('data-v14-busy-yest-row', tToday), null, '성공 뒤 행이 목록에서 빠짐');
      assert.ok(ui.find('data-v14-busy-toast-undo'), '성공 알림에 되돌리기 제공');

      // (2) 날짜 빼기 × 400 -> 재클릭 200
      env.setMode('400');
      ui.click('data-v14-ask-undate', tUndate);
      await tick();
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.equal(store.getTask(tUndate)?.do_date, YEST, '400 뒤 날짜 빼기 미반영');
      assert.equal(ui.find('data-v14-ask-undate', tUndate)?.props.disabled, false);

      env.setMode('ok');
      env.resetApplyCount();
      ui.click('data-v14-ask-undate', tUndate);
      await waitForNewApply();
      ui.rerender();
      assert.equal(store.getTask(tUndate)?.do_unit, 'none');
      assert.equal(store.getTask(tUndate)?.do_date, null);
      await peer.flush();
      assert.equal(peer.getTask(tUndate)?.do_unit, 'none', '서버에도 날짜 빼기 저장됨');

      // (3) 어제 일 모두 오늘로 × 400 -> 재클릭 200
      env.setMode('400');
      ui.click('data-v14-busy-bulk-today');
      await tick();
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.equal(store.getTask(tBulk1)?.do_date, YEST);
      assert.equal(store.getTask(tBulk2)?.do_date, YEST);
      assert.equal(ui.find('data-v14-busy-bulk-today')?.props.disabled, false);

      env.setMode('ok');
      env.resetApplyCount();
      ui.click('data-v14-busy-bulk-today');
      await waitForNewApply();
      ui.rerender();
      assert.equal(store.getTask(tBulk1)?.do_date, TODAY);
      assert.equal(store.getTask(tBulk2)?.do_date, TODAY);
      await peer.flush();
      assert.equal(peer.getTask(tBulk1)?.do_date, TODAY);
      assert.equal(peer.getTask(tBulk2)?.do_date, TODAY);

      // (4) 지난 마감 탭 전환 + 날짜 없는 지난 마감 버튼 숨김 + 마감 완료 × 400 -> 재클릭 200
      ui.click('data-v14-busy-tab', 'over');
      await tick();
      ui.rerender();
      assert.equal(canUndateTask(store.getTask(tDueDated)!), true);
      assert.equal(canUndateTask(store.getTask(tDueUndated)!), false);
      assert.ok(ui.find('data-v14-due-undate', tDueDated), '날짜 있는 지난 마감에는 날짜 빼기 표시');
      assert.equal(ui.find('data-v14-due-undate', tDueUndated), null, '날짜 없는 지난 마감에는 날짜 빼기 숨김');

      env.setMode('400');
      ui.click('data-v14-busy-due-check', tDueDated);
      await tick();
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.equal(store.getTask(tDueDated)?.status, 'open', '400 뒤 마감 완료 미반영');
      assert.equal(ui.find('data-v14-busy-due-check', tDueDated)?.props.disabled, false);

      env.setMode('ok');
      env.resetApplyCount();
      ui.click('data-v14-busy-due-check', tDueDated);
      await waitForNewApply();
      ui.rerender();
      assert.equal(store.getTask(tDueDated)?.status, 'done');
      await peer.flush();
      assert.equal(peer.getTask(tDueDated)?.status, 'done', '서버에도 마감 완료 저장됨');
    } finally {
      ui.unmount();
      store.close();
      peer.close();
    }
  }

  // ---- 조건 5~8: 503·오프라인 — 역명령 전송 금지, '연결되면 저장돼요' 대기 행 유지, 재연결 시 원래 명령 1건이 서버에 반영 ----
  {
    const env = await setup('owner-r3-busy-503');
    const { store, peer } = env;
    const tToday = newTaskId();
    const tUndate = newTaskId();
    const tBulk1 = newTaskId();
    const tBulk2 = newTaskId();
    const tDue = newTaskId();
    await store.putTask(tToday, { title: '503 오늘로', do_unit: 'day', do_date: YEST, folder_id: null, sort_key: 'A' });
    await store.putTask(tUndate, { title: '503 날짜빼기', do_unit: 'day', do_date: YEST, folder_id: null, sort_key: 'B' });
    await store.putTask(tBulk1, { title: '503 일괄1', do_unit: 'day', do_date: YEST, folder_id: null, sort_key: 'C' });
    await store.putTask(tBulk2, { title: '503 일괄2', do_unit: 'day', do_date: YEST, folder_id: null, sort_key: 'D' });
    await store.putTask(tDue, { title: '503 마감', do_unit: 'day', do_date: '2026-12-02', due_date: '2026-12-03', folder_id: null, sort_key: 'E' });
    await store.flush();

    const ui = mountBusySheet(store, TODAY, { initialOpen: true, initialTab: 'yest' });
    try {
      // (5) 오늘로 × 503 -> '연결되면 저장돼요' 유지(역명령 없음) -> 재연결 200 저장
      env.setMode('503');
      ui.click('data-v14-ask-today', tToday);
      await tick();
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.ok(ui.find('data-v14-busy-yest-row', tToday), '503 대기 행이 목록에 남음');
      assert.equal(store.getTask(tToday)?.do_date, TODAY, '503 대기 중 화면을 되돌리는 역명령 없음(명령은 대기열에)');
      assert.equal(ui.textOf(ui.find('data-v14-busy-row-status', 'waiting')), '연결되면 저장돼요');
      assert.equal(ui.find('data-v14-ask-today', tToday)?.props.disabled, true, '대기 중 버튼 잠김');
      assert.equal(ui.find('data-v14-busy-toast'), null, '503 대기 중 성공 알림 없음');

      env.setMode('ok');
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.equal(store.getTask(tToday)?.do_date, TODAY, '재연결 뒤 역명령 없이 오늘로 확정');
      await peer.flush();
      assert.equal(peer.getTask(tToday)?.do_date, TODAY, '서버에도 오늘로 저장됨');
      assert.equal(ui.find('data-v14-busy-yest-row', tToday), null, '확정 뒤 행 제거');
      assert.ok(ui.find('data-v14-busy-toast-undo'), '확정 뒤 성공 알림 + 되돌리기');

      // (6) 날짜 빼기 × 503 -> 재연결 200 저장
      env.setMode('503');
      ui.click('data-v14-ask-undate', tUndate);
      await tick();
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.equal(ui.textOf(ui.find('data-v14-busy-row-status', 'waiting')), '연결되면 저장돼요');
      env.setMode('ok');
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.equal(store.getTask(tUndate)?.do_unit, 'none');
      await peer.flush();
      assert.equal(peer.getTask(tUndate)?.do_unit, 'none', '재연결 뒤 서버에 날짜 빼기 저장');

      // (7) 어제 일 모두 오늘로 × 503 -> 재연결 200 저장
      env.setMode('503');
      ui.click('data-v14-busy-bulk-today');
      await tick();
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.ok(ui.find('data-v14-busy-yest-row', tBulk1));
      assert.ok(ui.find('data-v14-busy-yest-row', tBulk2));
      assert.equal(ui.textOf(ui.find('data-v14-busy-row-status', 'waiting')), '연결되면 저장돼요');
      env.setMode('ok');
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.equal(store.getTask(tBulk1)?.do_date, TODAY);
      assert.equal(store.getTask(tBulk2)?.do_date, TODAY);
      await peer.flush();
      assert.equal(peer.getTask(tBulk1)?.do_date, TODAY);
      assert.equal(peer.getTask(tBulk2)?.do_date, TODAY);

      // (8) 마감 완료 × 503 -> 재연결 200 저장
      ui.click('data-v14-busy-tab', 'over');
      await tick();
      ui.rerender();
      env.setMode('503');
      ui.click('data-v14-busy-due-check', tDue);
      await tick();
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.ok(ui.find('data-v14-busy-due-row', tDue));
      assert.equal(ui.textOf(ui.find('data-v14-busy-row-status', 'waiting')), '연결되면 저장돼요');
      env.setMode('ok');
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.equal(store.getTask(tDue)?.status, 'done');
      await peer.flush();
      assert.equal(peer.getTask(tDue)?.status, 'done', '재연결 뒤 서버에 마감 완료 저장');
    } finally {
      ui.unmount();
      store.close();
      peer.close();
    }
  }

  // ---- 조건 9: 날짜 충돌 (다른 기기가 12/10으로 옮긴 일을 12/6으로 [오늘로] 클릭 -> 성공으로 보지 않음) ----
  {
    const env = await setup('owner-r3-busy-conflict');
    const { store, peer } = env;
    const tConf = newTaskId();
    await store.putTask(tConf, { title: '충돌 할 일', do_unit: 'day', do_date: YEST, folder_id: null, sort_key: 'A' });
    await store.flush();
    await peer.flush();

    // 기기 B(peer)가 먼저 12/10으로 이동
    env.bumpClock();
    await peer.moveTask(tConf, { do_unit: 'day', do_date: '2026-12-10', do_time: null }, 'A', TODAY);
    await peer.flush();

    const ui = mountBusySheet(store, TODAY, { initialOpen: true, initialTab: 'yest' });
    try {
      ui.click('data-v14-ask-today', tConf);
      await tick();
      await store.flush();
      await tick(60);
      ui.rerender();

      const toastText = ui.textOf(ui.find('data-v14-busy-toast'));
      assert.ok(toastText.includes('저장하지 못했어요'), '날짜 충돌을 성공으로 보지 않고 실패 알림 표시');
      assert.ok(toastText.includes('다른 기기에서'), '충돌 실패 알림은 다른 기기 변경을 알려 줌');
      assert.equal(ui.find('data-v14-busy-row-status'), null, '충돌 판정 뒤 저장 중 표시 해제');
      await peer.flush();
      assert.equal(peer.getTask(tConf)?.do_date, '2026-12-10', '서버는 다른 기기 날짜를 유지(덮어쓰기 없음)');
      assert.equal(toastText.includes('오늘로 옮겼어요'), false, '날짜 충돌 시 성공 문구 미표시');
      assert.equal(ui.find('data-v14-busy-toast-undo'), null, '날짜 충돌 시 되돌리기 버튼 없음');
      assert.ok(store.getConflicts().some(c => !c.resolved_at && c.entity_id === tConf && c.grp === 'when'), '열린 날짜 충돌이 보존됨');
    } finally {
      ui.unmount();
      store.close();
      peer.close();
    }
  }

  // ---- 조건 10: 되돌리기 거절 (성공 후 [되돌리기] 클릭 -> 서버 거절 -> '되돌리지 못했어요' + 저장된 실제 상태로 재렌더) + 다른 할 일 격리 ----
  {
    const env = await setup('owner-r3-busy-undo-reject');
    const { store, peer } = env;
    const tMove = newTaskId();
    const tDue = newTaskId();
    const tOther = newTaskId();
    await store.putTask(tMove, { title: '되돌리기 거절 대상', do_unit: 'day', do_date: YEST, folder_id: null, sort_key: 'A' });
    await store.putTask(tDue, { title: '정상 되돌리기 마감', do_unit: 'day', do_date: '2026-12-02', due_date: '2026-12-03', folder_id: null, sort_key: 'B' });
    await store.putTask(tOther, { title: '오늘 다른 일', do_unit: 'day', do_date: TODAY, folder_id: null, sort_key: 'C' });
    await store.flush();

    const ui = mountBusySheet(store, TODAY, { initialOpen: true, initialTab: 'yest' });
    try {
      // 10a) [오늘로] 200 성공 -> 서버 400 설정 -> [되돌리기] 클릭 -> '되돌리지 못했어요' + 실제 상태(TODAY) 유지
      ui.click('data-v14-ask-today', tMove);
      await tick();
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.equal(store.getTask(tMove)?.do_date, TODAY);
      assert.ok(ui.find('data-v14-busy-toast-undo'));

      env.setMode('400');
      ui.click('data-v14-busy-toast-undo');
      await tick();
      ui.rerender();
      assert.equal(ui.find('data-v14-busy-row-status', 'sending') != null, true, '되돌리기 명령이 나가는 동안 행은 저장 중');
      assert.equal(ui.find('data-v14-ask-today', tMove)?.props.disabled, true, '되돌리기 결과 전까지 버튼 잠김');
      await store.flush();
      await tick(60);
      ui.rerender();

      assert.ok(ui.textOf(ui.find('data-v14-busy-toast')).includes('되돌리지 못했어요'), '되돌리기 거절 시 실패 알림 표시');
      assert.equal(store.getTask(tMove)?.do_date, TODAY, '되돌리기 거절 후 행을 저장된 실제 상태(오늘)로 다시 그림');
      assert.equal(ui.find('data-v14-busy-yest-row', tMove), null, '거절된 되돌리기로 어제 목록에 거짓 복귀하지 않음');

      // 10b) 통신 정상화 후: 마감 완료 200 -> 다른 할 일 체크 -> 시트 [되돌리기] -> 마감만 open, 다른 할 일은 done 유지
      env.setMode('ok');
      await store.retrySync();
      ui.click('data-v14-busy-tab', 'over');
      await tick();
      ui.rerender();

      ui.click('data-v14-busy-due-check', tDue);
      await tick();
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.equal(store.getTask(tDue)?.status, 'done');

      await store.setDone(tOther, true, TODAY);
      await store.flush();
      assert.equal(store.getTask(tOther)?.status, 'done');

      ui.click('data-v14-busy-toast-undo');
      await tick();
      await store.flush();
      await tick(60);
      ui.rerender();
      assert.equal(store.getTask(tDue)?.status, 'open', '되돌리기 대상인 마감만 open으로 복구');
      assert.equal(store.getTask(tOther)?.status, 'done', '다른 할 일 체크는 건드리지 않음');
      await peer.flush();
      assert.equal(peer.getTask(tDue)?.status, 'open');
      assert.equal(peer.getTask(tOther)?.status, 'done');
    } finally {
      ui.unmount();
      store.close();
      peer.close();
    }
  }

  // 150% 판단: html root=16px이어도 작업 영역/할 일 제목 글자가 24px이면 150%로 감지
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

test('I3 Monday without week rows sends byte-identical next39 bulk ops including its block', t=>{
  const monday='2026-12-14', sunday='2026-12-13';
  const rows=['a','b','c','d'].map(id=>task(id,id,{do_date:sunday,do_time:'10:00',folder_id:null}));
  const store=fakeStore(rows);
  const slot={id:'block-1',target_type:'task' as const,target_id:'a',day:sunday,start_min:720,minutes:60,deleted_at:null,
    at_ms:1,device_id:'peer',seq:2,created_at:sunday,updated_at:sunday};
  store.getTimeBlocks=()=>[slot];
  let sent:Parameters<TuStore['commitOps']>|undefined;
  store.commitOps=async (...args)=>{sent=args;throw new Error('capture only');};
  const ui=mountBusySheet(store,monday);
  try{
    let n=0;
    t.mock.method(globalThis.crypto,'randomUUID',()=>String(++n).padStart(36,'0'));
    t.mock.method(Date,'now',()=>1797200000000);
    const expected=rows.flatMap(row=>overdueMoveOps(row,{do_unit:'day',do_date:monday,do_time:row.do_time},monday,[slot]));
    n=0;
    ui.click('data-v14-busy-bulk-today');
    assert.ok(sent);
    assert.equal(sent.length,1,'existing commitOps path without a date guard');
    assert.equal(JSON.stringify(sent[0]),JSON.stringify(expected));
    assert.equal(expected.filter(op=>op.kind==='block.delete').length,1);
  }finally{ui.unmount();}
});

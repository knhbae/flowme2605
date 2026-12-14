import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { getBlock } from '../../../../lib/flow/task-unit/compute/workspace';
import { addDays, localToday, startOfWeek } from '../../../../lib/flow/task-unit/compute/dates';
import type { RecordView } from '../../../../lib/flow/task-unit/compute/record-kind';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuTask } from '../../../../lib/flow/task-unit/model/types';

// Node's static React renderer has no browser stylesheet loader.
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { TuLine } = req('../line/TuLine') as typeof import('../line/TuLine');
const { LineWhenEnd } = req('../line/LineWhenEnd') as typeof import('../line/LineWhenEnd');
const { TaskWhenSheet, suggestedTimes, timeChipList } = req('../line/WhenSheet') as typeof import('../line/WhenSheet');
const { freeSlotsOn } = req('./free-slots') as typeof import('./free-slots');
const { DayBlock } = req('./DayBlock') as typeof import('./DayBlock');
const { PreviewContext } = req('./preview-context') as typeof import('./preview-context');
const { RecordSlot, OccurrenceRecord } = req('./record/RecordSlots') as typeof import('./record/RecordSlots');
const { RecordRing } = req('./record/RecordParts') as typeof import('./record/RecordParts');
const { RecordMeta } = req('./RecordMeta') as typeof import('./RecordMeta');
const { RepeatRowV4 } = req('../repeat/RepeatRowV4') as typeof import('../repeat/RepeatRowV4');

const TODAY = '2026-11-26';

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ...over,
});

const mkRec = (task_id: string, day: string, over: Partial<TuDayRecord> = {}): TuDayRecord => ({
  task_id, day, percent: null, amount: null, started_at: null, done_kind: null, moved_to: null,
  moved_unit: null, late_days: null, memo: null, do_time: null, done_subtask_ids: null, source: 'user',
  ext: {}, at_ms: null, device_id: null, deleted_at: null, seq: 1,
  created_at: day + 'T00:00:00Z', updated_at: day + 'T00:00:00Z',
  ...over,
});

function makeStore(tasks: TuTask[], records: readonly TuDayRecord[] = [], repeats: TuRepeat[] = [], occurrences: TuOccurrence[] = []): TuStore & { committed: unknown[][] } {
  const committed: unknown[][] = [];
  return {
    committed,
    deviceId: 'device-1',
    readOnly: false,
    getFolders: () => [],
    getTasks: () => tasks,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getDayRecords: (id: string) => records.filter(r => r.task_id === id),
    getRepeats: () => repeats,
    getOccurrences: () => occurrences,
    getDayMemos: () => [],
    getConflicts: () => [],
    subscribe: () => () => {},
    subscribeTask: () => () => {},
    commitOps: async (ops: readonly unknown[]) => { committed.push([...ops]); },
  } as unknown as TuStore & { committed: unknown[][] };
}

const actionsFor = (t: TuTask) => ({
  place: () => ({ do_unit: t.do_unit, do_date: t.do_date, do_time: t.do_time, due_date: t.due_date, folder_id: t.folder_id, parent_id: t.parent_id, sort_key: t.sort_key }),
  above: () => null,
  editing: () => {}, split: () => {}, back: () => {}, finish: () => {}, menu: () => {}, closeMemo: () => {},
});

/** Collect every React element matching a predicate in a rendered element tree. */
function findElements(
  node: React.ReactNode,
  pred: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  out: React.ReactElement<Record<string, unknown>>[] = [],
): React.ReactElement<Record<string, unknown>>[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, pred, out);
    return out;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (pred(el)) out.push(el);
  if (el.props && 'children' in el.props) findElements(el.props.children as React.ReactNode, pred, out);
  return out;
}

/** Run a component tree once with hook stubs so we can inspect & invoke click handlers directly. */
function renderTree<P>(Comp: (props: P) => React.ReactNode, props: P): React.ReactNode {
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prev = internals?.H;
  const dispatcher = {
    useId: () => 'test-id',
    useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
    useReducer: (_r: unknown, init: unknown) => [init, () => {}],
    useMemo: (fn: () => unknown) => fn(),
    useCallback: (fn: unknown) => fn,
    useRef: (init: unknown) => ({ current: init }),
    useEffect: () => {},
    useLayoutEffect: () => {},
    useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
    useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
  };
  if (internals) internals.H = dispatcher;
  try {
    return Comp(props);
  } finally {
    if (internals) internals.H = prev;
  }
}

test('1. 진행률·기록 할 일(미리보기): 오른쪽 큰 % 배지 없음, 왼쪽 링 탭이 기록 입력을 열고 44px 터치 영역 + aria-label을 가진다', () => {
  const pctTask = mkTask('t-pct', '보고서 작성', { percent: 35, own_values: { goal: { target: 100, unit: '%' } } });
  const countTask = mkTask('t-cnt', '물 마시기', { own_values: { goal: { target: 8, unit: '잔' } } });
  const timeTask = mkTask('t-time', '산책', { own_values: { goal: { target: 30, unit: '분' } } });
  const records = [
    mkRec('t-cnt', TODAY, { amount: 3 }),
    mkRec('t-time', TODAY, { amount: 10 }),
  ];
  const store = makeStore([pctTask, countTask, timeTask], records);

  // TuLine in preview renders NO right-side % badge and NO RecordChip
  for (const t of [pctTask, countTask, timeTask]) {
    const html = renderToStaticMarkup(
      React.createElement(PreviewContext.Provider, { value: true },
        React.createElement(TuLine, { id: t.id, store, actions: actionsFor(t) })),
    );
    assert.ok(!html.includes('data-record-chip'), t.id + ': no right-side record chip badge in preview');
    assert.ok(!html.includes('>35%<'), t.id + ': no right-side 35% badge text in preview');
  }
  const tuLineSrc = fs.readFileSync(path.join(__dirname, '../line/TuLine.tsx'), 'utf8');
  assert.ok(!tuLineSrc.includes('part="chip"'), 'TuLine does not mount right-side RecordSlot chip in preview');

  // Left ring aria-label and tap -> opens progress/record entry (does NOT call ringTask / commitOps)
  const pctRingHtml = renderToStaticMarkup(React.createElement(RecordSlot, { part: 'ring', store, id: 't-pct' }));
  assert.ok(pctRingHtml.includes('data-record-ring="prog"'));
  assert.ok(pctRingHtml.includes('aria-label="진행률 35% 기록"'), pctRingHtml);
  assert.ok(pctRingHtml.includes('aria-haspopup="dialog"'));

  const cntRingHtml = renderToStaticMarkup(React.createElement(RecordSlot, { part: 'ring', store, id: 't-cnt' }));
  assert.ok(cntRingHtml.includes('aria-label="3/8잔 기록"'), cntRingHtml);

  const timeRingHtml = renderToStaticMarkup(React.createElement(RecordSlot, { part: 'ring', store, id: 't-time' }));
  assert.ok(timeRingHtml.includes('aria-label="10/30분 기록"'), timeRingHtml);

  // Tapping the ring invokes the progress entry callback and never auto-completes via commitOps
  let openedCount = 0;
  let beforeCount = 0;
  const slotEl = renderTree(RecordSlot, {
    part: 'ring',
    store,
    id: 't-pct',
    onBefore: () => { beforeCount++; },
    onOpenRecord: () => { openedCount++; },
  }) as React.ReactElement<Record<string, unknown>>;
  const ringHostTree = renderTree(slotEl.type as (p: Record<string, unknown>) => React.ReactNode, slotEl.props);
  const recordRingEl = findElements(ringHostTree, el => el.type === RecordRing)[0];
  assert.ok(recordRingEl, 'LineRing renders RecordRing');
  const ringBtn = renderTree(RecordRing, recordRingEl.props as Parameters<typeof RecordRing>[0]) as React.ReactElement<Record<string, unknown>>;
  assert.equal(ringBtn.props['aria-label'], '진행률 35% 기록');
  (ringBtn.props.onClick as () => void)();
  assert.equal(beforeCount, 1, 'ends active title edit before opening record entry');
  assert.equal(openedCount, 1, 'tapping left ring opens the progress entry');
  assert.equal(store.committed.length, 0, 'tapping left ring opens entry instead of immediately completing');

  // Repeating goal occurrence also follows the same pattern (left ring opens entry, no right chip, short meta)
  const rep: TuRepeat = {
    id: 'repeat-00000000-0000-4000-8000-000000000099',
    title: '물 마시기', memo: null, folder_id: null, time: '12:30', checklist: [],
    rule: { freq: 'daily' }, start_date: '2026-11-01', ends: { kind: 'none' }, notify_off: false,
    stopped_on: null, prev_repeat_id: null, goal: { target: 8, unit: '잔' },
    seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
    deleted_at: null, delete_batch: null, origin: null, ext: {}, groups: {},
  };
  const occ: TuOccurrence = {
    repeat_id: rep.id, day: TODAY, status: 'open', percent: 38, amount: 3, time: '12:30',
    done_on: null, title_snapshot: rep.title, done_item_ids: [], detached_task_id: null, memo: null,
    ext: {}, at_ms: Date.parse(TODAY + 'T09:00:00Z'), device_id: 'device-1', seq: 2,
    created_at: TODAY + 'T09:00:00Z', updated_at: TODAY + 'T09:00:00Z', deleted_at: null,
  };
  const repStore = makeStore([], [], [rep], [occ]);
  const repHtml = renderToStaticMarkup(React.createElement(RepeatRowV4, { store: repStore, repeat: rep, day: TODAY, occurrence: occ, today: TODAY }));
  assert.ok(!repHtml.includes('data-record-chip'), 'RepeatRowV4 has no right-side record chip');
  assert.ok(repHtml.includes('data-v4-record-meta="">3/8잔</div>'), 'RepeatRowV4 shows short meta line');
  // 핵심 줄 A (12/9): the time is the [언제] pill at the right end, after the title.
  assert.ok(!repHtml.includes('data-v4-time-above=""') && repHtml.indexOf('>12:30</button>') > repHtml.indexOf('data-v4-repeat-title=""'), 'RepeatRowV4 time pill after title');

  let occOpened = 0;
  const occRingTree = renderTree(OccurrenceRecord, {
    part: 'ring', store: repStore, repeat: rep, day: TODAY, occurrence: occ, unit: 'day',
    onOpenRecord: () => { occOpened++; },
  });
  const occRingEl = findElements(occRingTree, el => el.type === RecordRing)[0];
  assert.ok(occRingEl);
  const occBtn = renderTree(RecordRing, occRingEl.props as Parameters<typeof RecordRing>[0]) as React.ReactElement<Record<string, unknown>>;
  assert.equal(occBtn.props['aria-label'], '오늘 3/8잔 기록');
  (occBtn.props.onClick as () => void)();
  assert.equal(occOpened, 1);
  assert.equal(repStore.committed.length, 0);

  // Hit area CSS >= 44px for left ring
  const recCss = fs.readFileSync(path.join(__dirname, 'record/record.module.css'), 'utf8');
  const ringRule = recCss.slice(recCss.indexOf('.ring {'), recCss.indexOf('}', recCss.indexOf('.ring {')) + 1);
  assert.match(ringRule, /min-width:\s*44px/);
  assert.match(ringRule, /min-height:\s*44px/);
  const ringHostRule = recCss.slice(recCss.indexOf('.ringHost > .ring {'), recCss.indexOf('}', recCss.indexOf('.ringHost > .ring {')) + 1);
  assert.match(ringHostRule, /min-width:\s*44px/);
  assert.match(ringHostRule, /min-height:\s*44px/);
});

test('1b. 메타 줄 두 가지 형태("35% · 3일째" / "20% → 35% · 3일째"), 횟수·시간 짧은 메타, 비미리보기 유지', () => {
  const sameTask = mkTask('t-same', '기획안 정리', { percent: 35, own_values: { goal: { target: 100, unit: '%' } } });
  const changedTask = mkTask('t-chg', '코드 리팩터링', { percent: 35, own_values: { goal: { target: 100, unit: '%' } } });
  const countTask = mkTask('t-cnt', '물 마시기', { own_values: { goal: { target: 8, unit: '잔' } } });
  const timeTask = mkTask('t-time', '독서', { own_values: { goal: { target: 30, unit: '분' } } });
  const records = [
    mkRec('t-same', '2026-11-24', { percent: 15 }),
    mkRec('t-same', '2026-11-25', { percent: 35 }),
    mkRec('t-chg', '2026-11-24', { percent: 10 }),
    mkRec('t-chg', '2026-11-25', { percent: 20 }),
    mkRec('t-cnt', TODAY, { amount: 3 }),
    mkRec('t-time', TODAY, { amount: 10 }),
  ];
  const tasks = [sameTask, changedTask, countTask, timeTask];
  const store = makeStore(tasks, records);
  const block = getBlock(buildTaskBlocks(tasks, [], TODAY), 'day', TODAY);

  const renderDay = (preview: boolean) => renderToStaticMarkup(
    React.createElement(PreviewContext.Provider, { value: preview },
      React.createElement(DayBlock, {
        block,
        today: TODAY,
        store,
        menu: () => {},
        menuBlock: null,
        childOf: null,
        memoId: null,
        onMemoClose: () => {},
        editing: () => {},
        heldIds: new Set<string>(),
        conflicts: new Map(),
        showHeld: () => {},
        choose: () => {},
        moveGroup: () => {},
        showBlank: false,
      })),
  );

  // Preview: compact one-line meta without "지난번"
  const previewHtml = renderDay(true);
  assert.ok(previewHtml.includes('data-v4-record-meta="">35% · 3일째</span>'), previewHtml);
  assert.ok(previewHtml.includes('data-v4-record-meta="">20% → 35% · 3일째</span>'), previewHtml);
  assert.ok(previewHtml.includes('data-v4-record-meta="">3/8잔</span>'), previewHtml);
  assert.ok(previewHtml.includes('data-v4-record-meta="">10/30분</span>'), previewHtml);
  assert.ok(!previewHtml.includes('지난번'), 'preview meta omits redundant 지난번 wording');

  // Non-preview: unchanged legacy meta line and right-side 35%
  const nonPreviewHtml = renderDay(false);
  assert.ok(nonPreviewHtml.includes('3일째, 지난번 35%'), nonPreviewHtml);
  assert.ok(nonPreviewHtml.includes('3일째, 지난번 20%'), nonPreviewHtml);
  assert.ok(!nonPreviewHtml.includes('data-v4-record-meta='), 'non-preview does not emit preview record meta');
});

test('오늘 일반 줄에만 언제가 보이고 기존 마감 입구와 정해 둔 시간은 유지된다', () => {
  const day = localToday();
  const render = (over: Partial<TuTask>, readOnly = false) => {
    const row = mkTask('a', '책 반납', { do_date:day, ...over });
    return renderToStaticMarkup(React.createElement(LineWhenEnd, {
      store:{ ...makeStore([row]), readOnly }, id:row.id, row, at:row, list:{unit:'day',date:day},
      time:row.do_time, subSlots:null, past:false, openDay:()=>{},
    }));
  };
  assert.match(render({ due_date:day }), /data-row-due=.*data-tone="prompt"/);
  assert.match(render({ do_time:'13:00' }), /data-tone="plain".*>13:00<\/button>/);
  for (const row of [{status:'done'}, {status:'skipped'}, {parent_id:'p'}, {own_values:{milestone:true}},
    {ext:{event:{v:1}}}, {do_date:'2099-12-31'}, {do_unit:'week'}] as Partial<TuTask>[]) {
    assert.doesNotMatch(render(row), /data-tone="prompt"/);
  }
  assert.doesNotMatch(render({}, true), /언제 정하기/);
});

test('오늘 빈 시간은 걸리는 시간과 겹치는 칸을 빼고 15시가 비었을 때만 추천한다', () => {
  const free = (minutes: number, nowMin: number) => freeSlotsOn({
    tasks:[mkTask('b', '약속', {do_time:'15:30'})], repeats:[], occurrences:[], paused:new Set(),
    day:TODAY, today:TODAY, nowMin, minutes,
  }).more;
  assert.deepEqual(suggestedTimes(free(30, 13 * 60)), ['14:00','15:00','16:00']);
  assert.deepEqual(suggestedTimes(free(60, 13 * 60)), ['14:00','16:00','17:00']);
  assert.deepEqual(suggestedTimes(free(30, 8 * 60)), ['09:00','10:00','15:00']);
  assert.deepEqual(suggestedTimes(free(30, 23 * 60)), ['23:30']);
  assert.deepEqual(suggestedTimes(free(60, 23 * 60)), []);
  assert.deepEqual(timeChipList([], null), []);
  assert.deepEqual(timeChipList([], '10:30'), ['10:30']);
});

test('언제에서 시간 다음에 날짜가 보이고 마감·반복은 접힌다. 날짜와 시간은 기존 이동 경로를 쓴다', () => {
  const day = localToday(), row = mkTask('a', '책 반납', {do_date:day, due_date:day});
  const sent: unknown[] = [], props = {
    store:makeStore([row]), id:row.id, part:'today' as const, close:()=>sent.push('close'),
    detail:()=>{}, pick:()=>{}, move:(value:unknown)=>sent.push(value),
  };
  const html = renderToStaticMarkup(React.createElement(TaskWhenSheet, props));
  assert.match(html, /오늘 빈 시간.*>직접<.*>날짜<.*>오늘<.*>내일<.*2주 달력.*data-when-chip="due" aria-expanded="false".*<details><summary>반복/);
  assert.doesNotMatch(html, /시간 빼기|마감 날짜/);
  const due = renderToStaticMarkup(React.createElement(TaskWhenSheet, {...props,part:'due'}));
  assert.match(due, /마감 날짜/);
  const sheet = renderTree(TaskWhenSheet, props) as React.ReactElement<React.ComponentProps<typeof import('../line/WhenSheet').WhenSheet>>;
  assert.ok(sheet);
  const { time, calendar } = sheet.props;
  assert.ok(calendar && 'choose' in time);
  time.choose('15:00');
  const tomorrow = addDays(day, 1);
  calendar.onPickDay(tomorrow);
  const monday = startOfWeek(day);
  assert.deepEqual([...html.matchAll(/data-when-day="([^"]+)"/g)].map(m => m[1]),
    Array.from({ length:14 }, (_, i) => addDays(monday,i)));
  const wednesday = addDays(monday, 9);
  calendar.onPickDay(wednesday);
  assert.deepEqual(sent, ['close',{do_unit:'day',do_date:day,do_time:'15:00'},'close',{do_unit:'day',do_date:tomorrow},
    'close',{do_unit:'day',do_date:wednesday}]);
});

function dueInput(value: string | null, saved: (string | null)[]) {
  const { WhenSheet } = req('../line/WhenSheet') as typeof import('../line/WhenSheet');
  const tree = renderTree(WhenSheet, {
    title: '자료 16', kind: '할 일', dates: [], time: { note: '' }, part: 'due', close: () => {},
    due: { value, set: d => { saved.push(d); } },
  });
  return findElements(tree, el => el.type === 'input' && el.props['aria-label'] === '마감 날짜')[0];
}

test('언제 마감은 WebKit의 입력 중인 날짜를 덮어쓰지 않고 완성된 날짜만 전달한다', () => {
  const saved: (string | null)[] = [];
  const input = dueInput(null, saved);
  assert.equal(input.props.value, undefined, 'React must not restore the saved value after each key');
  const change = input.props.onChange as (event: { target: { value: string } }) => void;
  const date = '2026-12-11';
  for (let i = 1; i < date.length; i++) change({ target: { value: date.slice(0, i) } });
  change({ target: { value: '2026-02-30' } });
  assert.deepEqual(saved, []);
  change({ target: { value: date } });
  assert.deepEqual(saved, [date]);
  assert.equal(dueInput(date, saved).props.defaultValue, date);
});

test('마감 연도 입력 도중 Chromium이 보낸 change는 저장하거나 되돌리기 기록에 넣지 않는다', () => {
  for (const prior of [null, '2027-01-31']) {
    const saved: (string | null)[] = [];
    const input = dueInput(prior, saved).props;
    const target = { type: 'date', value: '' };
    const change = input.onChange as (event: { target: typeof target }) => void;
    const blur = input.onBlur as typeof change;
    for (const value of ['0002-01-31', '0020-01-31', '0202-01-31', '1999-12-31', '2101-01-01', '']) {
      target.value = value;
      change({ target });
      assert.deepEqual(saved, [], value);
      blur({ target });
      assert.equal(target.value, prior ?? '');
    }
    for (const year of ['0002', '0020', '0202', '2028']) {
      target.value = year + '-01-31';
      change({ target });
    }
    assert.deepEqual(saved, ['2028-01-31']);
  }
});

test('기존 마감의 월·일을 키로 고칠 때 첫 자리와 중간 날짜는 저장하지 않는다', () => {
  const prior = '2027-01-31', saved: (string | null)[] = [];
  const input = dueInput(prior, saved).props;
  const field = { type: 'date', value: prior };
  const change = input.onChange as (e: {target: typeof field}) => void;
  const keyDown = input.onKeyDown as (e: {key: string; currentTarget: typeof field; nativeEvent: object}) => void;
  const blur = input.onBlur as typeof change;
  const type = (key: string, value: string) => {
    keyDown?.({key, currentTarget: field, nativeEvent: {}});
    field.value = value;
    change({target: field});
  };
  type('2', '2027-01-02');
  assert.deepEqual(saved, []);
  blur({target: field});
  assert.deepEqual(saved, []);
  assert.equal(field.value, prior);
  type('0', '');
  type('3', '2027-03-31');
  type('1', '2027-03-01');
  assert.deepEqual(saved, []);
  type('5', '2027-03-15');
  blur({target: field});
  assert.deepEqual(saved, ['2027-03-15']);
  type('0', '');
  type('2', '2027-03-02');
  blur({target: field});
  type('5', '2027-03-05');
  blur({target: field});
  assert.deepEqual(saved, ['2027-03-15', '2027-03-02', '2027-03-05']);
});

test('2. 시간 위치(미리보기, 핵심 줄 A): 제목 오른쪽 [언제] 알약, 제목 전체 폭, 시간 유무와 무관한 왼쪽 정렬, 비미리보기 무변경', () => {
  // 핵심 줄 A: on the real today, so the pill is a live button (a past day's line shows it as a plain label).
  const day = localToday();
  const timedRange = mkTask('t-range', '디자인 리뷰', { do_date: day, do_time: '13:00', own_values: { duration: '2시간' }, percent: 35 });
  const timedSingle = mkTask('t-single', '점심 약속', { do_date: day, do_time: '12:30' });
  const untimed = mkTask('t-plain', '이메일 답장', { do_date: day, do_time: null });
  const store = makeStore([timedRange, timedSingle, untimed]);

  const renderLine = (t: TuTask, preview: boolean) => renderToStaticMarkup(
    React.createElement(PreviewContext.Provider, { value: preview },
      React.createElement(TuLine, { id: t.id, store, actions: actionsFor(t) })),
  );

  // Preview (핵심 줄 A, 12/9): the time is the [언제] pill at the row's right end, after the title (not above it).
  const rangeHtml = renderLine(timedRange, true);
  assert.ok(rangeHtml.includes('data-v4-title-col=""'));
  const titleIdx = rangeHtml.indexOf('<textarea');
  const timeIdx = rangeHtml.indexOf('>13:00\u201315:00</button>');
  assert.ok(titleIdx >= 0 && timeIdx > titleIdx && rangeHtml.indexOf('data-row-when') > titleIdx, 'time pill after the title');
  assert.ok(rangeHtml.indexOf('35%') < titleIdx, 'the small % stays above the title, no right-side 35% badge');

  const singleHtml = renderLine(timedSingle, true);
  assert.ok(!singleHtml.includes('data-v4-time-above=""'));
  assert.ok(singleHtml.indexOf('>12:30</button>') > singleHtml.indexOf('<textarea'));

  // A standalone line outside today's list still has no prompt.
  const untimedHtml = renderLine(untimed, true);
  assert.ok(untimedHtml.includes('data-v4-title-col=""'));
  assert.ok(!untimedHtml.includes('data-v4-time-above=""'));
  assert.ok(!untimedHtml.includes('data-row-when'));
  const todayHtml = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(TuLine, { id: untimed.id, store, actions: actionsFor(untimed), listUnit: 'day', listDay: day })));
  assert.match(todayHtml, /data-tone="prompt" aria-label="이메일 답장 언제 정하기">언제<\/button>/);

  // Non-preview line is strictly unchanged: no titleCol/timeAbove, plain HH:MM after textarea, and 35% kept
  const nonPreviewRange = renderLine(timedRange, false);
  assert.ok(!nonPreviewRange.includes('data-v4-title-col=""'));
  assert.ok(!nonPreviewRange.includes('data-v4-time-above=""'));
  assert.ok(!nonPreviewRange.includes('13:00\u201315:00'));
  assert.ok(nonPreviewRange.indexOf('<textarea') < nonPreviewRange.indexOf('>13:00</button>'), 'non-preview keeps time after textarea in trailing tag');
  assert.ok(nonPreviewRange.includes('35%'), 'non-preview keeps trailing percent');

  // CSS guarantees 4-column full-width titleCol with identical 44px left column for timed & untimed lines
  const v4Css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  const main5Rule = v4Css.slice(v4Css.indexOf('.root .main5,'), v4Css.indexOf('}', v4Css.indexOf('.root .main5,')) + 1);
  assert.match(main5Rule, /grid-template-columns:\s*44px minmax\(0,\s*1fr\) max-content 44px/);
  const titleColRule = v4Css.slice(v4Css.indexOf('.titleCol {'), v4Css.indexOf('}', v4Css.indexOf('.titleCol {')) + 1);
  assert.match(titleColRule, /display:\s*flex/);
  assert.match(titleColRule, /flex-direction:\s*column/);
  const timeBtnRule = v4Css.slice(v4Css.indexOf('.root .timeAbove > button {'), v4Css.indexOf('}', v4Css.indexOf('.root .timeAbove > button {')) + 1);
  assert.match(timeBtnRule, /font-size:\s*\.75rem/); // 12px at 100% (폰 글자 크기 1단계)
  assert.match(timeBtnRule, /color:\s*var\(--v4-ink2\)/);

  // PC time grid blocks stay untouched (never use data-v4-time-above)
  const pcSrc = fs.readFileSync(path.join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.ok(!pcSrc.includes('data-v4-time-above'));
});

/** Minimal stateful hook harness (useState + useEffect) to test live leaf-component ticking and cleanup. */
function mountLeaf<P>(Comp: (props: P) => React.ReactNode, initialProps: P) {
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  let props = initialProps;
  let mounted = true;
  let renders = 0;
  let tree: React.ReactNode = null;
  const states: unknown[] = [];
  const effects: Array<{ deps?: readonly unknown[]; cleanup?: () => void }> = [];

  const render = () => {
    if (!mounted) return;
    renders++;
    let sIdx = 0;
    let eIdx = 0;
    const pending: Array<{ index: number; fn: () => void | (() => void); deps?: readonly unknown[] }> = [];
    const prev = internals?.H;
    const dispatcher = {
      useState: (init: unknown) => {
        const i = sIdx++;
        if (i >= states.length) states.push(typeof init === 'function' ? (init as () => unknown)() : init);
        const setState = (next: unknown) => {
          if (!mounted) return;
          const prevVal = states[i];
          const val = typeof next === 'function' ? (next as (v: unknown) => unknown)(prevVal) : next;
          if (!Object.is(prevVal, val)) {
            states[i] = val;
            render();
          }
        };
        return [states[i], setState];
      },
      useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
        const i = eIdx++;
        const prevEff = effects[i];
        const changed = !prevEff || !deps || !prevEff.deps || deps.length !== prevEff.deps.length
          || deps.some((d, k) => !Object.is(d, prevEff.deps![k]));
        if (changed) pending.push({ index: i, fn, deps });
      },
    };
    if (internals) internals.H = dispatcher;
    try {
      tree = Comp(props);
    } finally {
      if (internals) internals.H = prev;
    }
    for (const p of pending) {
      effects[p.index]?.cleanup?.();
      const cleanup = p.fn();
      effects[p.index] = { deps: p.deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
    }
  };

  render();
  return {
    text: () => {
      const el = tree as React.ReactElement<{ children?: React.ReactNode }> | null;
      return String(el?.props.children ?? '');
    },
    renderCount: () => renders,
    rerender: (nextProps: P) => { props = nextProps; render(); },
    unmount: () => {
      mounted = false;
      for (const eff of effects) eff?.cleanup?.();
    },
  };
}

test('3. r2 P2: 실행 중 타이머 메타가 오늘 목록(DayBlock)과 반복 회차(RepeatRowV4)에서 매초 갱신되고, 멈춤·언마운트 시 정리되며 목록 전체를 재렌더하지 않는다', t => {
  const T0 = Date.parse('2026-11-26T09:00:00.000Z');
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: T0 });

  // 1. DayBlock and RepeatRowV4 both delegate timer meta to leaf RecordMeta (no setInterval in parents).
  const runningTask = mkTask('t-timer', '30분 독서', { own_values: { goal: { target: 30, unit: '분' } } });
  const runningRec = mkRec('t-timer', TODAY, { amount: 0, started_at: new Date(T0).toISOString() });
  const taskStore = makeStore([runningTask], [runningRec]);
  const block = getBlock(buildTaskBlocks([runningTask], [], TODAY), 'day', TODAY);

  const dayTree = renderTree(DayBlock, {
    block,
    today: TODAY,
    store: taskStore,
    menu: () => {},
    menuBlock: null,
    childOf: null,
    memoId: null,
    onMemoClose: () => {},
    editing: () => {},
    heldIds: new Set<string>(),
    conflicts: new Map(),
    showHeld: () => {},
    choose: () => {},
    moveGroup: () => {},
    showBlank: false,
  });
  const dayHtml = renderToStaticMarkup(
    React.createElement(PreviewContext.Provider, { value: true },
      React.createElement(DayBlock, {
        block,
        today: TODAY,
        store: taskStore,
        menu: () => {},
        menuBlock: null,
        childOf: null,
        memoId: null,
        onMemoClose: () => {},
        editing: () => {},
        heldIds: new Set<string>(),
        conflicts: new Map(),
        showHeld: () => {},
        choose: () => {},
        moveGroup: () => {},
        showBlank: false,
      })),
  );
  assert.ok(dayHtml.includes('data-v4-record-meta="">▶ 0:00</span>'), dayHtml);
  assert.ok(dayTree, 'DayBlock tree rendered');

  const rep: TuRepeat = {
    id: 'repeat-00000000-0000-4000-8000-000000000077',
    title: '달리기', memo: null, folder_id: null, time: null, checklist: [],
    rule: { freq: 'daily' }, start_date: '2026-11-01', ends: { kind: 'none' }, notify_off: false,
    stopped_on: null, prev_repeat_id: null, goal: { target: 30, unit: '분' },
    seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
    deleted_at: null, delete_batch: null, origin: null, ext: {}, groups: {},
  };
  const runningOcc: TuOccurrence = {
    repeat_id: rep.id, day: TODAY, status: 'open', percent: 33, amount: 10, time: null,
    done_on: null, title_snapshot: rep.title, done_item_ids: [], detached_task_id: null, memo: null,
    started_at: new Date(T0).toISOString(),
    ext: {}, at_ms: T0, device_id: 'device-1', seq: 2,
    created_at: new Date(T0).toISOString(), updated_at: new Date(T0).toISOString(), deleted_at: null,
  };
  const repStore = makeStore([], [], [rep], [runningOcc]);
  const repTree = renderTree(RepeatRowV4, { store: repStore, repeat: rep, day: TODAY, occurrence: runningOcc, today: TODAY });
  const repMetaEl = findElements(repTree, el => el.type === RecordMeta)[0];
  assert.ok(repMetaEl, 'RepeatRowV4 delegates goal meta to leaf RecordMeta component');
  const repHtml = renderToStaticMarkup(React.createElement(RepeatRowV4, { store: repStore, repeat: rep, day: TODAY, occurrence: runningOcc, today: TODAY }));
  assert.ok(repHtml.includes('data-v4-record-meta="">10/30분 · ▶ 0:00</div>'), repHtml);

  // Confirm neither DayBlock nor RepeatRowV4 runs its own setInterval (only RecordMeta ticks).
  const dayBlockSrc = fs.readFileSync(path.join(__dirname, 'DayBlock.tsx'), 'utf8');
  const repeatRowSrc = fs.readFileSync(path.join(__dirname, '../repeat/RepeatRowV4.tsx'), 'utf8');
  assert.ok(dayBlockSrc.includes('<RecordMeta '), 'DayBlock uses leaf RecordMeta');
  assert.ok(!dayBlockSrc.includes('setInterval'), 'DayBlock does not re-render whole day on a timer');
  assert.ok(!repeatRowSrc.includes('setInterval'), 'RepeatRowV4 does not re-render whole row on a timer');

  // 2. Idle meta (no running timer): does NOT start an interval or re-render over time.
  const idleView: RecordView = { mode: 'goal', goal: { target: 30, unit: '분' }, amount: 10, period: 'task', done: false, timerStartedAt: null };
  const idle = mountLeaf(RecordMeta, { view: idleView });
  assert.equal(idle.text(), '10/30분');
  const idleRenders = idle.renderCount();
  t.mock.timers.tick(5000);
  assert.equal(idle.renderCount(), idleRenders, 'no interval ticks when timer is not running');
  idle.unmount();

  // 3. Running timer (0 amount -> "▶ 0:00"): ticks every second (3.2s -> "▶ 0:03"), cleans up when stopped.
  const activeStart = Date.now();
  const runningView: RecordView = { mode: 'goal', goal: { target: 30, unit: '분' }, amount: 0, period: 'task', done: false, timerStartedAt: activeStart };
  const live = mountLeaf(RecordMeta, { view: runningView });
  assert.equal(live.text(), '▶ 0:00');
  t.mock.timers.tick(1000);
  assert.equal(live.text(), '▶ 0:01');
  t.mock.timers.tick(2200);
  assert.equal(live.text(), '▶ 0:03');

  // Stopping timer clears interval; advancing clock produces no more renders.
  live.rerender({ view: { ...runningView, amount: 3, timerStartedAt: null } });
  assert.equal(live.text(), '3/30분');
  const afterStopRenders = live.renderCount();
  t.mock.timers.tick(5000);
  assert.equal(live.renderCount(), afterStopRenders, 'interval stops when timer stops');
  live.unmount();

  // 4. Repeat occurrence timer ("10/30분 · ▶ 0:00") ticks and cleans up on unmount.
  const occStart = Date.now();
  const occView: RecordView = { mode: 'goal', goal: { target: 30, unit: '분' }, amount: 10, period: 'day', done: false, timerStartedAt: occStart };
  const occLive = mountLeaf(RecordMeta, { view: occView, as: 'div' });
  assert.equal(occLive.text(), '10/30분 · ▶ 0:00');
  t.mock.timers.tick(3000);
  assert.equal(occLive.text(), '10/30분 · ▶ 0:03');
  const beforeUnmount = occLive.renderCount();
  occLive.unmount();
  t.mock.timers.tick(5000);
  assert.equal(occLive.renderCount(), beforeUnmount, 'interval cleaned up on unmount');
});

test('4. 미리보기 포커스 강조: 클릭/탭 시 파란 테두리·탭 강조 제거 + 앱 색 커서·옅은 줄 배경, 키보드(:focus-visible) 1.5px 앱 색, 비미리보기 무변경', () => {
  const v4Css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8').replace(/\r\n/g, '\n');
  const repCss = fs.readFileSync(path.join(__dirname, '../repeat/RepeatEdit.module.css'), 'utf8').replace(/\r\n/g, '\n');
  const lineCss = fs.readFileSync(path.join(__dirname, '../line/TuLine.module.css'), 'utf8').replace(/\r\n/g, '\n');
  const tuTodaySrc = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8').replace(/\r\n/g, '\n');

  const rule = (css: string, marker: string) => {
    const idx = css.indexOf(marker);
    assert.ok(idx >= 0, 'missing CSS marker: ' + marker);
    return css.slice(idx, css.indexOf('}', idx) + 1);
  };

  // 1. Preview root overrides global blue focus tokens and disables Android tap highlight on task lines & inputs.
  const rootRule = rule(v4Css, '.root {');
  assert.match(rootRule, /--flowme-focus:\s*var\(--v4-focus\)/);
  assert.match(rootRule, /--flowme-focus-outline:\s*2px solid var\(--v4-focus\)/);
  const tapRule = rule(v4Css, '.root button,\n.root input,');
  assert.match(tapRule, /:global\(\[data-tu-line\]\)/);
  assert.match(tapRule, /:global\(\[data-v4-repeat-row\]\)/);
  assert.match(tapRule, /-webkit-tap-highlight-color:\s*transparent/);
  const caretRule = rule(v4Css, '.root textarea,\n.root input {');
  assert.match(caretRule, /caret-color:\s*var\(--v4-acc\)/);

  // 2. Task lines across today, folder lists, and detail views (.root scope, not only .section):
  //    no blue focus outline on click/tap, faint --v4-tint row fill while writing.
  const lineFocusRule = rule(v4Css, '.root :global([data-tu-line] textarea:focus),');
  assert.match(lineFocusRule, /:global\(\[data-tu-line\] textarea:focus-visible\)/);
  assert.match(lineFocusRule, /outline:\s*none\s*!important/);
  const lineFillRule = rule(v4Css, '.root :global([data-tu-line]:focus-within:not([data-v4-drop-day] *)) > div:first-child,');
  assert.ok(lineFillRule.includes('[data-v4-drop-day] [data-tu-line]:has(textarea:focus, :focus-visible)'));
  assert.match(lineFillRule, /background:\s*var\(--v4-tint\)/);

  // Detail & repeat text fields also suppress global blue :focus-visible outline and keep app-colour caret.
  assert.match(rule(v4Css, '.root .dmemo :global(textarea:focus),'), /outline:\s*none\s*!important/);
  assert.match(rule(v4Css, '.root .dtitleInput:focus,'), /outline:\s*none\s*!important/);
  assert.match(rule(v4Css, '.root .dedit input:focus,'), /outline:\s*none\s*!important/);
  assert.match(rule(repCss, '.titleInput {'), /caret-color:\s*var\(--v4-acc\)/);
  assert.match(rule(repCss, '.titleInput {'), /-webkit-tap-highlight-color:\s*transparent/);
  assert.match(rule(repCss, '.titleInput:focus,'), /outline:\s*none\s*!important/);
  assert.match(rule(repCss, '.memoInput:focus,'), /outline:\s*none\s*!important/);

  // 3. Keyboard focus only (:focus-visible, including ↑↓ stops and keyboard-focused task lines):
  //    parts rules v1.3 (1-4 --fm-focus): a 2px --v4-focus outline/inset without changing row height.
  const btnKbRule = rule(v4Css, '.root button:focus-visible,');
  assert.match(btnKbRule, /outline:\s*2px solid var\(--v4-focus\)\s*!important/);
  assert.match(btnKbRule, /outline-offset:\s*-2px\s*!important/);
  const navFocusRule = rule(v4Css, '.root .navRow:focus,');
  assert.match(navFocusRule, /outline:\s*none\s*!important/);
  const navKbRule = rule(v4Css, '.root .navRow:focus-visible,');
  assert.match(navKbRule, /outline:\s*2px solid var\(--v4-focus\)\s*!important/);
  assert.match(navKbRule, /outline-offset:\s*-2px\s*!important/);
  const kbLineRule = rule(v4Css, '.root[data-v4-kb-focus] :global([data-tu-line]:has(textarea[data-tu-title]:focus-visible)) > div:first-child {');
  assert.match(kbLineRule, /box-shadow:\s*inset 0 0 0 2px var\(--v4-focus\)/);
  assert.match(rule(repCss, ':global([data-tu-preview="today-v4"][data-v4-kb-focus]) .rowEditing {'), /box-shadow:\s*inset 0 0 0 2px var\(--v4-focus\)/);

  // 4. Non-preview path stays untouched (modality listener is preview-gated; TuLine.module.css unchanged).
  assert.ok(tuTodaySrc.includes("if(!preview)return;\n    const host=app.current?.closest<HTMLElement>('[data-tu-preview=\"today-v4\"]');"), 'keyboard focus modality effect is preview-only');
  assert.ok(!lineCss.includes('--v4-acc') && !lineCss.includes('--v4-tint'), 'non-preview TuLine.module.css stays unchanged');
});

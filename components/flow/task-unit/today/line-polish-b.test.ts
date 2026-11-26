import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { getBlock } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuTask } from '../../../../lib/flow/task-unit/model/types';

// Node's static React renderer has no browser stylesheet loader.
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { TuLine } = req('../line/TuLine') as typeof import('../line/TuLine');
const { DayBlock } = req('./DayBlock') as typeof import('./DayBlock');
const { PreviewContext } = req('./preview-context') as typeof import('./preview-context');
const { RecordSlot, OccurrenceRecord } = req('./record/RecordSlots') as typeof import('./record/RecordSlots');
const { RecordRing } = req('./record/RecordParts') as typeof import('./record/RecordParts');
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
  deleted_at: null, seq: 1, created_at: day + 'T00:00:00Z', updated_at: day + 'T00:00:00Z',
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
  assert.ok(repHtml.includes('data-v4-time-above=""') && repHtml.indexOf('12:30') < repHtml.indexOf('data-v4-repeat-title=""'), 'RepeatRowV4 places time above title');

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

test('2. 시간 위치(미리보기): 제목 위 작은 회색 라벨, 제목 전체 폭, 시간 유무와 무관한 왼쪽 정렬, 비미리보기 무변경', () => {
  const timedRange = mkTask('t-range', '디자인 리뷰', { do_time: '13:00', own_values: { duration: '2시간' }, percent: 35 });
  const timedSingle = mkTask('t-single', '점심 약속', { do_time: '12:30' });
  const untimed = mkTask('t-plain', '이메일 답장', { do_time: null });
  const store = makeStore([timedRange, timedSingle, untimed]);

  const renderLine = (t: TuTask, preview: boolean) => renderToStaticMarkup(
    React.createElement(PreviewContext.Provider, { value: preview },
      React.createElement(TuLine, { id: t.id, store, actions: actionsFor(t) })),
  );

  // Preview: time sits inside data-v4-title-col > data-v4-time-above ABOVE <textarea>
  const rangeHtml = renderLine(timedRange, true);
  assert.ok(rangeHtml.includes('data-v4-title-col=""'));
  assert.ok(rangeHtml.includes('data-v4-time-above=""'));
  const colStart = rangeHtml.indexOf('data-v4-title-col=""');
  const timeIdx = rangeHtml.indexOf('>13:00\u201315:00</button>');
  const titleIdx = rangeHtml.indexOf('<textarea');
  assert.ok(colStart >= 0 && timeIdx > colStart && titleIdx > timeIdx, 'time label sits above textarea inside titleCol');
  assert.ok(!rangeHtml.includes('>35%<'), 'no right-side 35% badge in preview');

  const singleHtml = renderLine(timedSingle, true);
  assert.ok(singleHtml.includes('data-v4-time-above=""'));
  assert.ok(singleHtml.indexOf('>12:30</button>') < singleHtml.indexOf('<textarea'));

  // Untimed line uses the exact same data-v4-title-col wrapper (same left edge) without timeAbove
  const untimedHtml = renderLine(untimed, true);
  assert.ok(untimedHtml.includes('data-v4-title-col=""'));
  assert.ok(!untimedHtml.includes('data-v4-time-above=""'));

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
  assert.match(timeBtnRule, /font-size:\s*12px/);
  assert.match(timeBtnRule, /color:\s*var\(--v4-ink-dim\)/);

  // PC time grid blocks stay untouched (never use data-v4-time-above)
  const pcSrc = fs.readFileSync(path.join(__dirname, 'PcTimePanel.tsx'), 'utf8');
  assert.ok(!pcSrc.includes('data-v4-time-above'));
});

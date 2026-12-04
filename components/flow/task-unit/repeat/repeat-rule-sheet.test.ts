// S1 통합 반복 시트 UI · 지연 로딩(G-02) · 토큰/터치 영역/스크롤 · 지난 날 접기 UI 테스트
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';

const req = createRequire(__filename);
req.extensions['.css'] = m => {
  m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) });
};
Object.assign(globalThis, { React });

const { RepeatRuleSheet, RepeatPauseSheet } = req('./RepeatRuleSheet') as typeof import('./RepeatRuleSheet');
const { RepeatRowV4 } = req('./RepeatRowV4') as typeof import('./RepeatRowV4');
const { PastDays } = req('../today/PastDays') as typeof import('../today/PastDays');

const TODAY = '2026-12-04';

const mkRepeat = (over: Partial<TuRepeat> = {}): TuRepeat => ({
  id: 'repeat-00000000-0000-4000-8000-000000000010',
  title: '화분 물 주기',
  memo: null,
  folder_id: null,
  time: null,
  checklist: [],
  rule: { freq: 'weekly', interval: 2, weekdays: [5] },
  start_date: '2026-11-06',
  ends: { kind: 'none' },
  notify_off: false,
  stopped_on: null,
  prev_repeat_id: null,
  seq: 2,
  created_at: '2026-11-06T00:00:00Z',
  updated_at: '2026-11-06T00:00:00Z',
  deleted_at: null,
  delete_batch: null,
  origin: null,
  ext: {},
  groups: {},
  ...over,
});

const mkOcc = (repeat: TuRepeat, day: string, over: Partial<TuOccurrence> = {}): TuOccurrence => ({
  repeat_id: repeat.id,
  day,
  status: 'open',
  percent: 0,
  time: repeat.time,
  done_on: null,
  title_snapshot: repeat.title,
  done_item_ids: [],
  detached_task_id: null,
  memo: null,
  ext: {},
  at_ms: Date.parse(day + 'T00:00:00Z'),
  device_id: 'device-1',
  seq: 3,
  created_at: day + 'T00:00:00Z',
  updated_at: day + 'T00:00:00Z',
  deleted_at: null,
  ...over,
});

const makeStore = (repeats: TuRepeat[], occurrences: TuOccurrence[] = []): TuStore =>
  ({
    deviceId: 'device-1',
    readOnly: false,
    getFolders: () => [],
    getTasks: () => [],
    getTask: () => undefined,
    getRecordNotes: () => [],
    getDayRecords: () => [],
    getRepeats: () => repeats,
    getOccurrences: () => occurrences,
    getDayMemos: () => [],
    getConflicts: () => [],
    getHeld: () => [],
    subscribe: () => () => {},
    subscribeStatus: () => () => {},
  }) as unknown as TuStore;

test('RepeatRuleSheet: 달력 6개 칩 · 더 보기(음력 곧 열려요) · 매달 말일 안내 · 다음 3번 미리 보기 · PC 패널', () => {
  const html = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '월세 납부',
        rule: { freq: 'monthly', month_day: 31 },
        start_date: '2027-01-15',
        ends: { kind: 'none' },
      },
      minDay: '2027-01-01',
      pane: true,
      initialMoreOpen: true,
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(html.includes('data-v4-repeat-pane="true"'));
  assert.ok(html.includes('달력 날짜대로') && html.includes('며칠·몇 주 간격으로'));
  for (const label of ['매일', '매주', '평일마다', '매달', '매달 말일', '매년']) {
    assert.ok(html.includes('>' + label + '</button>'), 'preset chip: ' + label);
  }
  assert.ok(html.includes('매달 N째 요일') && html.includes('매달 안에(날짜 없이)') && html.includes('주 몇 번') && html.includes('매년 여러 달'));
  // S3a: LUNAR_WRITE on after the KASI check, so the 음력 날짜 row is no longer marked 'soon' (its screen comes with S3b).
  assert.ok(html.includes('data-v4-repeat-lunar="ready"') && !html.includes('곧 열려요'));
  assert.ok(html.includes('말일을 고르면 첫 날짜가 1/31로 맞춰져요.'), 'end-of-month shift notice');
  assert.ok(html.includes('1/31') && html.includes('2/28') && html.includes('3/31'), 'next 3 preview dates');
});

test('RepeatRuleSheet: 간격 반복(끝낸 날부터 / 원래 날짜부터), 매년 여러 달 1~12월 그리드, 주 몇 번, 쉬는 기간 뷰', () => {
  const ivHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '화분 물 주기',
        rule: { freq: 'weekly', interval: 2, weekdays: [5] },
        start_date: '2026-11-06',
        ends: { kind: 'none' },
      },
      minDay: '2026-11-06',
      lastDoneOn: '2026-11-20',
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(ivHtml.includes('data-v4-repeat-mode="interval"'));
  assert.ok(ivHtml.includes('끝낸 날부터') && ivHtml.includes('원래 날짜부터'));
  assert.ok(ivHtml.includes('마지막 11/20'));
  assert.ok(!ivHtml.includes('data-v4-repeat-preset="daily"'), 'calendar chips hidden in interval mode');

  const multiHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '분기 정산',
        rule: { freq: 'yearly', months: [3, 6, 9, 12], month_day: 31 },
        start_date: '2027-01-01',
        ends: { kind: 'none' },
      },
      minDay: '2027-01-01',
      initialView: 'yearly-multi',
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(multiHtml.includes('data-v4-repeat-yearly-multi=""'));
  for (let m = 1; m <= 12; m++) assert.ok(multiHtml.includes(`data-v4-repeat-month="${m}"`));
  assert.ok(multiHtml.includes('매년 3·6·9·12월 말일'));

  const weeklyHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '운동',
        rule: { freq: 'weekly', period_only: true },
        start_date: '2026-12-04',
        ends: { kind: 'none' },
        goal: { target: 3, unit: '회' },
      },
      minDay: '2026-12-04',
      initialView: 'weekly-count',
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(weeklyHtml.includes('정하지 않아요') && weeklyHtml.includes('요일 고르기'));
  assert.ok(weeklyHtml.includes('오늘 목록에는 이번 주 0/3으로 보여요.'));

  const rep = mkRepeat({ rule: { freq: 'weekly', weekdays: [2, 4, 6] }, start_date: '2026-12-01' });
  const pauseHtml = renderToStaticMarkup(
    React.createElement(RepeatPauseSheet, {
      repeat: rep,
      occurrences: [],
      today: TODAY,
      minDay: '2026-12-24',
      defaultFrom: '2026-12-24',
      defaultTo: '2027-01-03',
      onPause: async () => {},
      close: () => {},
    }),
  );
  assert.ok(pauseHtml.includes('min="2026-12-05"'), 'pause start date minimum is tomorrow');
  assert.ok(pauseHtml.includes('한 번에 최대 6개월까지 쉴 수 있어요.'));
  assert.ok(pauseHtml.includes('5번 건너뛰기'));
  assert.ok(pauseHtml.includes('쉬는 기간 5번 건너뜀 · 12/24~1/3'));

  // FIX 1 UI: selecting today in pause sheet shows today guidance and disables submit
  const pauseTodayHtml = renderToStaticMarkup(
    React.createElement(RepeatPauseSheet, {
      repeat: rep,
      occurrences: [],
      today: TODAY,
      minDay: TODAY,
      defaultFrom: TODAY,
      defaultTo: '2026-12-10',
      onPause: async () => {},
      close: () => {},
    }),
  );
  assert.ok(pauseTodayHtml.includes('오늘 회차는 [이번은 안 함]으로 건너뛸 수 있어요. 쉬는 기간은 내일부터 고를 수 있어요.'));
  assert.match(pauseTodayHtml, /disabled=""[^>]*data-v4-repeat-pause-submit|data-v4-repeat-pause-submit=""[^>]*disabled/);

  // FIX 1 UI: RepeatRuleSheet pause sub-view defaults to tomorrow when defaultFrom is omitted
  const rulePauseHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: { title: '영어', rule: rep.rule, start_date: TODAY, ends: { kind: 'none' } },
      minDay: TODAY,
      initialView: 'pause',
      pauseContext: { repeat: rep, occurrences: [], today: TODAY, onPause: async () => {} },
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(rulePauseHtml.includes('value="2026-12-05"') && rulePauseHtml.includes('min="2026-12-05"'));

  // P2 3 UI: monthly period_only ('매달 안에(날짜 없이)') opens 더 보기, marks pressed, shows ruleLabel '매달 안에', hides time
  const monthlyPeriodHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '카드값 확인',
        rule: { freq: 'monthly', period_only: true },
        start_date: TODAY,
        ends: { kind: 'none' },
      },
      minDay: TODAY,
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(monthlyPeriodHtml.includes('data-v4-repeat-more-item="monthly-period"'));
  assert.match(monthlyPeriodHtml, /aria-pressed="true"[^>]*data-v4-repeat-more-item="monthly-period"/);
  assert.ok(monthlyPeriodHtml.includes('매달 안에(날짜 없이)'));
  assert.ok(monthlyPeriodHtml.includes('>매달 안에<'));
  assert.ok(monthlyPeriodHtml.includes('12월 안에 날짜 없이 보여요.'));
  assert.ok(!monthlyPeriodHtml.includes('type="time"'), 'monthly period_only hides time input');

  // Fix 3 UI: editing an existing repeat on Fri 12/4 -> weekly 3x shows next Monday (12/7), never '이번 주 0/3'
  const editWeeklyMainHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '러닝',
        rule: { freq: 'weekly', period_only: true },
        start_date: TODAY,
        ends: { kind: 'none' },
        goal: { target: 3, unit: '회' },
      },
      minDay: TODAY,
      forwardEdit: true,
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(editWeeklyMainHtml.includes('12/7'), 'main preview names next Monday 12/7');
  assert.ok(editWeeklyMainHtml.includes('다음 주(12/7 월)부터 주 3회로 바뀌어요'));
  assert.ok(!editWeeklyMainHtml.includes('빠지고'));
  assert.ok(!editWeeklyMainHtml.includes('이번 주 0/3'), 'main preview hides misleading 이번 주 0/3');
  assert.ok(editWeeklyMainHtml.includes('12/7(월) 주부터'), 'period start note shows 12/7(월) 주부터');

  const editWeeklySubHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '러닝',
        rule: { freq: 'daily' },
        start_date: TODAY,
        ends: { kind: 'none' },
      },
      minDay: TODAY,
      forwardEdit: true,
      initialView: 'weekly-count',
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(editWeeklySubHtml.includes('12/7'), 'weekly-count sub-view preview names 12/7 even before applying');
  assert.ok(!editWeeklySubHtml.includes('이번 주 0/3'), 'weekly-count sub-view hides misleading 이번 주 0/3');

  // Fix 3 UI: editing on Monday 11/30 applies from 11/30 immediately
  const editMondayHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '러닝',
        rule: { freq: 'weekly', period_only: true },
        start_date: '2026-11-30',
        ends: { kind: 'none' },
        goal: { target: 3, unit: '회' },
      },
      minDay: '2026-11-30',
      forwardEdit: true,
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(editMondayHtml.includes('11/30(월) 주부터'));
  assert.ok(editMondayHtml.includes('이번 주 0/3'));

  // Fix 3 UI: editing to monthly period_only on Fri 12/4 shows next month 1/1
  const editMonthlyHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '공과금',
        rule: { freq: 'monthly', period_only: true },
        start_date: TODAY,
        ends: { kind: 'none' },
      },
      minDay: TODAY,
      forwardEdit: true,
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(editMonthlyHtml.includes('1/1'), 'monthly edit preview names 1/1');
  assert.ok(editMonthlyHtml.includes('다음 달(1/1)부터 매달 안에로 바뀌어요'));
  assert.ok(!editMonthlyHtml.includes('빠지고'));
  assert.ok(editMonthlyHtml.includes('2027년 1월부터'));

  // Fix 4b UI: Fri+Sat repeat on 12/4 -> weekly 3x shows dropped 금 12/4 · 토 12/5 in preview; done 12/4 is excluded
  const friSatRep = mkRepeat({
    id: 'repeat-00000000-0000-4000-8000-000000000411',
    title: '주말 운동',
    rule: { freq: 'weekly', weekdays: [5, 6] },
    start_date: '2026-11-27',
  });
  const friSatMainHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '주말 운동',
        rule: { freq: 'weekly', period_only: true },
        start_date: TODAY,
        ends: { kind: 'none' },
        goal: { target: 3, unit: '회' },
      },
      minDay: TODAY,
      forwardEdit: true,
      sourceSeries: { repeat: friSatRep, occurrences: [] },
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(
    friSatMainHtml.includes('이번 주 남은 금 12/4 · 토 12/5는 빠지고, 다음 주(12/7 월)부터 주 3회로 바뀌어요'),
    'Fri+Sat main preview honestly lists dropped 금 12/4 · 토 12/5 and 12/7',
  );
  const friSatSubHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '주말 운동',
        rule: { freq: 'weekly', period_only: true },
        start_date: TODAY,
        ends: { kind: 'none' },
        goal: { target: 3, unit: '회' },
      },
      minDay: TODAY,
      forwardEdit: true,
      initialView: 'weekly-count',
      sourceSeries: { repeat: friSatRep, occurrences: [] },
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(
    friSatSubHtml.includes('이번 주 남은 금 12/4 · 토 12/5는 빠지고, 다음 주(12/7 월)부터 주 3회로 바뀌어요'),
    'Fri+Sat weekly-count sub-view preview also lists dropped 금 12/4 · 토 12/5 and 12/7',
  );

  // Completed 12/4 is NOT listed in dropped preview
  const friSatDoneHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '주말 운동',
        rule: { freq: 'weekly', period_only: true },
        start_date: TODAY,
        ends: { kind: 'none' },
        goal: { target: 3, unit: '회' },
      },
      minDay: TODAY,
      forwardEdit: true,
      sourceSeries: {
        repeat: friSatRep,
        occurrences: [mkOcc(friSatRep, TODAY, { status: 'done', percent: 100, done_on: TODAY })],
      },
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(
    friSatDoneHtml.includes('이번 주 남은 토 12/5는 빠지고, 다음 주(12/7 월)부터 주 3회로 바뀌어요'),
    'completed 12/4 is omitted from dropped preview',
  );
  assert.ok(!friSatDoneHtml.includes('금 12/4'));

  // Daily repeat on 12/4 -> weekly 3x splits on 12/7 so preview has no '빠지고'
  const dailyRep = mkRepeat({
    id: 'repeat-00000000-0000-4000-8000-000000000412',
    title: '매일 운동',
    rule: { freq: 'daily' },
    start_date: '2026-11-30',
  });
  const dailyEditHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '매일 운동',
        rule: { freq: 'weekly', period_only: true },
        start_date: TODAY,
        ends: { kind: 'none' },
        goal: { target: 3, unit: '회' },
      },
      minDay: TODAY,
      forwardEdit: true,
      sourceSeries: { repeat: dailyRep, occurrences: [] },
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(dailyEditHtml.includes('다음 주(12/7 월)부터 주 3회로 바뀌어요'));
  assert.ok(!dailyEditHtml.includes('빠지고'));

  // Tue+Thu repeat on 12/3 -> monthly period_only shows max 3 dropped days + 'N개 더' and 1/1
  const tueThuRep = mkRepeat({
    id: 'repeat-00000000-0000-4000-8000-000000000413',
    title: '필라테스',
    rule: { freq: 'weekly', weekdays: [2, 4] },
    start_date: '2026-12-01',
  });
  const tueThuMonthHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '필라테스',
        rule: { freq: 'monthly', period_only: true },
        start_date: '2026-12-03',
        ends: { kind: 'none' },
      },
      minDay: '2026-12-03',
      forwardEdit: true,
      sourceSeries: { repeat: tueThuRep, occurrences: [] },
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(
    tueThuMonthHtml.includes('이번 달 남은 목 12/3 · 화 12/8 · 목 12/10 외 6개 더는 빠지고, 다음 달(1/1)부터 매달 안에로 바뀌어요'),
    'monthly edit preview caps dropped list at 3 + N개 더',
  );

  // Fix 3 UI: creating a brand-new weekly 3x repeat on Fri 12/4 still shows '이번 주 0/3'
  const createWeeklyMainHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '새 운동',
        rule: { freq: 'weekly', period_only: true },
        start_date: TODAY,
        ends: { kind: 'none' },
        goal: { target: 3, unit: '회' },
      },
      minDay: TODAY,
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(createWeeklyMainHtml.includes('이번 주 0/3'), 'new repeat keeps 이번 주 0/3 preview');
  assert.ok(createWeeklyMainHtml.includes('11/30(월) 주부터'));
});

test('TaskDetail 반복 규칙 저장: 금 12/4 매일→주 3회 시 단일 repeat.split(12/7) · 이번 주 매일 유지 · 저장 안내 12/7', async () => {
  const { newOpId, newRepeatId } = req('../../../../lib/flow/task-unit/model/ids') as typeof import('../../../../lib/flow/task-unit/model/ids');
  const { TuMemoryBackend } = req('../../../../lib/flow/task-unit/server/memory-backend') as typeof import('../../../../lib/flow/task-unit/server/memory-backend');
  const { createTuStore } = req('../../../../lib/flow/task-unit/store/create-store') as typeof import('../../../../lib/flow/task-unit/store/create-store');
  const { memoryDatabase } = req('../../../../lib/flow/task-unit/store/idb') as typeof import('../../../../lib/flow/task-unit/store/idb');
  const { TaskDetail } = req('../today/TaskDetail') as typeof import('../today/TaskDetail');
  const { SNACK_EVENT } = req('../today/preview-context') as typeof import('../today/preview-context');
  type TuRequest = import('../../../../lib/flow/task-unit/model/wire').TuRequest;

  const owner = 'task-detail-fix3-test';
  const clock = Date.parse(TODAY + 'T03:00:00Z');
  const backend = new TuMemoryBackend([owner], () => clock);
  const requests: TuRequest[] = [];
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => clock,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: k => { storage.delete(k); },
    },
    transport: async r => {
      requests.push(r);
      return backend.handle(owner, r);
    },
    wait: async () => {},
  });

  const snacks: Array<{ text: string; undo?: { firstOpId: string } }> = [];
  const savedWin = (globalThis as { window?: unknown }).window;
  const savedDoc = (globalThis as { document?: unknown }).document;
  const savedCE = (globalThis as { CustomEvent?: unknown }).CustomEvent;
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prevH = internals?.H;

  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const renderStateful = <P,>(Comp: (props: P) => React.ReactNode, props: P): React.ReactNode => {
    let si = 0;
    let ri = 0;
    if (internals) {
      internals.H = {
        useState: (init: unknown) => {
          const i = si++;
          if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
          return [states[i], (v: unknown) => {
            states[i] = typeof v === 'function' ? (v as (p: unknown) => unknown)(states[i]) : v;
          }];
        },
        useMemo: (fn: () => unknown) => fn(),
        useCallback: (fn: unknown) => fn,
        useRef: (init: unknown) => {
          const i = ri++;
          if (!(i in refs)) refs[i] = { current: init };
          return refs[i];
        },
        useEffect: () => {},
        useLayoutEffect: () => {},
        useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
        useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
      };
    }
    return Comp(props);
  };
  const findAll = (
    node: React.ReactNode,
    pred: (el: React.ReactElement<Record<string, unknown>>) => boolean,
    out: React.ReactElement<Record<string, unknown>>[] = [],
  ): React.ReactElement<Record<string, unknown>>[] => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
      for (const child of node) findAll(child, pred, out);
      return out;
    }
    const el = node as React.ReactElement<Record<string, unknown>>;
    if (pred(el)) out.push(el);
    if (el.props && 'children' in el.props) findAll(el.props.children as React.ReactNode, pred, out);
    return out;
  };

  try {
    (globalThis as { CustomEvent?: unknown }).CustomEvent = class {
      constructor(public type: string, public init?: { detail?: { text: string; undo?: { firstOpId: string } } }) {}
      get detail() { return this.init?.detail; }
    };
    (globalThis as { window?: unknown }).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: (ev: { type?: string; detail?: { text: string; undo?: { firstOpId: string } } }) => {
        if (ev.type === SNACK_EVENT && ev.detail) snacks.push(ev.detail);
      },
    };
    (globalThis as { document?: unknown }).document = {
      visibilityState: 'visible',
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    const repId = newRepeatId();
    await store.commitOps([{
      kind: 'repeat.put',
      id: repId,
      opId: newOpId(),
      at: clock,
      row: { title: '러닝', rule: { freq: 'daily' }, start_date: '2026-11-30', ends: { kind: 'none' } },
    }]);
    await store.flush();
    requests.length = 0;

    const props = { kind: 'repeat' as const, store, repeatId: repId, day: TODAY, today: TODAY, close: () => {} };
    let tree = renderStateful(TaskDetail, props);
    const ruleBtn = findAll(tree, el => el.type === 'button' && el.props['data-v4-detail-row'] === 'repeat-rule')[0];
    assert.ok(ruleBtn, 'repeat rule row exists');
    (ruleBtn.props.onClick as () => void)();
    tree = renderStateful(TaskDetail, props);

    const sheetEl = findAll(tree, el => el.props && 'forwardEdit' in el.props && 'save' in el.props)[0];
    assert.ok(sheetEl, 'TaskDetail renders LazyRepeatRuleSheet with forwardEdit');
    assert.equal(sheetEl.props.forwardEdit, true);

    await (sheetEl.props.save as (draft: Record<string, unknown>) => Promise<void>)({
      ...(sheetEl.props.draft as Record<string, unknown>),
      rule: { freq: 'weekly', period_only: true },
      goal: { target: 3, unit: '회' },
      start_date: TODAY,
      ends: { kind: 'none' },
    });
    await store.flush();
    assert.deepEqual(store.getHeld(), []);

    const sentOps = requests
      .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
      .flatMap(r => r.batch.commands.flatMap(c => c.ops));
    assert.equal(sentOps.length, 1);
    assert.equal(sentOps[0].kind, 'repeat.split');
    assert.equal(sentOps[0].kind === 'repeat.split' ? sentOps[0].day : '', '2026-12-07');
    assert.equal(sentOps[0].kind === 'repeat.split' ? sentOps[0].row.start_date : '', '2026-12-07');

    // This week keeps daily occurrences; next week starts weekly 3x
    const thisWeek = projectRepeats(store.getRepeats(), store.getOccurrences(), '2026-11-30', '2026-12-06', TODAY);
    assert.equal(thisWeek.filter(r => r.unit === 'day').length, 7);
    assert.equal(thisWeek.filter(r => r.unit === 'week').length, 0);
    const nextWeek = projectRepeats(store.getRepeats(), store.getOccurrences(), '2026-12-07', '2026-12-13', TODAY);
    assert.equal(nextWeek.length, 1);
    assert.equal(nextWeek[0].day, '2026-12-07');

    // Save notice matches next Monday 12/7 without '빠지고' and never says '이번 주 0/3'
    assert.ok(snacks.length >= 1, 'emits save notice snackbar');
    assert.equal(snacks.at(-1)!.text, '다음 주(12/7 월)부터 주 3회로 바뀌어요');
    assert.ok(!snacks.at(-1)!.text.includes('빠지고'));
    assert.ok(!snacks.at(-1)!.text.includes('이번 주 0/3'));
  } finally {
    store.close();
    if (internals) internals.H = prevH;
    if (savedWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = savedWin;
    if (savedDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = savedDoc;
    if (savedCE === undefined) delete (globalThis as { CustomEvent?: unknown }).CustomEvent;
    else (globalThis as { CustomEvent?: unknown }).CustomEvent = savedCE;
  }
});

test('TaskDetail 고침 4b: 금·토 12/4→주 3회(빠짐 안내 · 완료 회차 제외) 및 화·목/매일→매달 안에 저장 안내', async () => {
  const { newOpId, newRepeatId } = req('../../../../lib/flow/task-unit/model/ids') as typeof import('../../../../lib/flow/task-unit/model/ids');
  const { TuMemoryBackend } = req('../../../../lib/flow/task-unit/server/memory-backend') as typeof import('../../../../lib/flow/task-unit/server/memory-backend');
  const { createTuStore } = req('../../../../lib/flow/task-unit/store/create-store') as typeof import('../../../../lib/flow/task-unit/store/create-store');
  const { memoryDatabase } = req('../../../../lib/flow/task-unit/store/idb') as typeof import('../../../../lib/flow/task-unit/store/idb');
  const { TaskDetail } = req('../today/TaskDetail') as typeof import('../today/TaskDetail');
  const { SNACK_EVENT } = req('../today/preview-context') as typeof import('../today/preview-context');
  type TuRequest = import('../../../../lib/flow/task-unit/model/wire').TuRequest;

  const owner = 'task-detail-fix4b-test';
  const clock = Date.parse(TODAY + 'T03:00:00Z');
  const savedWin = (globalThis as { window?: unknown }).window;
  const savedDoc = (globalThis as { document?: unknown }).document;
  const savedCE = (globalThis as { CustomEvent?: unknown }).CustomEvent;
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prevH = internals?.H;

  const findAll = (
    node: React.ReactNode,
    pred: (el: React.ReactElement<Record<string, unknown>>) => boolean,
    out: React.ReactElement<Record<string, unknown>>[] = [],
  ): React.ReactElement<Record<string, unknown>>[] => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
      for (const child of node) findAll(child, pred, out);
      return out;
    }
    const el = node as React.ReactElement<Record<string, unknown>>;
    if (pred(el)) out.push(el);
    if (el.props && 'children' in el.props) findAll(el.props.children as React.ReactNode, pred, out);
    return out;
  };

  async function runScenario(cfg: {
    initialRule: import('../../../../lib/flow/task-unit/model/stage3').TuRepeatRule;
    initialStart: string;
    day: string;
    doneDays?: string[];
    nextRule: import('../../../../lib/flow/task-unit/model/stage3').TuRepeatRule;
    nextGoal?: { target: number; unit: string } | null;
  }) {
    const backend = new TuMemoryBackend([owner], () => clock);
    const requests: TuRequest[] = [];
    const storage = new Map<string, string>();
    const store = await createTuStore({
      owner,
      database: memoryDatabase({ durable: true }),
      autoSync: false,
      tabs: {},
      now: () => clock,
      open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
      storage: {
        getItem: k => storage.get(k) ?? null,
        setItem: (k, v) => { storage.set(k, v); },
        removeItem: k => { storage.delete(k); },
      },
      transport: async r => {
        requests.push(r);
        return backend.handle(owner, r);
      },
      wait: async () => {},
    });
    const snacks: Array<{ text: string; undo?: { firstOpId: string } }> = [];
    const states: unknown[] = [];
    const refs: Array<{ current: unknown }> = [];
    const renderStateful = <P,>(Comp: (props: P) => React.ReactNode, props: P): React.ReactNode => {
      let si = 0;
      let ri = 0;
      if (internals) {
        internals.H = {
          useState: (init: unknown) => {
            const i = si++;
            if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
            return [states[i], (v: unknown) => {
              states[i] = typeof v === 'function' ? (v as (p: unknown) => unknown)(states[i]) : v;
            }];
          },
          useMemo: (fn: () => unknown) => fn(),
          useCallback: (fn: unknown) => fn,
          useRef: (init: unknown) => {
            const i = ri++;
            if (!(i in refs)) refs[i] = { current: init };
            return refs[i];
          },
          useEffect: () => {},
          useLayoutEffect: () => {},
          useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
          useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
        };
      }
      return Comp(props);
    };
    try {
      (globalThis as { CustomEvent?: unknown }).CustomEvent = class {
        constructor(public type: string, public init?: { detail?: { text: string; undo?: { firstOpId: string } } }) {}
        get detail() { return this.init?.detail; }
      };
      (globalThis as { window?: unknown }).window = {
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: (ev: { type?: string; detail?: { text: string; undo?: { firstOpId: string } } }) => {
          if (ev.type === SNACK_EVENT && ev.detail) snacks.push(ev.detail);
        },
      };
      (globalThis as { document?: unknown }).document = {
        visibilityState: 'visible',
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const repId = newRepeatId();
      await store.commitOps([{
        kind: 'repeat.put',
        id: repId,
        opId: newOpId(),
        at: clock,
        row: { title: '테스트 반복', rule: cfg.initialRule, start_date: cfg.initialStart, ends: { kind: 'none' } },
      }]);
      for (const d of cfg.doneDays ?? []) {
        await store.commitOps([{
          kind: 'occ.put',
          id: repId,
          opId: newOpId(),
          at: clock,
          day: d,
          base: 0,
          value: { status: 'done', percent: 100, done_on: d },
        }]);
      }
      await store.flush();
      requests.length = 0;

      const props = { kind: 'repeat' as const, store, repeatId: repId, day: cfg.day, today: cfg.day, close: () => {} };
      let tree = renderStateful(TaskDetail, props);
      const ruleBtn = findAll(tree, el => el.type === 'button' && el.props['data-v4-detail-row'] === 'repeat-rule')[0];
      assert.ok(ruleBtn);
      (ruleBtn.props.onClick as () => void)();
      tree = renderStateful(TaskDetail, props);

      const sheetEl = findAll(tree, el => el.props && 'forwardEdit' in el.props && 'save' in el.props)[0];
      assert.ok(sheetEl, 'renders LazyRepeatRuleSheet');
      assert.ok(sheetEl.props.sourceSeries, 'passes sourceSeries for dropped-occurrence preview');

      await (sheetEl.props.save as (draft: Record<string, unknown>) => Promise<void>)({
        ...(sheetEl.props.draft as Record<string, unknown>),
        rule: cfg.nextRule,
        ...(cfg.nextGoal !== undefined ? { goal: cfg.nextGoal } : {}),
        start_date: cfg.day,
        ends: { kind: 'none' },
      });
      await store.flush();
      assert.deepEqual(store.getHeld(), []);

      const sentOps = requests
        .filter((r): r is Extract<TuRequest, { kind: 'apply' }> => r.kind === 'apply')
        .flatMap(r => r.batch.commands.flatMap(c => c.ops));
      assert.equal(sentOps.length, 1);
      assert.equal(sentOps[0].kind, 'repeat.split');
      const splitOp = sentOps[0] as Extract<typeof sentOps[number], { kind: 'repeat.split' }>;
      return {
        splitDay: splitOp.day,
        startDate: splitOp.row.start_date,
        snackText: snacks.at(-1)?.text ?? '',
        sourceSeries: sheetEl.props.sourceSeries as { repeat: TuRepeat; occurrences: readonly TuOccurrence[] },
      };
    } finally {
      store.close();
    }
  }

  try {
    // 1. 금·토 반복을 12/4에 주 3회로 바꾸는 경우
    const friSatRes = await runScenario({
      initialRule: { freq: 'weekly', weekdays: [5, 6] },
      initialStart: '2026-11-27',
      day: TODAY,
      nextRule: { freq: 'weekly', period_only: true },
      nextGoal: { target: 3, unit: '회' },
    });
    assert.equal(friSatRes.splitDay, '2026-12-04');
    assert.equal(friSatRes.startDate, '2026-12-07');
    assert.equal(friSatRes.snackText, '이번 주 남은 금 12/4 · 토 12/5는 빠지고, 다음 주(12/7 월)부터 주 3회로 바뀌어요');

    // 2. 금·토 반복에서 12/4를 이미 끝낸 경우 -> 끝낸 12/4는 빠짐에서 제외
    const friSatDoneRes = await runScenario({
      initialRule: { freq: 'weekly', weekdays: [5, 6] },
      initialStart: '2026-11-27',
      day: TODAY,
      doneDays: [TODAY],
      nextRule: { freq: 'weekly', period_only: true },
      nextGoal: { target: 3, unit: '회' },
    });
    assert.equal(friSatDoneRes.splitDay, '2026-12-04');
    assert.equal(friSatDoneRes.startDate, '2026-12-07');
    assert.equal(friSatDoneRes.snackText, '이번 주 남은 토 12/5는 빠지고, 다음 주(12/7 월)부터 주 3회로 바뀌어요');

    // 3. 화·목 반복을 목 12/3에 매달 안에로 바꾸는 경우 -> 12/3에 나누고 1/1부터, 3개 + N개 더
    const tueThuMonthRes = await runScenario({
      initialRule: { freq: 'weekly', weekdays: [2, 4] },
      initialStart: '2026-12-01',
      day: '2026-12-03',
      nextRule: { freq: 'monthly', period_only: true },
      nextGoal: null,
    });
    assert.equal(tueThuMonthRes.splitDay, '2026-12-03');
    assert.equal(tueThuMonthRes.startDate, '2027-01-01');
    assert.equal(
      tueThuMonthRes.snackText,
      '이번 달 남은 목 12/3 · 화 12/8 · 목 12/10 외 6개 더는 빠지고, 다음 달(1/1)부터 매달 안에로 바뀌어요',
    );

    // 4. 매일 반복을 12/4에 매달 안에로 바꾸는 경우 -> 1/1이 회차 날이므로 1/1에 나누고 빠짐 없음
    const dailyMonthRes = await runScenario({
      initialRule: { freq: 'daily' },
      initialStart: '2026-12-01',
      day: TODAY,
      nextRule: { freq: 'monthly', period_only: true },
      nextGoal: null,
    });
    assert.equal(dailyMonthRes.splitDay, '2027-01-01');
    assert.equal(dailyMonthRes.startDate, '2027-01-01');
    assert.equal(dailyMonthRes.snackText, '다음 달(1/1)부터 매달 안에로 바뀌어요');
    assert.ok(!dailyMonthRes.snackText.includes('빠지고'));
  } finally {
    if (internals) internals.H = prevH;
    if (savedWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = savedWin;
    if (savedDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = savedDoc;
    if (savedCE === undefined) delete (globalThis as { CustomEvent?: unknown }).CustomEvent;
    else (globalThis as { CustomEvent?: unknown }).CustomEvent = savedCE;
  }
});

test('RepeatRowV4 간격 부제 & PastDays 쉬는 기간 접힌 줄 렌더', () => {
  const ivRep = mkRepeat({ title: '필터 교체', rule: { freq: 'weekly', interval: 2, weekdays: [5] }, start_date: '2026-11-06' });
  const ivDone = mkOcc(ivRep, '2026-11-06', { status: 'done', percent: 100, done_on: '2026-11-20' });
  const rowHtml = renderToStaticMarkup(
    React.createElement(RepeatRowV4, {
      store: makeStore([ivRep], [ivDone]),
      repeat: ivRep,
      day: '2026-12-04',
      today: TODAY,
    }),
  );
  assert.ok(rowHtml.includes('data-v4-repeat-sub=""'));
  assert.ok(rowHtml.includes('↻ 2주마다 · 마지막 11/20'));

  const pauseRep = mkRepeat({ id: 'rep-past', title: '수영', rule: { freq: 'weekly', weekdays: [2, 4, 6] }, start_date: '2026-11-01' });
  const skipOccs = ['2026-11-24', '2026-11-26', '2026-11-28', '2026-12-01'].map(d => mkOcc(pauseRep, d, { status: 'skipped' }));
  const projected = projectRepeats([pauseRep], skipOccs, '2026-11-24', '2026-12-01', TODAY);
  const repeatDays = new Map<string, { row: typeof projected[number]; late: boolean }[]>();
  for (const row of projected) {
    const list = repeatDays.get(row.day) ?? [];
    list.push({ row, late: false });
    repeatDays.set(row.day, list);
  }
  const pastHtml = renderToStaticMarkup(
    React.createElement(PastDays, {
      store: makeStore([pauseRep], skipOccs),
      tasks: [],
      today: TODAY,
      overdue: 0,
      openOverdue: () => {},
      history: new Map(),
      memos: new Map(),
      repeatDays,
      percentOn: () => null,
    }),
  );
  assert.ok(pastHtml.includes('data-v4-past-pause='), 'collapsed pause row rendered in PastDays');
  assert.ok(pastHtml.includes('쉬는 기간 4번 건너뜀 · 11/24~12/1'));
});

test('G-02 지연 로딩 및 CSS 토큰/스크롤/터치 영역 불변식', () => {
  const root = path.resolve(__dirname, '../../../..');
  const ruleEditorSrc = fs.readFileSync(path.join(root, 'components/flow/task-unit/repeat/RuleEditor.tsx'), 'utf8');
  assert.match(ruleEditorSrc, /lazy\(/, 'RuleEditor lazy-loads RepeatRuleSheet');
  assert.doesNotMatch(ruleEditorSrc, /from ['"]\.\/RepeatRuleSheet['"]/, 'RuleEditor never statically imports RepeatRuleSheet');

  // Walk static imports from TuApp.tsx to guarantee RepeatRuleSheet stays out of initial Today bundle.
  const seen = new Set<string>();
  const queue = [path.join(root, 'components/flow/task-unit/TuApp.tsx')];
  while (queue.length) {
    const cur = queue.pop()!;
    if (seen.has(cur) || !fs.existsSync(cur)) continue;
    seen.add(cur);
    const src = fs.readFileSync(cur, 'utf8');
    for (const m of src.matchAll(/(?:import|export)\s+[^'"]*from\s+['"](\.[^'"]+)['"]/g)) {
      const base = path.resolve(path.dirname(cur), m[1]);
      for (const cand of [base, base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
        if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
          queue.push(cand);
          break;
        }
      }
    }
  }
  const reachedSheet = [...seen].some(p => p.endsWith('RepeatRuleSheet.tsx'));
  assert.equal(reachedSheet, false, 'RepeatRuleSheet.tsx must not be statically reachable from TuApp.tsx');

  // CSS checks: no hardcoded colors, .sbody has overflow-y: auto, interactive controls >= 44px.
  const css = fs.readFileSync(path.join(root, 'components/flow/task-unit/repeat/RepeatRuleSheet.module.css'), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/, 'RepeatRuleSheet.module.css uses only --v4-* tokens');
  assert.match(css, /\.sbody\s*\{[^}]*overflow-y:\s*auto;/s, '.sbody scrolls vertically');
  assert.match(css, /\.chip\s*\{[^}]*min-height:\s*44px;/s, 'chips >= 44px');
  assert.match(css, /\.stepBtn\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s, 'stepper >= 44px');
  assert.match(css, /\.monthBtn\s*\{[^}]*min-height:\s*44px;/s, 'month grid buttons >= 44px');

  // P2 2: RepeatRuleSheet / RepeatPauseSheet portal into document.body at z-index 30 (same layer as other bottom sheets,
  // escaping TaskDetail's z-index 6 stacking context) and TuTodayV4 hides .fab5 while open.
  const sheetSrc = fs.readFileSync(path.join(root, 'components/flow/task-unit/repeat/RepeatRuleSheet.tsx'), 'utf8');
  assert.match(sheetSrc, /createPortal\(/, 'RepeatRuleSheet portals out of TaskDetail stacking context like RecordSlots');
  const overlayZ = Number(css.match(/\.overlay\s*\{[^}]*z-index:\s*(\d+)/s)?.[1] ?? 0);
  const v4Css = fs.readFileSync(path.join(root, 'components/flow/task-unit/today/TuTodayV4.module.css'), 'utf8');
  const fabZ = Number(v4Css.match(/\.fab5\s*\{[^}]*z-index:\s*(\d+)/s)?.[1] ?? 999);
  const calScrimZ = Number(v4Css.match(/\.calScrim\s*\{[^}]*z-index:\s*(\d+)/s)?.[1] ?? 0);
  assert.equal(overlayZ, calScrimZ, 'repeat sheet overlay matches bottom-sheet z-index layer (30)');
  assert.ok(overlayZ > fabZ, 'repeat sheet z-index sits strictly above mobile FAB');
  assert.match(v4Css, /data-v4-repeat-sheet.*data-v4-repeat-pause-sheet.*fab5\s*\{\s*display:\s*none;/s, 'FAB hides while repeat/pause sheet is open');
});

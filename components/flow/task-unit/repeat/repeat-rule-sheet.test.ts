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
  assert.ok(html.includes('매달 N째 요일') && html.includes('주 몇 번') && html.includes('매년 여러 달'));
  assert.ok(html.includes('data-v4-repeat-lunar="soon"') && html.includes('곧 열려요') && html.includes('disabled'));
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
      minDay: '2026-12-24',
      defaultFrom: '2026-12-24',
      defaultTo: '2027-01-03',
      onPause: async () => {},
      close: () => {},
    }),
  );
  assert.ok(pauseHtml.includes('한 번에 최대 6개월까지 쉴 수 있어요.'));
  assert.ok(pauseHtml.includes('5번 건너뛰기'));
  assert.ok(pauseHtml.includes('쉬는 기간 5번 건너뜀 · 12/24~1/3'));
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
});

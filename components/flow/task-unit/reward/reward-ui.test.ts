// 보상 장치 v1 (2026-12-05) UI·SSR·연동·스위치·초기 번들 분리 테스트.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { computeTodayTrace, formatFootprintToast } from '../../../../lib/flow/task-unit/compute/reward';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { REWARD_V1 } from '../reward-flag';

const req = createRequire(__filename);
req.extensions['.css'] = m => {
  m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) });
};
Object.assign(globalThis, { React });

const { TodayTraceBar, TodayDoneSheet, TodayBaselineSetting } = req('./TodayTrace') as typeof import('./TodayTrace');
const { FolderFootprintBox } = req('./FolderFootprint') as typeof import('./FolderFootprint');
const { FinishBar } = req('../today/FinishBar') as typeof import('../today/FinishBar');

const TODAY = '2026-12-05';
const task = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id,
  parent_id: null,
  folder_id: 'f-eng',
  title: '영어 단어 외우기',
  sort_key: 'M',
  groups: {},
  ext: {},
  delete_batch: null,
  do_unit: 'day',
  do_date: TODAY,
  do_time: '09:30',
  memo: null,
  status: 'done',
  percent: 100,
  done_on: TODAY,
  due_date: null,
  wait_since: null,
  first_date: null,
  postpone_count: 0,
  moved_by_hand: false,
  notify_off: false,
  repeat_from: null,
  origin: null,
  own_values: { duration: '40분' },
  seq: 1,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-05T00:00:00Z',
  deleted_at: null,
  ...over,
});

function makeStore(tasks: TuTask[]): TuStore {
  return {
    owner: 'owner-1',
    deviceId: 'dev-1',
    readOnly: false,
    durable: true,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getTasks: () => tasks,
    getDayRecords: () => [],
    getRecordNotes: () => [],
    peekUndo: () => ({ ids: [tasks[0]?.id ?? 't1'], firstOpId: 'op-1' }),
    subscribe: () => () => {},
    subscribeStatus: () => () => {},
    getCommandReceipt: () => 'applied',
    getPendingIds: () => new Set<string>(),
    getHeld: () => [],
    getRejected: () => new Map(),
  } as unknown as TuStore;
}

test('REWARD_V1 기본 스위치는 true이며 모든 진입점이 이 스위치로 제어된다', () => {
  assert.equal(REWARD_V1, true);
  const root = path.resolve(__dirname, '..');
  for (const rel of [
    'today/TuToday.tsx',
    'today/D4Snackbar.tsx',
    'folders/FolderV2Detail.tsx',
    'folders/FolderJourneyDetail.tsx',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.match(src, /REWARD_V1/, `${rel} must gate reward v1 behind REWARD_V1`);
  }
});

test('TodayTraceBar SSR: 5가지 상태, 목업 문구, 퍼센트/점수 미표시', () => {
  const emptyHtml = renderToStaticMarkup(
    React.createElement(TodayTraceBar, {
      owner: 'u1',
      tasks: [],
      repeats: [],
      occurrences: [],
      today: TODAY,
      hour: 10,
      baseline: 3,
    }),
  );
  assert.match(emptyHtml, /data-reward-trace="empty"/);
  assert.match(emptyHtml, /0 \/ 3/);
  assert.match(emptyHtml, /오늘 첫 걸음을 기다리고 있어요/);
  assert.match(emptyHtml, /data-reward-ring="open"/);

  const reachedHtml = renderToStaticMarkup(
    React.createElement(TodayTraceBar, {
      owner: 'u1',
      tasks: [task('t1'), task('t2'), task('t3')],
      repeats: [],
      occurrences: [],
      today: TODAY,
      hour: 15,
      baseline: 3,
    }),
  );
  assert.match(reachedHtml, /data-reward-trace="reached"/);
  assert.match(reachedHtml, /3 \/ 3/);
  assert.match(reachedHtml, /오늘 최소선 3개를 채웠어요/);
  assert.match(reachedHtml, /data-reward-ring="closed"/);

  const overflowHtml = renderToStaticMarkup(
    React.createElement(TodayTraceBar, {
      owner: 'u1',
      tasks: [task('t1'), task('t2'), task('t3'), task('t4')],
      repeats: [],
      occurrences: [],
      today: TODAY,
      hour: 18,
      baseline: 3,
    }),
  );
  assert.match(overflowHtml, /data-reward-trace="overflow"/);
  assert.match(overflowHtml, /4 \/ 3/);
  assert.match(overflowHtml, /4개 · 2시간 40분을 남겼어요/);
  assert.match(overflowHtml, /data-reward-ring="overflow"/);

  const nightHtml = renderToStaticMarkup(
    React.createElement(TodayTraceBar, {
      owner: 'u1',
      tasks: [task('t1')],
      repeats: [],
      occurrences: [],
      today: TODAY,
      hour: 22,
      baseline: 3,
    }),
  );
  assert.match(nightHtml, /data-reward-trace="night"/);
  assert.match(nightHtml, /오늘 1개 해냈어요 · 나머진 내일로/);
  assert.doesNotMatch(nightHtml, /오늘 마감/);
});

test('TodayDoneSheet SSR: 완료 목록과 요약을 보여 주며 "오늘 마감" 버튼이 없다', () => {
  const trace = computeTodayTrace({
    tasks: [
      task('t1', { title: '영양제 먹기', do_time: '08:00', own_values: null }),
      task('t2', { title: '기획서 초안', do_time: '09:30', own_values: { duration: '1시간 20분' } }),
      task('t3', { title: '이메일 답장', do_time: '13:10', own_values: { duration: '20분' } }),
    ],
    repeats: [],
    occurrences: [],
    today: TODAY,
    baseline: 3,
    hour: 15,
  });
  const html = renderToStaticMarkup(React.createElement(TodayDoneSheet, { trace, close: () => {} }));
  assert.match(html, /오늘 끝낸 것/);
  assert.match(html, /할 일 3개 · 시간표 1시간 40분 \(최소선 3개 채움\)/);
  assert.match(html, /영양제 먹기/);
  assert.match(html, /09:30 · 1시간 20분/);
  assert.doesNotMatch(html, /오늘 마감/, '오늘 마감 버튼은 이번 v1에 넣지 않는다');
});

test('TodayBaselineSetting SSR: 1~5 버튼 렌더링 및 기본값 3 선택', () => {
  const html = renderToStaticMarkup(React.createElement(TodayBaselineSetting, { owner: 'u1' }));
  assert.match(html, /오늘의 최소선/);
  for (let n = 1; n <= 5; n++) {
    assert.match(html, new RegExp(`data-reward-baseline-pick="${n}"`));
  }
  assert.match(html, /aria-pressed="true"[^>]*data-reward-baseline-pick="3"/);
});

test('FolderFootprintBox SSR: 누적 일수·최근 4주 28개 점·오늘 점·100일 마일스톤 문구', () => {
  const days = Array.from({ length: 100 }, (_, i) => {
    const d = new Date(Date.parse('2026-12-05T00:00:00Z') - i * 86_400_000).toISOString().slice(0, 10);
    return task('t-' + i, { folder_id: 'f-eng', done_on: d });
  });
  const html = renderToStaticMarkup(
    React.createElement(FolderFootprintBox, {
      folder: { id: 'f-eng', title: '영어 공부' },
      tasks: days,
      repeats: [],
      occurrences: [],
      today: TODAY,
    }),
  );
  assert.match(html, /data-reward-footprint="f-eng"/);
  assert.match(html, /100일/);
  assert.match(html, /백 번째 발자국/);
  assert.match(html, /최근 4주 · 쉬어도 줄지 않아요/);
  assert.match(html, /오늘 포함 28일/);
  const dotMatches = html.match(/data-reward-fp-dot="/g) ?? [];
  assert.equal(dotMatches.length, 28);
  assert.match(html, new RegExp(`data-reward-fp-dot="${TODAY}"[^>]*data-active="1"[^>]*data-today="1"`));
});

test('FinishBar에 발자국 2줄째가 붙어도 되돌리기 버튼이 첫 줄에 먼저 유지된다', () => {
  const t = task('t1', { title: '영어 단어 외우기' });
  const fp = formatFootprintToast({ folderId: 'f-eng', folderTitle: '영어 공부', totalDays: 27, gapDays: 1 });
  const html = renderToStaticMarkup(
    React.createElement(FinishBar, {
      store: makeStore([t]),
      target: { taskId: 't1', day: TODAY, title: t.title, undo: { firstOpId: 'op-1' }, footprint: fp },
      end: () => {},
      engaged: () => {},
      notice: () => {},
    }),
  );
  const undoPos = html.indexOf('되돌리기');
  const fpPos = html.indexOf('영어 공부에 27번째 발자국을 남겼어요');
  assert.ok(undoPos > 0 && fpPos > undoPos, '되돌리기가 먼저 나오고 발자국은 2줄째에 표시');
});

test('오늘의 궤적·발자국 UI는 첫 로드 번들(TuApp.tsx 정적 그래프)에 들어오지 않는다', () => {
  const root = path.resolve(__dirname, '..');
  const seen = new Set<string>();
  const walk = (file: string) => {
    const abs = path.resolve(file);
    if (seen.has(abs) || !fs.existsSync(abs)) return;
    seen.add(abs);
    const src = fs.readFileSync(abs, 'utf8');
    for (const m of src.matchAll(/(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/g)) {
      const base = path.resolve(path.dirname(abs), m[1]);
      for (const ext of ['', '.ts', '.tsx']) {
        if (fs.existsSync(base + ext) && fs.statSync(base + ext).isFile()) {
          walk(base + ext);
          break;
        }
      }
    }
  };
  walk(path.join(root, 'TuApp.tsx'));
  assert.ok(!seen.has(path.resolve(__dirname, 'TodayTrace.tsx')), 'TodayTrace stays lazy in v4-parts');
  assert.ok(!seen.has(path.resolve(__dirname, 'FolderFootprint.tsx')), 'FolderFootprint stays lazy in v4-parts');
  assert.ok(!seen.has(path.resolve(__dirname, 'use-footprint-toast.ts')), 'use-footprint-toast stays lazy in v4-parts');
});

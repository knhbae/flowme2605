// 보상 장치 v1 (2026-12-05) UI·SSR·연동·스위치·초기 번들 분리 테스트.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  computeFolderFootprint,
  computeTodayTrace,
  formatFootprintToast,
  readFootprintShownToday,
  type RewardStorage,
} from '../../../../lib/flow/task-unit/compute/reward';
import { newFolderId, newOpId, newRepeatId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { REWARD_V1 } from '../reward-flag';

const req = createRequire(__filename);
req.extensions['.css'] = m => {
  m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) });
};
Object.assign(globalThis, { React });

const { TodayTraceBar, TodayDoneSheet, TodayBaselineSetting } = req('./TodayTrace') as typeof import('./TodayTrace');
const { FolderFootprintBox } = req('./FolderFootprint') as typeof import('./FolderFootprint');
const { FinishBar } = req('../today/FinishBar') as typeof import('../today/FinishBar');
const { createFootprintWatcher, FOOTPRINT_ALONE_MS } = req('./use-footprint-toast') as typeof import('./use-footprint-toast');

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

function makeMemStorage(): RewardStorage {
  const m = new Map<string, string>();
  return {
    getItem: k => m.get(k) ?? null,
    setItem: (k, v) => {
      m.set(k, v);
    },
  };
}

function makeFakeStore(initialTasks: TuTask[], folders: TuFolder[]) {
  let tasks = initialTasks;
  const repeats: TuRepeat[] = [];
  const occurrences: TuOccurrence[] = [];
  let undo: { ids: string[]; firstOpId?: string } | null = null;
  const listeners = new Set<() => void>();
  const statusListeners = new Set<() => void>();
  const store = {
    owner: 'owner-r2',
    deviceId: 'dev-1',
    readOnly: false,
    durable: true,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getTasks: () => tasks,
    getFolders: () => folders,
    getRepeats: () => repeats,
    getOccurrences: () => occurrences,
    getDayRecords: () => [],
    getRecordNotes: () => [],
    peekUndo: () => undo,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    subscribeStatus: (fn: () => void) => {
      statusListeners.add(fn);
      return () => statusListeners.delete(fn);
    },
  } as unknown as TuStore;
  return {
    store,
    publishTasks(next: TuTask[]) {
      tasks = next;
      listeners.forEach(fn => fn());
    },
    setUndo(next: { ids: string[]; firstOpId?: string } | null, notifyStatus = false) {
      undo = next;
      if (notifyStatus) statusListeners.forEach(fn => fn());
    },
  };
}

const folder = (id: string, title: string): TuFolder => ({
  id,
  parent_id: null,
  title,
  color: 'indigo',
  icon: null,
  sort_key: 'M',
  groups: {},
  ext: {},
  delete_batch: null,
  pinned: false,
  closed_on: null,
  end_date: null,
  source: null,
  seq: 1,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-12-05T00:00:00Z',
  deleted_at: null,
});

test('r2: 체크 상태 선게시(undo 없음) → 나중에 undo ID 기록 순서에서 첫 체크 발자국 토스트가 반드시 1회 뜬다 (take & 350ms 단독)', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const folders = [folder('f-eng', '영어 공부')];
  const open1 = task('t1', { status: 'open', done_on: null });
  const open2 = task('t2', { status: 'open', done_on: null });

  // Path A: 체크 게시(undo 없음) -> 나중에 undo 기록 + 재게시 -> snack의 take()로 1회 흡수
  {
    const fake = makeFakeStore([open1, open2], folders);
    fake.setUndo({ ids: ['prev'], firstOpId: 'op-prev' });
    const storage = makeMemStorage();
    const aloneShown: string[] = [];
    const watcher = createFootprintWatcher(fake.store, fp => aloneShown.push(fp.text), {
      getToday: () => TODAY,
      storage,
      now: () => 1000,
    });

    // 1) 낙관적 게시: t1은 done이지만 아직 새 undo ID는 없음
    const done1 = { ...open1, status: 'done' as const, done_on: TODAY };
    fake.publishTasks([done1, open2]);
    assert.equal(watcher.take(), null, 'undo ID가 아직 없으므로 조기 방출하지 않음');
    assert.deepEqual(aloneShown, []);

    // 2) 확정 시점: 새 undo ID가 기록됨 (데이터 재게시 여부와 무관하게 대기 중인 발자국이 확정)
    fake.setUndo({ ids: ['t1'], firstOpId: 'op-check-1' });
    fake.publishTasks([done1, open2]);

    const taken = watcher.take();
    assert.ok(taken, '첫 체크에서 발자국 토스트를 반드시 반환한다');
    assert.equal(taken.text, '영어 공부에 첫 발자국을 남겼어요');
    assert.equal(watcher.take(), null, '이미 소비한 토스트는 다시 주지 않는다');

    // 350ms 지나도 단독 토스트로 중복 발화하지 않음
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.deepEqual(aloneShown, []);

    // 같은 날 같은 폴더 2번째 체크는 무음
    const done2 = { ...open2, status: 'done' as const, done_on: TODAY };
    fake.publishTasks([done1, done2]);
    fake.setUndo({ ids: ['t2'], firstOpId: 'op-check-2' });
    assert.equal(watcher.take(), null);
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.deepEqual(aloneShown, []);

    watcher.dispose();
  }

  // Path B: 토스트 없는 경로 — 체크 선게시(undo 없음) -> 나중에 undo 기록(재게시 없음) -> 350ms 뒤 단독 토스트 1회
  {
    const fake = makeFakeStore([open1], folders);
    const storage = makeMemStorage();
    const aloneShown: string[] = [];
    const watcher = createFootprintWatcher(fake.store, fp => aloneShown.push(fp.text), {
      getToday: () => TODAY,
      storage,
      now: () => 2000,
    });

    fake.publishTasks([{ ...open1, status: 'done', done_on: TODAY }]);
    // create-store.ts처럼 동일 값 재게시 시 subscribe가 다시 안 불려도 undo만 기록되면 350ms 시점에 확정
    fake.setUndo({ ids: ['t1'], firstOpId: 'op-check-alone' });
    t.mock.timers.tick(FOOTPRINT_ALONE_MS - 10);
    assert.deepEqual(aloneShown, []);
    t.mock.timers.tick(20);
    assert.deepEqual(aloneShown, ['영어 공부에 첫 발자국을 남겼어요']);

    watcher.dispose();
  }

  // Path C: 원격 동기화(undo ID 없음)는 무음, 로컬 롤백 후 재시도는 정상 1회 발화
  {
    const fake = makeFakeStore([open1], folders);
    const storage = makeMemStorage();
    const aloneShown: string[] = [];
    const watcher = createFootprintWatcher(fake.store, fp => aloneShown.push(fp.text), {
      getToday: () => TODAY,
      storage,
      now: () => 3000,
    });

    // 원격 동기화로 체크됨 (새 undo 없음)
    fake.publishTasks([{ ...open1, status: 'done', done_on: TODAY }]);
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.equal(watcher.take(), null);
    assert.deepEqual(aloneShown, []);

    // 롤백(open) 후 로컬 재체크 시 shownToday가 오염되지 않았으므로 정상 1회 발화
    fake.publishTasks([open1]);
    fake.publishTasks([{ ...open1, status: 'done', done_on: TODAY }]);
    fake.setUndo({ ids: ['t1'], firstOpId: 'op-local-retry' });
    const fp = watcher.take();
    assert.ok(fp);
    assert.equal(fp.text, '영어 공부에 첫 발자국을 남겼어요');

    watcher.dispose();
  }
});

test('r2: 실제 createTuStore의 setDone 낙관적 게시 → 비동기 write/undo 순서에서 첫 체크 발자국 토스트가 정상 동작한다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const openVal: TuOpenValue = {
    exists: true,
    state: 'moved',
    epoch: 1,
    seq: 0,
    purgeFloor: 0,
    settings: { synthetic: true },
    schemaVersion: 1,
  };
  const store = await createTuStore({
    owner: 'owner-r2-real',
    database: memoryDatabase({ durable: true }),
    open: openVal,
    autoSync: false,
    now: () => Date.parse('2026-12-05T03:00:00.000Z'),
  });
  try {
    const fEng = newFolderId();
    const fRun = newFolderId();
    const tEng1 = newTaskId();
    const tEng2 = newTaskId();
    const tRun1 = newTaskId();
    await store.putFolder(fEng, '영어 공부', 'M');
    await store.putFolder(fRun, '달리기', 'N');
    await store.putTask(tEng1, { title: '단어 외우기', do_unit: 'day', do_date: TODAY, folder_id: fEng, sort_key: 'A' });
    await store.putTask(tEng2, { title: '리스닝', do_unit: 'day', do_date: TODAY, folder_id: fEng, sort_key: 'B' });
    await store.putTask(tRun1, { title: '5km 달리기', do_unit: 'day', do_date: TODAY, folder_id: fRun, sort_key: 'C' });

    const storage = makeMemStorage();
    const aloneShown: string[] = [];
    const watcher = createFootprintWatcher(store, fp => aloneShown.push(fp.text), {
      getToday: () => TODAY,
      storage,
    });

    // 1) 일반 경로 (setDone 완료 직후 snack -> take())
    await store.setDone(tEng1, true, TODAY);
    const first = watcher.take();
    assert.ok(first, '실제 createTuStore 첫 체크에서 take()가 발자국을 반환해야 한다');
    assert.equal(first.text, '영어 공부에 첫 발자국을 남겼어요');

    // 같은 폴더 2번째 체크는 무음
    await store.setDone(tEng2, true, TODAY);
    assert.equal(watcher.take(), null);

    // 체크 취소 후 재체크도 무음
    await store.setDone(tEng1, false, TODAY);
    await store.setDone(tEng2, false, TODAY);
    await store.setDone(tEng1, true, TODAY);
    assert.equal(watcher.take(), null);

    // 2) 단독 경로 (snack 없이 350ms 경과)
    await store.setDone(tRun1, true, TODAY);
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 20);
    assert.deepEqual(aloneShown, ['달리기에 첫 발자국을 남겼어요']);

    watcher.dispose();
  } finally {
    store.close();
  }
});

test('r2: 오늘 끝낸 것 시트 CSS는 긴 제목을 2줄까지 줄바꿈 후 말줄임하고 시간 칸은 줄지 않게 유지한다', () => {
  const css = fs.readFileSync(path.resolve(__dirname, 'Reward.module.css'), 'utf8');
  const titleBlock = css.match(/\.sheetTitle\s*\{([^}]*)\}/)?.[1] ?? '';
  const rightBlock = css.match(/\.sheetRight\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.ok(titleBlock.length > 0, '.sheetTitle rule must exist');
  assert.doesNotMatch(titleBlock, /white-space\s*:\s*nowrap/, '긴 제목을 1줄로 자르지 않는다');
  assert.match(titleBlock, /-webkit-line-clamp\s*:\s*2/);
  assert.match(titleBlock, /line-clamp\s*:\s*2/);
  assert.match(titleBlock, /overflow\s*:\s*hidden/);
  assert.match(titleBlock, /text-overflow\s*:\s*ellipsis/);
  assert.match(rightBlock, /flex\s*:\s*(?:none|0\s+0\s+auto)/, '시간 칸은 줄지 않게 고정');
  assert.match(rightBlock, /white-space\s*:\s*nowrap/);
});

test('r3-1: 단독 발자국이 뜬 직후 같은 폴더의 2번째 할 일을 체크해도 되돌리기 막대에 다시 나오지 않는다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  // Case A: 실제 createTuStore — 1번째 체크는 토스트 없는 경로(단독 350ms), 직후 2번째 체크는 되돌리기 막대(take)
  {
    const openVal: TuOpenValue = {
      exists: true,
      state: 'moved',
      epoch: 1,
      seq: 0,
      purgeFloor: 0,
      settings: { synthetic: true },
      schemaVersion: 1,
    };
    const store = await createTuStore({
      owner: 'owner-r3-1',
      database: memoryDatabase({ durable: true }),
      open: openVal,
      autoSync: false,
      now: () => Date.parse('2026-12-05T03:00:00.000Z'),
    });
    try {
      const fEng = newFolderId();
      const t1 = newTaskId();
      const t2 = newTaskId();
      const t3 = newTaskId();
      await store.putFolder(fEng, '영어 공부', 'M');
      await store.putTask(t1, { title: '단어 외우기', do_unit: 'day', do_date: TODAY, folder_id: fEng, sort_key: 'A' });
      await store.putTask(t2, { title: '리스닝', do_unit: 'day', do_date: TODAY, folder_id: fEng, sort_key: 'B' });
      await store.putTask(t3, { title: '문법 정리', do_unit: 'day', do_date: TODAY, folder_id: fEng, sort_key: 'C' });

      const storage = makeMemStorage();
      const aloneShown: string[] = [];
      let clock = 10_000;
      const watcher = createFootprintWatcher(store, fp => aloneShown.push(fp.text), {
        getToday: () => TODAY,
        storage,
        now: () => clock,
      });

      // 1) 1번째 체크 (snack 없음 -> 350ms 뒤 단독 토스트 1회)
      await store.setDone(t1, true, TODAY);
      clock += FOOTPRINT_ALONE_MS;
      t.mock.timers.tick(FOOTPRINT_ALONE_MS + 10);
      assert.deepEqual(aloneShown, ['영어 공부에 첫 발자국을 남겼어요']);
      assert.equal(readFootprintShownToday(storage, store.owner, TODAY).has(fEng), true);

      // 2) 직후 (100ms 뒤, FOOTPRINT_WINDOW_MS 안쪽) 같은 폴더 2번째 할 일 체크 -> 되돌리기 막대 take()는 null
      clock += 100;
      await store.setDone(t2, true, TODAY);
      assert.equal(watcher.take('last'), null, '단독 발자국이 이미 떴으므로 되돌리기 막대에 중복 표시하지 않는다');
      t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
      assert.deepEqual(aloneShown, ['영어 공부에 첫 발자국을 남겼어요']);

      // 3) 1번째·2번째를 모두 체크 해제한 뒤 3번째 할 일을 체크해도 같은 날 같은 폴더는 무음
      await store.setDone(t1, false, TODAY);
      await store.setDone(t2, false, TODAY);
      clock += 100;
      await store.setDone(t3, true, TODAY);
      assert.equal(watcher.take('last'), null);
      t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
      assert.deepEqual(aloneShown, ['영어 공부에 첫 발자국을 남겼어요']);

      watcher.dispose();
    } finally {
      store.close();
    }
  }

  // Case B: mock store (peekUndo 폴백)에서도 단독 토스트 직후 take()는 재방출하지 않는다
  {
    const folders = [folder('f-eng', '영어 공부')];
    const open1 = task('t1', { status: 'open', done_on: null });
    const open2 = task('t2', { status: 'open', done_on: null });
    const fake = makeFakeStore([open1, open2], folders);
    const storage = makeMemStorage();
    const aloneShown: string[] = [];
    let clock = 20_000;
    const watcher = createFootprintWatcher(fake.store, fp => aloneShown.push(fp.text), {
      getToday: () => TODAY,
      storage,
      now: () => clock,
    });

    const done1 = { ...open1, status: 'done' as const, done_on: TODAY };
    fake.publishTasks([done1, open2]);
    fake.setUndo({ ids: ['t1'], firstOpId: 'op-1' }, true);
    clock += FOOTPRINT_ALONE_MS;
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 10);
    assert.deepEqual(aloneShown, ['영어 공부에 첫 발자국을 남겼어요']);

    // 직후 2번째 체크 + snack take()
    clock += 50;
    const done2 = { ...open2, status: 'done' as const, done_on: TODAY };
    fake.publishTasks([done1, done2]);
    fake.setUndo({ ids: ['t2'], firstOpId: 'op-2' }, true);
    assert.equal(watcher.take(), null);
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.deepEqual(aloneShown, ['영어 공부에 첫 발자국을 남겼어요']);

    watcher.dispose();
  }
});

test('r3-2: 이미 끝낸 일 폴더 이동·하위 할 일의 부모 이동·삭제/복원·되돌리기·원격 동기화에서는 발자국 토스트가 뜨지 않는다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const openVal: TuOpenValue = {
    exists: true,
    state: 'moved',
    epoch: 1,
    seq: 0,
    purgeFloor: 0,
    settings: { synthetic: true },
    schemaVersion: 1,
  };
  const store = await createTuStore({
    owner: 'owner-r3-2',
    database: memoryDatabase({ durable: true }),
    open: openVal,
    autoSync: false,
    now: () => Date.parse('2026-12-05T03:00:00.000Z'),
  });
  try {
    const fA = newFolderId();
    const fB = newFolderId();
    const fC = newFolderId();
    const fUndo = newFolderId();
    const fRep = newFolderId();
    const tDone = newTaskId();
    const tFolderless = newTaskId();
    const tParent = newTaskId();
    const tSubDone = newTaskId();
    const tUndo = newTaskId();
    const rRun = newRepeatId();

    await store.putFolder(fA, '영어 공부', 'A');
    await store.putFolder(fB, '독서', 'B');
    await store.putFolder(fC, '운동', 'C');
    await store.putFolder(fUndo, '글쓰기', 'D');
    await store.putFolder(fRep, '달리기', 'E');

    // 워처 시작 전에 미리 완료돼 있는 데이터 준비
    await store.putTask(tDone, { title: '이미 끝낸 영어', do_unit: 'day', do_date: TODAY, folder_id: fA, sort_key: 'A' });
    await store.setDone(tDone, true, TODAY);
    await store.putTask(tFolderless, { title: '폴더 없이 끝낸 일', do_unit: 'day', do_date: TODAY, folder_id: null, sort_key: 'B' });
    await store.setDone(tFolderless, true, TODAY);
    await store.putTask(tParent, { title: '상위 일', do_unit: 'day', do_date: TODAY, folder_id: fA, sort_key: 'C' });
    await store.putTask(tSubDone, { title: '이미 끝낸 하위', do_unit: 'day', do_date: TODAY, folder_id: null, parent_id: tParent, sort_key: 'A' });
    await store.setDone(tSubDone, true, TODAY);
    await store.commitOps([
      {
        id: rRun,
        opId: newOpId(),
        at: Date.parse('2026-12-05T03:00:00.000Z'),
        kind: 'repeat.put',
        row: {
          title: '5km 달리기',
          folder_id: fRep,
          rule: { freq: 'daily' },
          start_date: '2026-12-01',
          ends: { kind: 'none' },
          time: null,
          memo: null,
          checklist: [],
          notify_off: false,
        },
      },
    ]);

    // 되돌리기 시나리오 준비: 이전 undo 항목이 스택에 남아 있는 상태에서 체크 해제 후 새로고침(워처 재마운트)
    await store.putTask(tUndo, { title: '초안 쓰기', do_unit: 'day', do_date: TODAY, folder_id: fUndo, sort_key: 'A' });
    await store.setDone(tUndo, true, TODAY);
    await store.setDone(tUndo, false, TODAY);

    const storage = makeMemStorage();
    const aloneShown: string[] = [];
    const watcher = createFootprintWatcher(store, fp => aloneShown.push(fp.text), {
      getToday: () => TODAY,
      storage,
    });

    // 1) 체크 해제를 되돌리기(undo)해서 다시 done이 되어도 토스트 없음 (이전 undo 항목이 스택에서 노출돼도 무시)
    await store.undo();
    assert.equal(store.getTask(tUndo)?.status, 'done');
    assert.equal(watcher.take('last'), null);
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.deepEqual(aloneShown, []);
    assert.equal(readFootprintShownToday(storage, store.owner, TODAY).has(fUndo), false);

    // 2) 이미 끝낸 일을 fA -> fB로 옮겨도 토스트 없음 (단, fB의 발자국 숫자는 현재 데이터에 따라 1일이 됨)
    await store.setFolder(tDone, fB);
    assert.equal(watcher.take('last'), null);
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.deepEqual(aloneShown, []);
    assert.equal(
      computeFolderFootprint({
        folderId: fB,
        tasks: store.getTasks(),
        repeats: store.getRepeats(),
        occurrences: store.getOccurrences(),
        today: TODAY,
        folders: store.getFolders(),
      }).totalDays,
      1,
    );

    // 3) 폴더 없는 이미 끝낸 일을 fC로 옮겨도 토스트 없음
    await store.setFolder(tFolderless, fC);
    assert.equal(watcher.take('last'), null);
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.deepEqual(aloneShown, []);

    // 4) 이미 끝낸 하위 할 일이 달린 상위 할 일을 fC로 옮겨도 토스트 없음
    await store.setFolder(tParent, fC);
    assert.equal(watcher.take('last'), null);
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.deepEqual(aloneShown, []);

    // 5) 완료된 할 일을 삭제했다가 복원해도 토스트 없음
    await store.deleteTasks([tDone]);
    await store.restoreTasks([tDone]);
    assert.equal(watcher.take('last'), null);
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.deepEqual(aloneShown, []);

    // 6) 실제 반복 회차 체크(안 끝남 -> 끝남)는 정상적으로 1회 발화
    const occOpId = newOpId();
    await store.commitOps([
      {
        id: rRun,
        opId: occOpId,
        at: Date.parse('2026-12-05T03:05:00.000Z'),
        kind: 'occ.put',
        day: TODAY,
        base: 0,
        value: { status: 'done', percent: 100, done_on: TODAY },
      },
    ]);
    const repToast = watcher.take({ firstOpId: occOpId });
    assert.ok(repToast, '반복 회차 첫 체크는 발자국 토스트를 반환해야 한다');
    assert.equal(repToast.text, '달리기에 첫 발자국을 남겼어요');

    watcher.dispose();
  } finally {
    store.close();
  }

  // 7) 원격 동기화로 체크된 직후 로컬에서 제목 수정 등 비체크 편집을 해도 토스트가 뜨지 않는다
  {
    const folders = [folder('f-eng', '영어 공부')];
    const open1 = task('t1', { status: 'open', done_on: null });
    const fake = makeFakeStore([open1], folders);
    const storage = makeMemStorage();
    const aloneShown: string[] = [];
    const watcher = createFootprintWatcher(fake.store, fp => aloneShown.push(fp.text), {
      getToday: () => TODAY,
      storage,
      now: () => 5000,
    });

    // 원격 동기화로 done 도착 (로컬 undo/check 없음)
    const syncedDone = { ...open1, status: 'done' as const, done_on: TODAY };
    fake.publishTasks([syncedDone]);
    assert.equal(watcher.take(), null);

    // 이어서 로컬에서 제목만 고침 (같은 t1에 새 undo가 생겨도 체크가 아니므로 무음)
    fake.publishTasks([{ ...syncedDone, title: '제목 수정' }]);
    fake.setUndo({ ids: ['t1'], firstOpId: 'op-rename' }, true);
    assert.equal(watcher.take(), null);
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.deepEqual(aloneShown, []);

    watcher.dispose();
  }
});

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
import { historyFixOp } from '../../../../lib/flow/task-unit/compute/repeat-history';
import { setAmount } from '../../../../lib/flow/task-unit/compute/record-kind';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { freshFinishClock } from '../../../../lib/flow/task-unit/compute/finish-prompt';
import { REWARD_V1 } from '../reward-flag';
import type { D4NoticeState } from '../today/D4Snackbar';

const req = createRequire(__filename);
req.extensions['.css'] = m => {
  m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) });
};
Object.assign(globalThis, { React });

const { TodayTraceBar, TodayDoneSheet, TodayBaselineSetting } = req('./TodayTrace') as typeof import('./TodayTrace');
const { FolderFootprintBox } = req('./FolderFootprint') as typeof import('./FolderFootprint');
const { FinishBar, planFinishBar } = req('../today/FinishBar') as typeof import('../today/FinishBar');
const {
  D4Snackbar,
  applyFootprintAlone,
  canReceiveFootprintAlone,
  footprintRefOfSnack,
  hasExternalNotice,
} = req('../today/D4Snackbar') as typeof import('../today/D4Snackbar');
const { Toast } = req('../today/Toast') as typeof import('../today/Toast');
const { parentDoneSnack, swipeDoneSnack, SWIPE_DONE_DURATION_MS, SWIPE_DONE_TEXT } = req('../actions/parent-done-snack') as typeof import('../actions/parent-done-snack');
const { batchTasks, checkCommand } = req('../../../../lib/flow/task-unit/actions/commands') as typeof import('../../../../lib/flow/task-unit/actions/commands');
const { startSendWatch } = req('../../../../lib/flow/task-unit/compute/send-watch') as typeof import('../../../../lib/flow/task-unit/compute/send-watch');
const {
  occurrenceView,
  planOccurrenceRecordSheetCommands,
  planTaskRecordSheetCommands,
  sheetTaskView,
  taskGoalOp,
} = req('../today/record/record-model') as typeof import('../today/record/record-model');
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

test('TodayTraceBar SSR: 확정 0건 문구 숨김·확정 N건 "오늘 N개 끝냈어요"·분수/퍼센트/점수 미표시', () => {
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
  assert.match(emptyHtml, /data-reward-count="0"/);
  assert.doesNotMatch(emptyHtml, /data-reward-trace-label/, '확정 0건이면 궤적 옆 문구 숨김');
  assert.doesNotMatch(emptyHtml, /0 \/ 3/, '보상 진행률 분수 표기 금지');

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
  assert.match(reachedHtml, /오늘 3개 끝냈어요/);
  assert.doesNotMatch(reachedHtml, /3 \/ 3/);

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
  assert.match(overflowHtml, /오늘 4개 끝냈어요/);
  assert.doesNotMatch(overflowHtml, /4 \/ 3/);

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
  assert.match(nightHtml, /오늘 1개 끝냈어요/);
  assert.doesNotMatch(nightHtml, /오늘 마감/);
});

test('TodayDoneSheet SSR: 완료 목록·저장하는 중 구역·400 보관 메모 보기 버튼, "오늘 마감" 없음', () => {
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
  const html = renderToStaticMarkup(
    React.createElement(TodayDoneSheet, {
      trace,
      pendingItems: [{ key: 'task:p1', kind: 'task', id: 'p1', title: '저녁 장보기', phase: 'waiting', statusText: '연결되면 저장돼요' }],
      hasHeldNote: true,
      close: () => {},
    }),
  );
  assert.match(html, /오늘 3개 끝냈어요/);
  assert.match(html, /할 일 3개 · 시간표 1시간 40분/);
  assert.match(html, /영양제 먹기/);
  assert.match(html, /09:30 · 1시간 20분/);
  assert.match(html, /data-reward-pending-zone=""/);
  assert.match(html, /저장하는 중/);
  assert.match(html, /저녁 장보기/);
  assert.match(html, /연결되면 저장돼요/);
  assert.match(html, /data-reward-sheet-vault=""/);
  assert.match(html, /보관 메모 보기/);
  assert.doesNotMatch(html, /오늘 마감/, '오늘 마감 버튼은 이번 v1에 넣지 않는다');
});

test('12/11 TodayDoneSheet: 끝낸 줄은 자세히를 여는 버튼(›, 대상 id), 저장하는 중 줄은 버튼이 아니다', () => {
  const { openTraceItem, traceItemTarget } = req('./TodayTrace') as typeof import('./TodayTrace');
  const { OPEN_REPEAT_DETAIL_EVENT } = req('../today/preview-context') as typeof import('../today/preview-context');
  const rep = (id: string, over: Partial<TuRepeat> = {}): TuRepeat => ({
    id, folder_id: null, title: '말해보카', rule: { freq: 'daily' }, time: '07:30', goal: null, memo: null, checklist: [],
    start_date: '2026-10-01', ends: { kind: 'none' }, stopped_on: null, prev_repeat_id: null, notify_off: false, origin: null,
    groups: {}, ext: {}, delete_batch: null, seq: 1, created_at: '2026-10-01T00:00:00Z', updated_at: '2026-12-05T00:00:00Z',
    deleted_at: null, ...over,
  });
  // A series split today: the old repeat keeps today's done row, 반복 자세히 opens the series active today.
  const oldRep = rep('r-old', { stopped_on: TODAY });
  const newRep = rep('r-new', { prev_repeat_id: 'r-old', start_date: TODAY });
  const occ: TuOccurrence = {
    repeat_id: 'r-old', day: TODAY, status: 'done', percent: 100, done_on: TODAY, time: null, title_snapshot: '',
    done_item_ids: [], detached_task_id: null, memo: null, ext: {}, at_ms: Date.parse(TODAY + 'T01:00:00Z'),
    device_id: 'dev-1', seq: 1, created_at: TODAY + 'T01:00:00Z', updated_at: TODAY + 'T01:00:00Z', deleted_at: null,
  };
  const trace = computeTodayTrace({
    tasks: [task('t-milk', { title: '우유 사와', do_time: null, own_values: null })],
    repeats: [oldRep, newRep],
    occurrences: [occ],
    today: TODAY,
    baseline: 3,
    hour: 15,
  });
  const taskItem = trace.items.find(i => i.kind === 'task')!;
  const repItem = trace.items.find(i => i.kind === 'repeat')!;
  assert.equal(traceItemTarget(taskItem), 'task:t-milk');
  assert.equal(traceItemTarget(repItem), 'repeat:r-old|' + TODAY);

  const pending = [{ key: 'task:p1', kind: 'task' as const, id: 'p1', title: '저녁 장보기', phase: 'waiting' as const, statusText: '연결되면 저장돼요' }];
  const html = renderToStaticMarkup(
    React.createElement(TodayDoneSheet, { trace, pendingItems: pending, close: () => {}, openItem: () => {} }),
  );
  for (const item of trace.items) {
    const btn = html.match(new RegExp(`<button[^>]*data-reward-sheet-item="${item.key.replace(/[|]/g, '\\|')}"[^>]*>`))?.[0];
    assert.ok(btn, `${item.title}: 줄이 버튼이다`);
    assert.match(btn, /type="button"/);
    assert.match(btn, new RegExp(`data-reward-sheet-open="${traceItemTarget(item).replace(/[|]/g, '\\|')}"`));
    assert.match(btn, new RegExp(`aria-label="“${item.title}” 자세히 보기"`));
  }
  assert.equal((html.match(/<button[^>]*data-reward-sheet-item=/g) ?? []).length, 2);
  assert.equal((html.match(/›/g) ?? []).length, 2, '줄마다 › 하나');
  assert.match(html, /<li[^>]*data-reward-pending-item="task:p1"/, '저장하는 중 줄은 그대로');
  assert.doesNotMatch(html, /<button[^>]*data-reward-pending-item/, '저장하는 중 줄은 누를 수 없다');

  // openItem 없이 그리면 버튼 없이 예전처럼 (죽은 버튼 없음)
  const plain = renderToStaticMarkup(React.createElement(TodayDoneSheet, { trace, close: () => {} }));
  assert.doesNotMatch(plain, /data-reward-sheet-open/);
  assert.match(plain, /<div[^>]*data-reward-sheet-item="task:t-milk"/);

  // 누르면: 할 일은 openTask(id), 반복은 그날 쓰는 시리즈의 반복 자세히 이벤트
  const opened: string[] = [];
  const g = globalThis as { window?: unknown };
  const hadWindow = 'window' in g, oldWindow = g.window;
  const target = new EventTarget();
  const repeatOpened: unknown[] = [];
  target.addEventListener(OPEN_REPEAT_DETAIL_EVENT, e => repeatOpened.push((e as CustomEvent).detail));
  const fakeStore = { getRepeats: () => [oldRep, newRep], getOccurrences: () => [occ] } as unknown as TuStore;
  try {
    g.window = target;
    openTraceItem(taskItem, { openTask: id => opened.push(id), store: fakeStore, repeats: [oldRep, newRep] });
    openTraceItem(repItem, { openTask: id => opened.push(id), store: fakeStore, repeats: [oldRep, newRep] });
  } finally {
    if (hadWindow) g.window = oldWindow;
    else delete g.window;
  }
  assert.deepEqual(opened, ['t-milk']);
  assert.deepEqual(repeatOpened, [{ repeatId: 'r-new', day: TODAY }]);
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

// ---------------------------------------------------------------------------
// r4: 발자국은 기존 알림(되돌리기·저장 알림·끝내기 바)을 절대 대신하거나 덮지 않는다.
// ---------------------------------------------------------------------------
async function createRealRewardStore(owner: string) {
  const clock = Date.parse('2026-12-05T03:00:00.000Z');
  const backend = new TuMemoryBackend([owner], () => clock);
  const openVal: TuOpenValue = {
    exists: true,
    state: 'moved',
    epoch: 1,
    seq: 0,
    purgeFloor: 0,
    settings: { synthetic: true },
    schemaVersion: 1,
  };
  return createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    open: openVal,
    autoSync: false,
    tabs: {},
    now: () => clock,
    transport: async req => backend.handle(owner, req),
    wait: async () => {},
  });
}

test('r4-1 단순 체크: 되돌리기 알림 둘째 줄로만 붙고, 외부 Toast가 떠 있으면 단독 토스트로 덮지 않는다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = await createRealRewardStore('owner-r4-simple');
  try {
    const fEng = newFolderId();
    const fSwipe = newFolderId();
    const tPlain = newTaskId();
    const tSwipe = newTaskId();
    await store.putFolder(fEng, '영어 공부', 'A');
    await store.putFolder(fSwipe, '독서', 'B');
    await store.putTask(tPlain, { title: '단어 외우기', do_unit: 'day', do_date: TODAY, folder_id: fEng, sort_key: 'A' });
    await store.putTask(tSwipe, { title: '책 10쪽 읽기', do_unit: 'day', do_date: TODAY, folder_id: fSwipe, sort_key: 'B' });

    let externalVisible = false;
    let state: D4NoticeState = { shown: null, bar: null };
    let seq = 0;
    const storage = makeMemStorage();
    const watcher = createFootprintWatcher(
      store,
      fp => {
        state = applyFootprintAlone(state, fp, () => ++seq, externalVisible);
      },
      {
        getToday: () => TODAY,
        storage,
        canEmitAlone: () => canReceiveFootprintAlone(state, externalVisible),
      },
    );

    // 1) 일반 체크 경로 (snack with undo: 'last') — 서버 확인(flush) 뒤 발자국 흡수
    await store.setDone(tPlain, true, TODAY);
    await store.flush();
    const plainSnack = { text: '끝냈어요', undo: 'last' as const, redoDone: tPlain };
    const fpRef = footprintRefOfSnack(plainSnack);
    assert.equal(fpRef, 'last');
    const fp = fpRef ? watcher.take(fpRef) : null;
    assert.ok(fp);
    state = { bar: null, shown: { ...plainSnack, footprint: fp, n: ++seq, watch: null } };
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);

    const html = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialShown: state.shown }),
    );
    assert.match(html, /끝냈어요/, '기존 문구가 유지된다');
    assert.match(html, /되돌리기/, '되돌리기 버튼이 유지된다');
    assert.match(html, /data-reward-footprint-line=""/, '발자국은 둘째 줄로만 붙는다');
    assert.match(html, /영어 공부에 첫 발자국을 남겼어요/);
    assert.doesNotMatch(html, /data-reward-footprint-toast=""/, '단독 토스트로 전환되지 않는다');

    // 2) 스와이프 완료 등 외부 <Toast data-tu-toast="">가 뜬 경우: 단독 토스트로 덮지 않음
    state = { shown: null, bar: null };
    const toastHtml = renderToStaticMarkup(
      React.createElement(Toast, { message: '끝냈어요', undo: () => {}, dismiss: () => {} }),
    );
    assert.match(toastHtml, /data-tu-toast=""/);
    assert.match(toastHtml, /되돌리기/);
    assert.equal(
      hasExternalNotice({ querySelector: (sel: string) => (sel.includes('[data-tu-toast]') ? ({} as Element) : null) }),
      true,
    );

    externalVisible = true;
    await store.setDone(tSwipe, true, TODAY);
    await store.flush();
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.equal(state.shown, null, '외부 Toast가 떠 있으면 단독 발자국 토스트를 띄우지 않는다');
    assert.equal(readFootprintShownToday(storage, store.owner, TODAY).has(fSwipe), false, '화면에 안 냈으므로 shownToday를 소모하지 않는다');

    watcher.dispose();
  } finally {
    store.close();
  }
});

test('r4-2 끝낼 때 한 줄 (FinishBar): 발자국은 둘째 줄에만 붙고, 지연 발화돼도 FinishBar와 되돌리기를 덮지 않는다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = await createRealRewardStore('owner-r4-finish');
  try {
    const fEng = newFolderId();
    const fRun = newFolderId();
    const t1 = newTaskId();
    const t2 = newTaskId();
    await store.putFolder(fEng, '영어 공부', 'A');
    await store.putFolder(fRun, '달리기', 'B');
    await store.putTask(t1, { title: '단어 외우기', do_unit: 'day', do_date: TODAY, folder_id: fEng, sort_key: 'A' });
    await store.putTask(t2, { title: '5km 달리기', do_unit: 'day', do_date: TODAY, folder_id: fRun, sort_key: 'B' });

    const storage = makeMemStorage();
    let state: D4NoticeState = { shown: null, bar: null };
    let seq = 0;
    const watcher = createFootprintWatcher(
      store,
      fp => {
        state = applyFootprintAlone(state, fp, () => ++seq, false);
      },
      {
        getToday: () => TODAY,
        storage,
        canEmitAlone: () => canReceiveFootprintAlone(state, false),
      },
    );

    // Case A: 일반 순서 (snack -> flush 확정 -> take -> FinishBar)
    await store.setDone(t1, true, TODAY);
    await store.flush();
    const s1 = { text: '끝냈어요', undo: 'last' as const, finish: { taskId: t1, day: TODAY } };
    const fp1 = watcher.take(footprintRefOfSnack(s1)!);
    assert.ok(fp1);
    const plan1 = planFinishBar(store, s1, freshFinishClock(), { fallback: null, storage: null, writeNotes: true });
    assert.ok(plan1.target);
    state = { shown: null, bar: { ...plan1.target, footprint: fp1, n: ++seq } };
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.equal(state.shown, null, 'FinishBar가 열려 있을 때 단독 스낵바가 겹쳐 뜨지 않는다');

    const html1 = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialBar: state.bar }),
    );
    assert.match(html1, /data-v4-finish-bar=""/);
    assert.match(html1, /끝냈어요/);
    assert.match(html1, /되돌리기/);
    assert.match(html1, /영어 공부에 첫 발자국을 남겼어요/);
    assert.doesNotMatch(html1, /목록에서 보기/);
    const timetableBar = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, showDoneList: () => {}, today: TODAY, initialBar: state.bar }),
    );
    assert.match(timetableBar, /목록에서 보기 ›/);

    // Case B: FinishBar가 이미 발자국 없이 열려 있는 상태에서 서버 확정 뒤 지연 alone이 도착해도 FinishBar를 유지하고 둘째 줄로만 붙음
    await store.setDone(t2, true, TODAY);
    const s2 = { text: '끝냈어요', undo: 'last' as const, finish: { taskId: t2, day: TODAY } };
    const plan2 = planFinishBar(store, s2, freshFinishClock(), { fallback: null, storage: null, writeNotes: true });
    assert.ok(plan2.target);
    state = { shown: null, bar: { ...plan2.target, n: ++seq } };
    const barSeqBefore = state.bar!.n;
    await store.flush();
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.equal(state.shown, null, '별도 단독 토스트가 생기지 않는다');
    assert.equal(state.bar?.n, barSeqBefore, '기존 FinishBar 인스턴스를 교체하지 않는다');
    assert.equal(state.bar?.footprint?.text, '달리기에 첫 발자국을 남겼어요');

    const html2 = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialBar: state.bar }),
    );
    assert.match(html2, /되돌리기/);
    assert.match(html2, /달리기에 첫 발자국을 남겼어요/);

    watcher.dispose();
  } finally {
    store.close();
  }
});

test('r4-3 목표 수치 + 한 줄 기록 함께 저장 (Codex r3 재현): 저장 알림과 되돌리기가 남고, 되돌리면 완료와 기록이 함께 복구된다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = await createRealRewardStore('owner-r4-goal-note');
  try {
    const fEng = newFolderId();
    const fWater = newFolderId();
    const tGoalNote = newTaskId();
    const tGoalOnly = newTaskId();
    await store.putFolder(fEng, '영어 공부', 'A');
    await store.putFolder(fWater, '건강', 'B');
    await store.putTask(tGoalNote, {
      title: '영어 지문 10개',
      do_unit: 'day',
      do_date: TODAY,
      do_time: null,
      due_date: null,
      folder_id: fEng,
      parent_id: null,
      sort_key: 'A',
    });
    await store.putTask(tGoalOnly, {
      title: '물 8잔',
      do_unit: 'day',
      do_date: TODAY,
      do_time: null,
      due_date: null,
      folder_id: fWater,
      parent_id: null,
      sort_key: 'B',
    });
    await store.flush();
    await store.commitOps([taskGoalOp(store.getTask(tGoalNote)!, { target: 10, unit: '개' })]);
    await store.commitOps([taskGoalOp(store.getTask(tGoalOnly)!, { target: 8, unit: '잔' })]);
    await store.flush();

    const storage = makeMemStorage();
    let state: D4NoticeState = { shown: null, bar: null };
    let seq = 0;
    const aloneCalls: string[] = [];
    const watcher = createFootprintWatcher(
      store,
      fp => {
        aloneCalls.push(fp.text);
        state = applyFootprintAlone(state, fp, () => ++seq, false);
      },
      {
        getToday: () => TODAY,
        storage,
        canEmitAlone: () => canReceiveFootprintAlone(state, false),
      },
    );

    // 1) Codex r3 재현: 목표 수치(10/10 완료) + 한 줄 기록("집중 잘 됨") 함께 저장
    const taskBefore = store.getTask(tGoalNote)!;
    const viewBefore = sheetTaskView(taskBefore, store.getDayRecords(tGoalNote), TODAY);
    const result = setAmount(viewBefore, 10, { part: false });
    assert.equal(result.done, true);
    const commands = planTaskRecordSheetCommands({
      task: taskBefore,
      view: viewBefore,
      day: TODAY,
      recordBase: taskBefore.seq,
      opened: { amount: 0, base: taskBefore.seq, noteVersion: null },
      result,
      recValues: { note: '집중 잘 됨' },
      writeNotes: true,
    });
    assert.equal(commands.length, 2, '수치 명령 + 메모 명령 2개');
    const cmdIds = await store.commitRecordCommands(commands);
    assert.equal(store.getTask(tGoalNote)?.status, 'done');

    // RecordSlots.tsx가 띄우는 것과 동일한 record snack
    const parts = commands.map(([op], i) => ({
      firstOpId: op.opId,
      cmdId: cmdIds[i],
      note: op.kind === 'note.put' || op.kind === 'note.delete',
    }));
    const recordSnack = { text: '', record: { undo: false, parts } };
    const fpRef = footprintRefOfSnack(recordSnack);
    assert.ok(fpRef && fpRef !== 'last' && 'firstOpIds' in fpRef);
    // next14c 2차 A: 서버 확인(flush) 전에는 발자국을 내보내지 않는다.
    assert.equal(watcher.take(fpRef), null, '서버 확인 전에는 발자국 대기');
    state = { bar: null, shown: { ...recordSnack, n: ++seq, watch: null } };

    // SSR 1: 서버 응답 대기(pending) 중에는 기존 저장 알림만 보이고 발자국 둘째 줄은 미노출
    const pendingHtml = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialShown: state.shown }),
    );
    assert.match(pendingHtml, /data-record-receipts=""/);
    assert.match(pendingHtml, /기기에 보관했어요\. 저장 결과를 기다리고 있어요/);
    assert.doesNotMatch(pendingHtml, /data-reward-footprint-line=""/);
    assert.doesNotMatch(pendingHtml, /data-reward-footprint-toast=""/);

    // 실제 서버(TuMemoryBackend) 적용 후 발자국이 흡수되어 기존 문구 + 발자국 둘째 줄 + 되돌리기 버튼이 모두 살아 있다
    await store.flush();
    const fp = watcher.take(fpRef);
    assert.ok(fp, '서버 확인 후 s.record 저장 알림도 발자국을 둘째 줄로 흡수해야 한다');
    assert.equal(fp.text, '영어 공부에 첫 발자국을 남겼어요');
    state = { bar: null, shown: { ...recordSnack, footprint: fp, n: ++seq, watch: null } };
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 100);
    assert.deepEqual(aloneCalls, [], '이미 흡수했으므로 단독 토스트 타이머가 울리지 않는다');
    assert.equal(state.shown?.record?.parts.length, 2, '저장 알림 상태가 그대로 남아 있다');
    assert.equal(store.getSavedNote('task', tGoalNote, TODAY).text, '집중 잘 됨');
    const appliedHtml = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialShown: state.shown }),
    );
    assert.match(appliedHtml, /수치를 저장했어요\. 메모를 저장했어요/);
    assert.match(appliedHtml, /data-reward-footprint-line=""/);
    assert.match(appliedHtml, /영어 공부에 첫 발자국을 남겼어요/);
    assert.match(appliedHtml, /되돌리기/, '목표 수치 + 한 줄 기록 저장 후에도 되돌리기 버튼이 반드시 남아야 한다');
    assert.doesNotMatch(appliedHtml, /data-reward-footprint-toast=""/);

    // D4Snackbar의 되돌리기 동작과 동일하게 역순 undo -> 완료와 한 줄 기록이 함께 복구
    for (const part of [...parts].reverse()) {
      await store.undo({ firstOpId: part.firstOpId });
    }
    await store.flush();
    assert.equal(store.getTask(tGoalNote)?.status, 'open', '되돌리기 후 완료 상태가 복구된다');
    assert.equal(store.getSavedNote('task', tGoalNote, TODAY).text, '', '되돌리기 후 한 줄 기록도 함께 복구된다');

    // 2) 목표 수치만 저장(한 줄 기록 없음) 경로
    const waterBefore = store.getTask(tGoalOnly)!;
    const waterView = sheetTaskView(waterBefore, store.getDayRecords(tGoalOnly), TODAY);
    const waterResult = setAmount(waterView, 8, { part: false });
    const waterCmds = planTaskRecordSheetCommands({
      task: waterBefore,
      view: waterView,
      day: TODAY,
      recordBase: waterBefore.seq,
      opened: { amount: 0, base: waterBefore.seq, noteVersion: null },
      result: waterResult,
      writeNotes: true,
    });
    assert.equal(waterCmds.length, 1);
    await store.commitOps(waterCmds[0]);
    await store.flush();
    const waterSnack = { text: waterResult.notice ?? '끝냈어요', undo: { firstOpId: waterCmds[0][0].opId } };
    const waterFp = watcher.take(footprintRefOfSnack(waterSnack)!);
    assert.ok(waterFp);
    state = { bar: null, shown: { ...waterSnack, footprint: waterFp, n: ++seq, watch: null } };
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);

    const waterHtml = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialShown: state.shown }),
    );
    assert.match(waterHtml, /되돌리기/);
    assert.match(waterHtml, /건강에 첫 발자국을 남겼어요/);
    assert.doesNotMatch(waterHtml, /data-reward-footprint-toast=""/);

    watcher.dispose();
  } finally {
    store.close();
  }
});

test('r4-4 기록 탭: 과거 회차 기록 보정은 오늘 발자국을 띄우지 않고, 기록 탭 알림([data-v4-history-notice])은 덮지 않는다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = await createRealRewardStore('owner-r4-history');
  try {
    const fRun = newFolderId();
    const rRun = newRepeatId();
    await store.putFolder(fRun, '달리기', 'A');
    await store.commitOps([
      {
        id: rRun,
        opId: newOpId(),
        at: Date.parse('2026-12-05T03:00:00.000Z'),
        kind: 'repeat.put',
        row: {
          title: '아침 달리기',
          folder_id: fRun,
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

    const storage = makeMemStorage();
    const aloneShown: string[] = [];
    const watcher = createFootprintWatcher(store, fp => aloneShown.push(fp.text), {
      getToday: () => TODAY,
      storage,
    });

    // 기록 탭(RepeatHistory)에서 과거 빠진 날(2026-12-03)을 완료로 수정
    const repeatRow = store.getRepeats().find(r => r.id === rRun)!;
    const fixOp = historyFixOp(repeatRow, '2026-12-03', undefined, { kind: 'done' }, TODAY);
    assert.ok(fixOp);
    await store.commitOps([fixOp]);
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.deepEqual(aloneShown, [], '과거 날짜 기록 보정에서는 오늘 발자국 토스트가 뜨지 않는다');
    assert.equal(watcher.take({ firstOpId: fixOp.opId }), null);

    // 기록 탭 자체 알림(data-v4-history-notice)이 떠 있을 때도 외부 알림으로 감지돼 단독 발자국이 덮지 않는다
    assert.equal(
      hasExternalNotice({ querySelector: (sel: string) => (sel.includes('[data-v4-history-notice]') ? ({} as Element) : null) }),
      true,
    );
    const emptyState: D4NoticeState = { shown: null, bar: null };
    assert.equal(canReceiveFootprintAlone(emptyState, true), false);
    const dummyFp = formatFootprintToast({ folderId: fRun, folderTitle: '달리기', totalDays: 1, gapDays: null });
    assert.deepEqual(applyFootprintAlone(emptyState, dummyFp, () => 1, true), emptyState);

    watcher.dispose();
  } finally {
    store.close();
  }
});

test('r4-5 반복 회차: 단순 회차 체크와 반복 목표+한 줄 기록 저장 모두 되돌리기 버튼이 남고 발자국은 둘째 줄에만 붙는다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = await createRealRewardStore('owner-r4-repeat');
  try {
    const fRun = newFolderId();
    const fStretch = newFolderId();
    const rPlain = newRepeatId();
    const rGoal = newRepeatId();
    await store.putFolder(fRun, '달리기', 'A');
    await store.putFolder(fStretch, '스트레칭', 'B');
    await store.commitOps([
      {
        id: rPlain,
        opId: newOpId(),
        at: Date.parse('2026-12-05T03:00:00.000Z'),
        kind: 'repeat.put',
        row: {
          title: '5km 달리기',
          folder_id: fRun,
          rule: { freq: 'daily' },
          start_date: '2026-12-01',
          ends: { kind: 'none' },
          time: null,
          memo: null,
          checklist: [],
          notify_off: false,
        },
      },
      {
        id: rGoal,
        opId: newOpId(),
        at: Date.parse('2026-12-05T03:00:00.000Z'),
        kind: 'repeat.put',
        row: {
          title: '스트레칭 15분',
          folder_id: fStretch,
          rule: { freq: 'daily' },
          start_date: '2026-12-01',
          ends: { kind: 'none' },
          time: null,
          memo: null,
          checklist: [],
          notify_off: false,
          goal: { target: 15, unit: '분' },
        },
      },
    ]);
    await store.flush();

    const storage = makeMemStorage();
    let state: D4NoticeState = { shown: null, bar: null };
    let seq = 0;
    const watcher = createFootprintWatcher(
      store,
      fp => {
        state = applyFootprintAlone(state, fp, () => ++seq, false);
      },
      {
        getToday: () => TODAY,
        storage,
        canEmitAlone: () => canReceiveFootprintAlone(state, false),
      },
    );

    // 1) 반복 회차 단순 체크 (RepeatRowV4)
    const occOpId = newOpId();
    await store.commitOps([
      {
        id: rPlain,
        opId: occOpId,
        at: Date.parse('2026-12-05T03:05:00.000Z'),
        kind: 'occ.put',
        day: TODAY,
        base: 0,
        value: { status: 'done', percent: 100, done_on: TODAY },
      },
    ]);
    await store.flush();
    const plainRepSnack = { text: '끝냈어요', undo: { firstOpId: occOpId } };
    const repFp = watcher.take(footprintRefOfSnack(plainRepSnack)!);
    assert.ok(repFp);
    state = { bar: null, shown: { ...plainRepSnack, footprint: repFp, n: ++seq, watch: null } };
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);

    const html1 = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialShown: state.shown }),
    );
    assert.match(html1, /끝냈어요/);
    assert.match(html1, /되돌리기/);
    assert.match(html1, /달리기에 첫 발자국을 남겼어요/);
    assert.doesNotMatch(html1, /data-reward-footprint-toast=""/);

    // 2) 반복 회차 목표 수치 + 한 줄 기록 함께 저장 (OccurrenceRecordSheet)
    const repRow = store.getRepeats().find(r => r.id === rGoal)!;
    const occBefore = store.getOccurrences().find(o => o.repeat_id === rGoal && o.day === TODAY);
    const repView = occurrenceView(repRow, occBefore, 'day');
    const repResult = setAmount(repView, 15, { part: false });
    assert.equal(repResult.done, true);
    const repCmds = planOccurrenceRecordSheetCommands({
      repeat: repRow,
      occurrence: occBefore,
      day: TODAY,
      pressedOn: TODAY,
      view: repView,
      opened: { amount: 0, base: occBefore?.seq ?? 0, noteVersion: null },
      result: repResult,
      recValues: { note: '어깨가 시원함' },
      writeNotes: true,
    });
    assert.equal(repCmds.length, 2);
    const repCmdIds = await store.commitRecordCommands(repCmds);
    await store.flush();
    const repParts = repCmds.map(([op], i) => ({
      firstOpId: op.opId,
      cmdId: repCmdIds[i],
      note: op.kind === 'note.put' || op.kind === 'note.delete',
    }));
    const repRecordSnack = { text: '', record: { undo: false, parts: repParts } };
    const repRecFp = watcher.take(footprintRefOfSnack(repRecordSnack)!);
    assert.ok(repRecFp, '반복 회차 목표+메모 저장 알림도 발자국을 둘째 줄로 흡수해야 한다');
    state = { bar: null, shown: { ...repRecordSnack, footprint: repRecFp, n: ++seq, watch: null } };
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);

    assert.equal(store.getSavedNote('repeat', rGoal, TODAY).text, '어깨가 시원함');
    const html2 = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialShown: state.shown }),
    );
    assert.match(html2, /수치를 저장했어요\. 메모를 저장했어요/);
    assert.match(html2, /스트레칭에 첫 발자국을 남겼어요/);
    assert.match(html2, /되돌리기/);
    assert.doesNotMatch(html2, /data-reward-footprint-toast=""/);

    for (const part of [...repParts].reverse()) {
      await store.undo({ firstOpId: part.firstOpId });
    }
    await store.flush();
    const occAfterUndo = store.getOccurrences().find(o => !o.deleted_at && o.repeat_id === rGoal && o.day === TODAY);
    assert.notEqual(occAfterUndo?.status, 'done', '되돌리기 후 반복 회차 완료 상태가 복구된다');
    assert.equal(store.getSavedNote('repeat', rGoal, TODAY).text, '', '되돌리기 후 반복 한 줄 기록도 함께 복구된다');

    watcher.dispose();
  } finally {
    store.close();
  }
});

test('r4-6 하위 할 일: 하위 체크·상위 완료(같이 끝내기)·하위 목표+메모 저장 모두 되돌리기 버튼이 유지된다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = await createRealRewardStore('owner-r4-subtask');
  try {
    const fProj = newFolderId();
    const fParent = newFolderId();
    const fSubGoal = newFolderId();
    const tParent1 = newTaskId();
    const tSub1 = newTaskId();
    const tParent2 = newTaskId();
    const tSub2 = newTaskId();
    const tParent3 = newTaskId();
    const tSubGoal = newTaskId();

    await store.putFolder(fProj, '기획서', 'A');
    await store.putFolder(fParent, '발표 준비', 'B');
    await store.putFolder(fSubGoal, '번역', 'C');
    await store.putTask(tParent1, { title: '기획서 작성', do_unit: 'day', do_date: TODAY, do_time: null, due_date: null, folder_id: fProj, parent_id: null, sort_key: 'A' });
    await store.putTask(tSub1, { title: '목차 잡기', do_unit: 'day', do_date: TODAY, do_time: null, due_date: null, folder_id: null, parent_id: tParent1, sort_key: 'A' });
    await store.putTask(tParent2, { title: '발표 자료', do_unit: 'day', do_date: TODAY, do_time: null, due_date: null, folder_id: fParent, parent_id: null, sort_key: 'B' });
    await store.putTask(tSub2, { title: '슬라이드 검수', do_unit: 'day', do_date: TODAY, do_time: null, due_date: null, folder_id: null, parent_id: tParent2, sort_key: 'A' });
    await store.putTask(tParent3, { title: '문서 번역', do_unit: 'day', do_date: TODAY, do_time: null, due_date: null, folder_id: fSubGoal, parent_id: null, sort_key: 'C' });
    await store.putTask(tSubGoal, {
      title: '1장 번역 5쪽',
      do_unit: 'day',
      do_date: TODAY,
      do_time: null,
      due_date: null,
      folder_id: null,
      parent_id: tParent3,
      sort_key: 'A',
    });
    await store.flush();
    await store.commitOps([taskGoalOp(store.getTask(tSubGoal)!, { target: 5, unit: '쪽' })]);
    await store.flush();

    const storage = makeMemStorage();
    let state: D4NoticeState = { shown: null, bar: null };
    let seq = 0;
    const watcher = createFootprintWatcher(
      store,
      fp => {
        state = applyFootprintAlone(state, fp, () => ++seq, false);
      },
      {
        getToday: () => TODAY,
        storage,
        canEmitAlone: () => canReceiveFootprintAlone(state, false),
      },
    );

    // 1) 하위 할 일 단순 체크 (TuLine: quiet finish -> D4Snackbar undo 알림)
    await store.setDone(tSub1, true, TODAY);
    await store.flush();
    const subSnack = { text: '끝냈어요', undo: 'last' as const, redoDone: tSub1, finish: { quiet: true as const } };
    const subPlan = planFinishBar(store, subSnack, freshFinishClock(), { fallback: null, storage: null, writeNotes: true });
    assert.equal(subPlan.target, null, '하위 할 일은 FinishBar를 열지 않고 되돌리기 스낵바를 쓴다');
    const subFp = watcher.take(footprintRefOfSnack(subSnack)!);
    assert.ok(subFp);
    state = { bar: null, shown: { ...subSnack, footprint: subFp, n: ++seq, watch: null } };
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);

    const html1 = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialShown: state.shown }),
    );
    assert.match(html1, /끝냈어요/);
    assert.match(html1, /되돌리기/);
    assert.match(html1, /기획서에 첫 발자국을 남겼어요/);
    assert.doesNotMatch(html1, /data-reward-footprint-toast=""/);

    // 2) 열린 하위 할 일이 있는 상위 할 일 완료 -> parentDoneSnack([같이 끝내기] + 되돌리기 + 발자국 둘째 줄)
    await store.setDone(tParent2, true, TODAY);
    await store.flush();
    const parentSnack = parentDoneSnack(store, tParent2, '발표 자료', true, {
      text: '끝냈어요',
      undo: 'last',
      finish: { taskId: tParent2, day: TODAY },
    });
    const parentFp = watcher.take(footprintRefOfSnack(parentSnack)!);
    assert.ok(parentFp);
    state = { bar: null, shown: { ...parentSnack, footprint: parentFp, n: ++seq, watch: null } };
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);

    const html2 = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialShown: state.shown }),
    );
    assert.match(html2, /같이 끝내기/);
    assert.match(html2, /되돌리기/);
    assert.match(html2, /발표 준비에 첫 발자국을 남겼어요/);
    assert.doesNotMatch(html2, /data-reward-footprint-toast=""/);

    // 3) 하위 할 일 목표 수치 + 한 줄 기록 함께 저장
    const subRow = store.getTask(tSubGoal)!;
    const subView = sheetTaskView(subRow, store.getDayRecords(tSubGoal), TODAY);
    const subRes = setAmount(subView, 5, { part: false });
    const subCmds = planTaskRecordSheetCommands({
      task: subRow,
      view: subView,
      day: TODAY,
      recordBase: subRow.seq,
      opened: { amount: 0, base: subRow.seq, noteVersion: null },
      result: subRes,
      recValues: { note: '용어 통일 완료' },
      writeNotes: true,
    });
    const subCmdIds = await store.commitRecordCommands(subCmds);
    await store.flush();
    const subParts = subCmds.map(([op], i) => ({
      firstOpId: op.opId,
      cmdId: subCmdIds[i],
      note: op.kind === 'note.put' || op.kind === 'note.delete',
    }));
    const subRecordSnack = { text: '', record: { undo: false, parts: subParts } };
    const subRecFp = watcher.take(footprintRefOfSnack(subRecordSnack)!);
    assert.ok(subRecFp);
    state = { bar: null, shown: { ...subRecordSnack, footprint: subRecFp, n: ++seq, watch: null } };
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);

    const html3 = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialShown: state.shown }),
    );
    assert.match(html3, /수치를 저장했어요\. 메모를 저장했어요/);
    assert.match(html3, /번역에 첫 발자국을 남겼어요/);
    assert.match(html3, /되돌리기/);
    assert.doesNotMatch(html3, /data-reward-footprint-toast=""/);

    watcher.dispose();
  } finally {
    store.close();
  }
});

test('r4-7 방어 불변식: 기존 알림이 이미 떠 있을 때 지연 alone이 와도 덮지 않고 둘째 줄로만 붙이며, 알림이 전혀 없을 때만 단독 토스트가 뜬다', () => {
  const fp1 = formatFootprintToast({ folderId: 'f-eng', folderTitle: '영어 공부', totalDays: 1, gapDays: null });
  const fp2 = formatFootprintToast({ folderId: 'f-run', folderTitle: '달리기', totalDays: 3, gapDays: 1 });
  let seq = 10;
  const nextN = () => ++seq;

  // 1) 이미 떠 있는 s.record 알림에 take 없이 지연 alone이 도착한 경우 -> 교체하지 않고 둘째 줄로만 붙임
  const existingRecord: D4NoticeState = {
    bar: null,
    shown: {
      n: 7,
      text: '',
      record: { undo: false, parts: [{ firstOpId: 'op-v', cmdId: 'c1', note: false }, { firstOpId: 'op-n', cmdId: 'c2', note: true }] },
      watch: null,
    },
  };
  assert.equal(canReceiveFootprintAlone(existingRecord, false), true);
  const attached = applyFootprintAlone(existingRecord, fp1, nextN, false);
  assert.equal(attached.shown?.n, 7, '기존 알림을 새 알림으로 교체하지 않는다');
  assert.equal(attached.shown?.footprint?.text, fp1.text);
  assert.equal(attached.shown?.footprintAlone, undefined, '단독 토스트 플래그를 켜지 않는다');
  assert.equal(attached.shown?.record?.parts.length, 2, '기존 record/되돌리기 정보가 그대로 남는다');

  // 2) 이미 발자국이 붙은 알림이 떠 있을 때 다른 발자국이 와도 덮지 않는다
  assert.equal(canReceiveFootprintAlone(attached, false), false);
  assert.equal(applyFootprintAlone(attached, fp2, nextN, false), attached);

  // 3) 화면에 기존 알림·FinishBar·외부 알림이 하나도 없을 때만 단독 토스트로 뜬다
  const empty: D4NoticeState = { shown: null, bar: null };
  assert.equal(canReceiveFootprintAlone(empty, false), true);
  const standalone = applyFootprintAlone(empty, fp1, nextN, false);
  assert.equal(standalone.shown?.footprintAlone, true);
  assert.equal(standalone.shown?.text, fp1.text);
  const html = renderToStaticMarkup(
    React.createElement(D4Snackbar, { store: makeStore([]), view: () => {}, today: TODAY, initialShown: standalone.shown }),
  );
  assert.match(html, /data-reward-footprint-toast=""/);
  assert.match(html, /영어 공부에 첫 발자국을 남겼어요/);
});

test('next14 #12: 폰 일반 단건 스와이프 완료는 D4 알림 둘째 줄에 첫 발자국을 1회만 붙이고, 저장 상태·되돌리기·중복 방지·원격/보상 끔을 지킨다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let rejectNext = false;
  let holdOffline = false;
  const owner = 'owner-next14-12';
  const clock = Date.parse('2026-12-05T03:00:00.000Z');
  const backend = new TuMemoryBackend([owner], () => clock);
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: { synthetic: true }, schemaVersion: 1 },
    autoSync: false,
    tabs: {},
    now: () => clock,
    online: () => !holdOffline,
    transport: async req => {
      if (rejectNext && req.kind === 'apply') {
        rejectNext = false;
        return { ok: false, reason: 'invalid' as const };
      }
      return backend.handle(owner, req);
    },
    wait: async () => {},
  });
  try {
    const fRead = newFolderId();
    const fRemote = newFolderId();
    const t1 = newTaskId();
    const t2 = newTaskId();
    const t3 = newTaskId();
    const tRemote = newTaskId();
    await store.putFolder(fRead, '독서', 'A');
    await store.putFolder(fRemote, '운동', 'B');
    await store.putTask(t1, { title: '책 10쪽 읽기', do_unit: 'day', do_date: TODAY, folder_id: fRead, sort_key: 'A' });
    await store.putTask(t2, { title: '책 20쪽 읽기', do_unit: 'day', do_date: TODAY, folder_id: fRead, sort_key: 'B' });
    await store.putTask(t3, { title: '서평 적기', do_unit: 'day', do_date: TODAY, folder_id: fRead, sort_key: 'C' });
    await store.putTask(tRemote, { title: '스트레칭', do_unit: 'day', do_date: TODAY, folder_id: fRemote, sort_key: 'D' });
    await store.flush();

    const storage = makeMemStorage();
    let state: D4NoticeState = { shown: null, bar: null };
    let seq = 0;
    const aloneCalls: string[] = [];
    const watcher = createFootprintWatcher(
      store,
      fp => {
        aloneCalls.push(fp.text);
        state = applyFootprintAlone(state, fp, () => ++seq, false);
      },
      {
        getToday: () => TODAY,
        storage,
        canEmitAlone: () => canReceiveFootprintAlone(state, false),
      },
    );

    // 1) 첫 스와이프 완료 (phone, preview, reward on): next14c 2차 A — 저장 확인 전(오프라인/대기)에는 발자국을 내보내지 않고,
    // 서버 200 확정 뒤에 정확히 1회만 방출한다.
    const ops1 = checkCommand(batchTasks(store, [t1], 'done', TODAY));
    await store.commitOps(ops1);
    const s1 = swipeDoneSnack(store, t1, '책 10쪽 읽기', { firstOpId: ops1[0].opId }, { preview: true, phone: true, reward: true });
    assert.ok(s1);
    assert.equal(s1.text, SWIPE_DONE_TEXT);
    assert.equal(s1.duration, SWIPE_DONE_DURATION_MS);
    assert.deepEqual(s1.finish, { quiet: true }, 'quiet finish skips FinishBar and unrelated follow.take()');
    const plan1 = planFinishBar(store, s1, freshFinishClock(), { fallback: null, storage: null, writeNotes: true });
    assert.equal(plan1.target, null, 'FinishBar does not open for plain swipe-done');
    assert.equal(watcher.take(footprintRefOfSnack(s1)!), null, '저장 확인 전에는 발자국을 내보내지 않는다');

    // 저장 대기 중 (flush 전, waiting/offline 상태): 저장 대기 문구 + 저장 상태 + 되돌리기, 발자국 미노출.
    holdOffline = true;
    const watch1 = startSendWatch(store, store.commandIds?.(s1.undo!), ops1[0].opId);
    state = { bar: null, shown: { ...s1, n: ++seq, watch: watch1 } };
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.deepEqual(aloneCalls, [], '저장 대기 중 단독 발자국 토스트 0회');
    assert.equal(readFootprintShownToday(storage, store.owner, TODAY).size, 0, '저장 확인 전 shownToday 기록 0건');

    const waitHtml = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialShown: state.shown }),
    );
    assert.match(waitHtml, /기기에 보관했어요\. 연결되면 보내요/);
    assert.match(waitHtml, /저장 상태/);
    assert.match(waitHtml, /되돌리기/);
    assert.doesNotMatch(waitHtml, /data-reward-footprint-line=""/, '대기 중에는 발자국 둘째 줄을 숨긴다');
    assert.doesNotMatch(waitHtml, /data-reward-footprint-toast=""/);

    // 서버 반영(200 확정) 후: 발자국 1회 방출되어 둘째 줄에 붙고, 완료 문구 + 되돌리기 함께 표시.
    holdOffline = false;
    await store.flush();
    t.mock.timers.tick(10);
    assert.equal(aloneCalls.length, 1, '서버 200 확정 시 발자국이 정확히 1회 방출된다');
    assert.equal(aloneCalls[0], '독서에 첫 발자국을 남겼어요');
    assert.equal(readFootprintShownToday(storage, store.owner, TODAY).size, 1, '확정 후 shownToday 기록 1건');
    const fp1 = state.shown!.footprint!;
    assert.ok(fp1);
    const sentHtml = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialShown: state.shown }),
    );
    assert.match(sentHtml, /끝냈습니다\./);
    assert.match(sentHtml, /되돌리기/);
    assert.match(sentHtml, /data-reward-footprint-line=""/);
    assert.doesNotMatch(sentHtml, /data-reward-footprint-toast=""/);

    // 정확한 firstOpId 되돌리기 -> open / 0 / null 복구.
    await store.undo({ firstOpId: ops1[0].opId });
    await store.flush();
    const reverted = store.getTask(t1)!;
    assert.equal(reverted.status, 'open');
    assert.equal(reverted.percent, 0);
    assert.equal(reverted.done_on, null);

    // 2) 되돌린 뒤 재스와이프 및 같은 폴더 두 번째 스와이프 -> 중복 0건.
    const ops1Again = checkCommand(batchTasks(store, [t1], 'done', TODAY));
    await store.commitOps(ops1Again);
    const s1Again = swipeDoneSnack(store, t1, '책 10쪽 읽기', { firstOpId: ops1Again[0].opId }, { preview: true, phone: true, reward: true })!;
    assert.equal(watcher.take(footprintRefOfSnack(s1Again)!), null, 're-check after undo produces 0 duplicate footprint');
    const ops2 = checkCommand(batchTasks(store, [t2], 'done', TODAY));
    await store.commitOps(ops2);
    const s2 = swipeDoneSnack(store, t2, '책 20쪽 읽기', { firstOpId: ops2[0].opId }, { preview: true, phone: true, reward: true })!;
    assert.equal(watcher.take(footprintRefOfSnack(s2)!), null, 'second swipe in same folder produces 0 duplicate footprint');
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.equal(aloneCalls.length, 1);
    await store.flush();

    // 3) 저장 거절(HTTP 400): '저장하지 못했어요' + '저장 상태', 되돌리기 숨김.
    rejectNext = true;
    const ops3 = checkCommand(batchTasks(store, [t3], 'done', TODAY));
    await store.commitOps(ops3);
    const s3 = swipeDoneSnack(store, t3, '서평 적기', { firstOpId: ops3[0].opId }, { preview: true, phone: true, reward: true })!;
    const watch3 = startSendWatch(store, store.commandIds?.(s3.undo!), ops3[0].opId);
    await store.flush();
    const failHtml = renderToStaticMarkup(
      React.createElement(D4Snackbar, { store, view: () => {}, today: TODAY, initialShown: { ...s3, footprint: fp1, n: ++seq, watch: watch3 } }),
    );
    assert.match(failHtml, /저장하지 못했어요/);
    assert.match(failHtml, /저장 상태/);
    assert.doesNotMatch(failHtml, /되돌리기/, 'rejected swipe hides undo');
    assert.doesNotMatch(failHtml, /data-reward-footprint-line/, 'rejected swipe hides footprint line');

    // 4) 다른 기기의 원격 완료: 발자국 0건, 기록 0건.
    const remoteTask = store.getTask(tRemote)!;
    const remotePush = backend.handle(owner, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        cursor: 0,
        batchId: 'remote-batch-1',
        deviceId: 'other-device',
        epoch: 1,
        commands: [{
          cmdId: 'remote-cmd-1',
          ops: [{
            kind: 'task.set', group: 'done', id: tRemote, opId: newOpId(), at: clock + 1000, base: remoteTask.seq,
            value: { status: 'done', percent: 100, done_on: TODAY },
          }],
        }],
      },
    });
    assert.equal(remotePush.ok, true);
    await store.retrySync();
    assert.equal(store.getTask(tRemote)?.status, 'done', 'remote completion synced into store');
    t.mock.timers.tick(FOOTPRINT_ALONE_MS + 50);
    assert.equal(watcher.take(), null);
    assert.equal(aloneCalls.length, 1);
    assert.equal(readFootprintShownToday(storage, store.owner, TODAY).has(fRemote), false, 'remote completion never triggers footprint');

    // 5) TaskActions.tsx 연결 확인: phone + REWARD_V1 경로가 swipeDoneSnack을 사용한다.
    const taSrc = fs.readFileSync(path.join(__dirname, '../actions/TaskActions.tsx'), 'utf8');
    assert.match(taSrc, /const useD4=offer \|\| \(preview && !wide && REWARD_V1\)/);
    assert.match(taSrc, /swipeDoneSnack\(store,id,title,target,\{preview,phone:!wide,reward:REWARD_V1\}\)/);

    watcher.dispose();
  } finally {
    store.close();
  }
});

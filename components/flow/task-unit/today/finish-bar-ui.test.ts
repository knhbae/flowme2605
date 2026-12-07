// 끝낼 때 한 줄 v2 · 내 할 일 미니바: which checks get the bar, what it shows with the feel switch off / on, and that it stays
// out of the first load (lazy v4 chunk only).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { freshFinishClock, type FinishStorage } from '../../../../lib/flow/task-unit/compute/finish-prompt';
import type { RecordNote } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { Snack } from './preview-context';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { FinishBar, planFinishBar, finishUndoTarget } = req('./FinishBar') as typeof import('./FinishBar');

const DAY = '2026-11-30';
const task = (id: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title: '장보기', sort_key: 'M', groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'done', percent: 100, done_on: DAY, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 2, created_at: '', updated_at: '', deleted_at: null, ...over });
function makeStore(tasks: TuTask[], over: Partial<TuStore> = {}, notes: RecordNote[] = [], last: { ids: string[]; firstOpId?: string } | null = { ids: ['t1'], firstOpId: 'op-check' }): TuStore {
  return { owner: 'owner-1', deviceId: 'device-1', readOnly: false, durable: true, getTask: (id: string) => tasks.find(t => t.id === id),
    getTasks: () => tasks, getDayRecords: () => [], getRecordNotes: () => notes, peekUndo: () => last, subscribe: () => () => {}, ...over } as unknown as TuStore;
}
const memStorage = (): FinishStorage => { const m = new Map<string, string>(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); } }; };
const finishSnack = (over: Partial<Snack> = {}): Snack => ({ text: '“장보기”를 끝냈어요', undo: 'last', redoDone: 't1', finish: { taskId: 't1', day: DAY }, ...over });
const plan = (store: TuStore, s: Snack, storage = memStorage()) => planFinishBar(store, s, freshFinishClock(), { now: 10_000, storage });

test('a single check of a top-level task gets the bar, undone by that check\'s own command', () => {
  const p = plan(makeStore([task('t1')]), finishSnack());
  assert.deepEqual(p.target, { taskId: 't1', day: DAY, title: '장보기', undo: { firstOpId: 'op-check' }, redoDone: 't1' });
  const given = plan(makeStore([task('t1')], {}, [], null), finishSnack({ undo: { firstOpId: 'op-block' }, redoDone: undefined }));
  assert.deepEqual(given.target?.undo, { firstOpId: 'op-block' }, '시간표 블록: the target it was given');
});

test('no bar: a repeat round or 하위 할 일 (quiet), select-bar or record-sheet notices (no finish), read-only, no durable storage, unknown undo, not done', () => {
  const store = makeStore([task('t1')]);
  assert.equal(plan(store, finishSnack({ finish: { quiet: true } })).target, null);
  assert.equal(plan(store, { text: '2개 끝냈어요', undo: 'last' }).target, null);
  assert.equal(plan(makeStore([task('t1', { parent_id: 'p' })]), finishSnack()).target, null);
  assert.equal(plan(makeStore([task('t1')], { readOnly: true }), finishSnack()).target, null);
  assert.equal(plan(makeStore([task('t1')], { durable: false }), finishSnack()).target, null);
  assert.equal(plan(makeStore([task('t1', { status: 'open' })]), finishSnack()).target, null);
  assert.equal(plan(makeStore([task('t1', { deleted_at: 'x' })]), finishSnack()).target, null);
  assert.equal(plan(makeStore([task('t1')], {}, [], { ids: ['t1', 't2'], firstOpId: 'op' }), finishSnack()).target, null, 'last command was not this check alone');
  assert.equal(plan(makeStore([task('t1')], {}, [], { ids: ['t1'] }), finishSnack()).target, null);
  assert.equal(finishUndoTarget(makeStore([]), 't1', undefined), null);
});

test('setting off and the day off are read from this device; a burst gives the plain notice', () => {
  const store = makeStore([task('t1')]);
  const off = memStorage();
  off.setItem('flowme:tu-finish-ask:v1:owner-1', 'off');
  assert.equal(plan(store, finishSnack(), off).target, null);
  const dayOff = memStorage();
  dayOff.setItem('flowme:tu-finish-bar:v1:owner-1', JSON.stringify({ day: DAY, ignores: 3, off: true }));
  assert.equal(plan(store, finishSnack(), dayOff).target, null);
  const next = planFinishBar(store, finishSnack({ finish: { taskId: 't1', day: '2026-12-01' } }), freshFinishClock(), { now: 1, storage: dayOff });
  assert.ok(next.target, 'the next day asks again');
  const first = planFinishBar(store, finishSnack(), freshFinishClock(), { now: 1000, storage: memStorage() });
  const second = planFinishBar(store, finishSnack(), first.clock, { now: 2500, storage: memStorage() });
  assert.deepEqual([!!first.target, second.burst, second.target], [true, true, null]);
  const fallback = planFinishBar(store, finishSnack(), freshFinishClock(), { now: 1, storage: null, fallback: { day: DAY, ignores: 3, off: true } });
  assert.equal(fallback.target, null, 'no localStorage: the session copy still turns the day off');
});

const bar = (store: TuStore, feelWrite?: boolean, showInList?: () => void) => renderToStaticMarkup(React.createElement(FinishBar, {
  store, target: { taskId: 't1', day: DAY, title: '장보기', undo: { firstOpId: 'op-check' } }, end: () => {}, engaged: () => {}, notice: () => {},
  showInList, ...(feelWrite === undefined ? {} : { feelWrite }) }));

test('phone timetable immediately offers the note field, save and the completed list', () => {
  const html = bar(makeStore([task('t1')]), true, () => {});
  assert.ok(html.includes('끝낸 한 줄 남기기 (선택)') && html.includes('data-v4-finish-input'));
  assert.ok(html.includes('>저장</button>') && html.includes('목록에서 보기 ›'));
  assert.ok(!html.includes('data-v4-finish-pen') && html.includes('data-v4-finish-undo'));
});

test('switch off: no feel chips, only "한 줄 남기기"; 되돌리기 and ✕ are there', () => {
  const html = bar(makeStore([task('t1')]), false);
  assert.ok(html.includes('data-v4-finish-bar=""'));
  assert.ok(html.includes('<b class="title">장보기</b> 끝냈어요 · 한 줄 남길까요?'));
  assert.equal(html.includes('data-v4-finish-feel'), false);
  assert.ok(html.includes('data-v4-finish-pen="">한 줄 남기기</button>'));
  assert.ok(html.includes('data-v4-finish-undo="">되돌리기</button>') && html.includes('aria-label="닫기"'));
  assert.ok(html.includes('animation-duration:4000ms'), '4 s with the shrinking line');
});

test('switch on: 수월 · 적당 · 힘듦 then 한 줄 남기기; a line already written that day reads "한 줄 있음"', () => {
  const html = bar(makeStore([task('t1')]), true);
  assert.deepEqual([...html.matchAll(/data-v4-finish-feel="(\w+)"[^>]*>([^<]+)</g)].map(m => [m[1], m[2]]), [['easy', '수월'], ['ok', '적당'], ['hard', '힘듦']]);
  assert.ok(html.includes('끝냈어요 · 어땠어요?'));
  const noted = makeStore([task('t1')], {}, [{ target_type: 'task', target_id: 't1', day: DAY, fields: { note: '영수증 정리' }, version: 'v', device_id: 'd',
    at_ms: 1, seq: 1, created_at: '', updated_at: '', deleted_at: null }]);
  assert.ok(bar(noted, true).includes('한 줄 있음'));
  assert.ok(bar(makeStore([task('t1')], { readOnly: true }), false).includes('data-v4-finish-undo') === false, 'read-only: no 되돌리기');
});

test('first load: TuApp\'s static path never reaches the bar or its rules (lazy v4 chunk only)', () => {
  const root = path.resolve(__dirname, '../../../..');
  const seen = new Set<string>();
  const resolve = (from: string, spec: string) => {
    const base = path.resolve(path.dirname(from), spec);
    for (const c of [base, base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')])
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    return null;
  };
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm)) {
      if (/.css$/.test(m[1])) continue;
      const next = resolve(file, m[1]);
      if (next) walk(next);
    }
  };
  walk(path.join(root, 'components/flow/task-unit/TuApp.tsx'));
  const files = [...seen].map(f => path.relative(root, f).split(path.sep).join('/'));
  assert.ok(files.includes('components/flow/task-unit/line/TuLine.tsx') && files.includes('components/flow/task-unit/today/preview-context.ts'), 'walk reached the line');
  for (const lazy of ['components/flow/task-unit/today/FinishBar.tsx', 'lib/flow/task-unit/compute/finish-prompt.ts', 'components/flow/task-unit/today/D4Snackbar.tsx'])
    assert.equal(files.includes(lazy), false, lazy);
  const parts = fs.readFileSync(path.join(root, 'components/flow/task-unit/today/v4-parts.ts'), 'utf8');
  assert.match(parts, /export \{ FinishAskSetting \} from '\.\/FinishBar';/);
});

test('wiring: which checks carry `finish`, and the bar takes the notice\'s place in D4Snackbar', () => {
  const root = path.resolve(__dirname, '../../../..');
  const src = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
  // 다음 묶음 C①: a 하위 할 일's check asks too (sub-finish-ui.test.ts). B 1단계: a finish that emptied later time blocks
  // keeps its notice ('남은 시간 …은 비웠어요'), so it is quiet.
  const line = src('components/flow/task-unit/line/TuLine.tsx');
  assert.match(line, /const quiet = !!freed && !props\.parent_id;/);
  assert.match(line, /finish: quiet \? \{ quiet: true \} as const : \{ taskId: id, day \}/);
  assert.match(src('components/flow/task-unit/actions/TaskActions.tsx'), /finish:\{taskId:id,day\}/);
  assert.match(src('components/flow/task-unit/today/timetable-actions.ts'), /finish: freed \? \{ quiet: true \} : \{ taskId: task\.id, day: today \}/);
  // fix1 P1-6: a 하위 할 일's block goes through the one 하위 끝내기 (sub-finish subFinish: the bar, even with time freed).
  assert.match(src('components/flow/task-unit/today/PcTimePanel.tsx'), /finish: freed \? \{ quiet: true \} as const : \{ taskId, day: today \}/);
  assert.match(src('components/flow/task-unit/today/sub-finish-entry.ts'), /\.\.\.\(done \? \{ finish: \{ taskId: id, day: today \} \} : \{\}\)/);
  assert.match(src('components/flow/task-unit/today/OngoingSection.tsx'), /undo: 'last', finish: \{ taskId: t\.id, day: today \}/);
  assert.match(src('components/flow/task-unit/repeat/RepeatRowV4.tsx'), /finish: \{ quiet: true \} as const/);
  // Bulk finishes (고르기 막대), the record sheet's 100% and 자세히 never ask.
  for (const f of ['components/flow/task-unit/actions/SelectBarV2.tsx', 'components/flow/task-unit/today/record/RecordSlots.tsx',
    'components/flow/task-unit/today/record/RecordParts.tsx', 'components/flow/task-unit/today/TaskDetail.tsx'])
    assert.equal(/\bfinish:/.test(src(f)), false, f);
  const snackbar = src('components/flow/task-unit/today/D4Snackbar.tsx');
  assert.match(snackbar, /if \(plan\.target\) \{ setShown\(null\); setBar/);
  assert.match(snackbar, /if \(r\.announce\) present\(\{ text: FINISH_DAY_OFF_TEXT/);
  assert.match(src('components/flow/task-unit/today/TuToday.tsx'), /\{preview && !store\.readOnly && <FinishAskSetting owner=\{store\.owner\}\/>\}/);
});

test('next14c 2차 E: 다크 색 토큰(궤적·스낵바·FinishBar), "한 줄 남기기"/"한 줄을 남겼어요.", 실패 [다시 시도][✕]만(되돌리기 없음), 빈 입력 저장 불가', async () => {
  const root = path.resolve(__dirname, '../../../..');
  const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');

  // 1. Dark trajectory tokens in Reward.module.css match SPEC E
  const rwCss = read('components/flow/task-unit/reward/Reward.module.css');
  assert.ok(rwCss.includes('--traj-empty: #5e626e;'), 'dark trajectory empty track #5e626e');
  assert.ok(rwCss.includes('--traj-fill: #93b9ff;'), 'dark trajectory fill #93b9ff');
  assert.ok(rwCss.includes('--traj-dot: #b8d2ff;'), 'dark trajectory dot #b8d2ff');
  assert.ok(rwCss.includes('--traj-txt: #d7dce5;'), 'dark trajectory text #d7dce5');

  // 2. Dark toast/snackbar tokens in TuTodayV4.module.css match SPEC E
  const v4Css = read('components/flow/task-unit/today/TuTodayV4.module.css');
  const darkBlock = v4Css.slice(v4Css.indexOf('@media (prefers-color-scheme: dark)'));
  assert.ok(darkBlock.includes('--v4-toast: #2a2d32;'), 'dark snack surface #2a2d32');
  assert.ok(darkBlock.includes('--v4-toast-bd: #5e626e;'), 'dark snack border #5e626e');
  assert.ok(darkBlock.includes('--v4-on-toast: #f1f3f6;'), 'dark snack text #f1f3f6');
  assert.ok(darkBlock.includes('--v4-toast-acc: #93b9ff;'), 'dark snack primary action #93b9ff');
  assert.ok(darkBlock.includes('--v4-toast-sub: #d7dce5;'), 'dark snack secondary action #d7dce5');
  assert.ok(darkBlock.includes('--v4-toast-in-bg: #181a1f;') && darkBlock.includes('--v4-toast-in-bd: #6b707d;') && darkBlock.includes('--v4-toast-in-ph: #9da3b0;'));
  assert.ok(darkBlock.includes('--v4-toast-btn-bg: #82aaff;') && darkBlock.includes('--v4-toast-btn-ink: #0b1020;'));
  assert.ok(darkBlock.includes('--v4-toast-err-bg: #331c1e;') && darkBlock.includes('--v4-toast-err-bd: #e06c75;') && darkBlock.includes('--v4-toast-err-ink: #ffd6d9;') && darkBlock.includes('--v4-toast-err-act: #ff9da4;'));

  // 3. Empty input disables save button; non-empty enables it
  const writeEmptyHtml = renderToStaticMarkup(React.createElement(FinishBar, {
    store: makeStore([task('t1')]),
    target: { taskId: 't1', day: DAY, title: '장보기', undo: { firstOpId: 'op-check' } },
    end: () => {}, engaged: () => {}, notice: () => {},
    initialMode: 'write',
  }));
  assert.match(writeEmptyHtml, /data-v4-finish-save="" disabled="">저장<\/button>/, 'empty input disables save button');

  const notedStore = makeStore([task('t1')], {}, [{
    target_type: 'task', target_id: 't1', day: DAY, fields: { note: '마트 세일 품목까지 같이 사 옴' },
    version: 'v', device_id: 'd', at_ms: 1, seq: 1, created_at: '', updated_at: '', deleted_at: null,
  }]);
  const writeFilledHtml = renderToStaticMarkup(React.createElement(FinishBar, {
    store: notedStore,
    target: { taskId: 't1', day: DAY, title: '장보기', undo: { firstOpId: 'op-check' } },
    end: () => {}, engaged: () => {}, notice: () => {},
    initialMode: 'write',
  }));
  assert.match(writeFilledHtml, /data-v4-finish-save="">저장<\/button>/, 'non-empty input enables save button');

  // 4. Error state: "저장하지 못했어요." + ONLY [다시 시도] and [✕] (NO 되돌리기)
  const failHtml = renderToStaticMarkup(React.createElement(FinishBar, {
    store: notedStore,
    target: { taskId: 't1', day: DAY, title: '장보기', undo: { firstOpId: 'op-check' } },
    end: () => {}, engaged: () => {}, notice: () => {},
    initialMode: 'write',
    initialError: '저장하지 못했어요.',
  }));
  assert.ok(failHtml.includes('data-finish-error="true"'), 'error bar attribute');
  assert.ok(failHtml.includes('data-v4-finish-error="">저장하지 못했어요.</span>'), 'exact failure text');
  assert.ok(failHtml.includes('data-v4-finish-retry="">다시 시도</button>'), 'retry button present');
  assert.ok(failHtml.includes('data-v4-finish-close="">✕</button>'), 'close button present');
  assert.ok(!failHtml.includes('data-v4-finish-undo'), 'NO 되돌리기 in failure state');
  assert.ok(!failHtml.includes('되돌리기'), '되돌리기 text absent in failure state');
  assert.ok(failHtml.includes('마트 세일 품목까지 같이 사 옴'), 'typed draft preserved in error state');

  // 5. Interactive guard: empty input never commits; non-empty commits and emits "한 줄을 남겼어요."
  const committed: unknown[] = [];
  const notices: Snack[] = [];
  const hooks = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown } })
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  function renderTree<P>(Comp: (p: P) => React.ReactNode, props: P) {
    const prev = hooks?.H;
    if (hooks) {
      hooks.H = {
        useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
        useMemo: (fn: () => unknown) => fn(),
        useCallback: (fn: unknown) => fn,
        useRef: (init: unknown) => ({ current: init }),
        useEffect: () => {},
        useLayoutEffect: () => {},
        useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
        useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
      };
    }
    try { return Comp(props); } finally { if (hooks) hooks.H = prev; }
  }
  type El = React.ReactElement<Record<string, unknown>>;
  function findAttr(node: unknown, attr: string): El | null {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const c of node) { const h = findAttr(c, attr); if (h) return h; } return null; }
    if (!React.isValidElement<Record<string, unknown>>(node)) return null;
    const el = node;
    if (el.props?.[attr] !== undefined) return el;
    for (const v of Object.values(el.props ?? {})) {
      if (v && typeof v === 'object' && (Array.isArray(v) || '$$typeof' in v)) { const h = findAttr(v, attr); if (h) return h; }
    }
    return null;
  }

  const spyStore = makeStore([task('t1')], {
    commitOps: async (ops: readonly unknown[]) => { committed.push(...ops); },
  });
  const emptyTree = renderTree(FinishBar, {
    store: spyStore,
    target: { taskId: 't1', day: DAY, title: '장보기', undo: { firstOpId: 'op-check' } },
    end: () => {}, engaged: () => {}, notice: (s: Snack) => notices.push(s),
    initialMode: 'write',
  });
  const emptySave = findAttr(emptyTree, 'data-v4-finish-save')!;
  assert.equal(emptySave.props.disabled, true);
  (emptySave.props.onClick as () => void)();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(committed.length, 0, 'empty input does not commit');
  assert.equal(notices.length, 0, 'empty input does not emit saved notice');

  // Verify saved completion copy in FinishBar.tsx
  const fbSrc = read('components/flow/task-unit/today/FinishBar.tsx');
  assert.ok(fbSrc.includes("text: '한 줄을 남겼어요.'"), 'saved completion notice copy is "한 줄을 남겼어요."');
});

async function checkFinishNoteRetry(revisedText?: string) {
  const { submitFinishNote } = req('./FinishBar') as typeof import('./FinishBar');
  const { newTaskId } = await import('../../../../lib/flow/task-unit/model/ids');
  const { TuMemoryBackend } = await import('../../../../lib/flow/task-unit/server/memory-backend');
  const { createTuStore } = await import('../../../../lib/flow/task-unit/store/create-store');
  const { memoryDatabase } = await import('../../../../lib/flow/task-unit/store/idb');

  const owner = 'owner-r2-finish-400';
  let clock = Date.parse('2026-12-06T08:00:00Z');
  let rejectNote = true;
  const storageMap = new Map<string, string>();
  const storage = {
    getItem: (k: string) => storageMap.get(k) ?? null,
    setItem: (k: string, v: string) => { storageMap.set(k, v); },
    removeItem: (k: string) => { storageMap.delete(k); },
  };
  const backend = new TuMemoryBackend([owner], () => clock);
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    storage,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    autoSync: false,
    tabs: {},
    now: () => clock,
    online: () => true,
    transport: async req => {
      if (req.kind === 'apply' && rejectNote && req.batch.commands.some(c => c.ops.some(op => op.kind === 'note.put'))) {
        return { ok: false, reason: 'invalid' as const };
      }
      return backend.handle(owner, req);
    },
    wait: async () => {},
  });

  try {
    const tid = newTaskId();
    await store.putTask(tid, { title: '장보기', do_unit: 'day', do_date: DAY, sort_key: 'A' });
    await store.setDone(tid, true, DAY);
    await store.flush();

    // 1. 실제 note.put HTTP 400 -> rejected 판정 (닫히지 않고 원문 보관)
    const original = '마트 세일 품목까지 정리함';
    const p1 = submitFinishNote(store, {
      taskId: tid,
      day: DAY,
      text: original,
      feelWrite: true,
      timeoutMs: 1_000,
    });
    await new Promise(r => setTimeout(r, 10));
    await store.flush();
    const res1 = await p1;
    assert.equal(res1.status, 'rejected', 'HTTP 400 완료 메모는 rejected 반환(입력을 닫지 않음)');
    assert.ok(res1.status === 'rejected' && res1.opId, '거절된 opId 보관');
    assert.equal(store.getHeld().length, 1, '원문은 IndexedDB held에 보관');

    // FinishBar 오류 UI 검증: 원문 유지 + '저장하지 못했어요.' + [다시 시도] [✕], 저장 상태 버튼 없음
    const errHtml = renderToStaticMarkup(React.createElement(FinishBar, {
      store,
      target: { taskId: tid, day: DAY, title: '장보기', undo: { firstOpId: 'op-check' } },
      end: () => {},
      engaged: () => {},
      notice: () => {},
      initialMode: 'write',
      initialError: '저장하지 못했어요.',
    }));
    assert.ok(errHtml.includes('저장하지 못했어요.'));
    assert.ok(errHtml.includes('data-v4-finish-retry="">다시 시도</button>'));
    assert.ok(errHtml.includes('data-v4-finish-close="">✕</button>'));
    assert.ok(!errHtml.includes('저장 상태'), '메모 400 오류 중에는 저장 상태 버튼만 남기지 않음');

    // 2. 서버 정상화 뒤 [다시 시도] -> held 메모를 해소하고 200 확정
    rejectNote = false;
    const res2 = await submitFinishNote(store, {
      taskId: tid,
      day: DAY,
      text: revisedText ?? original,
      feelWrite: true,
      failedOp: res1.status === 'rejected' ? res1.failedOp : null,
      lastFailedOpId: res1.status === 'rejected' ? res1.opId : null,
      timeoutMs: 1_000,
    });
    assert.equal(res2.status, 'confirmed', '다시 시도 200이면 confirmed');
    const remaining = store.getHeld().map(h => ({
      note: h.ops[0].kind === 'note.put' ? h.ops[0].values.note : undefined,
      superseded: h.superseded?.includes(h.ops[0].opId),
    }));
    assert.deepEqual(remaining, revisedText ? [{ note: original, superseded: true }] : []);
    const saved = store.getRecordNotes().find(n => n.target_type === 'task' && n.target_id === tid && n.day === DAY && !n.deleted_at);
    assert.equal(saved?.fields.note, revisedText ?? original);
  } finally {
    store.close();
  }
}

test('next14c r2 #6E: 실제 완료 메모 쓰기 HTTP 400이면 입력을 닫지 않고 원문·저장하지 못했어요.·[다시 시도][✕] 유지, 다시 시도 200 시 저장·보관 해제',
  () => checkFinishNoteRetry());
test('완료 바에서 거절된 글을 고쳐 다시 보내면 다른 원문은 복사용 카드에 남는다',
  () => checkFinishNoteRetry('새로 쓴 장보기 메모'));

/**
 * Minimal stateful React 19 hook harness for interactive button-click tests without jsdom. FinishBar's effects listen on
 * `document` (Esc, a tap outside) and its notices go through `window`, so a bare listener-only `document`/`window` is put
 * in place while mounted and removed again by unmount(). Create stores BEFORE mounting (the store picks its tab channel
 * from `window` when it opens) and always unmount + close them in `finally`, or their handles keep the test process alive.
 */
function mountInteractive<P>(Comp: (p: P) => React.ReactNode, initialProps: P) {
  const g = globalThis as Record<string, unknown>;
  const hadDocument = 'document' in g, hadWindow = 'window' in g;
  const prevDocument = g.document, prevWindow = g.window;
  const target = () => ({ addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true });
  if (!prevDocument) g.document = { ...target(), activeElement: null, body: null, querySelector: () => null, documentElement: { clientWidth: 0 } };
  if (!prevWindow) g.window = { ...target(), innerWidth: 0, innerHeight: 0 };
  const restoreGlobals = () => {
    if (hadDocument) g.document = prevDocument; else delete g.document;
    if (hadWindow) g.window = prevWindow; else delete g.window;
  };
  const hooks = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown } })
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const memos: Array<{ value: unknown; deps?: readonly unknown[] }> = [];
  const effects: Array<{ fn: () => void | (() => void); deps?: readonly unknown[]; cleanup?: () => void }> = [];
  const unsubs = new Map<number, () => void>();
  let props = initialProps;
  let tree: React.ReactNode = null;
  let pendingRender = false;
  let unmounted = false;
  const sameDeps = (a?: readonly unknown[], b?: readonly unknown[]) =>
    Boolean(a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));

  function render(): React.ReactNode {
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
      tree = Comp(props);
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
      if (!unmounted) render();
    });
  }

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

  function unmount() {
    if (unmounted) return;
    unmounted = true;
    try {
      for (const eff of effects) eff?.cleanup?.();
      for (const off of unsubs.values()) off();
      unsubs.clear();
    } finally {
      restoreGlobals();
    }
  }
  try {
    render();
  } catch (e) {
    unmount();
    throw e;
  }
  return {
    get tree() { return tree; },
    rerender(next?: P) { if (next !== undefined) props = next; return unmounted ? tree : render(); },
    find(attr: string, val?: string) { return findAttr(tree, attr, val); },
    textOf,
    unmount,
  };
}

test('next14c r3 #1a: 힘듦 저장 뒤 글 400 -> FinishBar [다시 시도] 200에서 느낌(hard) 유지·보관 카드 정리·"한 줄을 남겼어요." 문구 노출', async () => {
  const { newTaskId } = await import('../../../../lib/flow/task-unit/model/ids');
  const { TuMemoryBackend } = await import('../../../../lib/flow/task-unit/server/memory-backend');
  const { createTuStore } = await import('../../../../lib/flow/task-unit/store/create-store');
  const { memoryDatabase } = await import('../../../../lib/flow/task-unit/store/idb');

  const owner = 'owner-r3-finish-feel-retry';
  let clock = Date.parse('2026-12-06T08:00:00Z');
  let rejectNoteText = false;
  const sentNotePuts: Array<{ expected: unknown; values: Record<string, unknown> }> = [];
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
      if (req.kind === 'apply') {
        for (const c of req.batch.commands) for (const op of c.ops) {
          if (op.kind === 'note.put') sentNotePuts.push({ expected: op.expected, values: { ...op.values } });
        }
      }
      if (
        req.kind === 'apply'
        && rejectNoteText
        && req.batch.commands.some(c => c.ops.some(op => op.kind === 'note.put' && Boolean(op.values.note)))
      ) {
        return { ok: false, reason: 'invalid' as const };
      }
      return backend.handle(owner, req);
    },
    wait: async () => {},
  });

  const notices: Snack[] = [];
  const ends: string[] = [];
  let unmount = () => {};
  try {
    const tid = newTaskId();
    await store.putTask(tid, { title: '장보기', do_unit: 'day', do_date: DAY, sort_key: 'A' });
    await store.setDone(tid, true, DAY);
    await store.flush();

    const mounted = mountInteractive(FinishBar, {
      store,
      target: { taskId: tid, day: DAY, title: '장보기', undo: { firstOpId: 'op-check' } },
      feelWrite: true,
      end: (how: string) => { ends.push(how); },
      engaged: () => {},
      notice: (s: Snack) => { notices.push(s); },
    });
    unmount = mounted.unmount;

    // 1. [힘듦] 버튼 클릭 -> 서버 200 확정
    const hardBtn = mounted.find('data-v4-finish-feel', 'hard');
    assert.ok(hardBtn, '힘듦 버튼 존재');
    (hardBtn.props.onClick as () => void)();
    await new Promise(r => setTimeout(r, 20));
    await store.flush();
    mounted.rerender();

    const afterFeel = store.getRecordNotes().find(n => n.target_type === 'task' && n.target_id === tid && n.day === DAY && !n.deleted_at);
    assert.equal(afterFeel?.fields.feel, 'hard', '힘듦이 먼저 서버에 저장됨');

    // 2. [한 줄 남기기] -> 원문 입력 -> HTTP 400 상태에서 [저장] 클릭
    const penBtn = mounted.find('data-v4-finish-pen');
    assert.ok(penBtn);
    (penBtn.props.onClick as () => void)();
    mounted.rerender();

    const inputEl = mounted.find('data-v4-finish-input');
    assert.ok(inputEl);
    (inputEl.props.onChange as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: '장보기 끝내고 영수증 정리' },
    });
    mounted.rerender();

    rejectNoteText = true;
    const saveBtn = mounted.find('data-v4-finish-save');
    assert.ok(saveBtn && !saveBtn.props.disabled);
    (saveBtn.props.onClick as () => void)();
    await new Promise(r => setTimeout(r, 20));
    await store.flush();
    await new Promise(r => setTimeout(r, 30));
    mounted.rerender();

    assert.equal(ends.length, 0, '400 실패 시 FinishBar는 닫히지 않음');
    assert.equal(notices.length, 0, '400 실패 시 성공 알림 없음');
    assert.ok(mounted.find('data-v4-finish-error'), '실패 문구 표시');
    assert.equal(store.getHeld().length, 1, '실패한 원래 명령이 held에 보관됨');

    // 3. 서버 정상화 뒤 [다시 시도] 버튼 클릭 -> 200 확정
    rejectNoteText = false;
    const retryBtn = mounted.find('data-v4-finish-retry');
    assert.ok(retryBtn, '[다시 시도] 버튼 존재');
    (retryBtn.props.onClick as () => void)();
    await new Promise(r => setTimeout(r, 80));
    mounted.rerender();

    assert.equal(ends.length, 1, '재시도 200 성공 후 FinishBar 닫힘');
    assert.equal(store.getHeld().length, 0, '재시도 성공 후 보관 카드 정리');
    assert.equal(notices.length, 1, '재시도 성공 문구 1회 노출');
    assert.equal(notices[0].text, '한 줄을 남겼어요.', '재시도 성공 문구 정확히 일치');

    const finalNote = store.getRecordNotes().find(n => n.target_type === 'task' && n.target_id === tid && n.day === DAY && !n.deleted_at);
    assert.equal(finalNote?.fields.feel, 'hard', '재시도 200 후에도 기존 느낌(힘듦) 유지');
    assert.equal(finalNote?.fields.note, '장보기 끝내고 영수증 정리', '재시도 200 후 원문 글 저장');

    // 다시 시도는 처음 보낸 명령 그대로: 같은 기준 버전(expected)과 같은 필드(느낌+글)
    const textPuts = sentNotePuts.filter(op => op.values.note);
    assert.equal(textPuts.length, 2, '글 쓰기 명령은 400 한 번 + 다시 시도 한 번');
    assert.equal(textPuts[1].expected, textPuts[0].expected, '다시 시도는 처음 명령의 기준 버전 그대로');
    assert.deepEqual(textPuts[1].values, textPuts[0].values, '다시 시도는 처음 명령의 모든 필드(느낌·글) 그대로');
    assert.equal(textPuts[1].values.feel, 'hard');
  } finally {
    unmount();
    store.close();
  }
});

test('next14c r3 #1b: 두 기기 충돌 — 내 글 400 보관 사이 다른 기기가 먼저 쓴 뒤 [다시 시도]하면 덮어쓰지 않고 보관 카드에 양쪽 글 다 남는다', async () => {
  const { SaveSheet } = req('./SaveSheet') as typeof import('./SaveSheet');
  const { FINISH_NOTE_CONFLICT } = req('./FinishBar') as typeof import('./FinishBar');
  const { PreviewContext } = req('./preview-context') as typeof import('./preview-context');
  const { newTaskId } = await import('../../../../lib/flow/task-unit/model/ids');
  const { finishNoteOp } = await import('../../../../lib/flow/task-unit/compute/finish-prompt');
  const { TuMemoryBackend } = await import('../../../../lib/flow/task-unit/server/memory-backend');
  const { createTuStore } = await import('../../../../lib/flow/task-unit/store/create-store');
  const { memoryDatabase } = await import('../../../../lib/flow/task-unit/store/idb');

  const owner = 'owner-r3-finish-two-device';
  let clock = Date.parse('2026-12-06T09:00:00Z');
  let rejectDeviceA = false;
  const backend = new TuMemoryBackend([owner], () => clock);
  const openVal = { exists: true as const, state: 'moved' as const, epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };

  const storeA = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    open: openVal,
    autoSync: false,
    tabs: {},
    now: () => clock,
    online: () => true,
    transport: async req => {
      if (
        req.kind === 'apply'
        && rejectDeviceA
        && req.batch.commands.some(c => c.ops.some(op => op.kind === 'note.put' && Boolean(op.values.note)))
      ) {
        return { ok: false, reason: 'invalid' as const };
      }
      return backend.handle(owner, req);
    },
    wait: async () => {},
  });
  const storeB = await createTuStore({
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

  const notices: Snack[] = [];
  let unmount = () => {};
  try {
    const tid = newTaskId();
    await storeA.putTask(tid, { title: '운동', do_unit: 'day', do_date: DAY, sort_key: 'A' });
    await storeA.setDone(tid, true, DAY);
    await storeA.flush();
    await storeB.flush();

    const mounted = mountInteractive(FinishBar, {
      store: storeA,
      target: { taskId: tid, day: DAY, title: '운동', undo: { firstOpId: 'op-check' } },
      feelWrite: true,
      end: () => {},
      engaged: () => {},
      notice: (s: Snack) => { notices.push(s); },
    });
    unmount = mounted.unmount;

    // 1. 기기 A에서 '힘듦' 저장 -> 기기 B도 동기화
    (mounted.find('data-v4-finish-feel', 'hard')!.props.onClick as () => void)();
    await new Promise(r => setTimeout(r, 20));
    await storeA.flush();
    await storeB.flush();
    mounted.rerender();

    // 2. 기기 A에서 '내 기기 글' 저장 시도 -> HTTP 400으로 보관
    (mounted.find('data-v4-finish-pen')!.props.onClick as () => void)();
    mounted.rerender();
    (mounted.find('data-v4-finish-input')!.props.onChange as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: '내 기기 글' },
    });
    mounted.rerender();

    rejectDeviceA = true;
    (mounted.find('data-v4-finish-save')!.props.onClick as () => void)();
    await new Promise(r => setTimeout(r, 20));
    await storeA.flush();
    await new Promise(r => setTimeout(r, 30));
    mounted.rerender();
    assert.equal(storeA.getHeld().length, 1);

    // 3. 그 사이 기기 B가 같은 날짜에 '다른 기기 글'을 먼저 서버에 200 저장
    clock += 1000;
    const opB = finishNoteOp(storeB.getRecordNotes(), tid, DAY, { note: '다른 기기 글' }, { feelWrite: true, at: clock })!;
    await storeB.commitOps([opB]);
    await storeB.flush();
    assert.equal(storeB.getSavedNote('task', tid, DAY).text, '다른 기기 글');

    // 4. 통신 정상화 뒤 기기 A에서 [다시 시도] 클릭 -> 원래 expected 버전 그대로 전송 -> 충돌(kept-other), 덮어쓰기 금지!
    rejectDeviceA = false;
    const retryBtn = mounted.find('data-v4-finish-retry');
    assert.ok(retryBtn);
    (retryBtn.props.onClick as () => void)();
    await new Promise(r => setTimeout(r, 80));
    mounted.rerender();

    assert.equal(notices.length, 0, '충돌 시 "한 줄을 남겼어요." 성공 알림 미노출');
    await storeB.flush();
    assert.equal(storeB.getSavedNote('task', tid, DAY).text, '다른 기기 글', '다른 기기의 글이 덮어쓰이지 않음');
    assert.equal(storeA.getSavedNote('task', tid, DAY).text, '다른 기기 글', '기기 A의 저장된 글도 다른 기기 글로 동기화됨');
    assert.equal(storeA.getHeld().length, 1, '보관 메모 카드가 사라지지 않고 남아 있음(같은 글 카드는 하나로)');
    assert.equal(storeA.getCommandReceipt(storeA.getHeld()[0].cmdId), 'kept-other', '남은 카드는 서버가 다른 기기 글을 지킨 다시 시도 명령');

    // 바에는 충돌 문구 + [저장 상태]만, 같은 명령을 또 보내는 [다시 시도]는 없음
    assert.equal(mounted.textOf(mounted.find('data-v4-finish-error')), FINISH_NOTE_CONFLICT);
    assert.ok(mounted.find('data-v4-finish-status'), '[저장 상태]로 보관 카드를 연다');
    assert.equal(mounted.find('data-v4-finish-retry'), null, '충돌 뒤에는 [다시 시도] 없음');

    // 5. [저장 상태] 시트의 보관 메모 카드에 양쪽 글('먼저 저장된 기록'과 '내 글') 모두 표시
    const sheetHtml = renderToStaticMarkup(
      React.createElement(PreviewContext.Provider, { value: true },
        React.createElement(SaveSheet, { store: storeA, open: true, setOpen: () => {} })),
    );
    assert.ok(sheetHtml.includes('먼저 저장된 기록') && sheetHtml.includes('다른 기기 글'), '먼저 저장된 다른 기기 글 표시');
    assert.ok(sheetHtml.includes('내 글') && sheetHtml.includes('내 기기 글'), '내 보관 글도 함께 표시');
  } finally {
    unmount();
    storeA.close();
    storeB.close();
  }
});

test('next14c r4: 보관 카드의 실제 [비교하고 수정] → [이 글로 덮어쓰기]는 서버의 힘듦을 지키고, 나중 저장에 밀린 카드에는 [비교하고 수정]이 없다', async () => {
  const HeldNoteRecovery = (req('./HeldNoteRecovery') as typeof import('./HeldNoteRecovery')).default;
  const { newTaskId } = await import('../../../../lib/flow/task-unit/model/ids');
  const { finishNoteOp } = await import('../../../../lib/flow/task-unit/compute/finish-prompt');
  const { TuMemoryBackend } = await import('../../../../lib/flow/task-unit/server/memory-backend');
  const { createTuStore } = await import('../../../../lib/flow/task-unit/store/create-store');
  const { memoryDatabase } = await import('../../../../lib/flow/task-unit/store/idb');

  const owner = 'owner-r4-held-card-buttons';
  const clock = Date.parse('2026-12-06T10:00:00Z');
  let rejectNoteText = false;
  const sentPuts: Array<{ expected: unknown; values: Record<string, unknown> }> = [];
  const backend = new TuMemoryBackend([owner], () => clock);
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    autoSync: false,
    tabs: {},
    now: () => clock,
    online: () => true,
    transport: async r => {
      if (r.kind === 'apply') {
        const puts = r.batch.commands.flatMap(c => c.ops).flatMap(op => op.kind === 'note.put' ? [op] : []);
        for (const op of puts) sentPuts.push({ expected: op.expected, values: { ...op.values } });
        if (rejectNoteText && puts.some(op => Boolean(op.values.note))) return { ok: false, reason: 'invalid' as const };
      }
      return backend.handle(owner, r);
    },
    wait: async () => {},
  });
  const serverFields = (id: string) => backend.inspectBackup(owner).rows.recordNotes?.find(n => n.target_id === id && n.day === DAY && !n.deleted_at)?.fields;
  type El = React.ReactElement<Record<string, unknown>>;
  const byText = (node: unknown, label: string, textOf: (n: unknown) => string): El | null => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const c of node) { const hit = byText(c, label, textOf); if (hit) return hit; } return null; }
    if (!React.isValidElement<Record<string, unknown>>(node)) return null;
    if (node.type === 'button' && textOf(node.props.children) === label) return node;
    for (const v of Object.values(node.props ?? {})) {
      if (v && typeof v === 'object') { const hit = byText(v, label, textOf); if (hit) return hit; }
    }
    return null;
  };

  let unmountOuter = () => {}, unmountInner = () => {};
  try {
    const tid = newTaskId();
    await store.putTask(tid, { title: '장보기', do_unit: 'day', do_date: DAY, sort_key: 'A' });
    await store.setDone(tid, true, DAY);
    await store.flush();
    // [힘듦] 저장(200) → 글 저장 400 → 보관 카드 1개
    await store.commitOps([finishNoteOp(store.getRecordNotes(), tid, DAY, { feel: 'hard' }, { writeNotes: true, feelWrite: true })!]);
    await store.flush();
    assert.deepEqual(serverFields(tid), { feel: 'hard' });
    rejectNoteText = true;
    await store.commitRecordCommands([[finishNoteOp(store.getRecordNotes(), tid, DAY, { note: '영수증까지 정리' }, { writeNotes: true, feelWrite: true })!]]);
    await store.flush();
    rejectNoteText = false;
    const card = store.getHeld()[0];
    assert.ok(card, '보관 카드');
    const feelVersion = store.getSavedNote('task', tid, DAY).expected;

    // 실제 카드: HeldNoteRecovery(잠금·편집 권한) 안의 비교 블록을 그대로 마운트해 버튼을 누른다.
    const outer = mountInteractive(HeldNoteRecovery, { store, command: card, text: '영수증까지 정리', copy: async () => true, oldest: false });
    unmountOuter = outer.unmount;
    const confirms: string[] = [];
    (globalThis as unknown as { window: Record<string, unknown> }).window.confirm = (q: string) => { confirms.push(q); return true; };
    const block = outer.find('access');
    assert.ok(block, '비교 블록');
    const inner = mountInteractive(block.type as (p: Record<string, unknown>) => React.ReactNode, block.props);
    unmountInner = inner.unmount;
    const compare = byText(inner.tree, '비교하고 수정', inner.textOf);
    assert.ok(compare, '[비교하고 수정]');
    (compare.props.onClick as () => void)();
    await new Promise(r => setTimeout(r, 30));
    const overwrite = byText(inner.tree, '이 글로 덮어쓰기', inner.textOf);
    assert.ok(overwrite && !overwrite.props.disabled, '[이 글로 덮어쓰기]');
    (overwrite.props.onClick as () => void)();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(confirms.length, 1, '덮어쓰기 확인 1회');
    await store.retrySync(); // 저장 상태의 [기다리는 변경 다시 보내기]

    assert.deepEqual(sentPuts.at(-1), { expected: feelVersion, values: { feel: 'hard', note: '영수증까지 정리' } }, '비교 저장은 같은 버전에 느낌과 글을 함께 보낸다');
    assert.deepEqual(serverFields(tid), { feel: 'hard', note: '영수증까지 정리' }, '서버에 힘듦과 글이 함께 남는다');
    assert.equal(store.getHeld().length, 0);
  } finally {
    unmountInner();
    unmountOuter();
    store.close();
  }

  // 나중 저장에 밀린(superseded) 다른 글 카드: 복사·버리기만 남고 [비교하고 수정]은 없다.
  const noteOp = { kind: 'note.put' as const, id: 't-old', opId: 'op-old', at: clock, target: 'task' as const, day: DAY, expected: null, values: { note: '예전에 쓴 글' } };
  const mock = makeStore([], {
    subscribeStatus: () => () => {},
    getStatus: () => ({ state: 'failed' as const, count: 1 }),
    getSavedNote: () => ({ expected: 'op-new', text: '나중에 저장한 글' }),
    heldNoteState: () => null,
  } as Partial<TuStore>);
  const render = (superseded?: string[]) => renderToStaticMarkup(React.createElement(HeldNoteRecovery, {
    store: mock, command: { cmdId: 'cmd-old', ops: [noteOp], reason: 'invalid', heldAt: clock, ...(superseded ? { superseded } : {}) },
    text: '예전에 쓴 글', copy: async () => true, oldest: false,
  }));
  assert.match(render(), /비교하고 수정/, '대조: 유효한 카드에는 [비교하고 수정]');
  const stale = render(['op-old']);
  assert.doesNotMatch(stale, /비교하고 수정/);
  assert.match(stale, /나중에 저장한 글/);
  assert.match(stale, /예전에 쓴 글/);
  assert.match(stale, /글로 복사/);
  assert.match(stale, /이 변경 버리기/);
});

test('보관 카드가 먼저 정리돼도 비교 창에 새로 쓴 글은 복사할 수 있다', async () => {
  const { SaveSheet } = req('./SaveSheet') as typeof import('./SaveSheet');
  let held: ReturnType<TuStore['getHeld']> = [{
    cmdId: 'card-a', heldAt: 1, reason: 'invalid',
    ops: [{ kind: 'note.put', id: 'task-a', opId: 'op-a', at: 1, target: 'task', day: DAY,
      expected: null, values: { note: '먼저 보낸 글' } }],
  }];
  const store = makeStore([], {
    getHeld: () => held, subscribeStatus: () => () => {},
    getStatus: () => ({ state: held.length ? 'failed' : 'saved', count: held.length }),
    getSavedNote: () => ({ text: '먼저 보낸 글', expected: 'op-a' }),
    getOccurrences: () => [], getDayMemoDrafts: () => [],
  });
  let open = true;
  const mounted = mountInteractive(SaveSheet, { store, open, setOpen: (v: boolean) => { open = v; } });
  try {
    await import('./HeldNoteRecovery');
    await new Promise<void>(done => setImmediate(done));
    const card = mounted.find('onDraftChange');
    assert.ok(card);
    (card.props.onDraftChange as (id: string, text: string) => void)('card-a', '아직 보내지 않은 다음 문장');
    mounted.rerender();
    assert.equal(mounted.find('data-tu-unsaved-note'), null);
    held = [];
    mounted.rerender();
    const recovery = mounted.find('data-tu-unsaved-note');
    assert.ok(recovery);
    assert.match(mounted.textOf(recovery), /아직 보내지 않은 다음 문장.*글로 복사/);
    const close = mounted.find('data-tu-save-sheet')!.props.onClick as () => void;
    window.confirm = () => false;
    close();
    assert.equal(open, true);
    window.confirm = () => true;
    close();
    assert.equal(open, false);
  } finally { mounted.unmount(); }
});

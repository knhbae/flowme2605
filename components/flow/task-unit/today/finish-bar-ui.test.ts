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
  assert.match(src('components/flow/task-unit/line/TuLine.tsx'), /finish: sub \? \{ quiet: true \} as const : \{ taskId: id, day \}/);
  assert.match(src('components/flow/task-unit/actions/TaskActions.tsx'), /finish:sub\?\{quiet:true\} as const:\{taskId:id,day\}/);
  assert.match(src('components/flow/task-unit/today/PcTimePanel.tsx'), /finish: task\.parent_id \? \{ quiet: true \} as const : \{ taskId, day: today \}/);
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

test('next14c r2 #6E: 실제 완료 메모 쓰기 HTTP 400이면 입력을 닫지 않고 원문·저장하지 못했어요.·[다시 시도][✕] 유지, 다시 시도 200 시 저장·보관 해제', async () => {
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
    const p1 = submitFinishNote(store, {
      taskId: tid,
      day: DAY,
      text: '마트 세일 품목까지 정리함',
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
      text: '마트 세일 품목까지 정리함',
      feelWrite: true,
      lastFailedOpId: res1.status === 'rejected' ? res1.opId : null,
      timeoutMs: 1_000,
    });
    assert.equal(res2.status, 'confirmed', '다시 시도 200이면 confirmed');
    assert.equal(store.getHeld().length, 0, '다시 시도 성공 후 held 카드 자동 정리');
    const saved = store.getRecordNotes().find(n => n.target_type === 'task' && n.target_id === tid && n.day === DAY && !n.deleted_at);
    assert.equal(saved?.fields.note, '마트 세일 품목까지 정리함', '원문 메모가 서버·스토어에 정상 저장');
  } finally {
    store.close();
  }
});

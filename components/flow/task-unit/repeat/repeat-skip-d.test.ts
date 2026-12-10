/**
 * next14c 2차 D — 이번은 안 함:
 * - 점선 원 + '–', 제목 중립 회색(취소선 없음), 보조 줄 '… · 이번은 안 함'
 * - 원 누름 = 안 함 취소 → 알림 '오늘 다시 하기로 했어요.' + [되돌리기], 취소 뒤 빈 원 누름 = 완료
 * - 보상(궤적·시트·발자국)에서 제외
 * - 용어 통일: 반복 기록 포함 '했음'→'끝낸 일', '넘김'→'이번은 안 함' (저장 값/키 변경 없음)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  collectFolderFootprintDays,
  collectNewlyCheckedTodayByFolder,
  computeTodayTrace,
  detectCheckedFolderFootprint,
} from '../../../../lib/flow/task-unit/compute/reward';
import { doneButtonText } from '../../../../lib/flow/task-unit/compute/repeat-done-text';
import { historyFixNotice, historyStateText, historyValueText } from '../../../../lib/flow/task-unit/compute/repeat-history';
import { newOpId, newRepeatId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/types';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { RepeatRowV4 } = req('./RepeatRowV4') as typeof import('./RepeatRowV4');
const { SNACK_EVENT } = req('../today/preview-context') as typeof import('../today/preview-context');
const { TodayTraceBar } = req('../reward/TodayTrace') as typeof import('../reward/TodayTrace');

const TODAY = '2026-12-06';
const CLOCK = Date.parse(TODAY + 'T09:00:00Z');

type El = React.ReactElement<Record<string, unknown>>;

function walk(node: unknown, pred: (el: El) => boolean, out: El[] = []): El[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const c of node) walk(c, pred, out);
    return out;
  }
  if (!React.isValidElement<Record<string, unknown>>(node)) return out;
  const el = node;
  if (pred(el)) out.push(el);
  for (const v of Object.values(el.props ?? {})) {
    if (v && typeof v === 'object' && (Array.isArray(v) || '$$typeof' in v)) walk(v, pred, out);
  }
  return out;
}

function renderWithHooks<P>(Comp: (p: P) => React.ReactNode, props: P): React.ReactNode {
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prev = internals?.H;
  if (internals) {
    internals.H = {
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
  try {
    return Comp(props);
  } finally {
    if (internals) internals.H = prev;
  }
}

async function makeRealStore() {
  const owner = 'repeat-skip-d-test';
  const server = new TuMemoryBackend([owner], () => CLOCK);
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: k => { storage.delete(k); },
    },
    transport: async r => server.handle(owner, r),
    wait: async () => {},
  });
  const id = newRepeatId();
  await store.commitOps([{
    kind: 'repeat.put',
    id,
    opId: newOpId(),
    at: CLOCK,
    row: {
      title: '영양제 먹기',
      folder_id: null,
      rule: { freq: 'daily' },
      start_date: '2026-12-01',
      ends: { kind: 'none' },
    },
  } as TuOp]);
  await store.commitOps([{
    kind: 'occ.put',
    id,
    opId: newOpId(),
    at: CLOCK + 1000,
    day: TODAY,
    base: 0,
    value: { status: 'skipped', percent: 0 },
  } as TuOp]);
  return { store, id };
}

// next18 FIX 2: the circle acts on a press that began on it, or a keyboard click (detail 0), as here.
const KEY_CLICK = { detail: 0, currentTarget: {}, timeStamp: 0 };

test('D 시각·CSS: 점선 원 + – 아이콘, 제목 중립 회색(취소선 없음), 보조 줄 "매일 · 이번은 안 함"', async () => {
  const { store, id } = await makeRealStore();
  try {
    const repeat = store.getRepeats().find(r => r.id === id)!;
    const occ = store.getOccurrences().find(o => o.repeat_id === id && o.day === TODAY)!;

    const html = renderToStaticMarkup(React.createElement(RepeatRowV4, {
      store,
      repeat,
      day: TODAY,
      occurrence: occ,
      today: TODAY,
    }));

    assert.ok(html.includes('data-tu-occ-status="skipped"'), 'occurrence keeps storage status=skipped');
    assert.ok(html.includes('data-v4-repeat-circle="skipped"'), 'circle reflects skipped status');
    assert.ok(html.includes('data-v4-skip-mark=""') && html.includes('stroke-dasharray="3 2.5"') && html.includes('<line'), 'dashed circle + dash SVG rendered');
    assert.ok(html.includes('data-v4-repeat-skip-meta="">매일 · 이번은 안 함</p>'), 'auxiliary meta line shows rule · 이번은 안 함');
    assert.ok(html.includes('aria-label="영양제 먹기 이번은 안 함 · 누르면 취소"'));

    // CSS invariant: skipped title has NO line-through and uses neutral grey variable (--skip-txt)
    const editCss = fs.readFileSync(path.join(__dirname, 'RepeatEdit.module.css'), 'utf8');
    const skippedRule = editCss.slice(
      editCss.indexOf('.occ[data-tu-occ-status="skipped"] .titleInput'),
      editCss.indexOf('}', editCss.indexOf('.occ[data-tu-occ-status="skipped"] .titleInput')) + 1,
    );
    assert.match(skippedRule, /text-decoration:\s*none/, 'skipped title has no line-through');
    assert.match(skippedRule, /color:\s*var\(--skip-txt\)/, 'skipped title uses neutral grey');
    assert.ok(editCss.includes('--skip-ring: #767b87') && editCss.includes('--skip-txt: #707580'), 'light skip palette');
    assert.ok(editCss.includes('--skip-ring: #8b919f') && editCss.includes('--skip-txt: #8d93a0'), 'dark skip palette');

    const legacyCss = fs.readFileSync(path.join(__dirname, 'Repeat.module.css'), 'utf8');
    const legacySkipped = legacyCss.slice(
      legacyCss.indexOf('.occ[data-tu-occ-status=skipped] .title'),
      legacyCss.indexOf('}', legacyCss.indexOf('.occ[data-tu-occ-status=skipped] .title')) + 1,
    );
    assert.doesNotMatch(legacySkipped, /line-through/, 'legacy repeat row also has no line-through on skipped');
  } finally {
    store.close();
  }
});

test('D 동작: 점선 원 누름 = 안 함 취소("오늘 다시 하기로 했어요." + 되돌리기), 취소 뒤 빈 원 누름 = 완료', async () => {
  const { store, id } = await makeRealStore();
  const g = globalThis as { window?: unknown };
  const hadWindow = 'window' in g;
  const oldWindow = g.window;
  const target = new EventTarget();
  const snacks: Array<{ text: string; undo?: { firstOpId: string } }> = [];
  target.addEventListener(SNACK_EVENT, e => snacks.push((e as CustomEvent).detail));
  g.window = target;
  try {
    const repeat = () => store.getRepeats().find(r => r.id === id)!;
    const occ = () => store.getOccurrences().find(o => o.repeat_id === id && o.day === TODAY);

    // 1. Click dashed skip circle -> cancels skip (status becomes 'open') and emits snackbar + undo
    const tree1 = renderWithHooks(
      RepeatRowV4,
      { store, repeat: repeat(), day: TODAY, occurrence: occ(), today: TODAY },
    );
    const circle1 = walk(tree1, el => el.props?.['data-v4-repeat-circle'] === 'skipped')[0];
    assert.ok(circle1, 'skipped circle button rendered');
    (circle1.props.onClick as (e: unknown) => void)(KEY_CLICK);
    await new Promise(r => setTimeout(r, 20));

    assert.equal(occ()?.status, 'open', 'clicking dashed circle cancels skip to open (not done)');
    assert.equal(snacks.length, 1);
    assert.equal(snacks[0].text, '오늘 다시 하기로 했어요.');
    assert.ok(snacks[0].undo?.firstOpId, 'undo token provided for [되돌리기]');

    // Verify [되돌리기] restores skipped
    await store.undo(snacks[0].undo!);
    assert.equal(occ()?.status, 'skipped', '되돌리기 puts occurrence back to skipped');

    // Cancel skip again, then click the now-open circle -> marks done
    const tree2 = renderWithHooks(
      RepeatRowV4,
      { store, repeat: repeat(), day: TODAY, occurrence: occ(), today: TODAY },
    );
    const circle2 = walk(tree2, el => el.props?.['data-v4-repeat-circle'] === 'skipped')[0];
    (circle2.props.onClick as (e: unknown) => void)(KEY_CLICK);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(occ()?.status, 'open');

    const tree3 = renderWithHooks(
      RepeatRowV4,
      { store, repeat: repeat(), day: TODAY, occurrence: occ(), today: TODAY },
    );
    const openCircle = walk(tree3, el => el.props?.['data-v4-repeat-circle'] === 'open')[0];
    assert.ok(openCircle, 'open circle button rendered after cancelling skip');
    (openCircle.props.onClick as (e: unknown) => void)(KEY_CLICK);
    await new Promise(r => setTimeout(r, 20));

    assert.equal(occ()?.status, 'done', 'clicking open circle after cancel completes the repeat');
  } finally {
    if (hadWindow) g.window = oldWindow; else delete g.window;
    store.close();
  }
});

test('D 보상 제외: skipped 반복은 궤적·오늘 끝낸 것 시트·발자국 알림 어디에도 세지 않는다', () => {
  const folder: TuFolder = {
    id: 'f-health',
    parent_id: null,
    title: '건강',
    sort_key: 'a',
    groups: {},
    ext: {},
    delete_batch: null,
    color: 'green',
    icon: 'folder',
    end_date: null,
    pinned: false,
    closed_on: null,
    source: null,
    seq: 1,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    deleted_at: null,
  };
  const repeat: TuRepeat = {
    id: 'rep-1',
    folder_id: 'f-health',
    title: '영양제 먹기',
    memo: null,
    time: null,
    checklist: [],
    rule: { freq: 'daily' },
    start_date: '2026-12-01',
    ends: { kind: 'none' },
    notify_off: false,
    stopped_on: null,
    prev_repeat_id: null,
    ext: {},
    delete_batch: null,
    origin: null,
    own_values: {},
    groups: {},
    seq: 1,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    deleted_at: null,
  };
  const skippedOcc: TuOccurrence = {
    repeat_id: 'rep-1',
    day: TODAY,
    status: 'skipped',
    percent: 0,
    time: null,
    done_on: null,
    title_snapshot: '영양제 먹기',
    done_item_ids: [],
    detached_task_id: null,
    memo: null,
    ext: {},
    at_ms: CLOCK,
    device_id: 'd1',
    seq: 5,
    created_at: TODAY + 'T09:00:00Z',
    updated_at: TODAY + 'T09:00:00Z',
    deleted_at: null,
  };

  // 1. Today trace & completion sheet
  const trace = computeTodayTrace({
    tasks: [],
    repeats: [repeat],
    occurrences: [skippedOcc],
    today: TODAY,
    hour: 18, // CLOCK is 18:00 in Seoul.
  });
  assert.equal(trace.count, 0, 'skipped occurrence is excluded from TodayTrace count');
  assert.equal(trace.items.length, 0, 'skipped occurrence is excluded from TodayDoneSheet items');
  assert.equal(trace.kind, 'empty');

  const barHtml = renderToStaticMarkup(React.createElement(TodayTraceBar, {
    owner: 'repeat-skip-d',
    tasks: [],
    repeats: [repeat],
    occurrences: [skippedOcc],
    today: TODAY,
    hour: 18,
  }));
  assert.ok(!barHtml.includes('오늘 1개 끝냈어요'), 'trace bar does not count skipped repeat');
  assert.ok(!barHtml.includes('영양제 먹기'), 'skipped repeat is not listed in trace');

  // 2. Folder footprint days & footprint toast detection
  const before = collectFolderFootprintDays({ tasks: [], repeats: [repeat], occurrences: [], folders: [folder] });
  const after = collectFolderFootprintDays({ tasks: [], repeats: [repeat], occurrences: [skippedOcc], folders: [folder] });
  assert.equal(after.size, 0, 'skipped occurrence creates no footprint day');

  const checkedByFolder = collectNewlyCheckedTodayByFolder({
    prevTasks: [],
    nextTasks: [],
    prevRepeats: [repeat],
    nextRepeats: [repeat],
    prevOccurrences: [],
    nextOccurrences: [skippedOcc],
    folders: [folder],
    today: TODAY,
  });
  assert.equal(checkedByFolder.size, 0, 'skipping does not trigger newly-checked folder');

  const detected = detectCheckedFolderFootprint({
    before,
    after,
    checkedByFolder,
    folders: [folder],
    today: TODAY,
    shownToday: new Set(),
  });
  assert.equal(detected, null, 'skipping emits no footprint toast');
});

test('D 용어 통일: 화면 표시 문구는 끝낸 일·이번은 안 함, 저장 키/상태 값은 그대로', () => {
  assert.equal(doneButtonText({ target: 3, unit: '회' }), '끝낸 일 3회');
  assert.equal(doneButtonText(null), '끝낸 일');
  assert.equal(historyValueText({ mark: 'full', amount: null }, null), '끝낸 일');
  assert.equal(historyValueText({ mark: 'skip', amount: null }, null), '이번은 안 함');
  assert.equal(historyStateText({ mark: 'full', amount: null }, null), '끝낸 일');
  assert.equal(historyStateText({ mark: 'skip', amount: null }, null), '이번은 안 함');
  assert.equal(historyFixNotice('2026-12-01', { kind: 'done' }, null), '12/1을 끝낸 일로 바꿨어요');
  assert.equal(historyFixNotice('2026-12-01', { kind: 'skip' }, null), '12/1을 이번은 안 함으로 바꿨어요');
});

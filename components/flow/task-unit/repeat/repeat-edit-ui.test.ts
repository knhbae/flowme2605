import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder } from '../../../../lib/flow/task-unit/model/types';

// Node's static React renderer has no CSS module loader.
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { RepeatRowV4 } = req('./RepeatRowV4') as typeof import('./RepeatRowV4');
const { RepeatDetail } = req('./RepeatDetail') as typeof import('./RepeatDetail');
const { RepeatOccurrenceRow } = req('./RepeatList') as typeof import('./RepeatList');

const TODAY = '2026-11-26';

const mkRepeat = (over: Partial<TuRepeat> = {}): TuRepeat => ({
  id: 'repeat-00000000-0000-4000-8000-000000000001',
  title: '운동 30분',
  memo: '비 오면 실내 자전거.',
  folder_id: 'folder-00000000-0000-4000-8000-000000000001',
  time: '19:00',
  checklist: [
    { id: 'task-00000000-0000-4000-8000-000000000011', title: '스트레칭 5분' },
    { id: 'task-00000000-0000-4000-8000-000000000012', title: '기록 남기기' },
  ],
  rule: { freq: 'weekly', weekdays: [2, 4] },
  start_date: '2026-11-01',
  ends: { kind: 'none' },
  notify_off: false,
  stopped_on: null,
  prev_repeat_id: null,
  seq: 3,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
  deleted_at: null,
  delete_batch: null,
  origin: null,
  ext: {},
  groups: {},
  ...over,
});

const mkOcc = (repeat: TuRepeat, over: Partial<TuOccurrence> = {}): TuOccurrence => ({
  repeat_id: repeat.id,
  day: TODAY,
  status: 'open',
  percent: 0,
  time: repeat.time,
  done_on: null,
  title_snapshot: repeat.title,
  done_item_ids: [],
  detached_task_id: null,
  memo: repeat.memo,
  ext: {},
  at_ms: Date.parse(TODAY + 'T09:00:00Z'),
  device_id: 'device-1',
  seq: 4,
  created_at: TODAY + 'T09:00:00Z',
  updated_at: TODAY + 'T09:00:00Z',
  deleted_at: null,
  ...over,
});

const mkFolder = (id: string, title: string): TuFolder => ({
  id,
  parent_id: null,
  title,
  sort_key: 'J',
  color: null,
  icon: null,
  end_date: null,
  pinned: false,
  closed_on: null,
  source: null,
  seq: 1,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
  deleted_at: null,
  delete_batch: null,
  ext: {},
  groups: {},
});

function makeStore(repeats: TuRepeat[], occurrences: TuOccurrence[] = [], folders: TuFolder[] = []): TuStore {
  return {
    deviceId: 'device-1',
    readOnly: false,
    getFolders: () => folders,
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
  } as unknown as TuStore;
}

test('RepeatRowV4: 인라인 제목·메모 편집, 이번만 태그 표시/숨김, 편집 도구(LineBoard)', () => {
  const repeat = mkRepeat({ title: '물 1.5리터 마시기', time: '19:00', memo: null, checklist: [], rule: { freq: 'daily' } });
  const untouchedStore = makeStore([repeat]);

  // 1. Untouched occurrence: inline textarea, "반복" badge, NO "이번만" tag
  const plainHtml = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: untouchedStore,
    repeat,
    day: TODAY,
    today: TODAY,
  }));
  assert.ok(plainHtml.includes('data-v4-repeat-title=""'), 'inline editable textarea');
  assert.ok(plainHtml.includes('>물 1.5리터 마시기</textarea>'));
  assert.ok(plainHtml.includes('data-v4-repeat-badge=""'));
  assert.ok(plainHtml.includes('>반복</span>'));
  assert.ok(!plainHtml.includes('data-v4-once-tag=""'), 'no 이번만 tag when untouched');

  // 2. Occurrence with this-only title & memo: shows "이번만" tag next to "반복" and inline memo textarea
  const editedOcc = mkOcc(repeat, { title_snapshot: '물 2리터 마시기', memo: '오늘은 회의가 많음' });
  const editedStore = makeStore([repeat], [editedOcc]);
  const editedHtml = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: editedStore,
    repeat,
    day: TODAY,
    occurrence: editedOcc,
    today: TODAY,
  }));
  assert.ok(editedHtml.includes('data-v4-repeat-badge="">반복</span><span data-v4-once-tag="">이번만</span>'), '이번만 tag right next to 반복');
  assert.ok(editedHtml.includes('data-v4-repeat-memo=""'));
  assert.ok(editedHtml.includes('>오늘은 회의가 많음</textarea>'));

  // 3. Inline editing board shows 날짜 · 시간 · 메모 · 반복 자세히 · 완료
  const editingHtml = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: untouchedStore,
    repeat,
    day: TODAY,
    today: TODAY,
    initialEditing: true,
  }));
  assert.ok(editingHtml.includes('data-tu-line-board=""'));
  for (const label of ['날짜', '오늘', '시간', '19:00', '메모', '반복', '자세히', '완료']) {
    assert.ok(editingHtml.includes(label), 'editing board includes ' + label);
  }
});

test('RepeatRowV4 회차 메뉴 순서·조건부 앞으로 모두에 적용 및 확인 창 문구(시안 ②·미니카드 1)', () => {
  const repeat = mkRepeat({ title: '물 1리터 마시기', time: null, memo: null, checklist: [], rule: { freq: 'daily' } });

  // Without this-only changes: no 앞으로 모두에 적용, no 제목 고치기 / 시간 바꾸기
  const plainMenu = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: makeStore([repeat]),
    repeat,
    day: TODAY,
    today: TODAY,
    initialModal: 'menu',
  }));
  assert.ok(!plainMenu.includes('앞으로 모두에 적용'));
  assert.ok(!plainMenu.includes('제목 고치기'));
  assert.ok(!plainMenu.includes('시간 바꾸기'));

  // With this-only changes: exact order from mockup ②
  const occ = mkOcc(repeat, { title_snapshot: '물 1.5리터 마시기', memo: '오늘은 회의가 많음' });
  const editedStore = makeStore([repeat], [occ]);
  const editedMenu = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: editedStore,
    repeat,
    day: TODAY,
    occurrence: occ,
    today: TODAY,
    initialModal: 'menu',
  }));
  assert.ok(editedMenu.includes('물 1.5리터 마시기 · 매일'));
  const order = [
    '이번은 안 함',
    '옮기기',
    '이번만 · 일반 할 일로 떼어 냄',
    '앞으로 모두에 적용',
    '이번만 바꾼 것: 제목 · 메모',
    '반복 자세히',
    '진행률',
    '반복 그만두기',
    '반복 지우기',
  ].map(s => editedMenu.indexOf(s));
  assert.ok(order.every(i => i >= 0), editedMenu);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'exact menu order');

  // Promote confirm dialog (mockup mini card 1): memo checkbox unchecked by default
  const confirmHtml = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: editedStore,
    repeat,
    day: TODAY,
    occurrence: occ,
    today: TODAY,
    initialModal: 'promote',
  }));
  assert.ok(confirmHtml.includes('제목 &quot;물 1.5리터 마시기&quot;를 11/26부터 앞으로 모두에 적용할까요?'));
  assert.ok(confirmHtml.includes('메모 &quot;오늘은 회의가 많음&quot;도 함께'));
  assert.ok(confirmHtml.includes('<input type="checkbox"/>'), 'memo checkbox defaults to unchecked');
  assert.ok(confirmHtml.includes('>취소</button>') && confirmHtml.includes('>적용</button>'));
});

test('RepeatDetail(반복 자세히): 일반 자세히 통일 컴포넌트·칸 순서 + 이번 회차 라벨 + 상단 적용 안내', () => {
  const folder = mkFolder('folder-00000000-0000-4000-8000-000000000001', '건강');
  const repeat = mkRepeat();
  const store = makeStore([repeat], [], [folder]);

  const html = renderToStaticMarkup(React.createElement(RepeatDetail, {
    store,
    repeatId: repeat.id,
    day: TODAY,
    today: TODAY,
    backLabel: '오늘',
    close: () => {},
  }));
  assert.ok(html.includes('aria-label="반복 자세히"'));
  assert.ok(html.includes('data-v4-detail-page=""'), 'uses same TaskDetail container');
  assert.ok(html.includes('data-v4-repeat-detail=""'));
  assert.ok(!html.includes('role="dialog"'), 'rendered in shared TaskDetail shell, not a separate dialog');
  assert.ok(html.includes('‹ 오늘'), 'phone container keeps same back button as TaskDetail');
  assert.ok(html.includes('제목·목표·언제·어디·메모는 이 회차(11월 26일 목)부터 앞으로 모두에 적용돼요'));

  const paneHtml = renderToStaticMarkup(React.createElement(RepeatDetail, {
    store,
    repeatId: repeat.id,
    day: TODAY,
    today: TODAY,
    backLabel: '오늘',
    pane: true,
    close: () => {},
  }));
  assert.ok(paneHtml.includes('data-v4-detail-page=""'));
  assert.ok(!paneHtml.includes('‹ 오늘'), 'PC/tablet right-pane omits back button just like TaskDetail');
  assert.ok(paneHtml.includes('제목·목표·언제·어디·메모는 이 회차(11월 26일 목)부터 앞으로 모두에 적용돼요'));

  // Default Step B (REPEAT_EXTRAS_WRITE=true): editable extra rows & chips, no unsupported note
  const fieldOrderEnabled = [
    '>체크<',
    '이번 회차',
    '>오늘 진행 기록<',
    '>제목<',
    'value="운동 30분"',
    '>목표 / 기록 종류<',
    '>날짜·시간<',
    '11월 26일 19:00',
    '>반복 규칙<',
    '매주 화·목',
    '>끝<',
    '없음',
    '>폴더<',
    '건강',
    'data-v4-extra="장소"',
    '>장소<',
    '>하위 할 일<',
    '스트레칭 5분',
    '기록 남기기',
    '+ 하위 할 일',
    '>메모<',
    '회차마다 보여요',
    '비 오면 실내 자전거.',
    '>알림<',
    '켜짐',
    '+ 비용',
    '+ 준비물',
    '+ 걸리는 시간',
    '반복 그만두기',
    '반복 지우기',
  ].map(s => html.indexOf(s));
  assert.ok(!html.includes('아직 지원하지 않아요'), 'unsupported note removed when REPEAT_EXTRAS_WRITE=true');
  assert.ok(!html.includes('data-v4-unsupported='), 'no unsupported rows when REPEAT_EXTRAS_WRITE=true');
  assert.ok(fieldOrderEnabled.every(i => i >= 0), html);
  assert.deepEqual([...fieldOrderEnabled].sort((a, b) => a - b), fieldOrderEnabled, 'enabled field order matches spec when REPEAT_EXTRAS_WRITE=true');

  // Step A fallback (repeatExtrasWrite=false): disabled extra rows + single unsupported note, chips hidden
  const disabledHtml = renderToStaticMarkup(React.createElement(RepeatDetail, {
    store,
    repeatId: repeat.id,
    day: TODAY,
    today: TODAY,
    backLabel: '오늘',
    close: () => {},
    repeatExtrasWrite: false,
  }));
  const fieldOrderDisabled = [
    '>체크<',
    '이번 회차',
    '>오늘 진행 기록<',
    '>제목<',
    'value="운동 30분"',
    '>목표 / 기록 종류<',
    '>날짜·시간<',
    '11월 26일 19:00',
    '>반복 규칙<',
    '매주 화·목',
    '>끝<',
    '없음',
    '>폴더<',
    '건강',
    'data-v4-unsupported="place"',
    '>장소<',
    '>하위 할 일<',
    '스트레칭 5분',
    '기록 남기기',
    '+ 하위 할 일',
    '>메모<',
    '회차마다 보여요',
    '비 오면 실내 자전거.',
    '>알림<',
    '켜짐',
    'data-v4-unsupported="cost"',
    '>비용<',
    'data-v4-unsupported="supplies"',
    '>준비물<',
    'data-v4-unsupported="duration"',
    '>걸리는 시간<',
    '반복 할 일은 아직 지원하지 않아요',
    '반복 그만두기',
    '반복 지우기',
  ].map(s => disabledHtml.indexOf(s));
  assert.ok(!disabledHtml.includes('+ 비용') && !disabledHtml.includes('+ 준비물') && !disabledHtml.includes('+ 걸리는 시간'), 'chips hidden when write gate is false');
  assert.ok(fieldOrderDisabled.every(i => i >= 0), disabledHtml);
  assert.deepEqual([...fieldOrderDisabled].sort((a, b) => a - b), fieldOrderDisabled, 'disabled field order matches spec when write gate is false');
});

test('비미리보기(non-preview) 계정: 기존 RepeatOccurrenceRow 유지, 기존 제목/시간/범위 다이얼로그 및 지연 로딩 게이트 검증', () => {
  const repeat = mkRepeat({ title: '운동 30분', time: '19:00' });
  const editedOcc = mkOcc(repeat, { title_snapshot: '운동 40분' });
  const store = makeStore([repeat], [editedOcc]);

  // Default PreviewContext is false -> renders legacy row (button title, no inline textarea, no 이번만 tag)
  const legacyHtml = renderToStaticMarkup(React.createElement(RepeatOccurrenceRow, {
    store,
    repeat,
    day: TODAY,
    occurrence: editedOcc,
    today: TODAY,
  }));
  assert.ok(!legacyHtml.includes('data-v4-repeat-row=""'), 'non-preview does not render RepeatRowV4');
  assert.ok(!legacyHtml.includes('<textarea'), 'non-preview keeps button title instead of inline textarea');
  assert.ok(!legacyHtml.includes('data-v4-once-tag=""'), 'non-preview shows no 이번만 tag');
  assert.ok(legacyHtml.includes('>운동 40분</button>'), 'non-preview title button opens old dialog');
  assert.ok(legacyHtml.includes('>19:00</button>'), 'non-preview time button opens old dialog');

  // Verify RepeatList.tsx keeps old dialogs for non-preview and lazy-loads RepeatRowV4 via v4Part
  const repeatListSrc = fs.readFileSync(path.join(__dirname, 'RepeatList.tsx'), 'utf8');
  assert.ok(repeatListSrc.includes("const RepeatRowV4 = v4Part('RepeatRowV4')"), 'RepeatRowV4 loaded lazily via v4Part');
  assert.ok(repeatListSrc.includes("['title','제목 고치기']"), 'non-preview menu keeps 제목 고치기');
  assert.ok(repeatListSrc.includes("['time','시간 바꾸기']"), 'non-preview menu keeps 시간 바꾸기');
  assert.ok(repeatListSrc.includes('title="반복 할 일 고치기"'), 'non-preview keeps old scope dialog');
  assert.ok(repeatListSrc.includes('>이번만</button>') && repeatListSrc.includes('>이번부터 앞으로 모두</button>'));

  // Verify TuToday.tsx & v4-parts.ts lazy gating and unified detail container
  const tuTodaySrc = fs.readFileSync(path.join(__dirname, '../today/TuToday.tsx'), 'utf8');
  assert.ok(tuTodaySrc.includes("RepeatDetail = v4Part('RepeatDetail')"), 'RepeatDetail loaded lazily via v4Part');
  assert.ok(tuTodaySrc.includes("RepeatDetailHost = v4Part('RepeatDetailHost')"), 'RepeatDetailHost loaded lazily via v4Part');
  assert.ok(tuTodaySrc.includes('{preview && <RepeatDetailHost store={store} today={today}/>}'), 'RepeatDetailHost is preview-only');
  assert.ok(tuTodaySrc.includes('<RepeatDetail key={repeatDetail.repeatId+\'|\'+repeatDetail.day}'), 'RepeatDetail mounts in same phone/PC detail slots as TaskDetail');
  const v4PartsSrc = fs.readFileSync(path.join(__dirname, '../today/v4-parts.ts'), 'utf8');
  assert.ok(v4PartsSrc.includes("export { RepeatRowV4 } from '../repeat/RepeatRowV4'"));
  assert.ok(v4PartsSrc.includes("export { RepeatDetail, RepeatDetailHost } from '../repeat/RepeatDetail'"));

  // Verify scroll-height stability: fixed snackbar and fixed-height nowrap inline badges
  const repeatCss = fs.readFileSync(path.join(__dirname, 'RepeatEdit.module.css'), 'utf8');
  const badgesRule = repeatCss.slice(repeatCss.indexOf('.badges {'), repeatCss.indexOf('}', repeatCss.indexOf('.badges {')) + 1);
  assert.match(badgesRule, /flex-wrap:\s*nowrap/);
  const onceRule = repeatCss.slice(repeatCss.indexOf('.onceBadge {'), repeatCss.indexOf('}', repeatCss.indexOf('.onceBadge {')) + 1);
  assert.match(onceRule, /height:\s*22px/);
  const d4Css = fs.readFileSync(path.join(__dirname, '../today/TodayD4.module.css'), 'utf8');
  const snackRule = d4Css.slice(d4Css.indexOf('.snack {'), d4Css.indexOf('}', d4Css.indexOf('.snack {')) + 1);
  assert.match(snackRule, /position:\s*fixed/);
});

test('오늘 기록(1/3)이 있는 반복을 이번 회차부터 고친 뒤 +1하면 화면과 occ.put 대상이 같고 1/3 → 2/3으로 보인다', async () => {
  const { newOpId, newRepeatId } = req('../../../../lib/flow/task-unit/model/ids') as typeof import('../../../../lib/flow/task-unit/model/ids');
  const { isTuOp } = req('../../../../lib/flow/task-unit/model/wire') as typeof import('../../../../lib/flow/task-unit/model/wire');
  const { getDraft, occurrenceOf, remainingEnd } = req('../../../../lib/flow/task-unit/repeat/commands') as typeof import('../../../../lib/flow/task-unit/repeat/commands');
  const { buildRepeatSplitOp } = req('../../../../lib/flow/task-unit/repeat/edit-model') as typeof import('../../../../lib/flow/task-unit/repeat/edit-model');
  const { projectRepeats } = req('../../../../lib/flow/task-unit/repeat/projection') as typeof import('../../../../lib/flow/task-unit/repeat/projection');
  const { TuMemoryBackend } = req('../../../../lib/flow/task-unit/server/memory-backend') as typeof import('../../../../lib/flow/task-unit/server/memory-backend');
  const { createTuStore } = req('../../../../lib/flow/task-unit/store/create-store') as typeof import('../../../../lib/flow/task-unit/store/create-store');
  const { memoryDatabase } = req('../../../../lib/flow/task-unit/store/idb') as typeof import('../../../../lib/flow/task-unit/store/idb');
  const { occurrenceRecordOp, occurrenceView } = req('../today/record/record-model') as typeof import('../today/record/record-model');

  // Inspect the exact props RepeatRowV4 passes to OccurrenceRecord without triggering lazy suspension.
  const hookInternals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!;
  function renderElementTree<P extends object>(Comp: (props: P) => React.ReactNode, props: P): React.ReactNode {
    const prev = hookInternals.H;
    hookInternals.H = {
      useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
      useReducer: (_r: unknown, init: unknown) => [init, () => {}],
      useRef: (init: unknown) => ({ current: init }),
      useEffect: () => {},
      useLayoutEffect: () => {},
      useMemo: (fn: () => unknown) => fn(),
      useCallback: (fn: unknown) => fn,
      useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
      useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
    };
    try {
      return Comp(props);
    } finally {
      hookInternals.H = prev;
    }
  }
  function findOccRecordProps(node: React.ReactNode): { repeat: TuRepeat; day: string; occurrence?: TuOccurrence; unit: 'day' | 'week' | 'month' } | null {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const child of node) {
        const hit = findOccRecordProps(child);
        if (hit) return hit;
      }
      return null;
    }
    const el = node as React.ReactElement<Record<string, unknown>>;
    if (el.props && el.props.part === 'ring' && 'repeat' in el.props && 'day' in el.props) {
      return el.props as unknown as { repeat: TuRepeat; day: string; occurrence?: TuOccurrence; unit: 'day' | 'week' | 'month' };
    }
    if (el.props && 'children' in el.props) return findOccRecordProps(el.props.children as React.ReactNode);
    return null;
  }

  const FRI = '2026-11-27';
  const MON = '2026-11-30';
  let now = Date.parse(FRI + 'T01:57:00Z');
  const owner = 'repeat-split-sameday-test';
  const backend = new TuMemoryBackend([owner], () => now);
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => now,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: k => { storage.delete(k); },
    },
    transport: async r => backend.handle(owner, r),
    wait: async () => {},
  });

  try {
    // 1. Repeat A (평일, 목표 3회) created, +1 recorded on FRI -> amount 1, open.
    const idA = newRepeatId();
    await store.commitOps([{
      kind: 'repeat.put',
      id: idA,
      opId: newOpId(),
      at: now,
      row: {
        title: '스트레칭',
        rule: { freq: 'weekdays' },
        start_date: '2026-11-23',
        ends: { kind: 'none' },
        goal: { target: 3, unit: '회' },
      },
    }]);
    await store.flush();
    const repA = store.getRepeats().find(r => r.id === idA)!;

    const firstPlus = occurrenceRecordOp(repA, undefined, FRI, occurrenceView(repA, undefined, 'day'), { kind: 'add', add: 1 }, FRI)!;
    await store.commitOps([firstPlus]);
    await store.flush();
    const occA1 = occurrenceOf(store, idA, FRI)!;
    assert.equal(occA1.amount, 1);
    assert.equal(occA1.status, 'open');

    // 2. User edits A '이번 회차부터 앞으로' (repeat.split -> B).
    now += 8 * 60_000;
    const liveA = store.getRepeats().find(r => r.id === idA)!;
    const splitOp = buildRepeatSplitOp(liveA, FRI, {
      ...getDraft(liveA),
      title: '스트레칭 수정',
      goal: { target: 5, unit: '회' },
      start_date: FRI,
      ends: remainingEnd(liveA, FRI),
    }, liveA.seq);
    await store.commitOps([splitOp]);
    await store.flush();
    const repB = store.getRepeats().find(r => r.id === splitOp.newId)!;
    assert.equal(repB.prev_repeat_id, idA);

    // 3. Today's projected row owns A (1/3), and RepeatRowV4 displays 1/3 AND binds OccurrenceRecord to A (NOT B).
    const todayRows1 = projectRepeats(store.getRepeats(), store.getOccurrences(), FRI, FRI, FRI);
    assert.equal(todayRows1.length, 1);
    assert.equal(todayRows1[0].repeat.id, idA);
    assert.equal(todayRows1[0].occurrence?.amount, 1);

    const htmlBefore = renderToStaticMarkup(React.createElement(RepeatRowV4, {
      store,
      repeat: todayRows1[0].repeat,
      day: FRI,
      occurrence: todayRows1[0].occurrence,
      today: FRI,
      projected: todayRows1[0],
    }));
    assert.ok(htmlBefore.includes('1/3회'), 'screen shows 1/3회 from owning repeat A');
    assert.ok(!htmlBefore.includes('1/5회'), 'screen does not mix B goal with A occurrence');

    const tree1 = renderElementTree(RepeatRowV4, {
      store,
      repeat: todayRows1[0].repeat,
      day: FRI,
      occurrence: todayRows1[0].occurrence,
      today: FRI,
      projected: todayRows1[0],
    });
    const occRec1 = findOccRecordProps(tree1)!;
    assert.ok(occRec1, 'goal row passes props to OccurrenceRecord');
    assert.equal(occRec1.repeat.id, idA, 'OccurrenceRecord targets the exact same repeat (A) as the displayed row');
    assert.equal(occRec1.occurrence?.repeat_id, idA);
    assert.equal(occRec1.occurrence?.seq, occA1.seq);

    // 4. Pressing +1 sends occ.put to A with A's observed base seq, updates A to 2/3, and creates NO occurrence on B.
    now += 60_000;
    const secondPlus = occurrenceRecordOp(
      occRec1.repeat,
      occRec1.occurrence,
      FRI,
      occurrenceView(occRec1.repeat, occRec1.occurrence, occRec1.unit),
      { kind: 'add', add: 1 },
      FRI,
    )!;
    assert.equal(secondPlus.kind, 'occ.put');
    assert.equal(secondPlus.id, idA, 'sent occ.put targets displayed repeat A');
    assert.equal(secondPlus.base, occA1.seq);
    assert.equal(isTuOp(secondPlus), true);
    await store.commitOps([secondPlus]);
    await store.flush();

    assert.equal(occurrenceOf(store, idA, FRI)?.amount, 2);
    assert.equal(occurrenceOf(store, repB.id, FRI), undefined, 'no duplicate occurrence created on B');

    const todayRows2 = projectRepeats(store.getRepeats(), store.getOccurrences(), FRI, FRI, FRI);
    assert.equal(todayRows2.length, 1);
    assert.equal(todayRows2[0].repeat.id, idA);
    assert.equal(todayRows2[0].occurrence?.amount, 2);
    const htmlAfter = renderToStaticMarkup(React.createElement(RepeatRowV4, {
      store,
      repeat: todayRows2[0].repeat,
      day: FRI,
      occurrence: todayRows2[0].occurrence,
      today: FRI,
      projected: todayRows2[0],
    }));
    assert.ok(htmlAfter.includes('2/3회'), 'screen updates from 1/3회 to 2/3회');

    // Next scheduled weekday uses the new split repeat B with its updated title and goal.
    const nextRows = projectRepeats(store.getRepeats(), store.getOccurrences(), MON, MON, FRI);
    assert.equal(nextRows.length, 1);
    assert.equal(nextRows[0].repeat.id, repB.id);
    assert.equal(nextRows[0].title, '스트레칭 수정');
    assert.deepEqual(nextRows[0].repeat.goal, { target: 5, unit: '회' });

    // 5. Split on a day WITHOUT any record keeps existing behavior: today switches to the new repeat directly.
    const idC = newRepeatId();
    await store.commitOps([{
      kind: 'repeat.put',
      id: idC,
      opId: newOpId(),
      at: now,
      row: {
        title: '독서',
        rule: { freq: 'daily' },
        start_date: '2026-11-23',
        ends: { kind: 'none' },
        goal: { target: 3, unit: '회' },
      },
    }]);
    await store.flush();
    const repC = store.getRepeats().find(r => r.id === idC)!;
    const splitUnrecorded = buildRepeatSplitOp(repC, FRI, {
      ...getDraft(repC),
      title: '독서 5회',
      goal: { target: 5, unit: '회' },
      start_date: FRI,
      ends: remainingEnd(repC, FRI),
    }, repC.seq);
    await store.commitOps([splitUnrecorded]);
    await store.flush();

    const unrecordedToday = projectRepeats(store.getRepeats(), store.getOccurrences(), FRI, FRI, FRI)
      .find(r => r.repeat.id === splitUnrecorded.newId);
    assert.ok(unrecordedToday, 'unrecorded day split immediately projects new repeat');
    assert.equal(unrecordedToday.title, '독서 5회');
    const unrecTree = renderElementTree(RepeatRowV4, {
      store,
      repeat: unrecordedToday.repeat,
      day: FRI,
      occurrence: unrecordedToday.occurrence,
      today: FRI,
      projected: unrecordedToday,
    });
    assert.equal(findOccRecordProps(unrecTree)?.repeat.id, splitUnrecorded.newId);

    // 6. Safeguard for already-diverged data (both old A and new B have occurrences on today):
    //    today's row reads AND writes the later-recorded repeat (B).
    const divA = mkRepeat({
      id: 'repeat-00000000-0000-4000-8000-000000000101',
      title: '물 마시기',
      rule: { freq: 'weekdays' },
      stopped_on: FRI,
      ends: { kind: 'until', date: '2026-11-26' },
      goal: { target: 3, unit: '회' },
    });
    const divB = mkRepeat({
      id: 'repeat-00000000-0000-4000-8000-000000000102',
      prev_repeat_id: divA.id,
      title: '물 마시기',
      rule: { freq: 'weekdays' },
      start_date: FRI,
      stopped_on: null,
      goal: { target: 3, unit: '회' },
    });
    const divOccA = mkOcc(divA, { day: FRI, amount: 1, percent: 33, status: 'open', seq: 852, at_ms: Date.parse(FRI + 'T01:57:00Z'), updated_at: FRI + 'T01:57:00Z' });
    const divOccB = mkOcc(divB, { day: FRI, amount: 2, percent: 66, status: 'open', seq: 860, at_ms: Date.parse(FRI + 'T02:08:00Z'), updated_at: FRI + 'T02:08:00Z' });
    const divStore = makeStore([divA, divB], [divOccA, divOccB]);
    const divRows = projectRepeats([divA, divB], [divOccA, divOccB], FRI, FRI, FRI);
    assert.equal(divRows.length, 1);
    assert.equal(divRows[0].repeat.id, divB.id);
    assert.equal(divRows[0].occurrence?.amount, 2);

    const divHtml = renderToStaticMarkup(React.createElement(RepeatRowV4, {
      store: divStore,
      repeat: divRows[0].repeat,
      day: FRI,
      occurrence: divRows[0].occurrence,
      today: FRI,
      projected: divRows[0],
    }));
    assert.ok(divHtml.includes('2/3회'), 'already-diverged data shows the later record (2/3회)');
    const divTree = renderElementTree(RepeatRowV4, {
      store: divStore,
      repeat: divRows[0].repeat,
      day: FRI,
      occurrence: divRows[0].occurrence,
      today: FRI,
      projected: divRows[0],
    });
    const divRec = findOccRecordProps(divTree)!;
    assert.equal(divRec.repeat.id, divB.id, 'write target matches the displayed later record');
    assert.equal(divRec.occurrence?.seq, 860);
  } finally {
    store.close();
  }
});

test('r2: 기기 시계가 느릴 때(at_ms는 이르지만 seq가 더 큼)와 로컬 미전송 회차(seq=0) 모두 오늘 줄·자세히·기록 창이 같은 회차를 보이고 쓴다', async () => {
  const { newOpId, newRepeatId } = req('../../../../lib/flow/task-unit/model/ids') as typeof import('../../../../lib/flow/task-unit/model/ids');
  const { isTuOp } = req('../../../../lib/flow/task-unit/model/wire') as typeof import('../../../../lib/flow/task-unit/model/wire');
  const { getDraft, remainingEnd } = req('../../../../lib/flow/task-unit/repeat/commands') as typeof import('../../../../lib/flow/task-unit/repeat/commands');
  const { buildRepeatSplitOp } = req('../../../../lib/flow/task-unit/repeat/edit-model') as typeof import('../../../../lib/flow/task-unit/repeat/edit-model');
  const { projectRepeats, resolveRepeatOccurrence } = req('../../../../lib/flow/task-unit/repeat/projection') as typeof import('../../../../lib/flow/task-unit/repeat/projection');
  const { TuMemoryBackend } = req('../../../../lib/flow/task-unit/server/memory-backend') as typeof import('../../../../lib/flow/task-unit/server/memory-backend');
  const { createTuStore } = req('../../../../lib/flow/task-unit/store/create-store') as typeof import('../../../../lib/flow/task-unit/store/create-store');
  const { memoryDatabase } = req('../../../../lib/flow/task-unit/store/idb') as typeof import('../../../../lib/flow/task-unit/store/idb');
  const { TaskDetail } = req('../today/TaskDetail') as typeof import('../today/TaskDetail');
  const { OccurrenceRecord, OccurrenceRecordSheet } = req('../today/record/RecordSlots') as typeof import('../today/record/RecordSlots');

  const hookInternals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!;
  function renderTree<P extends object>(Comp: (props: P) => React.ReactNode, props: P): React.ReactNode {
    const prev = hookInternals.H;
    hookInternals.H = {
      useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
      useReducer: (_r: unknown, init: unknown) => [init, () => {}],
      useRef: (init: unknown) => ({ current: init }),
      useEffect: () => {},
      useLayoutEffect: () => {},
      useMemo: (fn: () => unknown) => fn(),
      useCallback: (fn: unknown) => fn,
      useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
      useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
    };
    try {
      return Comp(props);
    } finally {
      hookInternals.H = prev;
    }
  }
  function findAll(
    node: React.ReactNode,
    pred: (el: React.ReactElement<Record<string, unknown>>) => boolean,
    out: React.ReactElement<Record<string, unknown>>[] = [],
  ): React.ReactElement<Record<string, unknown>>[] {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
      for (const child of node) findAll(child, pred, out);
      return out;
    }
    const el = node as React.ReactElement<Record<string, unknown>>;
    if (pred(el)) out.push(el);
    if (el.props && 'children' in el.props) findAll(el.props.children as React.ReactNode, pred, out);
    return out;
  }

  const FRI = '2026-11-27';
  const repA = mkRepeat({
    id: 'repeat-00000000-0000-4000-8000-000000000201',
    title: '물 마시기',
    rule: { freq: 'weekdays' },
    stopped_on: FRI,
    ends: { kind: 'until', date: '2026-11-26' },
    goal: { target: 3, unit: '회' },
  });
  const repB = mkRepeat({
    id: 'repeat-00000000-0000-4000-8000-000000000202',
    prev_repeat_id: repA.id,
    title: '물 마시기',
    rule: { freq: 'weekdays' },
    start_date: FRI,
    stopped_on: null,
    goal: { target: 3, unit: '회' },
  });

  // 1. Slow device clock: B was saved later on the server (seq 861 > 852, 3/3 done),
  //    even though its client at_ms (10:56) is earlier than A's (10:57).
  const occA = mkOcc(repA, {
    day: FRI, amount: 2, percent: 66, status: 'open', seq: 852,
    at_ms: Date.parse(FRI + 'T01:57:00Z'), updated_at: FRI + 'T01:57:00Z',
  });
  const occB = mkOcc(repB, {
    day: FRI, amount: 3, percent: 100, status: 'done', done_on: FRI, seq: 861,
    at_ms: Date.parse(FRI + 'T01:56:00Z'), updated_at: FRI + 'T02:06:00Z',
  });
  const committed: unknown[][] = [];
  const slowStore = {
    ...makeStore([repA, repB], [occA, occB]),
    commitOps: async (ops: readonly unknown[]) => { committed.push([...ops]); },
  } as unknown as TuStore;

  // (a) 오늘 줄: projection & RepeatRowV4 pick B (3/3 done), even if RepeatRowV4 receives A!
  const todayRows = projectRepeats([repA, repB], [occA, occB], FRI, FRI, FRI);
  assert.equal(todayRows.length, 1);
  assert.equal(todayRows[0].repeat.id, repB.id);
  assert.equal(todayRows[0].occurrence?.seq, 861);
  assert.equal(todayRows[0].status, 'done');

  const rowHtml = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: slowStore, repeat: repA, day: FRI, occurrence: occA, today: FRI,
  }));
  assert.ok(rowHtml.includes('3/3회'), 'RepeatRowV4 uses shared selector and shows B (3/3회)');
  assert.ok(rowHtml.includes(`data-tu-repeat="${repB.id}"`));

  // (b) 자세히(TaskDetail): shows B (3/3회 · 끝냄) and writes to B (seq 861).
  const detailHtml = renderToStaticMarkup(React.createElement(TaskDetail, {
    kind: 'repeat', store: slowStore, repeatId: repA.id, day: FRI, today: FRI, close: () => {},
  }));
  assert.ok(detailHtml.includes('3/3회'), 'TaskDetail shows B (3/3회)');
  assert.ok(detailHtml.includes('끝냄 취소'), 'TaskDetail reflects B done status');

  // (c) 기록 창(OccurrenceRecordSheet & OccurrenceRecord): resolves to B (3/3회) even if passed A,
  //     and saving +1 writes occ.put to B with B's observed seq (861).
  const sheetTree = renderTree(OccurrenceRecordSheet, {
    store: slowStore, repeat: repA, day: FRI, occurrence: occA, unit: 'day', today: FRI, close: () => {},
    progressNotesWrite: false,
  });
  const recordSheetEl = findAll(sheetTree, el => typeof el.type === 'function' && 'onSave' in el.props && 'view' in el.props)[0];
  assert.ok(recordSheetEl, 'OccurrenceRecordSheet renders RecordSheet');
  assert.equal((recordSheetEl.props.view as { amount: number; done: boolean }).amount, 3, 'record sheet opens at B amount 3');
  assert.equal((recordSheetEl.props.view as { amount: number; done: boolean }).done, true);
  await (recordSheetEl.props.onSave as (res: { amount: number; done: boolean }) => Promise<void>)({ amount: 4, done: true });
  assert.equal(committed.length, 1);
  const sentOp = committed[0][0] as { kind: string; id: string; base: number; add?: number };
  assert.equal(sentOp.kind, 'occ.put');
  assert.equal(sentOp.id, repB.id, 'record sheet writes to B (higher seq), never A');
  assert.equal(sentOp.base, 861);
  assert.equal(sentOp.add, 1);
  assert.equal(isTuOp(sentOp as never), true);

  // OccurrenceRecord chip +1 also targets B (even when passed repA/occA).
  const chipTree = renderTree(OccurrenceRecord, {
    part: 'chip', store: slowStore, repeat: repA, day: FRI, occurrence: occA, unit: 'day', today: FRI,
  });
  const chipEl = findAll(chipTree, el => typeof el.type === 'function' && 'onPlus' in el.props)[0];
  assert.ok(chipEl);
  assert.equal((chipEl.props.view as { amount: number }).amount, 3, 'OccurrenceRecord chip reads B');
  (chipEl.props.onPlus as () => void)();
  assert.equal(committed.length, 2);
  const chipOp = committed[1][0] as { kind: string; id: string; base: number; add?: number };
  assert.equal(chipOp.id, repB.id, 'OccurrenceRecord +1 writes to B');
  assert.equal(chipOp.base, 861);

  // 2. Local unsent occurrence (seq: 0) takes priority over any server-confirmed occurrence
  //    across today row, detail, and record sheet — verified on a real store BEFORE flush().
  let serverNow = Date.parse(FRI + 'T02:06:00Z');
  const owner = 'repeat-split-r2-local-unsent';
  const backend = new TuMemoryBackend([owner], () => serverNow);
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    tabs: {},
    now: () => serverNow - 10 * 60_000, // local device clock is 10 minutes slow!
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: k => { storage.delete(k); },
    },
    transport: async r => backend.handle(owner, r),
    wait: async () => {},
  });
  try {
    const idA = newRepeatId();
    await store.commitOps([{
      kind: 'repeat.put', id: idA, opId: newOpId(), at: serverNow - 10 * 60_000,
      row: { title: '물 마시기', rule: { freq: 'weekdays' }, start_date: '2026-11-23', ends: { kind: 'none' }, goal: { target: 3, unit: '회' } },
    }]);
    await store.flush();
    const liveA = store.getRepeats().find(r => r.id === idA)!;
    // Record 2/3 on A, split A -> B, and record 2/3 on B (higher server seq) to set up diverged server state.
    await store.commitOps([{ kind: 'occ.put', id: idA, opId: newOpId(), at: Date.parse(FRI + 'T01:57:00Z'), base: 0, day: FRI, value: {}, add: 2 }]);
    await store.flush();
    const splitOp = buildRepeatSplitOp(liveA, FRI, { ...getDraft(liveA), start_date: FRI, ends: remainingEnd(liveA, FRI) }, liveA.seq);
    await store.commitOps([splitOp]);
    await store.flush();
    const idB = splitOp.newId;
    await store.commitOps([{ kind: 'occ.put', id: idB, opId: newOpId(), at: Date.parse(FRI + 'T02:05:00Z'), base: 0, day: FRI, value: {}, add: 2 }]);
    await store.flush();

    const syncedB = store.getOccurrences().find(o => o.repeat_id === idB && o.day === FRI)!;
    assert.ok(syncedB.seq > 0);

    // Now write +1 locally to A WITHOUT flushing (local unsent -> seq === 0, slower local clock!).
    const syncedA = store.getOccurrences().find(o => o.repeat_id === idA && o.day === FRI)!;
    await store.commitOps([{
      kind: 'occ.put', id: idA, opId: newOpId(), at: Date.parse(FRI + 'T01:50:00Z'), base: syncedA.seq, day: FRI, value: {}, add: 1,
    }]);
    const localUnsentA = store.getOccurrences().find(o => o.repeat_id === idA && o.day === FRI)!;
    assert.equal(localUnsentA.seq, 0, 'unsent local occurrence has no server seq yet (seq === 0)');
    assert.equal(localUnsentA.amount, 3);

    // Before flush: today row, shared selector, detail, and record sheet ALL pick the local unsent occurrence A (3/3회)!
    const unsentProjected = projectRepeats(store.getRepeats(), store.getOccurrences(), FRI, FRI, FRI);
    assert.equal(unsentProjected.length, 1);
    assert.equal(unsentProjected[0].repeat.id, idA, 'today projection prioritizes unsent local occurrence');
    assert.equal(unsentProjected[0].occurrence?.amount, 3);

    const liveB = store.getRepeats().find(r => r.id === idB)!;
    assert.equal(resolveRepeatOccurrence(store.getRepeats(), store.getOccurrences(), liveB, FRI, FRI).repeat.id, idA);

    const unsentDetailHtml = renderToStaticMarkup(React.createElement(TaskDetail, {
      kind: 'repeat', store, repeatId: idB, day: FRI, today: FRI, close: () => {},
    }));
    assert.ok(unsentDetailHtml.includes('3/3회'), 'TaskDetail shows unsent local occurrence (3/3회)');

    const unsentSheetTree = renderTree(OccurrenceRecordSheet, {
      store, repeat: liveB, day: FRI, unit: 'day', today: FRI, close: () => {}, progressNotesWrite: false,
    });
    const unsentSheet = findAll(unsentSheetTree, el => typeof el.type === 'function' && 'onSave' in el.props && 'view' in el.props)[0];
    assert.equal((unsentSheet.props.view as { amount: number }).amount, 3, 'record sheet shows unsent local occurrence (3/3회)');

    // After flush: server assigns seq > syncedB.seq even though client at_ms was 10 min slow -> A STILL wins!
    serverNow += 60_000;
    await store.flush();
    const confirmedA = store.getOccurrences().find(o => o.repeat_id === idA && o.day === FRI)!;
    assert.ok(confirmedA.seq > syncedB.seq, 'server assigned higher seq to the newly flushed write');
    assert.ok(confirmedA.at_ms < syncedB.at_ms, 'client at_ms remained earlier due to slow device clock');
    const afterFlush = projectRepeats(store.getRepeats(), store.getOccurrences(), FRI, FRI, FRI);
    assert.equal(afterFlush.length, 1);
    assert.equal(afterFlush[0].repeat.id, idA, 'higher server seq keeps winning after flush despite slower at_ms');
    assert.equal(afterFlush[0].occurrence?.amount, 3);
    assert.equal(afterFlush[0].status, 'done');
  } finally {
    store.close();
  }
});

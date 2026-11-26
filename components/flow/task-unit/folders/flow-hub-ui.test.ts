import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import catalogJson from '../../../../lib/flow/task-unit/authoring/catalog-v62.json';
import { CATALOG_COUNT, OFFICIAL_FILTER, type CatalogItem } from '../../../../lib/flow/task-unit/authoring/catalog';
import { draftBox, type PlanDraft } from '../../../../lib/flow/task-unit/authoring/drafts';
import { mergeMyFlows, type MyFlowItem } from '../../../../lib/flow/task-unit/compute/flow-hub';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import type { OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { FlowAccess } from '../flows/FlowContext';
import type { RenderBlock } from '../today/DayBlock';

// Node's static React renderer has no browser stylesheet loader.
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { FlowEntryCard, FolderJourneyList } = req('./FolderJourneyList') as typeof import('./FolderJourneyList');
const { FolderJourneyDetail } = req('./FolderJourneyDetail') as typeof import('./FolderJourneyDetail');
const { FolderJourneyFlowSheet, FolderJourneyReuseSheet } = req('./FolderJourneyParts') as typeof import('./FolderJourneyParts');
const { FoldersView } = req('./FoldersView') as typeof import('./FoldersView');
const { FlowHubStart, FlowFolderPickerSheet } = req('../authoring/PlanAuthoring') as typeof import('../authoring/PlanAuthoring');
const { FlowContext } = req('../flows/FlowContext') as typeof import('../flows/FlowContext');
const { PreviewContext } = req('../today/preview-context') as typeof import('../today/preview-context');
const { TaskActionsProvider } = req('../actions/TaskActions') as typeof import('../actions/TaskActions');

const TODAY = '2026-11-26';
const NOW = Date.parse('2026-11-26T10:00:00+09:00');

function makeFolder(id: string, title: string, over: Partial<TuFolder> = {}): TuFolder {
  return {
    id,
    parent_id: null,
    title,
    sort_key: id,
    groups: {},
    ext: {},
    delete_batch: null,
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
    ...over,
  };
}

function makeTask(id: string, folder_id: string, title: string, over: Partial<TuTask> = {}): TuTask {
  return {
    id,
    parent_id: null,
    folder_id,
    title,
    sort_key: id,
    groups: {},
    ext: {},
    delete_batch: null,
    do_unit: 'day',
    do_date: TODAY,
    do_time: null,
    memo: null,
    status: 'open',
    percent: 0,
    done_on: null,
    due_date: null,
    wait_since: null,
    first_date: null,
    postpone_count: 0,
    moved_by_hand: false,
    notify_off: false,
    repeat_from: null,
    origin: null,
    own_values: null,
    seq: 1,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    deleted_at: null,
    ...over,
  };
}

function makeOwned(id: string, folderId: string, title: string, savedAt: string): OwnedFlow {
  return {
    id,
    folderId,
    seq: 1,
    archived: false,
    published: null,
    draft: {
      versionId: `ver-${id}`,
      number: 1,
      savedAt,
      title,
      summary: '',
      authorLabel: '',
      source: { kind: 'mine', label: '', url: '' },
      anchor: 'first',
      steps: [
        {
          id: 'step-1',
          title: '분리수거',
          description: '',
          completion: '',
          sourceUrl: '',
          caution: '',
          when: { unit: 'day', offset: 0 },
          time: null,
          dueOffset: null,
          subchecks: [],
          repeat: null,
        },
      ],
    },
  };
}

function makeStore(folders: TuFolder[], tasks: TuTask[], readOnly = false): TuStore {
  return {
    deviceId: 'dev-flow-hub',
    readOnly,
    getFolders: () => folders,
    getTasks: () => tasks,
    getTask: (id: string) => tasks.find((t) => t.id === id),
    getRecordNotes: () => [],
    getDayRecords: () => [],
    getRepeats: () => [],
    getOccurrences: () => [],
    getDayMemos: () => [],
    getConflicts: () => [],
    subscribe: () => () => {},
  } as unknown as TuStore;
}

function makeFlows(owned: OwnedFlow[] = []): FlowAccess {
  return {
    base: '/alpha/f',
    state: {
      epoch: 1,
      cursor: 1,
      flows: owned,
      imports: [],
      folderNames: [],
      dayCounts: {},
    },
    imports: [],
    setFoldersVisible: () => {},
    openLibrary: () => {},
    startDraft: () => {},
    openRun: () => {},
    limit: () => null,
    move: () => false,
    putPlan: async () => ({ folderId: 'f-new', firstOpId: 'op-1', affected: 1, placed: 1, tasks: 1, repeats: 0, doneSkipped: 0 }),
    saveDraft: async () => null,
  };
}

const stubRender: RenderBlock = (block) =>
  React.createElement('div', { 'data-test-block': block.unit + '/' + block.date });

/** Collect every React element matching a predicate in a rendered element tree. */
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

/** Run a function component once with minimal React hook stubs so we can inspect & click handlers directly. */
function renderTree<P>(Comp: (props: P) => React.ReactNode, props: P): React.ReactNode {
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prev = internals?.H;
  const dispatcher = {
    useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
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

test('폴더 탭 Flow 입구 카드: 빈 상태에서도 늘 보이고, 예시/내 Flow 개수를 정확히 표시하며 기존 계획 만들기·내가 낸 Flow 버튼을 대체한다', () => {
  const emptyStore = makeStore([], []);

  // 1. Empty state: 0 folders, 0 server drafts, 0 plan drafts -> card still shows with 99 / 0.
  const emptyHtml = renderToStaticMarkup(React.createElement(FolderJourneyList, {
    store: emptyStore,
    folders: [],
    tasks: [],
    today: TODAY,
    ownedFlows: [],
    selected: null,
    sort: '순서',
    completed: false,
    setCompleted: () => {},
    open: () => {},
    myFlowCount: 0,
    onOpenFlowHub: () => {},
  }));
  assert.ok(emptyHtml.includes('data-flow-entry=""'), 'Flow entry card always renders');
  assert.ok(emptyHtml.includes('<b>Flow</b>'));
  assert.ok(emptyHtml.includes(`예시 ${CATALOG_COUNT} · 내 Flow 0 · 만들기`));
  assert.ok(emptyHtml.indexOf('data-flow-entry=""') < emptyHtml.indexOf('진행 중 0'), 'Flow card sits above 진행 중');
  assert.ok(!emptyHtml.includes('계획 만들기'), 'replaces 계획 만들기');
  assert.ok(!emptyHtml.includes('내가 낸 Flow'), 'replaces 내가 낸 Flow');

  // 2. Populated state: 2 server drafts + 2 localStorage plan drafts -> 내 Flow 4.
  const storageMap = new Map<string, string>();
  const fakeWindow = {
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => { storageMap.set(k, v); },
    },
  };
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = fakeWindow;
  try {
    const box = draftBox(fakeWindow.localStorage, emptyStore.deviceId);
    const pd1: PlanDraft = { id: 'p1', text: '계획 1\n기준 없음\n\n  할 일 1', anchorDate: null, on: [], picks: {}, from: null, createdAt: 1, updatedAt: 100 };
    const pd2: PlanDraft = { id: 'p2', text: '계획 2\n기준 없음\n\n  할 일 2', anchorDate: null, on: [], picks: {}, from: null, createdAt: 2, updatedAt: 200 };
    box.save(pd1);
    box.save(pd2);
    const owned = [
      makeOwned('f1', 'folder-1', '회사 주간 업무', '2026-11-25T00:00:00Z'),
      makeOwned('f2', 'folder-2', '분기 마감', '2026-11-20T00:00:00Z'),
    ];
    const htmlWith4 = renderToStaticMarkup(React.createElement(FolderJourneyList, {
      store: emptyStore,
      folders: [makeFolder('folder-1', '회사 일')],
      tasks: [],
      today: TODAY,
      ownedFlows: owned,
      selected: null,
      sort: '순서',
      completed: false,
      setCompleted: () => {},
      open: () => {},
      onOpenFlowHub: () => {},
    }));
    assert.ok(htmlWith4.includes('예시 99 · 내 Flow 4 · 만들기'));
  } finally {
    if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWindow;
  }

  // 3. Clicking FlowEntryCard calls onOpen.
  let opened = 0;
  const cardEl = FlowEntryCard({ exampleCount: 99, myFlowCount: 4, onOpen: () => { opened += 1; } });
  (cardEl.props as { onClick: () => void }).onClick();
  assert.equal(opened, 1);
});

test('Flow 화면 예시 탭: N=0이면 공식 필터·섹션 숨김, official:true 항목이 있으면 공식 N 필터와 공식 배지·섹션 표시', () => {
  const catalog = catalogJson as CatalogItem[];

  // 1. N = 0 (real catalog)
  const html0 = renderToStaticMarkup(React.createElement(FlowHubStart, {
    tab: 'examples',
    onTab: () => {},
    catalog,
    failed: false,
    myFlows: [],
    today: TODAY,
    readOnly: false,
    canUseFlows: true,
    onClose: () => {},
    onNewBlank: () => {},
    onMakeFromFolder: () => {},
    onExample: () => {},
    onEditMyFlow: () => {},
    onReuseMyFlow: () => {},
  }));
  assert.ok(html0.includes('예시 찾기 (예: 여권, 걷기, 이사)'));
  assert.ok(html0.includes('추천 예시'));
  assert.ok(html0.includes('12개 분야 · 99개'));
  assert.ok(!html0.includes('data-flow-official-filter=""'), 'official filter chip hidden at N = 0');
  assert.ok(!html0.includes('data-flow-official-section=""'), 'official section hidden at N = 0');
  assert.ok(!html0.includes('data-flow-official-badge=""'), 'official badge hidden at N = 0');

  // 2. N = 1 (one item with official: true)
  const officialItem: CatalogItem = {
    id: 'OFF-01',
    cat: '생활 행정',
    kind: '기준 날',
    title: '여권 신규 발급 준비',
    desc: '사진 규격부터 접수·수령까지 빠짐없이 챙기기',
    check: '',
    text: '여권 신규 발급 준비\n기준 날: 출국 날\n\n준비\n  D-14 여권 사진 찍기',
    official: true,
  };
  const html1 = renderToStaticMarkup(React.createElement(FlowHubStart, {
    tab: 'examples',
    onTab: () => {},
    catalog: [officialItem, ...catalog],
    failed: false,
    myFlows: [],
    today: TODAY,
    readOnly: false,
    canUseFlows: true,
    onClose: () => {},
    onNewBlank: () => {},
    onMakeFromFolder: () => {},
    onExample: () => {},
    onEditMyFlow: () => {},
    onReuseMyFlow: () => {},
  }));
  assert.ok(html1.includes('data-flow-official-filter=""'), 'official filter chip shown at N > 0');
  assert.ok(html1.includes('공식 1'));
  assert.ok(html1.includes('data-flow-official-section=""'));
  assert.ok(html1.includes('공식 예시'));
  assert.ok(html1.includes('data-flow-official-badge=""'));
  assert.ok(html1.includes('>공식<'));
  assert.ok(html1.includes('여권 신규 발급 준비'));

  // 3. Official filter selected: only official section renders, regular section hidden.
  const htmlOfficialOnly = renderToStaticMarkup(React.createElement(FlowHubStart, {
    tab: 'examples',
    onTab: () => {},
    catalog: [officialItem, ...catalog],
    failed: false,
    myFlows: [],
    today: TODAY,
    readOnly: false,
    canUseFlows: true,
    initialFilter: OFFICIAL_FILTER,
    onClose: () => {},
    onNewBlank: () => {},
    onMakeFromFolder: () => {},
    onExample: () => {},
    onEditMyFlow: () => {},
    onReuseMyFlow: () => {},
  }));
  assert.ok(htmlOfficialOnly.includes('data-flow-official-section=""'));
  assert.ok(!htmlOfficialOnly.includes('data-flow-regular-section=""'));
});

test('Flow 화면 내 Flow 탭: 서버 초안·쓰던 계획 합쳐서 최신순 정렬, 각 항목 [고치기]/[새 폴더로 쓰기]와 위쪽 두 버튼이 기존 동작 호출', () => {
  const folders = [makeFolder('f-work', '회사 일'), makeFolder('f-home', '집안일')];
  const owned = [makeOwned('flow-1', 'f-work', '회사 주간 업무', '2026-11-26T00:00:00Z')];
  const planDrafts: PlanDraft[] = [
    {
      id: 'plan-1',
      text: '제주 3박4일 준비\n기준 날: 출발 날\n\n준비\n  D-7 항공권 확인\n  D-1 짐 싸기',
      anchorDate: null,
      on: [],
      picks: {},
      from: null,
      createdAt: Date.parse('2026-11-25T10:00:00+09:00'),
      updatedAt: Date.parse('2026-11-25T15:00:00+09:00'),
    },
  ];
  const myFlows = mergeMyFlows({ owned, planDrafts, folders, today: TODAY, nowMs: NOW });

  const html = renderToStaticMarkup(React.createElement(FlowHubStart, {
    tab: 'mine',
    onTab: () => {},
    catalog: [],
    failed: false,
    myFlows,
    today: TODAY,
    readOnly: false,
    canUseFlows: true,
    onClose: () => {},
    onNewBlank: () => {},
    onMakeFromFolder: () => {},
    onExample: () => {},
    onEditMyFlow: () => {},
    onReuseMyFlow: () => {},
  }));

  assert.ok(html.includes('내 Flow <em'));
  assert.ok(html.includes('data-flow-my-count="2"'));
  assert.ok(html.includes('+ 빈 계획에서 만들기'));
  assert.ok(html.includes('내 폴더에서 만들기'));
  assert.ok(html.includes('내가 만든 Flow'));
  assert.ok(html.includes('최근 고친 순'));
  assert.ok(html.indexOf('회사 주간 업무') < html.indexOf('제주 3박4일 준비'), 'server draft (11/26) before plan draft (11/25)');

  // Wire check: click every action button and confirm the exact callbacks fire.
  const calls: string[] = [];
  const tree = renderTree(FlowHubStart, {
    tab: 'mine',
    onTab: (t) => calls.push('tab:' + t),
    catalog: [],
    failed: false,
    myFlows,
    today: TODAY,
    readOnly: false,
    canUseFlows: true,
    onClose: () => calls.push('close'),
    onNewBlank: () => calls.push('new-blank'),
    onMakeFromFolder: () => calls.push('make-folder'),
    onExample: (id) => calls.push('example:' + id),
    onEditMyFlow: (item: MyFlowItem) => calls.push('edit:' + item.key),
    onReuseMyFlow: (item: MyFlowItem) => calls.push('reuse:' + item.key),
  });

  const byAttr = (attr: string, val?: string) =>
    findAll(tree, (el) => el.type === 'button' && (val === undefined ? attr in el.props : el.props[attr] === val))[0];

  (byAttr('data-flow-make-blank').props.onClick as () => void)();
  (byAttr('data-flow-make-folder').props.onClick as () => void)();
  (byAttr('data-flow-my-edit', 'server:flow-1').props.onClick as () => void)();
  (byAttr('data-flow-my-reuse', 'server:flow-1').props.onClick as () => void)();
  (byAttr('data-flow-my-edit', 'plan:plan-1').props.onClick as () => void)();
  (byAttr('data-flow-my-reuse', 'plan:plan-1').props.onClick as () => void)();

  assert.deepEqual(calls, [
    'new-blank',
    'make-folder',
    'edit:server:flow-1',
    'reuse:server:flow-1',
    'edit:plan:plan-1',
    'reuse:plan:plan-1',
  ]);

  // Folder picker selects folder and shows 초안 있음 badge.
  let pickedId = '';
  const pickerHtml = renderToStaticMarkup(React.createElement(FlowFolderPickerSheet, {
    folders,
    ownedFlows: owned,
    onSelect: (f) => { pickedId = f.id; },
    onClose: () => {},
  }));
  assert.ok(pickerHtml.includes('회사 일'));
  assert.ok(pickerHtml.includes('집안일'));
  assert.ok(pickerHtml.includes('초안 있음'));
  const pickerTree = renderTree(FlowFolderPickerSheet, {
    folders,
    ownedFlows: owned,
    onSelect: (f) => { pickedId = f.id; },
    onClose: () => {},
  });
  const pickHome = findAll(pickerTree, (el) => el.type === 'button' && el.props['data-flow-pick-folder'] === 'f-home')[0];
  (pickHome.props.onClick as () => void)();
  assert.equal(pickedId, 'f-home');

  // Read-only disables folder draft creation and write actions.
  const roTree = renderTree(FlowHubStart, {
    tab: 'mine',
    onTab: () => {},
    catalog: [],
    failed: false,
    myFlows,
    today: TODAY,
    readOnly: true,
    canUseFlows: true,
    onClose: () => {},
    onNewBlank: () => {},
    onMakeFromFolder: () => {},
    onExample: () => {},
    onEditMyFlow: () => {},
    onReuseMyFlow: () => {},
  });
  const roByAttr = (attr: string, val?: string) =>
    findAll(roTree, (el) => el.type === 'button' && (val === undefined ? attr in el.props : el.props[attr] === val))[0];
  assert.equal(roByAttr('data-flow-make-folder').props.disabled, true);
  assert.equal(roByAttr('data-flow-my-edit', 'server:flow-1').props.disabled, true);
  assert.equal(roByAttr('data-flow-my-reuse', 'server:flow-1').props.disabled, true);
  assert.equal(roByAttr('data-flow-my-reuse', 'plan:plan-1').props.disabled, true);
});

test('열린 폴더(여정판) Flow 줄: 초안 없으면 "이 폴더를 Flow로 만들기 · [Flow로 만들기]", 초안 있으면 "Flow · 저장 날짜 · 그 뒤 기록 N개"와 [Flow 고치기]/[이 Flow로 새 폴더 만들기]', () => {
  const folder = makeFolder('f-home', '집안일');
  const tasks = [
    makeTask('t1', 'f-home', '화장실 청소', { status: 'done', done_on: '2026-11-25' }),
    makeTask('t2', 'f-home', '빨래 개기', { status: 'done', done_on: '2026-11-23' }),
    makeTask('t3', 'f-home', '분리수거', { status: 'open', do_date: TODAY }),
  ];
  const store = makeStore([folder], tasks, false);
  const flows = makeFlows();

  // 1. Before creating a draft -> shows "이 폴더를 Flow로 만들기" box directly under title & rhythm.
  const beforeHtml = renderToStaticMarkup(React.createElement(FolderJourneyDetail, {
    folder,
    store,
    tasks,
    today: TODAY,
    flows,
    owned: undefined,
    sourceLink: null,
    authorDeleted: false,
    openFolder: () => {},
    openFullList: () => {},
    flowSheetOpen: false,
    setFlowSheetOpen: () => {},
  }));
  assert.ok(beforeHtml.includes('data-journey-flow-make=""'));
  assert.ok(beforeHtml.includes('이 폴더를 Flow로 만들기'));
  assert.ok(beforeHtml.includes('지금 할 일을 다시 쓸 수 있는 틀로 저장해요'));
  assert.ok(beforeHtml.includes('Flow로 만들기'));
  assert.ok(!beforeHtml.includes('data-journey-flow-row=""'));
  assert.ok(beforeHtml.indexOf('data-journey-rhythm=""') < beforeHtml.indexOf('data-journey-flow-make=""'), 'directly under rhythm row');
  assert.ok(beforeHtml.indexOf('data-journey-flow-make=""') < beforeHtml.indexOf('다음 할 일'), 'above 다음 할 일');

  // Clicking [Flow로 만들기] opens the existing Flow sheet.
  let sheetOpened = false;
  const beforeTree = renderTree(FolderJourneyDetail, {
    folder,
    store,
    tasks,
    today: TODAY,
    flows,
    owned: undefined,
    sourceLink: null,
    authorDeleted: false,
    openFolder: () => {},
    openFullList: () => {},
    flowSheetOpen: false,
    setFlowSheetOpen: (open: boolean) => { sheetOpened = open; },
  });
  const makeBtn = findAll(beforeTree, (el) => el.type === 'button' && 'data-journey-make-flow' in el.props)[0];
  assert.ok(makeBtn);
  (makeBtn.props.onClick as () => void)();
  assert.equal(sheetOpened, true);

  // 2. After creating a draft -> switches to "Flow · 11/20 저장 · 그 뒤 기록 2개" + [Flow 고치기] + [이 Flow로 새 폴더 만들기].
  const owned = makeOwned('flow-home', 'f-home', '집안일', '2026-11-20T01:00:00Z');
  const afterHtml = renderToStaticMarkup(React.createElement(FolderJourneyDetail, {
    folder,
    store,
    tasks,
    today: TODAY,
    flows: makeFlows([owned]),
    owned,
    sourceLink: null,
    authorDeleted: false,
    openFolder: () => {},
    openFullList: () => {},
    flowSheetOpen: false,
    setFlowSheetOpen: () => {},
  }));
  assert.ok(!afterHtml.includes('data-journey-flow-make=""'));
  assert.ok(afterHtml.includes('data-journey-flow-row=""'));
  assert.ok(afterHtml.includes('11/20 저장'));
  assert.ok(afterHtml.includes('그 뒤 기록 2개'));
  assert.ok(afterHtml.includes('Flow 고치기'));
  assert.ok(afterHtml.includes('이 Flow로 새 폴더 만들기'));

  // 3. Read-only folder disables both Flow로 만들기 and Flow 고치기 / 새 폴더 만들기.
  const roStore = makeStore([folder], tasks, true);
  const roBeforeHtml = renderToStaticMarkup(React.createElement(FolderJourneyDetail, {
    folder,
    store: roStore,
    tasks,
    today: TODAY,
    flows,
    owned: undefined,
    sourceLink: null,
    authorDeleted: false,
    openFolder: () => {},
    openFullList: () => {},
    flowSheetOpen: false,
    setFlowSheetOpen: () => {},
  }));
  assert.match(roBeforeHtml, /disabled=""[^>]*data-journey-make-flow=""/);

  const roAfterHtml = renderToStaticMarkup(React.createElement(FolderJourneyDetail, {
    folder,
    store: roStore,
    tasks,
    today: TODAY,
    flows: makeFlows([owned]),
    owned,
    sourceLink: null,
    authorDeleted: false,
    openFolder: () => {},
    openFullList: () => {},
    flowSheetOpen: false,
    setFlowSheetOpen: () => {},
  }));
  assert.match(roAfterHtml, /disabled=""[^>]*data-journey-open-flow=""/);
  assert.match(roAfterHtml, /disabled=""[^>]*data-journey-open-reuse=""/);
});

test('비미리보기 계정 폴더 탭은 변경 없음 (기존 내 폴더 · 내가 낸 Flow · Flow로 내기 유지, Flow 입구 카드 및 여정판 미노출)', () => {
  const folder = makeFolder('f-1', '이사 준비');
  const tasks = [makeTask('t-1', 'f-1', '인터넷 이전 신청')];
  const store = makeStore([folder], tasks, false);
  const owned = [makeOwned('flow-1', 'f-1', '이사 준비', '2026-11-20T01:00:00Z')];
  const flows = makeFlows(owned);
  const blocks = buildTaskBlocks(tasks, [folder]);

  const listHtml = renderToStaticMarkup(
    React.createElement(
      PreviewContext.Provider,
      { value: false },
      React.createElement(
        FlowContext.Provider,
        { value: flows },
        React.createElement(TaskActionsProvider, {
          store,
          children: React.createElement(FoldersView, {
            store,
            folders: [folder],
            tasks,
            day: TODAY,
            blocks,
            selected: null,
            open: () => {},
            render: stubRender,
            wide: false,
            search: () => {},
          }),
        }),
      ),
    ),
  );
  assert.ok(listHtml.includes('내 폴더'));
  assert.ok(listHtml.includes('＋ 새 폴더'));
  assert.ok(listHtml.includes('내가 낸 Flow'));
  assert.ok(!listHtml.includes('data-flow-entry=""'), 'non-preview does not render Flow entry card');
  assert.ok(!listHtml.includes('예시 99'), 'non-preview does not show example count');
  assert.ok(!listHtml.includes('data-journey-list=""'), 'non-preview keeps classic folder list');

  const detailHtml = renderToStaticMarkup(
    React.createElement(
      PreviewContext.Provider,
      { value: false },
      React.createElement(
        FlowContext.Provider,
        { value: flows },
        React.createElement(TaskActionsProvider, {
          store,
          children: React.createElement(FoldersView, {
            store,
            folders: [folder],
            tasks,
            day: TODAY,
            blocks,
            selected: 'f-1',
            open: () => {},
            render: stubRender,
            wide: false,
            search: () => {},
          }),
        }),
      ),
    ),
  );
  assert.ok(detailHtml.includes('‹ 내 폴더'));
  assert.ok(detailHtml.includes('Flow로 내기'));
  assert.ok(!detailHtml.includes('data-journey-flow-make=""'));
  assert.ok(!detailHtml.includes('data-journey-open='));
});

test('지연 로딩 및 44px 터치 영역 계약: FlowHub 지연 로딩, 비미리보기 게이트, 주요 버튼 최소 높이 확인', () => {
  const foldersViewSrc = fs.readFileSync(path.join(__dirname, 'FoldersView.tsx'), 'utf8');
  assert.ok(foldersViewSrc.includes("const FlowHub = lazy(() => import('../authoring/PlanAuthoring'))"), 'FlowHub is lazy-loaded');
  assert.ok(foldersViewSrc.includes('preview && flowHubOpen'), 'FlowHub mounts only for preview accounts when opened');

  const journeyCss = fs.readFileSync(path.join(__dirname, 'FolderJourney.module.css'), 'utf8');
  for (const sel of ['.flowEntry {', '.fbtn {']) {
    const idx = journeyCss.indexOf(sel);
    assert.ok(idx >= 0, 'missing selector ' + sel);
    const block = journeyCss.slice(idx, journeyCss.indexOf('}', idx));
    assert.match(block, /min-height:\s*(44|62)px/, sel + ' keeps >= 44px touch target');
  }

  const authoringCss = fs.readFileSync(path.join(__dirname, '../authoring/authoring.module.css'), 'utf8');
  for (const sel of ['.hubSegBtn {', '.myAct, .myActPri {']) {
    const idx = authoringCss.indexOf(sel);
    assert.ok(idx >= 0, 'missing selector ' + sel);
    const block = authoringCss.slice(idx, authoringCss.indexOf('}', idx));
    assert.match(block, /min-height:\s*44px/, sel + ' keeps >= 44px touch target');
  }
});

test('기존 동작 재사용 검증: 새 폴더로 쓰기는 flows.putPlan을, Flow 저장은 flows.saveDraft를 호출한다', async () => {
  const folder = makeFolder('f-home', '집안일');
  const tasks = [makeTask('t-1', 'f-home', '분리수거')];
  const store = makeStore([folder], tasks, false);
  const owned = makeOwned('flow-home', 'f-home', '집안일', '2026-11-20T01:00:00Z');

  let putCalled = 0;
  let openedFolderId = '';
  let saveCalled = 0;
  const flows: FlowAccess = {
    ...makeFlows([owned]),
    putPlan: async (request) => {
      putCalled += 1;
      assert.equal(request.folderName, '집안일 2');
      assert.equal(request.draft.steps.length, 1);
      return { folderId: 'f-created', firstOpId: 'op-1', affected: 2, placed: 1, tasks: 1, repeats: 0, doneSkipped: 0 };
    },
    saveDraft: async (folderId, draft) => {
      saveCalled += 1;
      assert.equal(folderId, 'f-home');
      assert.equal(draft.title, '집안일');
      return makeFlows([owned]).state;
    },
  };

  const reuseTree = renderTree(FolderJourneyReuseSheet, {
    draft: owned.draft!,
    store,
    flows,
    today: TODAY,
    openFolder: (id: string) => { openedFolderId = id; },
    close: () => {},
  });
  const submitBtn = findAll(reuseTree, (el) => el.type === 'button' && 'data-journey-reuse-submit' in el.props)[0];
  assert.ok(submitBtn);
  await (submitBtn.props.onClick as () => Promise<void>)();
  assert.equal(putCalled, 1);
  assert.equal(openedFolderId, 'f-created');

  const flowSheetTree = renderTree(FolderJourneyFlowSheet, {
    folder,
    owned,
    store,
    flows,
    tasks,
    repeats: [],
    occurrences: [],
    today: TODAY,
    openFolder: () => {},
    close: () => {},
    backLabel: 'Flow',
    folderDeleted: false,
  });
  const saveBtn = findAll(flowSheetTree, (el) => el.type === 'button' && 'data-journey-flow-save' in el.props)[0];
  assert.ok(saveBtn);
  await (saveBtn.props.onClick as () => Promise<void>)();
  assert.equal(saveCalled, 1);
});

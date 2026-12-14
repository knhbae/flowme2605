import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import { decide } from '../../../../lib/flow/task-unit/model/conflict';
import { newBatchId, newCmdId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuCommandUndoTarget, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuRequest } from '../../../../lib/flow/task-unit/model/wire';
import { buildUncheckTaskOp, whenLockedInDetail } from '../../../../lib/flow/task-unit/compute/task-detail';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

// Node's static React renderer has no browser stylesheet loader.
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { FolderJourneyList } = req('./FolderJourneyList') as typeof import('./FolderJourneyList');
const { FolderJourneyDetail } = req('./FolderJourneyDetail') as typeof import('./FolderJourneyDetail');
const {
  FLOW_REMOTE_CHANGED_TEXT,
  FolderJourneyFlowSheet,
  diffDraftEdits,
  hasDraftMoved,
  reconcileRemoteDraft,
} = req('./FolderJourneyParts') as typeof import('./FolderJourneyParts');
const { FolderDateListShell, finishFolderLineEdit } = req('./FoldersView') as typeof import('./FoldersView');
const { TaskDetail } = req('../today/TaskDetail') as typeof import('../today/TaskDetail');
const { TaskActionsProvider } = req('../actions/TaskActions') as typeof import('../actions/TaskActions');
const { PreviewContext, SNACK_EVENT } = req('../today/preview-context') as typeof import('../today/preview-context');
const { ringTask } = req('../today/record/RecordSlots') as typeof import('../today/record/RecordSlots');

const TODAY = '2026-11-25';

function makeStore(folders: TuFolder[], tasks: TuTask[]): TuStore {
  return {
    deviceId: 'device-1',
    readOnly: false,
    getFolders: () => folders,
    getTasks: () => tasks,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getRecordNotes: () => [],
    getDayRecords: () => [],
    getRepeats: () => [],
    getOccurrences: () => [],
    getDayMemos: () => [],
    getConflicts: () => [],
    subscribe: () => () => {},
  } as unknown as TuStore;
}

const mkFolder = (id: string, title: string, over: Partial<TuFolder> = {}): TuFolder => ({
  id, parent_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  color: null, icon: null, end_date: null, pinned: false, closed_on: null, source: null,
  seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ...over,
});

const mkTask = (id: string, folder_id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ...over,
});

test('왼쪽 목록은 허브 기본 카드 순서로 열린 폴더만 보이고 선택한 행 하나에만 현재 위치를 표시한다', () => {
  const { FolderRail } = req('./FoldersView') as typeof import('./FoldersView');
  const folders = [
    mkFolder('b', '독서', { color: 'indigo' }), mkFolder('z', '장보기', { pinned: true }),
    mkFolder('x', '보관', { closed_on: TODAY }), mkFolder('y', '끝남'),
    mkFolder('a', '여행 준비와 숙소 예약 일정'), mkFolder('d', '지움', { deleted_at: '2026-11-24T00:00:00Z' }),
    mkFolder('c', '따라 하기', { source: { import_id: 'run' }, pinned: true }),
  ];
  const tasks = [mkTask('t', 'y', '제출', { status: 'done', done_on: TODAY })];
  for (const preview of [false, true]) {
    const html = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: preview },
      React.createElement(FolderRail, { folders, tasks, repeats: [], day: TODAY, selected: 'a', open: () => {} })));
    const entries = [...html.matchAll(/<button[^>]*data-tu-folder-target="([^"]+)"[^>]*>/g)];
    assert.deepEqual(entries.map(m => m[1]), preview ? ['z', 'a', 'b', 'c'] : ['c', 'z', 'a', 'b']);
    assert.deepEqual(entries.filter(m => m[0].includes('aria-current="page"')).map(m => m[1]), ['a']);
    assert.ok(html.includes('title="여행 준비와 숙소 예약 일정"'));
    assert.match(html, /var\(--fc-indigo/);
  }
});

test('왼쪽 목록의 ⋯는 각 폴더 열기 버튼과 분리하고 읽기 전용에서는 숨긴다', () => {
  const { FolderRail } = req('./FoldersView') as typeof import('./FoldersView');
  const rail = (rename?: (id: string) => void) => renderToStaticMarkup(React.createElement(FolderRail, {
    folders: [mkFolder('a', '독서'), mkFolder('b', '운동')], tasks: [], repeats: [], day: TODAY,
    selected: 'b', open: () => {}, rename,
  }));
  const html = rail(() => {});
  for (const name of ['독서', '운동']) {
    assert.ok(html.includes('aria-label="' + name + ' 폴더 메뉴"'));
    assert.match(html, new RegExp('>' + name + '</span></button><button '));
  }
  assert.equal(html.match(/aria-current="page"/g)?.length, 1);
  assert.doesNotMatch(rail(), /폴더 메뉴/);
});

test('왼쪽 목록 끝에는 지금 보고 있는 보관·완료 폴더만 잠시 남긴다', () => {
  const { FolderRail } = req('./FoldersView') as typeof import('./FoldersView');
  const folders = [mkFolder('a', '독서'), mkFolder('b', '운동'), mkFolder('c', '보관', { closed_on: TODAY }),
    mkFolder('d', '삭제', { deleted_at: '2026-11-24T00:00:00Z' })];
  const done = mkTask('t', 'a', '반납', { status: 'done', done_on: TODAY });
  for (const preview of [false, true]) {
    const rail = (selected: string | null, tasks = [done], items = folders) => {
      const html = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: preview },
        React.createElement(FolderRail, { folders: items, tasks, repeats: [], day: TODAY, selected, open: () => {} })));
      return [...html.matchAll(/<button[^>]*data-tu-folder-target="([^"]+)"[^>]*>/g)]
        .map(m => m[1] + (m[0].includes('aria-current="page"') ? '*' : ''));
    };
    assert.deepEqual(rail('a', [mkTask('t', 'a', '반납')]), ['a*', 'b']);
    assert.deepEqual(rail('a'), ['b', 'a*'], '마지막 할 일을 끝내면 맨 뒤로');
    assert.deepEqual(rail('c'), ['b', 'c*']);
    assert.deepEqual(rail('c', [], [folders[2]]), ['c*'], '기본 목록이 비어도 선택 표시');
    assert.deepEqual(rail('b'), ['b*']);
    assert.deepEqual(rail(null), ['b']);
    assert.deepEqual(rail('d'), ['b'], '삭제된 폴더 제외');
  }
});

test('목록 화면: 3줄 카드에 내부 버튼 없음, 📌 고정, 막 끝남 한 줄, 끝난 일 접힘, 빈 폴더 안내', () => {
  const folders = [
    mkFolder('f1', '회사 일', { pinned: true }),
    mkFolder('f2', '블로그'),
    mkFolder('f3', '막 끝난 일'),
    mkFolder('f4', '오래전 끝난 일'),
  ];
  const tasks = [
    mkTask('t1', 'f1', '회의록 정리', { do_date: TODAY }),
    mkTask('t2', 'f1', '밀린 일', { do_date: '2026-11-23' }),
    mkTask('t3', 'f1', '끝낸 일', { status: 'done', done_on: TODAY }),
    mkTask('t4', 'f3', '완료', { status: 'done', done_on: '2026-11-24' }),
    mkTask('t5', 'f4', '옛날 완료', { status: 'done', done_on: '2026-11-10' }),
  ];
  const html = renderToStaticMarkup(React.createElement(FolderJourneyList, {
    store: makeStore(folders, tasks),
    folders,
    tasks,
    today: TODAY,
    selected: null,
    sort: '순서',
    completed: false,
    setCompleted: () => {},
    open: () => {},
    myFlowCount: 2,
    onOpenFlowHub: () => {},
  }));

  assert.ok(html.includes(' · 내 Flow 2 · 만들기"'), '메뉴 2차: the one Flow 열기 says how many Flows are mine');
  assert.ok(!html.includes('내가 낸 Flow'));
  assert.ok(html.includes('내 폴더 2'));
  assert.ok(html.includes('📌 회사 일'));
  assert.ok(html.includes('밀린 일 1'));
  assert.ok(html.includes('최근 7일 1개'));
  assert.ok(html.includes('회의록 정리 (오늘)'));
  assert.ok(html.includes('할 일을 더 써 보세요'));
  assert.ok(html.includes('끝남 · 돌아보기 ›'));
  assert.ok(html.includes('끝난 일 1'));
  // Every card is a single <button> with no nested <button> inside it
  const cards = html.match(/<button[^>]*data-v4-folder-card="[^"]*"[^>]*>[\s\S]*?<\/button>/g) ?? [];
  assert.equal(cards.length, 2);
  for (const card of cards) {
    assert.equal((card.match(/<button/g) ?? []).length, 1, 'no nested buttons inside list card');
  }
});

test('목록 화면 v1: 가져온 Flow 폴더는 따라 하는 Flow 구역(한 줄 설명 · 기준일 · 다음 할 일), 내 폴더는 처음 7개', () => {
  const folders = [
    ...Array.from({ length: 8 }, (_, i) => mkFolder('m' + i, '폴더 ' + i)),
    mkFolder('fl', '영유아 예방접종', { source: { import_id: 'imp-1' }, ext: { baseName: '아기 생일' } }),
  ];
  const tasks = [
    ...folders.slice(0, 8).map(f => mkTask('t-' + f.id, f.id, f.title + ' 할 일')),
    mkTask('t-fl', 'fl', '1차 접종', { do_date: TODAY }),
  ];
  const run = {
    id: 'imp-1', folderId: 'fl', flowId: 'flow-1', versionId: 'v1', anchor: '2026-11-20', pausedAt: null, pushChoice: null, seq: 1,
    undone: false, canRepeat: true, items: [],
    flow: { title: '영유아 예방접종', summary: '생일부터 세는 접종과 검진', authorLabel: '', source: { kind: 'official', label: '', url: '' },
      anchor: 'first', steps: [], flowId: 'flow-1', versionId: 'v1', number: 1, publishedAt: '2026-11-01' },
  } as unknown as NonNullable<Parameters<typeof FolderJourneyList>[0]['imports']>[number];
  const html = renderToStaticMarkup(React.createElement(FolderJourneyList, {
    store: makeStore(folders, tasks), folders, tasks, today: TODAY, imports: [run], selected: null, sort: '순서',
    completed: false, setCompleted: () => {}, open: () => {}, myFlowCount: 0, onOpenFlowHub: () => {},
  }));
  assert.ok(html.includes('내 폴더 8'));
  assert.ok(html.includes('폴더 1개 더 보기 ›'));
  assert.equal((html.match(/data-v4-folder-card="m/g) ?? []).length, 7, 'first 7 of 내 폴더');
  const flowAt = html.indexOf('따라 하는 Flow 1');
  assert.ok(flowAt > html.indexOf('내 폴더 8'));
  const flowCard = html.slice(html.indexOf('data-journey-following="fl"'));
  assert.ok(html.indexOf('data-journey-following="fl"') > flowAt);
  assert.ok(flowCard.includes('생일부터 세는 접종과 검진'));
  assert.ok(flowCard.includes('아기 생일 11/20 기준'));
  assert.ok(flowCard.includes('1차 접종'));
  assert.ok(html.indexOf('>Flow 열기 ›<') < html.indexOf('data-journey-following="fl"'), '메뉴 2차: the one Flow button is on the 내 폴더 head');
});

test('폴더를 연 화면 v1: 반복 규칙 상자 → 하는 중 → 다음 할 일 날짜 묶음(오늘·이번 주만 펼침, 모두 펼치기) 순서', () => {
  const folder = mkFolder('f1', '회사 일');
  const day = (d: number) => '2026-11-' + String(d).padStart(2, '0');
  const tasks = [
    ...[25, 25, 25].map((d, i) => mkTask('today' + i, 'f1', '오늘 일 ' + i, { do_date: day(d) })),
    ...[26, 27, 28, 29, 29].map((d, i) => mkTask('week' + i, 'f1', '이번 주 일 ' + i, { do_date: day(d) })),
    mkTask('next0', 'f1', '다음 주 일', { do_date: '2026-12-01' }),
    mkTask('month0', 'f1', '이달 끝 일', { do_date: '2026-11-30' }),
    mkTask('later0', 'f1', '날짜 없는 일', { do_unit: 'none', do_date: null }),
    mkTask('later1', 'f1', '내년 일', { do_date: '2027-02-01' }),
    mkTask('ong', 'f1', '책 읽기', { do_date: day(24), ext: { ongoing: { mode: 'active', started_on: day(22), active_since: day(22) } } }),
  ];
  const repeats = [{
    id: 'r1', folder_id: 'f1', title: '물 마시기', memo: null, time: null, checklist: [], rule: { freq: 'daily' },
    start_date: '2026-11-01', ends: { kind: 'none' }, notify_off: false, stopped_on: null, prev_repeat_id: null, ext: {},
    delete_batch: null, origin: null, groups: {}, seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  }] as unknown as TuRepeat[];
  const store = { ...makeStore([folder], tasks), getRepeats: () => repeats } as TuStore;
  const html = renderToStaticMarkup(React.createElement(FolderJourneyDetail, {
    folder, store, tasks, today: TODAY, flows: null, sourceLink: null, authorDeleted: false,
    openFolder: () => {}, openFullList: () => {}, flowSheetOpen: false, setFlowSheetOpen: () => {},
  }));
  const order = ['반복 1', 'data-journey-repeat-box', '매일 물 마시기', '하는 중 1', '책 읽기', '4일째', '다음 할 일 13', '모두 펼치기',
    'data-journey-group="today"', 'data-journey-group="week"', '이번 주 2개 더 ›', 'data-journey-group="nextWeek"',
    '다음 주 <em>2</em>', 'data-journey-group="later"', '나중 <em>2</em>', '날짜별로 보기 ›', '할 일 쓰기'].map(t => html.indexOf(t));
  assert.ok(order.every(i => i >= 0), html);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  // 13 = 11 tasks + the repeat's next round; 하는 중 is its own section, not in 다음 할 일.
  assert.ok(html.includes('물 마시기') && html.includes('오늘 일 0') && html.includes('이번 주 일 2'));
  assert.ok(!html.includes('이번 주 일 3'), '이번 주 shows 3, then N개 더');
  assert.ok(!html.includes('다음 주 일') && !html.includes('이달 끝 일') && !html.includes('날짜 없는 일'), 'later groups start folded');
  assert.equal((html.match(/data-journey-next-item="ong"/g) ?? []).length, 1);
});

test('연 화면과 Flow 고치기 화면: 시안 문구와 순서 일치 (공개 버튼 없음)', () => {
  const folder = mkFolder('f1', '회사 일', { end_date: '2026-11-22' });
  const tasks = [
    mkTask('t1', 'f1', '회의록 정리', { do_date: TODAY }),
    mkTask('t2', 'f1', '주간 보고 정리', { status: 'done', done_on: '2026-11-25' }),
  ];
  const owned: OwnedFlow = {
    id: 'flow-00000000-0000-4000-8000-000000000001',
    folderId: 'f1',
    seq: 2,
    archived: false,
    published: null,
    draft: {
      versionId: 'fver-00000000-0000-4000-8000-000000000001',
      number: 1,
      savedAt: '2026-11-20T01:00:00Z',
      title: '회사 일',
      summary: '',
      authorLabel: '',
      source: { kind: 'mine', label: '', url: '' },
      anchor: 'first',
      steps: [{
        id: 'step-1', title: '회의록 정리', description: '', completion: '', sourceUrl: '', caution: '',
        when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null,
      }],
    },
  };
  const fakeFlows = {
    base: '/alpha/f' as const,
    state: null,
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

  const openHtml = renderToStaticMarkup(React.createElement(FolderJourneyDetail, {
    folder,
    store: makeStore([folder], tasks),
    tasks,
    today: TODAY,
    flows: fakeFlows,
    owned,
    sourceLink: null,
    authorDeleted: false,
    openFolder: () => {},
    openFullList: () => {},
    flowSheetOpen: false,
    setFlowSheetOpen: () => {},
  }));
  // 폴더를 연 화면 v1: 이름 · 뱃지 · 최근 7일 → 정리 줄 → 다음 할 일 → 쓰는 줄 → 지금까지 한 것; Flow 줄은 ⋯ 메뉴로 (답 10).
  const openOrder = [
    '기한 지남 · 11/22',
    '최근 7일 1개',
    '기한이 3일 지났어요. 남은 일 1개',
    '기한 미루기',
    '여기서 끝내기',
    '다음 할 일 1',
    '회의록 정리',
    '할 일 쓰기',
    '지금까지 한 것',
  ].map(label => openHtml.indexOf(label));
  assert.ok(openOrder.every(i => i >= 0), openHtml);
  assert.deepEqual([...openOrder].sort((a, b) => a - b), openOrder);
  assert.ok(!openHtml.includes('Flow 고치기') && !openHtml.includes('이 폴더를 Flow로 만들기'), 'Flow rows live in the ⋯ menu');
  assert.ok(openHtml.includes('data-journey-fab=""'), 'phone: + is the round button');
  assert.ok(openHtml.includes('data-tu-line="t1"'), 'rows can be chosen with the shared 고르기 bar');

  const editHtml = renderToStaticMarkup(React.createElement(FolderJourneyFlowSheet, {
    folder,
    owned,
    store: makeStore([folder], tasks),
    flows: fakeFlows,
    tasks,
    repeats: [],
    occurrences: [],
    today: TODAY,
    openFolder: () => {},
    close: () => {},
  }));
  assert.ok(editHtml.includes('11/20 저장'));
  assert.ok(editHtml.includes('저장하면 이 Flow 하나가 바뀌어요. 이전 저장은 남지 않아요.'));
  assert.ok(editHtml.includes('그 뒤 기록 1개 넣기'));
  assert.ok(editHtml.includes('시작하는 날에서 며칠째'));
  assert.ok(editHtml.includes('1일째'));
  assert.ok(editHtml.includes('이 Flow로 새 폴더 만들기'));
  assert.ok(editHtml.includes('>저장<'));
  assert.ok(!editHtml.includes('공개하기'), 'no publish button in stage 1');
});

test('날짜별 목록: "‹ 요약 보기"가 스크롤 영역([data-tu-pane]) 바깥 위에 있어 넓은 화면 편집 도구에 가려지지 않는다', () => {
  const html = renderToStaticMarkup(React.createElement(FolderDateListShell, {
    title: '회사 일',
    onBack: () => {},
  }, React.createElement('div', { 'data-tu-line': 't1' }, '편집 줄')));

  const backIdx = html.indexOf('data-journey-back-summary=""');
  const paneIdx = html.indexOf('data-tu-pane=""');
  const scrollIdx = html.indexOf('data-tu-scroll="folder"');
  const lineIdx = html.indexOf('data-tu-line="t1"');
  assert.ok(backIdx >= 0 && paneIdx > backIdx && scrollIdx > backIdx && lineIdx > paneIdx, html);
  assert.ok(html.includes('‹ 요약 보기'));
  assert.ok(html.includes('회사 일 · 날짜별 목록'));

  // Wide split layout is scoped to >=700px (matching LineBoard) so phone layout stays unchanged.
  const css = fs.readFileSync(path.join(__dirname, '../today/TuTodayV4.module.css'), 'utf8');
  assert.match(css, /@media \(min-width: 700px\)[\s\S]*fpageFull[\s\S]*fpageScroll/);
});

test('날짜별 목록: 편집 중 "‹ 요약 보기" 클릭 시 먼저 닫기 버튼/blur로 편집을 끝낸 뒤 요약으로 돌아간다', () => {
  // 1. LineBoard mounted: clicks "닫기" (data-board-key done) first, which blurs the line field; does not double-blur.
  const log1: string[] = [];
  let active1: Element | null = {
    closest: (sel: string) => (sel === '[data-tu-line]' ? ({} as Element) : null),
    blur: () => { log1.push('field-blur'); active1 = null; },
  } as unknown as Element;
  const doneButton = {
    click: () => {
      log1.push('done-click');
      (active1 as unknown as { blur: () => void } | null)?.blur();
    },
  };
  const container1 = {
    querySelector: (sel: string) => (sel === '[data-tu-line-board] button[data-board-key="done"]' ? doneButton : null),
    contains: (node: Node | null) => node === active1,
  } as unknown as HTMLElement;
  finishFolderLineEdit(container1, () => active1);
  log1.push('back');
  assert.deepEqual(log1, ['done-click', 'field-blur', 'back']);

  // 2. Active line field without LineBoard (e.g. memo / past line / sheet input): blurs directly.
  const log2: string[] = [];
  const active2 = {
    closest: (sel: string) => (sel === '[data-tu-line]' ? ({} as Element) : null),
    blur: () => { log2.push('direct-blur'); },
  } as unknown as Element;
  const container2 = {
    querySelector: () => null,
    contains: (node: Node | null) => node === active2,
  } as unknown as HTMLElement;
  finishFolderLineEdit(container2, () => active2);
  log2.push('back');
  assert.deepEqual(log2, ['direct-blur', 'back']);

  // 3. Focus outside the folder detail container: leaves unrelated element alone.
  const log3: string[] = [];
  const outside = {
    closest: () => ({} as Element),
    blur: () => { log3.push('outside-blur'); },
  } as unknown as Element;
  const container3 = {
    querySelector: () => null,
    contains: () => false,
  } as unknown as HTMLElement;
  finishFolderLineEdit(container3, () => outside);
  assert.deepEqual(log3, []);
});

test('Flow 초안 시트: 다른 기기 저장 감지, 최신 단계 재불러오기, 내가 고친 것 목록 및 baseOwned 고정 검증', () => {
  const step = (id: string, title: string, offset: number) => ({
    id, title, description: '', completion: '', sourceUrl: '', caution: '',
    when: { unit: 'day' as const, offset }, time: null, dueOffset: null, subchecks: [], repeat: null,
  });
  const baseDraft = {
    title: '회사 일', summary: '', authorLabel: '', source: { kind: 'mine' as const, label: '', url: '' }, anchor: 'first' as const,
    steps: [step('s1', '첫째 단계', 0), step('s2', '둘째 단계', 1)],
  };
  const v200: OwnedFlow = {
    id: 'flow-00000000-0000-4000-8000-000000000001',
    folderId: 'f1',
    seq: 200,
    archived: false,
    published: null,
    draft: { ...baseDraft, versionId: 'fver-00000000-0000-4000-8000-000000000001', number: 1, savedAt: '2026-11-25T01:00:00Z' },
  };
  const v202: OwnedFlow = {
    ...v200,
    seq: 202,
    draft: {
      ...v200.draft!,
      steps: [step('s1', '첫째 단계', 0), step('s2', 'B가 바꾼 둘째', 1)],
      savedAt: '2026-11-25T02:00:00Z',
    },
  };

  assert.equal(FLOW_REMOTE_CHANGED_TEXT, '다른 기기에서 이 Flow를 고쳤어요');
  assert.equal(hasDraftMoved(v200, v200), false);
  assert.equal(hasDraftMoved(v200, v202), true);
  assert.equal(hasDraftMoved(undefined, v200), true);
  assert.equal(hasDraftMoved(v200, undefined), true);

  const editedByA = {
    ...baseDraft,
    steps: [step('s1', 'A가 바꾼 첫째', 0), step('s2', '둘째 단계', 1), step('s3', '새 단계', 2)],
  };
  assert.deepEqual(diffDraftEdits(baseDraft, editedByA), [
    '단계 이름 · 첫째 단계 → A가 바꾼 첫째',
    '단계 추가 · 새 단계',
  ]);

  const rec = reconcileRemoteDraft({
    baseOwned: v200,
    currentOwned: v202,
    opened: baseDraft,
    draft: editedByA,
    fallbackDraft: () => baseDraft,
  });
  assert.equal(rec.moved, true);
  assert.equal(rec.nextBaseOwned?.seq, 202);
  assert.deepEqual(rec.nextDraft.steps.map(st => st.title), ['첫째 단계', 'B가 바꾼 둘째']);
  assert.deepEqual(rec.edits, ['단계 이름 · 첫째 단계 → A가 바꾼 첫째', '단계 추가 · 새 단계']);

  // Verify sheet saves against frozen baseOwned (never prop owned) and displays conflict notice & 내가 고친 것.
  const partsSrc = fs.readFileSync(path.join(__dirname, 'FolderJourneyParts.tsx'), 'utf8');
  assert.match(partsSrc, /flows\.saveDraft\(folder\.id,\s*payload,\s*baseOwned/);
  assert.ok(partsSrc.includes('내가 고친 것'));
  assert.ok(partsSrc.includes('data-journey-flow-conflict=""'));
  const providerSrc = fs.readFileSync(path.join(__dirname, '../flows/FlowProvider.tsx'), 'utf8');
  assert.ok(!providerSrc.includes('const target=owned??snapshot.current'));
  assert.match(providerSrc, /if\(!owned&&snapshot\.current\?\.flows\.some\([\s\S]*?await load\(\);[\s\S]*?onError\?\.\('stale'\);/);
});

/** Collect every React element matching a predicate in a rendered element tree. */
function findElements(
  node: React.ReactNode,
  pred: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  out: React.ReactElement<Record<string, unknown>>[] = [],
): React.ReactElement<Record<string, unknown>>[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, pred, out);
    return out;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (pred(el)) out.push(el);
  if (el.props && 'children' in el.props) findElements(el.props.children as React.ReactNode, pred, out);
  return out;
}

/** Run a function component once with minimal React hook stubs so we can inspect & invoke click handlers directly. */
function renderTreeWithCtx<P>(Comp: (props: P) => React.ReactNode, props: P): React.ReactNode {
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

test('B. 여정판 "지금까지 한 것": 펼친 날의 끝낸 할 일 탭 -> 해당 task로 자세히 열기, 반복 회차 탭 -> 반복 자세히 열기', () => {
  const folder = mkFolder('f1', '건강');
  const tasks = [
    mkTask('task-done-1', 'f1', '아침 스트레칭', { status: 'done', do_date: '2026-11-23', done_on: '2026-11-23', seq: 7 }),
    mkTask('task-done-2', 'f1', '저녁 산책', { status: 'done', do_date: '2026-11-23', done_on: '2026-11-23', seq: 9 }),
    mkTask('task-done-single', 'f1', '물병 씻기', { status: 'done', do_date: '2026-11-22', done_on: '2026-11-22', seq: 4 }),
  ];
  const repeat: TuRepeat = {
    id: 'repeat-00000000-0000-4000-8000-000000000001',
    title: '영양제 먹기',
    memo: null,
    folder_id: 'f1',
    time: null,
    checklist: [],
    rule: { freq: 'daily' },
    start_date: '2026-11-01',
    ends: { kind: 'none' },
    notify_off: false,
    stopped_on: null,
    prev_repeat_id: null,
    seq: 2,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    deleted_at: null,
    delete_batch: null,
    origin: null,
    ext: {},
    groups: {},
  };
  const occ: TuOccurrence = {
    repeat_id: repeat.id,
    day: '2026-11-23',
    status: 'done',
    percent: 100,
    time: null,
    done_on: '2026-11-23',
    title_snapshot: '영양제 먹기',
    done_item_ids: [],
    detached_task_id: null,
    memo: null,
    ext: {},
    at_ms: Date.parse('2026-11-23T09:00:00Z'),
    device_id: 'device-1',
    seq: 3,
    created_at: '2026-11-23T09:00:00Z',
    updated_at: '2026-11-23T09:00:00Z',
    deleted_at: null,
  };
  const store = {
    ...makeStore([folder], tasks),
    getRepeats: () => [repeat],
    getOccurrences: () => [occ],
  } as unknown as TuStore;

  const openedTasks: string[] = [];
  const openedRepeats: Array<{ repeatId: string; day: string }> = [];

  const tree = renderTreeWithCtx(FolderJourneyDetail, {
    folder,
    store,
    tasks,
    today: TODAY,
    flows: null,
    sourceLink: null,
    authorDeleted: false,
    openFolder: () => {},
    openFullList: () => {},
    flowSheetOpen: false,
    setFlowSheetOpen: () => {},
    initialOpenDoneDays: ['2026-11-23'],
    onOpenTask: id => openedTasks.push(id),
    onOpenRepeat: target => openedRepeats.push(target),
  });

  const btnByItem = (itemId: string) =>
    findElements(tree, el => el.type === 'button' && el.props['data-journey-history-item'] === itemId)[0];

  const btn1 = btnByItem('task-done-1');
  const btn2 = btnByItem('task-done-2');
  const btnSingle = btnByItem('task-done-single');
  const btnRep = btnByItem(`${repeat.id}|2026-11-23`);
  assert.ok(btn1 && btn2 && btnSingle && btnRep, 'all done tasks and repeat occurrence render as tappable buttons');

  (btn1.props.onClick as () => void)();
  (btn2.props.onClick as () => void)();
  (btnSingle.props.onClick as () => void)();
  (btnRep.props.onClick as () => void)();

  assert.deepEqual(openedTasks, ['task-done-1', 'task-done-2', 'task-done-single']);
  assert.deepEqual(openedRepeats, [{ repeatId: repeat.id, day: '2026-11-23' }]);

  // Past-dated done task opens 자세히 with editable 언제 (not locked) and "끝냄 취소" button
  assert.equal(whenLockedInDetail({ do_unit: 'day', do_date: '2026-11-23', status: 'done' }, TODAY), false);
  assert.equal(whenLockedInDetail({ do_unit: 'day', do_date: '2026-11-23', status: 'open' }, TODAY), true);

  const detailHtml = renderToStaticMarkup(
    React.createElement(
      PreviewContext.Provider,
      { value: true },
      React.createElement(
        TaskActionsProvider,
        {
          store,
          children: React.createElement(TaskDetail, {
            store,
            id: 'task-done-1',
            today: TODAY,
            backLabel: '폴더',
          }),
        },
      ),
    ),
  );
  assert.ok(detailHtml.includes('data-v4-uncheck=""') && detailHtml.includes('끝냄 취소'), 'TaskDetail shows 끝냄 취소 for done tasks');
  assert.ok(!detailHtml.includes('data-v4-when-locked=""'), 'done task date is editable in 자세히');
});

test('B. 끝냄 취소: 기존 task.set(done) + base 명령 생성, kept-other 규칙, store 적용 및 되돌리기(undo) 검증', async () => {
  // 1. Command shape and kept-other rule via decide()
  const now = Date.UTC(2026, 10, 25, 12);
  const doneRow = mkTask(newTaskId(), 'f1', '끝낸 할 일', {
    status: 'done',
    percent: 100,
    do_date: '2026-11-23',
    done_on: '2026-11-23',
    seq: 5,
    groups: { done: { s: 5, t: now - 1000, d: 'device-1' } },
  });
  const op = buildUncheckTaskOp(doneRow, now);
  assert.equal(op.kind, 'task.set');
  assert.equal(op.group, 'done');
  assert.equal(op.id, doneRow.id);
  assert.equal(op.base, 5, 'carries observed task seq as base');
  assert.deepEqual(op.value, { status: 'open', percent: 0, done_on: null });

  const applied = decide(doneRow, op, 'device-1', now, null);
  assert.equal(applied.result, 'applied');
  assert.equal(applied.row?.status, 'open');
  assert.equal(applied.row?.done_on, null);

  // Another device wrote done later than base with a newer timestamp -> kept-other
  const newerOther: TuTask = {
    ...doneRow,
    seq: 8,
    groups: { done: { s: 8, t: now + 5000, d: 'device-2' } },
  };
  const kept = decide(newerOther, op, 'device-1', now, null);
  assert.equal(kept.result, 'kept-other');

  // 2. Real store round-trip: uncheck + undo restores done state
  const store = await createTuStore({
    owner: 'synthetic-folder-history-uncheck',
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    now: () => now,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: () => null, setItem() {}, removeItem() {} },
    tabs: {},
  });
  try {
    const id = newTaskId();
    await store.putTask(id, { title: '회의록 정리', sort_key: 'A', do_unit: 'day', do_date: '2026-11-23' });
    await store.setDone(id, true, '2026-11-23');
    const before = store.getTask(id)!;
    assert.equal(before.status, 'done');
    assert.equal(before.done_on, '2026-11-23');

    const uncheckOp = buildUncheckTaskOp(before, now + 10);
    assert.equal(uncheckOp.base, before.seq);
    await store.commitOps([uncheckOp]);
    const reopened = store.getTask(id)!;
    assert.equal(reopened.status, 'open');
    assert.equal(reopened.percent, 0);
    assert.equal(reopened.done_on, null);

    await store.undo({ firstOpId: uncheckOp.opId });
    const restored = store.getTask(id)!;
    assert.equal(restored.status, 'done');
    assert.equal(restored.percent, 100);
    assert.equal(restored.done_on, '2026-11-23');

    // Verify clicking TaskDetail's "끝냄 취소" button commits task.set(done) with base, emits undo snackbar, and undo restores done
    const snacks: Array<{ text: string; undo?: { firstOpId: string } }> = [];
    const prevWin = (globalThis as { window?: unknown }).window;
    const prevCE = (globalThis as { CustomEvent?: unknown }).CustomEvent;
    class FakeCustomEvent<T = unknown> {
      type: string;
      detail: T;
      constructor(type: string, init?: { detail?: T }) {
        this.type = type;
        this.detail = init?.detail as T;
      }
    }
    (globalThis as { CustomEvent?: unknown }).CustomEvent = FakeCustomEvent;
    (globalThis as { window?: unknown }).window = {
      dispatchEvent: (ev: { type?: string; detail?: { text: string; undo?: { firstOpId: string } } }) => {
        if (ev.type === SNACK_EVENT && ev.detail) snacks.push(ev.detail);
      },
    };
    const origUseContext = (React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
    }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    try {
      const fakeActions = {
        openMenu: () => {}, childOf: null, memoId: null, closeMemo: () => {},
        removeFolder: async () => false, beginSelect: () => {}, selecting: false, picking: false,
        selected: new Set<string>(), moveGroup: () => {}, modal: false, detail: id,
        openDetail: () => {}, closeDetail: () => {}, setPercentFor: () => {},
        transfer: () => {}, remove: () => {},
      };
      const prevH = origUseContext?.H;
      if (origUseContext) {
        origUseContext.H = {
          useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
          useMemo: (fn: () => unknown) => fn(),
          useCallback: (fn: unknown) => fn,
          useRef: (init: unknown) => ({ current: init }),
          useEffect: () => {},
          useLayoutEffect: () => {},
          useContext: () => fakeActions,
          useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
        };
      }
      let detailTree: React.ReactNode;
      try {
        detailTree = TaskDetail({ store, id, today: TODAY, backLabel: '폴더' });
      } finally {
        if (origUseContext) origUseContext.H = prevH;
      }
      const uncheckBtn = findElements(detailTree, el => el.type === 'button' && 'data-v4-uncheck' in el.props)[0];
      assert.ok(uncheckBtn, 'TaskDetail renders data-v4-uncheck button');
      (uncheckBtn.props.onClick as () => void)();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(store.getTask(id)?.status, 'open');
      assert.equal(store.getTask(id)?.done_on, null);
      assert.equal(snacks.length, 1);
      assert.ok(snacks[0].text.includes('다시 남은 일로 돌렸어요'));
      assert.ok(snacks[0].undo?.firstOpId, 'undo snack carries firstOpId');
      await store.undo(snacks[0].undo);
      assert.equal(store.getTask(id)?.status, 'done');
      assert.equal(store.getTask(id)?.done_on, '2026-11-23');
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
      if (prevCE === undefined) delete (globalThis as { CustomEvent?: unknown }).CustomEvent;
      else (globalThis as { CustomEvent?: unknown }).CustomEvent = prevCE;
    }
  } finally {
    store.close();
  }
});

test('r3 P2: 끝냄 취소 후 같은 할 일에 메모를 저장해도 이전 알림의 되돌리기가 메모를 유지한 채 완료 상태·원래 완료일·기록을 복원한다', async t => {
  let clock = Date.UTC(2026, 10, 26, 4, 13, 0);
  // ringTask stamps the record day with localToday() from the wall clock; freeze only Date at this test's clock
  // so the server's day + 1 guard does not reject it once the real date moves on. t.mock resets after the test.
  t.mock.timers.enable({ apis: ['Date'], now: clock });
  const owner = 'synthetic-progress-uncheck-undo-memo';
  const server = new TuMemoryBackend([owner], () => clock);
  const log: TuRequest[] = [];
  const open = { exists: true, state: 'moved' as const, epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
  const makeClient = () => createTuStore({
    owner,
    database: memoryDatabase({ durable: true }),
    autoSync: false,
    now: () => clock,
    open,
    storage: { getItem: () => null, setItem() {}, removeItem() {} },
    tabs: {},
    wait: async () => {},
    online: () => true,
    transport: async req => { log.push(req); return server.handle(owner, req); },
  });
  const store = await makeClient();
  const snacks: Array<{ text: string; undo?: TuCommandUndoTarget | 'last' }> = [];
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevCE = (globalThis as { CustomEvent?: unknown }).CustomEvent;
  class FakeCustomEvent<T = unknown> {
    type: string;
    detail: T;
    constructor(type: string, init?: { detail?: T }) {
      this.type = type;
      this.detail = init?.detail as T;
    }
  }
  (globalThis as { CustomEvent?: unknown }).CustomEvent = FakeCustomEvent;
  (globalThis as { window?: unknown }).window = {
    dispatchEvent: (ev: { type?: string; detail?: { text: string; undo?: TuCommandUndoTarget | 'last' } }) => {
      if (ev.type === SNACK_EVENT && ev.detail) snacks.push(ev.detail);
    },
  };
  try {
    // 1. Done progress task (goal 100%, done_on 2026-11-20) from folder history, synced to server
    const id = newTaskId();
    await store.putTask(id, { title: '진행률 끝냄 취소 합성', sort_key: 'A', do_unit: 'day', do_date: '2026-11-20' });
    await store.commitOps([{
      kind: 'task.set', group: 'extra', id, opId: newOpId(), at: clock, base: store.getTask(id)!.seq,
      value: { own_values: { goal: { target: 100, unit: '%' } } },
    }]);
    await store.commitOps([{
      kind: 'record.put', id, opId: newOpId(), at: clock + 1, base: store.getTask(id)!.seq,
      day: '2026-11-20', percent: 100, end: 'full',
    }]);
    await store.flush();
    assert.equal(store.getTask(id)?.status, 'done');
    assert.equal(store.getTask(id)?.done_on, '2026-11-20');
    assert.equal(store.getTask(id)?.memo, null);
    const recordsBefore = store.getDayRecords(id).map(r => ({ day: r.day, percent: r.percent, done_kind: r.done_kind }));
    assert.deepEqual(recordsBefore, [{ day: '2026-11-20', percent: 100, done_kind: 'full' }]);

    // 2. Press "끝냄 취소" (progress branch: RecordSlots.ringTask), flush
    clock += 1000;
    await ringTask(store, id);
    await store.flush();
    assert.equal(store.getTask(id)?.status, 'open');
    assert.equal(store.getTask(id)?.done_on, null);
    assert.equal(snacks.length, 1);
    const cancelUndo = snacks[0].undo;
    if (!cancelUndo || cancelUndo === 'last' || typeof cancelUndo.firstOpId !== 'string') {
      assert.fail('progress cancel notice must carry its exact firstOpId, never "last"');
    }

    // 3. Save a memo on the SAME task, flush
    clock += 1000;
    const savedMemo = '끝냄 취소 후 별도로 저장한 합성 메모';
    await store.setMemo(id, savedMemo);
    await store.flush();
    assert.equal(store.getTask(id)?.memo, savedMemo);
    assert.equal(store.getTask(id)?.status, 'open');

    // 4. Press the old notice's "되돌리기": must preserve memo AND restore done + original done_on + records
    clock += 1000;
    assert.equal(store.canUndoCommand(cancelUndo), true);
    const logBeforeUndo = log.length;
    await store.undo(cancelUndo);
    assert.equal(store.getTask(id)?.memo, savedMemo, 'optimistic undo preserves later memo');
    assert.equal(store.getTask(id)?.status, 'done', 'optimistic undo restores done status');
    assert.equal(store.getTask(id)?.done_on, '2026-11-20', 'optimistic undo restores original done_on');

    await store.flush();
    assert.equal(store.getHeld().length, 0);
    assert.equal(store.getStatus().state, 'saved');
    assert.equal(store.getTask(id)?.memo, savedMemo, 'memo saved after 끝냄 취소 stays after server sync');
    assert.equal(store.getTask(id)?.status, 'done', 'status returns to done after server sync');
    assert.equal(store.getTask(id)?.percent, 100);
    assert.equal(store.getTask(id)?.done_on, '2026-11-20', 'original done_on is restored after server sync');
    assert.deepEqual(
      store.getDayRecords(id).map(r => ({ day: r.day, percent: r.percent, done_kind: r.done_kind })),
      recordsBefore,
      'temporary day record from cancel is removed and original day record is restored',
    );
    const undoOps = log
      .slice(logBeforeUndo)
      .filter((req): req is Extract<TuRequest, { kind: 'apply' }> => req.kind === 'apply')
      .flatMap(req => req.batch.commands.flatMap(c => c.ops));
    assert.equal(undoOps.length, 1);
    assert.equal(undoOps[0].kind, 'record.put');
    assert.equal(undoOps[0].kind === 'record.put' ? undoOps[0].undoOf : undefined, cancelUndo.firstOpId);

    // Reload from server confirms persisted state
    const reloaded = await makeClient();
    try {
      await reloaded.flush();
      assert.equal(reloaded.getTask(id)?.memo, savedMemo);
      assert.equal(reloaded.getTask(id)?.status, 'done');
      assert.equal(reloaded.getTask(id)?.done_on, '2026-11-20');
    } finally {
      reloaded.close();
    }

    // 5. Plain check task: "끝냄 취소" -> save memo on same task -> old notice's "되돌리기" keeps memo and restores done + done_on
    const plainId = newTaskId();
    await store.putTask(plainId, { title: '일반 끝냄 취소 합성', sort_key: 'B', do_unit: 'day', do_date: '2026-11-20' });
    await store.setDone(plainId, true, '2026-11-20');
    await store.flush();
    assert.equal(store.getTask(plainId)?.done_on, '2026-11-20');

    clock += 1000;
    const plainUncheck = buildUncheckTaskOp(store.getTask(plainId)!, clock);
    await store.commitOps([plainUncheck]);
    await store.flush();
    assert.equal(store.getTask(plainId)?.status, 'open');
    assert.equal(store.getTask(plainId)?.done_on, null);

    clock += 1000;
    await store.setMemo(plainId, '일반 할 일 후속 메모');
    await store.flush();
    assert.equal(store.canUndoCommand({ firstOpId: plainUncheck.opId }), true);
    clock += 1000;
    await store.undo({ firstOpId: plainUncheck.opId });
    await store.flush();
    assert.equal(store.getTask(plainId)?.memo, '일반 할 일 후속 메모');
    assert.equal(store.getTask(plainId)?.status, 'done');
    assert.equal(store.getTask(plainId)?.percent, 100);
    assert.equal(store.getTask(plainId)?.done_on, '2026-11-20');

    // 6. Overlapping later record write on the same task MUST still block local undo
    clock += 1000;
    await ringTask(store, id); // cancel again
    await store.flush();
    const blockedUndo = snacks.at(-1)?.undo;
    if (!blockedUndo || blockedUndo === 'last') assert.fail('second cancel notice carries firstOpId');
    clock += 1000;
    await store.setProgress(id, 60, '2026-11-26');
    await store.flush();
    assert.equal(store.canUndoCommand(blockedUndo), false, 'later record write blocks older record undo');
    await assert.rejects(() => store.undo(blockedUndo), /되돌릴 수 없습니다/);
    assert.equal(store.getTask(id)?.percent, 60);

    // 7. Remote kept-other rule: if another device changes record state after cancel, undo respects kept-other and keeps local memo
    await store.commitOps([{
      kind: 'record.put', id, opId: newOpId(), at: ++clock, base: store.getTask(id)!.seq,
      day: '2026-11-20', percent: 100, end: 'full',
    }]);
    await store.flush();
    assert.equal(store.getTask(id)?.status, 'done');
    clock += 1000;
    await ringTask(store, id); // cancel
    await store.flush();
    const remoteCancelUndo = snacks.at(-1)?.undo;
    if (!remoteCancelUndo || remoteCancelUndo === 'last') assert.fail('cancel notice carries firstOpId');
    clock += 1000;
    await store.setMemo(id, '원격 경합 중 저장한 메모');
    await store.flush();

    // Peer device writes 50% on server before our device pulls
    server.handle(owner, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        batchId: newBatchId(),
        deviceId: 'peer-device',
        epoch: 1,
        cursor: 0,
        commands: [{
          cmdId: newCmdId(),
          ops: [{ kind: 'record.put', id, opId: newOpId(), at: clock + 500, base: 0, day: '2026-11-26', percent: 50 }],
        }],
      },
    });
    clock += 1000;
    await store.undo(remoteCancelUndo);
    await store.flush();
    assert.equal(store.getSyncNotice()?.kind, 'kept-other', 'remote record change wins via kept-other');
    assert.equal(store.getTask(id)?.status, 'open');
    assert.equal(store.getTask(id)?.percent, 50);
    assert.equal(store.getTask(id)?.memo, '원격 경합 중 저장한 메모');
    assert.equal(store.getHeld().length, 0);

    // 8. Verify RecordSlots has no remaining undo: 'last' notices
    const slotsSrc = fs.readFileSync(path.join(__dirname, '../today/record/RecordSlots.tsx'), 'utf8');
    assert.ok(!slotsSrc.includes("undo: 'last'"), 'RecordSlots never uses undo: last');
  } finally {
    if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWin;
    if (prevCE === undefined) delete (globalThis as { CustomEvent?: unknown }).CustomEvent;
    else (globalThis as { CustomEvent?: unknown }).CustomEvent = prevCE;
    store.close();
  }
});

test('Codex 합친 후보 r2 FIX 3: PC 폴더 안 달력은 바깥 자세히 칸이 열리면 빠진다 (달력·칸은 하나만)', () => {
  const folder = mkFolder('f1', '회사 일');
  const tasks = [mkTask('t1', 'f1', '합성 할 일 01', { do_date: TODAY })];
  const props = { folder, store: makeStore([folder], tasks), tasks, today: TODAY, flows: null, sourceLink: null, authorDeleted: false,
    openFolder: () => {}, openFullList: () => {}, flowSheetOpen: false, setFlowSheetOpen: () => {}, wide: true };
  const both = renderToStaticMarkup(React.createElement(FolderJourneyDetail, props));
  assert.ok(both.includes('회사 일 달력'), 'alone on PC: the folder\'s own calendar');
  const side = renderToStaticMarkup(React.createElement(FolderJourneyDetail, { ...props, calendar: false }));
  assert.ok(!side.includes('회사 일 달력') && side.includes('합성 할 일 01'), 'with 자세히 beside it: the list only');
  const css = fs.readFileSync(path.join(__dirname, 'FolderJourney.module.css'), 'utf8');
  assert.match(css, /\.stepTitle \{ flex: 1; min-width: 6em;/, 'a title never shrinks to nothing');
  // r3: the in-folder calendar only beside a list of at least 360px; it shrinks away (overflow hidden) instead of covering it.
  assert.match(css, /grid-template-columns: minmax\(360px, 1fr\) minmax\(0, 440px\)/);
  assert.match(css, /\.openWide \.openCal \{[^}]*min-width: 0; overflow: hidden;/);
  // On PC the right column stays (its folder-only calendar) and FoldersView turns the in-folder one off while it shows.
  const today = fs.readFileSync(path.join(__dirname, '../today/TuToday.tsx'), 'utf8');
  assert.match(today, /const sideOn=preview && wide && sideShown\(desktop\?'pc':'tablet',tab,activeDetail\);/);
  assert.match(today, /sideOpen=\{sideOn\}/);
  assert.match(fs.readFileSync(path.join(__dirname, 'FoldersView.tsx'), 'utf8'), /calendar=\{!sideOpen\}/);
});

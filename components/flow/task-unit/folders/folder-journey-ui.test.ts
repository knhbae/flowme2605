import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';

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

const TODAY = '2026-11-25';

function makeStore(folders: TuFolder[], tasks: TuTask[]): TuStore {
  return {
    deviceId: 'device-1',
    readOnly: false,
    getFolders: () => folders,
    getTasks: () => tasks,
    getTask: (id: string) => tasks.find(t => t.id === id),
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

  assert.ok(html.includes('data-flow-entry=""'));
  assert.ok(html.includes('예시 99 · 내 Flow 2 · 만들기'));
  assert.ok(!html.includes('내가 낸 Flow'));
  assert.ok(html.includes('진행 중 2'));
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

  const zeroFlowHtml = renderToStaticMarkup(React.createElement(FolderJourneyList, {
    store: makeStore(folders, tasks),
    folders,
    tasks,
    today: TODAY,
    selected: null,
    sort: '순서',
    completed: false,
    setCompleted: () => {},
    open: () => {},
    myFlowCount: 0,
    onOpenFlowHub: () => {},
  }));
  assert.ok(zeroFlowHtml.includes('data-flow-entry=""'));
  assert.ok(zeroFlowHtml.includes('예시 99 · 내 Flow 0 · 만들기'));
  assert.ok(!zeroFlowHtml.includes('내가 낸 Flow'));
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
  const openOrder = [
    '기한 지남 · 11/22',
    '11/20 저장',
    '그 뒤 기록 1개',
    'Flow 고치기',
    '이 Flow로 새 폴더 만들기',
    '기한이 3일 지났어요. 남은 일 1개',
    '기한 미루기',
    '여기서 끝내기',
    '다음 할 일',
    '+ 할 일',
    '남은 일 1개 ›',
    '지금까지 한 것',
  ].map(label => openHtml.indexOf(label));
  assert.ok(openOrder.every(i => i >= 0), openHtml);
  assert.deepEqual([...openOrder].sort((a, b) => a - b), openOrder);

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

test('날짜별 목록: 편집 중 "‹ 요약 보기" 클릭 시 먼저 완료 버튼/blur로 편집을 끝낸 뒤 요약으로 돌아간다', () => {
  // 1. LineBoard mounted: clicks "완료" first, which blurs the line field; does not double-blur.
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

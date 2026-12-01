import assert from 'node:assert/strict';
import test from 'node:test';
import catalogJson from '../authoring/catalog-v62.json';
import {
  CATALOG_COUNT,
  OFFICIAL_FILTER,
  indexCatalog,
  officialItems,
  searchCatalog,
  type CatalogItem,
} from '../authoring/catalog';
import { draftBox, type PlanDraft } from '../authoring/drafts';
import type { OwnedFlow } from '../flow/api';
import type { FlowDraft } from '../flow/types';
import type { TuFolder } from '../model/types';
import {
  countMyFlows,
  flowEntrySubtitle,
  mergeMyFlows,
  selectCatalogView,
} from './flow-hub';

const TODAY = '2026-11-26';
const NOW = Date.parse('2026-11-26T10:00:00+09:00');

function makeFolder(id: string, title: string, deleted_at: string | null = null): TuFolder {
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
    deleted_at,
  };
}

function makeSteps(count: number): FlowDraft['steps'] {
  return Array.from({ length: count }, (_, i) => ({
    id: `step-${i + 1}`,
    title: `단계 ${i + 1}`,
    description: '',
    completion: '',
    sourceUrl: '',
    caution: '',
    when: { unit: 'day' as const, offset: i },
    time: null,
    dueOffset: null,
    subchecks: [],
    repeat: null,
  }));
}

function makeOwned(id: string, folderId: string, title: string, savedAt: string, stepCount: number, over: Partial<OwnedFlow> = {}): OwnedFlow {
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
      steps: makeSteps(stepCount),
    },
    ...over,
  };
}

function makePlanDraft(id: string, text: string, updatedAt: number): PlanDraft {
  return {
    id,
    text,
    anchorDate: null,
    on: [],
    picks: {},
    from: null,
    createdAt: updatedAt - 1000,
    updatedAt,
  };
}

test('번들 카탈로그 99개 일치 및 공식 표시 N=0일 때 공식 필터·섹션 숨김, official:true 있으면 노출', () => {
  const catalog = catalogJson as CatalogItem[];
  assert.equal(catalog.length, CATALOG_COUNT, 'CATALOG_COUNT stays in sync with catalog-v62.json');
  assert.equal(officialItems(catalog).length, 0, 'no bundled item is marked official yet');

  const index0 = indexCatalog(catalog);
  const view0 = selectCatalogView(catalog, index0, '', null);
  assert.equal(view0.officialCount, 0);
  assert.equal(view0.showOfficialFilter, false);
  assert.equal(view0.officialSection.length, 0);
  assert.equal(view0.regularItems.length, 99);
  assert.equal(view0.totalMatches, 99);
  // Requesting OFFICIAL_FILTER while N = 0 falls back safely to regular list.
  const view0Filter = selectCatalogView(catalog, index0, '', OFFICIAL_FILTER);
  assert.equal(view0Filter.showOfficialFilter, false);
  assert.equal(view0Filter.regularItems.length, 99);

  // Add an item with official: true -> filter and official section appear.
  const officialItem: CatalogItem = {
    id: 'OFF-01',
    cat: '생활 행정',
    kind: '기준 날',
    title: '여권 신규 발급 준비',
    desc: '사진 규격부터 접수·수령까지 빠짐없이 챙기기',
    check: '',
    text: '여권 신규 발급 준비\n기준 날: 출국 날\n\n준비\n  D-14 여권 사진 찍기\n  D-10 구청 접수하기',
    official: true,
  };
  const withOfficial = [officialItem, ...catalog];
  const index1 = indexCatalog(withOfficial);

  const viewAll = selectCatalogView(withOfficial, index1, '', null);
  assert.equal(viewAll.officialCount, 1);
  assert.equal(viewAll.showOfficialFilter, true);
  assert.deepEqual(viewAll.officialSection.map((x) => x.id), ['OFF-01']);
  assert.equal(viewAll.regularItems.length, 99);
  assert.ok(!viewAll.regularItems.some((x) => x.id === 'OFF-01'), 'official item is not duplicated in regular section');

  const viewOfficialOnly = selectCatalogView(withOfficial, index1, '', OFFICIAL_FILTER);
  assert.equal(viewOfficialOnly.showOfficialFilter, true);
  assert.deepEqual(viewOfficialOnly.officialSection.map((x) => x.id), ['OFF-01']);
  assert.equal(viewOfficialOnly.regularItems.length, 0);
  assert.equal(viewOfficialOnly.totalMatches, 1);

  assert.deepEqual(searchCatalog(index1, '여권', OFFICIAL_FILTER).map((x) => x.id), ['OFF-01']);
  assert.deepEqual(searchCatalog(index1, '걷기', OFFICIAL_FILTER), []);

  // Category filter includes official items belonging to that category.
  const viewCat = selectCatalogView(withOfficial, index1, '', '생활 행정');
  assert.ok(viewCat.regularItems.some((x) => x.id === 'OFF-01'));
});

test('내 Flow: 서버 Flow 초안과 기기 쓰던 계획을 최근 고친 순으로 한 목록에 합치고, 기존 저장 방식은 바꾸지 않음', () => {
  const folders = [
    makeFolder('f-work', '회사 일'),
    makeFolder('f-money', '가계부'),
    makeFolder('f-gone', '지운 폴더', '2026-11-24T00:00:00Z'),
  ];
  const serverNewest = makeOwned('flow-1', 'f-work', '회사 주간 업무', '2026-11-26T00:30:00Z', 12); // 11/26 09:30 KST
  const serverOlder = makeOwned('flow-2', 'f-money', '분기 마감 정리', '2026-11-10T01:00:00Z', 8); // 11/10 10:00 KST
  const serverDeletedFolder = makeOwned('flow-3', 'f-gone', '예전 초안', '2026-11-15T01:00:00Z', 3); // 11/15 10:00 KST
  const archivedFlow = makeOwned('flow-arch', 'f-work', '숨김', '2026-11-26T00:59:00Z', 2, { archived: true });
  const emptyFlow: OwnedFlow = { id: 'flow-empty', folderId: 'f-work', seq: 1, archived: false, published: null, draft: null };

  const planYesterday = makePlanDraft(
    'plan-jeju',
    '제주 3박4일 준비\n기준 날: 출발 날\n\n준비\n  D-7 항공권 확인\n  D-1 짐 싸기',
    Date.parse('2026-11-25T15:00:00+09:00'),
  );
  const plan3DaysAgo = makePlanDraft(
    'plan-clean',
    '주말 대청소\n기준 날: 시작하는 날\n\n매주\n  주 2회 청소기 돌리기\n  주 1회 욕실 청소',
    Date.parse('2026-11-23T12:00:00+09:00'),
  );

  // Persist plan drafts in draftBox to confirm storage format is untouched.
  const backing = new Map<string, string>();
  const storage = {
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => { backing.set(k, v); },
  };
  const box = draftBox(storage, 'dev-1');
  assert.equal(box.save(planYesterday), true);
  assert.equal(box.save(plan3DaysAgo), true);

  const owned = [serverOlder, archivedFlow, serverNewest, emptyFlow, serverDeletedFolder];
  const storedPlanDrafts = box.list();
  assert.equal(countMyFlows(owned, storedPlanDrafts), 5);
  assert.equal(flowEntrySubtitle(CATALOG_COUNT, 5), '예시 99 · 내 Flow 5 · 만들기');

  const merged = mergeMyFlows({
    owned,
    planDrafts: storedPlanDrafts,
    folders,
    today: TODAY,
    nowMs: NOW,
  });

  assert.deepEqual(
    merged.map((m) => [m.kind, m.id]),
    [
      ['server', 'flow-1'],       // 2026-11-26 09:30 KST
      ['plan', 'plan-jeju'],      // 2026-11-25 15:00 KST
      ['plan', 'plan-clean'],     // 2026-11-23 12:00 KST
      ['server', 'flow-3'],       // 2026-11-15 10:00 KST
      ['server', 'flow-2'],       // 2026-11-10 10:00 KST
    ],
  );

  assert.equal(merged[0].metaLine, '11/26 저장 · 12단계 · 폴더 ‘회사 일’에서 만듦');
  assert.equal(merged[1].metaLine, '어제 고침 · 기준 날 · 2단계');
  assert.equal(merged[2].metaLine, '3일 전 고침 · 반복 · 2단계');
  assert.equal(merged[3].metaLine, '11/15 저장 · 3단계');
  assert.equal(merged[4].metaLine, '11/10 저장 · 8단계 · 폴더 ‘가계부’에서 만듦');

  // Verify draftBox still holds the exact same localStorage key and 2 plan drafts.
  assert.equal(backing.has('flowme-plan-drafts/1:dev-1'), true);
  assert.equal(box.list().length, 2);
});

test('Flow 흐름 v1: 공개 중인 Flow는 published, 초안이 있으면 hasDraft, 공개만 있는 판은 "M/D 공개"', () => {
  const folders = [makeFolder('f-home', '집 관리')];
  const base = makeOwned('flow-pub', 'f-home', '계절별 집 관리', '2026-11-28T01:00:00Z', 6);
  const publishedOnly: OwnedFlow = { ...base, draft: null,
    published: { ...base.draft!, flowId: 'flow-pub', versionId: 'v-1', number: 1, publishedAt: '2026-11-28T01:00:00Z' } };
  const publishedWithDraft: OwnedFlow = { ...publishedOnly, id: 'flow-both', draft: { ...base.draft!, savedAt: '2026-11-29T01:00:00Z' } };
  const withdrawn: OwnedFlow = { ...publishedWithDraft, id: 'flow-down', archived: true };
  const merged = mergeMyFlows({ owned: [publishedOnly, publishedWithDraft, withdrawn, { ...base, id: 'flow-new' }], folders, today: TODAY, nowMs: NOW });
  const byId = new Map(merged.map((m) => [m.id, m]));
  assert.equal(byId.has('flow-down'), false, 'a withdrawn Flow is not listed');
  const pub = byId.get('flow-pub')!, both = byId.get('flow-both')!, fresh = byId.get('flow-new')!;
  assert.equal(fresh.published, false); assert.equal(fresh.hasDraft, true);
  assert.equal(pub.published, true); assert.equal(pub.hasDraft, false);
  assert.equal(pub.metaLine, '11/28 공개 · 6단계 · 폴더 ‘집 관리’에서 만듦');
  assert.equal(both.published, true); assert.equal(both.hasDraft, true);
  assert.equal(both.metaLine, '11/29 저장 · 6단계 · 폴더 ‘집 관리’에서 만듦');
  const plan = mergeMyFlows({ planDrafts: [makePlanDraft('p', '계획\n기준 날\n\n  할 일', NOW - 1000)], today: TODAY, nowMs: NOW })[0];
  assert.equal(plan.published, false); assert.equal(plan.hasDraft, false);
});

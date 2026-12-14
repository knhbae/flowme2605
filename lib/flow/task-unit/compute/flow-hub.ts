// Flow 한곳 정리 1단계 (FLOW-HUB-v1.md): pure calculations for the Flow entry card,
// merged "내 Flow" list (server Flow drafts + device plan drafts), and official/catalog filtering.
import { daysBetween, localToday } from './dates';
import { seoulDate } from './folder-journey';
import { slashDay } from './today-d4';
import {
  CATALOG_COUNT,
  OFFICIAL_FILTER,
  featured,
  searchCatalog,
  type CatalogIndex,
  type CatalogItem,
} from '../authoring/catalog';
import type { PlanDraft } from '../authoring/drafts';
import type { OwnedFlow } from '../flow/api';
import type { FlowDraft } from '../flow/types';
import type { TuFolder } from '../model/types';

export { CATALOG_COUNT, OFFICIAL_FILTER };

export type PlanDraftSummary = {
  title?: string;
  kindLabel: string;
  stepCount: number;
};

export type MyFlowServerItem = {
  kind: 'server';
  key: string;
  id: string;
  title: string;
  updatedAtMs: number;
  stepCount: number;
  metaLine: string;
  folderId: string;
  folderTitle: string | null;
  owned: OwnedFlow;
  draftData: FlowDraft;
  /** Flow 흐름 v1: 공개 중 (a published version that is not withdrawn); the card's button is then [링크 복사]. */
  published: boolean;
  publishedByLink?: boolean;
  /** An unpublished draft is waiting (a new Flow, or edits after publishing): [공개하기] has something to send. */
  hasDraft: boolean;
};

export type MyFlowPlanItem = {
  kind: 'plan';
  key: string;
  id: string;
  title: string;
  updatedAtMs: number;
  stepCount: number;
  metaLine: string;
  draft: PlanDraft;
  /** True when the draft's inserted folder has a live published link, false when known none, null when unknown. */
  published: boolean | null;
  publishedByLink?: boolean;
  hasDraft: false;
};

export type MyFlowItem = MyFlowServerItem | MyFlowPlanItem;

/** Subtitle on the folder list's top Flow entry card. */
export function flowEntrySubtitle(exampleCount: number, myFlowCount: number): string {
  return `예시 ${exampleCount} · 내 Flow ${myFlowCount} · 만들기`;
}

/** Active Flow draft payload for an OwnedFlow row (excludes archived flows and empty rows). */
export function serverFlowDraft(flow: OwnedFlow): { data: FlowDraft; savedAt: string | null } | null {
  // Flow 링크로 보내기 1단계 (12/5): a link is not one of "내 Flow" (its 판 is fixed; it lives in the send sheet).
  if (flow.archived || flow.link) return null;
  if (flow.draft) return { data: flow.draft, savedAt: flow.draft.savedAt ?? null };
  if (flow.published) return { data: flow.published, savedAt: flow.published.publishedAt ?? null };
  return null;
}

/** Lightweight total count of merged "내 Flow" items (for the folder list entry card). */
export function countMyFlows(
  owned: readonly OwnedFlow[] | null | undefined,
  planDrafts: readonly PlanDraft[] | null | undefined,
): number {
  let count = planDrafts?.length ?? 0;
  for (const flow of owned ?? []) {
    if (serverFlowDraft(flow)) count += 1;
  }
  return count;
}

export function planDraftTitle(text: string): string {
  return text.split('\n')[0].replace(/^#\s+/, '').trim() || '제목 없는 계획';
}

function defaultSummarizePlan(draft: PlanDraft): PlanDraftSummary {
  const lines = draft.text.replace(/\r\n?/g, '\n').split('\n');
  const second = (lines[1] ?? '').trim();
  let kindLabel = '순서만';
  if (/^매년\s*달력$/.test(second)) kindLabel = '매년';
  else if (/^기준\s*날/.test(second)) {
    kindLabel = /시작하는\s*날/.test(second) || lines.some((l) => /^\s{2}(?:주\s*\d+\s*회|매주|매일|\d+일마다)\b/.test(l))
      ? '반복'
      : '기준 날';
  }
  let stepCount = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s{2}\S/.test(line) && !/^\s{4}/.test(line)) stepCount += 1;
  }
  return { kindLabel, stepCount };
}

export function parseServerDraftTime(value: string | null | undefined): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

export function formatServerDraftTime(savedAt: string | null | undefined): string {
  const day = seoulDate(savedAt);
  return day ? `${slashDay(day)} 저장` : '저장됨';
}

/** "11/28 공개" for a Flow whose newest version is the published one. */
export function formatPublishedTime(publishedAt: string | null | undefined): string {
  const day = seoulDate(publishedAt);
  return day ? `${slashDay(day)} 공개` : '공개됨';
}

export function formatPlanDraftTime(updatedAt: number, today: string, nowMs: number): string {
  const date = new Date(updatedAt);
  if (!Number.isFinite(+date)) return '최근 고침';
  const day = localToday(date);
  const diff = daysBetween(day, today);
  if (diff <= 0) {
    const min = Math.max(0, Math.round((nowMs - updatedAt) / 60000));
    if (min < 1) return '방금 고침';
    if (min < 60) return `${min}분 전 고침`;
    return `${Math.max(1, Math.round(min / 60))}시간 전 고침`;
  }
  if (diff === 1) return '어제 고침';
  if (diff < 14) return `${diff}일 전 고침`;
  return `${slashDay(day)} 고침`;
}

/**
 * Merges server Flow drafts (FlowProvider list) and this device's "쓰던 계획" (plan drafts)
 * into a single list ordered newest first.
 */
export function mergeMyFlows(input: {
  owned?: readonly OwnedFlow[] | null;
  planDrafts?: readonly PlanDraft[] | null;
  folders?: readonly TuFolder[];
  /** Folder ids that have a live (non-archived) link among owned flows. */
  linkedFolderIds?: ReadonlySet<string>;
  /** False while the Flow list request has not answered or failed; plan items report published: null. */
  linksKnown?: boolean;
  today: string;
  nowMs?: number;
  summarizePlan?: (draft: PlanDraft) => PlanDraftSummary;
}): MyFlowItem[] {
  const nowMs = input.nowMs ?? Date.now();
  const summarize = input.summarizePlan ?? defaultSummarizePlan;
  const linksKnown = input.linksKnown ?? true;
  const folderTitles = new Map<string, string>();
  for (const f of input.folders ?? []) {
    if (!f.deleted_at) folderTitles.set(f.id, f.title);
  }
  const liveLinkFolders = new Set<string>(input.linkedFolderIds);
  for (const flow of input.owned ?? []) {
    if (flow.link && !flow.archived && flow.published) liveLinkFolders.add(flow.folderId);
  }

  const merged: MyFlowItem[] = [];

  for (const flow of input.owned ?? []) {
    const active = serverFlowDraft(flow);
    if (!active) continue;
    const folderTitle = folderTitles.get(flow.folderId) ?? null;
    const stepCount = active.data.steps.length;
    const title = active.data.title.trim() || folderTitle || '제목 없는 Flow';
    const published = !!flow.published && !flow.archived;
    const metaParts = [
      flow.draft ? formatServerDraftTime(active.savedAt) : formatPublishedTime(active.savedAt),
      `${stepCount}단계`,
      folderTitle ? `폴더 ‘${folderTitle}’에서 만듦` : null,
    ].filter((part): part is string => !!part);
    merged.push({
      kind: 'server',
      key: `server:${flow.id}`,
      id: flow.id,
      title,
      updatedAtMs: parseServerDraftTime(active.savedAt),
      stepCount,
      metaLine: metaParts.join(' · '),
      folderId: flow.folderId,
      folderTitle,
      owned: flow,
      draftData: active.data,
      published,
      ...(published && flow.link ? { publishedByLink: true as const } : {}),
      hasDraft: !!flow.draft,
    });
  }

  for (const draft of input.planDrafts ?? []) {
    const { title = planDraftTitle(draft.text), kindLabel, stepCount } = summarize(draft);
    const published: boolean | null = !linksKnown ? null : !!draft.insertedFolderId && liveLinkFolders.has(draft.insertedFolderId);
    const metaParts = [
      draft.insertedFolderId && folderTitles.has(draft.insertedFolderId) ? '폴더에 넣음' : formatPlanDraftTime(draft.updatedAt, input.today, nowMs),
      kindLabel,
      stepCount > 0 ? `${stepCount}단계` : null,
    ].filter((part): part is string => !!part);
    merged.push({
      kind: 'plan',
      key: `plan:${draft.id}`,
      id: draft.id,
      title,
      updatedAtMs: draft.updatedAt,
      stepCount,
      metaLine: metaParts.join(' · '),
      draft,
      published,
      ...(published === true ? { publishedByLink: true as const } : {}),
      hasDraft: false,
    });
  }

  merged.sort((a, b) => b.updatedAtMs - a.updatedAtMs || a.key.localeCompare(b.key));
  return merged;
}

export type CatalogView = {
  officialCount: number;
  showOfficialFilter: boolean;
  officialSection: CatalogItem[];
  regularItems: CatalogItem[];
  totalMatches: number;
};

/**
 * Computes the Flow screen's 예시 tab sections and official filter visibility.
 * When `officialCount === 0`, both the "공식 N" filter chip and the "공식 예시" section stay hidden.
 */
export function selectCatalogView(
  items: readonly CatalogItem[],
  index: CatalogIndex,
  query: string,
  filter: string | null,
): CatalogView {
  const officialCount = items.reduce((n, x) => n + (x.official === true ? 1 : 0), 0);
  const showOfficialFilter = officialCount > 0;
  const effectiveFilter = filter === OFFICIAL_FILTER && !showOfficialFilter ? null : filter;
  const q = query.trim();

  if (effectiveFilter === OFFICIAL_FILTER) {
    const officialSection = searchCatalog(index, q, OFFICIAL_FILTER);
    return {
      officialCount,
      showOfficialFilter,
      officialSection,
      regularItems: [],
      totalMatches: officialSection.length,
    };
  }

  if (effectiveFilter) {
    const regularItems = searchCatalog(index, q, effectiveFilter);
    return {
      officialCount,
      showOfficialFilter,
      officialSection: [],
      regularItems,
      totalMatches: regularItems.length,
    };
  }

  // "전체": split into official section (only when officialCount > 0) and regular examples.
  const matched = q ? searchCatalog(index, q, null) : [...items];
  const officialSection = showOfficialFilter ? matched.filter((x) => x.official === true) : [];
  let regularItems = showOfficialFilter ? matched.filter((x) => x.official !== true) : matched;

  if (!q) {
    const top = featured(regularItems);
    const topIds = new Set(top.map((x) => x.id));
    regularItems = [...top, ...regularItems.filter((x) => !topIds.has(x.id))];
  }

  return {
    officialCount,
    showOfficialFilter,
    officialSection,
    regularItems,
    totalMatches: officialSection.length + regularItems.length,
  };
}

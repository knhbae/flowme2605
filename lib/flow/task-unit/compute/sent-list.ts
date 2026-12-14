// F0.7.3 (REQ v1.3 V5/V7): the owner's Flow hub. No clock, store reads or link writes.
import type { OwnedFlow } from '../flow/api';
import { askExpired, askOfFlow, askUntil, seoulDay, type AskFields } from '../flow/ask';
import type { AskDoneCount } from '../flow/ask-done';
import { linkPending, type LinkPending } from '../flow/link-update';
import type { FlowDraftV14 } from '../flow/types';
import { addDays, isTuDate } from './dates';
import { mergeMyFlows, type MyFlowItem } from './flow-hub';

type SentLink = {
  flowId: string;
  /** The folder or task to edit. The receiving page always uses flowId. */
  source: string;
  seq: number;
  publishedAt: string;
  title: string;
  status: 'sent' | 'expired' | 'off';
  /** An expired ask may still need withdrawal before it can be sent again. */
  archived: boolean;
};

export type SentItem = SentLink & (
  | { kind: 'flow'; pending: LinkPending | null; savedId?: string; different?: boolean; compareFailed?: boolean }
  | ({ kind: 'ask'; until: string; done: AskDoneCount | null } & AskFields)
);

export type SentListInput = Parameters<typeof mergeMyFlows>[0] & {
  nowMs: number;
  /** Current send-sheet payloads by source id, built with the live step ids and the sender's exclusions.
   * A link.create head normally has no draft. Never compare raw folder rows or private notes. */
  currentBySource?: ReadonlyMap<string, FlowDraftV14 | null>;
};

export type SentList = {
  drafts: MyFlowItem[];
  sent: SentItem[];
  off: SentItem[];
  counts: { drafts: number; sent: number; off: number; mine: number };
  initialTab: 'examples' | 'mine';
};

function newestById<T extends { id: string }>(rows: readonly T[], revision: (row: T) => number): T[] {
  const byId = new Map<string, T>();
  for (const row of rows) {
    const previous = byId.get(row.id);
    if (!previous || revision(row) > revision(previous)) byId.set(row.id, row);
  }
  return [...byId.values()];
}

export type SentAskItem = Extract<SentItem, { kind: 'ask' }>;
export type SentFlowItem = Extract<SentItem, { kind: 'flow' }>;

export function needsNewDue(item: Pick<SentAskItem, 'due' | 'until'>, today: string) {
  return !isTuDate(item.until) || today > addDays(item.until, 7) ||
    (!!item.due && askExpired(askUntil(item.due, today), today));
}

// A withdrawal changes the head's seq and updated_at, but never the publication time.
// Unknown timestamps must leave a possibly unsent save reachable.
function compareDrafts(f: OwnedFlow, separate: OwnedFlow | undefined, current?: SentListInput['currentBySource']) {
  const published = f.published!;
  const saved = f.draft ? f : separate;
  const newer = saved?.draft && !(Date.parse(saved.draft.savedAt ?? '') < Date.parse(published.publishedAt));
  const draft = newer ? saved.draft : null;
  const source = current?.get(f.folderId);
  const result: Pick<SentFlowItem, 'pending' | 'savedId' | 'different' | 'compareFailed'> = { pending: null };
  if (draft) result.savedId = saved!.id;
  if (f.archived) return result;
  if (current && !source) result.compareFailed = true;
  try {
    const fromDraft = draft && linkPending(published, draft);
    const fromSource = source && linkPending(published, source);
    result.pending = fromSource || fromDraft;
    if (draft && source && linkPending(draft, source)) result.different = true;
  } catch {
    result.compareFailed = true;
  }
  return result;
}

export function buildSentList(input: SentListInput): SentList {
  const seoul = seoulDay(new Date(input.nowMs).toISOString());
  const owned = newestById(input.owned ?? [], f => f.seq);
  const serverDrafts = owned.filter(f => !f.link && !f.ask && !f.archived && f.draft);
  // A folder's draft and its link can have different head ids. An independently published Flow
  // has its own version history, even when it started in the same folder.
  const bySource = new Map<string, OwnedFlow>();
  for (const f of serverDrafts) {
    if (f.published) continue;
    const previous = bySource.get(f.folderId);
    if (!previous || f.seq > previous.seq) bySource.set(f.folderId, f);
  }

  const links: SentItem[] = [];
  const linkedSources = new Set<string>();
  for (const f of owned) {
    const published = f.published;
    if (!f.link || !published || !Number.isFinite(Date.parse(published.publishedAt))) continue;
    const base = {
      flowId: f.id, source: f.folderId, seq: f.seq, publishedAt: published.publishedAt, archived: f.archived,
    };
    if (f.ask) {
      const ask = askOfFlow(published);
      if (!ask) continue;
      const { until, done } = f.ask;
      const expired = !isTuDate(until) || askExpired(until, seoul);
      links.push({ ...base, kind: 'ask', title: ask.title, due: ask.due, memo: ask.memo, name: ask.name,
        until, done: done ?? null, status: f.archived ? 'off' : expired ? 'expired' : 'sent' });
      continue;
    }
    linkedSources.add(f.folderId);
    links.push({ ...base, kind: 'flow', title: published.title, status: f.archived ? 'off' : 'sent',
      ...compareDrafts(f, bySource.get(f.folderId), input.currentBySource) });
  }

  // Withdrawal also advances seq. Only the current publication tells us when the link was last sent.
  links.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) ||
    b.seq - a.seq || a.flowId.localeCompare(b.flowId));
  const sent: SentItem[] = [], off: SentItem[] = [];
  const seen = new Set<string>();
  for (const item of links) {
    // A resend gets a new address and replaces its old off row, as in SentAsks.
    const key = item.kind + ':' + item.source;
    if (item.status !== 'sent' && seen.has(key)) continue;
    seen.add(key);
    (item.status === 'sent' ? sent : off).push(item);
  }

  const linkedFolderIds = new Set(input.linkedFolderIds);
  for (const item of sent) if (item.kind === 'flow') linkedFolderIds.add(item.source);
  const drafts = mergeMyFlows({
    ...input,
    // A saved edit lives on the link row even while it is folded. Keep independent publications.
    owned: serverDrafts.filter(f => f.published || !linkedSources.has(f.folderId) || bySource.get(f.folderId) !== f),
    planDrafts: newestById(input.planDrafts ?? [], d => d.updatedAt),
    linkedFolderIds,
  });
  return {
    drafts, sent, off,
    counts: { drafts: drafts.length, sent: sent.length, off: off.length, mine: drafts.length + sent.length },
    initialTab: sent.length || off.length || drafts.length ? 'mine' : 'examples',
  };
}

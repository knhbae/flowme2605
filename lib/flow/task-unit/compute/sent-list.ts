// F0.7.3 (REQ v1.3 V5/V7): the owner's Flow hub. No clock, store reads or link writes.
import type { OwnedFlow } from '../flow/api';
import { askExpired, askOfFlow, type AskFields } from '../flow/ask';
import type { AskDoneCount } from '../flow/ask-done';
import { linkPending, type LinkPending } from '../flow/link-update';
import type { FlowDraftV14 } from '../flow/types';
import { isTuDate } from './dates';
import { mergeMyFlows, type MyFlowItem } from './flow-hub';

type SentLink = {
  flowId: string;
  /** The folder or task to edit. The receiving page always uses flowId. */
  source: string;
  seq: number;
  publishedAt: string;
  title: string;
  status: 'sent' | 'off';
  /** An expired ask may still need withdrawal before it can be sent again. */
  archived: boolean;
};

export type SentItem = SentLink & (
  | { kind: 'flow'; pending: LinkPending | null }
  | ({ kind: 'ask'; until: string; done: AskDoneCount | null } & AskFields)
);

export type SentListInput = Parameters<typeof mergeMyFlows>[0] & {
  nowMs: number;
  /** Current send-sheet payloads by source id, built with the live step ids and the sender's exclusions.
   * A link.create head normally has no draft. Never compare raw folder rows or private notes. */
  currentBySource?: ReadonlyMap<string, FlowDraftV14>;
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

export function buildSentList(input: SentListInput): SentList {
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
  const flowBySource = new Map<string, OwnedFlow>();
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
      const off = f.archived || !isTuDate(until) || askExpired(until, input.today);
      links.push({ ...base, kind: 'ask', title: ask.title, due: ask.due, memo: ask.memo, name: ask.name,
        until, done: done ?? null, status: off ? 'off' : 'sent' });
      continue;
    }
    const previous = flowBySource.get(f.folderId);
    if (!previous || f.seq > previous.seq) flowBySource.set(f.folderId, f);
    const saved = bySource.get(f.folderId)?.draft;
    // An older separate draft must not bring the notice back after a same-address update.
    const next = input.currentBySource?.get(f.folderId) ?? f.draft ??
      (saved?.savedAt && Date.parse(saved.savedAt) > Date.parse(published.publishedAt) ? saved : null);
    links.push({ ...base, kind: 'flow', title: published.title, status: f.archived ? 'off' : 'sent',
      pending: !f.archived && next ? linkPending(published, next) : null });
  }

  // Withdrawal also advances seq. Only the current publication tells us when the link was last sent.
  links.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) ||
    b.seq - a.seq || a.flowId.localeCompare(b.flowId));
  const sent: SentItem[] = [], off: SentItem[] = [];
  const seen = new Set<string>();
  for (const item of links) {
    // A resend gets a new address and replaces its old off row, as in SentAsks.
    const key = item.kind + ':' + item.source;
    if (item.status === 'off' && seen.has(key)) continue;
    seen.add(key);
    (item.status === 'off' ? off : sent).push(item);
  }

  const drafts = mergeMyFlows({
    ...input,
    owned: serverDrafts.filter(f => {
      const link = flowBySource.get(f.folderId);
      // Turning off the link must not revive an old draft. A later save starts a new draft.
      return f.published || !link || (link.archived && f.seq > link.seq);
    }),
    planDrafts: newestById(input.planDrafts ?? [], d => d.updatedAt),
  });
  return {
    drafts, sent, off,
    counts: { drafts: drafts.length, sent: sent.length, off: off.length, mine: drafts.length + sent.length },
    initialTab: sent.length ? 'mine' : 'examples',
  };
}

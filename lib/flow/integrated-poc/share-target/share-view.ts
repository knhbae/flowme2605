import { readIncoming, type IncomingDraft } from '../../task-unit/flow/incoming';
import type { SharePayload } from './share-payload';

/**
 * 선택 시트 "무엇으로 만들까요?" (SHARE-ENTRY v1.1 2절 ③): what the shared words look like before a button is pressed.
 * The reading is readIncoming's, the same as a paste (수락 기준 3). The default is Flow only when the words read as a list
 * (3+ marked lines or 2+ date lines); anything else is 내 할 일, with 부탁 one tap away. A share with a link and no words
 * (a blog app's title+link) cannot become a Flow here: the server never fetches the page (v1.1 6절 질문 1).
 */
export type ShareView = {
  draft: IncomingDraft;
  /** Up to three lines of what came, links left out. */
  preview: string[];
  /** The first link, shortened for the eye (the whole link stays in the draft). */
  link: string | null;
  linkOnly: boolean;
  /** What the Flow choice reads: the shared words without the link (the reader would take a link line as a step). */
  listText: string;
  /** The shared title (a blog post name): the plan name when the words become a Flow. Empty when none or only a link. */
  title: string;
};

const LINK_RE = /https?:\/\/[^\s<>"')\]]+/gi;
export const SHARE_PREVIEW_LINES = 3;

export function shortLink(url: string, max = 40): string {
  let shown = url;
  try { const u = new URL(url); shown = u.host + (u.pathname === '/' ? '' : u.pathname); } catch { /* keep as it is */ }
  return shown.length > max ? shown.slice(0, max - 1) + '…' : shown;
}

export function shareView(payload: SharePayload, today: string): ShareView {
  const draft = readIncoming({ ...payload, from: 'share' }, today);
  const words = payload.text.replace(LINK_RE, ' ').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const title = payload.title.replace(/\s+/g, ' ').trim();
  const lines = title && !words.includes(title) ? [title, ...words] : words;
  const link = draft.links[0] ?? null;
  return {
    draft,
    preview: lines.slice(0, SHARE_PREVIEW_LINES),
    link: link ? shortLink(link) : null,
    linkOnly: !!link && words.length === 0,
    listText: words.join('\n'),
    title: /^https?:\/\//i.test(title) ? '' : title.slice(0, 100),
  };
}

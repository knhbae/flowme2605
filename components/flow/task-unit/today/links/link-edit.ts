// 링크 칸 (LINK-FIELD-PLAN-v1.md 2·3절): the pure list edits behind LinkSection. Every edit returns the whole new list, already
// cleaned (cleanLinks), or the words to show under the input. A link is found by its url (urls are unique in a list).
import { isImeComposing, type ImeEventLike } from '../../../../../lib/flow/task-unit/compute/line-input';
import { cleanLinks, LINK_LIMITS, normalizeLinkLabel, normalizeLinkUrl, type TuLink } from '../../../../../lib/flow/task-unit/model/task-links';

export const LINK_BAD_URL = 'http나 https 주소만 넣을 수 있어요';
export const LINK_DUP_URL = '이미 넣은 주소예요';
export const LINK_FULL = '링크는 5개까지 넣을 수 있어요';
export const LINK_COPIED = '주소를 복사했어요';
export const LINK_COPY_FAILED = '주소를 복사하지 못했어요';

export type LinkEditResult = { links: TuLink[] } | { error: string };

export const canAddLink = (links: readonly TuLink[]) => links.length < LINK_LIMITS.count;

/** '+ 링크 더하기': a new link at the end. An empty name means no name. */
export function addLink(links: readonly TuLink[], urlText: string, labelText = ''): LinkEditResult {
  const url = normalizeLinkUrl(urlText);
  if (!url) return { error: LINK_BAD_URL };
  if (links.some(l => l.url === url)) return { error: LINK_DUP_URL };
  if (!canAddLink(links)) return { error: LINK_FULL };
  const label = normalizeLinkLabel(labelText);
  return { links: cleanLinks([...links, label ? { url, label } : { url }]) };
}

/** 이름 바꾸기: an empty name takes the name off (the row then shows the site and the path). */
export function renameLink(links: readonly TuLink[], url: string, labelText: string): LinkEditResult {
  const label = normalizeLinkLabel(labelText);
  return { links: cleanLinks(links.map(l => (l.url === url ? (label ? { url: l.url, label } : { url: l.url }) : l))) };
}

/** 주소 고치기: the name stays; a bad address or one already in the list is refused. */
export function readdressLink(links: readonly TuLink[], url: string, urlText: string): LinkEditResult {
  const next = normalizeLinkUrl(urlText);
  if (!next) return { error: LINK_BAD_URL };
  if (next !== url && links.some(l => l.url === next)) return { error: LINK_DUP_URL };
  return { links: cleanLinks(links.map(l => (l.url === url ? (l.label ? { url: next, label: l.label } : { url: next }) : l))) };
}

/** 지우기. */
export function removeLink(links: readonly TuLink[], url: string): LinkEditResult {
  return { links: cleanLinks(links.filter(l => l.url !== url)) };
}

/** Enter saves, Esc cancels; while a Korean syllable is composed, neither (Enter, Esc and Tab only confirm it). */
export function linkKey(e: ImeEventLike & { key: string }, composing: boolean): 'save' | 'cancel' | null {
  if (isImeComposing(e, composing)) return null;
  return e.key === 'Enter' ? 'save' : e.key === 'Escape' ? 'cancel' : null;
}

/** The href a row may use: only an http/https address, never anything else. */
export function safeLinkHref(url: string): string | null {
  return normalizeLinkUrl(url);
}

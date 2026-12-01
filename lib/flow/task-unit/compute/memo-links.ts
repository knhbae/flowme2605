// today-v5 #7 (12/1): links written inside a task memo open on a tap. Pure: finds http(s) addresses in the memo text.
// Only http: and https: ever come out (never javascript:, data:, file: …), each address once, in the order written.

export type MemoLink = {
  /** What the link opens (a normalised http(s) URL). */
  href: string;
  /** The host without "www.", shown small above or beside the label. */
  host: string;
  /** A short form for a chip: host + the start of the path. */
  label: string;
};

// The scheme must not be glued to a word before it ("xhttps://…"). The host is ASCII (Korean written right after an address,
// "https://a.com에서", is not part of it); the rest stops at spaces, quotes, angle brackets and any non-ASCII letter.
const LINK_RE = /(?<![A-Za-z0-9+.-])https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:[/?#][!#-;=?-~]*)?/gi;
// Punctuation that ends a sentence rather than the address.
const TRAILING = /[.,;:!?'"`*_~]+$/;
const PAIRS: Record<string, string> = { ')': '(', ']': '[', '}': '{', '>': '<' };

function trimEnd(raw: string): string {
  let url = raw;
  for (;;) {
    const before = url;
    url = url.replace(TRAILING, '');
    const last = url[url.length - 1];
    const open = last ? PAIRS[last] : undefined;
    // "(https://a.com/x)" drops the ")"; "https://ko.wikipedia.org/wiki/A_(B)" keeps it (balanced).
    if (open && url.split(open).length < url.split(last).length) url = url.slice(0, -1);
    if (url === before) return url;
  }
}

/** The URL itself when it is a safe http(s) address, else null. */
export function safeHttpHref(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname || !url.hostname.includes('.') && url.hostname !== 'localhost') return null;
    return url.href;
  } catch { return null; }
}

function shortLabel(url: URL, host: string): string {
  const rest = (url.pathname === '/' ? '' : url.pathname) + url.search;
  if (!rest) return host;
  const text = host + rest;
  return text.length > 32 ? text.slice(0, 31) + '…' : text;
}

/** Every http(s) link in the text, once each, trailing punctuation trimmed. */
export function extractLinks(text: string | null | undefined): MemoLink[] {
  if (!text || !/https?:\/\//i.test(text)) return [];
  const out: MemoLink[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(LINK_RE)) {
    const href = safeHttpHref(trimEnd(match[0]));
    if (!href || seen.has(href)) continue;
    seen.add(href);
    const url = new URL(href);
    const host = url.hostname.replace(/^www\./, '');
    out.push({ href, host, label: shortLabel(url, host) });
  }
  return out;
}

/** Cheap check for the first-load path: may this memo hold a link at all? */
export function mayHaveLink(text: string | null | undefined): boolean {
  return !!text && /https?:\/\//i.test(text);
}

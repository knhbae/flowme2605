/** Pure Android Web Share Target payload normalization and one-shot client stash. */

export interface ShareFormInput {
  title?: string | null;
  text?: string | null;
  url?: string | null;
}

export interface SharePayload {
  title: string;
  text: string;
  url: string | null;
}

export interface ShareStashStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const SHARE_STASH_KEY = 'flowme:share:pending';
export const SHARE_STASH_TTL_MS = 10 * 60 * 1000;
export const SHARE_TITLE_MAX = 200;
export const SHARE_TEXT_MAX = 8000;
export const SHARE_URL_MAX = 2000;

interface StashedShareRecord {
  payload: SharePayload;
  savedAt: number;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function normalizeUrl(raw: unknown): string | null {
  const trimmed = asString(raw).trim();
  if (!trimmed || trimmed.length > SHARE_URL_MAX || /[\s\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
}

function trimUrlToken(raw: string): string {
  let token = raw;
  while (token.length > 0 && /[.,;:!?'"\]}>]$/.test(token)) token = token.slice(0, -1);
  while (token.endsWith(')') && (token.match(/\(/g)?.length ?? 0) < (token.match(/\)/g)?.length ?? 0)) {
    token = token.slice(0, -1);
  }
  return token;
}

function removeExtractedSpan(text: string, start: number, end: number): string {
  const before = text.slice(0, start);
  const after = text.slice(end);
  if (!after) return before.trimEnd();
  if (!before) return after.trimStart();
  if (/(?:^|\n)[ \t]*$/.test(before) && /^[ \t]*\n/.test(after)) {
    return (before.replace(/[ \t]+$/, '') + after.replace(/^[ \t]*\n/, '')).trim();
  }
  if (/[^\s][ \t]+$/.test(before) && /^[ \t]+[^\s]/.test(after)) {
    return (before.replace(/[ \t]+$/, '') + ' ' + after.replace(/^[ \t]+/, '')).trim();
  }
  return (before.replace(/[ \t]+$/, '') + after.replace(/^[ \t]+/, '')).trim();
}

export function parseSharePayload(form: ShareFormInput | null | undefined): SharePayload {
  try {
    const title = asString(form?.title).replace(/\r\n?/g, '\n').trim().slice(0, SHARE_TITLE_MAX);
    let text = asString(form?.text).replace(/\r\n?/g, '\n').trim();
    const rawUrl = asString(form?.url).trim();
    let url = normalizeUrl(rawUrl);

    if (!rawUrl && text) {
      const hits: Array<{ candidate: string; start: number; end: number; rawEnd: number }> = [];
      for (const match of text.matchAll(/https?:\/\/[^\s<>]+/gi)) {
        const index = match.index ?? 0;
        const candidate = trimUrlToken(match[0]);
        hits.push({ candidate, start: index, end: index + candidate.length, rawEnd: index + match[0].length });
      }
      const target =
        hits.length === 1
          ? hits[0]
          : hits.length > 1 && hits[hits.length - 1].rawEnd === text.length
            ? hits[hits.length - 1]
            : null;
      const extracted = target ? normalizeUrl(target.candidate) : null;
      if (target && extracted) {
        url = extracted;
        text = removeExtractedSpan(text, target.start, target.end);
      }
    }

    return { title, text: text.slice(0, SHARE_TEXT_MAX), url };
  } catch {
    return { title: '', text: '', url: null };
  }
}

export function stashShare(payload: SharePayload, storage: ShareStashStorage, now: number = Date.now()): void {
  try {
    const record: StashedShareRecord = {
      payload: parseSharePayload(payload),
      savedAt: Number.isFinite(now) ? now : Date.now(),
    };
    storage.setItem(SHARE_STASH_KEY, JSON.stringify(record));
  } catch {
    // Private browsing or quota errors must not crash the caller.
  }
}

export function takeShare(storage: ShareStashStorage, now: number = Date.now()): SharePayload | null {
  let raw: string | null = null;
  try {
    raw = storage.getItem(SHARE_STASH_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    storage.removeItem(SHARE_STASH_KEY);
  } catch {
    // Best-effort delete even if storage rejects removal.
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StashedShareRecord> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.savedAt !== 'number' || !Number.isFinite(parsed.savedAt)) return null;
    if (now - parsed.savedAt > SHARE_STASH_TTL_MS) return null;
    if (!parsed.payload || typeof parsed.payload !== 'object') return null;
    return parseSharePayload(parsed.payload);
  } catch {
    return null;
  }
}

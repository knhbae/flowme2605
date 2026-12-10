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

export const SHARE_INBOX_DB = 'flowme-share';
export const SHARE_INBOX_STORE = 'inbox';
export const SHARE_STASH_KEY = 'flowme:share:pending';
export const SHARE_STASH_TTL_MS = 10 * 60 * 1000;
export const SHARE_TITLE_MAX = 200;
export const SHARE_TEXT_MAX = 8000;
export const SHARE_URL_MAX = 2000;

export interface ShareInboxRecord extends SharePayload {
  savedAt: number;
}

export interface ShareInboxConsumeResult {
  payload: SharePayload | null;
  deleteKeys: string[];
}

interface StashedShareRecord {
  payload: SharePayload;
  savedAt: number;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function normalizeUrl(raw: unknown): string | null {
  const trimmed = asString(raw).trim();
  if (
    !trimmed ||
    trimmed.length > SHARE_URL_MAX ||
    /[\s\u0000-\u001f\u007f]/.test(trimmed) ||
    !/^https?:\/\//i.test(trimmed)
  ) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      !parsed.host ||
      parsed.href.length > SHARE_URL_MAX
    ) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

function validateSharePayload(raw: unknown): SharePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (typeof candidate.title !== 'string' || typeof candidate.text !== 'string') return null;
  if (candidate.url !== null && typeof candidate.url !== 'string') return null;
  const url = candidate.url === null ? null : normalizeUrl(candidate.url);
  if (candidate.url !== null && url === null) return null;
  return {
    title: candidate.title.slice(0, SHARE_TITLE_MAX),
    text: candidate.text.slice(0, SHARE_TEXT_MAX),
    url,
  };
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

/** Nothing arrived: no title, no words, no link. Opens '공유를 받지 못했어요', never an empty sheet. */
export function isEmptyShare(payload: SharePayload): boolean {
  return !payload.title.trim() && !payload.text.trim() && !payload.url;
}

export function stashShare(payload: SharePayload, storage: ShareStashStorage, now: number = Date.now()): void {
  try {
    const validated = validateSharePayload(payload);
    if (!validated) return;
    const record: StashedShareRecord = {
      payload: validated,
      savedAt: Number.isFinite(now) ? now : Date.now(),
    };
    storage.setItem(SHARE_STASH_KEY, JSON.stringify(record));
  } catch {
    // Private browsing or quota errors must not crash the caller.
  }
}

export function takeShare(storage: ShareStashStorage, now: number = Date.now()): SharePayload | null {
  const currentNow = Number.isFinite(now) ? now : Date.now();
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
    if (currentNow - parsed.savedAt > SHARE_STASH_TTL_MS) return null;
    return validateSharePayload(parsed.payload);
  } catch {
    return null;
  }
}

export function isShareRecordExpired(raw: unknown, now: number = Date.now()): boolean {
  const currentNow = Number.isFinite(now) ? now : Date.now();
  if (!raw || typeof raw !== 'object') return true;
  const savedAt = (raw as Record<string, unknown>).savedAt;
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) return true;
  return currentNow - savedAt > SHARE_STASH_TTL_MS;
}

export function readShareInboxRecord(raw: unknown, now: number = Date.now()): SharePayload | null {
  if (isShareRecordExpired(raw, now)) return null;
  return validateSharePayload(raw);
}

export function consumeShareInbox(
  id: string | null | undefined,
  entries: Iterable<[string, unknown]>,
  now: number = Date.now(),
): ShareInboxConsumeResult {
  const currentNow = Number.isFinite(now) ? now : Date.now();
  const targetId = typeof id === 'string' && id.length > 0 ? id : null;
  let payload: SharePayload | null = null;
  const deleteKeys: string[] = [];

  for (const [key, value] of entries) {
    if (targetId !== null && key === targetId) {
      payload = readShareInboxRecord(value, currentNow);
      deleteKeys.push(key);
    } else if (isShareRecordExpired(value, currentNow)) {
      deleteKeys.push(key);
    }
  }

  return { payload, deleteKeys };
}

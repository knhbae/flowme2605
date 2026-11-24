// 줄 쓰기 자동 완성 엔진 (11/24): 지난 90일 할 일 제목과 폴더 이름 추천. 앞부분 > 낱말 시작 > 포함 > 초성(ㅈㅂ→장보기),
// 고른 폴더 우선, 같은 제목 합치기, 기본 3개. Gemini Neon 작성(agy-research/autocomplete), Claude 리뷰. 외부 의존 없음.
// 미리 보기 계정의 쓰는 줄(LineV21)에서만 불러옴.
export type PastTask = {
  title: string;
  folderId: string | null;
  doneOrSeenAt: string; /* ISO 날짜 */
};

export type FolderRef = {
  id: string;
  name: string;
  lastUsedAt: string | null;
};

export type TaskSuggestion = {
  title: string;
  folderId: string | null;
  score: number;
};

const CHOSEONG = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const CHOSEONG_SET = new Set<string>(CHOSEONG);
const DAY_MS = 86_400_000;
const WINDOW_DAYS = 90;
const DEFAULT_LIMIT = 3;
const MAX_LIMIT = 8;

const WORD_SEP_RE = /[\s\-_/·()[\]:,]/;
const ISO_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

type ParsedIsoDate = {
  ms: number;
  dateOnly: boolean;
};

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function parseIsoDate(value: string): ParsedIsoDate | null {
  const trimmed = value.trim();
  const dateOnlyMatch = ISO_DATE_ONLY_RE.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    return { ms: Date.UTC(year, month - 1, day), dateOnly: true };
  }

  const dateTimeMatch = ISO_DATETIME_RE.exec(trimmed);
  if (dateTimeMatch) {
    const year = Number(dateTimeMatch[1]);
    const month = Number(dateTimeMatch[2]);
    const day = Number(dateTimeMatch[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    const ms = Date.parse(trimmed);
    if (!Number.isFinite(ms)) return null;
    return { ms, dateOnly: false };
  }

  return null;
}

function cleanSpaces(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/g, ' ');
}

function normalizeKey(text: string): string {
  return cleanSpaces(text).toLowerCase();
}

function resolveLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_LIMIT;
  if (Number.isNaN(limit) || limit <= 0) return 0;
  if (!Number.isFinite(limit)) return MAX_LIMIT;
  return Math.min(MAX_LIMIT, Math.floor(limit));
}

function extractChoseongQuery(normInput: string): string | null {
  const compact = normInput.replace(/\s+/g, '');
  if (compact.length === 0) return null;
  for (let i = 0; i < compact.length; i++) {
    if (!CHOSEONG_SET.has(compact[i])) return null;
  }
  return compact;
}

function hasWordStartMatch(haystack: string, needle: string): boolean {
  let idx = haystack.indexOf(needle, 1);
  while (idx !== -1) {
    if (WORD_SEP_RE.test(haystack[idx - 1])) {
      return true;
    }
    idx = haystack.indexOf(needle, idx + 1);
  }
  return false;
}

export function choseongOf(text: string): string {
  const normalized = text.normalize('NFC').toLowerCase();
  let out = '';
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    if (code >= 0xac00 && code <= 0xd7a3) {
      out += CHOSEONG[((code - 0xac00) / 588) | 0];
    } else if (code >= 0x1100 && code <= 0x1112) {
      out += CHOSEONG[code - 0x1100];
    } else {
      out += normalized[i];
    }
  }
  return out;
}

export function suggestTasks(
  input: string,
  past: PastTask[],
  opts: { today: string; folderId: string | null; limit?: number },
): TaskSuggestion[] {
  const limit = resolveLimit(opts.limit);
  if (limit === 0) return [];

  const normInput = normalizeKey(input);
  if (normInput.length === 0) return [];

  const todayParsed = parseIsoDate(opts.today);
  if (!todayParsed) return [];

  const cutoffMs = todayParsed.ms - WINDOW_DAYS * DAY_MS;
  const todayEndMs = todayParsed.dateOnly
    ? todayParsed.ms + DAY_MS - 1
    : todayParsed.ms;
  const windowSpanMs = Math.max(DAY_MS, todayEndMs - cutoffMs);

  const choQuery = extractChoseongQuery(normInput);
  const targetFolderId =
    opts.folderId !== null && opts.folderId !== '' ? opts.folderId : null;

  type DedupEntry = {
    title: string;
    key: string;
    folderId: string | null;
    timeMs: number;
    order: number;
  };

  const dedup = new Map<string, DedupEntry>();

  for (let i = 0; i < past.length; i++) {
    const item = past[i];
    const parsed = parseIsoDate(item.doneOrSeenAt);
    if (!parsed || parsed.ms < cutoffMs) continue;

    const cleaned = cleanSpaces(item.title);
    if (cleaned.length === 0) continue;

    const key = cleaned.toLowerCase();
    if (key === normInput) continue;

    const existing = dedup.get(key);
    if (
      !existing ||
      parsed.ms > existing.timeMs ||
      (parsed.ms === existing.timeMs &&
        targetFolderId !== null &&
        item.folderId === targetFolderId &&
        existing.folderId !== targetFolderId)
    ) {
      dedup.set(key, {
        title: cleaned,
        key,
        folderId: item.folderId,
        timeMs: parsed.ms,
        order: i,
      });
    }
  }

  type ScoredTask = {
    title: string;
    folderId: string | null;
    score: number;
    tier: number;
    folderMatch: number;
    timeMs: number;
    choPrefix: number;
    order: number;
  };

  const scored: ScoredTask[] = [];

  for (const entry of dedup.values()) {
    let tier = 0;
    let choPrefix = 0;

    if (entry.key.startsWith(normInput)) {
      tier = 4;
    } else if (hasWordStartMatch(entry.key, normInput)) {
      tier = 3;
    } else if (entry.key.includes(normInput)) {
      tier = 2;
    } else if (choQuery !== null) {
      const choCompact = choseongOf(entry.key).replace(/\s+/g, '');
      if (choCompact.includes(choQuery)) {
        tier = 1;
        choPrefix = choCompact.startsWith(choQuery) ? 1 : 0;
      }
    }

    if (tier === 0) continue;

    const folderMatch =
      targetFolderId !== null && entry.folderId === targetFolderId ? 1 : 0;
    const folderBonus = folderMatch * 50;
    const clampedAge = Math.min(
      windowSpanMs,
      Math.max(0, todayEndMs - entry.timeMs),
    );
    const recencyBonus = (1 - clampedAge / windowSpanMs) * 40;
    const score = tier * 100 + folderBonus + recencyBonus;

    scored.push({
      title: entry.title,
      folderId: entry.folderId,
      score,
      tier,
      folderMatch,
      timeMs: entry.timeMs,
      choPrefix,
      order: entry.order,
    });
  }

  scored.sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier;
    if (b.folderMatch !== a.folderMatch) return b.folderMatch - a.folderMatch;
    if (b.timeMs !== a.timeMs) return b.timeMs - a.timeMs;
    if (b.choPrefix !== a.choPrefix) return b.choPrefix - a.choPrefix;
    return a.order - b.order;
  });

  return scored.slice(0, limit).map(({ title, folderId, score }) => ({
    title,
    folderId,
    score,
  }));
}

export function suggestFolders(
  input: string,
  folders: FolderRef[],
  opts?: { limit?: number },
): FolderRef[] {
  const limit = resolveLimit(opts?.limit);
  if (limit === 0) return [];

  const normInput = normalizeKey(input);
  if (normInput.length === 0) return [];

  const choQuery = extractChoseongQuery(normInput);

  type ScoredFolder = {
    folder: FolderRef;
    tier: number;
    lastUsedMs: number;
    choPrefix: number;
    order: number;
  };

  const scored: ScoredFolder[] = [];

  for (let i = 0; i < folders.length; i++) {
    const folder = folders[i];
    const key = normalizeKey(folder.name);
    if (key.length === 0) continue;

    let tier = 0;
    let choPrefix = 0;

    if (key === normInput) {
      tier = 4;
    } else if (key.startsWith(normInput)) {
      tier = 3;
    } else if (key.includes(normInput)) {
      tier = 2;
    } else if (choQuery !== null) {
      const choCompact = choseongOf(key).replace(/\s+/g, '');
      if (choCompact.includes(choQuery)) {
        tier = 1;
        choPrefix = choCompact.startsWith(choQuery) ? 1 : 0;
      }
    }

    if (tier === 0) continue;

    const parsed =
      folder.lastUsedAt !== null ? parseIsoDate(folder.lastUsedAt) : null;
    const lastUsedMs = parsed ? parsed.ms : -Infinity;

    scored.push({
      folder,
      tier,
      lastUsedMs,
      choPrefix,
      order: i,
    });
  }

  scored.sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier;
    if (b.lastUsedMs !== a.lastUsedMs) return b.lastUsedMs - a.lastUsedMs;
    if (b.choPrefix !== a.choPrefix) return b.choPrefix - a.choPrefix;
    return a.order - b.order;
  });

  return scored.slice(0, limit).map((item) => item.folder);
}

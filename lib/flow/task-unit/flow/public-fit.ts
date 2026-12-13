/**
 * 바깥 연결 1단계 v1.2 (SCENARIOS-v1 2절, 12/10 사용자 "추천대로 ㄱ"): what the receiver fits to their own case without
 * signing in — the 기준 날 and the lines (or whole 단계) they leave out — lives in one place only: after '#' in the
 * address. The browser never sends it to a server; another browser, a calendar memo link and the way back from
 * signing in all carry it as it is. Nothing here is stored.
 *
 * Shape: `#d=2027-02-27&off=3.7.s2&c=8&i=1&v=1a2b3c4d`
 *   d   the 기준 날 (yyyy-mm-dd), one per independent 기준 날 in the draft's order, '.'-joined, '_' for one not picked
 *       (trailing ones dropped): one 기준 날 reads as before, `d=2027-02-27`; two read `d=2027-02-27.2027-03-10` or `d=_.2027-03-10`
 *   off left-out lines: 1-based positions in the published draft's steps; `s<n>` a whole 단계 (1-based in sections).
 *   offIds first-cut calendar links only: dot-separated step IDs, including every member of an excluded section.
 *   c   how many events the calendar file carried (only in the memo link: "N개 넣었던 계획")
 *   i   open "FlowMe로 가져오기" once on arrival (after the in-app browser hand-off or signing in); dropped on read
 *   v   the version the fit was made on: the first 8 hex of its version id (Codex 5f749037 FIX 1). A page showing another
 *       version drops the whole fit and says so, since `d` and `off` may point elsewhere there.
 * Any other key, a repeated key or a malformed value: the hash is not ours and is left alone.
 */
import { FIRST_CUT_QA } from './first-cut-qa';
import type { FlowDraftV14 } from './types';

export type PublicFit = {
  /** The 기준 날 per independent 기준 날, in the draft's order (null: not picked). Empty when none. */
  dates: (string | null)[];
  /** The version tag (publicFitVersion) the fit was made on, or null (an older address: taken as it is). */
  ver: string | null;
  /** 1-based step positions left out one by one (sorted, unique). */
  off: number[];
  /** 1-based 단계 positions left out whole (sorted, unique). */
  offSections: number[];
  offIds?: string[];
  /** Events the calendar file carried when this address went into its memo. */
  count: number | null;
  /** Continue into "FlowMe로 가져오기" once. */
  resume: boolean;
  /** Keep the version in the fragment. Pinning a stale ?version= would 404 after the next publication. */
  version?: string;
  step?: string;
};

export const EMPTY_FIT: PublicFit = { dates: [], ver: null, off: [], offSections: [], count: null, resume: false };

/** The short version tag a fit carries ('v'): the first 8 hex of a 'fver-…' id, or null. */
export function publicFitVersion(versionId: unknown): string | null {
  return typeof versionId === 'string' && /^fver-[0-9a-f]{8}-/.test(versionId) ? versionId.slice(5, 13) : null;
}
const MAX_DATES = 3;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_POS = 500;
const STEP_ID = /^[A-Za-z0-9_-]{1,140}$/;
// Keep the old limit for ordinary fits. A full calendar can exclude up to 500 public step IDs.
const MAX_CALENDAR_HASH = 2000 + MAX_POS * 141;

function realDate(v: string): boolean {
  if (!DATE.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 1900 && t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

const uniqSorted = (xs: number[]) => [...new Set(xs)].sort((a, b) => a - b);

/** The fit an address hash names, or null when the hash is empty or not ours. */
export function readPublicFit(hash: string, enabled = FIRST_CUT_QA): PublicFit | null {
  if (typeof hash !== 'string' || !hash.startsWith('#') || hash.length < 2 || hash.length > MAX_CALENDAR_HASH) return null;
  if (hash.length > 2000 && !(enabled && hash.includes('offIds='))) return null;
  const fit: PublicFit = { ...EMPTY_FIT, dates: [], off: [], offSections: [] };
  const seen = new Set<string>();
  for (const part of hash.slice(1).split('&')) {
    const eq = part.indexOf('=');
    if (eq < 1) return null;
    const key = part.slice(0, eq), value = part.slice(eq + 1);
    if (seen.has(key)) return null;
    seen.add(key);
    if (key === 'd') {
      const days = value.split('.');
      if (days.length > MAX_DATES || days[days.length - 1] === '_' || !days.every(d => d === '_' || realDate(d))) return null;
      fit.dates = days.map(d => (d === '_' ? null : d));
    } else if (key === 'v') {
      if (!/^[0-9a-f]{8}$/.test(value)) return null;
      fit.ver = value;
    } else if (key === 'off') {
      if (!value) return null;
      for (const tok of value.split('.')) {
        const m = /^(s?)([1-9]\d{0,2})$/.exec(tok);
        if (!m || Number(m[2]) > MAX_POS) return null;
        (m[1] ? fit.offSections : fit.off).push(Number(m[2]));
      }
    } else if (enabled && key === 'offIds') {
      const ids = value.split('.');
      if (ids.length > MAX_POS || !ids.every(id => STEP_ID.test(id)) || new Set(ids).size !== ids.length) return null;
      fit.offIds = ids;
    } else if (key === 'c') {
      if (!/^[1-9]\d{0,3}$/.test(value)) return null;
      fit.count = Number(value);
    } else if (enabled && key === 'version' && new RegExp('^' + PUBLIC_VERSION + '$').test(value)) {
      fit.version = value;
    } else if (enabled && key === 'step' && STEP_ID.test(value)) {
      fit.step = value;
    } else if (key === 'i') {
      if (value !== '1') return null;
      fit.resume = true;
    } else return null;
  }
  if ((fit.step || fit.version) && (!fit.step || !fit.version || fit.ver !== publicFitVersion(fit.version))) return null;
  if (fit.offIds && (!fit.step || !fit.count || seen.has('off') || fit.offIds.includes(fit.step))) return null;
  fit.off = uniqSorted(fit.off);
  fit.offSections = uniqSorted(fit.offSections);
  return fit;
}

/** The hash for a fit ('' when there is nothing to carry). */
export function writePublicFit(fit: PublicFit, enabled = FIRST_CUT_QA): string {
  const parts: string[] = [];
  const dates = fit.dates.slice(0, MAX_DATES).map(d => (d && realDate(d) ? d : null));
  while (dates.length && dates[dates.length - 1] === null) dates.pop();
  if (dates.length) parts.push('d=' + dates.map(d => d ?? '_').join('.'));
  const calendar = enabled && fit.version && fit.step && fit.ver === publicFitVersion(fit.version)
    && new RegExp('^' + PUBLIC_VERSION + '$').test(fit.version) && STEP_ID.test(fit.step);
  if (calendar && fit.offIds?.length && fit.offIds.length <= MAX_POS && fit.offIds.every(id => STEP_ID.test(id))) {
    parts.push('offIds=' + fit.offIds.join('.'));
  } else {
    const off = [...uniqSorted(fit.off).map(String), ...uniqSorted(fit.offSections).map(n => 's' + n)];
    if (off.length) parts.push('off=' + off.join('.'));
  }
  if (fit.count && fit.count > 0) parts.push('c=' + Math.floor(fit.count));
  if (fit.resume) parts.push('i=1');
  // the version goes with something to carry, never alone
  if (parts.length && fit.ver && /^[0-9a-f]{8}$/.test(fit.ver)) parts.push('v=' + fit.ver);
  if (calendar) {
    parts.push('version=' + fit.version, 'step=' + fit.step);
  }
  return parts.length ? '#' + parts.join('&') : '';
}

/** Step ids and 단계 keys a fit leaves out of this draft (positions past the end are ignored). */
export function fitOffSets(draft: Pick<FlowDraftV14, 'steps' | 'sections'>, fit: Pick<PublicFit, 'off' | 'offSections' | 'offIds'>): {
  steps: Set<string>; sections: Set<string>;
} {
  const sections = new Set<string>();
  if (fit.offIds) {
    const excluded = new Set(fit.offIds);
    const steps = new Set(draft.steps.filter(s => excluded.has(s.id)).map(s => s.id));
    // Reconstruct a whole-section check only if every current member was excluded by ID.
    for (const sec of draft.sections ?? []) {
      const members = draft.steps.filter(s => s.sectionKey === sec.key);
      if (members.length && members.every(s => steps.has(s.id))) sections.add(sec.key);
    }
    return { steps, sections };
  }
  for (const n of fit.offSections) {
    const sec = draft.sections?.[n - 1];
    if (sec) sections.add(sec.key);
  }
  const steps = new Set<string>();
  draft.steps.forEach((s, i) => {
    if (fit.off.includes(i + 1) || (s.sectionKey && sections.has(s.sectionKey))) steps.add(s.id);
  });
  return { steps, sections };
}

/** Back from ids to the positions the address carries. Steps of a 단계 left out whole are not listed one by one. */
export function fitPositions(draft: Pick<FlowDraftV14, 'steps' | 'sections'>, offSteps: ReadonlySet<string>, offSections: ReadonlySet<string>): {
  off: number[]; offSections: number[];
} {
  const secPos: number[] = [];
  (draft.sections ?? []).forEach((sec, i) => { if (offSections.has(sec.key)) secPos.push(i + 1); });
  const off: number[] = [];
  draft.steps.forEach((s, i) => {
    if (offSteps.has(s.id) && !(s.sectionKey && offSections.has(s.sectionKey))) off.push(i + 1);
  });
  return { off, offSections: secPos };
}

/** The address to share with someone else: no fit, no other hash. */
export function cleanPublicUrl(href: string): string {
  const i = href.indexOf('#');
  return i < 0 ? href : href.slice(0, i);
}

/**
 * F2: the way back from signing in. Before the public page sends the tab to /alpha/login it keeps its own address
 * (the /f path and the fit hash) in this tab's session storage; the sign-in lands there instead of /alpha, once and
 * within half an hour. Only a /f path with a fit hash we read back is kept: never anything private.
 */
export const PUBLIC_RETURN_KEY = 'flowme-public-return/1';
export const PUBLIC_RETURN_MS = 30 * 60_000;
const PUBLIC_VERSION = 'fver-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
// Codex 5f749037 FIX 1: a page opened on one version (`?version=`) comes back to that version.
// 부탁 링크: the ask mark (?ask=1) comes back too, so the sign-in return opens the ask again. Version first, then ask.
const PUBLIC_PATH = new RegExp('^/(alpha/)?f/[A-Za-z0-9_-]{1,80}(\\?version=' + PUBLIC_VERSION + '(&ask=1)?|\\?ask=1)?$');

/**
 * What of this page's query the way back and the memo link keep: `?version=<id>` when the page was opened on one, and the
 * ask mark when the page is an open ask (`ask`, decided by the page, not read from the address). Nothing else of the query.
 */
export function publicPlaceQuery(search: string, ask = false): string {
  const version = new URLSearchParams(search).get('version');
  const parts = version && new RegExp('^' + PUBLIC_VERSION + '$').test(version) ? ['version=' + version] : [];
  if (ask) parts.push('ask=1');
  return parts.length ? '?' + parts.join('&') : '';
}

export function publicReturnPlace(place: unknown): place is string {
  if (typeof place !== 'string' || place.length > 2200) return false;
  const i = place.indexOf('#');
  const path = i < 0 ? place : place.slice(0, i), hash = i < 0 ? '' : place.slice(i);
  if (!PUBLIC_PATH.test(path)) return false;
  if (!hash) return true;
  const fit = readPublicFit(hash);
  return !!fit && writePublicFit(fit) === hash;
}

export function rememberPublicReturn(storage: Pick<Storage, 'setItem' | 'removeItem'> | null, place: string, now: number): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(PUBLIC_RETURN_KEY);
    if (!publicReturnPlace(place)) return false;
    storage.setItem(PUBLIC_RETURN_KEY, JSON.stringify({ place, at: now }));
    return true;
  } catch { return false; }
}

/** The kept place; `take` removes it (the sign-in's landing), a peek leaves it for the redirect. */
export function readPublicReturn(storage: Pick<Storage, 'getItem' | 'removeItem'> | null, now: number, take: boolean): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PUBLIC_RETURN_KEY);
    if (take) storage.removeItem(PUBLIC_RETURN_KEY);
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (!value || typeof value !== 'object') return null;
    const { place, at } = value as { place?: unknown; at?: unknown };
    return typeof at === 'number' && at <= now && now - at <= PUBLIC_RETURN_MS && publicReturnPlace(place) ? place : null;
  } catch { return null; }
}

/** A phone or tablet browser (or an in-app one); anything else counts as a PC, where FlowMe comes first. */
export function phoneUserAgent(ua: string | null | undefined): boolean {
  return !!ua && /Android|iPhone|iPad|iPod|Mobile|KAKAOTALK/i.test(ua);
}

/** F2 from the public page: keep its address in this tab's session storage just before going to sign in. */
export function rememberPublicReturnInTab(place: string): boolean {
  let storage: Storage | null = null;
  try { storage = window.sessionStorage; } catch { storage = null; }
  return rememberPublicReturn(storage, place, Date.now());
}

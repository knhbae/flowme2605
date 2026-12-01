// 링크 항목 (planning LINK-FIELD-PLAN-v1.md, 사용자 12/1 승인: 여러 개 최대 5, 도메인 + 직접 붙인 이름, http·https만).
// Stored inside own_values as `links: [{url, label?}]` on tasks (tu_tasks_v1.own_values), repeats (tu_repeats_v1.own_values)
// and occurrence overrides (tu_occurrences_v1.ext.own_values, the whole list replaces the repeat's list for that day; an
// empty list there means "no links this time"). Mirrors SQL flowme_private.tu_own_values_valid_v1 after
// supabase/migrations/20261202100000_flowme_tu_links_v1.sql. Not in EXTRA_KEYS: that registry is text-only and drives the
// detail rows and "+ chip" UI, which must not show links until the user has seen the mockup.

/**
 * Deploy gate (same two steps as REPEAT_EXTRAS_WRITE):
 * - false (read step): the app reads, keeps and validates `links` wherever own_values travels, but no command ever
 *   writes a new or changed list (`linkOps`/`nextLinks` callers get null, send gate strips own_values link changes).
 * - true (now, 묶음 5 2단계 F4; after 20261202100000 is applied and the UI mockup is approved): link commands are sent.
 */
export const LINKS_WRITE: boolean = true;

export const LINK_LIMITS = { count: 5, url: 2048, label: 100 } as const;

export type TuLink = { url: string; label?: string };

// JS String.prototype.trim's whitespace, the same list as tu_goal_valid_v1 (20261126160000) uses in btrim.
const TRIM = ' \t\n\r\u000B\u000C\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF';
// A URL holds no space, control or invisible separator (SQL: U&'[\0001-\0020\007F-\00A0\2028\2029\3000\FEFF]').
const URL_BAD = /[\u0000-\u0020\u007F-\u00A0\u2028\u2029\u3000\uFEFF]/u;
// Lowercase http/https scheme, then a host that does not start with / ? # (SQL: '^https?://[^/?#]').
const URL_HEAD = /^https?:\/\/[^/?#]/;
const LABEL_BAD = /[\u0000-\u001F\u007F-\u009F]/u;
const SURROGATE = /[\uD800-\uDFFF]/u;
const codePoints = (s: string) => [...s].length;
const plainObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x) &&
  (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);

export function isLinkUrl(x: unknown): x is string {
  if (typeof x !== 'string' || x.length > LINK_LIMITS.url * 2 || SURROGATE.test(x)) return false;
  const n = codePoints(x);
  return n >= 1 && n <= LINK_LIMITS.url && !URL_BAD.test(x) && URL_HEAD.test(x);
}

export function isLinkLabel(x: unknown): x is string {
  if (typeof x !== 'string' || x.length > LINK_LIMITS.label * 2 || SURROGATE.test(x) || LABEL_BAD.test(x)) return false;
  const n = codePoints(x);
  if (n < 1 || n > LINK_LIMITS.label) return false;
  return !TRIM.includes(x[0]) && !TRIM.includes(x[x.length - 1]);
}

export function isLink(x: unknown): x is TuLink {
  if (!plainObject(x) || !Object.hasOwn(x, 'url')) return false;
  if (Object.keys(x).some(k => k !== 'url' && k !== 'label')) return false;
  return isLinkUrl(x.url) && (!Object.hasOwn(x, 'label') || isLinkLabel(x.label));
}

/** 0..5 links (SQL: jsonb array, length 0..5, every item checked). An empty list is valid (an occurrence's "none this time"). */
export function isLinkList(x: unknown): x is TuLink[] {
  return Array.isArray(x) && x.length <= LINK_LIMITS.count && x.every(isLink);
}

/**
 * Reads links for display. Never throws: a malformed or future-shaped list gives the valid items only (at most 5), and an
 * item with an unknown key is shown by its url and label when those are valid.
 */
export function readLinks(own: unknown): TuLink[] {
  if (!plainObject(own) || !Array.isArray(own.links)) return [];
  const out: TuLink[] = [];
  for (const item of own.links) {
    if (!plainObject(item) || !isLinkUrl(item.url)) continue;
    out.push(isLinkLabel(item.label) ? { url: item.url, label: item.label } : { url: item.url });
    if (out.length === LINK_LIMITS.count) break;
  }
  return out;
}

/** True when own_values carries its own `links` key (an occurrence override, even an empty one). */
export function hasLinksKey(own: unknown): boolean {
  return plainObject(own) && Object.hasOwn(own, 'links');
}

/** A repeat's links for one day: the occurrence's list wins as a whole when it has one, else the repeat's. */
export function resolveRepeatLinks(
  repeat: { own_values?: unknown } | null | undefined,
  occurrence?: { ext?: { own_values?: unknown } | null } | null,
): TuLink[] {
  const override = occurrence?.ext?.own_values;
  return hasLinksKey(override) ? readLinks(override) : readLinks(repeat?.own_values);
}

/**
 * The address a user typed or pasted, as it is stored, or null when it is not an http/https address.
 * Trims, adds https:// before "www.", lowercases the scheme; otherwise keeps the text as typed (no punycode or re-encoding).
 */
export function normalizeLinkUrl(text: string): string | null {
  let t = text.replace(/[\r\n]+/g, '').trim();
  if (/^www\./i.test(t)) t = 'https://' + t;
  const scheme = /^(https?):\/\//i.exec(t);
  if (!scheme) return null;
  t = scheme[1].toLowerCase() + t.slice(scheme[1].length);
  return isLinkUrl(t) ? t : null;
}

/** A label as stored: one line, trimmed, at most 100 characters; empty means none. */
export function normalizeLinkLabel(text: string): string | undefined {
  const t = [...text.replace(/[\u0000-\u001F\u007F-\u009F]+/gu, ' ').trim()].slice(0, LINK_LIMITS.label).join('').trim();
  return t && isLinkLabel(t) ? t : undefined;
}

/** The site shown for a link: its host without "www." (eclass.school.ac.kr), or the raw head when it does not parse. */
export function linkSite(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url;
  } catch {
    return url.replace(/^https?:\/\//, '').split(/[/?#]/)[0];
  }
}

/** One line for a link without a label: "eclass.school.ac.kr › assign/2931" (the path cut to 40 characters). */
export function linkTitle(link: TuLink): string {
  if (link.label) return link.label;
  const site = linkSite(link.url);
  let rest = '';
  try {
    const u = new URL(link.url);
    rest = (u.pathname.replace(/^\/+|\/+$/g, '') + u.search).slice(0, 40);
  } catch { rest = ''; }
  return rest ? site + ' › ' + rest : site;
}

/** Same list (order, urls, labels). */
export function sameLinks(a: readonly TuLink[], b: readonly TuLink[]): boolean {
  return a.length === b.length && a.every((l, i) => l.url === b[i].url && (l.label ?? null) === (b[i].label ?? null));
}

/** Cleans a list the UI built: drops invalid items and duplicate urls (first wins), keeps at most 5. */
export function cleanLinks(links: readonly { url: string; label?: string | null }[]): TuLink[] {
  const out: TuLink[] = [];
  const seen = new Set<string>();
  for (const l of links) {
    const url = normalizeLinkUrl(l.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const label = l.label ? normalizeLinkLabel(l.label) : undefined;
    out.push(label ? { url, label } : { url });
    if (out.length === LINK_LIMITS.count) break;
  }
  return out;
}

/** Text export line: "링크: 이름 주소" or "링크: 주소". */
export function linkExportLine(link: TuLink): string {
  return '링크: ' + (link.label ? link.label + ' ' : '') + link.url;
}

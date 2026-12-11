// 날짜 말 읽기 (TECH-DESIGN §2-1 `when`; stress/sim.mjs parseWhen 349, detectRelatives 233, detectRepeat 199, resolveAuto 325).
// One cleaned line → its date (P1: 쓴 모양대로), its period end, its time and its '확인' tags. Shared by Flow text, paste and
// one-line input (P6: 어디서나 같은 순서).
import { nameToken, nearMilestone } from './near-name';
import type { ReadAnchorRef, ReadCheck, ReadDay, ReadGap, ReadPoint, ReadRepeatRule, ReadTime, ReadVia, ReadWhen } from './types';

/** What the line's base search can see (P6): the milestones in reach, the 묶음 milestone, the folder's first milestone. */
export type WhenContext = { milestones: readonly { key: string; name: string }[]; sectionMilestoneKey: string | null; firstMilestoneKey: string | null };
export type WhenResult = { when: ReadWhen; due: ReadPoint | null; title: string; time: ReadTime | null; checks: ReadCheck[] };

const DOW: Record<string, number> = { 일: 0, 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6 };
const NUM = '(\\d{1,3}|한|두|세|석|네|넉|다섯|여섯|일곱|여덟|아홉|열)';
const KNUM: Record<string, number> = { 한: 1, 두: 2, 세: 3, 석: 3, 네: 4, 넉: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10 };
const toInt = (s: string) => (/^\d+$/.test(s) ? +s : KNUM[s]);
/** unit word → [months, days] per one */
const UNIT: Record<string, [number, number]> = { 일: [0, 1], 주: [0, 7], 주일: [0, 7], 개월: [1, 0], 달: [1, 0], 년: [12, 0], 해: [12, 0] };
const NTH: Record<string, number> = { 첫째: 1, 둘째: 2, 셋째: 3, 넷째: 4, 다섯째: 5, 마지막: -1 };
const WORD_GAP: Record<string, [number, number]> = { 하루: [0, 1], 이틀: [0, 2], 사흘: [0, 3], 나흘: [0, 4], 보름: [0, 15], 일주일: [0, 7] };

const WD = '(?:\\s*\\(\\s*([월화수목금토일])(?:요일)?\\s*\\))?';
const GAP_SRC = `${NUM}\\s*(주일|개월|일|주|달|년|해)\\s*(전|뒤|후)`;
const LUNAR_RE = /매년\s*음력\s*(윤\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일/;
const LUNAR_ONCE_RE = /음력\s*(윤\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일/;
const EXPLICIT_RE = new RegExp(`(\\d{4})\\s*년\\s*(\\d{1,2})\\s*월\\s*(\\d{1,2})\\s*일${WD}`, 'g');
const FIXED_KO_RE = new RegExp(`(?<!\\d)(\\d{1,2})\\s*월\\s*(\\d{1,2})\\s*일(?!\\s*(?:마다|에\\s*한))${WD}`, 'g');
/**
 * What after 'N/M' makes it an amount, not a date (PASTE-RULES R5 '분수와 날짜', 12/11): a unit right after it or one space
 * after it ('1/4포기', '3/4컵 설탕', '1/4 컵'), or 분기·완료·가격·할인·지점·확률·점·인분·크기. A unit must end its word, so
 * '3/4 병원', '12/24 장보기', '1/4 모임' stay dates; one-syllable units that are also everyday words ('장 보기', '개 산책')
 * count only when written right after the number ('1/2개').
 */
const FRACTION_NEXT = [
  '\\s?(?:큰술|작은술|티스푼|스푼|숟가락|꼬집|포기|조각|줄기|봉지|kg|mg|ml|mL|g|L)(?:으로|만큼|정도|을|를|은|는|이|가|에|씩|만|과|와|로|의)?(?![가-힣A-Za-z])',
  '\\s?(?:컵|줌|톨|캔)(?:씩|정도)?(?![가-힣A-Za-z])',
  '(?:개|대|모|알|봉|팩|병|장|쪽|T|t)(?:씩|정도)?(?![가-힣A-Za-z])',
  '\\s?(?:분기|완료|가격|할인|지점|확률|인분|크기)',
  '\\s?점(?![가-힣])',
].join('|');
const FIXED_SLASH_RE = new RegExp(`(?<![\\d/])(\\d{1,2})\\/(\\d{1,2})(?![\\d/])(?!${FRACTION_NEXT})(?:일)?${WD}`, 'g');
const VAGUE_RE = /(\d{1,2})\s*월\s*(초순|중순|하순|초|말)(?!일)|연초|연말|연중|즈음|무렵|(?<![0-9])쯤|다음\s*달|이번\s*달|다음\s*주|이번\s*주|월말|월초|학기\s*초|개학\s*(?:전|후)|방학\s*(?:전|중|때)|언젠가|조만간|틈틈이/;
const TIME_RE = /(?<![\d:])(\d{1,2})\s*시(?:\s*(반|(\d{1,2})\s*분))?(?=$|\s|에|까지|부터|쯤|정각|~|-|,|\)|\d)/g;
const CLOCK_RE = /(?<![\d:])(\d{1,2}):(\d{2})(?!\d)/g;
const AMPM_RE = /오전|오후|아침|저녁|밤|새벽|낮|점심|정오|자정|AM|PM/i;
const PM_RE = /오후|저녁|밤|PM/i;
const TILDE_RE = /[~∼〜～]/g;

const gap = (months: number, days: number): ReadGap => ({ months: months || 0, days: days || 0 });
const addGap = (a: ReadGap, b: ReadGap): ReadGap => gap(a.months + b.months, a.days + b.days);
const gapFromWords = (n: number, unitWord: string, dirWord: string): ReadGap => {
  const [m, d] = UNIT[unitWord], s = dirWord === '전' ? -1 : 1;
  return gap(s * n * m, s * n * d);
};
/** Days, roughly (only the sign and size matter: rule '라' and the one-line '전/뒤'). */
export const approxDays = (g: ReadGap) => g.months * 30 + g.days;

type Rel = { start: number; end: number; gap: ReadGap; anchor: 'auto' | 'birth'; form: string; phrase: string };
type Hit = { start: number; end: number; prio: number; phrase: string } & ({ type: 'fixed'; day: ReadDay } | { type: 'rel'; rel: Rel } | { type: 'bad'; phrase: string });

const mask = (s: string, a: number, b: number) => s.slice(0, a) + ' '.repeat(b - a) + s.slice(b);
const daysIn = (y: number | null, m: number) => [31, y === null || (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

function firstGapAt(text: string): { index: number; len: number; gap: ReadGap } | null {
  const found: { index: number; len: number; gap: ReadGap }[] = [];
  for (const x of text.matchAll(new RegExp(GAP_SRC, 'g'))) found.push({ index: x.index!, len: x[0].length, gap: gapFromWords(toInt(x[1]), x[2], x[3]) });
  for (const x of text.matchAll(/(하루|이틀|사흘|나흘|보름|일주일)\s*(전|뒤|후)/g)) {
    const [m, d] = WORD_GAP[x[1]], s = x[2] === '전' ? -1 : 1;
    found.push({ index: x.index!, len: x[0].length, gap: gap(s * m, s * d) });
  }
  return found.sort((a, b) => a.index - b.index)[0] ?? null;
}

/** Relative date words with their place in `t` (sim detectRelatives + 'N시간 M분 전'). */
function relatives(t: string): Rel[] {
  const out: Rel[] = [];
  const push = (r: Rel) => { if (!out.some(o => r.start < o.end && r.end > o.start)) out.push(r); };
  const at = (x: RegExpExecArray | RegExpMatchArray, g: ReadGap, anchor: 'auto' | 'birth', form: string): Rel =>
    ({ start: x.index!, end: x.index! + x[0].length, gap: g, anchor, form, phrase: x[0] });
  let m: RegExpExecArray | null;
  if ((m = /(?<![A-Za-z])D\s*[-−–]?\s*day(?![A-Za-z])|디데이/i.exec(t))) push(at(m, gap(0, 0), 'auto', 'D'));
  for (const x of t.matchAll(/(?<![A-Za-z])D\s*([-+−–])\s*(\d{1,4})(?!\d)(?:\s*일(?![가-힣]))?/gi)) push(at(x, gap(0, (x[1] === '+' ? 1 : -1) * +x[2]), 'auto', 'D'));
  // 생후 · 백일 · 돌 (§10): 생후 N일 = +N일, 백일 = +99일, 돌 = +12개월, then one more gap may follow ('돌 2주 전' = {12, −14})
  const birth = (start: number, phrase: string, g: ReadGap, form: string) => {
    const rest = t.slice(start + phrase.length), lead = /^\s*/.exec(rest)![0].length, extra = firstGapAt(rest);
    if (extra && extra.index === lead) push({ start, end: start + phrase.length + lead + extra.len, gap: addGap(g, extra.gap), anchor: 'birth', form, phrase: phrase + rest.slice(0, lead + extra.len) });
    else push({ start, end: start + phrase.length, gap: g, anchor: 'birth', form, phrase });
  };
  for (const x of t.matchAll(new RegExp(`생후\\s*${NUM}\\s*(일|주|개월|달|년)`, 'g'))) {
    const [mo, d] = UNIT[x[2]], n = toInt(x[1]);
    birth(x.index!, x[0], gap(n * mo, n * d), '생후');
  }
  if ((m = /백일/.exec(t))) birth(m.index, m[0], gap(0, 99), '백일');
  if ((m = /(?:^|(?<=[\s(]))돌(?=$|\s|잔치|상|사진|반지|복|날|떡|준비|선물|에|전|까지|\))/.exec(t))) birth(m.index, m[0], gap(12, 0), '돌');
  // 'N시간 M분 전' (§11): the same day as its base (or whole days back for 24시간+); the time itself is not kept
  for (const x of t.matchAll(/(\d{1,3})\s*시간(?:\s*(\d{1,2})\s*분)?\s*(전|뒤|후)/g)) {
    const minutes = +x[1] * 60 + (x[2] ? +x[2] : 0), s = x[3] === '전' ? -1 : 1;
    push(at(x, gap(0, s * Math.floor(minutes / 1440)), 'auto', 'hours'));
  }
  for (const x of t.matchAll(new RegExp(GAP_SRC, 'g'))) {
    const g = gapFromWords(toInt(x[1]), x[2], x[3]);
    const start = x.index!, end = start + x[0].length;
    if (g.months !== 0 && g.days === 0) {
      const rest = t.slice(end), lead = /^\s+/.exec(rest)?.[0].length ?? 0;
      if (lead > 0) {
        const afterLead = rest.slice(lead);
        const dw = /^(?:전날(?!짜)|다음\s*날(?!짜)|이튿날)/.exec(afterLead);
        if (dw) {
          const d = /전날/.test(dw[0]) ? -1 : 1;
          push({ start, end: end + lead + dw[0].length, gap: addGap(g, gap(0, d)), anchor: 'auto', form: 'gap', phrase: x[0] + rest.slice(0, lead + dw[0].length) });
          continue;
        }
        const extra = firstGapAt(afterLead);
        if (extra && extra.index === 0 && extra.gap.months === 0 && extra.gap.days !== 0) {
          push({ start, end: end + lead + extra.len, gap: addGap(g, extra.gap), anchor: 'auto', form: 'gap', phrase: x[0] + rest.slice(0, lead + extra.len) });
          continue;
        }
      }
    }
    push(at(x, g, 'auto', 'gap'));
  }
  for (const x of t.matchAll(/(하루|이틀|사흘|나흘|보름|일주일)\s*(전|뒤|후)/g)) {
    const [mo, d] = WORD_GAP[x[1]], s = x[2] === '전' ? -1 : 1;
    push(at(x, gap(s * mo, s * d), 'auto', 'gap'));
  }
  for (const x of t.matchAll(/전날(?!짜)|다음\s*날(?!짜)|이튿날|당일|같은\s*날/g)) {
    const n = /전날/.test(x[0]) ? -1 : /다음|이튿/.test(x[0]) ? 1 : 0;
    push(at(x, gap(0, n), 'auto', 'dayword'));
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Calendar dates and relative dates in reading order, without overlaps. A month/day that cannot exist is a 'bad' hit. */
function dateHits(text: string): Hit[] {
  const hits: Hit[] = [];
  let work = text;
  const fixed = (re: RegExp, prio: number, read: (x: RegExpMatchArray) => { year: number | null; month: number; day: number; wd?: string }) => {
    for (const x of work.matchAll(re)) {
      const r = read(x), start = x.index!, end = start + x[0].length;
      if (r.month < 1 || r.month > 12 || r.day < 1 || r.day > 31) continue; // '24/7 상담' is not a date
      const day: ReadDay = { year: r.year, month: r.month, day: r.day, weekday: r.wd ? DOW[r.wd] : null };
      hits.push(r.day > daysIn(r.year, r.month) ? { start, end, prio, phrase: x[0].trim(), type: 'bad' } : { start, end, prio, phrase: x[0].trim(), type: 'fixed', day });
    }
    for (const h of hits) work = mask(work, h.start, h.end);
  };
  fixed(EXPLICIT_RE, 2, x => ({ year: +x[1], month: +x[2], day: +x[3], wd: x[4] }));
  fixed(FIXED_KO_RE, 3, x => ({ year: null, month: +x[1], day: +x[2], wd: x[3] }));
  fixed(FIXED_SLASH_RE, 3, x => ({ year: null, month: +x[1], day: +x[2], wd: x[3] }));
  for (const r of relatives(work)) hits.push({ start: r.start, end: r.end, prio: 4, phrase: r.phrase, type: 'rel', rel: r });
  return hits.sort((a, b) => a.start - b.start);
}

function parseWeeklyDays(after: string): { days: number[]; used: string } {
  const days: number[] = [], used: string[] = [];
  for (const tok of after.trim().split(/\s+/)) {
    const core = tok.replace(/요일/g, '').replace(/[·,、/및와과]/g, '').replace(/(에|마다)$/, '');
    if (core && [...core].every(ch => ch in DOW)) { for (const ch of core) days.push(DOW[ch]); used.push(tok); } else break;
  }
  return { days: [...new Set(days)], used: used.join(' ') };
}

/** sim detectRepeat. 정해진 날부터 → from 'plan' (D2), else counted from the day it was done. */
function detectRepeat(t: string): { index: number; match: string; rule: ReadRepeatRule } | null {
  let m: RegExpExecArray | null;
  if ((m = /매일/.exec(t))) return { index: m.index, match: m[0], rule: { type: 'daily' } };
  if ((m = /평일\s*마다|평일\s*매일|매\s*평일/.exec(t))) return { index: m.index, match: m[0], rule: { type: 'weekly', days: [1, 2, 3, 4, 5] } };
  if ((m = /주말\s*마다|매\s*주말/.exec(t))) return { index: m.index, match: m[0], rule: { type: 'weekly', days: [6, 0] } };
  if ((m = /주\s*(\d{1,2})\s*(?:번|회)/.exec(t))) return { index: m.index, match: m[0], rule: { type: 'perWeek', count: +m[1] } };
  if ((m = /매\s*(?:달|월)\s*말일/.exec(t))) return { index: m.index, match: m[0], rule: { type: 'monthlyLast' } };
  if ((m = /매\s*(?:달|월)\s*(첫째|둘째|셋째|넷째|다섯째|마지막)\s*(?:주\s*)?([월화수목금토일])(?:요일)?/.exec(t)))
    return { index: m.index, match: m[0], rule: { type: 'monthlyNth', nth: NTH[m[1]], dow: DOW[m[2]] } };
  if ((m = /매\s*(?:달|월)\s*(\d{1,2})\s*일/.exec(t))) return { index: m.index, match: m[0], rule: { type: 'monthlyDay', day: +m[1] } };
  if ((m = /매년\s*((?:\d{1,2}\s*[·,/、]\s*)*\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(t)))
    return { index: m.index, match: m[0], rule: { type: 'yearly', months: m[1].split(/[·,/、]/).map(x => +x.trim()), day: +m[2] } };
  const iv = new RegExp(`(정해진\\s*날\\s*부터\\s*)?(끝내고\\s*)?${NUM}\\s*(일|주|개월|달|년)\\s*(?:마다|에\\s*한\\s*번)`).exec(t);
  if (iv) {
    const [mo, d] = UNIT[iv[4]], n = toInt(iv[3]);
    return { index: iv.index, match: iv[0], rule: { type: 'interval', months: n * mo, days: n * d, from: iv[1] ? 'plan' : 'done' } };
  }
  if ((m = /매주/.exec(t))) {
    const after = t.slice(m.index + 2), wd = parseWeeklyDays(after), lead = /^\s*/.exec(after)![0];
    return { index: m.index, match: wd.used ? `매주${lead}${wd.used}` : '매주', rule: { type: 'weekly', days: wd.days.length ? wd.days : null } };
  }
  return null;
}
const REPEAT_COUNT_RE = /\(\s*(\d{1,3})\s*번\s*\)|(\d{1,3})\s*번\s*(?:까지|만)/;

/** P6 (v1.4): the line's own name (near names + 'near-name') → 묶음 milestone → folder's first → none (e1: never today, never the line above). */
export function resolveBase(rel: { start: number; anchor: 'auto' | 'birth' }, text: string, ctx: WhenContext): { key: string | null; via: ReadVia | 'none'; nameStart?: number } {
  const ms = ctx.milestones;
  if (rel.anchor === 'birth') {
    const births = ms.filter(m => /출생|태어/.test(m.name));
    if (births.length) return { key: births[0].key, via: 'birth' };
    const dues = ms.filter(m => /출산/.test(m.name));
    if (dues.length) return { key: dues[0].key, via: 'birth-due' };
  }
  const named = ms.filter(m => m.name && text.includes(m.name));
  if (named.length) {
    let best = named[0], bestDist = Infinity;
    for (const m of named) {
      const i = text.lastIndexOf(m.name, rel.start);
      const dist = i >= 0 && i + m.name.length <= rel.start ? rel.start - (i + m.name.length) : Infinity;
      if (dist < bestDist || (dist === bestDist && m.name.length > best.name.length)) { best = m; bestDist = dist; }
    }
    if (bestDist === Infinity) best = [...named].sort((a, b) => b.name.length - a.name.length)[0];
    const at = text.lastIndexOf(best.name, rel.start);
    const adjacent = bestDist !== Infinity && /^\s*(?:의|에서|부터)?\s*$/.test(text.slice(at + best.name.length, rel.start));
    return { key: best.key, via: 'name', ...(adjacent ? { nameStart: at } : {}) };
  }
  const before = text.slice(0, rel.start).replace(/\s+$/, ''), rawTok = before.split(/\s+/).pop() || '';
  const near = nearMilestone(nameToken(rawTok), ms);
  if (near) {
    const lead = rawTok.length - rawTok.replace(/^[(\[{'"“‘]+/, '').length;
    return { key: near.m.key, via: near.how === 'space' ? 'name' : 'name-near', nameStart: before.length - rawTok.length + lead };
  }
  if (ctx.sectionMilestoneKey) return { key: ctx.sectionMilestoneKey, via: 'section' };
  if (ctx.firstMilestoneKey) return { key: ctx.firstMilestoneKey, via: 'folder' };
  return { key: null, via: 'none' };
}

function readTime(text: string): ReadTime | null {
  const found: { index: number; h: number; m: number; raw: string; clock: boolean; lead0: boolean }[] = [];
  for (const x of text.matchAll(TIME_RE)) found.push({ index: x.index!, h: +x[1], m: x[2] === '반' ? 30 : x[3] ? +x[3] : 0, raw: x[0].trim(), clock: false, lead0: false });
  for (const x of text.matchAll(CLOCK_RE)) found.push({ index: x.index!, h: +x[1], m: +x[2], raw: x[0], clock: true, lead0: x[1].length === 2 && x[1][0] === '0' });
  const x = found.sort((a, b) => a.index - b.index)[0];
  if (!x || x.h > 24 || x.m > 59) return null;
  const ampmWord = AMPM_RE.test(text);
  // 'N시' 1–12 without 오전/오후 is asked ('ampm'); a 24-hour clock ('07:30', '19:00', '0시') is not (v1.3 IMPORT 칩)
  const ampmKnown = ampmWord || x.h === 0 || x.h > 12 || x.lead0;
  let h = x.h % 24;
  if (PM_RE.test(text) && h < 12) h += 12;
  if (/오전\s*12\s*시|자정/.test(text) && h === 12) h = 0;
  return { hhmm: `${String(h).padStart(2, '0')}:${String(x.m).padStart(2, '0')}`, ampmKnown, raw: x.raw };
}

const after = (text: string, end: number) => text.slice(end);
/** What may follow a date word that is a 마감: its clock, then '까지'. */
const UNTIL_TAIL_RE = /^\s*(?:(?:오전|오후|아침|저녁|밤|새벽|낮|점심)?\s*\d{1,2}(?::\d{2}|\s*시(?:\s*\d{1,2}\s*분|\s*반)?))?\s*까지/;
const tidy = (s: string) => s.replace(/\(\s*[월화수목금토일](?:요일)?\s*\)/g, ' ').replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ')
  .replace(/^[\s:：,·\-–~]+|[\s:：,·\-–~]+$/g, '').trim();

/**
 * Read one cleaned line. Order: lunar repeat → repeat (its start and end) → period 'A ~ B' → the first date word (P1: a
 * calendar date before a relative one, then reading order; others add 'multiple-dates') → vague words ('5월 말') → none.
 */
export function readWhen(text: string, ctx: WhenContext): WhenResult {
  const checks: ReadCheck[] = [];
  const cut: [number, number][] = [];
  let due: ReadPoint | null = null;
  let when: ReadWhen | null = null;
  let timeText = text;
  /** A milestone name written right before its date phrase is part of that phrase ('(시험일 전날까지)' → title without it). */
  const nameCut = new Map<Hit, number>();

  const pointOf = (h: Hit): ReadPoint | null => {
    if (h.type === 'fixed') return { kind: 'fixed', day: h.day };
    if (h.type !== 'rel') return null;
    const res = resolveBase(h.rel, text, ctx);
    if (!res.key || res.via === 'none') { checks.push('no-base'); return null; }
    if (res.via === 'name-near') checks.push('near-name');
    if (res.nameStart !== undefined) nameCut.set(h, res.nameStart);
    return { kind: 'relative', ref: { milestoneKey: res.key, gap: h.rel.gap, via: res.via, phrase: h.rel.phrase } };
  };
  const noBase = (h: Hit) => { checks.push('no-base'); return h.type === 'rel' ? { gap: h.rel.gap, phrase: h.rel.phrase } : null; };

  // '음력 8월 15일' without '매년' is one lunar day: it is never a solar 8/15, and one lunar day cannot be turned into a solar
  // one here (D6 converts yearly rules only), so it is '날짜로 못 읽었어요' + '확인'
  const lunar = LUNAR_RE.exec(text) ?? LUNAR_ONCE_RE.exec(text);
  if (lunar?.[0].startsWith('매년')) {
    when = { kind: 'lunar', month: +lunar[2], day: +lunar[3], leap: !!lunar[1] };
    cut.push([lunar.index, lunar.index + lunar[0].length]);
  } else if (lunar) when = { kind: 'unreadable', phrase: lunar[0] };
  let hits = dateHits(lunar ? mask(text, lunar.index, lunar.index + lunar[0].length) : text);
  const rep = lunar ? null : detectRepeat(text);
  if (!when && rep) {
    cut.push([rep.index, rep.index + rep.match.length]);
    hits = hits.filter(h => h.end <= rep.index || h.start >= rep.index + rep.match.length);
    let start: ReadPoint | null = null;
    let end: { count: number } | { point: ReadPoint } | null = null;
    const cnt = REPEAT_COUNT_RE.exec(text);
    if (cnt) { end = { count: +(cnt[1] || cnt[2]) }; cut.push([cnt.index, cnt.index + cnt[0].length]); }
    // §10 parser bug 2: '~까지' is the end, '~부터' (or a bare relative phrase) the start; never '까지' as a start
    for (const h of hits) {
      const tail = after(text, h.end);
      const until = /^\s*까지/.exec(tail), from = /^\s*부터/.exec(tail);
      const slot = until ? 'end' : from || h.type === 'rel' ? 'start' : null;
      if (!slot || (slot === 'end' && end) || (slot === 'start' && start)) continue;
      const p = pointOf(h);
      cut.push([h.start, h.end + (until?.[0].length ?? from?.[0].length ?? 0)]);
      if (!p) { checks.push('no-base'); continue; } // no base: the repeat starts on the import day / has no end + '확인'
      if (slot === 'end') end = { point: p }; else start = p;
    }
    when = { kind: 'repeat', rule: rep.rule, start, end };
    hits = hits.filter(h => !cut.some(([a, b]) => h.start >= a && h.end <= b));
  }
  if (!when) {
    // period 'A ~ B' (결정판 8차): A ends right before the tilde (a 요일 or a time may sit between), B starts right after it;
    // or 'A부터 … B까지'
    for (const tilde of text.matchAll(TILDE_RE)) {
      const i = tilde.index!;
      const A = [...hits].reverse().find(h => h.end <= i && h.type !== 'bad' &&
        /^\s*(?:\(\s*[월화수목금토일](?:요일)?\s*\))?\s*(?:(?:오전|오후)?\s*\d{1,2}(?::\d{2}|\s*시(?:\s*\d{1,2}\s*분|\s*반)?))?\s*$/.test(text.slice(h.end, i)));
      const B = hits.find(h => h.start > i && h.type !== 'bad' && /^\s*$/.test(text.slice(i + 1, h.start)));
      if (A && B) {
        when = periodStart(A); due = pointOf(B); timeText = text.slice(0, i);
        // the start's 요일·time sit between A and the tilde; B's own time ('~ 12/31 18:00') and '까지' go with B
        const bTail = /^\s*(?:(?:오전|오후)?\s*\d{1,2}(?::\d{2}|\s*시(?:\s*\d{1,2}\s*분|\s*반)?))?(?:\s*까지)?/.exec(text.slice(B.end))![0].length;
        cut.push([A.start, i + 1], [B.start, B.end + bTail]);
        break;
      }
    }
    if (!when) {
      const A = hits.find(h => h.type !== 'bad' && /^\s*부터/.test(after(text, h.end)));
      const B = A && hits.find(h => h.start > A.end && h.type !== 'bad' && /^\s*까지/.test(after(text, h.end)));
      if (A && B) {
        when = periodStart(A); due = pointOf(B); timeText = text.slice(0, B.start);
        cut.push([A.start, A.end + /^\s*부터/.exec(after(text, A.end))![0].length], [B.start, B.end + /^\s*까지/.exec(after(text, B.end))![0].length]);
      }
    }
    if (!when) {
      // Q5 (12/3): a line with only 'B까지' is the period 'import day ~ B', the same path as 'A ~ B' whose A has passed.
      // B's own clock ('12/31 18:00까지') is the 마감's, not the task's.
      const B = [...hits].sort((a, b) => a.prio - b.prio || a.start - b.start)[0];
      const until = B && B.type !== 'bad' ? UNTIL_TAIL_RE.exec(after(text, B.end)) : null;
      if (B && until) {
        cut.push([B.start, B.end + until[0].length]);
        const p = pointOf(B);
        if (p) { when = { kind: 'today' }; due = p; timeText = text.slice(0, B.start); }
        else { const nb = noBase(B); when = { kind: 'none', noBase: nb && { ...nb, until: true } }; }
      }
    }
    if (when) hits = hits.filter(h => !cut.some(([a, b]) => h.start >= a && h.end <= b));
  }
  function periodStart(h: Hit): ReadWhen {
    const p = pointOf(h);
    if (p?.kind === 'fixed') return { kind: 'fixed', day: p.day, side: 'none', refKey: null };
    if (p) return { kind: 'relative', ref: p.ref };
    return { kind: 'none', noBase: noBase(h) };
  }
  if (!when) {
    const primary = [...hits].sort((a, b) => a.prio - b.prio || a.start - b.start)[0];
    if (primary) {
      cut.push([primary.start, primary.end]);
      hits = hits.filter(h => h !== primary);
      if (primary.type === 'bad') { when = { kind: 'unreadable', phrase: primary.phrase }; }
      else {
        const p = pointOf(primary);
        when = p?.kind === 'fixed' ? { kind: 'fixed', day: p.day, side: 'none', refKey: null } : p ? { kind: 'relative', ref: p.ref } : { kind: 'none', noBase: noBase(primary) };
      }
    }
  }
  if (hits.length && when && when.kind !== 'lunar') checks.push('multiple-dates');
  if (!when) {
    const vague = VAGUE_RE.exec(text);
    when = vague ? { kind: 'unreadable', phrase: vague[0] } : { kind: 'none', noBase: null };
  }
  if (when.kind === 'unreadable') checks.push('unreadable');

  // a period's time is the start's ('10:00 ~ 12/31 18:00' → 10:00); B's clock is the 마감's, not the task's
  const time = readTime(timeText);
  if (time && !time.ampmKnown) checks.push('ampm');
  let title = text;
  // a date that did not land (no base, unreadable) stays in the title so the line still says what was written
  for (const [h, from] of nameCut) for (const c of cut) if (c[0] === h.start) c[0] = Math.min(c[0], from);
  if (when.kind !== 'none' && when.kind !== 'unreadable') for (const [a, b] of [...cut].sort((x, y) => y[0] - x[0])) title = mask(title, a, b);
  title = tidy(title) || tidy(text) || text;
  return { when, due, title, time, checks: [...new Set(checks)] };
}

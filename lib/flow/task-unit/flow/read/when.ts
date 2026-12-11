// 날짜 말 읽기 (TECH-DESIGN §2-1 `when`; stress/sim.mjs parseWhen 349, detectRelatives 233, detectRepeat 199, resolveAuto 325).
// One cleaned line → its date (P1: 쓴 모양대로), its period end, its time and its '확인' tags. Shared by Flow text, paste and
// one-line input (P6: 어디서나 같은 순서).
import { nameToken, nearMilestone } from './near-name';
import type { ReadAnchorRef, ReadCheck, ReadDay, ReadGap, ReadPoint, ReadRepeatRule, ReadTime, ReadVia, ReadWhen } from './types';

/**
 * Paste rules v2 (PASTE-RULES v1 R1·R2·R3, 12/11), off unless given. `startKey`: the '시작 날' milestone that 주차·Day words
 * count from (null: they read as no base). `weeks`: read 주차·Day words at all (off for a heading's list lines, where
 * '1주차 동작 다시 해 보고' points back, not at a date).
 */
export type WhenV2 = { startKey: string | null; weeks: boolean; /** The text's largest 주차, for '마지막 주'. */ lastWeek?: number };
/** What the line's base search can see (P6): the milestones in reach, the 묶음 milestone, the folder's first milestone. */
export type WhenContext = {
  milestones: readonly { key: string; name: string }[]; sectionMilestoneKey: string | null; firstMilestoneKey: string | null;
  v2?: WhenV2;
};
export type WhenResult = {
  when: ReadWhen; due: ReadPoint | null; title: string; time: ReadTime | null; checks: ReadCheck[];
  /** Rules v2: a lone 요일 read as every week ('금요일 치팅데이'). */
  askRepeat?: true;
};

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

type Rel = {
  start: number; end: number; gap: ReadGap; anchor: 'auto' | 'birth' | 'start'; form: string; phrase: string;
  /** Rules v2: the 마감 the same phrase gives ('2주차' = its week's last day, '입주 후 2주 안에' = 14 days on). */
  dueGap?: ReadGap;
  /** Rules v2 'N주차 X요일'. */
  weekday?: number;
  /** Rules v2 'Day A-B': every day from A to B. */
  daily?: { from: ReadGap; to: ReadGap };
  /** Rules v2: the (last) week number a 주차 phrase names. */
  weekNo?: number;
  /** The part of `gap` the old 생후·백일·돌 grammar adds ('돌' = 12개월): left out when the text names that word as its 기준 날. */
  birthGap?: ReadGap;
};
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
function relatives(t: string, v2?: WhenV2): Rel[] {
  const out: Rel[] = [];
  const push = (r: Rel) => { if (!out.some(o => r.start < o.end && r.end > o.start)) out.push(r); };
  const at = (x: RegExpExecArray | RegExpMatchArray, g: ReadGap, anchor: 'auto' | 'birth', form: string): Rel =>
    ({ start: x.index!, end: x.index! + x[0].length, gap: g, anchor, form, phrase: x[0] });
  let m: RegExpExecArray | null;
  if ((m = /(?<![A-Za-z])D\s*[-−–]?\s*day(?![A-Za-z])|디데이/i.exec(t))) push(at(m, gap(0, 0), 'auto', 'D'));
  for (const x of t.matchAll(/(?<![A-Za-z])D\s*([-+−–])\s*(\d{1,4})(?!\d)(?:\s*일(?![가-힣]))?/gi)) push(at(x, gap(0, (x[1] === '+' ? 1 : -1) * +x[2]), 'auto', 'D'));
  if (v2) {
    // R2 (G): '전전날' = −2, '다다음 날' = +2 (before '전날'/'다음 날' take their tails); 'X 후 N주 안에' = X's day, 마감 N주 on
    for (const x of t.matchAll(/전전날(?!짜)|다다음\s*날(?!짜)/g)) push(at(x, gap(0, /전전/.test(x[0]) ? -2 : 2), 'auto', 'dayword'));
    for (const x of t.matchAll(new RegExp(`후\\s*${NUM}\\s*(일|주|개월|달)\\s*(?:안에|안으로|이내|내에|내로)`, 'g'))) {
      const [mo, d] = UNIT[x[2]], n = toInt(x[1]);
      push({ ...at(x, gap(0, 0), 'auto', 'within'), dueGap: gap(n * mo, n * d) });
    }
  }
  // 생후 · 백일 · 돌 (§10): 생후 N일 = +N일, 백일 = +99일, 돌 = +12개월, then one more gap may follow ('돌 2주 전' = {12, −14})
  const birth = (start: number, phrase: string, g: ReadGap, form: string) => {
    const rest = t.slice(start + phrase.length), lead = /^\s*/.exec(rest)![0].length, extra = firstGapAt(rest);
    // (rules v2, F 12/12) '돌 열흘 전', '돌 전날', '돌 당일' take their tail too
    const word = v2 && !(extra && extra.index === lead) ? /^(?:열흘\s*(전|뒤|후)|전날(?!짜)|다음\s*날(?!짜)|당일)/.exec(rest.slice(lead)) : null;
    const wordGap = word ? gap(0, word[1] ? (word[1] === '전' ? -10 : 10) : /전날/.test(word[0]) ? -1 : /다음/.test(word[0]) ? 1 : 0) : null;
    // (rules v2, Gemini 12/12) a bare 백일·돌 is a day only next to a time tail or a party word: '정원 돌 치우기', '백일장 참가' are not
    if (v2 && (form === '백일' || form === '돌') && !(extra && extra.index === lead) && !word
      && !/^(?:잔치|상|사진|반지|복|날|떡|준비|선물|촬영|스냅|답례|기념|에|전|까지|부터)|^[\s)\].,!?~]*$/.test(rest)
      && !(lead > 0 && /^(?:잔치|상차림|사진|반지|복|떡|준비|선물|촬영|스냅|답례|기념|파티|행사|장소|날짜|예약|당일)/.test(rest.slice(lead)))) return;
    if (extra && extra.index === lead) push({ start, end: start + phrase.length + lead + extra.len, gap: addGap(g, extra.gap), anchor: 'birth', form, phrase: phrase + rest.slice(0, lead + extra.len), birthGap: g });
    else if (word && wordGap) push({ start, end: start + phrase.length + lead + word[0].length, gap: addGap(g, wordGap), anchor: 'birth', form, phrase: phrase + rest.slice(0, lead + word[0].length), birthGap: g });
    else push({ start, end: start + phrase.length, gap: g, anchor: 'birth', form, phrase, birthGap: g });
  };
  for (const x of t.matchAll(new RegExp(`생후\\s*${NUM}\\s*(일|주|개월|달|년)`, 'g'))) {
    const [mo, d] = UNIT[x[2]], n = toInt(x[1]);
    birth(x.index!, x[0], gap(n * mo, n * d), '생후');
  }
  if ((m = /백일/.exec(t))) birth(m.index, m[0], gap(0, 99), '백일');
  // (rules v2, F 12/12: '돌잔치 3개월 전' counts from the party, a 기준 날 of its own, not from 돌 = 생후 12개월)
  if ((m = /(?:^|(?<=[\s(]))돌(?=$|\s|잔치|상|사진|반지|복|날|떡|준비|선물|에|전|까지|\))/.exec(t)) && !(v2 && /^잔치\s*(?:\d|한|두|세|네|다섯|여섯|일주일|하루|이틀|사흘|보름|당일|전날|D)/.test(t.slice(m.index + 1)))) birth(m.index, m[0], gap(12, 0), '돌');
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

/**
 * Rules v2 R1: 주차·일차 words, counted from the '시작 날' (anchor 'start'), never pulled back to a Monday (G). 'N주차' = its
 * first day, 마감 its last; 'N주차 X요일' = the first X on or after its first day; 'Day N' / 'N일차' = day N; 'Day A-B' =
 * every day A..B; 'A~B주차' / 'Week A-B' = A's first day to B's last; 'N개월 차' = N−1 months on.
 * Not read (G): '주차장', '1주차 무료', '지하 1주차', '30 Day' (number first), '1차 면접', 'D1'.
 */
const WEEK_NOT_AFTER = '(?!(?:장|권|비|료|칸|면)|\\s*(?:구역|타워|공간|가능|불가|지원|할인|등록|무료|차량|차이))';
/** Not a 시작 날 week: a parking floor ('지하 1주차'), or a calendar week ('12월 2주차', '다음 달 첫째 주', G 12/12). */
/** '차' that starts a word ('2주 차량', '3일 차이', '6개월 차익'), not the 차 of 주차·일차 (F 12/12). */
const SUFFIX = '차(?![이량례트단별익액])|째';
const WEEK_PREFIX_BAD = /(?:(?:지하|지상|제|야외|실내|무료|유료)|\d{1,2}\s*월|(?:이번|다음|지난|매)\s*(?:달|월))\s*$/;
const WEEK_WD_RE = /^\s*\(?\s*([월화수목금토일])(?:요일)?\s*\)?(?![가-힣])/;
const ORD_WEEK: Record<string, number> = { 첫째: 1, 첫: 1, 둘째: 2, 셋째: 3, 넷째: 4, 다섯째: 5, 여섯째: 6, 일곱째: 7, 여덟째: 8 };
function weekHits(t: string, lastWeek?: number): Rel[] {
  const out: Rel[] = [];
  // (F 12/12) '감기 2주째', '야근 3일째' tell how long something has gone on: '째' is a plan's week only opening the line
  const leadOnly = (x: RegExpMatchArray) => !x[0].includes('째') || !t.slice(0, x.index).trim();
  const push = (r: Rel) => { if (!out.some(o => r.start < o.end && r.end > o.start)) out.push(r); };
  const week = (start: number, end: number, a: number, b: number, phrase: string) => {
    if (a < 1 || b < a) return;
    const wd = a === b ? WEEK_WD_RE.exec(t.slice(end)) : null;
    if (wd) push({ start, end: end + wd[0].length, gap: gap(0, 7 * (a - 1)), anchor: 'start', form: 'week', phrase: phrase + wd[0], weekday: DOW[wd[1]], weekNo: b });
    else push({ start, end, gap: gap(0, 7 * (a - 1)), anchor: 'start', form: 'week', phrase, dueGap: gap(0, 7 * b - 1), weekNo: b });
  };
  // '마지막 주' = the text's largest 주차 (that week, not one after it); only in a text that has 주차 words, never '12월 마지막 주'
  if (lastWeek) for (const x of t.matchAll(/(?<![가-힣])마지막\s*주(?:\s*차)?(?![가-힣])/g))
    if (!/(?:월|달|매달|매월|이번|다음)\s*$/.test(t.slice(0, x.index))) week(x.index!, x.index! + x[0].length, lastWeek, lastWeek, x[0]);
  for (const x of t.matchAll(new RegExp(`(?<![\\d.])(\\d{1,2})\\s*[~∼〜～\\-–]\\s*(\\d{1,2})\\s*주\\s*(?:${SUFFIX})${WEEK_NOT_AFTER}`, 'g')))
    if (!WEEK_PREFIX_BAD.test(t.slice(0, x.index)) && leadOnly(x)) week(x.index!, x.index! + x[0].length, +x[1], +x[2], x[0]);
  for (const x of t.matchAll(new RegExp(`(?<![\\d.])(\\d{1,2})\\s*주\\s*(?:${SUFFIX})${WEEK_NOT_AFTER}`, 'g')))
    if (!WEEK_PREFIX_BAD.test(t.slice(0, x.index)) && leadOnly(x)) week(x.index!, x.index! + x[0].length, +x[1], +x[1], x[0]);
  for (const x of t.matchAll(/(?<![가-힣])(첫째|첫|둘째|셋째|넷째|다섯째|여섯째|일곱째|여덟째)\s*주(?![가-힣])/g))
    if (!WEEK_PREFIX_BAD.test(t.slice(0, x.index))) week(x.index!, x.index! + x[0].length, ORD_WEEK[x[1]], ORD_WEEK[x[1]], x[0]);
  for (const x of t.matchAll(/(?<![A-Za-z\d])Week\s*(\d{1,2})(?:\s*[-–~]\s*(\d{1,2}))?(?!\d)/gi))
    week(x.index!, x.index! + x[0].length, +x[1], x[2] ? +x[2] : +x[1], x[0]);
  for (const x of t.matchAll(/(?<![A-Za-z\d\-]|\d\s{1,2})Day\s*(\d{1,3})(?:\s*[-–~]\s*(\d{1,3}))?(?!\d)/gi)) {
    const a = +x[1], b = x[2] ? +x[2] : a;
    if (a < 1 || b < a) continue;
    const r: Rel = { start: x.index!, end: x.index! + x[0].length, gap: gap(0, a - 1), anchor: 'start', form: 'day', phrase: x[0] };
    push(b > a ? { ...r, daily: { from: gap(0, a - 1), to: gap(0, b - 1) } } : r);
  }
  for (const x of t.matchAll(new RegExp(`(?<![\\d.])(\\d{1,3})\\s*일\\s*(?:${SUFFIX})`, 'g')))
    if (+x[1] >= 1 && leadOnly(x)) push({ start: x.index!, end: x.index! + x[0].length, gap: gap(0, +x[1] - 1), anchor: 'start', form: 'day', phrase: x[0] });
  for (const x of t.matchAll(new RegExp(`(?<![\\d.])(\\d{1,2})\\s*개월\\s*(?:${SUFFIX})`, 'g')))
    if (+x[1] >= 1 && leadOnly(x)) push({ start: x.index!, end: x.index! + x[0].length, gap: gap(+x[1] - 1, 0), anchor: 'start', form: 'month', phrase: x[0] });
  return out;
}

/** Calendar dates and relative dates in reading order, without overlaps. A month/day that cannot exist is a 'bad' hit. */
function dateHits(text: string, v2?: WhenV2): Hit[] {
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
  // rules v2 (F 12/12): '평점 7/10', '2/3 이상 찬성', '모의고사 7/10 이상' are scores and shares, not days
  const notADay = (x: RegExpMatchArray) => !!v2 && (/(?:[A-Za-z]|평점|별점|점수|만점|버전|ver|version)\s{0,2}$/i.test(work.slice(0, x.index))
    || /^\s*(?:이상|이하|미만|초과|만점|단원|지점|가격|페이지|쪽|점|장|절|p)(?![가-힣A-Za-z])/i.test(work.slice(x.index! + x[0].length)));
  // rules v2 (F 12/12 holdout 2, 확신이 없으면 날짜를 만들지 않는다): 'N/M' is a day only in a date's own place — at the head or
  // the end of the line ('12/3 장보기', '케이크 찾아오기 12/18'), with its 요일 or '일' ('12/3(화)'), or in a span ('11/20 ~ 12/19', '12/19까지').
  // In the middle of a line it is a share or an amount ('밥 2/3 공기만', '후드 1/2만', '10/12월분') and stays in the title.
  // (Gemini 12/12) a count word right after it ('2/3차 접종', '1/2회') is an amount too. At the line's end a small proper
  // fraction ('진도 3/5', '책 읽기 1/2') reads as a share; in the middle, a clock or '에' right after it ('12/3 오후 2시',
  // '12/3에') or a first number larger than the second ('초안 12/3 팀장님께': no share is written so) makes it a day.
  const notInPlace = (x: RegExpMatchArray) => {
    if (!v2) return false;
    const before = work.slice(0, x.index), rest = work.slice(x.index! + x[0].length);
    const n = +x[1], d = +x[2], share = n < d && d <= 10;
    if (/^\s*(?:월분|공기|만(?![가-힣])|쯤|정도|가량|씩|분량|남짓)|^(?:차|회|번|명|개|위|등|층|호|권|편|장)(?![가-힣])|^(?:회차|번째|차시)/.test(rest)) return true;
    if (HEAD_BEFORE_RE.test(before) || x[3] || /일$/.test(x[0]) || /^\s*(?:[~∼〜～]|까지|부터)/.test(rest) || /[~∼〜～]\s*$/.test(before)) return false;
    if (/^[\s)\]]*$/.test(rest)) return share;
    if (!share && /^\s*(?:(?:오전|오후|아침|저녁|밤|새벽|낮)\s*)?\d{1,2}(?::\d{2}|\s*시)|^에(?![가-힣])/.test(rest)) return false;
    return !(n > d);
  };
  fixed(FIXED_SLASH_RE, 3, x => notADay(x) || notInPlace(x) ? { year: null, month: 0, day: 0 } : { year: null, month: +x[1], day: +x[2], wd: x[3] });
  const rels = relatives(work, v2);
  if (v2?.weeks) for (const w of weekHits(work, v2.lastWeek)) if (!rels.some(o => w.start < o.end && w.end > o.start)) rels.push(w);
  for (const r of rels) hits.push({ start: r.start, end: r.end, prio: 4, phrase: r.phrase, type: 'rel', rel: r });
  return hits.sort((a, b) => a.start - b.start);
}

/** Rules v2: whether a line has 주차·Day words (the text then gets a '시작 날'). */
export function hasWeekWords(text: string): boolean {
  return weekHits(text).length > 0;
}
/** Rules v2: where a line's first 주차·Day word starts (-1 when none). */
export function firstWeekWordAt(text: string): number {
  const hits = weekHits(text);
  return hits.length ? Math.min(...hits.map(h => h.start)) : -1;
}
/** Rules v2: the largest 주차 a line names (0 when none), for '마지막 주'. */
export function maxWeekOf(text: string): number {
  return Math.max(0, ...weekHits(text).map(h => h.weekNo ?? 0));
}

/** Rules v2 (R2 base search): the relative date phrases of a line, after calendar dates, with what kind each is. */
export function relativePhrases(text: string): { start: number; end: number; form: string; phrase: string }[] {
  return dateHits(text, { startKey: null, weeks: false }).flatMap(h => h.type === 'rel' ? [{ start: h.start, end: h.end, form: h.rel.form, phrase: h.phrase }] : []);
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

/** Rules v2 R3: more repeat words — '일주일에 3번', '주 2~3회', '격일', '이틀에 한 번', '아침마다'. */
function detectRepeatV2(t: string): { index: number; match: string; rule: ReadRepeatRule } | null {
  let m: RegExpExecArray | null;
  // '격주 토요일' = every 2 weeks on Saturday; '격주 모임' (no 요일) = every 14 days from its start
  if ((m = /격주(?:로|마다)?/.exec(t))) {
    const after = t.slice(m.index + m[0].length), wd = parseWeeklyDays(after), lead = /^\s*/.exec(after)![0];
    return wd.days.length
      ? { index: m.index, match: `${m[0]}${lead}${wd.used}`, rule: { type: 'weekly', days: wd.days, every: 2 } }
      : { index: m.index, match: m[0], rule: { type: 'interval', months: 0, days: 14, from: 'plan' } };
  }
  if ((m = /일주일에\s*(\d{1,2})\s*(?:번|회)/.exec(t))) return { index: m.index, match: m[0], rule: { type: 'perWeek', count: +m[1] } };
  if ((m = /주\s*(\d{1,2})\s*[~∼〜～\-–]\s*\d{1,2}\s*(?:번|회)/.exec(t))) return { index: m.index, match: m[0], rule: { type: 'perWeek', count: +m[1] } };
  if ((m = /격일|이틀에\s*한\s*번/.exec(t))) return { index: m.index, match: m[0], rule: { type: 'interval', months: 0, days: 2, from: 'done' } };
  if ((m = /(?:아침|저녁|밤)\s*마다/.exec(t))) return { index: m.index, match: m[0], rule: { type: 'daily' } };
  return null;
}
/**
 * Rules v2 (R2, G/F 12/12): words right after a date phrase that make it a look back, not a plan: '2주 전에 풀었던 기출',
 * '2주 전에 빌린 책 반납', '3일 전에 산 우유'. Test it on the text after the phrase.
 */
export const LOOK_BACK_AFTER_RE = /^\s*(?:(?:에|쯤|에는|쯤에)?\s*[가-힣]*던|(?:에|쯤에)\s*(?:[가-힣]+(?:린|샀|받은|만든|들은|읽은|빌린|맡긴|보낸|시킨|주문한|신청한|예약한|구매한|구입한|등록한)|산|본|쓴|간|온|낸|받은|빌린))(?![가-힣])/;
/** Words before a 요일 that count from the paste day ('다음 주 화요일', '오는 금요일'): that day, not every week. */
const TODAY_WEEK_BEFORE = /(?:(?:다다음|다음|이번|지난|저번|오는|돌아오는)\s*(?:주\s*)?|(?:담주|차주|금주|내주|전주)\s*)$/;
/** Words after 요일 that say when a place is open or closed, or a clock range right after them. */
const OPEN_HOURS_AFTER = /^\s*(?:요일)?\s*(?:에|엔|은|는|만)?\s*(?:\d{1,2}(?::\d{2})?\s*시?\s*[-~–∼]|휴무|휴진|휴관|휴업|휴일|운영|영업|여는|문\s*여는|근무|쉬는|정기\s*휴|오픈|진료)/;
/**
 * Rules v2 (F 12/12 holdout 2): what may come before a word for it to be at the head of its line: nothing, an opening
 * bracket, a clock ('오후 7시 월수금 수영'), or date words already read (masked to spaces).
 */
const HEAD_BEFORE_RE = /^[\s(\[]*(?:(?:오전|오후|아침|저녁|밤|새벽|낮)?\s*\d{1,2}(?::\d{2}|\s*시(?:\s*\d{1,2}\s*분|\s*반)?)[\s,]*)?[\s(\[]*$/;
/** A line that names a one-time thing: a bare 요일 on it is that day, not every week (G). */
const ONCE_WORDS_RE = /결혼식|예약|마감|제출|시험|면접|출발|방문|병원|치과/;
/**
 * Rules v2 R3: 요일 written without '매주'. Read: 3+ glued ('월수금'), 2+ split by '·' ',' '/' ('화·목', '(월,수,금)'), 2 glued
 * with 요일 ('화목요일'), a range ('월~금'), or (lone, last) one 'X요일'. A 요일 inside a word is not ('수금하기', '월화드라마',
 * '화목한', '수목원': two glued without 요일, or a run with a non-요일 syllable next to it).
 */
function bareDays(t: string): { index: number; match: string; days: number[]; lone: boolean } | null {
  const D = '[월화수목금토일]', END = '(?=$|[^가-힣]|(?:에|마다|은|는|엔)(?![가-힣]))';
  const span = (a: number, b: number) => { const out: number[] = []; for (let d = a; ; d = (d + 1) % 7) { out.push(d); if (d === b || out.length > 7) break; } return out; };
  const days = (s: string) => [...new Set([...s.replace(/요일/g, '')].filter(ch => ch in DOW).map(ch => DOW[ch]))];
  const found: { index: number; match: string; days: number[]; lone: boolean }[] = [];
  let m: RegExpExecArray | null;
  if ((m = new RegExp(`(?<![가-힣])(${D})(?:요일)?\\s*[~∼〜～\\-–]\\s*(${D})(?:요일)?${END}`).exec(t)))
    found.push({ index: m.index, match: m[0], days: span(DOW[m[1]], DOW[m[2]]), lone: false });
  if ((m = new RegExp(`(?<![가-힣])${D}(?:요일)?(?:\\s*[·,/、]\\s*${D}(?:요일)?)+${END}`).exec(t)))
    found.push({ index: m.index, match: m[0], days: days(m[0]), lone: false });
  if ((m = new RegExp(`(?<![가-힣])(?:${D}{3,7}(?:요일)?|${D}{2}요일)${END}`).exec(t)))
    found.push({ index: m.index, match: m[0], days: days(m[0]), lone: false });
  const many = found.filter(f => f.days.length >= 2).sort((a, b) => a.index - b.index)[0];
  if (many) return many;
  if ((m = new RegExp(`(?<![가-힣])(${D})요일(?:마다|에는|에|은|는|엔)?(?![가-힣])`).exec(t)))
    return { index: m.index, match: m[0], days: [DOW[m[1]]], lone: true };
  return null;
}

/** Rules v2 (R2): words before a date phrase that are not its name ('최소 2주 전', '약 3일 전'). */
export const NAME_MODIFIERS = /^(?:최소|최대|약|대략|딱|적어도|늦어도|무려|보통|항상|늦게|일찍|미리|꼭)$/;
/** Rules v2 (R2, G): names that mean the same day, read as one milestone. */
const SAME_DAY_GROUPS: readonly (readonly string[])[] = [
  ['출발', '출국', '여행', '출발일', '출국일', '출발 날'],
  ['이사', '입주', '이삿날', '이사일', '입주일', '이사 날'],
  ['결혼', '예식', '결혼식', '예식일', '예식 날', '결혼식 날'],
  ['귀국', '입국', '복귀', '귀국일', '귀국 날'],
  ['시험', '시험일', '시험 날', '시험날'],
];
/**
 * Rules v2 (R2): the name written before a date phrase at `at`, and where it starts. Inside brackets it is all of what the
 * bracket holds before the phrase ('(입사 목표일 12주 전)' → 입사 목표일); otherwise the last word, past a modifier, without a
 * particle or '-하기'. Null when there is none ('(8주 전)', 'D-7').
 */
export function nameBefore(text: string, at: number): { name: string; start: number } | null {
  const before = text.slice(0, at).replace(/\s+$/, '');
  const open = Math.max(before.lastIndexOf('('), before.lastIndexOf('['));
  if (open >= 0 && !/[)\]]/.test(before.slice(open))) {
    const inner = before.slice(open + 1).trim();
    const words = inner.split(/\s+/).filter(w => !NAME_MODIFIERS.test(w));
    if (words.length >= 1 && words.length <= 3 && words.every(w => /^[가-힣A-Za-z]+$/.test(w))) {
      const name = words.join(' ').replace(/(의|에서|부터|에|은|는|이|가|을|를)$/, '').replace(/(?:하기|하고|할)$/, '');
      if (name) return { name, start: open + 1 + (before.slice(open + 1).length - before.slice(open + 1).trimStart().length) };
    }
    if (!inner) return null;
  }
  const toks = before.split(/\s+/);
  let i = toks.length - 1;
  while (i > 0 && NAME_MODIFIERS.test(toks[i])) i--;
  const raw = toks[i] || '';
  const name = nameToken(raw).replace(/[:：,.]+$/, '').replace(/(?:하기|하고|할)$/, '');
  if (!/^[가-힣A-Za-z]{1,10}$/.test(name)) return null;
  const lead = raw.length - raw.replace(/^[(\[{'"“‘]+/, '').length;
  const start = before.length - toks.slice(i).join(' ').length + lead;
  return { name, start };
}

export function sameDayGroup(name: string): number | null {
  const n = (name || '').replace(/\s+/g, '');
  const i = SAME_DAY_GROUPS.findIndex(g => g.some(x => x.replace(/\s+/g, '') === n));
  return i < 0 ? null : i;
}

/** P6 (v1.4): the line's own name (near names + 'near-name') → 묶음 milestone → folder's first → none (e1: never today, never the line above). */
export function resolveBase(rel: { start: number; anchor: 'auto' | 'birth' | 'start' }, text: string, ctx: WhenContext): { key: string | null; via: ReadVia | 'none'; nameStart?: number } {
  const ms = ctx.milestones;
  if (rel.anchor === 'start') return ctx.v2?.startKey ? { key: ctx.v2.startKey, via: 'start' } : { key: null, via: 'none' };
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
  if (ctx.v2) {
    // R2 (G): '최소 2주 전' / '출발하기 2주 전' → the word past a modifier, without '-하기'; '출국 2주 전' with the milestone
    // '출발' → a word of the same-day group
    const v = nameBefore(text, rel.start);
    if (v) {
      const hit = ms.find(m => m.name === v.name) ?? nearMilestone(v.name, ms)?.m
        ?? (sameDayGroup(v.name) !== null ? ms.find(m => sameDayGroup(m.name) === sameDayGroup(v.name)) : undefined);
      if (hit) return { key: hit.key, via: hit.name === v.name ? 'name' : 'name-near', nameStart: v.start };
    }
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

  const pointOf = (h: Hit, gapOf: ReadGap = h.type === 'rel' ? h.rel.gap : gap(0, 0)): ReadPoint | null => {
    if (h.type === 'fixed') return { kind: 'fixed', day: h.day };
    if (h.type !== 'rel') return null;
    const res = resolveBase(h.rel, text, ctx);
    if (!res.key || res.via === 'none') { checks.push('no-base'); return null; }
    if (res.via === 'name-near') checks.push('near-name');
    if (res.nameStart !== undefined) nameCut.set(h, res.nameStart);
    else if (ctx.v2) {
      // R2 (G): '최소 2주 전 숙소 예약' → 숙소 예약 (the modifier goes with the date words)
      const mod = /(?:^|\s)(\S+)\s*$/.exec(text.slice(0, h.start));
      if (mod && NAME_MODIFIERS.test(mod[1])) nameCut.set(h, h.start - mod[0].trimStart().length);
    }
    // (rules v2, F 12/12) the 기준 날 is named by the text itself ('돌 3개월 전' with the 기준 날 '돌'): the old grammar's
    // '돌 = 생후 12개월' is not added on top of the day the maker gives for '돌'
    const bg = ctx.v2 && h.rel.birthGap && gapOf === h.rel.gap && (res.via === 'name' || res.via === 'name-near') ? h.rel.birthGap : null;
    if (bg) gapOf = gap(gapOf.months - bg.months, gapOf.days - bg.days);
    const ref: ReadAnchorRef = { milestoneKey: res.key, gap: gapOf, via: res.via, phrase: h.rel.phrase };
    if (h.rel.weekday !== undefined && gapOf === h.rel.gap) ref.weekday = h.rel.weekday;
    return { kind: 'relative', ref };
  };
  /** Rules v2: the 마감 a phrase carries itself ('2주차' → its week's last day), on the same base. */
  const ownDue = (h: Hit): ReadPoint | null => (h.type === 'rel' && h.rel.dueGap ? pointOf(h, h.rel.dueGap) : null);
  let askRepeat = false;
  const noBase = (h: Hit) => { checks.push('no-base'); return h.type === 'rel' ? { gap: h.rel.gap, phrase: h.rel.phrase } : null; };

  // '음력 8월 15일' without '매년' is one lunar day: it is never a solar 8/15, and one lunar day cannot be turned into a solar
  // one here (D6 converts yearly rules only), so it is '날짜로 못 읽었어요' + '확인'
  const lunar = LUNAR_RE.exec(text) ?? LUNAR_ONCE_RE.exec(text);
  if (lunar?.[0].startsWith('매년')) {
    when = { kind: 'lunar', month: +lunar[2], day: +lunar[3], leap: !!lunar[1] };
    cut.push([lunar.index, lunar.index + lunar[0].length]);
  } else if (lunar) when = { kind: 'unreadable', phrase: lunar[0] };
  let hits = dateHits(lunar ? mask(text, lunar.index, lunar.index + lunar[0].length) : text, ctx.v2);
  let rep = lunar ? null : detectRepeat(text);
  if (ctx.v2 && !when) {
    // R1 'Day 1-7: …' = every day from day 1 to day 7 of the 시작 날
    const range = hits.find(h => h.type === 'rel' && h.rel.daily);
    if (range && range.type === 'rel') {
      const s = pointOf(range, range.rel.daily!.from), e = pointOf(range, range.rel.daily!.to);
      when = { kind: 'repeat', rule: { type: 'daily' }, start: s, end: e ? { point: e } : null };
      cut.push([range.start, range.end]);
      hits = hits.filter(h => h !== range);
      rep = null;
    }
    // R3 (G 12/12): '일요일 빼고 매일' = every day but Sunday; '주말 빼고 매일' = 평일
    const except = /((?:주말|평일|[월화수목금토일](?:요일)?)(?:\s*(?:[·,/、]|및|와|과|이랑|랑)\s*[월화수목금토일](?:요일)?)*)\s*(?:은|는)?\s*(?:빼고|제외(?:하고)?|말고)\s*매일/.exec(text);
    if (!when && except) {
      const out = new Set<number>(except[1].includes('주말') ? [6, 0] : except[1].includes('평일') ? [1, 2, 3, 4, 5] : []);
      for (const ch of except[1].replace(/요일|주말|평일/g, '')) if (ch in DOW) out.add(DOW[ch]);
      const days = [1, 2, 3, 4, 5, 6, 0].filter(d => !out.has(d));
      if (days.length && days.length < 7) rep = { index: except.index, match: except[0], rule: { type: 'weekly', days } };
    }
    // R3: more repeat words, and 요일 without '매주' (the 요일 win over a count: '주 3회 (화·목·토)' = 화·목·토)
    if (!when) {
      rep ??= detectRepeatV2(text);
      let masked = text;
      for (const h of hits) masked = mask(masked, h.start, h.end);
      if (rep) masked = mask(masked, rep.index, rep.index + rep.match.length);
      let bd = !rep || rep.rule.type === 'perWeek' ? bareDays(masked) : null;
      // (F 12/12) not a repeat: a day counted from today ('다음 주 화요일', '오는 금요일' with no paste day), or the days a place
      // is open or closed ('월~금 9시-18시 여는 주민센터', '화/목 휴무')
      if (bd && (TODAY_WEEK_BEFORE.test(masked.slice(0, bd.index)) || OPEN_HOURS_AFTER.test(masked.slice(bd.index + bd.match.length)))) bd = null;
      // (F 12/12 holdout 2, 확신이 없으면 날짜를 만들지 않는다) a 요일 written without '매주' is a day only at the head of the line
      // ('금요일 치팅데이', '화·목 수학'); in the middle of a sentence it stays in the title ('금요일 같은 사람에게 부탁')
      if (bd && !HEAD_BEFORE_RE.test(masked.slice(0, bd.index))) bd = null;
      const once = ONCE_WORDS_RE.test(text);
      if (bd && !once && (!bd.lone || (!rep && !hits.length))) {
        if (rep) cut.push([rep.index, rep.index + rep.match.length]);
        rep = { index: bd.index, match: bd.match, rule: { type: 'weekly', days: bd.days } };
        // 요일 written without '매주' are always asked ('화수목 출장 짐 싸기' may be one trip)
        askRepeat = true;
      }
      // (G 12/12) a bare '평일' is 월~금, asked like a lone 요일 ('평일 스트레칭' → '매주로 넣을까요?')
      let weekday = !rep && !hits.length && !once ? /(?<![가-힣])평일(?:에|엔|에는)?(?![가-힣])/.exec(masked) : null;
      if (weekday && !HEAD_BEFORE_RE.test(masked.slice(0, weekday.index))) weekday = null;
      if (weekday) { rep = { index: weekday.index, match: weekday[0], rule: { type: 'weekly', days: [1, 2, 3, 4, 5] } }; askRepeat = true; }
    }
  }
  if (!when && rep) {
    cut.push([rep.index, rep.index + rep.match.length]);
    hits = hits.filter(h => h.end <= rep!.index || h.start >= rep!.index + rep!.match.length);
    let start: ReadPoint | null = null;
    let end: { count: number } | { point: ReadPoint } | null = null;
    const cnt = REPEAT_COUNT_RE.exec(text);
    if (cnt) { end = { count: +(cnt[1] || cnt[2]) }; cut.push([cnt.index, cnt.index + cnt[0].length]); }
    if (ctx.v2) {
      // R2 (G): 'D-60 ~ D-31 매일' = the repeat's start and end
      for (const tilde of text.matchAll(TILDE_RE)) {
        const i = tilde.index!;
        const A = [...hits].reverse().find(h => h.end <= i && h.type !== 'bad' && /^\s*$/.test(text.slice(h.end, i)));
        const B = hits.find(h => h.start > i && h.type !== 'bad' && /^\s*$/.test(text.slice(i + 1, h.start)));
        if (A && B && !end) {
          const a = pointOf(A), b = pointOf(B);
          cut.push([A.start, B.end]);
          if (a) start = a;
          if (b) end = { point: b };
          break;
        }
      }
    }
    // §10 parser bug 2: '~까지' is the end, '~부터' (or a bare relative phrase) the start; never '까지' as a start
    for (const h of hits) {
      if (ctx.v2 && cut.some(([a, b]) => h.start >= a && h.end <= b)) continue;
      const tail = after(text, h.end);
      const until = /^\s*까지/.exec(tail), from = /^\s*부터/.exec(tail);
      const slot = until ? 'end' : from || h.type === 'rel' ? 'start' : null;
      if (!slot || (slot === 'end' && end) || (slot === 'start' && start)) continue;
      const p = pointOf(h);
      cut.push([h.start, h.end + (until?.[0].length ?? from?.[0].length ?? 0)]);
      if (!p) { checks.push('no-base'); continue; } // no base: the repeat starts on the import day / has no end + '확인'
      if (slot === 'end') end = { point: p }; else start = p;
      // R1: '2주차 매일 …' runs to the end of that week
      if (slot === 'start' && !end && ctx.v2) { const d = ownDue(h); if (d) end = { point: d }; }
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
        if (ctx.v2 && p?.kind === 'relative' && !due) due = ownDue(primary);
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
  if (ctx.v2) {
    // R4 제목 다듬기: what is left wholly in brackets loses them ('명절 3주 전 (미리 사 둘 것)' → 미리 사 둘 것)
    title = tidy(title.replace(/\[\s*\]/g, ' ')) || title; // '[1~2주차] 자세' → 자세, not '[ ] 자세'
    const inner = title !== tidy(text) ? /^\(([^()]+)\)$/.exec(title) : null;
    if (inner) title = inner[1].trim();
    // R4 제목 다듬기: a time left at the front once the date words are gone is the step's time, not its title
    // ('매주 토 오전 10시 실전 모의고사' → 실전 모의고사 at 10:00); a time inside the title stays ('필라테스 저녁 8시')
    if (time && title !== tidy(text)) {
      const lead = new RegExp(`^(?:(?:오전|오후|아침|저녁|밤|새벽|낮)\\s*)?${time.raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s*(?:에|부터))?\\s+`).exec(title);
      if (lead && title.slice(lead[0].length).trim()) title = title.slice(lead[0].length).trim();
    }
    if (askRepeat) return { when, due, title, time, checks: [...new Set(checks)], askRepeat: true };
  }
  return { when, due, title, time, checks: [...new Set(checks)] };
}

/**
 * Rules v2 R7 시간 덩어리: '30분 이어 달리기', '리허설 1시간', '(2시간)', '1시간 30분', '1시간 반', '30분~1시간' (the larger) →
 * minutes, when the line holds exactly one. Not read (G): an offset or a gap ('30분 일찍', '2시간 전', '30분 간격', '30분마다'),
 * a set ('5분 x 4회', '1분씩', '1분 30초'), a clock ('8시 50분'), cooking or waiting ('20분 끓인다.', '10분 재워 두기', a line
 * that is a sentence), a property or a total ('도보 15분', '총 10시간', '24시간 운영', '2시간 무료').
 */
const DUR_SRC = '(?:(\\d{1,3})\\s*시간(?:\\s*(반|(\\d{1,2})\\s*분))?|(\\d{1,3})\\s*분)';
const DUR_RE = new RegExp(`(?<![\\d:.])${DUR_SRC}(?:\\s*[~∼〜～\\-]\\s*${DUR_SRC})?`, 'g');
const DUR_BEFORE_BAD = /(?:도보|차로|차\s*타고|걸어서|자전거로|총|무료|선착순|\d\s*시)\s*$/;
// (cooking or waiting may have a word between: '3분 더 볶기', '10분 정도 끓이기', '5분간 뜸 들이기', h05 12/12)
const DUR_AFTER_BAD = /^\s*(?:일찍|먼저|늦게|전|뒤|후|간격|마다|씩|이내|안에|내에|단위|운영|거리|무료|대기|정도\s*(?:전|뒤|후)|의|[xX×*]|\d+\s*초|(?:(?:좀\s*)?더|정도|쯤|가량|간|동안|만)?\s*(?:끓|볶|굽|구워|삶|재우|재워|불리|불려|식히|식혀|기다리|기다려|유지|두기|둔다|둬|저어|젓|익히|익혀|데치|데쳐|졸이|졸여|뜸|튀기|튀겨|쪄|발효|숙성))/;
/** Particles and length words that may be glued on after a length ('30분간', '1시간씩', '20분이면'). */
// (Gemini 12/12) '30분간의', '20분정도면' still count; '2분간담회' does not (only a particle may follow the length word)
const DUR_GLUE_OK = /^(?:간|동안|정도|쯤|가량|이상|이내|내외|남짓|짜리|씩|만|을|를|은|는|이면|이|가|에|의|도|과|와|으로|로|부터|까지|안에|내)(?![가-힣])|^(?:간|동안|정도|쯤|씩|이면)(?:[은는을를이가의에도만면]|에는|에도|으로)?(?![가-힣])/;
const durMinutes = (h?: string, half?: string, hm?: string, m?: string) => (h ? +h * 60 + (half === '반' ? 30 : hm ? +hm : 0) : +(m ?? 0));
export function readMinutes(text: string): number | null {
  if (!text || /(?:다|요)\.\s*$/.test(text.trim())) return null;
  const found: number[] = [];
  for (const x of text.matchAll(DUR_RE)) {
    const i = x.index!, end = i + x[0].length;
    // (F 12/12 holdout 2) a word glued on after the unit makes it another word ('3분할', '10분기'), not a length
    const glued = /^[가-힣]/.test(text.slice(end)) && !DUR_GLUE_OK.test(text.slice(end));
    if (glued || DUR_BEFORE_BAD.test(text.slice(0, i)) || DUR_AFTER_BAD.test(text.slice(end))) { found.push(-1); continue; }
    const a = durMinutes(x[1], x[2], x[3], x[4]), b = x[5] || x[8] ? durMinutes(x[5], x[6], x[7], x[8]) : 0;
    found.push(Math.max(a, b));
  }
  return found.length === 1 && found[0] > 0 ? found[0] : null;
}

/** Rules v2 (R3, 결정 c): the repeat a title or preface line names ('매주 월수금, 한 번에 20분', '매일 아침 루틴'), or null. */
export function headRepeatOf(text: string): ReadRepeatRule | null {
  const r = readWhen(text, { milestones: [], sectionMilestoneKey: null, firstMilestoneKey: null, v2: { startKey: null, weeks: false } });
  // (two or more bare 요일 in a title are its repeat: they are asked on a step line, F 12/12, but a title says the plan's rhythm)
  return r.when.kind === 'repeat' && (!r.askRepeat || (r.when.rule.type === 'weekly' && (r.when.rule.days?.length ?? 0) >= 2)) ? r.when.rule : null;
}

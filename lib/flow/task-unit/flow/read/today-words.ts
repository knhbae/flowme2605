// Rules v2 R11 (PASTE-RULES v1, 12/11): words that count from the day of pasting — '내일 은행', '다음 주 화요일 치과',
// '이번 주말 대청소', '오는 금요일'. They need the paste day (`today`), and they give a fixed date with its year. A Flow sent
// to others cannot use them (the reader's 다음 주 is not the writer's), so the step says it came from such a word
// (`ReadStep.fromToday`): the screen keeps the date in a folder memo paste and drops it, with a note, in 1분 만들기.

import type { ReadDay } from './types';

// a 요일 needs its '요일' ('다음 주 일 많으니', '다음 주 금 시세', '차주 월 납입금' are work, gold, a car owner: F 12/12)
const WD = '(월|화|수|목|금|토|일)(?:요일|욜)';
const DAY_WORDS: [RegExp, (today: Date, m: RegExpExecArray) => Date | null][] = [
  [/(?<![가-힣])(?:내일\s*모레|낼\s*모레)(?![가-힣])/, t => plus(t, 2)],
  [/(?<![가-힣])(?:오늘)(?![가-힣])/, t => plus(t, 0)],
  // '내일배움카드' is a name; '낼' is 'tomorrow' only opening the line ('축의금 낼 사람', '낼 공과금' are 'to pay': G, F 12/12)
  [/(?<![가-힣])내일(?!\s*배움)(?![가-힣])|^낼(?!\s*(?:돈|공과금|세금|회비|요금|관리비|월세|카드값|비용|금액|이자|벌금|과태료|보험료|등록금))(?![가-힣])/, t => plus(t, 1)],
  [/(?<![가-힣])모레(?![가-힣])/, t => plus(t, 2)],
  [/(?<![가-힣])글피(?![가-힣])/, t => plus(t, 3)],
  [new RegExp(`(?<![가-힣])(?:다다음\\s*주)\\s*${WD}(?![가-힣])`), (t, m) => inWeek(t, 2, m[1])],
  [new RegExp(`(?<![가-힣])(?:다음\\s*주|담주|차주|내주)\\s*${WD}(?![가-힣])`), (t, m) => inWeek(t, 1, m[1])],
  [new RegExp(`(?<![가-힣])(?:이번\\s*주|금주)\\s*${WD}(?![가-힣])`), (t, m) => inWeek(t, 0, m[1])],
  [new RegExp(`(?<![가-힣])(?:오는|돌아오는)\\s*${WD}(?![가-힣])`), (t, m) => coming(t, m[1])],
  [/(?<![가-힣])(?:다음\s*주말|담주\s*주말)(?![가-힣])/, t => inWeek(t, 1, '토')],
  // pasted on a Saturday or Sunday, '이번 주말' is today (G 12/12)
  [/(?<![가-힣])(?:이번\s*주말|금주\s*주말)(?![가-힣])/, t => t.getUTCDay() === 6 || t.getUTCDay() === 0 ? plus(t, 0) : inWeek(t, 0, '토')],
];
const WEEKDAYS = '일월화수목금토';

function plus(t: Date, days: number): Date { const d = new Date(t); d.setUTCDate(d.getUTCDate() + days); return d; }
/** The given 요일 in this week (0), next week (1) …, weeks from Monday. */
function inWeek(t: Date, weeks: number, wd: string): Date {
  const monday = plus(t, -((t.getUTCDay() + 6) % 7));
  return plus(monday, weeks * 7 + (WEEKDAYS.indexOf(wd) + 6) % 7);
}
/** '오는 금요일': the next one after today. */
function coming(t: Date, wd: string): Date {
  const gap = (WEEKDAYS.indexOf(wd) - t.getUTCDay() + 7) % 7;
  return plus(t, gap || 7);
}

/** The first day-of-pasting word in the text: its date and the text without it, or null. `today` is 'YYYY-MM-DD'. */
export function readTodayWord(text: string, today: string): { phrase: string; day: ReadDay | null; rest: string } | null {
  const t = new Date(`${today}T00:00:00Z`);
  if (Number.isNaN(t.getTime())) return null;
  let best: { m: RegExpExecArray; d: Date } | null = null;
  for (const [re, f] of DAY_WORDS) {
    const m = re.exec(text);
    if (!m || (best && best.m.index <= m.index)) continue;
    const d = f(t, m);
    if (d) best = { m, d };
  }
  if (!best) return null;
  const { m, d } = best;
  const rest = (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length)).replace(/\s+/g, ' ').replace(/^[\s,·:\-]+/, '').trim();
  // a day already gone ('이번 주 화요일' pasted on Thursday) is not a plan: no date, and its 요일 is not a repeat either (G 12/12)
  if (d.getTime() < t.getTime()) return { phrase: m[0], day: null, rest };
  return { phrase: m[0], day: { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay() }, rest };
}

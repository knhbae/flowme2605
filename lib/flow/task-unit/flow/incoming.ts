import { addDays, isTuDate, startOfWeek, weekday } from '../compute/dates';
import { readPlanText } from './read/plan';
import { capPastedText } from './read/line-cap';
import type { ReadPlan } from './read/types';

/**
 * 들어온 글 → 초안 (ASK-LINK v1.1 2절 ②, SHARE-ENTRY v1.1 0절·3절): the one place where pasted or shared text becomes a draft.
 * The 부탁 링크 sheet uses it now; the share target (/alpha/share) and the task-line paste suggestion will call it as it is.
 * Everything stays on this device: rule reading only, no AI, no page fetched for a link.
 */
export type IncomingFrom = 'paste' | 'share';
/** `{title, text, url}` as the share target's parseSharePayload gives it (share-payload.ts SharePayload) goes in as it is;
 *  `from` only says where it came from and changes nothing in the reading. */
export type Incoming = { title?: string | null; text?: string | null; url?: string | null; from?: IncomingFrom };
/** The suggested first choice; one tap on the next button changes it. */
export type IncomingPick = 'flow' | 'task';
export type IncomingTask = {
  title: string;
  /** 언제까지, a calendar day, when the text names one ("토요일까지", "12/18(금)까지", "내일"). */
  due: string | null;
  memo: string;
};
export type IncomingDraft = {
  pick: IncomingPick;
  task: IncomingTask;
  /** The plan reading (바깥 연결 1단계 ② 화면), only when the text looks like a list. */
  plan: ReadPlan | null;
  links: string[];
  /** The text as it came (title, text and link), kept on this device only. */
  original: string;
};

/** 메모 (ASK-LINK 5절): 100 characters of words at most; links come whole on top (Codex 2차 FIX 2, ask.ts askMemo). */
export const INCOMING_MEMO_MAX = 100;
export const INCOMING_TITLE_MAX = 80;

const LINK_RE = /https?:\/\/[^\s<>"')\]]+/gi;
const LIST_MARK_RE = /^\s*(?:[-*•·☐□▪◦]|\d{1,2}[.)])\s+\S/;
const DATE_WORD_RE = /(?:\d{1,2}\s*\/\s*\d{1,2}|\d{1,2}월\s*\d{1,2}일|\d+\s*(?:일|주|달|개월)\s*(?:전|뒤|후)|전날|다음\s*날|당일)/;
const WEEK = '월화수목금토일';
const DAY_RE = new RegExp(
  '(?:(이번\\s*주|다음\\s*주|담주)\\s*)?([' + WEEK + '])요일' +
  '|(오늘|내일|모레|글피)' +
  '|(\\d{1,2})\\s*\\/\\s*(\\d{1,2})(?:\\s*\\(\\s*[' + WEEK + ']\\s*\\))?' +
  '|(\\d{1,2})월\\s*(\\d{1,2})일(?:\\s*\\(\\s*[' + WEEK + ']\\s*\\))?',
);
const AFTER_DAY_RE = /^\s*(?:(?:오전|오후|아침|점심|저녁|밤)\s*)?(?:\d{1,2}\s*시(?:\s*\d{1,2}\s*분|\s*반)?\s*)?(?:전\s*)?까지/;
const AFTER_DAY_LOOSE_RE = /^\s*(?:(?:오전|오후|아침|점심|저녁|밤)\s*)?(?:\d{1,2}\s*시(?:\s*\d{1,2}\s*분|\s*반)?)?/;
/** "좀 해줘", "부탁해", "부탁드려요" and the like: the request words, left out of the title. */
const ASK_TAIL_RE = /\s*(?:좀\s*)?(?:해\s*줘요?|해\s*주세요|해\s*줄래요?|해\s*주실\s*수\s*있나요|해\s*주실래요|부탁(?:해요?|합니다|드려요|드립니다|드릴게요|해도\s*될까요)?)\s*[.!~?]*\s*$/;
/** "보내 줘" → "보내기": a verb asked for becomes its 기 noun. */
const VERB_ASK_RE = /(\S+?)\s*(?:줘요?|주세요|줄래요?|주실래요)\s*[.!~?]*\s*$/;
const VOCATIVE_MAX = 4;

/** The calendar day a 날짜 말 names, from `today`; null when it names none. */
export function readIncomingDay(match: RegExpMatchArray, today: string): string | null {
  const [, week, wd, rel, m1, d1, m2, d2] = match;
  if (wd) {
    const idx = WEEK.indexOf(wd) + 1;
    if (week) {
      const monday = addDays(startOfWeek(today), /다음|담/.test(week) ? 7 : 0);
      return addDays(monday, idx - 1);
    }
    return addDays(today, (idx - weekday(today) + 7) % 7);
  }
  if (rel) return addDays(today, ['오늘', '내일', '모레', '글피'].indexOf(rel));
  const month = Number(m1 ?? m2), day = Number(d1 ?? d2);
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
  const year = Number(today.slice(0, 4));
  const at = (y: number) => `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  let date = at(year);
  if (!isTuDate(date)) return null;
  // A day more than a month gone is next year's ("1/5" read on 12/20).
  if (date < addDays(today, -31)) date = at(year + 1);
  return isTuDate(date) ? date : null;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s);

function taskTitle(raw: string): string {
  let t = squash(raw).replace(/^\[[^\]]{1,20}\]\s*/, '');
  if (ASK_TAIL_RE.test(t)) t = t.replace(ASK_TAIL_RE, '');
  else {
    const verb = t.match(VERB_ASK_RE);
    if (verb && verb.index !== undefined) t = t.slice(0, verb.index) + verb[1].replace(/[어아여]$/, '') + '기';
  }
  return squash(t.replace(/\s*좀\s*$/, '').replace(/[.!~?]+$/, ''));
}

/** Reads one request line: its day ("~까지"), the words in brackets as the memo, the request words out of the title. */
function readTaskLine(line: string, today: string): { title: string; due: string | null; memo: string[] } {
  const memo: string[] = [];
  let text = line.replace(/\(([^()]{1,100})\)/g, (all, inner: string) => {
    // A weekday in brackets belongs to its date ("12/18(금)"); anything else is a memo.
    if (new RegExp('^\\s*[' + WEEK + ']\\s*$').test(inner)) return all;
    memo.push(squash(inner));
    return ' ';
  });
  let due: string | null = null;
  const m = text.match(DAY_RE);
  if (m && m.index !== undefined) {
    due = readIncomingDay(m, today);
    const rest = text.slice(m.index + m[0].length);
    const tail = rest.match(AFTER_DAY_RE) ?? rest.match(AFTER_DAY_LOOSE_RE);
    const before = squash(text.slice(0, m.index)), after = squash(rest.slice(tail ? tail[0].length : 0));
    // "아빠 토요일까지 장보기 좀 해줘": one short word before the day is who it is said to.
    const keepBefore = before && !(after && !/\s/.test(before) && before.length <= VOCATIVE_MAX);
    text = keepBefore ? before + ' ' + after : after || before;
  }
  return { title: clip(taskTitle(text), INCOMING_TITLE_MAX), due, memo };
}

/** Whether the text reads as a list (SHARE-ENTRY v1.1 3절 규칙 1, without the 4-line rule): 3+ marked lines or 2+ date lines. */
export function looksLikeList(lines: readonly string[]): boolean {
  return lines.filter(l => LIST_MARK_RE.test(l)).length >= 3 || lines.filter(l => DATE_WORD_RE.test(l)).length >= 2;
}

export function readIncoming(input: Incoming, today: string): IncomingDraft {
  const title = squash(input.title ?? ''), text = (input.text ?? '').replace(/\r\n?/g, '\n'), url = (input.url ?? '').trim();
  const links: string[] = [];
  const addLink = (l: string) => { const x = l.replace(/[.,]+$/, ''); if (x && !links.includes(x)) links.push(x); };
  for (const l of text.match(LINK_RE) ?? []) addLink(l);
  if (/^https?:\/\//i.test(url)) addLink(url);
  const original = [title, text.trim(), url && !text.includes(url) ? url : ''].filter(Boolean).join('\n');
  const lines = text.replace(LINK_RE, ' ').split('\n').map(squash).filter(Boolean);
  const pick: IncomingPick = looksLikeList(lines) ? 'flow' : 'task';
  // (12/12) a list past READ_LINE_CAP lines is read from its first lines only (plan.cut, the screen says so)
  const capped = pick === 'flow' ? capPastedText(lines.join('\n')) : null;
  const plan = capped ? { ...readPlanText(capped.text), ...(capped.cut ? { cut: capped.cut } : {}) } : null;
  const first = lines[0] ?? title;
  const read = readTaskLine(first, today);
  // Words first, then the links whole: when it runs long the words are shortened, never a link.
  const linkPart = links.join(' ');
  const words = [...read.memo, ...lines.slice(lines[0] ? 1 : 0, 4)].join(', ');
  const memo = [clip(words, INCOMING_MEMO_MAX), linkPart].filter(Boolean).join(', ');
  return {
    pick,
    task: { title: read.title || clip(taskTitle(title), INCOMING_TITLE_MAX), due: read.due, memo },
    plan,
    links,
    original,
  };
}

import { addDays, isTuDate, weekday } from '../compute/dates';
import type { FlowDraftV14, FlowPublicV14 } from './types';

/**
 * 부탁 링크 (ASK-LINK v1.1): one task sent as a link; the person who gets it puts it in their own calendar without signing in.
 * It is a Flow with one step (link.create with `ask`), so the public page, the calendar file, the import and the link's off
 * switch are the Flow link's own. Only the words and the card differ.
 */

/** [했어요] 누른 수 세기 (ASK-LINK 3절 6 + 12/10 "숫자만 세기 추가", DB 20261210120000; ask-done.ts): stays off until that
 *  migration and 20261210130000 are applied in production (runbook ask-done-db-apply.md). Off, the button is not shown, the route
 *  /api/alpha/ask-done is 404, and the sent list knows only '보냄' and '꺼짐'. */
export const ASK_DONE_WRITE = false;

/** The one 이정표 of an ask: the day to do it, picked by the person who gets it (`#d=`); the sender's 마감 is fixed (dueDate). */
export const ASK_ANCHOR = { key: 'm1', label: '할 날' } as const;
/** The memo's limit counts its words only; a link in it is kept whole (Codex 2차 FIX 2). Links add at most ASK_MEMO_LINKS_MAX. */
export const ASK_MEMO_MAX = 100;
export const ASK_MEMO_LINKS_MAX = 2000;
export const ASK_TITLE_MAX = 80;
export const ASK_NAME_MAX = 20;
/** 링크 기간 (ASK-LINK 5절, 7절 2): 7 days after the 마감, or 30 days from the day it was made when there is none. */
export const ASK_DAYS_AFTER_DUE = 7;
export const ASK_DAYS_WITHOUT_DUE = 30;
/** Under the memo (ASK-LINK 5절). */
export const ASK_MEMO_HINT = '받는 사람이 링크로 볼 수 있어요. 비밀번호나 계좌는 쓰지 마세요.';

export type AskFields = { title: string; due: string | null; memo: string; name: string };

const WEEK = ['월', '화', '수', '목', '금', '토', '일'];
const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max) : t;
};

/**
 * The memo as kept and sent (Codex 2차 FIX 2): every link whole, the 100-character limit on the other words only. A link that
 * would pass ASK_MEMO_LINKS_MAX is left out, never cut. `typing` keeps the spaces as typed (the memo box); otherwise spaces
 * and line breaks become one space.
 */
export function askMemo(memo: string, typing = false): string {
  const text = typing ? memo : memo.replace(/\s+/g, ' ').trim();
  let words = ASK_MEMO_MAX, links = ASK_MEMO_LINKS_MAX, out = '', at = 0;
  for (const m of text.matchAll(LINK_RE)) {
    const before = text.slice(at, m.index);
    out += before.slice(0, Math.max(0, words));
    words -= before.length;
    if (m[0].length <= links) { out += m[0]; links -= m[0].length; }
    at = m.index + m[0].length;
  }
  out += text.slice(at).slice(0, Math.max(0, words));
  return typing ? out : out.replace(/\s+/g, ' ').trim();
}

/** The link's last day: 7 days after the 마감, or 30 days from `made` (the day it was made, Seoul). */
export function askUntil(due: string | null | undefined, made: string): string {
  return due && isTuDate(due) ? addDays(due, ASK_DAYS_AFTER_DUE) : addDays(made, ASK_DAYS_WITHOUT_DUE);
}
export const askExpired = (until: string, today: string) => until < today;

/** "12/12 (토)" */
export function askDayLabel(date: string): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))} (${WEEK[weekday(date) - 1]})`;
}
/** The 마감 in the copied words, said as the sender would that day: "토요일까지", "내일까지", or "12/18 (금)까지". */
export function askDueWords(due: string, today: string): string {
  if (due === today) return '오늘까지';
  if (due === addDays(today, 1)) return '내일까지';
  if (due > today && due <= addDays(today, 6)) return `${WEEK[weekday(due) - 1]}요일까지`;
  return `${askDayLabel(due)}까지`;
}

/** The draft link.create sends (allowlist): one step, the 할 날 as its 이정표, the 마감 as a fixed dueDate, the memo as its
 *  description, the name (or none) as the author label. Nothing else of the task goes. */
export function askDraft(f: AskFields): FlowDraftV14 {
  const title = oneLine(f.title, ASK_TITLE_MAX) || '부탁';
  const due = f.due && isTuDate(f.due) ? f.due : null;
  return {
    title,
    summary: '',
    authorLabel: oneLine(f.name, ASK_NAME_MAX),
    source: { kind: 'mine', label: '', url: '' },
    anchor: 'first',
    anchors: [{ ...ASK_ANCHOR }],
    steps: [{
      id: 'step-1', title, description: askMemo(f.memo), completion: '', sourceUrl: '', caution: '',
      when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null,
      anchorKey: ASK_ANCHOR.key, ...(due ? { dueDate: due } : {}),
    }],
  };
}

/** The ask a public Flow holds, when it has the ask's shape (one step on the 할 날); null otherwise. */
export function askOfFlow(flow: Pick<FlowPublicV14, 'title' | 'authorLabel' | 'steps' | 'publishedAt'>): (AskFields & { made: string }) | null {
  if (flow.steps.length !== 1) return null;
  const s = flow.steps[0];
  const due = typeof s.dueDate === 'string' && isTuDate(s.dueDate) ? s.dueDate : null;
  return { title: s.title || flow.title, due, memo: s.description ?? '', name: flow.authorLabel ?? '', made: seoulDay(flow.publishedAt) };
}

/** The day in Seoul of an ISO time (the link's days are counted in Seoul, like the [했어요] functions). */
export const seoulDay = (iso: string) => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);

/**
 * The ask a public page may show, or null when it is past its last day: the one place that decides it. The public read names
 * the last day (ask.until, 20261210130000; null = none kept, open) and already gives nothing past it; a read without the key
 * (before that change) counts it from the 마감 or the day it was published, the rule the server keeps in ext.ask.until.
 */
export function askLive(flow: Pick<FlowPublicV14, 'title' | 'authorLabel' | 'steps' | 'publishedAt' | 'ask'>, today: string): AskFields | null {
  const a = askOfFlow(flow);
  if (!a) return null;
  const until = flow.ask ? flow.ask.until : askUntil(a.due, a.made);
  return until === null || !askExpired(until, today) ? a : null;
}

const LINK_RE = /https?:\/\/[^\s<>"')\]]+/gi;
export const askMemoLinks = (memo: string) => [...new Set(memo.match(LINK_RE) ?? [])];

/**
 * The words [링크 복사] copies (ASK-LINK v1.1 변경 2): "민지님의 부탁: 장보기 (토요일까지) — 눌러서 캘린더에 바로 넣기 ▸ (링크)".
 * A memo that holds a link (a map or a shop) adds that link on the next line (SHARE-ENTRY v1.1); the preview card never shows
 * the memo.
 */
export function askCopyText(f: AskFields, url: string, today: string): string {
  const who = oneLine(f.name, ASK_NAME_MAX);
  const head = `${who ? `${who}님의 부탁` : '부탁'}: ${oneLine(f.title, ASK_TITLE_MAX) || '부탁'}${f.due ? ` (${askDueWords(f.due, today)})` : ''}`;
  const links = askMemoLinks(f.memo);
  return `${head} — 눌러서 캘린더에 바로 넣기 ▸ ${url}${links.length ? '\n' + links.join('\n') : ''}`;
}

/** The link preview card (OG): name, title, 마감 and why to tap; never the memo. Off or past its days: no title. */
export function askCardWords(f: AskFields | null): { title: string; description: string } {
  if (!f) return { title: '끈 부탁이에요 · FlowMe', description: '보낸 사람이 끈 링크예요.' };
  const who = oneLine(f.name, ASK_NAME_MAX);
  return {
    title: [who ? `${who}님의 부탁` : '부탁받은 일', oneLine(f.title, ASK_TITLE_MAX), f.due ? `${askDayLabel(f.due)}까지` : ''].filter(Boolean).join(' · '),
    description: '한 번 눌러 내 캘린더에 넣어요',
  };
}

/** The ask link's address: the Flow link plus the ask mark (read by the page and the card). */
export const ASK_QUERY = 'ask';
export const askPath = (flowPath: string) => `${flowPath}?${ASK_QUERY}=1`;

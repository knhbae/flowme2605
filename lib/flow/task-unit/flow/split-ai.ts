// 첫 판 4 · 1분 만들기 AI 나누기 (REQ v1.3 (b) '못 나눈 글만 작은 AI로', 시안 장면 2-1·2-2). Rules first: only a text the
// reader could not split (read/no-split R8·R9) is offered [AI로 단계 나누기]. What leaves the phone is the first 2,000
// characters of it, contacts masked, one numbered sentence per line; what comes back is only [start, end] sentence numbers
// per step. Titles and dates are read again from the person's own words. A wrong, overlapping or late answer is not retried:
// the text stays as it was, with [문단마다 한 단계로]. Which company runs the model, and its key, wait for the user's
// approval (AI-SPLIT-PRICE.md); until then the server answers with a fake (server/split-ai-handler).
// Shared by the screen and the server; no network here.
import { readPlanText } from './read/plan';
import { FIRST_CUT_QA } from './first-cut-qa';

/** Off until a provider is approved and its key is on the server. Off: no button, no route (404), nothing sent. */
export const PASTE_SPLIT_AI: boolean = FIRST_CUT_QA;
/** What is sent at most (characters of the text, before numbering). */
export const SPLIT_AI_MAX_CHARS = 2000;
/** Sentences sent at most. */
export const SPLIT_AI_MAX_SENTENCES = 200;
/** Steps taken back at most (the paste's own PASTE_MAX). */
export const SPLIT_AI_MAX_STEPS = 50;
/** Per person per day (Asia/Seoul). */
export const SPLIT_AI_DAY_CAP = 5;
/** The server gives up after this long; the screen says "AI가 나누지 못했어요". */
export const SPLIT_AI_TIMEOUT_MS = 10_000;

export const SPLIT_AI_COPY = {
  head: '단계로 나눌 곳을 못 찾았어요',
  ai: 'AI로 단계 나누기',
  /** The notice is the consent: pressing the button is agreeing (REQ (b), one line under the button). */
  consent: '글이 AI 회사로 보내져 단계 초안만 받아 와요. 저장되지 않고, 전화번호·이메일은 가리고 보내요.',
  cut: `앞 ${SPLIT_AI_MAX_CHARS.toLocaleString('en-US')}자만 보내요.`,
  byParagraph: '문단마다 한 단계로',
  keep: '그대로 두기',
  busy: 'AI가 나누는 중이에요…',
  failed: 'AI가 나누지 못했어요. 문단마다 나눠 볼 수 있어요.',
  limited: `AI 나누기는 하루 ${SPLIT_AI_DAY_CAP}번까지예요. 문단마다 나눠 볼 수 있어요.`,
  draft: 'AI가 나눈 초안이에요. 확인하고 고쳐 주세요.',
  paragraphs: '문단마다 한 단계로 나눴어요. 확인하고 고쳐 주세요.',
} as const;

/**
 * Whether the reader could not split this text (R8·R9), or read it as one step at most while it holds three sentences or more
 * (QA mvp-first #7: '먼저 …. 그다음 …. 출발 …. 공항 ….' on one line): only then is AI offered.
 */
export function needsSplit(text: string, today?: string): boolean {
  const t = String(text ?? '').trim();
  if (!t) return false;
  const read = readPlanText(t, { milestones: [] }, { rulesV2: true, ...(today ? { today } : {}) });
  if (read.noSplit) return true;
  // ('출발 전날' in such a line reads as a 이정표: it does not make the line a plan.)
  return read.steps.length <= 1 && !read.sections.length && splitSentences(t).sentences.length >= 3;
}

// A sentence ends at . ! ? 。 (not '1.' or '3.5') followed by a space, or at a line end.
const SENTENCE_END = /(?<=[^\d\s][.!?。…])\s+/u;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;

/** The person's own sentences in order, and whether the text ran past SPLIT_AI_MAX_CHARS (then only the first are kept). */
export function splitSentences(text: string): { sentences: string[]; cut: boolean } {
  const out: string[] = [];
  let used = 0, cut = false;
  for (const line of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    for (const part of line.replace(CONTROL, ' ').split(SENTENCE_END)) {
      const s = part.replace(/\s+/g, ' ').trim();
      if (!s) continue;
      if (used + s.length > SPLIT_AI_MAX_CHARS || out.length >= SPLIT_AI_MAX_SENTENCES) { cut = true; break; }
      out.push(s);
      used += s.length;
    }
    if (cut) break;
  }
  return { sentences: out, cut };
}

// Phone numbers (010-1234-5678, 02 123 4567, +82 10…, 01012345678) and e-mail addresses. Page numbers, dates and times
// ('3주차 12-14쪽', '12/20', '07:30') stay: they need a leading 0 and 9+ digits.
const PHONE = /(?:\+82[-.\s]?\(?0?|\(?0)\d{1,2}\)?[-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
export const MASK_PHONE = '[전화번호]';
export const MASK_EMAIL = '[이메일]';
export function maskContacts(s: string): string {
  return s.replace(EMAIL, MASK_EMAIL).replace(PHONE, m => (m.replace(/\D/g, '').length >= 9 ? MASK_PHONE : m));
}

/** What the server sends to the model: one sentence a line, 'n| sentence', contacts masked. */
export function numberedText(sentences: readonly string[]): string {
  return sentences.map((s, i) => `${i + 1}| ${maskContacts(s)}`).join('\n');
}

/** The instruction sent with the numbered sentences (Korean text, answer as JSON numbers only). */
export const SPLIT_AI_PROMPT = [
  '아래는 번호를 붙인 문장들입니다. 할 일 계획의 단계로 나눠 주세요.',
  '단계마다 [시작 번호, 끝 번호]만 JSON 배열로 답하세요. 예: [[1,3],[4,4],[6,9]]',
  '번호는 작은 것부터, 겹치지 않게. 인사·감상처럼 할 일이 아닌 문장은 빼도 됩니다.',
  '설명, 제목, 다른 글자는 쓰지 마세요.',
].join('\n');

/**
 * The model's answer read strictly: a JSON array of [start, end] pairs within 1..count, each start ≤ end, in order and not
 * overlapping (gaps are sentences left out), at most SPLIT_AI_MAX_STEPS. Anything else is null: not retried.
 */
export function readRanges(raw: unknown, count: number): [number, number][] | null {
  let v: unknown = raw;
  if (typeof raw === 'string') {
    const m = /\[[\s\d,[\]]*\]/.exec(raw.trim());
    if (!m || m[0].length !== raw.trim().length) return null;
    try { v = JSON.parse(m[0]); } catch { return null; }
  }
  if (!Array.isArray(v) || !v.length || v.length > SPLIT_AI_MAX_STEPS) return null;
  const out: [number, number][] = [];
  let last = 0;
  for (const p of v) {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(n => Number.isSafeInteger(n))) return null;
    const [a, b] = p as [number, number];
    if (a < 1 || b > count || a > b || a <= last) return null;
    out.push([a, b]);
    last = b;
  }
  return out;
}

/** The steps the ranges make, from the person's own (unmasked) sentences. */
export function stepsFromRanges(sentences: readonly string[], ranges: readonly [number, number][]): string[][] {
  return ranges.map(([a, b]) => sentences.slice(a - 1, b));
}

/** [문단마다 한 단계로]: blank lines part the steps; with none, each line is one. */
export function paragraphSteps(text: string): string[][] {
  const t = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  if (!t) return [];
  const blocks = /\n\s*\n/.test(t) ? t.split(/\n\s*\n/) : t.split('\n');
  return blocks.map(b => splitSentencesAll(b)).filter(b => b.length).slice(0, SPLIT_AI_MAX_STEPS);
}
function splitSentencesAll(block: string): string[] {
  return block.replace(CONTROL, ' ').split('\n').flatMap(l => l.split(SENTENCE_END)).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

const STEP_TITLE_MAX = 60;
// A step line must not read as the plan text's other lines ('● 제목', '이정표:', '묶음:', '> 말', '# 머리').
const LEAD_MARK = /^(?:[●>#*•·-]+\s*|이정표\s*[:：]\s*|묶음\s*[:：]\s*)+/u;
/**
 * The plan text a split makes, read by the same v1.4 reader as any paste (so dates are read from the person's words): a
 * '● title' line, then per step its first sentence as the step line and the rest under '> '.
 */
export function splitPlanText(steps: readonly string[][], title = '붙여 넣은 계획'): string {
  const lines = [`● ${title.replace(LEAD_MARK, '').trim() || '붙여 넣은 계획'}`];
  for (const step of steps) {
    const all = step.map(s => s.replace(LEAD_MARK, '').trim()).filter(Boolean);
    if (!all.length) continue;
    const first = Array.from(all[0]);
    const head = first.length > STEP_TITLE_MAX ? first.slice(0, STEP_TITLE_MAX).join('').trim() : all[0];
    const words = first.length > STEP_TITLE_MAX ? all : all.slice(1);
    lines.push(head);
    if (words.length) lines.push(`> ${words.join(' ')}`);
  }
  return lines.join('\n');
}

// 줄 다듬기 (TECH-DESIGN §2-1 `clean-line`; stress/sim.mjs cleanLine 119 + §11·§12 noise rules + U11 phone typos).
import type { ReadDropWhy } from './types';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}\u{20E3}]/gu;
const CHECK_RE = /[✔✓✅☑☐□■◆◇★☆▶▷►▸]/g;
const LEAD_RE = /^(?:[-–—•*·▪◦‣]\s*|\d{1,3}[.)](?!\d)\s*|\(\d{1,3}\)\s*|[①-⑳]\s*|\[\s*[xX✓✔ ]?\s*\]\s*)/;
/** URLs and e-mail addresses: a line of them is a link line (memo of the task above, §12); never read for dates. */
const URL_RE = /\bhttps?:\/\/[^\s)\]>]+|\bwww\.[^\s)\]>]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi;
/** A line that starts with an arrow or star is a promoted link ('▶ 구매링크 https://…'), never a task with a date. */
const ARROW_LEAD_RE = /^\s*(?:[▶►▸▷☞👉→➡☆★]|-+>)/u;
/** Clock at the start: a YouTube chapter ('03:20 …', '1:02:15 …', '(00:00 인트로)') or a time of day ('05:30 기상'). */
export const TIMESTAMP_LEAD_RE = /^\s*\(?\s*(\d{1,2}):(\d{2})(:\d{2})?\s*\)?(?=\s|$)/;
/** ✅ / ✔️ / ☑️ at the start of a line (after a list mark): a bullet when every line of its list has the same one. */
const LEAD_MARK_RE = /^\s*(?:[-–—•*·▪◦‣]\s*)?([✅✔☑])️?/u;
/** '1.1 개요', '2.3. 검토': a section number (only when the lines run 1.1 → 1.2 → 2.1 …, see sectionNumberLines). */
const SECTION_NO_RE = /^\s*(\d{1,2})\.(\d{1,2})(?!\d)(?!\.\d)\.?(?=\s)/;
/**
 * 구독·좋아요·광고 lines (§11). Kept narrow on purpose: '좋아요' alone is ordinary Korean ('미리 해 두면 좋아요'), so it only
 * counts next to 구독/알림 or '눌러'.
 */
const PROMO_RE = /구독|좋아요\s*(?:와|랑|·|,|및|\/)?\s*(?:구독|알림)|좋아요\s*(?:꼭\s*)?눌러|알림\s*설정|광고\s*(?:포함|입니다|영상)|유료\s*광고|\[\s*광고\s*\]|제휴\s*(?:링크|마케팅)|협찬|수수료를\s*받|제공\s*받아|제공받아|제공받았|지원을\s*받아\s*제작|할인\s*코드/;
/** A line that is a note about the line above (§11): '※ …', '참고: …'. */
const NOTE_RE = /^(?:※|참고\s*(?:[:：)]|사항|로|$|\s))/;
const MEMO_RE = /^(?:>|메모\s*[:：])\s*/;

/** Phone typos fixed before reading (§11, U11). Each hit adds the 'typo' check. */
const TYPO_FIXES: [RegExp, string, string][] = [
  [/젼/g, '전', '젼→전'],
  [/([월화수목금토일])욜/g, '$1요일', '욜→요일'],
  [/담\s*날/g, '다음 날', '담날→다음 날'],
  [/담\s*달/g, '다음 달', '담달→다음 달'],
  [/담\s*주/g, '다음 주', '담주→다음 주'],
  // glued times: '9시이후' → '9시 이후', '11시전에' → '11시 전에' (the time and the word around it both read)
  [/(\d{1,2})시(?=이후|이전|전|후|까지|부터)/g, '$1시 ', '시간 붙여쓰기'],
];

/**
 * Rules v2 (F 12/12 holdout 2): a fix only where its word starts ('담주', '담 날'), never inside another word ('상담 주간',
 * '상담 주 1회' are not '상다음 주').
 */
const TYPO_FIXES_V2: [RegExp, string, string][] = TYPO_FIXES.map(([re, to, label]) =>
  [/^담/.test(re.source) ? new RegExp(`(?<![가-힣])${re.source}`, re.flags) : re, to, label]);

export function fixTypos(s: string, v2 = false): { text: string; fixes: string[] } {
  const fixes: string[] = [];
  let out = s;
  for (const [re, to, label] of v2 ? TYPO_FIXES_V2 : TYPO_FIXES) {
    const next = out.replace(re, to);
    if (next !== out) { fixes.push(label); out = next; }
  }
  return { text: out, fixes };
}

/**
 * Calendar shapes to one spelling: '2027. 1. 4.' → '2027년 1월 4일', '12월24일' → '12월 24일', '12.24' / '2. 8.' → '12/24' / '2/8',
 * '12 / 24' → '12/24'. Numbers that measure something ('1.5배', '3.5kg', '2.5시간') stay.
 */
export function normalizeDates(s: string, v2 = false): string {
  // rules v2 (F 12/12): 'v1.2', '버전 3.1', '수학 1.2 단원', '설탕 1.5큰술' are numbers, not days
  if (v2) s = s.replace(/(?<=[A-Za-z]|(?:버전|평점|별점|점수|ver|version)\s{0,2})(\d{1,2})\.(\d{1,2})(?!\d)/gi, '$1\u2024$2')
    .replace(/(?<![\d./])(\d{1,2})\.(\d{1,2})(?=\s*(?:큰술|작은술|컵|스푼|단원|장|절|과|이상|이하|g|ml|L|mL)(?![가-힣A-Za-z]))/g, '$1\u2024$2');
  s = s.replace(/(?<!\d)(\d{4})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})(?!\d)\.?/g, (m, y, mo, d) => `${+y}년 ${+mo}월 ${+d}일`);
  s = s.replace(/(\d{1,2})월(\d{1,2})일/g, '$1월 $2일');
  s = s.replace(/(?<![\d./])(\d{1,2})\.\s?(\d{1,2})(?!\d)(?!\.\s?\d)(?!\s*(?:시간|배|%|kg|km|cm|리터|점|만|천|개|원|명|회))\.?/g,
    (m, mo, d) => (+mo >= 1 && +mo <= 12 && +d >= 1 && +d <= 31 ? `${+mo}/${+d}` : m));
  s = s.replace(/(?<![\d/])(\d{1,2})\s+\/\s*(\d{1,2})(?![\d/])/g, '$1/$2').replace(/(?<![\d/])(\d{1,2})\s*\/\s+(\d{1,2})(?![\d/])/g, '$1/$2');
  return v2 ? s.replace(/\u2024/g, '.') : s;
}

export type CleanLine = {
  /** The line to read: markers, emoji, URLs gone, typos fixed, dates in one spelling. '' when nothing is left. */
  text: string;
  /** Not put in, and why (preview '안 넣은 줄'). */
  drop: ReadDropWhy | null;
  /** '※'·'참고' note, '>'/'메모:' memo: attaches to the task above without reading a date. */
  note: 'note' | 'memo' | null;
  /** URLs in the line (never read for dates). */
  urls: string[];
  /** Started with ▶ / ☆ / → … (a promoted link). */
  arrowLead: boolean;
  /** Written with ✔ / [x]. */
  checkmark: boolean;
  /** The ✅ / ✔ / ☑ the line starts with (variation selector dropped), or null: plan.ts turns a list of the same one into bullets. */
  leadMark: string | null;
  fixes: string[];
  /** 'N. M' at the start read as a date, not a list number ('12. 31 마감'). */
  numberAsDate: boolean;
};

const blank = (): CleanLine => ({ text: '', drop: null, note: null, urls: [], arrowLead: false, checkmark: false, leadMark: null, fixes: [], numberAsDate: false });

/**
 * One raw line, cleaned. `chapterList`: the pasted text is a video chapter list (isChapterList), so a clock at the start is a
 * chapter (dropped) and not a time; '9:30 병원' or a '05:30 기상 / 05:40 스트레칭' routine is read as times.
 * `sectionNumber`: the line's '1.1' is a section number (sectionNumberLines), left out like a list number, never a date.
 */
export function cleanLine(raw: string, { chapterList = false, sectionNumber = false, v2 = false } = {}): CleanLine {
  const out = blank();
  let s = String(raw ?? '').replace(/\t/g, ' ');
  if (!s.trim()) return out;
  if (s.includes('|')) {
    const cells = s.split('|').map(c => c.trim()).filter(Boolean);
    if (cells.length && cells.every(c => /^:?-{2,}:?$/.test(c))) return { ...out, drop: 'table-separator' };
    s = cells.join(' ');
  }
  out.arrowLead = ARROW_LEAD_RE.test(s);
  out.urls = s.match(URL_RE) ?? [];
  s = s.replace(URL_RE, ' ');
  out.checkmark = /[✔✓✅☑]|\[\s*[xX✓✔]\s*\]/.test(s);
  out.leadMark = LEAD_MARK_RE.exec(s)?.[1] ?? null;
  const noEmoji = s.replace(EMOJI_RE, ' ').replace(CHECK_RE, ' ');
  if (noEmoji.trim() && /^(?:\s*#[^\s#]+)+\s*$/.test(noEmoji)) return { ...out, drop: 'hashtag' };
  if (!noEmoji.trim() && !out.urls.length) return { ...out, drop: 'emoji' };
  s = noEmoji;
  if (chapterList && TIMESTAMP_LEAD_RE.test(s)) return { ...out, drop: 'timestamp' };
  if (PROMO_RE.test(s)) return { ...out, drop: 'promo' };
  if (sectionNumber) s = s.replace(SECTION_NO_RE, '');
  let prev;
  do {
    prev = s;
    s = s.trimStart();
    // '12. 31 마감' is a date, '1. 12.24 장식' and '1. 한달 전' are list numbers (§10)
    const nd = /^(\d{1,2})\.\s*(\d{1,2})(?=\s|\.|\(|$)/.exec(s);
    if (nd && +nd[1] >= 1 && +nd[1] <= 12 && +nd[2] >= 1 && +nd[2] <= 31 && !/^\d{1,2}\.\s*\d{1,2}\.\s*\d/.test(s)) { out.numberAsDate = true; break; }
    s = s.replace(LEAD_RE, '');
  } while (s !== prev);
  if (MEMO_RE.test(s)) { out.note = 'memo'; s = s.replace(MEMO_RE, ''); }
  else if (NOTE_RE.test(s)) out.note = 'note';
  const typo = fixTypos(s, v2);
  out.fixes = typo.fixes;
  out.text = normalizeDates(typo.text, v2).replace(/\s+/g, ' ').trim();
  return out;
}

/**
 * Whether the pasted text is a video chapter list: 2+ lines start with a clock, and it looks like a video — a chapter at 0:00,
 * an h:mm:ss or 24+ clock, or a 구독·광고 line (§11). Otherwise the clocks are times of day ('05:30 기상', corpus 17) and every
 * line is kept as a task with its time (12/11: dropping a whole routine lost its lines).
 */
export function isChapterList(lines: readonly string[]): boolean {
  let n = 0, video = false;
  for (const l of lines) {
    const s = l.replace(EMOJI_RE, ' ').replace(CHECK_RE, ' ');
    const x = TIMESTAMP_LEAD_RE.exec(s);
    if (x) {
      n++;
      if ((+x[1] === 0 && +x[2] === 0) || x[3] || +x[1] >= 24) video = true;
    }
    if (PROMO_RE.test(s)) video = true;
  }
  return n >= 2 && video;
}

/**
 * Lines whose leading 'N.M' is a section number: the lines starting with one run 1.1 → 1.2 → … → 2.1 (each the next
 * number, or the next major at .1), from 1.1, two or more. Dates written with dots ('12.24 장식', '12.25 파티') do not.
 */
export function sectionNumberLines(lines: readonly string[]): Set<number> {
  const out = new Set<number>();
  let run: number[] = [], last: [number, number] | null = null;
  const flush = () => { if (run.length >= 2) run.forEach(i => out.add(i)); run = []; last = null; };
  lines.forEach((l, i) => {
    const x = SECTION_NO_RE.exec(l);
    if (!x) return;
    const a = +x[1], b = +x[2];
    const next = last && ((a === last[0] && b === last[1] + 1) || (a === last[0] + 1 && b === 1));
    if (!next) { flush(); if (a !== 1 || b !== 1) return; }
    run.push(i); last = [a, b];
  });
  flush();
  return out;
}

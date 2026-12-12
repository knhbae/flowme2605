// D2 applies only to public reviews. Maker fields still use the wider warning in loopa.ts.
export const REVIEW_CONTACT_WARNING = '연락처를 지워야 공개할 수 있어요.';

// Mirror these three patterns in runbooks/firstcut-note-write. Keep the digit boundaries
// so a phone-shaped substring of an account number or a date is not a match.
const PHONE = /(?<![0-9])(?:0[0-9]{1,2}|\+?82[-.\s]?(?:\(0\)|0)?[0-9]{1,2})\s*[-.)]?\s*[0-9]{3,4}\s*[-.]?\s*[0-9]{4}(?![0-9])/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const KAKAO = /(?:카톡|카카오톡?)\s*(?:(?:아이디|[Ii][Dd])\s*)?[:：=]?\s*@?(?![0-9]{4}[.-][0-9]{1,2}[.-][0-9]{1,2}|[0-9]+-[0-9]+쪽|[Ii][Dd](?![A-Za-z0-9_.-]))[A-Za-z0-9_][A-Za-z0-9._-]*[A-Za-z0-9_]/g;
const CONTACTS = [PHONE, EMAIL, KAKAO];

export type ReviewContact = { start: number; end: number };

/** Offsets in the original string. Merge overlapping hits such as 카톡 followed by an email. */
export function reviewContacts(text: string): ReviewContact[] {
  const hits = CONTACTS.flatMap(pattern => Array.from(text.matchAll(pattern), match => ({
    start: match.index, end: match.index + match[0].length,
  })));
  const result: ReviewContact[] = [];
  for (const hit of hits.sort((a, b) => a.start - b.start)) {
    const last = result.at(-1);
    if (last && hit.start < last.end) last.end = Math.max(last.end, hit.end);
    else result.push(hit);
  }
  return result;
}

export const hasReviewContact = (text: string) => reviewContacts(text).length > 0;

export function stripReviewContacts(text: string, hits = reviewContacts(text)): string {
  let next = text;
  for (const { start, end } of [...hits].reverse()) next = next.slice(0, start) + next.slice(end);
  return next.replace(/\s{2,}/g, ' ').trim();
}

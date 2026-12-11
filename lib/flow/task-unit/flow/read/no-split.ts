// Rules v2 R9 (PASTE-RULES v1 5절, 12/11): '단계로 나눌 곳을 못 찾았어요'. After reading, a text is not split into steps when
//   1. it is one line of 120+ characters with no list marks in it ('one-line'), or
//   2. fewer than 2 lines carry a split mark (list mark, heading, a date word first, table row, chapter) and at least half
//      the filled lines are prose: 8+ words with a sentence ending, full stop or not ('prose'), or
//   3. it read as one step of 40+ characters with no date, repeat or time ('one-vague-step'; '내일 오후 3시 치과' stays a task).
// The screen then offers '문단마다 한 단계로' and copying NO_SPLIT_REQUEST + the text for an outside AI. The app sends nothing.

/** The request copied for an outside AI, word for word as PASTE-RULES v1 5절 has it; the pasted text goes after '---'. */
export const NO_SPLIT_REQUEST = [
  '아래 글을 할 일 계획으로 바꿔 주세요. 지켜 주세요.',
  '1. 첫 줄은 "● 계획 이름"으로 씁니다.',
  '2. 시험·출발·이사처럼 날짜를 세는 날이 있으면 둘째 줄에 "이정표: 시험 날"처럼 씁니다. 시작한 날부터 세는 계획이면 "이정표: 시작 날". 요리·준비물처럼 날짜가 없는 목록이면 이정표 줄을 쓰지 않습니다.',
  '3. 큰 덩어리가 있으면 "묶음: 이름" 줄로 나눕니다.',
  '4. 할 일은 한 줄에 하나씩, 언제인지를 앞에 씁니다. 이 모양만 씁니다: "D-14 항공권 예약", "D-day 시험 보기", "시작 날 당일 스쿼트 15개", "시작 날 7일 뒤 스쿼트 20개", "매주 월 수 금 달리기 30분", "매일 단어 30개". "~로부터", "~후에" 같은 다른 모양은 쓰지 않습니다.',
  '5. 할 일 아래에 체크할 작은 일이 있으면 바로 아래 줄에 "> - 작은 일"로 씁니다. 그 밖에는 "-", "1.", "#", "**" 같은 표시를 쓰지 않습니다.',
  '6. 실제로 할 행동만 뽑습니다. 감상·후기·인사말은 빼고, 글에 없는 내용은 더하지 않습니다. 문장을 그대로 옮기지 말고 짧은 할 일 제목으로 씁니다. 언제인지 알 수 없는 할 일은 날짜 없이 씁니다.',
  '7. 바뀐 계획만 보내 주세요. 설명이나 코드 블록은 빼 주세요.',
  '---',
].join('\n');

/** What goes to the clipboard: the request, then the pasted text as it was. */
export function noSplitRequestText(pasted: string): string {
  return `${NO_SPLIT_REQUEST}\n${String(pasted ?? '').trim()}`;
}

const LIST_MARK_RE = /^\s*(?:[-–—•*·▪◦‣]\s+|[☐☑✅✔□■◆◇]|\[\s*[xX✓✔ ]?\s*\]|\d{1,3}[.)](?!\d)|\(\d{1,3}\)|[①-⑳]|●|#{1,6}\s)/u;
const LIST_MARK_INSIDE_RE = /(?:^|\s)(?:[-•*▪]\s+\S|\d{1,2}[.)]\s+\S|[①-⑳])/u;
const DATE_FIRST_RE = /^\s*(?:D\s*[-+]\s*\d|D-?day|\d{1,4}\s*[./]\s*\d{1,2}|\d{1,2}\s*월|\d+\s*(?:주|일)\s*차|week\s*\d|day\s*\d|[월화수목금토일]요일|매일|매주|매달|매월|이정표\s*[:：]|묶음\s*[:：])/i;
// ('다' ends a sentence only before a mark or at the end: '인터넷보다 싼' is not one, F 12/12)
const ENDING_RE = /(?:했|였|는데|지만|거든|네요|어요|아요|습니다|함|음)(?=[\s.,!?~…'")\]]|$)|다(?=[.,!?~…'")\]]|\s*$)/;

export type NoSplitLine = { raw: string; marked: boolean };

/** `lines`: the text's filled lines, each with whether the reader found a split mark on it (heading, table row, chapter). */
/** `steps`: `dated` = a day, 마감 or time read; `calendar` = a calendar day or a repeat (not one from '내일'). */
export function noSplitOf(lines: readonly NoSplitLine[], steps: readonly { text: string; dated: boolean; calendar?: boolean }[]):
  'one-line' | 'prose' | 'one-vague-step' | null {
  const filled = lines.filter(l => l.raw.trim());
  if (!filled.length) return null;
  if (filled.length === 1 && filled[0].raw.trim().length >= 120 && !LIST_MARK_INSIDE_RE.test(filled[0].raw)) return 'one-line';
  const marks = filled.filter(l => l.marked || LIST_MARK_RE.test(l.raw) || DATE_FIRST_RE.test(l.raw)).length;
  const prose = filled.filter(l => l.raw.trim().split(/\s+/).length >= 8 && ENDING_RE.test(l.raw)).length;
  // (a text with a calendar day or a repeat read on some step was split by it: not prose, F 12/12 '12/20 … 받아 오기'; a
  // '두 달 전에 계약을 마쳤습니다' in a story still is)
  if (marks < 2 && prose * 2 >= filled.length && !steps.some(s => s.calendar)) return 'prose';
  if (steps.length === 1 && !steps[0].dated && steps[0].text.length >= 40) return 'one-vague-step';
  return null;
}

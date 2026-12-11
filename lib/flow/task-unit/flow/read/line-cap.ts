// 붙여 넣은 글의 줄 수 상한 (12/12). 15만 줄은 켬·끔 모두 약 110초 걸렸다. readPlanText의 켜짐 경로와 붙여 넣기 입구가
// 앞 READ_LINE_CAP줄만 읽고, 화면은 cutNotice로 알린다. 꺼짐 경로(readPlanText 자체)는 그대로 둔다: 꺼짐 지문 79.

/** 이보다 긴 글은 앞부분만 읽는다. */
export const READ_LINE_CAP = 2000;

/** 상한을 넘어 앞 `read`줄만 읽었다 (글 전체는 `total`줄). */
export type ReadCut = { read: number; total: number };

/** The text's first `cap` lines, and how much was left out (null when it fits). Lines split as readPlanText splits them. */
export function capPastedText(text: string, cap: number = READ_LINE_CAP): { text: string; cut: ReadCut | null } {
  const s = String(text ?? '');
  // count without splitting a huge text into an array first
  let n = 0, at = -1;
  for (let i = s.indexOf('\n'); i !== -1; i = s.indexOf('\n', i + 1)) {
    n++;
    if (n === cap) at = i;
  }
  const total = n + 1;
  if (total <= cap) return { text: s, cut: null };
  const head = s.slice(0, at);
  return { text: head.endsWith('\r') ? head.slice(0, -1) : head, cut: { read: cap, total } };
}

const comma = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** '글이 길어 앞 2,000줄만 읽었어요.' */
export function cutNotice(cut: ReadCut): string {
  return `글이 길어 앞 ${comma(cut.read)}줄만 읽었어요.`;
}

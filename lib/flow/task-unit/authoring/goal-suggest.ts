/**
 * 기록 종류 v3 "목표로 · 8잔" 제안 (오늘 화면에서 방금 쓴 줄에 한 번만, 개발-B가 붙임). 글만으로 목표를 붙이지는 않고,
 * 사람이 칩을 눌러야 목표가 된다. 작성: Gemini Neon(agy, 11/24, 시험 80개), 리뷰: Claude(총괄·개발-C).
 * 개발-C가 더한 것: 순서 번호로 쓰인 "번·층"(2번 버스, 1번 출구, 3층 회의실)은 뒤에 동사 없이 명사가 이어지면 제안하지
 * 않는다; 목표 상한(model/goal GOAL_TARGET_MAX)을 넘는 숫자는 건너뛴다. 반환값의 {target, unit}이 TuGoal이고,
 * start/end는 제목 안의 위치(UTF-16)다.
 */
export type GoalSuggestion = {
  target: number;
  unit: string;
  start: number;
  end: number;
};

const UNIT_CANONICAL: Record<string, string> = {
  페이지: '페이지',
  시간: '시간',
  킬로: '킬로',
  문제: '문제',
  문장: '문장',
  단어: '단어',
  회독: '회독',
  세트: '세트',
  바퀴: '바퀴',
  걸음: '걸음',
  리터: '리터',
  km: 'km',
  ml: 'ml',
  잔: '잔',
  번: '번',
  회: '회',
  개: '개',
  분: '분',
  쪽: '쪽',
  장: '장',
  층: '층',
  l: 'L',
};

/** model/goal GOAL_TARGET_MAX: a larger number is not a goal FlowMe keeps. */
const TARGET_MAX = 1_000_000;

const UNIT_PATTERN =
  '페이지|시간|킬로|문제|문장|단어|회독|세트|바퀴|걸음|리터|km|ml|잔|번|회|개|분|쪽|장|층|l';

const CANDIDATE_RE = new RegExp(
  `(\\d+(?:,\\d+)*(?:\\.\\d+)*)([ \\t]*)(${UNIT_PATTERN})`,
  'gi',
);

const VALID_NUMBER_RE =
  /^(?:(?:[1-9]\d{0,2}(?:,\d{3})+)|(?:[1-9]\d*)|0)(?:\.\d+)?$/;

const ALREADY_GOAL_RE = /목표[ \t]*:/;

const SHOPPING_RE =
  /(?:사[ \t]*오기|구매|주문|장보기|배송)|(?:^|[\s,.;:!?(\[{·~/-])사기(?=$|[\s,.;:!?)\]}·~/-]|(?:를|는|도|만|부터|까지))/;

const REPETITION_PREFIX_RE =
  /(?:^|[\s,.;:!?(\[{·~/-])(?:매주|주|하루|매일|매월|월|1일|1주|일)[ \t]*$/;

const RANGE_PREFIX_RE = /\d[ \t]*[~\-–—][ \t]*$/;

const FORBIDDEN_SUFFIX_RE =
  /^[ \t]*(?:(?:안에|이내|째|씩|마다|간격)|(?:전|후|뒤)(?=$|[\s,.;:!?)\]}>·~/-]|(?:에|까지|부터|으로|로|만|도|은|는|의|쯤|경)))/;

const RATE_SUFFIX_RE =
  /^\/(?:h|hr|시간|분|초|주|월)(?=$|[^가-힣a-zA-Z0-9])/i;

const ATTACHED_PARTICLE_RE =
  /^(?:까지|이상|이하|정도|을|를|은|는|만|도)(?=$|[\s,.;:!?)\]}>·~/-])/;

const TIME_ATTACHED_PARTICLE_RE =
  /^(?:간|까지|이상|이하|정도|을|를|은|는|만|도)(?=$|[\s,.;:!?)\]}>·~/-])/;

function hasValidBeforeBoundary(before: string, unit: string): boolean {
  if (before.length === 0) return true;

  if (/[a-zA-Z0-9.:/_]$/.test(before)) return false;
  if (RANGE_PREFIX_RE.test(before)) return false;
  if (/(?:^|\s)-$/.test(before)) return false;

  if (unit === '분' && /\d[ \t]*(?:시|시간)[ \t]*$/.test(before)) {
    return false;
  }

  if ((unit === '회' || unit === '번') && REPETITION_PREFIX_RE.test(before)) {
    return false;
  }

  if (unit === '층' && /지하[ \t]*$/.test(before)) {
    return false;
  }

  return true;
}

// A word that does something ("오르기", "반복하기", "하자", "탄다"): after 번·층 it reads as a count, not a number in a row.
const VERB_WORD_RE = /^[ \t]+[가-힣]*(?:기|다|자)(?=$|[^가-힣])|^[ \t]+(?:하|해|했|합|할|함)/;
const NEXT_WORD_RE = /^[ \t]+[가-힣]/;

function hasValidAfterBoundary(after: string, unit: string): boolean {
  if (FORBIDDEN_SUFFIX_RE.test(after)) return false;
  // 번·층 as an ordinal (2번 버스 타기, 1번 출구에서 만나기, 3층 회의실 예약): a noun follows with no verb or particle.
  if ((unit === '번' || unit === '층') && NEXT_WORD_RE.test(after) && !VERB_WORD_RE.test(after)) return false;
  if (RATE_SUFFIX_RE.test(after)) return false;
  if (
    (unit === '회' || unit === '번') &&
    /^\/일(?=$|[^가-힣a-zA-Z0-9])/.test(after)
  ) {
    return false;
  }

  if (
    unit === '시간' &&
    /^[ \t]*\d+[ \t]*분(?=$|[^가-힣a-zA-Z0-9])/.test(after)
  ) {
    return false;
  }

  if (after.length === 0) return true;

  const first = after[0];
  if (/[a-zA-Z0-9]/.test(first)) return false;

  if (/[가-힣]/.test(first)) {
    if (unit === '분' || unit === '시간') {
      return TIME_ATTACHED_PARTICLE_RE.test(after);
    }
    return ATTACHED_PARTICLE_RE.test(after);
  }

  return true;
}

export function suggestGoal(title: string): GoalSuggestion | null {
  if (!title || title.trim().length === 0) return null;
  if (ALREADY_GOAL_RE.test(title)) return null;
  if (SHOPPING_RE.test(title)) return null;

  let lastValid: GoalSuggestion | null = null;
  CANDIDATE_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = CANDIDATE_RE.exec(title)) !== null) {
    const [fullMatch, rawNumber, , rawUnit] = match;
    if (!VALID_NUMBER_RE.test(rawNumber)) continue;

    const target = Number(rawNumber.replace(/,/g, ''));
    if (!Number.isFinite(target) || target <= 0 || target > TARGET_MAX) continue;

    const unit = UNIT_CANONICAL[rawUnit.toLowerCase()];
    if (!unit) continue;

    const start = match.index;
    const end = start + fullMatch.length;
    const before = title.slice(0, start);
    const after = title.slice(end);

    if (!hasValidBeforeBoundary(before, unit)) continue;
    if (!hasValidAfterBoundary(after, unit)) continue;

    lastValid = { target, unit, start, end };
  }

  return lastValid;
}

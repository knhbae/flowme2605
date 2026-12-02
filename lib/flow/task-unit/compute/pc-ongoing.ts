// PC(넓은 화면) 날짜 머리 아래 '하는 중' 접힘/펼침 칸 순수 규칙 (5회차).
// 결정: planning/20261117-talk/style-mockup/GEMINI-REVIEW-PC-ONGOING-POSITION-20261202.md

export const PC_ONGOING_OPEN_KEY = 'flowme.v4.pcOngoingOpen';
/** 왼쪽 열 폭(px)이 이 값 미만이면 좁은 한 줄 요약('하는 중 N · 첫째 외 M')을 쓴다. */
export const PC_ONGOING_NARROW_PX = 500;
/** 펼쳤을 때 기본으로 보이는 '하는 중' 최대 줄 수(오늘 목록이 밀리지 않게). */
export const PC_ONGOING_EXPANDED_LIMIT = 3;

export type PcOngoingSummary = {
  count: number;
  label: string;
  preview: string;
  extra: string | null;
  /** 전체 한 줄 문구(오른쪽 '›' 제외). */
  text: string;
};

type GetStore = Pick<Storage, 'getItem'> | undefined;
type SetStore = Pick<Storage, 'setItem'> | undefined;

/** 기기별 접힘/펼침 기억을 읽는다. 값이 없거나 저장소가 막혀 있으면 접힘(false). */
export function readPcOngoingOpen(storage?: GetStore): boolean {
  try {
    return storage?.getItem(PC_ONGOING_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

/** 기기별 접힘/펼침 상태를 저장한다. 저장소가 막혀 있으면 조용히 무시한다. */
export function writePcOngoingOpen(storage: SetStore, open: boolean): void {
  try {
    storage?.setItem(PC_ONGOING_OPEN_KEY, open ? '1' : '0');
  } catch {
    /* storage blocked */
  }
}

/** 왼쪽 열 폭이 좁은 PC(400px대) 기준 미만인지 판정한다. 측정 전(null/0)은 기본 폭(false). */
export function isPcOngoingNarrow(widthPx: number | null | undefined): boolean {
  return typeof widthPx === 'number' && Number.isFinite(widthPx) && widthPx > 0 && widthPx < PC_ONGOING_NARROW_PX;
}

/**
 * PC 날짜 머리 아래 접힌 한 줄 요약 문구를 만든다.
 * - 0개면 null(칸 숨김).
 * - 일반 폭: '하는 중 3 · 이사 준비 · 자격증 공부' (제목 최대 2개).
 * - 좁은 폭(< 500px): '하는 중 3 · 이사 준비 외 2' (1개일 땐 '하는 중 1 · 이사 준비').
 */
export function formatPcOngoingSummary(
  titles: readonly string[],
  options: { totalCount?: number; narrow?: boolean; widthPx?: number | null } = {},
): PcOngoingSummary | null {
  const count = options.totalCount ?? titles.length;
  if (count <= 0) return null;
  const narrow = options.narrow ?? isPcOngoingNarrow(options.widthPx);
  const clean = titles.map(t => t.trim() || '제목 없음');
  const label = `하는 중 ${count}`;
  if (clean.length === 0) {
    return { count, label, preview: '', extra: null, text: label };
  }
  if (narrow) {
    const first = clean[0];
    const rest = count - 1;
    const extra = rest > 0 ? `외 ${rest}` : null;
    const text = extra ? `${label} · ${first} ${extra}` : `${label} · ${first}`;
    return { count, label, preview: first, extra, text };
  }
  const preview = clean.slice(0, 2).join(' · ');
  return { count, label, preview, extra: null, text: `${label} · ${preview}` };
}

/** 펼쳤을 때 최대 줄 수를 넘는 '하는 중'이 있으면 '하는 중 N개 모두 보기 ›' 문구를 돌려준다. */
export function pcOngoingMoreLabel(activeCount: number, limit = PC_ONGOING_EXPANDED_LIMIT): string | null {
  if (activeCount <= limit) return null;
  return `하는 중 ${activeCount}개 모두 보기 ›`;
}

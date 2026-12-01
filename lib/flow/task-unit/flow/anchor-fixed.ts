// Flow 흐름 v1 (12/1 사용자 답 1): a Flow whose anchor is a day that cannot move (a birthday) is never pushed as a whole.
// Its late steps keep their own day with a '밀림' mark and are fixed one by one like any task; '전체 미루기' shows only on
// Flows whose anchor can move (이사 날, 대회 날, 시작하는 날). There is no field for this yet (묶음 5), so the anchor's
// name decides. Every word lives here, in one place.

/**
 * Words that make an anchor fixed.
 * - `anywhere`: found anywhere in the name once spaces are taken out (아기 생일, 출생신고 기준일, 태어난 날).
 * - `whole`: must be a whole word of the name (아기 돌, 첫돌, 돌잔치 날), so 돌봄 시작일 or 돌아오는 날 stay movable.
 */
export const FIXED_ANCHOR_WORDS = {
  anywhere: ['생일', '출생', '태어난날'],
  whole: ['돌', '첫돌', '돌날', '돌잔치'],
} as const;

/** true when the anchor named `name` cannot move (생일 · 출생 · 태어난 날 · 돌). */
export function anchorIsFixed(name: string | null | undefined): boolean {
  if (!name) return false;
  const compact = name.replace(/\s+/g, '');
  if (FIXED_ANCHOR_WORDS.anywhere.some((word) => compact.includes(word))) return true;
  const words = name.split(/[\s·,./()\-~:;'"’‘“”!?]+/).filter(Boolean);
  return words.some((word) => (FIXED_ANCHOR_WORDS.whole as readonly string[]).includes(word));
}

/** The anchor's name written in a Flow's plan text ("기준 날: 아기 생일" → "아기 생일"); null when the text names none. */
export function planAnchorName(planText: string | null | undefined): string | null {
  if (!planText) return null;
  const m = /^\s*기준\s*날\s*[:：]\s*(.+?)\s*$/m.exec(planText.replace(/\r\n?/g, '\n'));
  return m && m[1] ? m[1] : null;
}

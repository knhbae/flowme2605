export const TU_TITLE_LIMIT = 2_000;
export const TU_MEMO_LIMIT = 20_000;
export const TU_REQUEST_MAX_BYTES = 1_000_000;
export const TU_BATCH_TARGET_BYTES = 600_000;

export function clipTuText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let units = 0;
  let points = 0;
  for (const character of text) {
    if (points === limit) return text.slice(0, units);
    units += character.length;
    points++;
  }
  return text;
}

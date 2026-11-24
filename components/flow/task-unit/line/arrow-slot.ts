import type { KeyboardEvent } from 'react';

/**
 * 줄 쓰기 v2.1 (live feedback 11/24 19:2x): ↑·↓ move between the lines a screen shows. The move itself (line-arrows.ts)
 * loads with LineV21, for preview accounts only; until then, and for other accounts, the keys keep the browser's move.
 */
export const lineArrows: { move?: (el: HTMLTextAreaElement, up: boolean) => boolean } = {};

/** ↑ or ↓ alone (no Shift·Alt·Ctrl·Meta) on a line's first or last row moves to the line above or below; true when it did. */
export function arrowAcross(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
  const up = event.key === 'ArrowUp';
  if ((!up && event.key !== 'ArrowDown') || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
  return !!lineArrows.move?.(event.currentTarget, up);
}

'use client';
// 시간표 v5: while the 끝낸 일 바 (FinishBar) or the 되돌리기 notice is up, the timetable gets that much room at its bottom so the
// last block can scroll above it. The bars are found by their data attributes; nothing else is watched.
import { useEffect, useState } from 'react';
import { bottomSpace } from './timetable-v5';

const BARS = '[data-v4-finish-bar], [data-v4-snack]';

export function useBottomBarSpace(): number {
  const [space, setSpace] = useState(0);
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    let sized: ResizeObserver | null = null, seen: readonly Element[] = [];
    const measure = () => {
      const bars = [...document.querySelectorAll<HTMLElement>(BARS)].filter(el => el.getClientRects().length > 0);
      if (bars.length !== seen.length || bars.some((el, i) => el !== seen[i])) {
        sized?.disconnect();
        seen = bars;
        if (bars.length && typeof ResizeObserver !== 'undefined') { sized = new ResizeObserver(measure); bars.forEach(el => sized!.observe(el)); }
      }
      setSpace(bottomSpace(bars.map(el => el.offsetHeight)));
    };
    const added = new MutationObserver(measure);
    added.observe(document.body, { childList: true, subtree: true });
    measure();
    return () => { added.disconnect(); sized?.disconnect(); };
  }, []);
  return space;
}

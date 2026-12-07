'use client';
// Opened from the morning summary (/alpha?from=morning): the due-today rows and the 밀린 일 badge get a soft tint for about
// 2.8 s, then it fades. No popup. The "from" key is removed from the address so a reload does not repeat it.
// 시각 알림 r4 (G-02): the first load only reads the address (here, at once, as before); the tint itself is lazy
// (alarm-arrival.ts morningGlow, wired with the other push arrivals in v4-parts).
import { useEffect, useRef } from 'react';

/** True once per page load when the address says the morning summary opened it. */
export function takeMorningArrival(loc: Pick<Location, 'href'> = location, hist: Pick<History, 'replaceState' | 'state'> = history): boolean {
  const url = new URL(loc.href);
  if (url.searchParams.get('from') !== 'morning') return false;
  url.searchParams.delete('from');
  try { hist.replaceState(hist.state, '', url.pathname + url.search + url.hash); } catch { /* the tint still runs */ }
  return true;
}
/** Read once when ready; the lazy alarm kit takes it (sets it back to false) and runs the tint. */
export function useMorningArrival(ready: boolean) {
  const came = useRef(false), done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    came.current = takeMorningArrival();
  }, [ready]);
  return came;
}

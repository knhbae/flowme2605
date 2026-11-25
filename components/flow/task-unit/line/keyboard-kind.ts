// 줄 쓰기 v2.1 (11/24 19:3x feedback, tablet + hardware keyboard): whether the line is being written with a physical
// keyboard. Then no on-screen keyboard comes up, the board sits under the line as one small row with its keys shown, and
// it does not cover the list. With an on-screen keyboard (a phone) the board stays where it was. Preview accounts only
// (loaded with LineV21).
import { useEffect, useState } from 'react';

/** A stored choice wins: 'screen' keeps the on-screen keyboard's board, 'physical' the row under the line (also for tests). */
export const KEYBOARD_KIND_KEY = 'flowme-keyboard/1';
/** How much the visual viewport must shrink to count as an on-screen keyboard (a phone's is 250px or more). */
const SHRINK = 150;
let remembered: boolean | null = null;

function stored(): boolean | null {
  try { const v = localStorage.getItem(KEYBOARD_KIND_KEY); return v === 'physical' ? true : v === 'screen' ? false : null; } catch { return null; }
}
/** An on-screen keyboard is up: the visual viewport is clearly shorter than the window. */
export function screenKeyboardUp(win: Pick<Window, 'innerHeight'> & { visualViewport?: { height: number } | null } = window): boolean {
  const v = win.visualViewport;
  return !!v && win.innerHeight - v.height > SHRINK;
}
/** A computer: a fine pointer and no touch, so there is no on-screen keyboard to wait for. */
function desktop(): boolean {
  try { return matchMedia('(hover: hover) and (pointer: fine)').matches && !('ontouchstart' in window) && (navigator.maxTouchPoints ?? 0) === 0; } catch { return false; }
}
/**
 * Decides once the line is focused: a stored choice; else a computer; else, a moment after focus (the on-screen keyboard
 * takes ~300 ms to come up), whether the viewport shrank. A key with a hardware code while nothing shrank (a keyboard
 * plugged in later) also counts. The last answer is kept, so the next line starts in the same mode.
 */
export function usePhysicalKeyboard(active: boolean): boolean {
  const [physical, setPhysical] = useState(() => stored() ?? remembered ?? desktop());
  useEffect(() => {
    if (!active) return;
    const fixed = stored();
    if (fixed !== null) { setPhysical(fixed); return; }
    const decide = () => { remembered = !screenKeyboardUp(); setPhysical(remembered); };
    const timer = setTimeout(decide, 450);
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', decide);
    const key = (e: KeyboardEvent) => { if (e.code && !e.isComposing && !screenKeyboardUp()) { remembered = true; setPhysical(true); } };
    window.addEventListener('keydown', key, true);
    return () => { clearTimeout(timer); viewport?.removeEventListener('resize', decide); window.removeEventListener('keydown', key, true); };
  }, [active]);
  return physical;
}
/** Mac shows ⌘ for the shortcuts (both Ctrl and ⌘ work everywhere). */
export const isMac = () => { try { return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent); } catch { return false; } };

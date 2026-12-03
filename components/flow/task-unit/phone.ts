// 폰 판정 하나 (below 700px) and the keyboard inset, shared by today/sheet-focus and today/reveal. Keep this and
// sheet-focus small: the public Flow page shares them with the today page (webpack splits the shared set past 20 kB).
export const PHONE_QUERY = '(max-width: 699px)';

export const phoneScreen = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;

/** How much of the layout an on-screen keyboard covers (Android Chrome shrinks only the visual viewport); 0: none. */
export function keyboardInset(vv: { offsetTop: number; height: number } | null | undefined, layoutHeight: number): number {
  return vv ? Math.max(0, Math.round(layoutHeight - (vv.offsetTop + vv.height))) : 0;
}

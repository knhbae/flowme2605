// 폰 판정 하나: below 700px, the line the menus' wide layout, the 12/2 phone calendar and the 12/3 sheet focus rule
// (today/sheet-focus) share.
export const PHONE_QUERY = '(max-width: 699px)';

export const phoneScreen = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;

/** How much of the layout an on-screen keyboard covers (Android Chrome shrinks only the visual viewport); 0: none. Here
 *  rather than in today/reveal so a sheet (today/sheet-focus) does not pull the line-reveal code into other pages. */
export function keyboardInset(vv: { offsetTop: number; height: number } | null | undefined, layoutHeight: number): number {
  return vv ? Math.max(0, Math.round(layoutHeight - (vv.offsetTop + vv.height))) : 0;
}

// 폰 판정 하나: below 700px, the line the menus' wide layout, the 12/2 phone calendar and the 12/3 sheet focus rule
// (today/sheet-focus) share.
export const PHONE_QUERY = '(max-width: 699px)';

export const phoneScreen = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;

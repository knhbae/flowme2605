/**
 * 바깥 연결 1단계 (Gemini 비평 12/10, 총괄 채택): in-app browsers (KakaoTalk, YouTube/Google app, Instagram, NAVER and
 * the like) often do nothing with an .ics file. The public page opens its "다른 브라우저로 열기" help from the start in
 * them. Read from the User-Agent string only; nothing is stored or sent.
 */
export type InAppBrowser = 'kakaotalk' | 'naver' | 'instagram' | 'facebook' | 'line' | 'youtube' | 'google' | 'daum' | 'webview';

const RULES: readonly [InAppBrowser, RegExp][] = [
  ['kakaotalk', /KAKAOTALK/i],
  ['naver', /NAVER\(inapp|\bNAVER\b/],
  ['instagram', /\bInstagram\b/i],
  ['facebook', /\bFBAN\/|\bFBAV\/|\bFB_IAB\//],
  ['line', /\bLine\/\d/],
  ['daum', /\bDaumApps\b/i],
  ['youtube', /com\.google\.ios\.youtube|\bYouTube\b/i],
  // iOS Google app (GSA/<version>); on Android the Google and YouTube apps show as a WebView ('; wv)').
  ['google', /\bGSA\/\d/],
  ['webview', /;\s*wv\)/],
];

/** The in-app browser a User-Agent names, or null for an ordinary browser (Chrome, Safari, Samsung Internet, …). */
export function inAppBrowser(userAgent: string | null | undefined): InAppBrowser | null {
  if (!userAgent) return null;
  for (const [name, rule] of RULES) if (rule.test(userAgent)) return name;
  return null;
}

/** How to leave the in-app browser, in the words of that app's menu where we know them. */
export function openElsewhereHint(app: InAppBrowser | null): string {
  if (app === 'kakaotalk') return '오른쪽 위 ⋯ → 다른 브라우저로 열기를 누른 뒤, 다시 [내 캘린더에 넣기]를 눌러 주세요. 넣은 날짜는 주소에 함께 남아요.';
  return '메뉴(⋯ 또는 ⋮)에서 \'브라우저로 열기\'를 누르거나, 아래 [주소 복사]로 주소를 복사해 Chrome·Safari에 붙여 넣어 주세요. 넣은 날짜도 주소에 함께 남아요.';
}

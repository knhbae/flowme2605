import { parseSharePayload, SHARE_STASH_KEY, stashShare, type ShareFormInput } from './share-payload';

/**
 * 공유 입구 서버 폴백 (docs/share-target/README.md 순서 2): a share that arrives before the service worker controls the
 * page (the first share after installing) reaches the server once. The answer is a tiny page that puts the tidied share
 * in this tab's sessionStorage (takeShare reads it once, 10 minutes) and moves to /alpha?from=share. Nothing is stored or
 * logged on the server; the page is no-store. A form that cannot be read goes to /alpha?from=share&s= ("공유를 받지 못했어요").
 */
export const SHARE_ARRIVAL = '/alpha?from=share';
export const SHARE_FAILED = '/alpha?from=share&s=';

/** The value takeShare reads, written by stashShare itself so the two never drift apart. */
export function shareStashValue(form: ShareFormInput | null, now: number = Date.now()): string | null {
  if (!form) return null;
  let value: string | null = null;
  stashShare(parseSharePayload(form), { getItem: () => null, removeItem: () => {}, setItem: (_k, v) => { value = v; } }, now);
  return value;
}

/** A JSON string literal that is safe inside a <script> element. */
const scriptString = (s: string) => JSON.stringify(s).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
  .replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export function shareFallbackPage(stash: string | null): string {
  const script = stash === null
    ? `location.replace(${scriptString(SHARE_FAILED)});`
    : `try{sessionStorage.setItem(${scriptString(SHARE_STASH_KEY)},${scriptString(stash)});location.replace(${scriptString(SHARE_ARRIVAL)});}`
      + `catch(e){location.replace(${scriptString(SHARE_FAILED)});}`;
  return '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="robots" content="noindex">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1"><title>FlowMe</title></head>'
    + `<body><script>${script}</script><noscript>FlowMe는 자바스크립트가 켜져 있어야 공유를 받을 수 있어요.</noscript></body></html>`;
}

export const SHARE_FALLBACK_HEADERS: Record<string, string> = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'Referrer-Policy': 'no-referrer',
};

/** Reads the posted form without throwing; text fields only (files are never asked for). */
export async function readShareForm(request: Request): Promise<ShareFormInput | null> {
  try {
    const fd = await request.formData();
    const get = (k: string) => { const v = fd.get(k); return typeof v === 'string' ? v : ''; };
    return { title: get('title'), text: get('text'), url: get('url') };
  } catch {
    return null;
  }
}

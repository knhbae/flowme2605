type Route = { kind: 'rewrite'; pathname: string; migration?: true } |
  { kind: 'redirect'; pathname: string; status: 307 | 308; dropSearch?: true; search?: string };

const tuHomeKeys = new Set(['task', 'folderId', 'bench', 'legacyRead', 'migration', '_rsc']);
/** The morning summary notification opens /alpha?from=morning (step 1, 11/23). Any other "from" keeps the old route. */
const morningArrival = (key: string, values: string[]) => key === 'from' && values.length === 1 && values[0] === 'morning';
/** The old screen is closed (11/23): its addresses land on /alpha?old=closed, which shows the one-line notice once. */
export const OLD_CLOSED_SEARCH = '?old=closed';
const oldClosedArrival = (key: string, values: string[]) => key === 'old' && values.length === 1 && values[0] === 'closed';
/**
 * 시각 알림 1단계 (12/7): a tapped push opens one of exactly these addresses (public/alpha/sw.js checks the same shapes):
 * /alpha?from=morning (with the old home keys), /alpha?from=push-test, and
 * /alpha?from=timed&kind=task|repeat&id=…&day=YYYY-MM-DD&scope=<8 hex> (compute/alarm-plan.ts alarmUrl).
 */
export type AlarmArrival = { from: 'morning' } | { from: 'push-test' } |
  { from: 'timed'; kind: 'task' | 'repeat'; id: string; day: string; scope: string };
/** r2 (Codex P2-5): any id the store accepts (model/wire.ts id: 1-160 code points, no NUL or lone surrogate, not blank). */
export const alarmIdOk = (id: string) => !/[\0\uD800-\uDFFF]/u.test(id) && id.length <= 320 && [...id].length <= 160 && /\S/.test(id);
export function alarmArrival(params: URLSearchParams): AlarmArrival | null {
  const one = (k: string) => { const v = params.getAll(k); return v.length === 1 ? v[0] : null; };
  const from = one('from'), count = [...params.keys()].length;
  if (from === 'morning') return { from };
  if (from === 'push-test') return count === 1 ? { from } : null;
  if (from !== 'timed' || count !== 5) return null;
  const kind = one('kind'), id = one('id'), day = one('day'), scope = one('scope');
  if ((kind !== 'task' && kind !== 'repeat') || !id || !alarmIdOk(id) || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)
    || !scope || !/^[0-9a-f]{8}$/.test(scope)) return null;
  return { from, kind, id, day, scope };
}
/**
 * 공유 입구 (SHARE-ENTRY v1.1): the share list opens /alpha?from=share&s=<id> (public/alpha/sw.js kept it in IndexedDB),
 * /alpha?from=share&s= (it could not be kept) or /alpha?from=share (the server fallback put it in this tab). Nothing else.
 */
export function shareArrival(params: URLSearchParams): { id: string | null } | null {
  const keys = [...params.keys()];
  if (keys.some(k => k !== 'from' && k !== 's')) return null;
  const from = params.getAll('from'), s = params.getAll('s');
  if (from.length !== 1 || from[0] !== 'share' || s.length > 1) return null;
  if (!s.length) return { id: null };
  return /^[A-Za-z0-9-]{0,64}$/.test(s[0]) ? { id: s[0] } : null;
}
const archiveKeys = new Set(['view', 'doc', 'line']);
const authResponseKeys = new Set(['code', 'sb_flow_id', 'access_token', 'refresh_token', 'token_hash',
  'provider_token', 'provider_refresh_token', 'id_token', 'error', 'error_code', 'error_description']);

/** Owner approval 11/23 ("예전 화면은 닫아도 됨"): the server env FLOWME_ALPHA_OLD_SCREEN=closed closes /alpha/old. No data
 * is touched; removing the variable and restarting opens it again. Only meaningful while the new screen is on. */
export function oldScreenClosed(env: Record<string, string | undefined>): boolean {
  return env.FLOWME_ALPHA_TU === 'enabled' && env.FLOWME_ALPHA_OLD_SCREEN === 'closed';
}

/** A rewrite chooses the page bundle while keeping bookmarks and the installed app's address stable. */
export function alphaWorkspaceRoute(pathname: string, params: URLSearchParams, enabled: boolean, closed = false): Route | null {
  if ((pathname === '/alpha' || pathname === '/alpha/tu') && enabled &&
      [...params.keys()].some(key => authResponseKeys.has(key))) {
    // The SDK accepts codes only at its registered callback. Never forward a misplaced credential.
    return { kind: 'redirect', pathname: '/auth/callback', status: 307, dropSearch: true };
  }
  if (pathname === '/alpha/tu' || pathname.startsWith('/alpha/tu/')) {
    return { kind: 'redirect', pathname: '/alpha' + pathname.slice('/alpha/tu'.length), status: 308 };
  }
  const toClosedNotice: Route = { kind: 'redirect', pathname: '/alpha', status: 307, search: OLD_CLOSED_SEARCH };
  if (pathname === '/alpha/old') {
    if (enabled && closed) return toClosedNotice;
    return enabled ? { kind: 'rewrite', pathname: '/alpha' } : { kind: 'redirect', pathname: '/alpha', status: 307 };
  }
  if (!enabled) return null;
  if (pathname === '/alpha/migration') return { kind: 'rewrite', pathname: '/alpha/tu', migration: true };
  if (pathname === '/alpha/settings') return { kind: 'rewrite', pathname: '/alpha/tu' };
  if (pathname !== '/alpha') return null;
  const pushed = alarmArrival(params)?.from;
  if (pushed === 'timed' || pushed === 'push-test') return { kind: 'rewrite', pathname: '/alpha/tu' };
  if (shareArrival(params)) return { kind: 'rewrite', pathname: '/alpha/tu' };
  const migration = params.get('migration') === '1';
  const legacyQuery = [...params.keys()].some(key => !tuHomeKeys.has(key) && !morningArrival(key, params.getAll(key))
    && !(closed && oldClosedArrival(key, params.getAll(key))) && !(migration && archiveKeys.has(key)));
  if (legacyQuery) return closed ? toClosedNotice : { kind: 'redirect', pathname: '/alpha/old', status: 307 };
  return { kind: 'rewrite', pathname: '/alpha/tu' };
}

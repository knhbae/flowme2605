type Route = { kind: 'rewrite'; pathname: string; migration?: true } |
  { kind: 'redirect'; pathname: string; status: 307 | 308; dropSearch?: true; search?: string };

const tuHomeKeys = new Set(['task', 'folderId', 'bench', 'legacyRead', 'migration', '_rsc']);
/** The morning summary notification opens /alpha?from=morning (step 1, 11/23). Any other "from" keeps the old route. */
const morningArrival = (key: string, values: string[]) => key === 'from' && values.length === 1 && values[0] === 'morning';
/** The old screen is closed (11/23): its addresses land on /alpha?old=closed, which shows the one-line notice once. */
export const OLD_CLOSED_SEARCH = '?old=closed';
const oldClosedArrival = (key: string, values: string[]) => key === 'old' && values.length === 1 && values[0] === 'closed';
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
  const migration = params.get('migration') === '1';
  const legacyQuery = [...params.keys()].some(key => !tuHomeKeys.has(key) && !morningArrival(key, params.getAll(key))
    && !(closed && oldClosedArrival(key, params.getAll(key))) && !(migration && archiveKeys.has(key)));
  if (legacyQuery) return closed ? toClosedNotice : { kind: 'redirect', pathname: '/alpha/old', status: 307 };
  return { kind: 'rewrite', pathname: '/alpha/tu' };
}

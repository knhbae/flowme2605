type Route = { kind: 'rewrite'; pathname: string; migration?: true } |
  { kind: 'redirect'; pathname: string; status: 307 | 308; dropSearch?: true };

const tuHomeKeys = new Set(['task', 'folderId', 'bench', 'legacyRead', 'migration', '_rsc']);
/** The morning summary notification opens /alpha?from=morning (step 1, 11/23). Any other "from" keeps the old route. */
const morningArrival = (key: string, values: string[]) => key === 'from' && values.length === 1 && values[0] === 'morning';
const archiveKeys = new Set(['view', 'doc', 'line']);
const authResponseKeys = new Set(['code', 'sb_flow_id', 'access_token', 'refresh_token', 'token_hash',
  'provider_token', 'provider_refresh_token', 'id_token', 'error', 'error_code', 'error_description']);

/** A rewrite chooses the page bundle while keeping bookmarks and the installed app's address stable. */
export function alphaWorkspaceRoute(pathname: string, params: URLSearchParams, enabled: boolean): Route | null {
  if ((pathname === '/alpha' || pathname === '/alpha/tu') && enabled &&
      [...params.keys()].some(key => authResponseKeys.has(key))) {
    // The SDK accepts codes only at its registered callback. Never forward a misplaced credential.
    return { kind: 'redirect', pathname: '/auth/callback', status: 307, dropSearch: true };
  }
  if (pathname === '/alpha/tu' || pathname.startsWith('/alpha/tu/')) {
    return { kind: 'redirect', pathname: '/alpha' + pathname.slice('/alpha/tu'.length), status: 308 };
  }
  if (pathname === '/alpha/old') {
    return enabled ? { kind: 'rewrite', pathname: '/alpha' } : { kind: 'redirect', pathname: '/alpha', status: 307 };
  }
  if (!enabled) return null;
  if (pathname === '/alpha/migration') return { kind: 'rewrite', pathname: '/alpha/tu', migration: true };
  if (pathname === '/alpha/settings') return { kind: 'rewrite', pathname: '/alpha/tu' };
  if (pathname !== '/alpha') return null;
  const migration = params.get('migration') === '1';
  const legacyQuery = [...params.keys()].some(key => !tuHomeKeys.has(key) && !morningArrival(key, params.getAll(key)) && !(migration && archiveKeys.has(key)));
  return legacyQuery ? { kind: 'redirect', pathname: '/alpha/old', status: 307 } : { kind: 'rewrite', pathname: '/alpha/tu' };
}

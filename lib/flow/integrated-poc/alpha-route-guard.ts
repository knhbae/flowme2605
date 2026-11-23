/** Which paths the public Alpha host serves. The tunnel forwards every path to this app,
 * so legacy and lab routes stay closed here; only the Alpha app and its assets are open.
 * `/my` alone stays open: 나 › 자료 links to the old local PoC there (UX B1·B3; the sign-in screen did), whose data
 * lives only in the browser. Nothing under `/my/` and no other legacy page is opened. */
import { approvedPublicRoute, publicFlowId } from '../../../components/flow/task-unit/flow-public/route';

export type AlphaRouteDecision = 'allow' | 'home' | 'block';

const ALPHA_EXACT = new Set(['/alpha', '/my', '/icon.svg', '/favicon.ico']);
const ALPHA_PREFIXES = ['/alpha/', '/auth/', '/api/alpha/', '/_next/static/'] as const;

export function alphaRouteDecision(pathname: string, env: Record<string, string | undefined> = {}): AlphaRouteDecision {
  // Alpha paths never carry encoded dots, slashes or backslashes, or dot segments; refuse them before the prefix match.
  if (/%(2e|2f|5c)|\\/i.test(pathname) || /(^|\/)\.\.?(\/|$)/.test(pathname)) return 'block';
  if (pathname === '/') return 'home';
  // Public Flow links (owner approval 11/23): exactly /f/<flow UUIDv4>, and only while the approved public read is on
  // (the same condition the /f page and its reader use). Every legacy /f/<slug> page stays closed.
  if (pathname.startsWith('/f/') && approvedPublicRoute(env) && publicFlowId.test(pathname.slice(3))) return 'allow';
  return ALPHA_EXACT.has(pathname) || ALPHA_PREFIXES.some(prefix => pathname.startsWith(prefix)) ? 'allow' : 'block';
}

/** Where `/` sends the browser. Next builds request URLs from its own listen address (127.0.0.1:3105
 * behind the tunnel), so the public origin comes from the forwarded Host and protocol instead.
 * Returns null for a missing or malformed Host. */
export function alphaHomeLocation(host: string | null, forwardedProto: string | null, listenProtocol: string): string | null {
  if (!host || !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return null;
  const protocol = forwardedProto === 'https' ? 'https' : listenProtocol === 'https:' ? 'https' : 'http';
  return `${protocol}://${host}/alpha`;
}

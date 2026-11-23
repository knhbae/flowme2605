import { NextResponse, type NextRequest } from 'next/server';
import { alphaHomeLocation, alphaRouteDecision } from '@/lib/flow/integrated-poc/alpha-route-guard';
import { alphaWorkspaceRoute, oldScreenClosed } from '@/lib/flow/task-unit/alpha-routes';

const notFound = () => new NextResponse('Not Found', { status: 404,
  headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });

// R4h: the public tunnel sends every path on the Alpha host here. Legacy pages and the
// unauthenticated /api/content-flow-review writer stay in the build but answer 404;
// only the old local PoC at /my stays open (alpha-route-guard.ts).
export function middleware(request: NextRequest): NextResponse {
  const decision = alphaRouteDecision(request.nextUrl.pathname, process.env);
  if (decision === 'block') return notFound();
  const route = decision === 'home' ? { kind: 'redirect' as const, pathname: '/alpha', status: 307 as const, dropSearch: true } :
    alphaWorkspaceRoute(request.nextUrl.pathname, request.nextUrl.searchParams, process.env.FLOWME_ALPHA_TU === 'enabled', oldScreenClosed(process.env));
  if (!route || route.kind === 'rewrite') {
    // Next applies the relative beforeFiles rewrites on this request, after middleware.
    // A middleware URL rewrite can proxy to a different Host behind the tunnel and re-enter the 308.
    const marker = 'x-flowme-workspace-route';
    if (!route && !request.headers.has(marker)) return NextResponse.next();
    const headers = new Headers(request.headers);
    if (route) headers.set(marker, 'enabled');
    else headers.delete(marker);
    return NextResponse.next({request:{headers}});
  }
  // The tunnel's public Host and protocol can differ from the internal listen address.
  const home = alphaHomeLocation(request.headers.get('host'), request.headers.get('x-forwarded-proto'), request.nextUrl.protocol);
  if (!home) return notFound();
  const target = new URL(home);
  target.pathname = route.pathname;
  if ('search' in route && route.search !== undefined) target.search = route.search;
  else if (!route.dropSearch) target.search = request.nextUrl.search;
  const response = NextResponse.redirect(target, route.status);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

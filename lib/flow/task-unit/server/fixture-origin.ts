type Env = Record<string, string | undefined>;
export function localFixtureOrigin(env: Env, url: URL, request: Request): boolean {
  if (env.FLOWME_ALPHA_STAGE !== 'development' || env.FLOWME_ALPHA_HOSTING || env.VERCEL_ENV === 'production' ||
      url.protocol !== 'http:' || !['127.0.0.1','localhost'].includes(url.hostname)) return false;
  const h = request.headers;
  // Next can materialize its Request URL with localhost while the browser used the loopback IP.
  const host = h.get('host') ?? url.host;
  const suffix = url.port ? ':' + url.port : '';
  if (host !== 'localhost' + suffix && host !== '127.0.0.1' + suffix) return false;
  return (!h.has('origin') || h.get('origin') === 'http://' + host) &&
    (!h.has('x-forwarded-host') || h.get('x-forwarded-host') === host) &&
    (!h.has('x-forwarded-proto') || h.get('x-forwarded-proto') === 'http') &&
    (!h.has('x-forwarded-for') || h.get('x-forwarded-for')!.split(',').every(ip => ['::1','127.0.0.1','::ffff:127.0.0.1'].includes(ip.trim()))) &&
    !h.has('forwarded');
}

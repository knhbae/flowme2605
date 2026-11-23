import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { alphaHomeLocation, alphaRouteDecision } from './alpha-route-guard';
import { middleware } from '../../../middleware';

test('Alpha paths and their assets stay open', () => {
  for (const path of ['/alpha', '/alpha/', '/auth/callback', '/api/alpha/account', '/api/alpha/social', '/api/alpha/creator',
    '/api/alpha/writing/doc-1', '/api/alpha/media', '/api/alpha/catalog', '/api/alpha/preservation', '/api/alpha/backup-jobs',
    '/api/alpha/health', '/_next/static/chunks/app.js', '/_next/static/css/app.css', '/icon.svg', '/favicon.ico'])
    assert.equal(alphaRouteDecision(path), 'allow', path);
});

test('the old local PoC screen stays reachable from its link, but nothing under it', () => {
  // 더보기 › 자료 links to /my?personalWorkspacePoc=v1 (UX B1; the sign-in screen did); the query is not part of the pathname.
  assert.equal(alphaRouteDecision('/my'), 'allow');
  for (const path of ['/my/', '/my/x', '/MY', '/my.json', '/myflows'])
    assert.equal(alphaRouteDecision(path), 'block', path);
});

test('the root goes to /alpha', () => assert.equal(alphaRouteDecision('/'), 'home'));

test('legacy pages, lab pages and the unauthenticated review writer are closed', () => {
  for (const path of ['/flows', '/flows/new', '/flows/x/edit', '/calendar', '/f/passport', '/u/creator', '/flow-maps/m',
    '/flow-maps/m/creator', '/flow-lab', '/flow-lab/p22-observation', '/ia-compare', '/restart/moving-d30', '/creators',
    '/content-flows', '/api/content-flow-review', '/api/alpha', '/api/alphax/account', '/alphabet', '/auth', '/_next/image',
    '/_next/data/x.json', '/robots.txt', '/Alpha'])
    assert.equal(alphaRouteDecision(path), 'block', path);
});

test('encoded separators and dot segments never pass an allowed prefix', () => {
  for (const path of ['/_next/static/%2e%2e/api/content-flow-review', '/api/alpha/%2E%2E/../flows', '/alpha/%2fmy',
    '/auth/%5cmy', '/alpha/..', '/alpha/./x', '/api/alpha/../content-flow-review', '/alpha\\my'])
    assert.equal(alphaRouteDecision(path), 'block', path);
});

test('the root goes to /alpha on the forwarded public host, not the listen address', () => {
  assert.equal(alphaHomeLocation('alpha.wikiplans.com', 'https', 'http:'), 'https://alpha.wikiplans.com/alpha');
  assert.equal(alphaHomeLocation('localhost:3000', null, 'http:'), 'http://localhost:3000/alpha');
  assert.equal(alphaHomeLocation('localhost:3000', 'http', 'http:'), 'http://localhost:3000/alpha');
  for (const host of [null, '', 'evil.com/x', 'a b', 'host:99999x', 'alpha.wikiplans.com\r\nSet-Cookie: x'])
    assert.equal(alphaHomeLocation(host, 'https', 'http:'), null, String(host));
});

test('the middleware answers 404, a 307 to /alpha on the public host, or passes through', () => {
  // As behind the tunnel: Next sees its listen address, the proxy forwards the public Host and protocol.
  const run = (path: string, method = 'GET', headers: Record<string, string> = { host: 'alpha.wikiplans.com', 'x-forwarded-proto': 'https' }) =>
    middleware(new NextRequest(`http://127.0.0.1:3105${path}`, { method, headers }));
  const blocked = run('/api/content-flow-review', 'POST');
  assert.equal(blocked.status, 404);
  assert.equal(blocked.headers.get('Cache-Control'), 'no-store');
  assert.equal(run('/flows').status, 404);
  const home = run('/?next=/my');
  assert.equal(home.status, 307);
  assert.equal(home.headers.get('Location'), 'https://alpha.wikiplans.com/alpha');
  assert.equal(home.headers.get('Cache-Control'), 'no-store');
  assert.equal(run('/', 'GET', { host: 'bad host' }).status, 404);
  const open = run('/alpha');
  assert.equal(open.status, 200);
  assert.equal(open.headers.get('x-middleware-next'), '1');
});

test('the middleware runs on every path: no matcher narrows it', () => {
  const source = readFileSync(new URL('../../../middleware.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /export const config/);
  assert.match(source, /alphaRouteDecision\(request\.nextUrl\.pathname, process\.env\)/);
});

test('public Flow links pass the middleware only as /f/<flow UUIDv4> under the approved public read (Codex P2-1)', () => {
  const id = 'flow-0f8fad5b-d9cb-469f-a165-70867728950e';
  const approved = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_PUBLIC: 'enabled', FLOWME_ALPHA_TU_PUBLIC_APPROVAL: 'approved' };
  const keys = [...Object.keys(approved), 'FLOWME_ALPHA_TU_BACKEND'];
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  const run = (path: string, env: Record<string, string | undefined>) => {
    for (const k of keys) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
    return middleware(new NextRequest(`http://127.0.0.1:3105${path}`, { headers: { host: 'alpha.wikiplans.com', 'x-forwarded-proto': 'https' } }));
  };
  try {
    for (const path of ['/f/' + id, '/f/' + id + '?version=fver-0f8fad5b-d9cb-469f-a165-70867728950e&take=1']) {
      const open = run(path, approved);
      assert.equal(open.status, 200, path);
      assert.equal(open.headers.get('x-middleware-next'), '1', path);
    }
    // Legacy /f pages, near-miss ids and anything below the id stay closed even when approved.
    for (const path of ['/f/passport', '/f/moving-d30', '/f/', '/f', '/f/' + id + '/', '/f/' + id + '/x', '/f/' + id.toUpperCase(),
      '/f/flow-0f8fad5b-d9cb-169f-a165-70867728950e', '/f/fver-0f8fad5b-d9cb-469f-a165-70867728950e', '/f/' + id + '%2f..', '/F/' + id])
      assert.equal(run(path, approved).status, 404, path);
    // Without the full approval, or on the memory fixture backend, the link is closed as before.
    for (const env of [{}, { ...approved, FLOWME_ALPHA_TU_PUBLIC_APPROVAL: undefined }, { ...approved, FLOWME_ALPHA_TU_PUBLIC: undefined },
      { ...approved, FLOWME_ALPHA_TU: undefined }, { ...approved, FLOWME_ALPHA_TU_BACKEND: 'memory' }])
      assert.equal(run('/f/' + id, env).status, 404, JSON.stringify(env));
  } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
});

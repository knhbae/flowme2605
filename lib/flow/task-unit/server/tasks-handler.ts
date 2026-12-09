import { readAlphaAuthConfig } from '../../integrated-poc/alpha-auth/config';
import { canonicalJson } from '../../integrated-poc/alpha-persistence/json';
import { alphaRequestOrigin } from '../../integrated-poc/alpha-server/request-origin';
import { TU_REQUEST_MAX_BYTES } from '../model/limits';
import { knownTuReply,isTuApplyResult, isTuLookupResult, isTuOpenResult, isTuPullResult, type TuFailureReason } from '../model/wire';
import { signTuBatch } from './proof';
import { readTuReadGate, seriesReadOpen, tuGateRefusal, tuReadLevel } from './read-gate';
import { readTuRequest } from './validate-batch';
import { streamedJson } from './streamed-json';

type Env = Record<string, string | undefined>;
const headers = {'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'};
const failure = (reason: TuFailureReason, status: number) => Response.json({ok:false, reason}, {status, headers});
const upstreamFailure = (status: number) => status === 401 || status === 403 ?
  failure('unauthenticated', 401) : failure('unavailable', 503);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const localOwner = /^Bearer tu-local-fixture\.(00000000-0000-4000-8000-[a-f0-9]{12})$/;
const validReply = {apply:isTuApplyResult, open:isTuOpenResult, start:isTuOpenResult, lookup:isTuLookupResult, pull:isTuPullResult};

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

export function createTuTasksHandler(env: Env, fetcher: typeof fetch = fetch) {
  return async (request: Request): Promise<Response> => {
    if (env.FLOWME_ALPHA_TU !== 'enabled') return new Response(null, {status:404, headers});
    const url = new URL(request.url);
    const memory = env.FLOWME_ALPHA_TU_BACKEND === 'memory';
    const config = memory ? null : readAlphaAuthConfig(env);
    if (!memory && !config) return failure('unavailable', 503);
    if (request.method !== 'POST' || url.search ||
        request.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase() !== 'application/json') return failure('invalid', 400);
    if (!(memory ? localFixtureOrigin(env,url,request) : alphaRequestOrigin(config!,request))) return failure('origin-denied',400);
    const authorization = request.headers.get('authorization');
    if (!authorization || !/^Bearer [A-Za-z0-9_.-]{20,8192}$/.test(authorization)) return failure('unauthenticated',401);
    const fixture = localOwner.exec(authorization);
    if (memory ? !fixture : authorization.startsWith('Bearer tu-local-fixture.')) return failure('unauthenticated',401);
    const body = await readTuRequest(request);
    if (!body) return failure('invalid',400);
    // 읽기 수준 게이트: an app below the floor, or a link / block write before its switch, waits (503 keeps the outbox).
    const gate = readTuReadGate(env), level = tuReadLevel(request.headers);
    const refused = tuGateRefusal(gate, level, body);
    if (refused) return Response.json({ok:false, reason:'unavailable'}, {status:503, headers:{...headers, 'X-FlowMe-TU-Gate':refused}});
    try {
      if (memory && fixture) {
        const {localTuBackend} = await import('./memory-backend');
        // The synthetic old-screen owners must be known before a start decides (they are registered lazily).
        if (body.kind === 'start') (await import('./migration-memory')).localMigrationMemory();
        return Response.json(localTuBackend.handle(fixture[1],body), {headers});
      }
      if (!config) return failure('unavailable',503);
      const signal = AbortSignal.timeout(15_000);
      const call = (path: string, payload?: object) => fetcher(config.url + path, {
        method: payload === undefined ? 'GET' : 'POST', cache:'no-store', redirect:'error', signal,
        headers: {apikey:config.publishableKey, Authorization:authorization, 'Content-Type':'application/json'},
        ...(payload === undefined ? {} : {body:JSON.stringify(payload)}),
      });
      const auth = await call('/auth/v1/user');
      if (!auth.ok) return upstreamFailure(auth.status);
      const user = await auth.json() as {id?: unknown; is_anonymous?: unknown} | null;
      if (!user || typeof user.id !== 'string' || !uuid.test(user.id) || user.is_anonymous) return failure('unauthenticated',401);
      let args: object;
      switch (body.kind) {
        case 'open': case 'start': args = {}; break;
        case 'lookup': args = {batch_id:body.batchId}; break;
        case 'pull': args = {cursor_seq:body.cursor, max_rows:body.max}; break;
        case 'apply': {
          const key = env.FLOWME_ALPHA_M3_SIGNING_KEY;
          if (!key || !/^[0-9a-f]{64}$/.test(key)) return failure('signing-config',503);
          const batchText = canonicalJson(body.batch);
          if (Buffer.byteLength(batchText) > TU_REQUEST_MAX_BYTES) return failure('invalid',400);
          args = {batch_text:batchText, proof:signTuBatch(user.id,batchText,key)};
          break;
        }
      }
      // 날짜 미정 일정 보관 (묶음 A): pull and apply go to the v2 functions for a level-4 app once they are installed.
      const v2 = (body.kind === 'pull' || body.kind === 'apply') && seriesReadOpen(gate, level);
      const rpc = await call('/rest/v1/rpc/flowme_tu_' + body.kind + (v2 ? '_v2' : '_v1'), args);
      if (!rpc.ok) return upstreamFailure(rpc.status);
      let reply: unknown = await rpc.json();
      // flowme_tu_start_v1: an account with an old-screen row keeps the move gate; to the app that is "not enabled".
      if (body.kind === 'start' && (reply as {ok?:unknown;reason?:unknown}|null)?.ok === false &&
          (reply as {reason?:unknown}).reason === 'has-legacy') reply = {ok:false, reason:'not-enabled'};
      // A 500-row sync page has no byte cap (a memo may hold 20,000 characters), so it streams past Vercel's 4.5 MB limit.
      if (!validReply[body.kind](reply)) return failure('unavailable',503);
      return body.kind === 'pull' ? streamedJson(knownTuReply(reply), {headers}) : Response.json(knownTuReply(reply), {headers});
    } catch {
      return failure('unavailable',503);
    }
  };
}

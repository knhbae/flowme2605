import {localFixtureOrigin} from './fixture-origin';
import {consentRefusal} from './consent-handler';
import { readAlphaAuthConfig } from '../../integrated-poc/alpha-auth/config';
import { canonicalJson } from '../../integrated-poc/alpha-persistence/json';
import { alphaRequestOrigin } from '../../integrated-poc/alpha-server/request-origin';
import { TU_REQUEST_MAX_BYTES } from '../model/limits';
import { knownTuReply,isTuApplyResult, isTuLookupResult, isTuOpenResult, isTuPullResult, type TuFailureReason } from '../model/wire';
import { repeatScopeAllowed } from './first-cut';
import { repeatScopeCommand, signedScopeRpc } from './repeat-scope';
import { signTuBatch } from './proof';
import { seriesWriteOpen, readTuReadGate, seriesReadOpen, tuGateRefusal, tuReadLevel } from './read-gate';
import { readTuJson, readTuRequest } from './validate-batch';
import { streamedJson } from './streamed-json';

type Env = Record<string, string | undefined>;
const headers = {'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'};
const failure = (reason: TuFailureReason, status: number) => Response.json({ok:false, reason}, {status, headers});
const upstreamFailure = (status: number) => status === 401 || status === 403 ?
  failure('unauthenticated', 401) : failure('unavailable', 503);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const localOwner = /^Bearer tu-local-fixture\.(00000000-0000-4000-8000-[a-f0-9]{12})$/;
const validReply = {apply:isTuApplyResult, open:isTuOpenResult, start:isTuOpenResult, lookup:isTuLookupResult, pull:isTuPullResult};

export {localFixtureOrigin} from './fixture-origin';

export function createTuTasksHandler(env: Env, fetcher: typeof fetch = fetch, mode: 'tasks' | 'repeat-scope' = 'tasks') {
  return async (request: Request): Promise<Response> => {
    const scope = mode === 'repeat-scope';
    if (env.FLOWME_ALPHA_TU !== 'enabled' || (scope && (env.NEXT_PUBLIC_REPEAT_SCOPE !== 'on' || env.FLOWME_ALPHA_TU_BACKEND === 'memory'))) return new Response(null, {status:404, headers});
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
    const body = scope ? repeatScopeCommand(await readTuJson(request, 4096)) : await readTuRequest(request);
    if (!body) return failure('invalid',400);
    const denied = await consentRefusal(env, request, fetcher,
      body.kind === 'open' || body.kind === 'pull' ? 'preview-read' : 'account');
    if (denied) return denied;
    // 읽기 수준 게이트: an app below the floor, or a link / block write before its switch, waits (503 keeps the outbox).
    const gate = readTuReadGate(env), level = tuReadLevel(request.headers);
    const refused = body.kind === 'repeat-scope'
      ? level < gate.minRead ? 'read-level' : !seriesWriteOpen(gate, level) ? 'series-off' : null
      : tuGateRefusal(gate, level, body);
    if (refused) return Response.json({ok:false, reason:'unavailable'}, {status:503, headers:{...headers, 'X-FlowMe-TU-Gate':refused}});
    try {
      if (memory && fixture && body.kind !== 'repeat-scope') {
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
      if (body.kind === 'repeat-scope') {
        if (!await repeatScopeAllowed(env, fetcher, authorization)) return failure('not-enabled', 403);
        const key = env.FLOWME_ALPHA_M3_SIGNING_KEY;
        if (!key || !/^[0-9a-f]{64}$/.test(key)) return failure('signing-config',503);
        const {path, args} = signedScopeRpc(user.id, body, key);
        const rpc = await call(path, args);
        if (!rpc.ok) return upstreamFailure(rpc.status);
        const reply = await rpc.json();
        if (reply?.ok === false && typeof reply.reason === 'string') {
          if (reply.reason === 'not-enabled') return failure('not-enabled', 403);
          return Response.json({ok:false, reason:reply.reason}, {headers, status:reply.reason === 'unauthenticated' ? 401 : 409});
        }
        if (reply?.ok !== true || !Number.isSafeInteger(reply.value?.seq) || reply.value.epoch !== body.input.epoch ||
            !(body.undo ? ['applied','kept-other','rejected'] : ['applied','noop','rejected']).includes(reply.value.result))
          return failure('unavailable',503);
        return Response.json(reply,{headers});
      }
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

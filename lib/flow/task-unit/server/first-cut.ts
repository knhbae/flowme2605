import {consentRefusal} from './consent-handler';
import { readAlphaAuthConfig } from '../../integrated-poc/alpha-auth/config';
import { alphaRequestOrigin } from '../../integrated-poc/alpha-server/request-origin';
import { closedCut, localCut, readCut, type FirstCut } from '../flow/first-cut';
import { FIRST_CUT_QA } from '../flow/first-cut-qa';
import { isPublicKey } from './flow-wire';
import type { TuMemoryBackend } from './memory-backend';
import { localFixtureOrigin } from './fixture-origin';

type Env = Record<string, string | undefined>;
type Scope = 'account' | 'flow' | 'status';
const fixture = /^Bearer tu-local-fixture\.(00000000-0000-4000-8000-[a-f0-9]{12})$/;
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const missing = () => new Response(null, { status: 404, headers });

export async function cutRpc(env: Env, fetcher: typeof fetch, bearer: string, fn: string, args: object) {
  const auth = readAlphaAuthConfig(env);
  if (!auth || env.FLOWME_ALPHA_TU_BACKEND === 'memory' || env.VERCEL_ENV === 'preview'
      || env.FLOWME_ALPHA_TU_PUBLIC_APPROVAL !== 'approved'
      || (bearer && (!/^Bearer [A-Za-z0-9_.-]{20,8192}$/.test(bearer) || bearer.startsWith('Bearer tu-local-fixture.')))) return null;
  try {
    const res = await fetcher(auth.url + '/rest/v1/rpc/' + fn, {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { apikey: auth.publishableKey, 'Content-Type': 'application/json', ...(bearer && { Authorization: bearer }) },
      body: JSON.stringify(args),
    });
    return res.ok ? await res.json() as unknown : null;
  } catch { return null; }
}

/** Read the signed-in maker's own flag only. QA shortcuts and client-supplied owners never grant writes. */
export async function repeatScopeAllowed(env: Env, fetcher: typeof fetch, bearer: string): Promise<boolean> {
  if (!bearer || env.NEXT_PUBLIC_REPEAT_SCOPE !== 'on' || env.FLOWME_ALPHA_TU !== 'enabled'
      || env.FLOWME_ALPHA_TU_PUBLIC !== 'enabled') return false;
  return (await cutRpc(env, fetcher, bearer, 'flowme_tu_repeat_scope_enabled_v1', {})) === true;
}

async function readScope(env: Env, fetcher: typeof fetch, bearer: string, scope: Scope, target: string | null, local?: TuMemoryBackend) {
  if (env.FLOWME_ALPHA_TU !== 'enabled' || env.FLOWME_ALPHA_TU_PUBLIC !== 'enabled') return null;
  if (scope !== 'flow' && !bearer) return null;
  if (env.FLOWME_ALPHA_TU_BACKEND !== 'memory')
    return cutRpc(env, fetcher, bearer, 'flowme_tu_firstcut_v1', { scope, target });
  // Only the loopback test fixture owns this in-memory store. There is no HTTP setter.
  if (env.FLOWME_ALPHA_STAGE !== 'development' || env.FLOWME_ALPHA_HOSTING || env.VERCEL || env.VERCEL_ENV) return null;
  const actor = fixture.exec(bearer)?.[1];
  if (scope !== 'flow' && !actor) return null;
  const repo = local ?? (await import('./memory-backend')).localTuBackend;
  const { enabled, ai, makers } = repo.firstCut;
  const operator = actor && actor === env.FLOWME_TU_LOCAL_OPERATOR;
  if (scope === 'status') return operator ? { enabled, ai, invited: makers.size } : null;
  if (!enabled) return closedCut;
  const eligible = (id: string) => makers.has(repo.flowAuthor(id) ?? '') && !!repo.publishedFlow(id);
  if (scope === 'flow') return { ...closedCut, visitor: !!target && eligible(target) };
  if (!actor) return null;
  const creator = makers.has(actor);
  const received = repo.flowSnapshot(actor).imports.flatMap(i => !i.flow_ref.undone && eligible(i.flow_ref.flow.flowId) ? [i.flow_ref.flow.flowId] : []);
  return { creator, operator: !!operator, ai: creator && ai, received, visitor: false };
}

/** No process cache, including negative results. A public target never supplies the creator identity. */
export async function firstCut(env: Env, fetcher: typeof fetch, bearer: string, target: string | null = null,
  local?: TuMemoryBackend): Promise<FirstCut> {
  if (FIRST_CUT_QA) return localCut;
  return readCut(await readScope(env, fetcher, target ? '' : bearer, target ? 'flow' : 'account', target, local));
}

export function createFirstCutHandler(env: Env, fetcher: typeof fetch = fetch, local?: TuMemoryBackend) {
  return async (request: Request) => {
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.search || request.headers.get('content-type')?.split(';')[0] !== 'application/json') return missing();
    const auth = readAlphaAuthConfig(env);
    if (env.FLOWME_ALPHA_TU_BACKEND === 'memory' ? !localFixtureOrigin(env, url, request) : !auth || !alphaRequestOrigin(auth, request)) return missing();
    const bearer = request.headers.get('authorization') ?? '';
    const body = await request.text().then(text => text.length <= 256 ? JSON.parse(text) : null).catch(() => null);
    if(body?.kind==='account'||body?.kind==='status'){
      const refused=await consentRefusal(env,request,fetcher);
      if(refused)return refused;
    }
    if (body?.kind === 'status') {
      const state = await readScope(env, fetcher, bearer, 'status', null, local);
      if (!state || typeof state !== 'object' || !('enabled' in state && 'ai' in state && 'invited' in state)
          || typeof state.enabled !== 'boolean' || typeof state.ai !== 'boolean' || !Number.isSafeInteger(state.invited)) return missing();
      return Response.json({ enabled: state.enabled, ai: state.ai, invited: state.invited }, { headers });
    }
    const target = body?.kind === 'flow' && isPublicKey(body.flowId) ? body.flowId : null;
    if (!target && (body?.kind !== 'account' || !bearer)) return missing();
    const cut = await firstCut(env, fetcher, bearer, target, local);
    if (!target && cut.creator && await repeatScopeAllowed(env, fetcher, bearer)) {
      return Response.json({ ...cut, repeatScope: true }, { headers });
    }
    return Response.json(cut, { headers });
  };
}

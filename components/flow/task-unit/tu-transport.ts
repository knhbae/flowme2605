import { isAuthError, isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js';
import { isTuOpenResult, type TuRequest } from '../../../lib/flow/task-unit/model/wire';

type Auth = Pick<SupabaseClient['auth'], 'getSession' | 'refreshSession'>;
const unauthenticated = {ok:false,reason:'unauthenticated'} as const;
export class CannotReachServer extends Error {}

export function createTuEndpointTransport<T>(path:'/api/alpha/tasks'|'/api/alpha/tasks/migration'|'/api/alpha/tasks/backup'|'/api/alpha/flows'|'/api/alpha/tasks/account'|'/api/alpha/tasks/legacy'|'/api/alpha/tasks/push',auth:Auth,owner:string,signal:AbortSignal,
  isCurrentOwner:()=>boolean,fetcher:typeof fetch=fetch) {
  function checkOwner() {
    if (signal.aborted || !isCurrentOwner()) throw new Error('session-changed');
  }
  async function accessToken(method: keyof Auth) {
    checkOwner();
    const {data,error} = await auth[method]().catch((error:unknown) => {
      checkOwner();
      if (isAuthError(error)) return {data:{session:null},error};
      throw error;
    });
    checkOwner();
    if (isAuthRetryableFetchError(error) || error?.status === 0) throw new CannotReachServer(method, {cause:error});
    const session = data.session;
    if (error || !session?.access_token || session.user.is_anonymous) return null;
    if (session.user.id !== owner) throw new Error('session-changed');
    return session.access_token;
  }
  async function send(token: string, body: string): Promise<unknown> {
    checkOwner();
    let response: Response;
    try {
      response = await fetcher(path, {
        method:'POST', cache:'no-store', credentials:'same-origin', redirect:'manual', signal,
        headers:{'Content-Type':'application/json',Authorization:'Bearer ' + token}, body,
      });
    } catch (error) {
      checkOwner();
      throw new CannotReachServer('tasks-request', {cause:error});
    }
    checkOwner();
    if (response.type === 'opaqueredirect' || response.status === 401 || response.status === 403) return unauthenticated;
    let result: unknown;
    try { result = await response.json(); }
    catch {
      if (response.status >= 500) throw new CannotReachServer();
      throw new Error('invalid-response');
    }
    checkOwner();
    if (isTuOpenResult(result) && !result.ok) {
      if (result.reason === 'unauthenticated') return unauthenticated;
      if (response.status >= 500 && result.reason === 'unavailable') throw new CannotReachServer();
    }
    return result;
  }
  return async (request:T):Promise<unknown> => {
    const token = await accessToken('getSession');
    if (!token) return unauthenticated;
    const body = JSON.stringify(request);
    const reply = await send(token, body);
    if (reply !== unauthenticated) return reply;
    const next = await accessToken('refreshSession');
    return next ? send(next, body) : unauthenticated;
  };
}

export function createTuTransport(auth:Auth,owner:string,signal:AbortSignal,isCurrentOwner:()=>boolean,fetcher:typeof fetch=fetch){
  return createTuEndpointTransport<TuRequest>('/api/alpha/tasks',auth,owner,signal,isCurrentOwner,fetcher);
}

export const tuOpenTimeoutMs = 15000;
/** Bounds one request on the client. The server allows 30 s per upstream call, so an open could otherwise keep
 * the loading screen for a minute. A late reply counts as an unreachable server; the caller's own cancel does not. */
export async function withDeadline<T>(start:(signal:AbortSignal)=>Promise<T>,scope:AbortSignal,timeoutMs:number):Promise<T> {
  const controller = new AbortController(), stop = () => controller.abort();
  scope.addEventListener('abort', stop, {once:true});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new CannotReachServer('deadline')); }, timeoutMs);
  });
  const work = start(controller.signal);
  work.catch(() => { /* The deadline already answered. */ });
  try { return await Promise.race([work, late]); }
  catch (error) {
    if (controller.signal.aborted && !scope.aborted && !(error instanceof CannotReachServer)) throw new CannotReachServer('deadline', {cause:error});
    throw error;
  } finally { clearTimeout(timer); scope.removeEventListener('abort', stop); }
}

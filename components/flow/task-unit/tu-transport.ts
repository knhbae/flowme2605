import { isAuthError, isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js';
import { isTuOpenResult, TU_READ_HEADER, TU_READ_LEVEL, type TuRequest } from '../../../lib/flow/task-unit/model/wire';

import {CannotReachServer} from '../../../lib/flow/task-unit/store/deadline';
export {CannotReachServer,withDeadline} from '../../../lib/flow/task-unit/store/deadline';

type Auth = Pick<SupabaseClient['auth'], 'getSession' | 'refreshSession'>;
const unauthenticated = {ok:false,reason:'unauthenticated'} as const;

export function createTuEndpointTransport<T>(path:'/api/alpha/consent'|'/api/alpha/tasks'|'/api/alpha/tasks/migration'|'/api/alpha/tasks/backup'|'/api/alpha/flows'|'/api/alpha/tasks/account'|'/api/alpha/tasks/legacy'|'/api/alpha/tasks/push'|'/api/alpha/flow-notes'|'/api/alpha/paste-split'|'/api/alpha/first-cut',auth:Auth,owner:string,signal:AbortSignal,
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
        headers:{'Content-Type':'application/json',Authorization:'Bearer ' + token,[TU_READ_HEADER]:String(TU_READ_LEVEL)}, body,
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
  return (request:TuRequest,requestSignal?:AbortSignal)=>createTuEndpointTransport<TuRequest>('/api/alpha/tasks',auth,owner,
    requestSignal ? AbortSignal.any([signal,requestSignal]) : signal,isCurrentOwner,fetcher)(request);
}

export const tuOpenTimeoutMs = 15000;

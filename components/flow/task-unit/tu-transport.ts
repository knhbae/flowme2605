import type { SupabaseClient } from '@supabase/supabase-js';
import { isTuOpenResult, type TuRequest } from '../../../lib/flow/task-unit/model/wire';

type Auth = Pick<SupabaseClient['auth'], 'getSession' | 'refreshSession'>;
const unauthenticated = {ok:false,reason:'unauthenticated'} as const;
export class CannotReachServer extends Error {}

export function createTuTransport(auth: Auth, owner: string, signal: AbortSignal,
  isCurrentOwner: () => boolean, fetcher: typeof fetch = fetch) {
  function checkOwner() {
    if (signal.aborted || !isCurrentOwner()) throw new Error('session-changed');
  }
  async function send(token: string, body: string): Promise<unknown> {
    let response: Response;
    try {
      response = await fetcher('/api/alpha/tasks', {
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
  return async (request: TuRequest): Promise<unknown> => {
    checkOwner();
    const current = await auth.getSession();
    checkOwner();
    const session = current.data.session;
    if (current.error || !session?.access_token || session.user.is_anonymous) return unauthenticated;
    if (session.user.id !== owner) throw new Error('session-changed');
    const body = JSON.stringify(request);
    const reply = await send(session.access_token, body);
    if (reply !== unauthenticated) return reply;
    const refreshed = await auth.refreshSession();
    checkOwner();
    const next = refreshed.data.session;
    if (refreshed.error || !next?.access_token || next.user.is_anonymous) return unauthenticated;
    if (next.user.id !== owner) throw new Error('session-changed');
    return send(next.access_token, body);
  };
}

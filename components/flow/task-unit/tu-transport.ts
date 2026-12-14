import { isAuthError, isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js';
import type { AlphaAuthConfig } from '../../../lib/flow/integrated-poc/alpha-auth/config';
import { isTuOpenResult, TU_READ_HEADER, TU_READ_LEVEL, type TuRequest } from '../../../lib/flow/task-unit/model/wire';

import {checkConsentResponse,CONSENT_PREVIEW_HEADER} from '../../../lib/flow/task-unit/consent';
import {CannotReachServer,SaveRefused} from '../../../lib/flow/task-unit/store/deadline';
export {CannotReachServer,withDeadline} from '../../../lib/flow/task-unit/store/deadline';

type GateConfig = Pick<AlphaAuthConfig, 'consentGate'>;
type Auth = Pick<SupabaseClient['auth'], 'getSession' | 'refreshSession'>;
const unauthenticated = {ok:false,reason:'unauthenticated'} as const;

export function createTuEndpointTransport<T>(path:'/api/alpha/consent'|'/api/alpha/tasks'|'/api/alpha/tasks/repeat-scope'|'/api/alpha/tasks/migration'|'/api/alpha/tasks/backup'|'/api/alpha/flows'|'/api/alpha/tasks/account'|'/api/alpha/tasks/legacy'|'/api/alpha/tasks/push'|'/api/alpha/flow-notes'|'/api/alpha/paste-split'|'/api/alpha/first-cut',auth:Auth,owner:string,signal:AbortSignal,
  isCurrentOwner:()=>boolean,fetcher:typeof fetch=fetch,{config,preview=false}:{config?:GateConfig;preview?:boolean}={}) {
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
  async function send(token: string, request:T): Promise<unknown> {
    // OFF saves go straight to POST. ON (or unknown config) checks every replay and token.
    // A tab opened before a switch must still act on a refusal from POST below.
    const kind=(request as {kind?:string})?.kind;
    const sync=path==='/api/alpha/tasks' && (kind==='apply'||kind==='lookup'||kind==='pull');
    const permanent=(status:number)=>sync && status>=400 && status<500 && ![401,408,425,429].includes(status);
    const upload=path==='/api/alpha/tasks'?kind==='apply'||kind==='start':
      path==='/api/alpha/tasks/migration'?!['info','source','archive','changes'].includes(kind??''):
      path==='/api/alpha/flows'?kind!=='list':
      path==='/api/alpha/tasks/push'?kind!=='state':
      path==='/api/alpha/tasks/account'?kind==='delete':
      path==='/api/alpha/tasks/repeat-scope'||path==='/api/alpha/flow-notes'||path==='/api/alpha/paste-split';
    if(upload && (!config || config.consentGate)){
      checkOwner();
      let permit:Response;
      try{
        permit=await fetcher('/api/alpha/tasks',{method:'HEAD',cache:'no-store',credentials:'same-origin',
          redirect:'manual',signal,headers:{Authorization:'Bearer '+token}});
      }catch(error){
        checkOwner();
        throw new CannotReachServer('tasks-check',{cause:error});
      }
      checkOwner();
      checkConsentResponse(owner,permit.status);
      if(permanent(permit.status))throw new SaveRefused('tasks-check');
      if(permit.status===401||permit.status===403||permit.type==='opaqueredirect')return unauthenticated;
      if(permit.status!==204)throw new CannotReachServer('tasks-check');
    }
    const body=JSON.stringify(request);
    checkOwner();
    let response: Response;
    try {
      response = await fetcher(path, {
        method:'POST', cache:'no-store', credentials:'same-origin', redirect:'manual', signal,
        headers:{'Content-Type':'application/json',Authorization:'Bearer ' + token,[TU_READ_HEADER]:String(TU_READ_LEVEL),
          ...(preview?{[CONSENT_PREVIEW_HEADER]:'1'}:{})}, body,
      });
    } catch (error) {
      checkOwner();
      throw new CannotReachServer('tasks-request', {cause:error});
    }
    checkOwner();
    checkConsentResponse(owner,response.status);
    if(path==='/api/alpha/consent'&&response.status===404&&response.headers.get('X-FlowMe-Consent')==='off'){
      // The operator rolled back while a sheet was open. Re-read the page's live configuration.
      if(typeof window!=='undefined')window.location.reload();
      throw Error('consent-disabled');
    }
    if (response.type === 'opaqueredirect' || response.status === 401 || (!sync && response.status === 403)) return unauthenticated;
    let result: unknown;
    try { result = await response.json(); }
    catch {
      if(permanent(response.status))throw new SaveRefused('tasks-request');
      if(sync && !response.ok)return {ok:false,reason:'unavailable'};
      if (response.status >= 500) throw new CannotReachServer();
      throw new Error('invalid-response');
    }
    checkOwner();
    // A received HTTP failure is distinct from a lost reply. Only a TU error can give
    // the sender a specific decision (e.g. 'invalid' moves the command to held).
    if(sync && !response.ok){
      if(isTuOpenResult(result) && !result.ok){
        if(result.reason==='unauthenticated')return unauthenticated;
        if(result.reason==='signing-config' || permanent(response.status) &&
          (result.reason==='invalid'||result.reason==='origin-denied'))return result;
      }
      if(permanent(response.status))throw new SaveRefused('tasks-request');
      return {ok:false,reason:'unavailable'};
    }
    if (isTuOpenResult(result) && !result.ok) {
      if (result.reason === 'unauthenticated') return unauthenticated;
      if (response.status >= 500 && result.reason === 'unavailable') throw new CannotReachServer();
    }
    return result;
  }
  return async (request:T):Promise<unknown> => {
    const token = await accessToken('getSession');
    if (!token) return unauthenticated;
    const reply = await send(token, request);
    if (reply !== unauthenticated) return reply;
    const next = await accessToken('refreshSession');
    return next ? send(next, request) : unauthenticated;
  };
}

export function createTuTransport(auth:Auth,owner:string,signal:AbortSignal,isCurrentOwner:()=>boolean,fetcher:typeof fetch=fetch,config?:GateConfig){
  return (request:TuRequest,requestSignal?:AbortSignal)=>createTuEndpointTransport<TuRequest>('/api/alpha/tasks',auth,owner,
    requestSignal ? AbortSignal.any([signal,requestSignal]) : signal,isCurrentOwner,fetcher,{config})(request);
}

export const tuOpenTimeoutMs = 15000;

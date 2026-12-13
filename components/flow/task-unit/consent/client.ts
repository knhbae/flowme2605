import type {AlphaAuthConfig} from '../../../../lib/flow/integrated-poc/alpha-auth/config';
import {getAlphaBrowserClient} from '../../../../lib/flow/integrated-poc/alpha-auth/browser-client';
import {isConsentState,type ConsentRequest} from '../../../../lib/flow/task-unit/consent';
import {requestWorkspaceRecheck} from '../../../../lib/flow/task-unit/store/idb';
import {createTuEndpointTransport} from '../tu-transport';

export function consentClient(config:AlphaAuthConfig,owner:string,signal:AbortSignal,isCurrent:()=>boolean) {
  const send=createTuEndpointTransport<ConsentRequest>('/api/alpha/consent',getAlphaBrowserClient(config).auth,owner,signal,isCurrent);
  return async(body:ConsentRequest)=>{
    const result=await send(body) as {ok?:boolean;state?:unknown};
    if(result?.ok!==true || !isConsentState(result.state)) throw Error('consent-unavailable');
    if(result.state==='existing'||result.state==='locked'){
      // A second tab may still have an old sender. This hint can only pause it.
      // No local DB (or no storage access) must never keep the lock screen away.
      try{await requestWorkspaceRecheck(owner,window.indexedDB);}catch{/* no shared device store */}
    }
    return result.state;
  };
}
export const exitKey='flowme:signup:exit';
export type Exit='under'|'declined'|'logout';

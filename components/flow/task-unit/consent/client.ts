import type {AlphaAuthConfig} from '../../../../lib/flow/integrated-poc/alpha-auth/config';
import {getAlphaBrowserClient} from '../../../../lib/flow/integrated-poc/alpha-auth/browser-client';
import {isConsentState,type ConsentRequest} from '../../../../lib/flow/task-unit/consent';
import {createTuEndpointTransport} from '../tu-transport';

export function consentClient(config:AlphaAuthConfig,owner:string,signal:AbortSignal,isCurrent:()=>boolean) {
  const send=createTuEndpointTransport<ConsentRequest>('/api/alpha/consent',getAlphaBrowserClient(config).auth,owner,signal,isCurrent);
  return async(body:ConsentRequest)=>{
    const result=await send(body) as {ok?:boolean;state?:unknown};
    if(result?.ok!==true || !(isConsentState(result.state)||result.state==='deleted')) throw Error('consent-unavailable');
    return result.state;
  };
}
export const exitKey='flowme:signup:exit';
export type Exit='under'|'locked'|'cancelled'|'logout'|'unconfirmed';

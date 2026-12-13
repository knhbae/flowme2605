import type {AlphaAuthConfig} from './config';
import {checkConsentResponse} from '../../task-unit/consent';

// A browser running the old editor may have loaded with the switch OFF.
// Its next read/open must still go through the current app server.
export async function spaceRequest(config:AlphaAuthConfig,owner:string,request:typeof fetch,path:string,init:RequestInit){
  if(!config.consentGate && typeof window==='undefined')return request(config.url+path,init);
  const authorization=new Headers(init.headers).get('authorization')??'';
  const response=await request('/api/alpha/space',{...init,method:'POST',credentials:'same-origin',
    headers:{authorization,'Content-Type':'application/json'},body:JSON.stringify({path})});
  checkConsentResponse(owner,response.status);
  return response;
}

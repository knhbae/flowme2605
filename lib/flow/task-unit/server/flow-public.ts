import type {FlowPublic} from '../flow/types';
import {isPublicKey,isVersionKey,lenientPublicV14} from './flow-wire';
import {localFixtureOrigin} from './tasks-handler';

export function createPublicFlowReader(env:Record<string,string|undefined>,fetcher:typeof fetch=fetch){
  return async(flowId:string,request:Request,versionId?:string):Promise<FlowPublic|null>=>{
    if(env.FLOWME_ALPHA_TU!=='enabled'||env.FLOWME_ALPHA_TU_PUBLIC!=='enabled'||!isPublicKey(flowId)||versionId!==undefined&&!isVersionKey(versionId))return null;
    if(env.FLOWME_ALPHA_TU_BACKEND==='memory'){
      if(!localFixtureOrigin(env,new URL(request.url),request))return null;
      const {localTuBackend}=await import('./memory-backend');
      return localTuBackend.publishedFlow(flowId,versionId);
    }
    const endpoint=env.FLOWME_ALPHA_SUPABASE_URL,key=env.FLOWME_ALPHA_PUBLISHABLE_KEY;
    if(env.FLOWME_ALPHA_TU_PUBLIC_APPROVAL!=='approved'||!endpoint||!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(endpoint)
      ||!key||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))return null;
    try{
      const res=await fetcher(endpoint+'/rest/v1/rpc/flowme_tu_flow_public_v1',{method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({flow_id:flowId,version_id:versionId??null})});
      if(!res.ok)return null;
      const value:unknown=await res.json();
      // Codex review 11/24 P3: a bad plan text or page word costs that value, not the Flow. Flow 보내기 F3: a v1.4 version
      // reads with its 이정표 and 묶음 (a bad 묶음 list costs the groups). Read side only: the gates above are unchanged, and
      // the page's own check (flow-public/canonical validPublic) still shows only a plain Flow until F4.
      const flow=lenientPublicV14(value) as FlowPublic|null;
      return flow&&flow.flowId===flowId&&(!versionId||flow.versionId===versionId)?flow:null;
    }catch{return null;}
  };
}
export async function readPublishedFlow(flowId:string,request:Request,versionId?:string){
  return createPublicFlowReader(process.env)(flowId,request,versionId);
}
/** 해 본 사람 shows from 3 people (Codex security review P2-3; the SQL wrapper already answers null below 3). */
export const IMPORTERS_FLOOR=3;
/**
 * 해 본 사람 on the public page (총괄 11/24): public.flowme_tu_flow_importers_v1 under the same gates as the public read
 * (both flags and the approval, a Supabase address and a publishable key), or the memory backend's count on the local
 * fixture route. A number from 3, else null (not shown).
 */
export function createImportersReader(env:Record<string,string|undefined>,fetcher:typeof fetch=fetch){
  return async(flowId:string,request:Request):Promise<number|null>=>{
    if(env.FLOWME_ALPHA_TU!=='enabled'||env.FLOWME_ALPHA_TU_PUBLIC!=='enabled'||!isPublicKey(flowId))return null;
    let value:unknown=null;
    if(env.FLOWME_ALPHA_TU_BACKEND==='memory'){
      if(!localFixtureOrigin(env,new URL(request.url),request))return null;
      const {localTuBackend}=await import('./memory-backend');
      value=localTuBackend.flowImporters(flowId);
    }else{
      const endpoint=env.FLOWME_ALPHA_SUPABASE_URL,key=env.FLOWME_ALPHA_PUBLISHABLE_KEY;
      if(env.FLOWME_ALPHA_TU_PUBLIC_APPROVAL!=='approved'||!endpoint||!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(endpoint)
        ||!key||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))return null;
      try{
        const res=await fetcher(endpoint+'/rest/v1/rpc/flowme_tu_flow_importers_v1',{method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000),
          headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({flow_id:flowId})});
        if(!res.ok)return null;
        value=await res.json();
      }catch{return null;}
    }
    return typeof value==='number'&&Number.isSafeInteger(value)&&value>=IMPORTERS_FLOOR?value:null;
  };
}
export async function readFlowImporters(flowId:string,request:Request){
  return createImportersReader(process.env)(flowId,request);
}

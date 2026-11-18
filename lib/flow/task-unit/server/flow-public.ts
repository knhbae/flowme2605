import type {FlowPublic} from '../flow/types';
import {isPublicKey,isVersionKey,validPublic} from './flow-wire';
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
      return validPublic(value)&&value.flowId===flowId&&(!versionId||value.versionId===versionId)?value:null;
    }catch{return null;}
  };
}
export async function readPublishedFlow(flowId:string,request:Request,versionId?:string){
  return createPublicFlowReader(process.env)(flowId,request,versionId);
}

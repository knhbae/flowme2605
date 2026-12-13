import { useCallback,useEffect,useRef,useState } from 'react';
import { ALPHA_AUTH_STORAGE_KEY,type AlphaAuthConfig } from '../../../../lib/flow/integrated-poc/alpha-auth/config';
import type { Session,SupabaseClient } from '@supabase/supabase-js';
import { getAlphaBrowserClient } from '../../../../lib/flow/integrated-poc/alpha-auth/browser-client';
import type { FlowRequest } from '../../../../lib/flow/task-unit/flow/api';
import {onConsentBlock} from '../../../../lib/flow/task-unit/consent';
import { createTuEndpointTransport } from '../tu-transport';

export type PrivateCall = (request:FlowRequest,signal:AbortSignal)=>Promise<unknown>;
type Auth=Pick<SupabaseClient['auth'],'onAuthStateChange'|'getSession'>;
export function watchFlowUser(auth:Auth,events:Pick<Window,'addEventListener'|'removeEventListener'>,set:(owner:string|null)=>void){
  let active=true,revision=0,owner:string|null=null;
  function accept(session:Session|null){
    if(!active)return;
    revision++;
    owner=session?.user.id&&session.access_token&&!session.user.is_anonymous?session.user.id:null;
    set(owner);
  }
  const subscription=auth.onAuthStateChange((_,session)=>accept(session)).data.subscription;
  function recheck(){
    const read=++revision;
    void auth.getSession().then(({data,error})=>{if(read===revision)accept(error?null:data.session);})
      .catch(()=>{if(read===revision)accept(null);});
  }
  function changed(event:StorageEvent){
    if(event.key!==ALPHA_AUTH_STORAGE_KEY&&event.key!==null)return;
    let hinted:string|null=null;
    try{hinted=JSON.parse(event.newValue??'null')?.user?.id??null;}catch{}
    // A local hint can hide the old account. Only the auth client can open the next one.
    if(hinted!==owner)accept(null);
    recheck();
  }
  events.addEventListener('focus',recheck);events.addEventListener('storage',changed);
  return ()=>{active=false;revision++;events.removeEventListener('focus',recheck);
    events.removeEventListener('storage',changed);subscription.unsubscribe();};
}
export function useFlowAccess(config:AlphaAuthConfig|null){
  const [owner,setOwner]=useState<string|null>(null);
  const current=useRef<string|null>(null);
  useEffect(()=>{
    if(!config)return;
    try{
      let pending:AbortController|undefined;
      const close=watchFlowUser(getAlphaBrowserClient(config).auth,window,id=>{
        pending?.abort();
        if(!config.consentGate||!id){current.current=id;setOwner(id);return;}
        if(id!==current.current){current.current=null;setOwner(null);}
        const control=pending=new AbortController();
        void import('../consent/client').then(({consentClient})=>
          consentClient(config,id,control.signal,()=>!control.signal.aborted)({kind:'status'})
        ).catch(()=>null).then(state=>{
          if(control.signal.aborted)return;
          if(state==='locked')window.location.replace('/alpha');
          current.current=state==='accepted'?id:null;
          setOwner(current.current);
        });
      });
      const blocked=onConsentBlock((id)=>{
        if(id===current.current)window.location.replace('/alpha');
      });
      return ()=>{blocked();pending?.abort();current.current=null;close();};
    }catch{current.current=null;setOwner(null);}
  },[config]);
  const call=useCallback<PrivateCall>((request,signal)=>{
    if(!config||!owner||current.current!==owner)throw Error('session-changed');
    return createTuEndpointTransport<FlowRequest>('/api/alpha/flows',getAlphaBrowserClient(config).auth,owner,signal,()=>current.current===owner,fetch,{config})(request);
  },[config,owner]);
  return {owner,call};
}

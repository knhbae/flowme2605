import {readAlphaAuthConfig} from '../../integrated-poc/alpha-auth/config';
import {alphaRequestOrigin} from '../../integrated-poc/alpha-server/request-origin';
import {ASK_DONE_WRITE} from '../flow/ask';
import {readDoneCounts,readPressReply,validPressRequest,type AskDoneCount} from '../flow/ask-done';
import type {FlowState} from '../flow/api';
import type {TuMemoryBackend} from './memory-backend';
import {localFixtureOrigin} from './tasks-handler';

type Env=Record<string,string|undefined>;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const notFound=()=>new Response(null,{status:404,headers});
const MAX_BODY=512;

/** The public read's gates (createPublicFlowReader); the Supabase address and key, or null. */
function pressConfig(env:Env){
  const endpoint=env.FLOWME_ALPHA_SUPABASE_URL,key=env.FLOWME_ALPHA_PUBLISHABLE_KEY;
  if(env.FLOWME_ALPHA_TU_PUBLIC_APPROVAL!=='approved'||!endpoint||!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(endpoint)
    ||!key||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))return null;
  return {endpoint,key};
}

/**
 * POST /api/alpha/ask-done (부탁 링크 [했어요], no sign-in): {flowId, action:'done'} or {flowId, action:'undo', undo}. 404 while
 * ASK_DONE_WRITE is off or the public Flow route is closed. The answer is the database's: {ok,undo,at} · {ok,undone} ·
 * {ok:false,reason}. Nothing about the caller is kept here or sent on: the database counts its own limits, per link and
 * overall (Codex 2차 FIX 5), so no key derived from the caller exists.
 */
export function createAskDoneHandler(env:Env,fetcher:typeof fetch=fetch,local?:TuMemoryBackend,open=ASK_DONE_WRITE){
  return async(request:Request)=>{
    if(!open||env.FLOWME_ALPHA_TU!=='enabled'||env.FLOWME_ALPHA_TU_PUBLIC!=='enabled')return notFound();
    const url=new URL(request.url),memory=env.FLOWME_ALPHA_TU_BACKEND==='memory';
    const config=memory?null:pressConfig(env),auth=memory?null:readAlphaAuthConfig(env);
    if(!memory&&(!config||!auth))return notFound();
    if(!(memory?localFixtureOrigin(env,url,request):alphaRequestOrigin(auth!,request)))return notFound();
    if(request.method!=='POST'||url.search||request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')
      return Response.json({ok:false,reason:'invalid'},{status:400,headers});
    let body:unknown=null;
    try{const text=await request.text();if(text.length<=MAX_BODY)body=JSON.parse(text);}catch{body=null;}
    if(!validPressRequest(body))return Response.json({ok:false,reason:'invalid'},{status:400,headers});
    if(memory){
      const repo=local??(await import('./memory-backend')).localTuBackend;
      return Response.json(repo.askPress(body.flowId,body.action,body.undo??null),{headers});
    }
    try{
      const res=await fetcher(config!.endpoint+'/rest/v1/rpc/flowme_tu_ask_done_v1',{method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{apikey:config!.key,'Content-Type':'application/json'},
        body:JSON.stringify({flow_id:body.flowId,action:body.action,undo:body.undo??null})});
      const reply=readPressReply(res.ok?await res.json():null);
      return Response.json(reply,{status:reply.ok||reply.reason!=='unavailable'?200:503,headers});
    }catch{return Response.json({ok:false,reason:'unavailable'},{status:503,headers});}
  };
}

/** The sender's list read (flows 'list'): each ask link gets its presses, how many and the last one. Links without presses,
 *  and every link when the counts could not be read, stay as they were ('보냄'). */
export function withAskDone(state:FlowState,counts:Map<string,AskDoneCount>|null):FlowState{
  if(!counts?.size)return state;
  return {...state,flows:state.flows.map(f=>{const done=f.ask&&counts.get(f.id);return done?{...f,ask:{...f.ask!,done}}:f;})};
}
/** flowme_tu_ask_done_mine_v1 through the owner's own call; null when it fails (the list still answers). */
export async function readMineCounts(call:(path:string,data?:object)=>Promise<unknown>):Promise<Map<string,AskDoneCount>|null>{
  try{return readDoneCounts(await call('/rest/v1/rpc/flowme_tu_ask_done_mine_v1',{}));}catch{return null;}
}

import {consentRefusal} from './consent-handler';
import { readAlphaAuthConfig } from '../../integrated-poc/alpha-auth/config';
import { alphaRequestOrigin } from '../../integrated-poc/alpha-server/request-origin';
import { localFixtureOrigin } from './tasks-handler';
import { readTuJson } from './validate-batch';
import { isBackupDocument } from './backup-format';
import { readTuReadGate, seriesReadOpen, tuReadLevel } from './read-gate';
import { streamedJson } from './streamed-json';

type Env=Record<string,string|undefined>;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const failure=(status:number,reason:string)=>Response.json({ok:false,reason},{status,headers});
const upstream=(status:number)=>status===401||status===403?failure(401,'unauthenticated'):failure(503,'unavailable');
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const fixture=/^Bearer tu-local-fixture\.(00000000-0000-4000-8000-[0-9a-f]{12})$/;

export function createBackupHandler(env:Env,fetcher:typeof fetch=fetch,local?: (owner:string)=>unknown){
  return async(request:Request):Promise<Response>=>{
    if(env.FLOWME_ALPHA_TU!=='enabled')return new Response(null,{status:404,headers});
    const url=new URL(request.url),memory=env.FLOWME_ALPHA_TU_BACKEND==='memory',config=memory?null:readAlphaAuthConfig(env);
    if(!memory&&!config)return failure(503,'unavailable');
    if(request.method!=='POST'||url.search||request.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase()!=='application/json')return failure(400,'invalid');
    if(!(memory?localFixtureOrigin(env,url,request):alphaRequestOrigin(config!,request)))return failure(400,'origin-denied');
    const authorization=request.headers.get('authorization')??'';
    const match=fixture.exec(authorization);
    if(!/^Bearer [A-Za-z0-9_.-]{20,8192}$/.test(authorization)||(memory?!match:authorization.startsWith('Bearer tu-local-fixture.')))return failure(401,'unauthenticated');
    const body=await readTuJson(request);
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||!('kind' in body)||body.kind!=='backup')return failure(400,'invalid');
    const refused=await consentRefusal(env,request,fetcher);
    if(refused)return refused;
    // 읽기 수준 게이트 (Codex r4 FIX 1): the same floor as /api/alpha/tasks. An app below it cannot read a backup holding
    // 시간 조각 or the new fields (its file check stops with invalid-response), so it waits like its other requests and
    // keeps showing the newer-build notice; after a reload it downloads the whole backup. A trimmed "compatible" backup was
    // not chosen: it would look complete while leaving out rows, and restoring it later would lose them.
    if(tuReadLevel(request.headers)<readTuReadGate(env).minRead)
      return Response.json({ok:false,reason:'unavailable'},{status:503,headers:{...headers,'X-FlowMe-TU-Gate':'read-level'}});
    try{
      let value:unknown,owner:string;
      if(memory&&match){
        owner=match[1];if(!local&&(await import('./memory-backend')).localTuBackend.accountErased(owner))return failure(401,'unauthenticated');
        value=(local??(await import('./backup-memory')).memoryBackupV2)(owner);
      }else{
        if(!config)return failure(503,'unavailable');
        const signal=AbortSignal.timeout(30_000);
        const call=(path:string,payload?:object)=>fetcher(config.url+path,{method:payload?'POST':'GET',cache:'no-store',redirect:'error',signal,
          headers:{apikey:config.publishableKey,Authorization:authorization,'Content-Type':'application/json'},...(payload?{body:JSON.stringify(payload)}:{})});
        const session=await call('/auth/v1/user');
        if(!session.ok)return upstream(session.status);
        const user=await session.json();
        if(typeof user?.id!=='string'||!uuid.test(user.id)||user.is_anonymous!==false)return failure(401,'unauthenticated');
        owner=user.id;
        // 날짜 미정 일정 보관 (묶음 A): a level-4 app's backup holds tu_anchor_series_v1 (flowme_tu_backup_v2).
        const result=await call('/rest/v1/rpc/flowme_tu_backup_'+(seriesReadOpen(readTuReadGate(env),tuReadLevel(request.headers))?'v2':'v1'),{});
        if(!result.ok)return upstream(result.status);
        const reply=await result.json();
        if(reply?.ok===false&&reply.reason==='unauthenticated')return failure(401,'unauthenticated');
        if(reply?.ok!==true||reply.subject!==owner)return failure(503,'unavailable');
        value=reply.value;
      }
      // A whole-account file can pass Vercel's 4.5 MB buffered-response limit; a streamed body is exempt.
      return isBackupDocument(value,owner)?streamedJson({ok:true,value},{headers}):failure(503,'unavailable');
    }catch{return failure(503,'unavailable');}
  };
}

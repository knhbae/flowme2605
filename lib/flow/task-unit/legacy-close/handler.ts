import {consentRefusal} from '../server/consent-handler';
import {readAlphaAuthConfig} from '../../integrated-poc/alpha-auth/config';
import {alphaRequestOrigin} from '../../integrated-poc/alpha-server/request-origin';
import {localFixtureOrigin} from '../server/tasks-handler';
import {readTuJson} from '../server/validate-batch';
import {legacyCloseActive} from './gate';
import { streamedJson } from '../server/streamed-json';

type Env=Record<string,string|undefined>;
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const deny=(reason:string,status:number)=>Response.json({ok:false,reason},{headers,status});
type Fixture=(owner:string)=>Promise<string|null>;
async function syntheticOriginal(owner:string){
  const {localMigrationRepository}=await import('../server/migration-memory');
  const result=await localMigrationRepository(owner).read('source');
  if(!result.ok)return null;
  const {account,revision}=result.value as {account:{space:unknown};revision:number};
  return JSON.stringify({schema:'flowme-alpha-account/1',ownerId:owner,revision,space:account.space,source:{schema:'flowme-integrated-product-poc/1',actorId:owner,revision},legacyUndo:[],legacyReceipts:[]});
}
export function createLegacyOriginalHandler(env:Env,fetcher:typeof fetch=fetch,fixture:Fixture=syntheticOriginal){
  return async(request:Request)=>{
    if(!await legacyCloseActive(env,request.headers,fetcher))return new Response(null,{status:404,headers});
    const url=new URL(request.url),memory=env.FLOWME_ALPHA_TU_BACKEND==='memory',config=memory?null:readAlphaAuthConfig(env);
    if(request.method!=='POST'||url.search||request.headers.get('content-type')?.split(';')[0].trim()!=='application/json')return deny('invalid',400);
    if(!(memory?localFixtureOrigin(env,url,request):config&&alphaRequestOrigin(config,request)))return deny('origin-denied',400);
    const auth=request.headers.get('authorization');if(!auth||!/^Bearer [A-Za-z0-9_.-]{20,8192}$/.test(auth))return deny('unauthenticated',401);
    const body=await readTuJson(request);
    if(!body||typeof body!=='object'||Object.keys(body).length!==1||!('kind' in body)||body.kind!=='original')return deny('invalid',400);
    const refused=await consentRefusal(env,request,fetcher,'preview-read');
    if(refused)return refused;
    try{
      let raw:string|null,owner:string;
      if(memory){
        const found=/^Bearer tu-local-fixture\.(00000000-0000-4000-8000-[0-9a-f]{12})$/.exec(auth);if(!found)return deny('unauthenticated',401);
        owner=found[1];raw=await fixture(owner);
      }else{
        if(!config||auth.startsWith('Bearer tu-local-fixture.'))return deny('unauthenticated',401);
        const options={cache:'no-store' as const,redirect:'error' as const,signal:AbortSignal.timeout(10000),
          headers:{apikey:config.publishableKey,Authorization:auth,'Content-Type':'application/json'}};
        const authResult=await fetcher(config.url+'/auth/v1/user',options);if(!authResult.ok){
          const forbidden=[401,403].includes(authResult.status);
          return deny(forbidden?'unauthenticated':'unavailable',forbidden?401:503);
        }
        const user=await authResult.json();if(user?.is_anonymous!==false||!/^([0-9a-f]{8}-)(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(user?.id))return deny('unauthenticated',401);
        owner=user.id;
        const res=await fetcher(config.url+'/rest/v1/rpc/flowme_tu_legacy_original_v1',{...options,method:'POST',body:'{}'});
        if(!res.ok)return deny([401,403].includes(res.status)?'unauthenticated':'unavailable',[401,403].includes(res.status)?401:503);
        raw=await res.json();
      }
      if(raw===null)return deny('no-source',404);
      if(typeof raw!=='string'||JSON.parse(raw)?.ownerId!==owner)return deny('unavailable',503);
      // The old-screen original is the whole account text, which can pass Vercel's 4.5 MB buffered limit.
      return streamedJson({ok:true,value:{owner,raw}},{headers});
    }catch{return deny('unavailable',503);}
  };
}

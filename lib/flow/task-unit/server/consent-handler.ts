import {createHmac} from 'node:crypto';
import {consentEnabled,readAlphaAuthConfig} from '../../integrated-poc/alpha-auth/config';
import {alphaRequestOrigin} from '../../integrated-poc/alpha-server/request-origin';
import {canonicalJson} from '../../integrated-poc/alpha-persistence/json';
import {isConsentRequest,isConsentState,type ConsentRequest} from '../consent';
import {localFixtureOrigin} from './fixture-origin';
import {readTuJson} from './validate-batch';
import {uuid} from './account-proof';

type Env=Record<string,string|undefined>;
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const failure=(status:number,reason:string)=>Response.json({ok:false,reason},{status,headers});
const denied=()=>failure(403,'consent-required');
const unavailable=()=>failure(503,'unavailable');

async function resolveConsent(env:Env, request:Request, body:ConsentRequest, fetcher:typeof fetch){
  const auth=request.headers.get('authorization')??'';
  if(env.FLOWME_ALPHA_TU_BACKEND==='memory'){
    if(!localFixtureOrigin(env,new URL(request.url),request))return failure(400,'origin-denied');
    const fixture=/^Bearer tu-local-fixture\.(00000000-0000-4000-8000-[a-f0-9]{12})$/.exec(auth);
    if(!fixture)return failure(401,'unauthenticated');
    const {memoryConsent}=await import('./consent-memory');
    return memoryConsent(fixture[1],body)??denied();
  }
  const config=readAlphaAuthConfig(env);
  if(!config)return unavailable();
  if(!alphaRequestOrigin(config,request))return failure(400,'origin-denied');
  if(!/^Bearer [A-Za-z0-9_.-]{20,8192}$/.test(auth)||auth.startsWith('Bearer tu-local-fixture.'))return failure(401,'unauthenticated');
  const signal=AbortSignal.timeout(15000);
  const call=async(path:string,payload?:object)=>{
    const response=await fetcher(config.url+path,{method:payload?'POST':'GET',cache:'no-store',redirect:'error',signal,
      headers:{apikey:config.publishableKey,Authorization:auth,'Content-Type':'application/json'},
      ...(payload?{body:JSON.stringify(payload)}:{})});
    if(!response.ok)throw response;
    return response.json();
  };
  const user=await call('/auth/v1/user');
  if(!uuid(user?.id)||user.is_anonymous!==false)return failure(401,'unauthenticated');
  const signing=env.FLOWME_ALPHA_M3_SIGNING_KEY;
  if(!signing || !/^[a-f0-9]{64}$/.test(signing))return unavailable();
  const key=Buffer.from(signing,'hex');
  const raw=canonicalJson({...body,issued:Date.now()});
  const proof=createHmac('sha256',key).update(user.id+'\nflowme-consent/1\n'+raw).digest('hex');
  const state=await call('/rest/v1/rpc/flowme_consent_v1',{input_text:raw,proof});
  return isConsentState(state)?state:unavailable();
}

function failed(error:unknown) {
  return error instanceof Response && [401,403].includes(error.status)?failure(401,'unauthenticated'):unavailable();
}

export function createConsentHandler(env:Env,fetcher:typeof fetch=fetch) {
  return async(request:Request)=>{
    if(!consentEnabled(env))return new Response(null,{status:404,headers});
    try{
      if(request.method!=='POST'||new URL(request.url).search||request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')
        return failure(400,'invalid');
      const body=await readTuJson(request,512);
      if(!isConsentRequest(body))return failure(400,'invalid');
      const state=await resolveConsent(env,request,body,fetcher);
      if(state instanceof Response)return state;
      if((body.kind==='accept'&&state!=='accepted')||(body.kind==='lock'&&state!=='locked'))return denied();
      return Response.json({ok:true,state},{headers});
    }catch(error){return failed(error);}
  };
}

// No body reads, identity lookup or new upstream dependency when the switch is off.
export async function consentRefusal(env:Env,request:Request,fetcher:typeof fetch=fetch):Promise<Response|null>{
  if(!consentEnabled(env))return null;
  try{
    const state=await resolveConsent(env,request,{kind:'status'},fetcher);
    return state instanceof Response?state:state==='accepted'?null:denied();
  }catch(error){return failed(error);}
}

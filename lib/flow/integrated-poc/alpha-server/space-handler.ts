import {readAlphaAuthConfig} from '../alpha-auth/config';
import {alphaRequestOrigin} from './request-origin';
import {consentRefusal} from '../../task-unit/server/consent-handler';
import {readTuJson} from '../../task-unit/server/validate-batch';

const account='/rest/v1/flowme_alpha_accounts?select=account';
const allowed=new Set([account,'/rest/v1/rpc/flowme_alpha_open_account_v1',
  '/rest/v1/rpc/flowme_alpha_social_open_v1','/rest/v1/rpc/flowme_alpha_social_read_v1',
  '/rest/v1/rpc/flowme_alpha_read_full_v2','/rest/v1/rpc/flowme_alpha_read_probe_v2']);
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Type':'application/json'};
const fail=(status:number)=>Response.json({ok:false},{headers,status});

// Only the fixed, argument-free operations used by the old editor, with the original bearer.
export function createSpaceHandler(env:Record<string,string|undefined>,fetcher:typeof fetch=fetch){
  return async(request:Request)=>{
    const config=readAlphaAuthConfig(env);
    if(!config||env.FLOWME_ALPHA_TU_BACKEND==='memory')return fail(503);
    if(request.method!=='POST'||!alphaRequestOrigin(config,request)||new URL(request.url).search||
        request.headers.get('content-type')?.split(';')[0]!=='application/json')return fail(400);
    const authorization=request.headers.get('authorization')??'';
    if(!/^Bearer [A-Za-z0-9_.-]{20,8192}$/.test(authorization)||authorization.startsWith('Bearer tu-local-fixture.'))return fail(401);
    const body=await readTuJson(request,160);
    if(!body||typeof body!=='object'||Object.keys(body).length!==1||!('path' in body)||
        typeof body.path!=='string'||!allowed.has(body.path))return fail(400);
    const refused=await consentRefusal(env,request,fetcher);
    if(refused)return refused;
    try{
      const response=await fetcher(config.url+body.path,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{apikey:config.publishableKey,authorization,'Content-Type':'application/json'},
        ...(body.path===account?{method:'GET'}:{method:'POST',body:'{}'})});
      return new Response(response.body,{status:response.status,headers});
    }catch{return fail(503);}
  };
}

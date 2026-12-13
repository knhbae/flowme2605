import {consentRefusal} from './consent-handler';
import { createHmac } from 'node:crypto';
import { readAlphaAuthConfig } from '../../integrated-poc/alpha-auth/config';
import { alphaRequestOrigin } from '../../integrated-poc/alpha-server/request-origin';
import { migrationText, type MigrationResponse } from '../migration/session';
import { localFixtureOrigin } from './tasks-handler';
import { validMigrationRequest } from './migration-request';
import { readTuJson } from './validate-batch';
import { runMigration, type MigrationRepository } from './migration-service';
import { legacyCloseActive } from '../legacy-close/gate';
import { oldScreenClosed } from '../alpha-routes';
import { timeBlocksGateOn } from './read-gate';
import { streamedJson } from './streamed-json';

type Env=Record<string,string|undefined>;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const bad=(reason:string,status:number)=>Response.json({ok:false,reason},{headers,status});
const failed=(reason:string)=>({ok:false as const,reason});
const uid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const readNames={source:'source',info:'info',archive:'archive',changes:'changes'} as const;
/** accountCheck: the old app's entry check treats an RPC 401/403 as an outage. A permission or RLS error there is
 * not a logout, and signing in again would not clear it. The identity step and an RPC 'unauthenticated' body stay 401. */
export function createMigrationHandler(env:Env,fetcher:typeof fetch=fetch,fixture?: (owner:string,legacyClosed:boolean)=>MigrationRepository,options:{accountCheck?:boolean}={}) {
  return async(request:Request,expectedOwner?:string):Promise<Response>=>{
    if(env.FLOWME_ALPHA_TU!=='enabled')return new Response(null,{status:404,headers});
    const url=new URL(request.url), memory=env.FLOWME_ALPHA_TU_BACKEND==='memory',config=memory?null:readAlphaAuthConfig(env);
    if(!memory&&!config)return bad('unavailable',503);
    if(request.method!=='POST'||url.search||request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return bad('invalid',400);
    if(!(memory?localFixtureOrigin(env,url,request):alphaRequestOrigin(config!,request)))return bad('origin-denied',400);
    const authorization=request.headers.get('authorization');
    if(!authorization||!/^Bearer [A-Za-z0-9_.-]{20,8192}$/.test(authorization))return bad('unauthenticated',401);
    const body=await readTuJson(request);
    if(!validMigrationRequest(body))return bad('invalid',400);
    if(!['source','info','archive','changes'].includes(body.kind)){
      const refused=await consentRefusal(env,request,fetcher);
      if(refused)return refused;
    }
    // 11/23: with the old screen closed no account goes back to it, whatever its return window says. Moving forward stays.
    if(body.kind==='return'&&oldScreenClosed(env))return bad('return-closed',409);
    // 시간 조각 (Codex r2 FIX 3): a return and the re-move after it hard-delete the tasks, and the FK takes their blocks.
    // While block writes may be on, no account goes back, even if the old screen were opened again.
    if(body.kind==='return'&&timeBlocksGateOn(env))return bad('return-closed',409);
    try {
      let repo:MigrationRepository,owner:string;
      if(memory){
        const match=/^Bearer tu-local-fixture\.(00000000-0000-4000-8000-[0-9a-f]{12})$/.exec(authorization);
        if(!match)return bad('unauthenticated',401);
        owner=match[1];if(expectedOwner!==undefined&&owner!==expectedOwner)return bad('unauthenticated',401);
        repo=(fixture??(await import('./migration-memory')).localMigrationRepository)(owner,await legacyCloseActive(env,request.headers));
      } else {
        if(!config||authorization.startsWith('Bearer tu-local-fixture.'))return bad('unauthenticated',401);
        const call=(path:string,payload?:object)=>fetcher(config.url+path,{method:payload?'POST':'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000),
          headers:{apikey:config.publishableKey,Authorization:authorization,'Content-Type':'application/json'},...(payload?{body:JSON.stringify(payload)}:{})});
        const auth=await call('/auth/v1/user');
        if(!auth.ok)return bad(auth.status===401||auth.status===403?'unauthenticated':'unavailable',auth.status===401||auth.status===403?401:503);
        const user=await auth.json();
        if(!uid.test(user?.id)||user.is_anonymous!==false)return bad('unauthenticated',401);
        owner=user.id;if(expectedOwner!==undefined&&owner!==expectedOwner)return bad('unauthenticated',401);
        async function rpc(name:string,payload:object):Promise<MigrationResponse<unknown>>{
          const response=await call('/rest/v1/rpc/flowme_tu_migrate_'+name+'_v1',payload);
          if(!response.ok)return failed(!options.accountCheck&&(response.status===401||response.status===403)?'unauthenticated':'unavailable');
          const reply=await response.json();
          return reply?.ok===true&&Object.hasOwn(reply,'value')||reply?.ok===false&&typeof reply.reason==='string'?reply:failed('unavailable');
        }
        function signed(kind:'commit'|'action',input:unknown){
          const signingKey=env.FLOWME_ALPHA_M3_SIGNING_KEY;
          if(!signingKey||!/^[0-9a-f]{64}$/.test(signingKey))return Promise.resolve(failed('signing-config'));
          const raw=migrationText(input);
          const proof=createHmac('sha256',Buffer.from(signingKey,'hex')).update(user.id+'\nflowme-tu-migrate-'+kind+'/1\n'+raw).digest('hex');
          return rpc(kind,kind==='commit'?{commit_text:raw,proof}:{action_text:raw,proof});
        }
        repo={read:kind=>rpc('read',{action:readNames[kind]}),commit:input=>signed('commit',input),action:input=>signed('action',input)};
      }
      const reply=await runMigration(body,repo);
      // This single-owner recovery exception is opt-in on the server. Never expose its configured identifier.
      if(body.kind==='source' && reply.ok && reply.value && typeof reply.value==='object' &&
        uid.test(owner) && env.FLOWME_TU_MIGRATION_UNREAD_DEVICE_OWNER===owner)
        return streamedJson({ok:true,value:{...reply.value,canProceedWithUnreadDevice:true}},{headers});
      // source, archive and changes carry the whole old-screen account, which can pass Vercel's 4.5 MB buffered limit.
      return streamedJson(reply,{headers,status:reply.ok?200:reply.reason==='unauthenticated'?401:reply.reason==='unavailable'||reply.reason==='signing-config'?503:409});
    } catch {return bad('unavailable',503);}
  };
}

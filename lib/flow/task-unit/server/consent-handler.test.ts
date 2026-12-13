import {createSpaceHandler} from '../../integrated-poc/alpha-server/space-handler';
import {createLegacyOriginalHandler} from '../legacy-close/handler';
import {createBackupHandler} from './backup-handler';
import {createMigrationHandler} from './migration-handler';
import {createAccountHandler} from './account-handler';
import {createFirstCutHandler} from './first-cut';
import {createFlowHandler} from './flow-handler';
import {createFlowNotesHandler} from './flow-notes-handler';
import {createPasteSplitHandler} from './split-ai-handler';
import {createTuPushHandler} from './push-handler';
import {accountEntry} from './account-entry';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {readAlphaAuthConfig} from '../../integrated-poc/alpha-auth/config';
import {ALPHA_ENVIRONMENT_POLICY} from '../../integrated-poc/alpha-persistence/environment';
import {acceptance,forgetSignup,rememberSignup,signupPending} from '../consent';
import {newBatchId,newCmdId,newDeviceId,newOpId,newTaskId} from '../model/ids';
import {createTuTasksHandler} from './tasks-handler';
import {createConsentHandler,consentRefusal} from './consent-handler';
import {localTuBackend} from './memory-backend';
import {syntheticConsent} from './consent-memory';
import {localMigrationMemory} from './migration-memory';

const local={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_BACKEND:'memory',FLOWME_ALPHA_STAGE:'development'};
const on={...local,CONSENT_GATE:'on'};
const noNetwork:typeof fetch=async()=>{throw Error('external request');};
const origin='http://localhost:3104';
const project=ALPHA_ENVIRONMENT_POLICY.developmentProject;
const remote={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_STAGE:'development',FLOWME_ALPHA_ENABLED:'development-only',
  FLOWME_ALPHA_PROJECT_REF:project,FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',
  FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback',FLOWME_ALPHA_M3_SIGNING_KEY:randomBytes(32).toString('hex'),
  FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_'+randomUUID()};
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const req=(owner:string,body:unknown,auth='Bearer tu-local-fixture.'+owner)=>new Request(origin+'/api/alpha/consent',
  {method:'POST',headers:{authorization:auth,origin,'content-type':'application/json'},body:JSON.stringify(body)});
const consent=createConsentHandler(on,noNetwork);
const tasks=createTuTasksHandler(on,noNetwork);
const status=async(owner:string)=>(await (await consent(req(owner,{kind:'status'}))).json()).state;
const start={kind:'start'};
function apply(){
  return {kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,batchId:newBatchId(),deviceId:newDeviceId(),cursor:0,
    commands:[{cmdId:newCmdId(),ops:[{kind:'task.put',opId:newOpId(),id:newTaskId(),at:Date.now(),
      row:{title:'합성 할 일',do_unit:'day',do_date:'2099-04-19',sort_key:'K'}}]}]}};
}

test('OFF and unset preserve auth config, direct start/open/apply and no consent RPC',async()=>{
  for(const [i,value] of [undefined,'off','0'].entries()){
    const env={...local,CONSENT_GATE:value},owner=id(4300+i);
    assert.deepEqual(readAlphaAuthConfig({...remote,CONSENT_GATE:value}),readAlphaAuthConfig(remote));
    assert.equal(readAlphaAuthConfig({...remote,CONSENT_GATE:value})?.consentGate,undefined);
    const handler=createTuTasksHandler(env,noNetwork);
    assert.equal((await createConsentHandler(env,noNetwork)(req(owner,acceptance()))).status,404);
    assert.equal(await consentRefusal(env,req(owner,start),noNetwork),null);
    for(const body of [start,{kind:'open'},apply()])assert.equal((await (await handler(req(owner,body))).json()).ok,true);
    assert.equal(syntheticConsent.has(owner),false);
  }
});

test('ON: no space without both assertions, only the four allowed fields, idempotent replay, no other owner',async()=>{
  const owner=id(4310),other=id(4311);
  assert.equal(await status(owner),'new');
  for(const body of [{kind:'accept'},{...acceptance(),ageOk:false},{...acceptance(),terms:false},{...acceptance(),termsVersion:'2판'},
    {...acceptance(),accountId:other},{...acceptance(),birthdate:'not-collected'},{kind:'lock',owner}]){
    assert.equal((await consent(req(owner,body))).status,400);
  }
  assert.equal((await tasks(req(owner,start))).status,428);
  assert.equal((await tasks(req(owner,{kind:'open'}))).status,428);
  assert.equal((await consent(req(owner,acceptance()))).status,200);
  const row=syntheticConsent.get(owner)!;
  assert.deepEqual(row,{accountId:owner,ageOk:true,termsVersion:'1판',recordedAt:new Date(row.recordedAt).toISOString()});
  assert.equal((await consent(req(owner,acceptance()))).status,200);
  assert.equal(syntheticConsent.get(owner),row);
  assert.equal((await (await tasks(req(owner,start))).json()).value.exists,true);
  assert.equal((await tasks(req(other,start))).status,428);
  assert.equal(await status(owner),'accepted');
  assert.equal((await consent(req(owner,{kind:'lock'}))).status,409);
});

test('only the existing account sheet can preview, a lock closes every path without changing rows',async()=>{
  const owner=id(4320),off=createTuTasksHandler(local,noNetwork);
  await off(req(owner,start));await off(req(owner,apply()));
  const preview=(body:unknown)=>{
    const r=req(owner,body);r.headers.set('X-FlowMe-Consent-Preview','1');return r;
  };
  const pull={kind:'pull',cursor:0,max:500};
  const before=(await (await off(req(owner,pull))).json()).value.rows.tasks;
  assert.equal(await status(owner),'existing');
  assert.equal(before.length,1);
  assert.deepEqual((await (await tasks(preview(pull))).json()).value.rows.tasks,before);
  assert.equal((await tasks(preview(start))).status,428);
  assert.equal((await tasks(preview(apply()))).status,428);
  assert.equal((await tasks(req(owner,pull))).status,428);
  assert.equal((await consent(req(owner,{kind:'lock'}))).status,200);
  assert.equal(await status(owner),'locked');
  assert.equal(syntheticConsent.get(owner)?.termsVersion,null);
  assert.equal((await consent(req(owner,acceptance()))).status,423);
  for(const body of [start,{kind:'open'},pull,{kind:'lookup',batchId:newBatchId()},apply()]){
    const result=await tasks(preview(body));
    assert.equal(result.status,423);
    assert.deepEqual(await result.json(),{ok:false,reason:'consent-locked'});
  }
  assert.deepEqual((await (await off(req(owner,pull))).json()).value.rows.tasks,before);
  assert.equal((await (await off(req(owner,apply()))).json()).ok,true);
  assert.equal(await status(owner),'locked');
  assert.equal(localTuBackend.accountErased(owner),false);
});

test('legacy source or a space created on another device makes an account existing',async()=>{
  const owner=id(4),source=localMigrationMemory().source.get(owner);
  assert.ok(source);assert.equal(await status(owner),'existing');
  assert.equal(localMigrationMemory().source.get(owner),source);
  const other=id(4322);
  assert.equal(await status(other),'new');
  await createTuTasksHandler(local,noNetwork)(req(other,start));
  assert.equal(await status(other),'existing');
});

test('declining leaves an empty login new on re-entry, without a lock, decision or space',async()=>{
  const owner=id(4330);
  assert.equal(await status(owner),'new');
  assert.equal((await consent(req(owner,{kind:'lock'}))).status,409);
  assert.equal((await tasks(req(owner,start))).status,428);
  assert.equal((await tasks(req(owner,{kind:'open'}))).status,428);
  assert.equal(await status(owner),'new');
  assert.equal(localTuBackend.accountErased(owner),false);
  assert.equal(syntheticConsent.has(owner),false);
  assert.equal(localMigrationMemory().source.has(owner),false);
  assert.equal((await consent(req(owner,acceptance()))).status,200);
  assert.equal((await (await tasks(req(owner,start))).json()).value.exists,true);
});

test('old cancellation requests fail validation before any upstream call even with account erasure enabled',async()=>{
  const owner=id(4331),body={kind:'cancel-signup'};
  let calls=0;
  const unexpected:typeof fetch=async()=>{calls++;throw Error('unexpected upstream call');};
  for(const env of [local,remote]){
    const handler=createConsentHandler({...env,CONSENT_GATE:'on',FLOWME_ALPHA_TU_ACCOUNT_DELETE:'enabled'},unexpected);
    const response=await handler(req(owner,body,env===local?undefined:'Bearer '+randomUUID()));
    assert.equal(response.status,400);
    assert.equal((await response.json()).reason,'invalid');
  }
  assert.equal(calls,0);
  assert.equal(localTuBackend.accountErased(owner),false);
  assert.equal(syntheticConsent.has(owner),false);
});

test('email hint is short-lived, owner-bound, consumed and never authoritative on server',async()=>{
  const map=new Map<string,string>();
  const storage={setItem:(k:string,v:string)=>map.set(k,v),getItem:(k:string)=>map.get(k)??null,removeItem:(k:string)=>map.delete(k)} as unknown as Storage;
  const owner=id(4335);
  rememberSignup(storage,owner,500);
  assert.equal(signupPending(storage,owner,501),true);
  assert.equal(signupPending(storage,owner,499),false);
  assert.equal(signupPending(storage,owner,3600500),false);
  assert.equal(signupPending(storage,id(4336),501),false);
  assert.equal((await tasks(req(owner,start))).status,428);
  forgetSignup(storage,owner);
  assert.equal(signupPending(storage,owner,501),false);
});

test('synthetic boundary and unavailable consent service fail closed before start or apply',async()=>{
  const owner=id(4340);
  const bad=req(owner,acceptance());bad.headers.set('origin','https://example.invalid');
  assert.equal((await consent(bad)).status,400);
  assert.equal((await consent(req(owner,acceptance(),'Bearer '+randomUUID()))).status,401);
  const calls:string[]=[];
  const mock:typeof fetch=async input=>{
    const url=new URL(String(input));calls.push(url.pathname);
    return Response.json(url.pathname==='/auth/v1/user'?{id:owner,is_anonymous:false}:{state:'accepted'});
  };
  const handler=createTuTasksHandler({...remote,CONSENT_GATE:'on'},mock);
  for(const body of [start,apply()])assert.equal((await handler(req(owner,body,'Bearer '+randomUUID()))).status,503);
  assert.deepEqual(calls,Array(2).fill(['/auth/v1/user','/rest/v1/rpc/flowme_consent_v1']).flat());
});

test('status, acceptance and existing-user lock use only the signed consent RPC and reject unknown states',async()=>{
  const owner=id(4345),auth='Bearer '+randomUUID(),key=Buffer.from(remote.FLOWME_ALPHA_M3_SIGNING_KEY,'hex');
  const calls:string[]=[];
  let reply='new';
  const mock:typeof fetch=async(input,init)=>{
    const path=new URL(String(input)).pathname;
    if(path==='/auth/v1/user')return Response.json({id:owner,is_anonymous:false});
    assert.equal(path,'/rest/v1/rpc/flowme_consent_v1');
    const {input_text,proof}=JSON.parse(String(init?.body));
    assert.equal(proof,createHmac('sha256',key).update(owner+'\nflowme-consent/1\n'+input_text).digest('hex'));
    calls.push(JSON.parse(input_text).kind);
    return Response.json(reply);
  };
  const send=createConsentHandler({...remote,CONSENT_GATE:'on'},mock);
  for(const [body,state] of [[{kind:'status'},'new'],[acceptance(),'accepted'],[{kind:'lock'},'locked']] as const){
    reply=state;
    assert.deepEqual(await (await send(req(owner,body,auth))).json(),{ok:true,state});
  }
  reply='deleted';
  assert.equal((await send(req(owner,{kind:'status'},auth))).status,503);
  assert.deepEqual(calls,['status','accept','lock','status']);
});

test('every personal endpoint checks the same live status before accessing data',async()=>{
  const owner=id(4360);
  const env={...on,FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_TU_LEGACY_CLOSE:'approved',
    FLOWME_TU_FIXTURE_LEGACY_CLOSE:'approved-expired-reference'};
  await createTuTasksHandler(local,noNetwork)(req(owner,start));
  const calls:[(r:Request)=>Promise<Response>,string[]][]=[
    [createAccountHandler(env,noNetwork),['prepare','text','delete']],
    [createBackupHandler(env,noNetwork),['backup']],
    [createLegacyOriginalHandler(env,noNetwork),['original']],
    [createMigrationHandler(env,noNetwork),['source','info','archive','changes']],
    [createFirstCutHandler(env,noNetwork),['account','status']],
    [createFlowHandler(env,noNetwork),['list']],
    [createFlowNotesHandler(env,noNetwork,undefined,{write:true,public:true}),['mine']],
    [createTuPushHandler(env,noNetwork),['state']],
    [createPasteSplitHandler(env,{open:true,fetcher:noNetwork}),['split']],
  ];
  for(const expected of [428,423]){
    if(expected===423)await consent(req(owner,{kind:'lock'}));
    for(const [handle,kinds] of calls)for(const kind of kinds){
      const request=req(owner,{kind});
      request.headers.set('host',new URL(origin).host);
      const response=await handle(request);
      assert.equal(response.status,expected,kind);
      assert.deepEqual(await response.json(),{ok:false,reason:expected===423?'consent-locked':'consent-required'});
    }
    const entry=req(owner,{});entry.headers.set('X-Flowme-Owner',owner);
    assert.equal((await accountEntry(entry,env,noNetwork)).status,expected);
  }
});

test('old editor reads and creates reach only fixed endpoints after a live server check',async()=>{
  const owner=id(4361),auth='Bearer '+randomUUID(),events:string[]=[];
  let state='locked';
  const mock:typeof fetch=async input=>{
    const path=new URL(String(input)).pathname;
    events.push(path);
    return Response.json(path==='/auth/v1/user'?{id:owner,is_anonymous:false}:path.endsWith('flowme_consent_v1')?state:[]);
  };
  const handle=createSpaceHandler({...remote,CONSENT_GATE:'on'},mock);
  for(const path of ['/rest/v1/flowme_alpha_accounts?select=account','/rest/v1/rpc/flowme_alpha_open_account_v1',
    '/rest/v1/rpc/flowme_alpha_social_open_v1','/rest/v1/rpc/flowme_alpha_social_read_v1',
    '/rest/v1/rpc/flowme_alpha_read_probe_v2','/rest/v1/rpc/flowme_alpha_read_full_v2']){
    for(const [result,code] of [['existing',428],['locked',423],['accepted',200]] as const){
      state=result;events.length=0;
      assert.equal((await handle(req(owner,{path},auth))).status,code);
      assert.deepEqual(events,['/auth/v1/user','/rest/v1/rpc/flowme_consent_v1',...(code===200?[path.split('?')[0]]:[])]);
    }
  }
  events.length=0;
  assert.equal((await handle(req(owner,{path:'/rest/v1/rpc/unlisted'},auth))).status,400);
  assert.deepEqual(events,[]);
});

test('only identity failures signal auth, a denied consent RPC never requests token refresh',async()=>{
  const owner=id(4362);
  for(const identity of [false,true]){
    const mock:typeof fetch=async input=>!identity&&String(input).endsWith('/user')?
      Response.json({id:owner,is_anonymous:false}):new Response(null,{status:403});
    const result=await createTuTasksHandler({...remote,CONSENT_GATE:'on'},mock)(req(owner,start,'Bearer '+randomUUID()));
    assert.equal(result.status,identity?401:503);
  }
});

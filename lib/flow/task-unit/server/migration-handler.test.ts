import assert from 'node:assert/strict';
import { createHmac,randomBytes,randomUUID } from 'node:crypto';
import test from 'node:test';
import { ALPHA_ENVIRONMENT_POLICY } from '../../integrated-poc/alpha-persistence/environment';
import { migrationText } from '../migration/session';
import { createMigrationHandler } from './migration-handler';

const origin='http://localhost:3104', owner=randomUUID(), session='Bearer '+randomUUID();
const key=randomBytes(32).toString('hex'), project=ALPHA_ENVIRONMENT_POLICY.developmentProject;
const env={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_STAGE:'development',FLOWME_ALPHA_ENABLED:'development-only',
  FLOWME_ALPHA_PROJECT_REF:project,FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',
  FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback',FLOWME_ALPHA_M3_SIGNING_KEY:key};
function request(body:unknown,authorization=session,from=origin){
  return new Request(origin+'/api/alpha/tasks/migration',{method:'POST',headers:{authorization,origin:from,'content-type':'application/json'},body:JSON.stringify(body)});
}
test('an incomplete device scan can proceed only for one configured, authenticated owner',async()=>{
  const other=randomUUID(),value={sourceToken:'source',revision:1};
  for(const [current,allowed] of [[owner,owner],[other,owner],[owner,undefined],[owner,owner+','+other]] as const){
    const api=createMigrationHandler({...env,FLOWME_TU_MIGRATION_UNREAD_DEVICE_OWNER:allowed},async input=>
      new URL(String(input)).pathname==='/auth/v1/user'?Response.json({id:current,is_anonymous:false}):Response.json({ok:true,value}));
    const response=await (await api(request({kind:'source'}))).json();
    assert.deepEqual(response,{ok:true,value:current===allowed?{...value,canProceedWithUnreadDevice:true}:value});
    assert(!JSON.stringify(response).includes(owner));
  }
});
test('migration routes validate enrollment flag, browser origin and owner-shaped inputs before the first RPC',async()=>{
  let calls=0;
  const forbid=async()=>{calls++;throw Error('unexpected synthetic network');};
  assert.equal((await createMigrationHandler({...env,FLOWME_ALPHA_TU:undefined},forbid)(request({kind:'info'}))).status,404);
  const api=createMigrationHandler(env,forbid);
  assert.equal((await api(request({kind:'info',owner}))).status,400);
  assert.equal((await api(request({kind:'info'},session,'https://example.invalid'))).status,400);
  assert.equal((await api(request({kind:'info'},'Bearer tu-local-fixture.'+owner))).status,401);
  const local=createMigrationHandler({...env,FLOWME_ALPHA_TU_BACKEND:'memory'},forbid);
  assert.equal((await local(request({kind:'info'},session))).status,401);
  assert.equal(calls,0);
});
test('migration refuses expired and anonymous sessions before requesting account contents',async()=>{
  for(const response of [Response.json({},{status:403}),Response.json({id:owner,is_anonymous:true})]){
    const paths:string[]=[];
    const api=createMigrationHandler(env,async input=>{paths.push(new URL(String(input)).pathname);return response;});
    assert.equal((await api(request({kind:'source'}))).status,401);
    assert.deepEqual(paths,['/auth/v1/user']);
  }
});
test('migration action proof binds the exact serialized request and the authenticated owner',async()=>{
  const paths:string[]=[];
  const action={kind:'return',id:randomUUID(),expectedCursor:33,exportDigest:'a'.repeat(64)};
  const api=createMigrationHandler(env,async(input,init)=>{
    const path=new URL(String(input)).pathname;paths.push(path);
    assert.equal(init?.redirect,'error');assert.equal(init.cache,'no-store');
    assert.equal(new Headers(init.headers).get('Authorization'),session);
    if(path==='/auth/v1/user')return Response.json({id:owner,is_anonymous:false});
    assert.equal(path,'/rest/v1/rpc/flowme_tu_migrate_action_v1');
    const raw=migrationText(action),proof=createHmac('sha256',Buffer.from(key,'hex')).update(owner+'\nflowme-tu-migrate-action/1\n'+raw).digest('hex');
    assert.deepEqual(JSON.parse(String(init.body)),{action_text:raw,proof});
    return Response.json({ok:false,reason:'return-expired'});
  });
  const result=await api(request(action));
  assert.equal(result.status,409);assert.equal(result.headers.get('Cache-Control'),'no-store');
  assert.deepEqual(await result.json(),{ok:false,reason:'return-expired'});
  assert.equal(paths.length,2);
});
test('with the old screen closed no account returns to it; moving forward and reading stay open (11/23)',async()=>{
  const paths:string[]=[];
  const api=createMigrationHandler({...env,FLOWME_ALPHA_OLD_SCREEN:'closed'},async input=>{const path=new URL(String(input)).pathname;paths.push(path);
    return path==='/auth/v1/user'?Response.json({id:owner,is_anonymous:false}):Response.json({ok:true,value:{state:'moved'}});});
  const back=await api(request({kind:'return',id:randomUUID(),expectedCursor:1,exportDigest:'a'.repeat(64)}));
  assert.equal(back.status,409);assert.deepEqual(await back.json(),{ok:false,reason:'return-closed'});
  assert.deepEqual(paths,[],'refused before any network call');
  assert.equal((await api(request({kind:'info'}))).status,200);
});

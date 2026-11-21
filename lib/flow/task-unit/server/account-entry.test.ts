import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {ALPHA_ENVIRONMENT_POLICY} from '../../integrated-poc/alpha-persistence/environment';
import {accountEntry} from './account-entry';

const origin='http://localhost:3104',owner=randomUUID(),other=randomUUID(),authorization='Bearer '+randomUUID();
const project=ALPHA_ENVIRONMENT_POLICY.developmentProject;
const env={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_STAGE:'development',FLOWME_ALPHA_ENABLED:'development-only',
  FLOWME_ALPHA_PROJECT_REF:project,FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',
  FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback'};
function request(identity=owner,token=authorization){
  return new Request(origin+'/api/alpha/account',{headers:{origin,authorization:token,'X-Flowme-Owner':identity,'X-Flowme-Entry-Version':'2'}});
}
const unexpected=async()=>{throw Error('unexpected network');};

test('flag off lets the old app open without contacting an authentication or migration backend',async()=>{
  let reads=0;
  const result=await accountEntry(request(),{...env,FLOWME_ALPHA_TU:undefined},async()=>{reads++;throw Error();});
  assert.equal(result.status,204);assert.equal(await result.text(),'');assert.equal(reads,0);
});
test('only the verified active identity can read its entry state',async()=>{
  for(const identity of [{id:other,is_anonymous:false},{id:owner,is_anonymous:true}]){
    const paths:string[]=[];
    const result=await accountEntry(request(),env,async input=>{paths.push(new URL(String(input)).pathname);return Response.json(identity);});
    assert.equal(result.status,401);assert.deepEqual(paths,['/auth/v1/user']);assert.equal(await result.text(),'');
  }
  assert.equal((await accountEntry(request(owner,''),env,unexpected)).status,401);
});
test('verified accounts get an editor or their own read-only original according to the stored migration',async()=>{
  for(const [state,id,original] of [
    ['legacy',null,null],['returned','archive',null],
    ['moved','archive','/alpha/migration?view=archive'],['moved',null,'/alpha/original'],
  ] as const){
    const paths:string[]=[];
    const result=await accountEntry(request(),env,async(input,options)=>{
      const path=new URL(String(input)).pathname;paths.push(path);
      assert.equal(new Headers(options?.headers).get('authorization'),authorization);
      if(path==='/auth/v1/user')return Response.json({id:owner,is_anonymous:false});
      assert.deepEqual(JSON.parse(String(options?.body)),{action:'info'});
      return Response.json({ok:true,value:{state,id,epoch:1,cursor:0}});
    });
    assert.deepEqual(paths,['/auth/v1/user','/rest/v1/rpc/flowme_tu_migrate_read_v1']);
    assert.match(result.headers.get('cache-control')!,/no-store/);
    if(original){
      assert.equal(result.status,200);assert.deepEqual(await result.json(),{owner,state:'moved',heading:'새 화면으로 옮긴 계정입니다',archiveId:id,links:[
        {href:'/alpha',label:'새 화면 열기'},{href:original,label:'예전 글 보기'},
      ]});
    }else if(state==='legacy'){
      assert.equal(result.status,200);assert.deepEqual(await result.json(),{owner,state:'legacy',showWithEditor:true,heading:'새 화면으로 옮길 수 있어요',
        links:[{href:'/alpha/migration',label:'미리 보기'}]});
    }else{assert.equal(result.status,204);assert.equal(await result.text(),'');}
  }
});
test('unreadable or unknown state is a server-side observation failure, never a migrated-account receipt',async()=>{
  for(const upstream of [Response.json({ok:true,value:{state:'legacy'}}),Response.json({ok:true,value:{state:'legacy',id:'conflicting-archive',epoch:0,cursor:0}}),Response.json({ok:true,value:{state:'unknown',id:null,epoch:0,cursor:0}}),
    new Response(null,{status:503})]){
    const result=await accountEntry(request(),env,async input=>new URL(String(input)).pathname==='/auth/v1/user'
      ?Response.json({id:owner,is_anonymous:false}):upstream);
    assert.equal(result.status,503);assert.equal(await result.text(),'');
  }
});
test('a TU RPC 401/403 after a verified identity is an outage that opens the old editor, not a logout',async()=>{
  const reply=(rpc:Response,auth:Response=Response.json({id:owner,is_anonymous:false}))=>accountEntry(request(),env,async input=>
    new URL(String(input)).pathname==='/auth/v1/user'?auth.clone():rpc.clone());
  for(const status of [401,403]){
    const result=await reply(Response.json({code:'42501',message:'permission denied'},{status}));
    assert.equal(result.status,503,'RPC '+status);assert.equal(await result.text(),'');
  }
  // The identity step and an explicit unauthenticated RPC body still mean the session has ended.
  for(const status of [401,403])assert.equal((await reply(Response.json({ok:true,value:{state:'legacy',id:null,epoch:0,cursor:0}}),new Response(null,{status}))).status,401);
  assert.equal((await reply(Response.json({ok:false,reason:'unauthenticated'}))).status,401);
});
test('memory fixture verifies the expected identity and rejects non-loopback origins',async()=>{
  const fixture='00000000-0000-4000-8000-000000000001',token='Bearer tu-local-fixture.'+fixture;
  const memory={...env,FLOWME_ALPHA_TU_BACKEND:'memory'};
  const req=request(fixture,token);
  const result=await accountEntry(req,memory,unexpected);
  assert.equal(result.status,200);assert.equal((await result.json()).links[1].href,'/alpha/original');
  const previous=request(fixture,token);previous.headers.delete('X-Flowme-Entry-Version');
  const oldReply=await (await accountEntry(previous,memory,unexpected)).json();
  assert.deepEqual(oldReply.links.map((link:{href:string})=>link.href),['/alpha/tu','/alpha/tu/original']);
  assert.equal(oldReply.archiveId,undefined);assert.equal(oldReply.state,undefined);
  assert.equal((await accountEntry(request(other,token),memory,unexpected)).status,401);
  req.headers.set('origin','https://example.invalid');
  assert.equal((await accountEntry(req,memory,unexpected)).status,400);
});

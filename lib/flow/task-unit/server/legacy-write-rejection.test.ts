import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {createProgramData,createProgramEnvelope} from '../../integrated-poc/program-data';
import {ALPHA_COMMAND_SCHEMA} from '../../integrated-poc/alpha-persistence/contract';
import {ALPHA_ENVIRONMENT_POLICY} from '../../integrated-poc/alpha-persistence/environment';
import {captureAlphaAccount} from '../../integrated-poc/alpha-persistence/program-adapter';
import {createAlphaWritingRoute} from '../../integrated-poc/alpha-server/writing-route';

const origin='http://localhost:3104', project=ALPHA_ENVIRONMENT_POLICY.developmentProject;
const owner=randomUUID(), token='Bearer '+randomUUID();
const source=createProgramData(), space=source.spaces[source.activeActorId];
source.activeActorId=owner;
source.actors=[{id:owner,name:'합성',simulated:true}];
source.spaces={[owner]:space};
const {account}=captureAlphaAccount(createProgramEnvelope(source),owner,owner);
const command={schema:ALPHA_COMMAND_SCHEMA,kind:'undo-private',expectedRevision:0,requestId:'legacy-request',operationId:'previous'};
const unavailable={ok:false,reason:'unavailable'}, missing={ok:true,value:null};
const receipt={ok:true,value:{requestId:command.requestId,kind:'undo-private',changed:true,revision:1}};
function opened(state:string) {return {ok:true,value:{exists:true,state,epoch:1,seq:0,purgeFloor:0,schemaVersion:1,settings:{}}};}

async function submit(options:{flag?:string;approval?:string;closed?:unknown;state?:unknown;receipt?:unknown;status?:number;result?:unknown;lost?:boolean}) {
  const env={FLOWME_ALPHA_TU:options.flag,FLOWME_ALPHA_TU_LEGACY_CLOSE:options.approval,FLOWME_ALPHA_ENABLED:'development-only',FLOWME_ALPHA_STAGE:'development',
    FLOWME_ALPHA_PROJECT_REF:project,FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',
    FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback',
    FLOWME_ALPHA_M3_SIGNING_KEY:'0'.repeat(64)};
  const calls:string[]=[];
  const handle=createAlphaWritingRoute(env,async (url,init)=>{
    const path=new URL(String(url)).pathname;
    assert.equal(new Headers(init?.headers).get('authorization'),token);
    calls.push(path.split('/').at(-1)!);
    if(path==='/auth/v1/user')return Response.json({id:owner});
    if(path.endsWith('/flowme_alpha_accounts'))return Response.json([{account}]);
    if(path.endsWith('/flowme_alpha_execute_v1')){
      if(options.lost)throw Error('synthetic transport close');
      return Response.json(options.result??unavailable,{status:options.status??200});
    }
    if(path.endsWith('/flowme_tu_legacy_closed_v1'))return Response.json(options.closed??false);
    if(path.endsWith('/flowme_tu_open_v1')){
      assert.deepEqual(JSON.parse(String(init?.body)),{});
      return Response.json(options.state??opened('moved'));
    }
    assert.equal(path,'/rest/v1/rpc/flowme_alpha_lookup_v1');
    assert.deepEqual(JSON.parse(String(init?.body)),{request_id:command.requestId});
    return Response.json(options.receipt??missing);
  });
  const response=await handle(new Request(origin+'/api/alpha/account',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json',Authorization:token},body:JSON.stringify({kind:'execute',command})}));
  return {value:await response.json(),calls};
}
test('moved old writer is terminal only with same-owner moved state and no receipt for this command',async()=>{
  for(const status of [200,503]){
    const r=await submit({flag:'enabled',status});
    assert.deepEqual(r.value,{ok:false,reason:'invalid'});
    assert.deepEqual(r.calls,['user','flowme_alpha_accounts','flowme_alpha_execute_v1','flowme_tu_open_v1','flowme_alpha_lookup_v1']);
  }
});
test('legacy writer offline, returned, unverified and already receipted cases retain the original outcome',async()=>{
  for(const state of [opened('returned'),opened('legacy'),{ok:true,value:{state:'moved'}},unavailable]){
    const r=await submit({flag:'enabled',state});
    assert.deepEqual(r.value,unavailable);assert.equal(r.calls.includes('flowme_alpha_lookup_v1'),false);
  }
  for(const lookup of [receipt,unavailable,{ok:true,value:null,unexpected:1}])
    assert.deepEqual((await submit({flag:'enabled',receipt:lookup})).value,unavailable);
  for(const options of [{flag:'disabled'},{flag:'enabled',lost:true}]){
    const r=await submit(options);assert.deepEqual(r.value,unavailable);assert.equal(r.calls.length,3);
  }
});
test('successful write, revision conflict and expired session keep the legacy reply without an extra RPC',async()=>{
  const conflict={ok:false,reason:'revision-conflict'};
  for(const result of [receipt,conflict]){
    const r=await submit({flag:'enabled',result});assert.deepEqual(r.value,result);assert.equal(r.calls.length,3);
  }
  const denied=await submit({flag:'enabled',status:401});
  assert.deepEqual(denied.value,{ok:false,reason:'unauthenticated'});assert.equal(denied.calls.length,3);
});
test('global closure rejects an unresolved old-tab write for legacy or returned owners only after the missing-receipt proof',async()=>{
  for(const state of [opened('returned'),opened('legacy')]){
    const options={flag:'enabled',approval:'approved',closed:true,state};
    const blocked=await submit(options);
    assert.deepEqual(blocked.value,{ok:false,reason:'invalid'});
    assert.deepEqual(blocked.calls.slice(3),['flowme_tu_legacy_closed_v1','flowme_alpha_lookup_v1']);
    for(const closed of [false,{value:true},'true'])assert.deepEqual((await submit({...options,closed})).value,unavailable);
    assert.deepEqual((await submit({...options,receipt})).value,unavailable);
    const oldSuccess=await submit({...options,result:receipt});assert.deepEqual(oldSuccess.value,receipt);assert.equal(oldSuccess.calls.length,3);
  }
});

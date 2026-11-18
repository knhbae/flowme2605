import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {createProgramData,createProgramEnvelope} from '../../integrated-poc/program-data';
import {ALPHA_COMMAND_SCHEMA,type AlphaPrivateCommand} from '../../integrated-poc/alpha-persistence/contract';
import {createAlphaClient} from '../../integrated-poc/alpha-persistence/client';
import {isAccountForOwner} from '../../integrated-poc/alpha-auth/account-access';
import {textWorkspaceModel} from '../../integrated-poc/text-workspace';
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
const command:AlphaPrivateCommand={schema:ALPHA_COMMAND_SCHEMA,kind:'undo-private',expectedRevision:0,requestId:'legacy-request',operationId:'previous'};
const unavailable={ok:false,reason:'unavailable'}, missing={ok:true,value:null};
const receipt={ok:true,value:{requestId:command.requestId,kind:'undo-private',changed:true,revision:1}};
function writeState(state:string) {return {ok:true,value:state};}

async function submit(options:{flag?:string;capacity?:string;approval?:string;closed?:unknown;state?:unknown;receipt?:unknown;status?:number;result?:unknown;lost?:boolean},sent:AlphaPrivateCommand=command) {
  const env={FLOWME_ALPHA_TU:options.flag,FLOWME_ALPHA_M3_CAPACITY:options.capacity,FLOWME_ALPHA_TU_LEGACY_CLOSE:options.approval,FLOWME_ALPHA_ENABLED:'development-only',FLOWME_ALPHA_STAGE:'development',
    FLOWME_ALPHA_PROJECT_REF:project,FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',
    FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback',
    FLOWME_ALPHA_M3_SIGNING_KEY:'0'.repeat(64)};
  const calls:string[]=[];
  let diagnosticSignal:AbortSignal|null|undefined;
  const handle=createAlphaWritingRoute(env,async (url,init)=>{
    const path=new URL(String(url)).pathname;
    assert.equal(new Headers(init?.headers).get('authorization'),token);
    calls.push(path.split('/').at(-1)!);
    if(path==='/auth/v1/user')return Response.json({id:owner});
    if(path.endsWith('/flowme_alpha_accounts'))return Response.json([{account}]);
    if(path.endsWith('/flowme_alpha_execute_v1')||path.endsWith('/flowme_alpha_capacity_m3_v1')){
      if(options.lost)throw Error('synthetic transport close');
      return Response.json(options.result??unavailable,{status:options.status??200});
    }
    if(path.endsWith('/flowme_tu_legacy_closed_v1'))return Response.json(options.closed??false);
    if(path.endsWith('/flowme_tu_migrate_read_v1')){
      assert.ok(init?.signal);diagnosticSignal=init.signal;
      assert.deepEqual(JSON.parse(String(init?.body)),{action:'legacy-write-state'});
      return Response.json(options.state??writeState('moved'));
    }
    assert.equal(path,'/rest/v1/rpc/flowme_alpha_lookup_v1');
    if(diagnosticSignal)assert.equal(init?.signal,diagnosticSignal);
    assert.deepEqual(JSON.parse(String(init?.body)),{request_id:sent.requestId});
    return Response.json(options.receipt??missing);
  });
  const response=await handle(new Request(origin+'/api/alpha/account',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json',Authorization:token},body:JSON.stringify({kind:'execute',command:sent})}));
  return {value:await response.json(),calls};
}
test('moved old writer is terminal only with same-owner moved state and no receipt for this command',async()=>{
  for(const status of [200,503]){
    const r=await submit({flag:'enabled',status});
    assert.deepEqual(r.value,{ok:false,reason:'invalid'});
    assert.deepEqual(r.calls,['user','flowme_alpha_accounts','flowme_alpha_execute_v1','flowme_tu_migrate_read_v1','flowme_alpha_lookup_v1']);
  }
});
test('a checkpoint writer stops at the first TU005 refusal and does not start another phase',async()=>{
  const r=await submit({capacity:'checkpoint-v1',flag:'enabled',status:400,result:{code:'TU005'}});
  assert.deepEqual(r.value,{ok:false,reason:'invalid'});
  assert.deepEqual(r.calls,['user','flowme_alpha_accounts','flowme_alpha_capacity_m3_v1']);
});
test('legacy writer offline, returned, unverified and already receipted cases retain the original outcome',async()=>{
  for(const state of [writeState('unblocked'),{ok:true,value:{state:'moved'}},unavailable]){
    const r=await submit({flag:'enabled',state});
    assert.deepEqual(r.value,unavailable);assert.equal(r.calls.includes('flowme_alpha_lookup_v1'),false);
  }
  for(const lookup of [receipt,unavailable,{ok:true,value:null,unexpected:1}])
    assert.deepEqual((await submit({flag:'enabled',receipt:lookup})).value,unavailable);
  const lost=await submit({flag:'enabled',lost:true});assert.deepEqual(lost.value,unavailable);assert.equal(lost.calls.length,3);
});
test('a disabled or absent TU flag returns the original ambiguous failure with zero diagnostic requests',async()=>{
  for(const flag of ['disabled',undefined])for(const capacity of [undefined,'checkpoint-v1'])for(const status of [200,503]){
    const reply=await submit({flag,capacity,status,result:unavailable,state:writeState('guard-unavailable'),approval:'approved',closed:true});
    assert.deepEqual(reply.value,unavailable);
    assert.deepEqual(reply.calls,['user','flowme_alpha_accounts',capacity?'flowme_alpha_capacity_m3_v1':'flowme_alpha_execute_v1']);
  }
});
test('a TU005 write refusal uses the existing rejected-draft response without retry, also when the TU screen is disabled',async()=>{
  for(const flag of ['enabled','disabled']){
    for(const [status,result] of [[400,{code:'TU005',message:'legacy-guard-unavailable'}],[200,{ok:false,reason:'TU005'}],[200,{ok:false,reason:'legacy-guard-unavailable'}]] as const){
      const direct=await submit({flag,status,result});
      assert.deepEqual(direct.value,{ok:false,reason:'invalid'});assert.equal(direct.calls.length,3);
    }
  }
  const hidden={flag:'enabled',state:writeState('guard-unavailable')};
  const denied=await submit(hidden);
  assert.deepEqual(denied.value,{ok:false,reason:'invalid'});assert.equal(denied.calls.at(-1),'flowme_alpha_lookup_v1');
  assert.equal(denied.calls.filter(c=>c==='flowme_alpha_execute_v1').length,1);
  for(const lookup of [receipt,unavailable])assert.deepEqual((await submit({...hidden,receipt:lookup})).value,unavailable);
});
test('after a TU005 the legacy writing client keeps the submitted text and does not replay it on refresh or recovery',async()=>{
  const draft:AlphaPrivateCommand={schema:ALPHA_COMMAND_SCHEMA,kind:'change-private',requestId:'device-draft',expectedRevision:account.revision,
    changes:[{field:'text',present:true,value:textWorkspaceModel.addDocument(space.text,{title:'저장하지 못한 글'})}]};
  const client=createAlphaClient(isAccountForOwner);
  let submissions=0;
  client.bindSession(owner,{read:async()=>({ok:true,value:account}),lookup:async()=>assert.fail('no pending receipt'),
    execute:async sent=>{
      assert.deepEqual(sent,draft);
      const reply=await submit({flag:'enabled',result:{code:'TU005',message:'legacy-guard-unavailable'},status:400},draft);
      submissions+=reply.calls.filter(c=>c==='flowme_alpha_execute_v1').length;
      return reply.value;
    }});
  assert.ok(await client.refresh());assert.equal(await client.execute(draft),false);
  const stopped=client.snapshot();
  assert.equal(stopped.lastError,'invalid');assert.equal(stopped.state?.pending,null);
  assert.deepEqual(stopped.state?.draft,draft);assert.equal(stopped.retryableRejectedDraft,true);
  await client.refreshIfChanged();await client.resolvePending(true);assert.equal(submissions,1);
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
  for(const state of [writeState('unblocked'),unavailable]){
    const options={flag:'enabled',approval:'approved',closed:true,state};
    const blocked=await submit(options);
    assert.deepEqual(blocked.value,{ok:false,reason:'invalid'});
    assert.deepEqual(blocked.calls.slice(3),['flowme_tu_legacy_closed_v1','flowme_alpha_lookup_v1']);
    for(const closed of [false,{value:true},'true'])assert.deepEqual((await submit({...options,closed})).value,unavailable);
    assert.deepEqual((await submit({...options,receipt})).value,unavailable);
    const oldSuccess=await submit({...options,result:receipt});assert.deepEqual(oldSuccess.value,receipt);assert.equal(oldSuccess.calls.length,3);
  }
});

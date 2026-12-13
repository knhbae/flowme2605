import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { ALPHA_ENVIRONMENT_POLICY } from '../../integrated-poc/alpha-persistence/environment';
import { canonicalJson } from '../../integrated-poc/alpha-persistence/json';
import { signAlphaCommand } from '../../integrated-poc/alpha-server/command-proof';
import { TU_APPLY_CASES } from '../model/apply-cases';
import { newBatchId, newCmdId, newDeviceId, newOpId, newTaskId } from '../model/ids';
import { isTuApplyResult, isTuOpenResult, type TuBatch } from '../model/wire';
import { createTuTasksHandler } from './tasks-handler';

const origin = 'http://localhost:3104';
const endpoint = origin + '/api/alpha/tasks';
const owner = '00000000-0000-4000-8000-' + '1'.padStart(12,'0');
const fakeUser = {id:owner, is_anonymous:false};
const fixture = 'Bearer tu-local-fixture.' + owner;
const authorization = 'Bearer ' + randomUUID();
const key = randomBytes(32).toString('hex');
const env = { FLOWME_ALPHA_TU:'enabled', FLOWME_ALPHA_ENABLED:'development-only', FLOWME_ALPHA_STAGE:'development',
  FLOWME_ALPHA_PROJECT_REF:ALPHA_ENVIRONMENT_POLICY.developmentProject,
  FLOWME_ALPHA_SUPABASE_URL:'https://' + ALPHA_ENVIRONMENT_POLICY.developmentProject + '.supabase.co',
  FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture', FLOWME_ALPHA_REDIRECT_URL:origin + '/auth/callback',
  FLOWME_ALPHA_M3_SIGNING_KEY:key };
const localEnv = {FLOWME_ALPHA_TU:'enabled', FLOWME_ALPHA_TU_BACKEND:'memory', FLOWME_ALPHA_STAGE:'development'};
const noNetwork: typeof fetch = async () => { throw new Error('Unexpected external request'); };
const local = createTuTasksHandler(localEnv,noNetwork);
function req(body: unknown, auth = authorization, url = endpoint, extra: Record<string,string> = {}) {
  return new Request(url,{method:'POST',headers:{'content-type':'application/json',authorization:auth,...extra},body:JSON.stringify(body)});
}
function batch(): TuBatch {
  return {schema:'flowme-tu-batch/1',epoch:1,batchId:newBatchId(),deviceId:newDeviceId(),cursor:0,
    commands:[{cmdId:newCmdId(),ops:[{kind:'task.put',opId:newOpId(),id:newTaskId(),at:Date.now(),
      row:{title:'합성 할 일',do_unit:'day',do_date:'2099-04-19',sort_key:'K'}}]}]};
}
function mock(user: unknown, rpc: (url:string, init:RequestInit) => unknown = () => null) {
  const paths: string[] = [];
  const fetcher: typeof fetch = async (input,init) => {
    const path = new URL(String(input)).pathname;
    paths.push(path);
    assert.ok(init?.signal);
    assert.equal(init?.redirect,'error');
    assert.equal(init?.cache,'no-store');
    assert.ok(new Headers(init.headers).get('authorization') === authorization);
    return Response.json(path === '/auth/v1/user' ? user : rpc(path,init));
  };
  return {paths, handle:createTuTasksHandler(env,fetcher)};
}
test('V-01 feature-off returns an empty uncacheable 404 before reading or authenticating', async () => {
  let calls = 0;
  const handler = createTuTasksHandler({...env,FLOWME_ALPHA_TU:undefined},async () => {calls++;throw Error();});
  const r = await handler(req({kind:'open'}));
  assert.equal(r.status,404); assert.equal(await r.text(),''); assert.equal(r.headers.get('cache-control'),'no-store');
  assert.equal(calls,0);
});
test('V-02 rejects absent, malformed and anonymous sessions and a mismatched origin', async () => {
  const {handle,paths} = mock({...fakeUser,is_anonymous:true});
  for (const token of ['', 'Bearer bad']) assert.equal((await handle(req({kind:'open'},token))).status,401);
  const denied=await handle(req({kind:'open'},authorization,endpoint,{origin:'https://example.invalid'}));
  assert.equal(denied.status,400);
  assert.deepEqual(await denied.json(),{ok:false,reason:'origin-denied'});
  assert.equal((await handle(req({kind:'open'},authorization,endpoint,{'content-type':'application/json-extra'}))).status,400);
  assert.deepEqual(paths,[]);
  assert.equal((await handle(req({kind:'open'}))).status,401);
  assert.deepEqual(paths,['/auth/v1/user']);
});
test('V-03 counts stream bytes, cancels when oversized and accepts the exact bound', async () => {
  const {handle,paths} = mock(fakeUser);
  let canceled = false;
  const stream = new ReadableStream<Uint8Array>({pull(c){c.enqueue(new Uint8Array(250_001));},cancel(){canceled=true;}});
  const streamed = new Request(endpoint,{method:'POST',headers:{'content-type':'application/json',authorization,'content-length':'12'},
    body:stream,duplex:'half'} as RequestInit);
  assert.equal((await handle(streamed)).status,400); assert.equal(canceled,true); assert.deepEqual(paths,[]);
  const buf = JSON.stringify({kind:'open'}).padEnd(1_000_000);
  await handle(new Request(endpoint,{method:'POST',headers:{'content-type':'application/json',authorization},body:buf}));
  assert.equal(paths[0],'/auth/v1/user');
});
test('V-04 rejects malformed envelopes, excessive commands or ops and duplicate identities', async () => {
  const original = batch(), cmd = original.commands[0], put = cmd.ops[0];
  const invalid = [{...original,extra:1}, {...original,commands:Array(201).fill(cmd)},
    {...original,commands:[{...cmd,ops:Array(501).fill(put)}]}, {...original,commands:[{...cmd,ops:[put,put]}]},
    {...original,commands:[cmd,{...cmd,cmdId:newCmdId()}]},
    {...original,commands:[{...cmd,ops:[{...put,opId:''}]}]}];
  const {handle,paths} = mock(fakeUser);
  for (const data of invalid) assert.equal((await handle(req({kind:'apply',batch:data}))).status,400);
  assert.deepEqual(paths,[]);
});
test('V-04 / Fix 1 rejects a whole malformed command, applies independent commands and replays receipts', async () => {
  for (const invalid of [{do_date:'2026-02-30'}, {title:'두\n줄'}, {title:'글\0자'},
    {title:'\ud800'}, {title:'긴'.repeat(2001)}, {memo:'메'.repeat(20_001)}, {unsupported:true}]) {
    const b = batch(), first = b.commands[0].ops[0], wrong = batch().commands[0].ops[0], last = batch().commands[0];
    assert.ok(first.kind === 'task.put' && wrong.kind === 'task.put');
    const body = {kind:'apply',batch:{...b,commands:[
      {...b.commands[0],ops:[first,{...wrong,row:{...wrong.row,...invalid}}]},last,
    ]}};
    const response = await local(req(body,fixture));
    assert.equal(response.status,200);
    const result: unknown = await response.json();
    assert.ok(isTuApplyResult(result) && result.ok);
    assert.deepEqual(result.value.results.map(x=>[x.result,x.reason]),[
      ['rejected','shape'],['rejected','shape'],['applied',undefined],
    ]);
    assert.ok(!result.value.changed?.tasks.some(row=>row.id === first.id || row.id === wrong.id));
    assert.ok(result.value.changed?.tasks.some(row=>row.id === last.ops[0].id));
    const lookup = await (await local(req({kind:'lookup',batchId:b.batchId},fixture))).json();
    assert.equal(lookup.value.results.length,3);
    const replay = await (await local(req(body,fixture))).json();
    assert.deepEqual(replay,result);
  }
});
test('V-05 / V-06 signs the exact canonical RPC text with owner and TU domain, keeping proof local to the RPC', async () => {
  const b = batch();
  const {handle,paths} = mock(fakeUser,(url,init) => {
    assert.equal(url,'/rest/v1/rpc/flowme_tu_apply_v1');
    const args = JSON.parse(String(init.body)) as {batch_text:string; proof:string};
    assert.deepEqual(Object.keys(args).sort(),['batch_text','proof']);
    assert.equal(args.batch_text,canonicalJson(b));
    const expected = createHmac('sha256',Buffer.from(key,'hex')).update(owner + '\nflowme-tu-batch/1\n' + args.batch_text).digest('hex');
    assert.ok(args.proof === expected && args.proof !== signAlphaCommand(owner,args.batch_text,key));
    return {ok:false,reason:'not-enabled'};
  });
  const response = await handle(req({kind:'apply',batch:b}));
  assert.deepEqual(await response.json(),{ok:false,reason:'not-enabled'});
  assert.deepEqual(paths,['/auth/v1/user','/rest/v1/rpc/flowme_tu_apply_v1']);
});
test('the authenticated apply reports missing or mismatched signing settings separately from malformed commands',async()=>{
  const body={kind:'apply',batch:batch()};
  const missing=createTuTasksHandler({...env,FLOWME_ALPHA_M3_SIGNING_KEY:undefined},async input=>{
    assert.equal(new URL(String(input)).pathname,'/auth/v1/user'); return Response.json(fakeUser);
  });
  const first=await missing(req(body));
  assert.equal(first.status,503);
  assert.deepEqual(await first.json(),{ok:false,reason:'signing-config'});
  const mismatch=mock(fakeUser,()=>({ok:false,reason:'signing-config'}));
  const second=await mismatch.handle(req(body));
  assert.deepEqual(await second.json(),{ok:false,reason:'signing-config'});
});

test('V-07 fails closed on an unrecognized RPC body or upstream transport errors', async () => {
  for (const body of [{kind:'open'},{kind:'pull',cursor:0,max:2},{kind:'lookup',batchId:'b'},{kind:'apply',batch:batch()}]) {
    const {handle} = mock(fakeUser,()=>({ok:true,value:{unknown:1},extra:true}));
    assert.deepEqual(await (await handle(req(body))).json(),{ok:false,reason:'unavailable'});
  }
  const r = await createTuTasksHandler(env,noNetwork)(req({kind:'open'}));
  assert.equal(r.status,503);
});
test('V-08 only explicit local development uses the synthetic backend, and open never enrolls', async () => {
  const request = () => req({kind:'open'},fixture);
  const r = await local(request());
  const opened: unknown = await r.json();
  assert.ok(isTuOpenResult(opened) && opened.ok && opened.value.exists && opened.value.state === 'moved');
  assert.equal((await local(req({kind:'open'},fixture,'https://example.invalid/api/alpha/tasks'))).status,400);
  assert.equal((await local(req({kind:'open'},fixture,endpoint,{'x-forwarded-host':'example.invalid'}))).status,400);
  assert.equal((await createTuTasksHandler({...localEnv,FLOWME_ALPHA_STAGE:'preview'},noNetwork)(request())).status,400);
  assert.equal((await local(req({kind:'open'},authorization))).status,401);
  assert.equal((await createTuTasksHandler(env,noNetwork)(request())).status,401);
  const unregistered = fixture.slice(0,-1) + '3';
  const unknown = await (await local(req({kind:'open'},unregistered))).json();
  assert.equal(unknown.value.exists,false);
  assert.deepEqual(await (await local(req({kind:'apply',batch:batch()},unregistered))).json(),{ok:false,reason:'not-enabled'});
  const same = await (await local(req({kind:'open'},unregistered))).json();
  assert.deepEqual(same,unknown);
});
for (const scenario of TU_APPLY_CASES) test(scenario.id + ' shared scenario through the task API', async () => {
  const opened: unknown = await (await local(req({kind:'open'},fixture))).json();
  assert.ok(isTuOpenResult(opened) && opened.ok);
  await scenario.run({epoch:opened.value.epoch,cursor:opened.value.seq,apply:async b => {
    const result: unknown = await (await local(req({kind:'apply',batch:b},fixture))).json();
    assert.ok(isTuApplyResult(result)); return result;
  }});
});

test('start (11/23): calls flowme_tu_start_v1 and answers like open; an old-screen account becomes not-enabled', async () => {
  const value = {exists:true,state:'moved',epoch:62754,seq:0,purgeFloor:0,schemaVersion:1,settings:{tu_start:'new-v1'}};
  const started = mock(fakeUser, () => ({ok:true,value}));
  const res = await started.handle(req({kind:'start'}));
  assert.equal(res.status,200);
  assert.deepEqual(await res.json(),{ok:true,value});
  assert.deepEqual(started.paths,['/auth/v1/user','/rest/v1/rpc/flowme_tu_start_v1']);
  const legacy = mock(fakeUser, () => ({ok:false,reason:'has-legacy'}));
  assert.deepEqual(await (await legacy.handle(req({kind:'start'}))).json(),{ok:false,reason:'not-enabled'});
  const odd = mock(fakeUser, () => ({ok:false,reason:'something-else'}));
  assert.equal((await odd.handle(req({kind:'start'}))).status,503,'unknown answers stay unavailable');
  assert.equal((await started.handle(req({kind:'start',extra:1}))).status,400);
  // Anonymous sessions never reach the function.
  const anonymous = mock({id:owner,is_anonymous:true}, () => { throw Error('must not be called'); });
  assert.equal((await anonymous.handle(req({kind:'start'}))).status,401);
});

test('start on the synthetic backend: a new owner gets an account, a migration source owner and an existing owner do not change', async () => {
  const {TuMemoryBackend} = await import('./memory-backend');
  const fresh = '00000000-0000-4000-8000-0000000000f1', old = '00000000-0000-4000-8000-0000000000f2', existing = '00000000-0000-4000-8000-000000000001';
  const db = new TuMemoryBackend([existing]);
  db.noteLegacy(old);
  const open = (who:string) => db.handle(who,{kind:'open'}) as {ok:boolean;value?:{exists:boolean;state:string}};
  assert.equal(open(fresh).value?.exists,false);
  const s = db.handle(fresh,{kind:'start'});
  assert.ok(isTuOpenResult(s) && s.ok && s.value.exists && s.value.state === 'moved');
  assert.equal(open(fresh).value?.exists,true);
  assert.deepEqual(db.handle(old,{kind:'start'}),{ok:false,reason:'not-enabled'});
  assert.equal(open(old).value?.exists,false);
  assert.deepEqual(db.handle(existing,{kind:'start'}),db.handle(existing,{kind:'open'}));
});

test('repeat scope requires an enabled, current, owner-bound request and a domain-specific proof', async () => {
  const base = {deviceId:newDeviceId(), requestId:newOpId(), epoch:7, clientAt:Date.now(), cursor:42};
  const split = {...base,schema:'flowme-tu-repeat-scope/1',repeatId:'repeat-'+randomUUID(),newRepeatId:'repeat-'+randomUUID(),
    day:'2026-12-09',newTime:'09:30',baseSeq:12,occBaseSeq:0};
  const undo = {...base,schema:'flowme-tu-repeat-scope-undo/1',requestId:newOpId(),undoRequestId:base.requestId};
  const url=endpoint+'/repeat-scope', headers={origin,'X-FlowMe-TU-Read':'4'};
  const on={...env,FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_TU_PUBLIC_APPROVAL:'approved',
    NEXT_PUBLIC_REPEAT_SCOPE:'on',FLOWME_ALPHA_OLD_SCREEN:'closed',FLOWME_TU_MIN_READ:'4',
    FLOWME_TU_SERIES_READ:'on',FLOWME_TU_SERIES_WRITE:'on'};
  const send=(body:unknown,h=headers)=>req(body,authorization,url,h);
  assert.equal((await createTuTasksHandler(env,noNetwork,'repeat-scope')(send(split))).status,404);
  const local=createTuTasksHandler(on,noNetwork,'repeat-scope');
  assert.equal((await local(send({...split,newTime:'24:00'}))).status,400);
  assert.equal((await local(send({...split,owner}))).status,400);
  assert.equal((await local(send(split,{...headers,origin:'https://example.invalid'}))).status,400);
  assert.equal((await local(send(split,{...headers,'X-FlowMe-TU-Read':'3'}))).status,503);
  assert.equal((await local(req(split,fixture,url,headers))).status,401);
  // Migrated repeats keep the original document line ID. Only the destination is newly minted.
  const migrated = {...split,repeatId:'synthetic-repeat-line'};
  for(const repeatId of [null, 1, '', '   ', 'x'.repeat(161), 'bad\0id', '\ud800']){
    assert.equal((await local(send({...split,repeatId}))).status,400);
  }
  assert.equal((await local(send({...split,newRepeatId:migrated.repeatId}))).status,400);
  for (const input of [split, undo]) {
    assert.equal((await createTuTasksHandler(env,noNetwork,'repeat-scope')(send(input))).status,404);
    for (const permission of [false, null, 'true', { enabled: true }, undefined]) {
      const calls: string[] = [];
      const denied = createTuTasksHandler(on, async (path,init) => {
        if (String(path).endsWith('/auth/v1/user')) return Response.json(fakeUser);
        calls.push(String(path).split('/').at(-1)!);
        if (permission === undefined) throw Error('offline');
        return Response.json(permission);
      }, 'repeat-scope');
      const response = await denied(send(input));
      assert.equal(response.status,403);
      assert.deepEqual(await response.json(),{ok:false,reason:'not-enabled'});
      assert.deepEqual(calls,['flowme_tu_repeat_scope_enabled_v1']);
    }
    const revoked = createTuTasksHandler(on, async path => String(path).endsWith('/auth/v1/user')
      ? Response.json(fakeUser) : String(path).endsWith('/flowme_tu_repeat_scope_enabled_v1')
        ? Response.json(true) : Response.json({ok:false,reason:'not-enabled'}), 'repeat-scope');
    assert.equal((await revoked(send(input))).status,403);
  }
  for(const input of [split,migrated,undo]){
    const rpc:string[]=[];
    const handler=createTuTasksHandler(on,async(path,init)=>{
      if(String(path).endsWith('/auth/v1/user'))return Response.json(fakeUser);
      rpc.push(String(path).split('/').at(-1)!);
      if (rpc.at(-1) === 'flowme_tu_repeat_scope_enabled_v1') {
        assert.equal(new Headers(init?.headers).get('authorization'),authorization);
        assert.deepEqual(JSON.parse(String(init?.body)),{});
        assert.equal(init?.cache,'no-store');
        return Response.json(true);
      }
      const {request_text,proof}=JSON.parse(String(init?.body));
      assert.equal(request_text,canonicalJson(input));
      assert.equal(proof,createHmac('sha256',Buffer.from(key,'hex')).update(owner+'\n'+input.schema+'\n'+request_text).digest('hex'));
      return Response.json({ok:true,value:{result:'applied',epoch:7,seq:44}});
    },'repeat-scope');
    assert.equal((await handler(send(input))).status,200);
    assert.deepEqual(rpc,['flowme_tu_repeat_scope_enabled_v1',input!==undo?'flowme_tu_repeat_split_scope_v1':'flowme_tu_repeat_split_scope_undo_v1']);
  }
});

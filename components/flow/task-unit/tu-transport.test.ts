import {ConsentBlocked,onConsentBlock} from '../../../lib/flow/task-unit/consent';
import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { CannotReachServer, createTuEndpointTransport, createTuTransport, withDeadline } from './tu-transport';
import { SaveRefused } from '../../../lib/flow/task-unit/store/deadline';

test('next59: received 503 and 429 back off, permanent non-TU refusals stop, and known invalid keeps its decision',async()=>{
  const auth={getSession:async()=>session('fixture')} as unknown as Auth;
  const send=(status:number,body:string)=>createTuEndpointTransport('/api/alpha/tasks',auth,'synthetic-owner',
    new AbortController().signal,()=>true,async()=>new Response(body,{status}),{config:{}})({kind:'apply'});
  for(const status of [400,403,404,413,422]){
    await assert.rejects(send(status,'not JSON'),SaveRefused);
    await assert.rejects(send(status,'{}'),SaveRefused);
  }
  const unavailable={ok:false,reason:'unavailable'};
  for(const status of [408,425,429,502,503]){
    assert.deepEqual(await send(status,JSON.stringify(unavailable)),unavailable);
    assert.deepEqual(await send(status,'error'),unavailable);
  }
  const invalid={ok:false,reason:'invalid'};
  assert.deepEqual(await send(400,JSON.stringify(invalid)),invalid);
});

type Auth = Parameters<typeof createTuTransport>[0];
const session = (access_token: string, id = 'synthetic-owner') => ({
  data:{session:{access_token,user:{id,is_anonymous:false}}},error:null,
});

test('Fix 1 refreshes once after 401, sends identical request bytes and reads the session again next time',async()=>{
  let reads=0,refreshes=0;
  const auth = {
    async getSession(){reads++;return session('fixture-session-'+reads);},
    async refreshSession(){refreshes++;return session('fixture-refreshed');},
  } as unknown as Auth;
  const requests:{token:string|null;body:BodyInit|null|undefined}[]=[];
  const send = createTuTransport(auth,'synthetic-owner',new AbortController().signal,()=>true,
    async (_path,init)=>{
      requests.push({token:new Headers(init?.headers).get('authorization'),body:init?.body});
      return requests.length===1 ? Response.json({ok:false,reason:'unauthenticated'},{status:401}) : Response.json({ok:true,value:null});
    });
  const request={kind:'lookup',batchId:'same-id'} as const;
  assert.deepEqual(await send(request),{ok:true,value:null});
  assert.deepEqual(await send(request),{ok:true,value:null});
  assert.equal(reads,2);
  assert.equal(refreshes,1);
  assert.deepEqual(requests.map(r=>r.token),['Bearer fixture-session-1','Bearer fixture-refreshed','Bearer fixture-session-2']);
  assert.ok(requests.every(r=>r.body===JSON.stringify(request)));
});

test('Fix 1 a refreshed session for another owner never sends the request',async()=>{
  const auth = {async getSession(){return session('old-fixture');},
    async refreshSession(){return session('new-fixture','another-owner');}} as unknown as Auth;
  let sent=0;
  const send = createTuTransport(auth,'synthetic-owner',new AbortController().signal,()=>true,
    async ()=>{sent++;return Response.json({ok:false,reason:'unauthenticated'},{status:401});});
  await assert.rejects(send({kind:'open'}),/session-changed/);
  assert.equal(sent,1);
});

test('Origin and signing configuration stop responses do not refresh the session or enter network retry',async()=>{
  for (const [status,reason] of [[400,'origin-denied'],[503,'signing-config']] as const) {
    let calls=0;
    const auth={getSession:async()=>session('fixture'),refreshSession:async()=>{assert.fail('unexpected session refresh');}} as unknown as Auth;
    const send=createTuTransport(auth,'synthetic-owner',new AbortController().signal,()=>true,async()=>{
      calls++;return Response.json({ok:false,reason},{status});
    });
    assert.deepEqual(await send({kind:'open'}),{ok:false,reason});assert.equal(calls,1);
  }
});

for (const method of ['getSession','refreshSession'] as const) {
  test('Fix 2 ' + method + ' separates retryable failures from an expired session',async()=>{
    for (const error of [new AuthRetryableFetchError('synthetic',503), new AuthApiError('synthetic',0,undefined),
        new AuthApiError('synthetic',401,'session_expired')]) {
      let sent=0;
      const auth={
        async getSession(){return session('fixture');},
        async refreshSession(){return session('fixture');},
        [method]:async()=>({data:{session:null},error}),
      } as unknown as Auth;
      const send=createTuTransport(auth,'synthetic-owner',new AbortController().signal,()=>true,async()=>{
        sent++;
        return Response.json({ok:false,reason:'unauthenticated'},{status:401});
      });
      if(error.status===401)assert.deepEqual(await send({kind:'open'}),{ok:false,reason:'unauthenticated'});
      else await assert.rejects(send({kind:'open'}),CannotReachServer);
      assert.equal(sent,method==='getSession'?0:1);
    }
  });
}

test('the open request has a client deadline: a late reply becomes an unreachable server and is canceled',async()=>{
  let seen:AbortSignal|undefined;
  const started=Date.now();
  await assert.rejects(withDeadline(signal=>{seen=signal;return new Promise(()=>{});},new AbortController().signal,30),
    (error:unknown)=>error instanceof CannotReachServer);
  assert.ok(Date.now()-started<1000);assert.equal(seen?.aborted,true);
  assert.equal(await withDeadline(async()=>'opened',new AbortController().signal,1000),'opened');
  // A request that reacts to its own abort is still reported as unreachable, not as a session change.
  await assert.rejects(withDeadline(signal=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('session-changed')))),new AbortController().signal,20),
    (error:unknown)=>error instanceof CannotReachServer);
  // Leaving the screen is not a server failure.
  const scope=new AbortController();
  const leaving=withDeadline(signal=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('session-changed')))),scope.signal,1000);
  scope.abort();
  await assert.rejects(leaving,(error:unknown)=>error instanceof Error&&!(error instanceof CannotReachServer)&&error.message==='session-changed');
});

test('ON rechecks after a permit or a 401 and honors 428/423 on HEAD and POST',async()=>{
  for(const status of [428,423]){
    let refresh=0;
    const auth={getSession:async()=>session('fixture'),refreshSession:async()=>{refresh++;return session('renewed');}} as unknown as Auth;
    const calls:string[]=[],blocks:unknown[]=[];
    const off=onConsentBlock((owner,error)=>blocks.push([owner,error.locked]));
    const codes=[204,200,status,401,status,204,status];
    const send=createTuEndpointTransport('/api/alpha/tasks',auth,'synthetic-owner',new AbortController().signal,()=>true,async(_,init)=>{
      calls.push(init!.method!);
      const code=codes.shift()!;
      if(init?.method==='HEAD'){assert.equal(init.body,undefined);return new Response(null,{status:code});}
      assert.equal(JSON.parse(String(init?.body)).kind,'apply');
      return Response.json({ok:code===200},{status:code});
    },{config:{consentGate:true}});
    try{
      const batch={kind:'apply',batch:{local:'대기'}};
      await send(batch);
      for(let i=0;i<3;i++)await assert.rejects(send(batch),ConsentBlocked);
      assert.deepEqual(calls,['HEAD','POST','HEAD','HEAD','HEAD','HEAD','POST']);
      assert.equal(refresh,1);
      assert.deepEqual(blocks,Array(3).fill(['synthetic-owner',status===423]));
    }finally{off();}
  }
});

test('an offline or invalid preflight never falls through to an upload',async()=>{
  const auth={getSession:async()=>session('fixture')} as unknown as Auth;
  for(const code of [200,404,503]){
    let requests=0;
    const send=createTuEndpointTransport('/api/alpha/tasks',auth,'synthetic-owner',new AbortController().signal,()=>true,async(_,init)=>{
      requests++;assert.equal(init?.method,'HEAD');return new Response(null,{status:code});
    });
    await assert.rejects(send({kind:'apply'}),CannotReachServer);
    assert.equal(requests,1);
  }
});

const edit = {kind:'apply' as const, batch:{
  schema:'flowme-tu-batch/1' as const,epoch:1,deviceId:'device',batchId:'batch',cursor:0,
  commands:[{cmdId:'cmd',ops:[{kind:'task.put' as const,id:'task',opId:'op',at:1,row:{title:'대기',sort_key:'K',do_unit:'none' as const,do_date:null}}]}],
}};

test('OFF starts and sends the same queued edit after a token refresh without waiting for HEAD',async()=>{
  let refreshes=0;
  const auth={getSession:async()=>session('fixture'),refreshSession:async()=>{refreshes++;return session('renewed');}} as unknown as Auth;
  const bodies:string[]=[];
  const send=createTuTransport(auth,'synthetic-owner',new AbortController().signal,()=>true,async(_,init)=>{
    assert.equal(init?.method,'POST');
    bodies.push(String(init?.body));
    return bodies.length===2 ? Response.json({ok:false,reason:'unauthenticated'},{status:401}) : Response.json({ok:true});
  },{});
  await send({kind:'start'});
  await send(edit);
  assert.equal(refreshes,1);
  assert.deepEqual(bodies,[JSON.stringify({kind:'start'}),JSON.stringify(edit),JSON.stringify(edit)]);
});

test('an OFF tab stops on a live POST refusal without refreshing or sending twice',async()=>{
  for(const status of [428,423]){
    const auth={getSession:async()=>session('fixture'),refreshSession:async()=>assert.fail('unexpected refresh')} as unknown as Auth;
    const calls:string[]=[];
    const send=createTuTransport(auth,'synthetic-owner',new AbortController().signal,()=>true,async(_,init)=>{
      calls.push(init!.method!);
      return new Response(null,{status});
    },{});
    await assert.rejects(send(edit),(error:unknown)=>error instanceof ConsentBlocked && error.locked===(status===423));
    assert.deepEqual(calls,['POST']);
  }
});

test('ON checks every attempt before sending an edit, including the refreshed token',async()=>{
  const auth={getSession:async()=>session('fixture'),refreshSession:async()=>session('renewed')} as unknown as Auth;
  const calls:string[]=[];
  const send=createTuTransport(auth,'synthetic-owner',new AbortController().signal,()=>true,async(_,init)=>{
    calls.push(init!.method!);
    if(init?.method==='HEAD')return new Response(null,{status:calls.length===1?204:428});
    return Response.json({ok:false,reason:'unauthenticated'},{status:401});
  },{consentGate:true});
  await assert.rejects(send(edit),ConsentBlocked);
  assert.deepEqual(calls,['HEAD','POST','HEAD']);
});

test('other OFF uploads also bypass HEAD and their ON preflight still fails closed',async()=>{
  const auth={getSession:async()=>session('fixture')} as unknown as Auth;
  for(const [path,kind] of [
    ['/api/alpha/tasks/migration','commit'],['/api/alpha/tasks/push','set'],
    ['/api/alpha/tasks/account','delete'],['/api/alpha/flows','link.create'],
    ['/api/alpha/flow-notes','put'],['/api/alpha/paste-split',undefined],
  ] as const){
    const calls:string[]=[];
    const request=(config:{consentGate?:true})=>createTuEndpointTransport(path,auth,'synthetic-owner',new AbortController().signal,()=>true,async(_,init)=>{
      calls.push(init!.method!);
      return init?.method==='HEAD'?new Response(null,{status:503}):Response.json({ok:true});
    },{config})(kind ? {kind} : {sentences:['할 일'],own:true});
    assert.deepEqual(await request({}),{ok:true});
    await assert.rejects(request({consentGate:true}),CannotReachServer);
    assert.deepEqual(calls,['POST','HEAD']);
  }
});

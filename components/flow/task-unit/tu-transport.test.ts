import assert from 'node:assert/strict';
import test from 'node:test';
import { createTuTransport } from './tu-transport';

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

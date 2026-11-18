import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ALPHA_ENVIRONMENT_POLICY} from '../../integrated-poc/alpha-persistence/environment';
import {canonicalJson} from '../../integrated-poc/alpha-persistence/json';
import {alphaUiRecoveryKey,ALPHA_UI_RECOVERY_SCHEMA} from '../../integrated-poc/alpha-ui-recovery';
import {calculateMigration} from '../../../../components/flow/task-unit/migration/migration.worker';
import {snapshotDevice} from '../../../../components/flow/task-unit/migration/device-snapshot';
import {fixturePin,FIXTURE_GATE,legacyCloseActive} from './gate';
import {createLegacyOriginalHandler} from './handler';
import {readOriginal,originalText} from './original';

const owner='00000000-0000-4000-8000-000000000004',peer='00000000-0000-4000-8000-000000000002',origin='http://localhost:3104';
const memory={FLOWME_ALPHA_STAGE:'development',FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_BACKEND:'memory',FLOWME_ALPHA_TU_LEGACY_CLOSE:'approved',FLOWME_TU_FIXTURE_LEGACY_CLOSE:FIXTURE_GATE};
const flags={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_LEGACY_CLOSE:'approved',FLOWME_ALPHA_ENABLED:'development-only',FLOWME_ALPHA_STAGE:'development',
  FLOWME_ALPHA_PROJECT_REF:ALPHA_ENVIRONMENT_POLICY.developmentProject,FLOWME_ALPHA_SUPABASE_URL:'https://'+ALPHA_ENVIRONMENT_POLICY.developmentProject+'.supabase.co',
  FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback'};
const headers=new Headers({host:'localhost:3104',origin});
function raw(ownerId:string){return JSON.stringify({ownerId,revision:9,space:{text:{version:11,documents:[{
  id:'doc',title:'원문',lines:[{id:'1',text:'  한글  '},{id:'2',text:''},{id:'3',text:'한글'},{id:'4',text:''}]}],flows:[]}},opaque:{held:'보관'}},null,2);}
function request(id=owner,body:unknown={kind:'original'}){
  return new Request(origin+'/api/alpha/tasks/legacy',{method:'POST',headers:{host:'localhost:3104',origin,'content-type':'application/json',
    authorization:'Bearer tu-local-fixture.'+id},body:JSON.stringify(body)});
}
test('OPEN5 local requires both opt-ins, elapsed approved reference and direct loopback',async()=>{
  const allowed=Date.parse(fixturePin.approvedAt);
  const offline=async()=>{throw Error('unexpected fetch');};
  assert.equal(await legacyCloseActive(memory,headers,offline,allowed),true);
  assert.equal(await legacyCloseActive(memory,headers,offline,allowed-1),false);
  for(const changed of [{FLOWME_ALPHA_TU:'off'},{FLOWME_ALPHA_TU_LEGACY_CLOSE:'enabled'},{FLOWME_TU_FIXTURE_LEGACY_CLOSE:'off'},
    {FLOWME_ALPHA_HOSTING:'hosted'},{VERCEL_ENV:'production'}])
    assert.equal(await legacyCloseActive({...memory,...changed},headers,offline),false);
  for(const changed of [{host:'example.test'},{'x-forwarded-host':'example.test'},{'x-forwarded-for':'203.0.113.8'},{forwarded:'host=elsewhere'}])
    assert.equal(await legacyCloseActive(memory,new Headers({...Object.fromEntries(headers),...changed} as Record<string,string>),offline),false);
});
test('web closure displays only after anonymous fixed DB RPC returns literal true',async()=>{
  let calls=0;
  const check=(answer:unknown,status=200)=>async(input:RequestInfo|URL,init?:RequestInit)=>{
    calls++;assert.equal(String(input),flags.FLOWME_ALPHA_SUPABASE_URL+'/rest/v1/rpc/flowme_tu_legacy_closed_v1');
    assert.equal(new Headers(init?.headers).has('authorization'),false);assert.equal(init?.body,'{}');assert.equal(init?.cache,'no-store');
    return Response.json(answer,{status});
  };
  assert.equal(await legacyCloseActive({...flags,FLOWME_ALPHA_TU_LEGACY_CLOSE:undefined},headers,check(true)),false);assert.equal(calls,0);
  for(const value of [false,'true',null,{ok:true}])assert.equal(await legacyCloseActive(flags,headers,check(value)),false);
  assert.equal(await legacyCloseActive(flags,headers,check(true,503)),false);
  assert.equal(await legacyCloseActive(flags,headers,async()=>{throw Error('offline');}),false);
  assert.equal(await legacyCloseActive(flags,headers,check(true)),true);
});
test('reader passes exact owner JSON and document whitespace, full unsupported source also survives',async()=>{
  const value=raw(owner),read=readOriginal(value,owner);
  assert.equal(read.raw,value);assert.equal(originalText(read.documents[0]),'  한글  \n\n한글\n');assert.equal(read.canPreview,true);
  assert.throws(()=>readOriginal(value,peer));const unknown='{"ownerId":"'+owner+'", "space": {"old":"글  "}}';
  assert.deepEqual(readOriginal(unknown,owner),{raw:unknown,documents:[],canPreview:false});
  assert.equal(readOriginal(value.replace('"version": 11','"version": 8'),owner).canPreview,false);
});
test('original endpoint accepts only authenticated owner read and never bootstraps an empty account',async()=>{
  let calls=0;
  const handle=createLegacyOriginalHandler(memory,async()=>{throw Error('network');},async id=>{calls++;return id===owner?raw(id):null;});
  const success=await handle(request());assert.equal(success.status,200);assert.equal(success.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(await success.json(),{ok:true,value:{owner,raw:raw(owner)}});
  assert.equal((await handle(request(peer))).status,404);
  for(const body of [{kind:'original',owner},{kind:'put'},{kind:'delete'},null])assert.equal((await handle(request(owner,body))).status,400);
  const anonymous=request();anonymous.headers.delete('authorization');assert.equal((await handle(anonymous)).status,401);assert.equal(calls,2);
  const wrong=createLegacyOriginalHandler(memory,fetch,async()=>raw(peer));assert.equal((await wrong(request())).status,503);
  const closed=createLegacyOriginalHandler({...memory,FLOWME_TU_FIXTURE_LEGACY_CLOSE:''},fetch,async()=>{throw Error('must not read');});
  assert.equal((await closed(request())).status,404);
});
test('hosted original authenticates the session then invokes only the fixed reader without a caller-supplied owner',async()=>{
  const seen:string[]=[];
  const handle=createLegacyOriginalHandler(flags,async(url,init)=>{
    const path=new URL(String(url)).pathname;seen.push(path);
    const auth=new Headers(init?.headers).get('authorization');
    if(path.endsWith('legacy_closed_v1')){assert.equal(auth,null);return Response.json(true);}
    assert.match(auth??'',/^Bearer synthetic/);
    if(path==='/auth/v1/user')return Response.json({id:owner,is_anonymous:false});
    assert.equal(init?.body,'{}');return Response.json(raw(owner));
  });
  const req=request();req.headers.set('authorization','Bearer synthetic-opaque-auth-session');
  assert.equal((await handle(req)).status,200);
  assert.deepEqual(seen,['/rest/v1/rpc/flowme_tu_legacy_closed_v1','/auth/v1/user','/rest/v1/rpc/flowme_tu_legacy_original_v1']);
});
test('device recovery retains full edits and CRLF even when migration would subtract every original line',()=>{
  const slot='synthetic-stage7-tab',key='flow:poc:personal-workspace:v1:alpha-m3:tab',value='끝\r\n\r\n  처음  \r\n';
  const doc={id:'doc',title:'원문',lines:[{id:'1',text:'  처음  '},{id:'2',text:'끝'},{id:'3',text:''},{id:'4',text:''}]};
  const rows=new Map([[key,slot]]);
  const fill=(id:string,text:string)=>rows.set(alphaUiRecoveryKey(id,slot),canonicalJson({schema:ALPHA_UI_RECOVERY_SCHEMA,ownerId:id,slotId:slot,drafts:[{documentId:'doc',title:'원문',raw:text}]}));
  fill(owner,value);fill(peer,'다른 계정');
  const storage={get length(){return rows.size;},key:(i:number)=>[...rows.keys()][i]??null,getItem:(key:string)=>rows.get(key)??null};
  function run(id:string){return calculateMigration({kind:'legacy-device',owner:id,documents:[doc],stores:snapshotDevice(id,storage,storage)});}
  for(const [id,text] of [[owner,value],[peer,'다른 계정']])assert.deepEqual(run(id),{kind:'legacy-device',owner:id,value:{complete:true,drafts:[{id:'doc',title:'원문',raw:text}]}});
  fill(owner,'');assert.deepEqual(run(owner),{kind:'legacy-device',owner,value:{complete:true,drafts:[{id:'doc',title:'원문',raw:''}]}});
  const partial=calculateMigration({kind:'legacy-device',owner,documents:[doc],stores:snapshotDevice(owner,null,storage)});
  assert.equal(partial.kind,'legacy-device');if(partial.kind==='legacy-device'){assert.equal(partial.value.complete,false);assert.equal(partial.value.drafts.length,1);}
});
test('gate install is inert, approval pins one current committed migration, old RPC writes share the account trigger',()=>{
  const base='../../../../supabase/',suffix='20261119164500_flowme_tu_legacy_close_v1';
  const read=(file:string)=>readFileSync(new URL(base+file,import.meta.url),'utf8');
  const sql=read('migrations/'+suffix+'.sql'),undo=read('rollback/'+suffix+'.sql'),dry=read('dryrun/'+suffix+'.dryrun.sql'),approve=read('approval/step7-close-legacy.sql');
  assert.match(sql,/insert into flowme_private\.tu_legacy_close_control_v1\(singleton\) values\(true\)/);
  for(const check of ['head.state is distinct from \'moved\'','frame.status is distinct from \'committed\'','frame.returned_at is not null','approved < expected_until',"interval '336 hours'","set lock_timeout='2s'",'for share','for update','reference_hash','t.tgenabled in','where a.owner_id=actor'])assert.ok(sql.includes(check),check);
  assert.doesNotMatch(sql,/create trigger/i);assert.match(sql,/lock table flowme_private\.tu_accounts_v1 in exclusive mode[\s\S]*a\.return_until>approved/);
  assert.match(approve,/new-signup-path-decision-required[\s\S]*create trigger[\s\S]*before insert or update of account,owner_id[\s\S]*perform flowme_private\.approve_tu_legacy_close_v1/);
  assert.match(dry,/empty disposable database required[\s\S]*for update nowait[\s\S]*insert into auth\.users/);
  assert.match(dry,/another open return window accepted[\s\S]*closed return offered[\s\S]*return after closure accepted/);
  assert.doesNotMatch(sql,/grant execute on function flowme_private\.approve|grant .* on table|before delete|truncate/i);
  const statusFunction='public.flowme_tu_legacy_closed_v1()';
  const grants=(body:string)=>Array.from(body.matchAll(/^grant\s+[^;]+;/gmi),hit=>hit[0]).filter(grant=>grant.includes(statusFunction));
  assert.ok(sql.includes('revoke all on function '+statusFunction+' from public,anon,authenticated,service_role;'));
  assert.deepEqual(grants(sql),['grant execute on function '+statusFunction+' to authenticated;']);
  assert.deepEqual(grants(approve),['grant execute on function '+statusFunction+' to anon;']);
  assert.match(approve,/stage4-return-gate-required[\s\S]*?\$decision\$;\s*grant execute on function public\.flowme_tu_legacy_closed_v1\(\) to anon;\s*commit;\s*$/);
  assert.match(undo,/revoke execute on function public\.flowme_tu_legacy_closed_v1\(\) from anon;[\s\S]*?drop function public\.flowme_tu_legacy_closed_v1\(\);/);
  assert.doesNotMatch(undo,/drop .*flowme_tu_legacy_guard_v1\b|drop table .*flowme_alpha_accounts[ ;]/i);
  assert.ok(approve.includes('separate-approval-required'));assert.ok(dry.includes('wrong pin accepted'));assert.match(dry,/rollback;\s*$/);
});

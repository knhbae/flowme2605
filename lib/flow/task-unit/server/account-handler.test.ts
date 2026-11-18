import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {newBatchId,newCmdId,newFolderId,newMemoId,newOpId} from '../model/ids';
import type {TuOp} from '../model/ops';
import type {FlowDraft} from '../flow/types';
import {createProgramPrivateSpace} from '../../integrated-poc/program-data';
import {ALPHA_ENVIRONMENT_POLICY} from '../../integrated-poc/alpha-persistence/environment';
import {MemoryErasure} from './account-memory';
import {createAccountHandler} from './account-handler';
import {ownerTag,receiptKey,openTicket,makeTicket,rpcSignature} from './account-proof';
import {eraseArchivedSources} from './account-source';
import {memoryFlow} from './flow-handler';
import {TuMemoryBackend} from './memory-backend';
import {MemoryMigration} from './migration-memory';
import {memoryBackupV2} from './backup-memory';

const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002',start=Date.UTC(2026,10,19);
const env={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_ACCOUNT_DELETE:'enabled',FLOWME_ALPHA_TU_BACKEND:'memory',FLOWME_ALPHA_STAGE:'development'};
const origin='http://localhost:3104';
const req=(body:unknown,owner=a,authorization:string|undefined='Bearer tu-local-fixture.'+owner)=>new Request(origin+'/api/alpha/tasks/account',{method:'POST',
  headers:{'Content-Type':'application/json',Origin:origin,...(authorization?{Authorization:authorization}:{})},body:JSON.stringify(body)});
function fixture(holds:ReadonlySet<string>=new Set()){
  let time=start;const now=()=>time,db=new TuMemoryBackend([a,b],now),migration=new MemoryMigration(db,new Map([[a,{revision:7,account:{space:createProgramPrivateSpace()}}]]),now);
  const repo=new MemoryErasure(migration,now,holds),handler=createAccountHandler(env,async()=>{throw Error('fixture network');},repo,now);
  const send=async(body:unknown,owner=a,auth?:string)=>(await handler(req(body,owner,auth))).json();
  const prepare=()=>send({kind:'prepare',exportChoice:'downloaded'});
  const del=(proof:string,owner=a,confirmation='지우기')=>send({kind:'delete',confirmation,proof},owner);
  const status=(proof:string)=>send({kind:'status',proof},b,'');
  const op=(owner:string,op:TuOp)=>{const reply=db.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:'fixture',
    commands:[{cmdId:newCmdId(),ops:[op]}]}});assert.ok(reply.ok&&reply.value&&'results' in reply.value);assert.equal(reply.value.results[0].result,'applied');};
  return {send,repo,db,migration,op,prepare,del,status,advance:(n:number)=>time+=n};
}
test('stage7 same-owner current session, export choice, literal confirmation and stale fences precede every deletion',async()=>{
  const f=fixture();
  assert.equal((await f.send({kind:'prepare'})).reason,'invalid');assert.equal((await f.send({kind:'prepare',exportChoice:'skip',owner:b})).reason,'invalid');
  const prepared=await f.prepare();assert.equal(prepared.ok,true);const proof=prepared.value.proof;
  assert.ok(!proof.includes(a));assert.ok(!proof.includes('downloaded'));assert.equal((await f.status(proof)).value.state,'unconfirmed');
  assert.equal((await f.del(proof,b)).reason,'unauthenticated');assert.equal((await f.del(proof,a,'삭제')).reason,'invalid');
  assert.equal((await f.status(proof.slice(0,-4)+'aaaa')).reason,'invalid');
  f.op(a,{kind:'memo.put',id:newMemoId(),at:start,opId:newOpId(),row:{body:'mind the change',day:null}});
  assert.equal((await f.del(proof)).reason,'changed');assert.equal(f.db.accountErased(a),false);
  const another=(await f.prepare()).value.proof;f.repo.login(a);
  assert.equal((await f.del(another)).reason,'reauth-required');
  const last=(await f.prepare()).value.proof;f.advance(300001);assert.equal((await f.del(last)).reason,'expired');
  f.advance(300001);assert.equal((await f.prepare()).reason,'reauth-required');
  assert.equal(f.migration.source.get(a)?.revision,7);
});
test('text download binds the current old writing to its verified owner, prepared revision and live session',async()=>{
  const f=fixture(),old=f.migration.source.get(a)!;
  old.account.space.text.documents.push({id:'original',title:'문서',folder:'미분류',folderId:'folder-unfiled',lines:[{id:'line',text:'  고친 원문  '},{id:'empty',text:''}]});
  const ticket=(await f.prepare()).value.proof;
  const first=(await f.send({kind:'text',proof:ticket})).value;
  assert.equal(first.owner,a);assert.deepEqual(first.documents,[{title:'문서',text:'  고친 원문  \n'}]);assert.equal(first.proof,undefined);
  assert.equal((await f.send({kind:'text',proof:ticket},b)).reason,'unauthenticated');
  assert.equal((await f.send({kind:'text',owner:b})).reason,'invalid');
  old.revision++;old.account.space.text.documents[0].lines[0].text='문서 수는 같고 글은 바뀜';
  assert.equal((await f.send({kind:'text',proof:ticket})).reason,'changed');
  assert.deepEqual((await f.send({kind:'text'})).value.documents,[{title:'문서',text:'문서 수는 같고 글은 바뀜\n'}]);
  const renewed=(await f.prepare()).value.proof;f.repo.login(a);
  assert.equal((await f.send({kind:'text',proof:renewed})).reason,'reauth-required');
});
test('hosted current original reads only its authenticated row and rejects a missing, different or stale source',async()=>{
  const project=ALPHA_ENVIRONMENT_POLICY.developmentProject;
  const flags={...env,FLOWME_ALPHA_TU_BACKEND:'rpc',FLOWME_ALPHA_ENABLED:'development-only',FLOWME_ALPHA_PROJECT_REF:project,
    FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback',FLOWME_ALPHA_M3_SIGNING_KEY:undefined,FLOWME_ALPHA_TU_ACCOUNT_DELETE:undefined};
  const account={ownerId:a,revision:7,space:{text:{version:11,documents:[{id:'d',title:'문서',lines:[{id:'l',text:'현재 원문'}]}],flows:[]}}};
  for(const [rows,status] of [[[ {owner_id:a,account} ],200],[[],409],[[{owner_id:a,account:{...account,ownerId:b}}],503],
    [[{owner_id:b,account}],503],[[{owner_id:a,account:{...account,revision:6}}],409],[null,503]] as const){
    const seen:string[]=[];
    const handler=createAccountHandler(flags,async(input,init)=>{
      const url=new URL(String(input));seen.push(url.pathname);assert.match(new Headers(init?.headers).get('authorization')??'',/^Bearer /);
      if(url.pathname==='/auth/v1/user')return Response.json({id:a,is_anonymous:false});
      if(url.pathname==='/rest/v1/flowme_alpha_accounts'){
        assert.equal(url.searchParams.get('owner_id'),'eq.'+a);assert.equal(init?.method,'GET');
        if(url.searchParams.get('select')==='owner_id,revision:account->revision')return Response.json([{owner_id:a,revision:7}]);
        assert.equal(url.searchParams.get('select'),'owner_id,account');
        return Response.json(rows,{status:rows===null?503:200});
      }
      assert.equal(url.pathname,'/rest/v1/rpc/flowme_tu_migrate_read_v1');assert.deepEqual(JSON.parse(String(init?.body)),{action:'info'});
      return Response.json({ok:true,value:{epoch:0,cursor:0}});
    });
    const res=await handler(req({kind:'text'},a,'Bearer '+randomUUID()));
    assert.equal(res.status,status);const reply=await res.json();
    if(status===200)assert.deepEqual(reply.value.documents,[{title:'문서',text:'현재 원문'}]);else assert.equal(reply.value,undefined);
    assert.equal(seen[0],'/auth/v1/user');assert.equal(seen[1],'/rest/v1/flowme_alpha_accounts');
  }
  const held=fixture(new Set([a]));assert.equal((await held.prepare()).reason,'data-hold');
  const read=await held.send({kind:'text'});assert.ok(read.ok);assert.equal(read.value.proof,undefined);
});
test('stage7 publisher removal preserves the receiver task, progress and receipts; its current and frozen backups lose source details',async()=>{
  const f=fixture(),folderId=newFolderId();f.op(a,{kind:'folder.put',id:folderId,at:start,opId:newOpId(),row:{title:'private original',sort_key:'A'}});
  const draft:FlowDraft={title:'private-to-edition-title',summary:'erased-edition-summary',authorLabel:'erased-author-credit',source:{kind:'mine',label:'credit',url:''},anchor:'first',
    steps:[{id:'s1',title:'받은 사람이 보관하는 할 일',description:'개인 사본에 들어간 설명',completion:'',sourceUrl:'',caution:'',when:{unit:'day',offset:0},time:null,dueOffset:null,subchecks:[],repeat:null}]};
  const action=(actor:string,body:object)=>memoryFlow(f.db,actor,{...body,epoch:1,requestId:randomUUID()},start);
  const created=action(a,{kind:'draft.create',draft,folderId}),id=created.flowId!,version=created.versionId!;
  action(a,{kind:'flow.publish',flowId:id,base:created.flows[0].seq,confirmed:true});
  const body={kind:'import.create',choice:{anchor:'2026-11-19',selected:['s1'],past:{}},flowId:id,versionId:version,folderName:'내 폴더',today:'2026-11-19',epoch:1,requestId:randomUUID()};
  const taken=memoryFlow(f.db,b,body,start),task=f.db.flowSnapshot(b).tasks[0];
  f.op(b,{kind:'record.put',opId:newOpId(),at:start,id:task.id,base:task.seq,day:'2026-11-19',percent:60});
  const before=memoryBackupV2(b,f.migration,start),frozen={rows:{imports:before.tables.tu_flow_imports_v1,folders:before.tables.tu_folders_v1,operations:before.tables.tu_ops_v1}};
  assert.ok(JSON.stringify(before).includes(draft.authorLabel));assert.ok(!JSON.stringify(frozen.rows.operations).includes(draft.authorLabel));
  const redacted=eraseArchivedSources(frozen,new Set([id])) as typeof frozen;assert.ok(!JSON.stringify(redacted).includes(draft.authorLabel));assert.deepEqual(redacted.rows.operations,frozen.rows.operations);
  const prepared=await f.prepare();assert.equal(prepared.value.counts.publishedFlows,1);const proof=prepared.value.proof;
  const droppedReply=await f.del(proof);assert.equal(droppedReply.value.state,'deleted');
  const recovered=await f.status(proof);assert.equal(recovered.value.ownerTag,createHash('sha256').update('tu-account-erasure:v1\n'+a+'\n'+proof).digest('hex'));
  assert.equal(recovered.value.ownerTag,droppedReply.value.ownerTag);assert.ok(!JSON.stringify(recovered).includes(a));
  assert.equal((await f.del(proof)).value.ownerTag,recovered.value.ownerTag);
  assert.equal(f.db.publishedFlow(id),null);assert.equal(f.db.migrationHead(a).seq,0);assert.equal(f.migration.source.has(a),false);
  assert.deepEqual(f.db.handle(a,{kind:'open'}),{ok:false,reason:'unauthenticated'});
  assert.equal((await f.migration.repo(a).read('source')).ok,false);
  const after=memoryBackupV2(b,f.migration,start),wire=JSON.stringify(after);
  assert.ok(!wire.includes(draft.authorLabel)&&!wire.includes(draft.summary));assert.ok(wire.includes('작성자가 지운 Flow'));
  assert.deepEqual(before.tables.tu_tasks_v1,after.tables.tu_tasks_v1);assert.deepEqual(before.tables.tu_day_records_v1,after.tables.tu_day_records_v1);
  assert.deepEqual(after.tables.tu_ops_v1,before.tables.tu_ops_v1);assert.equal(after.tables.tu_tasks_v1[0].percent,60);
  assert.equal(memoryFlow(f.db,b,body,start).folderId,taken.folderId);assert.equal(memoryFlow(f.db,b,{kind:'list'},start).imports.length,0);
  f.advance(86400001);assert.equal((await f.status(proof)).reason,'expired');
});
test('stage7 approved and held resources, isolated legacy publications and referenced copies are distinguished before writing',async()=>{
  const held=fixture(new Set([a]));assert.equal((await held.prepare()).reason,'data-hold');assert.ok(!held.db.accountErased(a));
  const alias='member-'+randomUUID(),social={identities:new Map([[a,alias]]),repository:{flows:[{id:'legacy-flow',ownerId:alias,currentVersionId:'old-v'}],
    versions:[{id:'old-v',flowId:'legacy-flow',createdBy:alias}]}};
  const db=new TuMemoryBackend([a,b],()=>start),migration=new MemoryMigration(db,new Map(),()=>start,social);
  const service=new MemoryErasure(migration,()=>start);assert.equal(service.prepare(a).counts.publishedFlows,1);
  const source={...social,repository:{...social.repository,posts:[{flowId:'legacy-flow'}]}};
  const held2=new MemoryErasure(new MemoryMigration(db,new Map(),()=>start,source),()=>start);assert.throws(()=>held2.prepare(a),/data-hold/);
  service.erase(a,{...service.prepare(a),issued:start},'synthetic-receipt');assert.equal(migration.accountLegacy(a).count,0);assert.equal(db.accountErased(b),false);
});
test('stage7 production adapter: verified user, signed delete, gated confirmation lookup with no bearer or address',async()=>{
  const project=ALPHA_ENVIRONMENT_POLICY.developmentProject,key=Buffer.alloc(32,6),session=randomUUID(),realEnv={...env,FLOWME_ALPHA_TU_BACKEND:'rpc',FLOWME_ALPHA_ENABLED:'development-only',
    FLOWME_ALPHA_PROJECT_REF:project,FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback',FLOWME_ALPHA_M3_SIGNING_KEY:key.toString('hex')};
  const boundary={owner:a,session,epoch:2,cursor:5,legacyRevision:-1,sourceFence:'a'.repeat(64),counts:{tasks:0,folders:0,repeats:0,dayMemos:0,publishedFlows:0,legacyDocuments:0}};
  const proof=makeTicket(boundary,'skip',key,start),seen:string[]=[];
  const fetcher:typeof fetch=async(url,init)=>{
    const path=new URL(String(url)).pathname;seen.push(path);
    if(path==='/auth/v1/user')return Response.json({id:a,is_anonymous:false});
    const args=JSON.parse(String(init?.body));
    if(path.endsWith('prepare_v1'))return Response.json({ok:true,value:boundary});
    const raw=JSON.parse(args.input_text),status=path.endsWith('status_v1');
    assert.equal(args.signature,rpcSignature(key,status?'-':a,status?'status':'delete',args.input_text));assert.equal(raw.receipt,receiptKey(proof));assert.equal(raw.owner,undefined);
    if(status)assert.equal(new Headers(init?.headers).has('authorization'),false);
    return Response.json({ok:true,value:status?true:{state:'deleted',receipt:raw.receipt}});
  };
  const handler=createAccountHandler(realEnv,fetcher,undefined,()=>start);
  const off=await createAccountHandler({...realEnv,FLOWME_ALPHA_TU_ACCOUNT_DELETE:''},fetcher)(req({kind:'prepare',exportChoice:'skip'}));
  assert.equal(off.status,403);assert.equal(seen.length,0);
  const prep=await (await handler(req({kind:'prepare',exportChoice:'skip'},a,'Bearer '+randomUUID()))).json();
  assert.equal(openTicket(prep.value.proof,key,start,'delete').session,session);
  assert.equal((await (await handler(req({kind:'delete',proof,confirmation:'지우기'},a,'Bearer '+randomUUID()))).json()).value.ownerTag,ownerTag(a,proof));
  const status=await (await handler(req({kind:'status',proof},b,''))).json();assert.equal(status.value.ownerTag,ownerTag(a,proof));assert.equal(seen.filter(p=>p==='/auth/v1/user').length,2);
});

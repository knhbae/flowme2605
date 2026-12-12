// Flow 링크로 보내기 1단계 (12/5; FLOW-WRITE-SEND-PLAN-v2 §2-2 원칙 3·4, §5-4, §6-2 DB-1): link.create on the memory backend
// with the switches on and off, the login-free read of the link, 끄기 → 옛 주소 404 → 다시 만들기 새 주소, the 판 fixed as
// sent, the privacy contract on what goes out, and the database change (20261205120000) read statically. Synthetic rows only.
import assert from 'node:assert/strict';
import {createHash,createHmac,randomBytes,randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {ALPHA_ENVIRONMENT_POLICY} from '../../integrated-poc/alpha-persistence/environment';
import {countMyFlows,mergeMyFlows,serverFlowDraft} from '../compute/flow-hub';
import {folderToFlowV14,type FolderToFlowInput} from '../flow/folder-to-flow';
import type {FlowState} from '../flow/api';
import type {FlowDraft,FlowDraftV14} from '../flow/types';
import {newBatchId,newCmdId,newDeviceId,newFolderId,newOpId,newTaskId} from '../model/ids';
import type {TuOp} from '../model/ops';
import {createFlowHandler,linksOpen,listingOpen,memoryFlow} from './flow-handler';
import {createPublicFlowReader} from './flow-public';
import {FlowError,fixedHeadRefusal,type Plan} from './flow-state';
import {localTuBackend,TuMemoryBackend} from './memory-backend';
import {canonicalPublic} from '../../../../components/flow/task-unit/flow-public/canonical';

const owner='00000000-0000-4000-8000-000000000001';
const origin='http://localhost:3104';
const noNetwork:typeof fetch=async()=>{throw new Error('Unexpected external request');};
// The local fixture: memory backend, development, links open (FLOWME_ALPHA_TU_PUBLIC), dates gate on (v1.4 drafts).
const ON={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_BACKEND:'memory',FLOWME_ALPHA_STAGE:'development',FLOWME_ALPHA_TU_PUBLIC:'enabled',
  FLOWME_TU_MIN_READ:'3',FLOWME_TU_DATES_WRITE:'on'};
const OFF={...ON,FLOWME_ALPHA_TU_PUBLIC:undefined};
// 공개 Flow 올리기 (FLOWME_ALPHA_TU_PUBLIC_LISTING, default off)
const LISTING={FLOWME_ALPHA_TU_PUBLIC_LISTING:'enabled'};

function apply(backend:TuMemoryBackend,who:string,op:TuOp){
  const reply=backend.handle(who,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),
    commands:[{cmdId:newCmdId(),ops:[op]}]}} as never);
  assert.ok(reply.ok&&reply.value&&'results' in reply.value,JSON.stringify(reply));
  assert.equal(reply.value.results[0].result,'applied');
}
function folderIn(backend:TuMemoryBackend,who=owner,title='이사 준비'){
  const id=newFolderId();
  apply(backend,who,{kind:'folder.put',id,opId:newOpId(),at:Date.now(),row:{title,sort_key:'A'}} as TuOp);
  return id;
}

// ───────── the sheet's draft (F1 folderToFlowV14) over a folder that holds everything ① must keep home ─────────
let order=0;
const row=(folder:string,id:string,title:string,extra:Record<string,unknown>={})=>({id,folder_id:folder,parent_id:null,title,memo:null,
  sort_key:'k'+String(++order).padStart(4,'0'),do_unit:'none',do_date:null,do_time:null,due_date:null,deleted_at:null,own_values:{},repeat_from:null,
  status:'open',percent:0,done_on:null,owner_id:owner,postpone_count:0,notify_off:false,...extra});
const day=(date:string,extra:Record<string,unknown>={})=>({do_unit:'day',do_date:date,...extra});
function sheetDraft(folder:string):FlowDraftV14{
  const input={
    folder:{id:folder,title:'이사 준비',ext:{sections:[{key:'sec-before',label:'이사 전'}]}},
    tasks:[
      row(folder,'task-move-77','이삿날',day('2026-12-20',{own_values:{milestone:true,section:'sec-before'}})),
      row(folder,'task-pack-77','짐 싸기',day('2026-12-06',{do_time:'21:30',memo:'현관 비밀번호 1234',postpone_count:3,notify_off:true,
        own_values:{base:{id:'task-move-77',gap:{months:0,days:-14}},section:'sec-before'}})),
      row(folder,'task-box-77','상자 사기',{parent_id:'task-pack-77',folder_id:null}),
      row(folder,'task-addr-77','전입신고',day('2026-12-21',{status:'done',percent:100,done_on:'2026-12-03',
        own_values:{base:{id:'task-move-77',gap:{months:0,days:1}}}})),
      row('folder-other-77','task-x-77','SECRET-OTHER 다른 폴더 일',day('2026-12-14')),
    ],
    repeats:[],
  } as unknown as FolderToFlowInput;
  return folderToFlowV14(input).draft;
}
const BANNED=(folder:string)=>[owner,folder,'folder-other-77','task-move-77','task-pack-77','task-box-77','task-addr-77','task-x-77','sec-before',
  'SECRET-OTHER','현관 비밀번호','1234','2026-12-20','12-20','12/20','2026-12-03','done_on','percent','postpone','notify','status','visibility','unlisted','owner'];

function client(backend:TuMemoryBackend,env:Record<string,string|undefined>=ON,who=owner){
  const handler=createFlowHandler(env,noNetwork,backend);
  return async(body:Record<string,unknown>)=>{
    const write=body.kind==='list'?body:{requestId:randomUUID(),epoch:1,...body};
    const r=await handler(new Request(origin+'/api/alpha/flows',{method:'POST',body:JSON.stringify(write),
      headers:{'content-type':'application/json',authorization:'Bearer tu-local-fixture.'+who,'x-flowme-tu-read':'3'}}));
    const reply=r.status===404?null:await r.json() as {ok:boolean;value:FlowState;reason?:string};
    return {status:r.status,reply,value:reply?.value as FlowState};
  };
}
// The recipient: no sign-in, no Authorization, the same local check as /alpha/f/[flowId].
const read=(flowId:string,env:Record<string,string|undefined>=ON)=>createPublicFlowReader(env,noNetwork)(flowId,new Request(origin+'/alpha/f/'+flowId));
const incoming=async()=>new Headers({host:'localhost:3104'});

test('스위치 꺼짐: link.create는 404, 저장되는 것 없음 (TU_PUBLIC 꺼짐 · 원격에서 공개 승인 없음)',async()=>{
  const backend=new TuMemoryBackend([owner]),folder=folderIn(backend);
  const draft=sheetDraft(folder);
  const off=await client(backend,OFF)({kind:'link.create',sourceId:folder,draft});
  assert.equal(off.status,404);
  assert.equal(backend.flowSnapshot(owner).heads.length,0);
  // The rule the app and the API share.
  assert.equal(linksOpen(ON),true);
  assert.equal(linksOpen(OFF),false);
  assert.equal(linksOpen({FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC:'enabled'}),false,'remote, public on, approval missing');
  assert.equal(linksOpen({FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_TU_PUBLIC_APPROVAL:'approved'}),true);
  assert.equal(linksOpen({FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC_APPROVAL:'approved'}),false,'approval alone opens nothing');
  // A remote backend with the public flag but no approval: 404 before any network call (no sign-in check, no write).
  const project=ALPHA_ENVIRONMENT_POLICY.developmentProject;
  const remote={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_STAGE:'development',FLOWME_ALPHA_ENABLED:'development-only',
    FLOWME_ALPHA_PROJECT_REF:project,FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',
    FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback',FLOWME_ALPHA_M3_SIGNING_KEY:randomBytes(32).toString('hex')};
  let calls=0;
  const handler=createFlowHandler(remote,async()=>{calls++;throw Error('no network');});
  const plain=plainDraft();
  const r=await handler(new Request(origin+'/api/alpha/flows',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+randomUUID(),'Content-Type':'application/json'},
    body:JSON.stringify({kind:'link.create',requestId:randomUUID(),epoch:1,sourceId:folder,draft:plain})}));
  assert.equal(r.status,404);
  assert.equal(calls,0);
});

test('링크 만들기 → 로그인 없이 열림 → 끄기 → 옛 주소 404 → 다시 만들기 새 주소 (판 고정, 링크 하나)',async()=>{
  const backend=localTuBackend,folder=folderIn(backend);
  const send=client(backend);
  const draft=sheetDraft(folder);
  const made=await send({kind:'link.create',sourceId:folder,draft});
  assert.equal(made.status,200,JSON.stringify(made.reply));
  const flowId=made.value.flowId!;
  const owned=made.value.flows.find(f=>f.id===flowId)!;
  assert.equal(owned.link,true);
  assert.equal(owned.folderId,folder);
  assert.equal(owned.draft,null,'published at once, no draft');
  assert.equal(owned.archived,false);
  assert.equal(owned.published?.steps.length,draft.steps.length);
  // A link is neither one of "내 Flow" (no 고치기 on a fixed 판) nor a public Flow (no '공개 중' on the folder).
  assert.equal(serverFlowDraft(owned),null);
  assert.equal(countMyFlows([owned],[]),0);
  assert.deepEqual(mergeMyFlows({owned:[owned],today:'2026-12-05'}),[]);
  for(const file of ['folders/FolderJourneyList.tsx','folders/FoldersView.tsx']){
    const src=fs.readFileSync(path.join(__dirname,'../../../../components/flow/task-unit',file),'utf8');
    assert.match(src,/published\s*&&\s*!(f|flow)\.archived\s*&&\s*!(f|flow)\.link\)/,file);
  }

  // The recipient opens it without signing in, on the fixture route and (with the approval) on /f.
  const opened=await read(flowId);
  assert.ok(opened,'the link opens without sign-in');
  assert.equal(opened!.title,'이사 준비');
  assert.deepEqual(await canonicalPublic(flowId,{},ON,incoming,(id,request,version)=>createPublicFlowReader(ON,noNetwork)(id,request,version)),
    {kind:'redirect',path:'/alpha/f/'+flowId});
  const approved={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_TU_PUBLIC_APPROVAL:'approved'};
  assert.equal((await canonicalPublic(flowId,{},approved,incoming,async()=>opened))?.kind,'page','the approved /f route takes the link as it is');

  // One live link per folder: the sheet shows it instead of making another.
  const twice=await send({kind:'link.create',sourceId:folder,draft});
  assert.equal(twice.status,400);
  assert.equal(twice.reply?.reason,'link-exists');

  // Fixed as sent: the folder changes, the link does not; no new 판 goes on it.
  apply(backend,owner,{kind:'task.put',id:newTaskId(),opId:newOpId(),at:Date.now(),row:{title:'보낸 뒤 더한 비밀 일',folder_id:folder,do_unit:'none',sort_key:'Z',memo:'보낸 뒤 메모'}} as TuOp);
  assert.deepEqual(await read(flowId),opened);
  const head=backend.flowSnapshot(owner).heads.find(h=>h.id===flowId)!;
  const plain=plainDraft();
  const reissue=await send({kind:'draft.create',folderId:folder,flowId,base:head.seq,draft:plain});
  assert.equal(reissue.reply?.reason,'link-fixed');

  // 끄기: the address stops opening, for good.
  const off=await send({kind:'flow.withdraw',flowId,base:head.seq});
  assert.equal(off.status,200);
  assert.equal(off.value.flows.find(f=>f.id===flowId)?.archived,true);
  assert.equal(await read(flowId),null,'the old address is 404');
  assert.equal(await canonicalPublic(flowId,{},ON,incoming,(id,request,version)=>createPublicFlowReader(ON,noNetwork)(id,request,version)),null);
  const after=backend.flowSnapshot(owner).heads.find(h=>h.id===flowId)!;
  assert.equal((await send({kind:'draft.create',folderId:folder,flowId,base:after.seq,draft:plain})).reply?.reason,'withdrawn');

  // 다시 만들기: a new Flow, a new address; the old one stays closed.
  const again=await send({kind:'link.create',sourceId:folder,draft});
  assert.equal(again.status,200);
  const next=again.value.flowId!;
  assert.notEqual(next,flowId);
  assert.notEqual(again.value.versionId,made.value.versionId);
  assert.ok(await read(next));
  assert.equal(await read(flowId),null);
  assert.deepEqual(again.value.flows.filter(f=>f.link&&!f.archived).map(f=>f.id),[next]);

  // A task can be the source too (F6 할 일에서 Flow 보내기); a missing one is refused.
  const taskId=newTaskId();
  apply(backend,owner,{kind:'task.put',id:taskId,opId:newOpId(),at:Date.now(),row:{title:'발표 준비',folder_id:folder,do_unit:'none',sort_key:'T'}} as TuOp);
  assert.equal((await send({kind:'link.create',sourceId:taskId,draft:plain})).status,200);
  assert.equal((await send({kind:'link.create',sourceId:'task-not-here',draft:plain})).reply?.reason,'folder-missing');
  // the empty or untitled is not sent
  assert.equal((await send({kind:'link.create',sourceId:folder+'x',draft:{...plain,steps:[]}})).reply?.reason,'folder-missing');
  const other=folderIn(backend,owner,'빈 폴더');
  assert.equal((await send({kind:'link.create',sourceId:other,draft:{...plain,steps:[]}})).reply?.reason,'source-required');
  assert.equal((await send({kind:'link.create',sourceId:other,draft:{...plain,title:' '}})).reply?.reason,'source-required');
});

test('개인정보: 링크로 나간 내용에 실제 날짜·끝낸 기록·메모·id·다른 폴더·unlisted 표시가 0건',async()=>{
  // a second folder of the same account (folder names are unique in an account)
  const backend=localTuBackend,folder=folderIn(backend,owner,'이사 준비 둘');
  const made=await client(backend)({kind:'link.create',sourceId:folder,draft:sheetDraft(folder)});
  assert.equal(made.status,200,JSON.stringify(made.reply));
  const opened=await read(made.value.flowId!);
  assert.ok(opened);
  const {flowId:_f,versionId:_v,publishedAt:_p,...content}=opened!;
  const text=JSON.stringify(content);
  for(const banned of BANNED(folder))assert.ok(!text.includes(banned),banned);
  assert.doesNotMatch(text,/\d{4}-\d{2}-\d{2}/,'no real dates');
  // stored: the unlisted mark is in the version's ext, never in the draft or the public answer
  const version=backend.flowSnapshot(owner).versions.find(v=>v.flow_id===made.value.flowId)!;
  assert.deepEqual(version.ext.visibility,'unlisted');
  assert.equal(version.status,'published');
  assert.ok(!JSON.stringify(made.value.flows.find(f=>f.id===made.value.flowId)).includes('unlisted'));
});

test('같은 규칙을 저장소도 지킨다 (링크만): 끈 링크를 다시 열거나 링크의 판을 옮기는 계획은 거절, 내린 공개 Flow는 next7처럼 같은 Flow에 새 판 (DB 20261205120000과 같은 규칙)',()=>{
  const backend=new TuMemoryBackend([owner]),folder=folderIn(backend),linkFolder=folderIn(backend,owner,'링크 폴더');
  const flow=(body:Record<string,unknown>)=>memoryFlow(backend,owner,{requestId:randomUUID(),epoch:1,...body}) as FlowState;
  const head=(id:string)=>backend.flowSnapshot(owner).heads.find(h=>h.id===id)!;
  const plain=plainDraft();
  // A public Flow taken down: a new 판 on the same Flow, as next7 (Codex next8 r1 FIX 1).
  const created=flow({kind:'draft.create',folderId:folder,draft:plain});
  const a=created.flowId!;
  flow({kind:'flow.publish',flowId:a,base:head(a).seq,confirmed:true});
  flow({kind:'flow.withdraw',flowId:a,base:head(a).seq});
  const again=flow({kind:'draft.create',folderId:folder,flowId:a,base:head(a).seq,draft:plain});
  assert.equal(again.flowId,a);
  assert.equal(again.flows.find(f=>f.id===a)?.draft?.number,2);
  const s=backend.flowSnapshot(owner),h=s.heads.find(h=>h.id===a)!;
  assert.equal(fixedHeadRefusal(s.heads,s.versions,[{...h,archived:false,current_version_id:'fver-'+randomUUID()}]),null,'a public Flow reopens with a new 판');
  // A link turned off: the planner refuses a new 판 on it, and the store refuses a plan that would reopen it anyway.
  const made=flow({kind:'link.create',sourceId:linkFolder,draft:plain}),link=made.flowId!;
  assert.equal(flow({kind:'draft.create',folderId:linkFolder,draft:plain}).flowId!==link,true,'a new Flow for the same folder is fine (new address)');
  flow({kind:'flow.withdraw',flowId:link,base:head(link).seq});
  assert.throws(()=>flow({kind:'draft.create',folderId:linkFolder,flowId:link,base:head(link).seq,draft:plain}),(e:unknown)=>e instanceof FlowError&&e.message==='withdrawn');
  const s2=backend.flowSnapshot(owner),off=s2.heads.find(h=>h.id===link)!;
  const reopen:Plan={from:s2.cursor,to:s2.cursor+1,epoch:1,rows:{heads:[{...off,archived:false,seq:s2.cursor+1}],versions:[],imports:[],tasks:[],folders:[],repeats:[],occurrences:[],dayRecords:[]},
    removedDrafts:[],outcome:{flowId:off.id},publication:null};
  assert.throws(()=>backend.commitFlow(owner,reopen,randomUUID(),'0'.repeat(64),'flow.publish'),(e:unknown)=>e instanceof FlowError&&e.message==='withdrawn');
  assert.equal(fixedHeadRefusal(s2.heads,s2.versions,[off]),null,'staying off is fine');
  assert.equal(fixedHeadRefusal(s2.heads,s2.versions,[{...off,current_version_id:null}]),'withdrawn');
  // A live link's current version never moves; turning it off is fine.
  const live={...off,id:'flow-'+randomUUID(),archived:false};
  const v={...s2.versions.find(v=>v.id===off.current_version_id)!,id:'fver-'+randomUUID(),flow_id:live.id};
  live.current_version_id=v.id;
  assert.deepEqual(v.ext,{visibility:'unlisted'});
  assert.equal(fixedHeadRefusal([live],[v],[{...live,current_version_id:'fver-'+randomUUID()}]),'link-fixed');
  assert.equal(fixedHeadRefusal([live],[v],[{...live,archived:true}]),null,'turning a link off is fine');
});

test('Codex next8 r1 FIX 1: 내린 공개 Flow에 같은 id로 draft.create → 200, 그 Flow의 2판 (스위치 꺼짐 · 켜짐 · LISTING 켜짐)',async()=>{
  const plain=plainDraft();
  for(const env of [OFF,ON,{...ON,...LISTING}]){
    const backend=new TuMemoryBackend([owner]),folder=folderIn(backend);
    // switch off is draft-only: the account names the preview (as the QA seed does)
    (backend as unknown as {accounts:Map<string,{s3:Map<string,unknown>}>}).accounts.get(owner)!.s3.set('preferences:account',
      {id:'account',settings:{ui_preview:'today-v4'},seq:0,updated_at:new Date().toISOString()});
    const memo=(body:Record<string,unknown>)=>memoryFlow(backend,owner,{requestId:randomUUID(),epoch:1,...body}) as FlowState;
    const head=(id:string)=>backend.flowSnapshot(owner).heads.find(h=>h.id===id)!;
    const a=memo({kind:'draft.create',folderId:folder,draft:plain}).flowId!;
    memo({kind:'flow.publish',flowId:a,base:head(a).seq,confirmed:true});
    memo({kind:'flow.withdraw',flowId:a,base:head(a).seq});
    const r=await client(backend,env)({kind:'draft.create',folderId:folder,flowId:a,base:head(a).seq,draft:plain});
    const label=env.FLOWME_ALPHA_TU_PUBLIC?('FLOWME_ALPHA_TU_PUBLIC_LISTING' in env?'listing on':'public on'):'off';
    assert.equal(r.status,200,label+' '+JSON.stringify(r.reply));
    assert.equal(r.value.flowId,a,label);
    assert.equal(r.value.flows.find(f=>f.id===a)?.draft?.number,2,label);
  }
  // The Flow tab's '새 판으로 다시 내기' keeps the Flow id for a public Flow (a link is not reissued there).
  const manager=fs.readFileSync(path.resolve(__dirname,'../../../../components/flow/task-unit/flows/FlowManager.tsx'),'utf8');
  assert.match(manager,/show\(\{kind:'edit',id:f\.id,folderId:f\.folderId,draft:pickDraft\(data\)\}\)\}>새 판으로 다시 내기/);
  assert.match(manager,/f\.link\?<LinkOwned \{\.\.\.p\} flow=\{f\}\/>:<Owned/);
});

test('원격 길: link.create는 공개 승인이 있을 때만 서명해 보내고, 계획은 새 Flow 한 판(unlisted, published)뿐',async()=>{
  const db=new TuMemoryBackend([owner]),folder=folderIn(db);
  const project=ALPHA_ENVIRONMENT_POLICY.developmentProject,key=randomBytes(32);
  const env={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_TU_PUBLIC_APPROVAL:'approved',FLOWME_ALPHA_STAGE:'development',
    FLOWME_ALPHA_ENABLED:'development-only',FLOWME_ALPHA_PROJECT_REF:project,FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',
    FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback',FLOWME_ALPHA_M3_SIGNING_KEY:key.toString('hex')};
  const requestId=randomUUID(),command={kind:'link.create',epoch:1,requestId,sourceId:folder,draft:plainDraft()};
  let sent:{kind:string;plan:Plan}|null=null,answer:Record<string,unknown>={ok:true,subject:owner,replay:false};
  const handler=createFlowHandler(env,async(input,init)=>{
    const where=new URL(String(input)).pathname;
    if(where==='/auth/v1/user')return Response.json({id:owner,is_anonymous:false});
    if(where.endsWith('flow_read_v1'))return Response.json({ok:true,subject:owner,snapshot:db.flowSnapshot(owner),published:null,receipt:null});
    assert.ok(where.endsWith('flow_publish_v1'));
    const {command_text,proof}=JSON.parse(String(init?.body));
    assert.equal(proof,createHmac('sha256',key).update(owner+'\nflowme-tu-flow/1\n'+command_text).digest('hex'));
    sent=JSON.parse(command_text);
    return Response.json(answer);
  });
  const post=(body:unknown)=>handler(new Request(origin+'/api/alpha/flows',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+randomUUID(),'Content-Type':'application/json'},body:JSON.stringify(body)}));
  const r=await post(command);
  assert.equal(r.status,200);
  assert.equal(sent!.kind,'link.create');
  const plan=sent!.plan;
  assert.equal(plan.rows.heads.length,1);
  assert.equal(plan.rows.versions.length,1);
  assert.equal(plan.rows.heads[0].source_folder_id,folder);
  assert.equal(plan.rows.heads[0].current_version_id,plan.rows.versions[0].id);
  assert.equal(plan.rows.versions[0].status,'published');
  assert.equal(plan.rows.versions[0].number,1);
  assert.deepEqual(plan.rows.versions[0].ext,{visibility:'unlisted'});
  for(const k of ['tasks','folders','repeats','occurrences','dayRecords','imports'] as const)assert.equal(plan.rows[k].length,0,k);
  const value=(await r.json()).value as FlowState;
  assert.equal(value.flows.find(f=>f.id===value.flowId)?.link,true);
  // The database before 20261205120000 answers 'invalid' for the new kind: the app says so, nothing more.
  answer={ok:false,reason:'invalid'};
  assert.equal((await post({...command,requestId:randomUUID()})).status,503);
  // and its own refusals pass through by name
  answer={ok:false,reason:'link-fixed'};
  const refused=await post({...command,requestId:randomUUID()});
  assert.equal(refused.status,400);
  assert.equal((await refused.json()).reason,'link-fixed');
});

// ───────── 공개 Flow 올리기 switch (FLOWME_ALPHA_TU_PUBLIC_LISTING, default off): stage 1 opens links only ─────────
test('LISTING 스위치 · memory: 꺼지면 공개하기만 404, 링크 · 링크 끄기 · 이전 공개 Flow 내리기 · 받는 사람 가져오기는 된다; 켜면 공개된다',async()=>{
  const taker='00000000-0000-4000-8000-0000000000f2';
  const backend=new TuMemoryBackend([owner,taker]),folder=folderIn(backend),linkFolder=folderIn(backend,owner,'링크 폴더');
  assert.equal(listingOpen(ON),false,'default off');
  assert.equal(listingOpen({...ON,...LISTING}),true);
  assert.equal(listingOpen({...OFF,...LISTING}),false,'listing alone opens nothing');
  const send=client(backend,ON),take=client(backend,ON,taker),plain=plainDraft();
  // what the reader answers (memory: createPublicFlowReader reads the same publishedFlow, of localTuBackend)
  const pubOf=(id:string)=>backend.publishedFlow(id);
  const choice={anchor:'2026-12-15',selected:plain.steps.map(s=>s.id),past:{}};
  const memo=(body:Record<string,unknown>)=>memoryFlow(backend,owner,{requestId:randomUUID(),epoch:1,...body}) as FlowState;
  const head=(id:string)=>backend.flowSnapshot(owner).heads.find(h=>h.id===id)!;
  // drafts as before
  const created=await send({kind:'draft.create',folderId:folder,draft:plain});
  assert.equal(created.status,200);
  const a=created.value.flowId!;
  // 공개하기: 404, nothing goes public
  assert.equal((await send({kind:'flow.publish',flowId:a,base:head(a).seq,confirmed:true})).status,404);
  assert.equal(backend.publishedFlow(a),null);
  // links work: made, opened without sign-in, taken by someone else after signing in, turned off
  const made=await send({kind:'link.create',sourceId:linkFolder,draft:plain});
  assert.equal(made.status,200,JSON.stringify(made.reply));
  const link=made.value.flowId!,linked=pubOf(link);
  assert.ok(linked);
  const tookLink=await take({kind:'import.create',flowId:link,versionId:linked!.versionId,folderName:'링크로 받은 계획',today:'2026-12-05',choice});
  assert.equal(tookLink.status,200,JSON.stringify(tookLink.reply));
  // 받은 쪽 Flow 탭 (import.*) stays: 멈추기 on what was taken
  const imp=tookLink.value.imports.find(i=>i.flowId===link)!;
  assert.equal((await take({kind:'import.pause',importId:imp.id,base:imp.seq})).status,200);
  assert.equal((await send({kind:'flow.withdraw',flowId:link,base:head(link).seq})).status,200);
  assert.equal(pubOf(link),null);
  // A Flow published before (as when publishing was open): still opens and is taken, and 내리기 works with listing off.
  memo({kind:'flow.publish',flowId:a,base:head(a).seq,confirmed:true});
  const old=pubOf(a);
  assert.ok(old);
  assert.equal((await take({kind:'import.create',flowId:a,versionId:old!.versionId,folderName:'예전 공개 계획',today:'2026-12-05',choice})).status,200);
  const down=await send({kind:'flow.withdraw',flowId:a,base:head(a).seq});
  assert.equal(down.status,200);
  assert.equal(down.value.flows.find(f=>f.id===a)?.archived,true);
  assert.equal(pubOf(a),null);
  // The listing flag and creator invitation are both necessary.
  const on=client(backend,{...ON,...LISTING});
  const b=(await on({kind:'draft.create',folderId:folder,draft:plain})).value.flowId!;
  backend.firstCut.makers.add(owner);
  assert.equal((await on({kind:'flow.publish',flowId:b,base:head(b).seq,confirmed:true})).status,404);
  backend.firstCut.enabled=true;
  assert.equal((await on({kind:'flow.publish',flowId:b,base:head(b).seq,confirmed:true})).status,200);
  assert.ok(pubOf(b));
  // and links do not need it
  assert.equal((await on({kind:'link.create',sourceId:linkFolder,draft:plain})).status,200);
});

test('LISTING 스위치 · 승인된 원격: 꺼지면 공개하기는 네트워크 없이 404, 링크 · 내리기 · 가져오기는 서명해 보낸다; 켜면 공개하기도 보낸다',async()=>{
  const db=new TuMemoryBackend([owner]),folder=folderIn(db),linkFolder=folderIn(db,owner,'링크 폴더');
  const project=ALPHA_ENVIRONMENT_POLICY.developmentProject,key=randomBytes(32);
  const env={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_TU_PUBLIC_APPROVAL:'approved',FLOWME_ALPHA_STAGE:'development',
    FLOWME_ALPHA_ENABLED:'development-only',FLOWME_ALPHA_PROJECT_REF:project,FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',
    FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback',FLOWME_ALPHA_M3_SIGNING_KEY:key.toString('hex')};
  const plain=plainDraft(),memo=(body:Record<string,unknown>)=>memoryFlow(db,owner,{requestId:randomUUID(),epoch:1,...body}) as FlowState;
  const head=(id:string)=>db.flowSnapshot(owner).heads.find(h=>h.id===id)!;
  const draftA=memo({kind:'draft.create',folderId:folder,draft:plain}).flowId!;
  const oldB=memo({kind:'draft.create',folderId:linkFolder,draft:plain}).flowId!;
  memo({kind:'flow.publish',flowId:oldB,base:head(oldB).seq,confirmed:true});
  let calls=0,signed:string[]=[],invited=false;
  const fetcher:typeof fetch=async(input,init)=>{
    calls++;
    const where=new URL(String(input)).pathname;
    if(where.endsWith('flowme_tu_firstcut_v1'))return Response.json({creator:invited,ai:false,visitor:false,received:[]});
    if(where==='/auth/v1/user')return Response.json({id:owner,is_anonymous:false});
    if(where.endsWith('flow_read_v1')){
      const {source_flow,source_version}=JSON.parse(String(init?.body));
      return Response.json({ok:true,subject:owner,snapshot:db.flowSnapshot(owner),published:source_flow?db.publishedFlow(source_flow,source_version):null,receipt:null});
    }
    assert.ok(where.endsWith('flow_publish_v1'),where);
    const {command_text,proof}=JSON.parse(String(init?.body));
    assert.equal(proof,createHmac('sha256',key).update(owner+'\nflowme-tu-flow/1\n'+command_text).digest('hex'));
    signed.push(JSON.parse(command_text).kind);
    return Response.json({ok:true,subject:owner,replay:false});
  };
  const post=(e:Record<string,string>,body:Record<string,unknown>)=>createFlowHandler(e,fetcher)(new Request(origin+'/api/alpha/flows',{method:'POST',
    headers:{Origin:origin,Authorization:'Bearer '+randomUUID(),'Content-Type':'application/json'},body:JSON.stringify({requestId:randomUUID(),epoch:1,...body})}));
  // off: 공개하기 is 404 before any network call
  assert.equal((await post(env,{kind:'flow.publish',flowId:draftA,base:head(draftA).seq,confirmed:true})).status,404);
  assert.equal(calls,0);
  // off: the link, 내리기 of the Flow published before, and 가져오기 go through the signed write
  assert.equal((await post(env,{kind:'link.create',sourceId:folder,draft:plain})).status,200);
  assert.equal((await post(env,{kind:'flow.withdraw',flowId:oldB,base:head(oldB).seq})).status,200);
  const pub=db.publishedFlow(oldB)!;
  assert.equal((await post(env,{kind:'import.create',flowId:oldB,versionId:pub.versionId,folderName:'가져온 계획',today:'2026-12-05',
    choice:{anchor:'2026-12-15',selected:plain.steps.map(s=>s.id),past:{}}})).status,200);
  assert.deepEqual(signed,['link.create','flow.withdraw','import.create']);
  assert.equal((await post({...env,...LISTING},{kind:'flow.publish',flowId:draftA,base:head(draftA).seq,confirmed:true})).status,404);
  invited=true;
  // on: 공개하기 is signed and sent as well
  assert.equal((await post({...env,...LISTING},{kind:'flow.publish',flowId:draftA,base:head(draftA).seq,confirmed:true})).status,200);
  assert.deepEqual(signed.at(-1),'flow.publish');
});

test('LISTING 스위치 · 앱: 공개하기는 LISTING이 켜질 때만 (꺼지면 초안 전용 계정처럼 닫힌 공개하기), 링크는 따로',()=>{
  const repo=path.resolve(__dirname,'../../../..');
  const page=fs.readFileSync(path.join(repo,'app/alpha/tu/page.tsx'),'utf8');
  assert.match(page,/flowListing=\{process\.env\.FLOWME_ALPHA_TU_PUBLIC_LISTING==='enabled'\}/);
  const app=fs.readFileSync(path.join(repo,'components/flow/task-unit/TuApp.tsx'),'utf8');
  assert.match(app,/flowListing=false\}/);
  assert.match(app,/publishing=\{flows&&flowListing&&cut.creator\} links=\{flows&&flowLinks\}/);
});

// ───────── the database change, read as text (not applied anywhere) ─────────
const root=path.resolve(__dirname,'../../../..');
const sql=(file:string)=>fs.readFileSync(path.join(root,'supabase',file),'utf8').replace(/\r/g,'');
const body=(text:string)=>{const m=/create or replace function flowme_private\.tu_flow_publish_v1\(command_text text,proof text\)[\s\S]*?\$write\$([\s\S]*?)\$write\$/.exec(text);assert.ok(m);return m![1];};
const md5=(x:string)=>createHash('md5').update(x).digest('hex');
test('DB 20261205120000: 함수 하나(tu_flow_publish_v1)만, 권한 변경 없음, md5 가드와 되돌리기가 서로 맞다',()=>{
  const migration=sql('migrations/20261205120000_flowme_tu_flow_link_v1.sql');
  const rollback=sql('rollback/20261205120000_flowme_tu_flow_link_v1.sql');
  const verify=sql('operator/20261205120000_flowme_tu_flow_link_v1_verify.sql');
  const base=body(sql('migrations/20261126160000_flowme_tu_repeat_extras_v1.sql'));
  const next=body(migration);
  const B=md5(base),N=md5(next);
  assert.equal(B,'7c5f1d804c4d57b9189932abbb946c4e','the body production runs since 11/26');
  assert.equal(md5(body(rollback)),B,'rollback restores the 11/26 body');
  for(const text of [migration,rollback,verify])for(const m of [B,N])assert.ok(text.includes(m),m);
  // the only differences: the kind and the two refusals
  assert.equal(next.replace("'flow.withdraw','link.create','import.create'","'flow.withdraw','import.create'")
    .replace(/ -- 20261205120000[\s\S]*?"link-fixed"\}';end if;\n/,''),base);
  assert.equal(N,'b822a4a8ecb0efac2f98649b5a0e68f6','the applied body (links only, Codex next8 r1 FIX 1)');
  // both refusals are for links only: a public Flow taken down keeps taking a new 판 (next7)
  const [withdrawn,fixed]=next.split('"reason":"withdrawn"');
  assert.match(withdrawn.slice(withdrawn.lastIndexOf(' if exists(')),/where v\.ext->>'visibility'='unlisted' and h\.archived\n/);
  assert.match(fixed,/where v\.ext->>'visibility'='unlisted' and r\.current_version_id is distinct from h\.current_version_id\)[\s\S]*"reason":"link-fixed"/);
  // no grant, revoke, table or other function change; one create or replace in each
  for(const text of [migration,rollback]){
    assert.doesNotMatch(text,/^\s*(grant|revoke|alter|create table|drop)\b/im);
    assert.equal(text.match(/create or replace function/g)?.length,1);
    assert.match(text,/BASE_CHANGED/);assert.match(text,/AFTER_MISMATCH/);
  }
  assert.match(verify,/^begin read only;/m);assert.match(verify,/^rollback;\s*$/m);
  assert.doesNotMatch(verify,/^\s*(insert|update|delete|create|alter|grant|revoke|drop)\b/im);
  assert.equal(fs.existsSync(path.join(root,'supabase/migrations/20261205120000_flowme_tu_flow_link_v1_public_grant.sql')),false,'no anon grant needed');
});

function plainDraft():FlowDraft{
  return {title:'합성 계획',summary:'',source:{kind:'mine',label:'',url:''},anchor:'first',authorLabel:'',
    steps:[{id:'step-1',title:'첫 단계',description:'',completion:'',sourceUrl:'',caution:'',when:{unit:'day',offset:0},time:null,dueOffset:null,subchecks:[],repeat:null}]};
}

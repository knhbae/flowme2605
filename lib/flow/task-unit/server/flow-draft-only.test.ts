import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes,randomUUID} from 'node:crypto';
import {ALPHA_ENVIRONMENT_POLICY} from '../../integrated-poc/alpha-persistence/environment';
import {newBatchId,newCmdId,newDeviceId,newFolderId,newOpId} from '../model/ids';
import type {FlowDraft} from '../flow/types';
import {createFlowHandler,draftOnlyAllowed,DRAFT_ONLY_KINDS} from './flow-handler';
import {TuMemoryBackend} from './memory-backend';

// Without FLOWME_ALPHA_TU_PUBLIC, only private drafts of a preview account (settings read on the server) reach the Flow API.
const a='00000000-0000-4000-8000-00000000d0a1',b='00000000-0000-4000-8000-00000000d0b2';
const stamp=Date.parse('2026-11-22T03:00:00Z');
const draft:FlowDraft={title:'이사 준비',summary:'초안',source:{kind:'mine',label:'',url:''},anchor:'last',authorLabel:'나',
  steps:[{id:'step-m7',title:'견적 받기',description:'',completion:'',sourceUrl:'',caution:'',when:{unit:'day',offset:-7},time:null,dueOffset:null,subchecks:[],repeat:null}]};

function setup(previewOwners:string[]){
  const db=new TuMemoryBackend([a,b],()=>stamp),folders=new Map<string,string>();
  for(const owner of [a,b]){
    const folderId=newFolderId();folders.set(owner,folderId);
    const reply=db.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),
      commands:[{cmdId:newCmdId(),ops:[{kind:'folder.put',id:folderId,opId:newOpId(),at:stamp,row:{title:'내 폴더',sort_key:'A'}}]}]}});
    assert.ok(reply.ok);
  }
  // As the QA seed does: the preview flag is an account setting no client op can write.
  const accounts=(db as unknown as {accounts:Map<string,{s3:Map<string,unknown>}>}).accounts;
  for(const owner of previewOwners)accounts.get(owner)!.s3.set('preferences:account',{id:'account',settings:{ui_preview:'today-v4'},seq:0,updated_at:new Date(stamp).toISOString()});
  return {db,folders};
}
const memEnv=(publicOn:boolean)=>({FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_BACKEND:'memory',FLOWME_ALPHA_STAGE:'development',...(publicOn?{FLOWME_ALPHA_TU_PUBLIC:'enabled'}:{})});
const post=(owner:string,body:unknown)=>new Request('http://localhost:3104/api/alpha/flows',{method:'POST',
  headers:{authorization:'Bearer tu-local-fixture.'+owner,'Content-Type':'application/json'},body:JSON.stringify(body)});

test('draft-only rule: the four private-draft kinds, and only with ui_preview today-v4 in the account settings', () => {
  assert.deepEqual([...DRAFT_ONLY_KINDS].sort(),['draft.create','draft.discard','draft.save','list']);
  assert.equal(draftOnlyAllowed('draft.create',{ui_preview:'today-v4'}),true);
  assert.equal(draftOnlyAllowed('flow.publish',{ui_preview:'today-v4'}),false);
  assert.equal(draftOnlyAllowed('import.create',{ui_preview:'today-v4'}),false);
  assert.equal(draftOnlyAllowed('draft.create',{}),false);
  assert.equal(draftOnlyAllowed('draft.create',{ui_preview:'other'}),false);
  assert.equal(draftOnlyAllowed('draft.create',null),false);
});

test('flag off (memory): a preview account creates, saves, lists and discards drafts; publish, withdraw and import stay 404', async () => {
  const {db,folders}=setup([a]),handler=createFlowHandler(memEnv(false),async()=>{throw Error('no network');},db);
  const send=async(owner:string,body:Record<string,unknown>)=>handler(post(owner,{requestId:randomUUID(),epoch:1,...body}));
  // Non-preview account: every kind is 404, as without the flag before.
  for(const body of [{kind:'list'},{kind:'draft.create',folderId:folders.get(b),draft}])
    assert.equal((await handler(post(b,body.kind==='list'?body:{requestId:randomUUID(),epoch:1,...body}))).status,404);
  // Preview account: drafts work.
  assert.equal((await handler(post(a,{kind:'list'}))).status,200);
  const created=await (await send(a,{kind:'draft.create',folderId:folders.get(a),draft})).json();
  assert.equal(created.ok,true);const flow=created.value.flows[0];assert.ok(flow.draft);
  const saved=await send(a,{kind:'draft.save',flowId:flow.id,base:flow.seq,draft:{...draft,title:'이사 준비 (고침)'}});
  assert.equal(saved.status,200);const after=(await saved.json()).value.flows[0];assert.equal(after.draft.title,'이사 준비 (고침)');
  // Still blocked for the preview account: publish, withdraw, import.
  assert.equal((await send(a,{kind:'flow.publish',flowId:flow.id,base:after.seq,confirmed:true})).status,404);
  assert.equal((await send(a,{kind:'flow.withdraw',flowId:flow.id,base:after.seq})).status,404);
  assert.equal((await send(a,{kind:'import.create',flowId:flow.id,versionId:'fver-00000000-0000-4000-8000-000000000000',folderName:'x',today:'2026-11-22',
    choice:{anchor:null,selected:[],past:{}}})).status,404);
  assert.equal(db.publishedFlow(flow.id),null,'nothing was published');
  assert.equal((await send(a,{kind:'draft.discard',flowId:flow.id,base:after.seq})).status,200);
  // A malformed request is 404 too (nothing tells a non-preview caller more than before).
  assert.equal((await handler(new Request('http://localhost:3104/api/alpha/flows',{method:'GET'}))).status,404);
});

test('listing on (memory): a private preview preference cannot unlock first-cut publishing', async () => {
  const {db,folders}=setup([]),handler=createFlowHandler({...memEnv(true),FLOWME_ALPHA_TU_PUBLIC_LISTING:'enabled'},async()=>{throw Error('no network');},db);
  const created=await (await handler(post(b,{requestId:randomUUID(),epoch:1,kind:'draft.create',folderId:folders.get(b),draft}))).json();
  assert.equal(created.ok,true);const flow=created.value.flows[0];
  // Without FLOWME_ALPHA_TU_PUBLIC_LISTING the publish is 404 and nothing goes public (flow-link.test.ts has the rest).
  assert.equal((await createFlowHandler(memEnv(true),async()=>{throw Error('no network');},db)(post(b,{requestId:randomUUID(),epoch:1,kind:'flow.publish',flowId:flow.id,base:flow.seq,confirmed:true}))).status,404);
  assert.equal(db.publishedFlow(flow.id),null);
  db.firstCut.enabled=true;
  assert.equal((await handler(post(b,{requestId:randomUUID(),epoch:1,kind:'flow.publish',flowId:flow.id,base:flow.seq,confirmed:true}))).status,404);
  db.firstCut.makers.add(b);
  const published=await handler(post(b,{requestId:randomUUID(),epoch:1,kind:'flow.publish',flowId:flow.id,base:flow.seq,confirmed:true}));
  assert.equal(published.status,200);assert.ok(db.publishedFlow(flow.id));
  assert.equal((await handler(new Request('http://localhost:3104/api/alpha/flows',{method:'GET'}))).status,400,'invalid stays 400 with the flag');
});

test('flag off (remote): the preview is read from flowme_tu_open_v1 after the user check; blocked kinds call nothing', async () => {
  const {db,folders}=setup([]),project=ALPHA_ENVIRONMENT_POLICY.developmentProject,origin='http://localhost:3104',key=randomBytes(32);
  const env={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_STAGE:'development',FLOWME_ALPHA_ENABLED:'development-only',FLOWME_ALPHA_PROJECT_REF:project,
    FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',
    FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback',FLOWME_ALPHA_M3_SIGNING_KEY:key.toString('hex')};
  let settings:Record<string,unknown>={},paths:string[]=[];
  const fetcher:typeof fetch=async(input,init)=>{
    const path=new URL(String(input)).pathname;paths.push(path.split('/').pop()!);
    if(path==='/auth/v1/user')return Response.json({id:a,is_anonymous:false});
    if(path.endsWith('flowme_tu_open_v1')){assert.equal(String(init?.body),'{}','no request field is passed');return Response.json({ok:true,value:{exists:true,state:'moved',settings}});}
    if(path.endsWith('flow_read_v1'))return Response.json({ok:true,subject:a,snapshot:db.flowSnapshot(a),published:null,receipt:null});
    if(path.endsWith('flow_publish_v1'))return Response.json({ok:true,subject:a,replay:false});
    throw Error('unexpected '+path);
  };
  const handler=createFlowHandler(env,fetcher);
  const send=(body:Record<string,unknown>)=>handler(new Request(origin+'/api/alpha/flows',{method:'POST',
    headers:{Origin:origin,Authorization:'Bearer '+randomUUID(),'Content-Type':'application/json'},body:JSON.stringify({requestId:randomUUID(),epoch:1,...body})}));
  const create={kind:'draft.create',folderId:folders.get(a),draft};
  // Not a preview account: 404 after reading its settings; nothing is written.
  assert.equal((await send(create)).status,404);assert.deepEqual(paths,['user','flowme_tu_open_v1']);
  // A preview flag sent in the request body is ignored.
  paths=[];assert.equal((await send({...create,settings:{ui_preview:'today-v4'}})).status,404);
  // Preview account: the draft is written through the usual signed RPC.
  settings={ui_preview:'today-v4'};paths=[];
  assert.equal((await send(create)).status,200);assert.deepEqual(paths,['user','flowme_tu_open_v1','flowme_tu_flow_read_v1','flowme_tu_flow_publish_v1']);
  // Publish and import: 404 before any network call, even for the preview account.
  paths=[];assert.equal((await send({kind:'flow.publish',flowId:'flow-00000000-0000-4000-8000-000000000000',base:1,confirmed:true})).status,404);
  assert.equal((await send({kind:'import.create',flowId:'flow-00000000-0000-4000-8000-000000000000',versionId:'fver-00000000-0000-4000-8000-000000000000',
    folderName:'x',today:'2026-11-22',choice:{anchor:null,selected:[],past:{}}})).status,404);
  assert.deepEqual(paths,[]);
  // With the flag the settings read is skipped (unchanged behaviour).
  paths=[];settings={};
  assert.equal((await createFlowHandler({...env,FLOWME_ALPHA_TU_PUBLIC:'enabled'},fetcher)(new Request(origin+'/api/alpha/flows',{method:'POST',
    headers:{Origin:origin,Authorization:'Bearer '+randomUUID(),'Content-Type':'application/json'},body:JSON.stringify({requestId:randomUUID(),epoch:1,...create})}))).status,200);
  assert.ok(!paths.includes('flowme_tu_open_v1'));
});

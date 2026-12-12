// 첫 판 2 · 같은 링크로 고치기 (REQ v1.3 V5): link.update on the memory backend with the switch off and on, the step rule
// (same ids, same order, none moved), imports keeping their copy, and the rule the database shares. Synthetic rows only.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import type {FlowState} from '../flow/api';
import type {FlowDraft,FlowStep} from '../flow/types';
import {LINK_SAME_ADDRESS,linkChangeCount,linkPending,linkStepsChanged,sameStepIds} from '../flow/link-update';
import {newBatchId,newCmdId,newDeviceId,newFolderId,newOpId} from '../model/ids';
import type {TuOp} from '../model/ops';
import {createFlowHandler} from './flow-handler';
import {fixedHeadRefusal,type FlowHead,type Version} from './flow-state';
import {TuMemoryBackend} from './memory-backend';

const owner='00000000-0000-4000-8000-000000000001',taker='00000000-0000-4000-8000-000000000002';
const origin='http://localhost:3104';
const noNetwork:typeof fetch=async()=>{throw new Error('Unexpected external request');};
const ON={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_BACKEND:'memory',FLOWME_ALPHA_STAGE:'development',FLOWME_ALPHA_TU_PUBLIC:'enabled',
  FLOWME_TU_MIN_READ:'3',FLOWME_TU_DATES_WRITE:'on'};

const step=(n:number,title:string,offset=n):FlowStep=>({id:'step-'+n,title,description:'',completion:'',sourceUrl:'',caution:'',
  when:{unit:'day',offset},time:null,dueOffset:null,subchecks:[],repeat:null});
const draft=(steps:FlowStep[],title='합성 시험 준비'):FlowDraft=>({title,summary:'',source:{kind:'mine',label:'',url:''},anchor:'first',authorLabel:'',steps});
const V1=draft([step(1,'접수'),step(2,'기출 풀기'),step(3,'오답 노트')]);

function folderIn(backend:TuMemoryBackend){
  const id=newFolderId();
  const reply=backend.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),
    commands:[{cmdId:newCmdId(),ops:[{kind:'folder.put',id,opId:newOpId(),at:Date.now(),row:{title:'시험',sort_key:'A'}} as TuOp]}]}} as never);
  assert.ok(reply.ok);
  return id;
}
function client(backend:TuMemoryBackend,open:boolean,who=owner){
  const handler=createFlowHandler(ON,noNetwork,backend,undefined,open);
  return async(body:Record<string,unknown>)=>{
    const write=body.kind==='list'?body:{requestId:randomUUID(),epoch:1,...body};
    const r=await handler(new Request(origin+'/api/alpha/flows',{method:'POST',body:JSON.stringify(write),
      headers:{'content-type':'application/json',authorization:'Bearer tu-local-fixture.'+who,'x-flowme-tu-read':'3'}}));
    const reply=r.status===404?null:await r.json() as {ok:boolean;value:FlowState;reason?:string};
    return {status:r.status,reply,value:reply?.value as FlowState};
  };
}

test('the switch is off; the step rule: words and days may change, steps may not be added, removed or reordered', () => {
  assert.equal(LINK_SAME_ADDRESS,false);
  const edited=[step(1,'원서 접수'),step(2,'기출 풀기',5),step(3,'오답 노트')];
  assert.equal(sameStepIds(V1.steps,edited),true);
  assert.equal(linkStepsChanged(V1.steps,edited),false,'a title and a day changed');
  assert.equal(linkStepsChanged(V1.steps,[...V1.steps,step(4,'모의고사')]),true,'one more');
  assert.equal(linkStepsChanged(V1.steps,V1.steps.slice(0,2)),true,'one fewer');
  assert.equal(linkStepsChanged(V1.steps,[step(1,'기출 풀기'),step(2,'접수'),step(3,'오답 노트')]),true,'two swapped: ids by position, so the app refuses');
  assert.equal(linkStepsChanged(V1.steps,[{...step(1,'접수'),id:'step-9'},step(2,'기출 풀기'),step(3,'오답 노트')]),true,'another id');
  assert.equal(linkChangeCount(V1,draft(edited)),2);
  assert.equal(linkChangeCount(V1,draft(edited,'새 제목')),3,'the title is one place');
  assert.equal(linkPending(V1,V1),null,'nothing changed: nothing to say');
  assert.deepEqual(linkPending(V1,draft([...V1.steps,step(4,'모의고사')])),{changed:1,stepsChanged:true});
});

test('off (the default): link.update is 404 and nothing moves', async () => {
  const backend=new TuMemoryBackend([owner]),folder=folderIn(backend);
  const made=await client(backend,true)({kind:'link.create',sourceId:folder,draft:V1});
  const flowId=made.value.flowId!,head=made.value.flows.find(f=>f.id===flowId)!;
  const off=await client(backend,false)({kind:'link.update',flowId,base:head.seq,draft:draft([step(1,'원서 접수'),step(2,'기출 풀기'),step(3,'오답 노트')])});
  assert.equal(off.status,404);
  assert.equal(backend.flowSnapshot(owner).versions.length,1);
});

test('on: the same address shows the new 판; someone who took it keeps their copy; steps changed or a link turned off are refused', async () => {
  const backend=new TuMemoryBackend([owner,taker]),folder=folderIn(backend);
  const send=client(backend,true);
  const made=await send({kind:'link.create',sourceId:folder,draft:V1});
  const flowId=made.value.flowId!,first=made.value.flows.find(f=>f.id===flowId)!;
  const v1=first.published!.versionId;
  // Someone takes 판 1.
  const take=await client(backend,true,taker)({kind:'import.create',flowId,versionId:v1,choice:{anchor:'2027-01-01',selected:['step-1','step-2','step-3'],past:{}},
    folderName:'따라 하기',today:'2026-12-12'});
  assert.equal(take.status,200,JSON.stringify(take.reply));

  const edited=draft([step(1,'원서 접수'),step(2,'기출 풀기',5),step(3,'오답 노트')]);
  const up=await send({kind:'link.update',flowId,base:first.seq,draft:edited});
  assert.equal(up.status,200,JSON.stringify(up.reply));
  assert.equal(up.value.flowId,flowId,'the same Flow, the same address');
  const now=up.value.flows.find(f=>f.id===flowId)!;
  assert.notEqual(now.published!.versionId,v1,'a new 판');
  assert.equal(now.published!.number,2);
  assert.equal(now.link,true,'still a link (unlisted)');
  assert.deepEqual(now.published!.steps.map(s=>s.id),['step-1','step-2','step-3']);
  assert.equal((backend.publishedFlow(flowId) as FlowDraft|null)?.steps[0].title,'원서 접수','the link opens the new 판');
  const mine=await client(backend,true,taker)({kind:'list'});
  assert.equal(mine.value.imports[0].flow.steps[0].title,'접수','the taker keeps the 판 they took');

  const more=await send({kind:'link.update',flowId,base:now.seq,draft:draft([...edited.steps,step(4,'모의고사')])});
  assert.equal(more.reply?.ok,false);
  assert.equal(more.reply?.reason,'steps-changed');
  const stale=await send({kind:'link.update',flowId,base:first.seq,draft:edited});
  assert.equal(stale.reply?.reason,'stale');
  await send({kind:'flow.withdraw',flowId,base:now.seq});
  const after=(await send({kind:'list'})).value.flows.find(f=>f.id===flowId)!;
  const gone=await send({kind:'link.update',flowId,base:after.seq,draft:edited});
  assert.equal(gone.reply?.reason,'withdrawn','a link turned off stays off');
});

test('an ask link stays fixed', async () => {
  const backend=new TuMemoryBackend([owner]),folder=folderIn(backend);
  const send=client(backend,true);
  const made=await send({kind:'link.create',sourceId:folder,draft:draft([step(1,'서류 내기')]),ask:true});
  const flowId=made.value.flowId!,head=made.value.flows.find(f=>f.id===flowId)!;
  const up=await send({kind:'link.update',flowId,base:head.seq,draft:draft([step(1,'서류 내기 (고침)')])});
  assert.equal(up.reply?.reason,'link-fixed');
});

test('the shared rule (memory backend, as the database delta): only link.update, only the same ids in order', () => {
  const v=(id:string,steps:FlowStep[],extra:Partial<Version>={}):Version=>({id,flow_id:'flow-a',number:1,status:'published',title:'t',summary:'',anchor:'first',
    steps,source:{kind:'mine',label:'',url:''},author_label:'',ext:{visibility:'unlisted'},seq:1,created_at:'',published_at:'2026-12-12T00:00:00Z',...extra});
  const h:FlowHead={id:'flow-a',source_folder_id:'f',current_version_id:'v1',archived:false,derived_from:null,seq:1,created_at:'',updated_at:''};
  const cur=v('v1',V1.steps),same=v('v2',V1.steps),other=v('v3',[...V1.steps,step(4,'x')]);
  const moveTo=(id:string)=>[{...h,current_version_id:id}];
  assert.equal(fixedHeadRefusal([h],[cur],moveTo('v2'),{kind:'link.update',versions:[same]}),null);
  assert.equal(fixedHeadRefusal([h],[cur],moveTo('v3'),{kind:'link.update',versions:[other]}),'link-fixed');
  assert.equal(fixedHeadRefusal([h],[cur],moveTo('v2'),{kind:'flow.publish',versions:[same]}),'link-fixed','another kind: fixed as before');
  assert.equal(fixedHeadRefusal([h],[cur],moveTo('v2')),'link-fixed');
  assert.equal(fixedHeadRefusal([h],[cur],moveTo('v2'),{kind:'link.update',versions:[{...same,ext:{}}]}),'link-fixed','the new 판 must stay unlisted');
  // Fable P2-3: never an ask link, before or after; steps without a string id never match.
  const ask={visibility:'unlisted',ask:{until:'2026-12-31'}} as Version['ext'];
  assert.equal(fixedHeadRefusal([h],[{...cur,ext:ask}],moveTo('v2'),{kind:'link.update',versions:[same]}),'link-fixed','an ask link stays fixed');
  assert.equal(fixedHeadRefusal([h],[cur],moveTo('v2'),{kind:'link.update',versions:[{...same,ext:ask}]}),'link-fixed','a link may not become an ask');
  const noId=V1.steps.map(s=>({...s,id:undefined})) as unknown as FlowStep[];
  assert.equal(sameStepIds(noId,noId),false);
  assert.equal(fixedHeadRefusal([h],[v('v1',noId)],moveTo('v2'),{kind:'link.update',versions:[v('v2',noId)]}),'link-fixed');
});

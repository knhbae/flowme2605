/**
 * 공개 Flow → 내 FlowMe (총괄 11/24): what the public page keeps, what the app accepts, the put it makes (the same as 계획
 * 만들기), resuming 넣기 확인 after signing in, and 해 본 사람 (from 3 people).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import catalog from '../authoring/catalog-v62.json';
import type {CatalogItem} from '../authoring/catalog';
import {buildPlanView} from '../authoring/plan-view';
import {planToFlowDraft} from '../authoring/to-flow-draft';
import {newBatchId,newCmdId,newDeviceId,newFolderId,newOpId} from '../model/ids';
import {planPutOps} from './plan-ops';
import {PUBLIC_PUT_KEY,PUBLIC_RESUME_KEY,PUT_FRESH_MS,RESUME_FRESH_MS,freeFolderName,keepPublicPut,keepResume,parsePublicPut,parseResume} from './public-put';
import {publicPutRequest,publicPutText} from './public-put-request';
import {memoryFlow} from '../server/flow-handler';
import {createImportersReader} from '../server/flow-public';
import {TuMemoryBackend} from '../server/memory-backend';

const item=(catalog as CatalogItem[]).find(x=>x.id==='C-01')!,now=Date.UTC(2026,10,24,3),today='2026-11-24';
const store=()=>{const m=new Map<string,string>();return {m,setItem:(k:string,v:string)=>{m.set(k,v);}};};
const source={id:'C-01',anchorDate:'2027-03-02',selection:{on:['p:돌봄교실·방과후 신청할 때'],picks:{}},request:{folderName:'우리 아이 입학'}};

test('kept put: whole and less than a day old, or dropped',()=>{
  const s=store();keepPublicPut(s,source,{},now);
  const put=parsePublicPut(s.m.get(PUBLIC_PUT_KEY)!,now+1000)!;
  assert.deepEqual([put.id,put.anchorDate,put.on,put.folderName],['C-01','2027-03-02',['p:돌봄교실·방과후 신청할 때'],'우리 아이 입학']);
  assert.equal(parsePublicPut(s.m.get(PUBLIC_PUT_KEY)!,now+PUT_FRESH_MS+1),null,'a day old');
  const raw=JSON.parse(s.m.get(PUBLIC_PUT_KEY)!);
  for(const bad of [{v:2},{id:''},{anchorDate:'3/2'},{on:'x'},{folderName:''},{folderName:'두 줄\n이름'},{picks:[]},{versionId:'x'},{text:''},{text:'x'.repeat(20001)},{at:now+120_000}])
    assert.equal(parsePublicPut(JSON.stringify({...raw,...bad}),now),null,JSON.stringify(bad).slice(0,50));
  for(const raw2 of [null,'','not json','[]','null'])assert.equal(parsePublicPut(raw2,now),null);
  const f=store();keepPublicPut(f,{...source,id:'flow-x'},{versionId:'fver-11111111-1111-4111-8111-111111111111',text:item.text},now);
  assert.equal(parsePublicPut(f.m.get(PUBLIC_PUT_KEY)!,now)!.text,item.text,'a published Flow keeps the plan text it showed');
});

test('the app puts what the page showed: the same draft 계획 만들기 makes, into a free folder name',async()=>{
  const s=store();keepPublicPut(s,source,{},now);
  const put=parsePublicPut(s.m.get(PUBLIC_PUT_KEY)!,now)!;
  const text=await publicPutText(put);
  assert.equal(text,item.text,'an example: the catalog text');
  const request=publicPutRequest(put,text!,today,'우리 아이 입학');
  const same=planToFlowDraft(buildPlanView(item.text,{today,anchorDate:'2027-03-02',on:put.on,picks:{}}));
  assert.deepEqual(request.draft,same.draft);
  assert.deepEqual(request.choice,same.choice);
  assert.equal(request.draft.steps.length,11,'9 + the 선택 단계 turned on');
  // Applied to an account: one folder with the plan's tasks and repeats, every op accepted.
  const owner='00000000-0000-4000-8000-000000000003',db=new TuMemoryBackend([owner],()=>now);
  const {ops,placed}=planPutOps({folders:[],tasks:[],repeats:[]},request);
  const reply=db.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),commands:[{cmdId:newCmdId(),ops}]}});
  assert.ok(reply.ok&&reply.value&&'results' in reply.value&&(reply.value.results as {result:string}[]).every(r=>r.result==='applied'));
  assert.equal(placed,11);
  assert.equal(await publicPutText({...put,versionId:'fver-11111111-1111-4111-8111-111111111111'}),null,'a published Flow without its text: nothing to put');
  assert.equal(freeFolderName('입학 준비',n=>['입학 준비','입학 준비 2'].includes(n)),'입학 준비 3');
  assert.equal(freeFolderName('  ',()=>false),'가져온 폴더');
});

test('넣기 before signing in: the same page comes back to 넣기 확인 with the same choices, for 30 minutes',()=>{
  const s=store();keepResume(s,{id:'C-01',anchorDate:'2027-01-20',dated:true,on:['p:x'],picks:{},folderName:'입학'},now);
  const raw=s.m.get(PUBLIC_RESUME_KEY)!;
  assert.deepEqual(parseResume(raw,'C-01',now+60_000),{v:1,id:'C-01',anchorDate:'2027-01-20',dated:true,on:['p:x'],picks:{},folderName:'입학',at:now});
  assert.equal(parseResume(raw,'v6-walk3',now),null,'another plan');
  assert.equal(parseResume(raw,'C-01',now+RESUME_FRESH_MS+1),null,'too old');
});

test('first load: the app checks one key; the receiver, its checks and the plan engine load only when a put is kept (총괄 11/24)',()=>{
  const src=readFileSync(join(__dirname,'../../../../components/flow/task-unit/flows/FlowProvider.tsx'),'utf8');
  assert.equal(PUBLIC_PUT_KEY,'flowme-public-put/v1');
  assert.ok(src.includes(`localStorage.getItem('${PUBLIC_PUT_KEY}')===null`),'the same key as public-put.ts');
  assert.ok(src.includes("import('./public-put-receive')"));
  for(const name of ['public-put','public-put-request','public-put-receive','model/folders'])
    assert.doesNotMatch(src,new RegExp("^import \\{[^}]*\\} from '[^']*"+name+"'","m"),name+' is not in the first load');
  assert.doesNotMatch(readFileSync(join(__dirname,'public-put.ts'),'utf8'),/^import /m,'the key module imports nothing');
});

test('the receiver claims the kept put, puts it once into a free folder name, and says how it went',async()=>{
  const {receivePublicPut}=await import('../../../../components/flow/task-unit/flows/public-put-receive');
  const m=new Map<string,string>(),storage={getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v);},removeItem:(k:string)=>{m.delete(k);}};
  keepPublicPut(storage,{...source,request:{folderName:'입학 준비'}},{},now);
  const committed:unknown[]=[];
  const store={readOnly:false,getFolders:()=>[{id:'f0',title:'입학 준비',parent_id:null,deleted_at:null}],getTasks:()=>[],getRepeats:()=>[],
    commitOps:async(ops:unknown[])=>{committed.push(...ops);}} as never;
  const result=await receivePublicPut(store,storage,now+1000,today);
  assert.deepEqual(result&&'count' in result?[result.count,result.folder]:result,[11,'입학 준비 2']);
  assert.ok(committed.length>11);
  assert.equal(m.has(PUBLIC_PUT_KEY),false,'claimed');
  assert.equal(await receivePublicPut(store,storage,now+2000,today),null,'never twice');
  keepPublicPut(storage,source,{},now);
  assert.deepEqual(await receivePublicPut({...(store as object),readOnly:true} as never,storage,now,today),{failed:'지금은 읽기 전용이라 넣지 못했어요. 공개 페이지에서 다시 넣어 주세요.'});
});

test('해 본 사람: other accounts that took a readable Flow and did not undo it; shown from 3',async()=>{
  const author='00000000-0000-4000-8000-0000000000a1',takers=[1,2,3,4].map(n=>'00000000-0000-4000-8000-00000000000'+n);
  const db=new TuMemoryBackend([author,...takers],()=>now),folderId=newFolderId();
  db.handle(author,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),
    commands:[{cmdId:newCmdId(),ops:[{kind:'folder.put',id:folderId,opId:newOpId(),at:now,row:{title:'f',sort_key:'A'}}]}]}});
  const run=(owner:string,body:Record<string,unknown>)=>memoryFlow(db,owner,{requestId:randomUUID(),epoch:1,...body},now);
  const draft={...planToFlowDraft(buildPlanView(item.text,{today,anchorDate:null,on:[],picks:{}})).draft,authorLabel:'FlowMe',source:{kind:'mine' as const,label:'',url:''}};
  const created=run(author,{kind:'draft.create',draft,folderId}),flowId=created.flowId!;
  const published=run(author,{kind:'flow.publish',flowId,base:created.flows[0].seq,confirmed:true}).flows[0].published!;
  assert.equal(db.flowImporters(flowId),0);
  const take=(owner:string)=>run(owner,{kind:'import.create',flowId,versionId:published.versionId,folderName:'가져옴',today,choice:{anchor:'2027-03-02',selected:published.steps.map(s=>s.id),past:{}}});
  run(author,{kind:'import.create',flowId,versionId:published.versionId,folderName:'내 것',today,choice:{anchor:'2027-03-02',selected:published.steps.map(s=>s.id),past:{}}});
  const imports=takers.slice(0,3).map(take);
  assert.equal(db.flowImporters(flowId),3,'the author does not count');
  // r5 rule 4: no 가져오기 되돌리기 (an older screen's is refused 'gone'); one taken in stays counted.
  assert.throws(()=>run(takers[2],{kind:'import.undo',importId:imports[2].importId,base:imports[2].imports[0].seq}),/gone/);
  assert.equal(db.flowImporters(flowId),3);
  assert.equal(db.flowImporters('flow-00000000-0000-4000-8000-000000000000'),null);
  // The approved route reads the RPC; fewer than 3, or anything but a number, is not shown.
  const env={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_TU_PUBLIC_APPROVAL:'approved',FLOWME_ALPHA_TU_BACKEND:'supabase',
    FLOWME_ALPHA_SUPABASE_URL:'https://'+'a'.repeat(20)+'.supabase.co',FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_test'};
  const calls:string[]=[];
  const answer=(value:unknown)=>(async(url:string|URL|Request,init?:RequestInit)=>{calls.push(String(url)+' '+String(init?.body));return new Response(JSON.stringify(value),{status:200});}) as typeof fetch;
  const request=new Request('https://public.invalid/f/'+flowId);
  assert.equal(await createImportersReader(env,answer(142))(flowId,request),142);
  assert.match(calls[0],/\/rest\/v1\/rpc\/flowme_tu_flow_importers_v1 \{"flow_id":"flow-/);
  for(const value of [2,null,'142',3.5])assert.equal(await createImportersReader(env,answer(value))(flowId,request),null,String(value));
  calls.length=0;
  for(const off of [{FLOWME_ALPHA_TU_PUBLIC:undefined},{FLOWME_ALPHA_TU_PUBLIC_APPROVAL:undefined},{FLOWME_ALPHA_SUPABASE_URL:'https://evil.example'},{FLOWME_ALPHA_PUBLISHABLE_KEY:'secret'}])
    assert.equal(await createImportersReader({...env,...off},answer(142))(flowId,request),null,JSON.stringify(off));
  assert.equal(await createImportersReader(env,answer(142))('not-a-flow',request),null);
  assert.equal(calls.length,0,'no request when the gates are closed');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {ALPHA_ENVIRONMENT_POLICY} from '../../integrated-poc/alpha-persistence/environment';
import {newBatchId,newCmdId,newDeviceId,newFolderId,newMemoId,newOpId,newTaskId} from '../model/ids';
import type {TuOp} from '../model/ops';
import type {FlowDraft,FlowStep} from '../flow/types';
import {createFlowHandler,memoryFlow} from './flow-handler';
import {createPublicFlowReader} from './flow-public';
import {TuMemoryBackend} from './memory-backend';
import {MemoryMigration} from './migration-memory';
import {memoryBackupV2} from './backup-memory';
import {isBackupDocument} from './backup-format';
const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002',stamp=Date.UTC(2026,10,19),today='2026-11-19';
const when=(offset:number):FlowStep=>({id:'step-'+String(offset).replace('-','m'),title:'단계 '+offset,description:'공개 설명',completion:'',sourceUrl:'',caution:'',
  when:{unit:'day',offset},time:'08:00',dueOffset:null,subchecks:[],repeat:null});
const draft:FlowDraft={title:'합성 계획',summary:'시험 공개본',source:{kind:'mine',label:'',url:''},anchor:'last',authorLabel:'작성자',
  steps:[{...when(-8),subchecks:[{id:'check-a',title:'준비물'}]},when(-5),{...when(-3),repeat:{rule:{freq:'daily'},count:3,untilOffset:null}},when(0)]};
function fixture(definition=draft){
  const db=new TuMemoryBackend([a,b],()=>stamp),folderId=newFolderId();
  const op=(owner:string,op:TuOp,deviceId=newDeviceId())=>{
    const reply=db.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId,commands:[{cmdId:newCmdId(),ops:[op]}]}});
    assert.ok(reply.ok&&reply.value&&'results' in reply.value);return reply.value.results[0];
  };
  assert.equal(op(a,{kind:'folder.put',id:folderId,opId:newOpId(),at:stamp,row:{title:'개인 이름',sort_key:'A',memo:'개인 제목 메모'}}).result,'applied');
  const run=(owner:string,body:Record<string,unknown>)=>memoryFlow(db,owner,{requestId:randomUUID(),epoch:1,...body},stamp);
  const created=run(a,{kind:'draft.create',draft:definition,folderId}),flowId=created.flowId!,versionId=created.versionId!;
  const publish=()=>run(a,{kind:'flow.publish',flowId,base:created.flows[0].seq,confirmed:true});
  const take=(anchor:string|null='2026-12-15',folderName='가져온 폴더')=>({kind:'import.create',flowId,versionId,folderName,today,choice:{anchor,selected:definition.steps.map(s=>s.id),past:{}}});
  return {db,op,run,created,flowId,versionId,folderId,publish,take};
}
test('stage6 author snapshots, ownership, source checks, immutable history and receipts',()=>{
  const {db,run,created,flowId,versionId,folderId,publish,take}=fixture();
  assert.equal(db.publishedFlow(flowId),null);
  assert.throws(()=>run(b,{kind:'draft.discard',flowId,base:created.flows[0].seq}),/not-found/);
  assert.throws(()=>run(a,{kind:'draft.save',flowId,base:0,draft}),/stale/);
  assert.throws(()=>run(a,{kind:'draft.save',flowId,base:created.flows[0].seq,draft:{...draft,owner:a}}),/invalid/);
  const pub=publish(),public1=db.publishedFlow(flowId)!;assert.equal(public1.versionId,versionId);
  assert.ok(!JSON.stringify(public1).includes('개인 이름'));assert.ok(!JSON.stringify(public1).includes(a));
  const dup=take(),requestId=randomUUID();const b1=run(b,{...dup,requestId}),b2=run(b,{...dup,requestId});
  assert.equal(b1.folderId,b2.folderId);assert.equal(b1.cursor,b2.cursor);
  assert.throws(()=>run(b,{...dup,folderName:'변경',requestId}),/idempotency-conflict/);
  assert.throws(()=>run(a,{kind:'draft.save',flowId,base:pub.flows[0].seq,draft}),/draft-missing/);
  const second=run(a,{kind:'draft.create',flowId,folderId,base:pub.flows[0].seq,draft:{...draft,title:'다음 판',source:{kind:'official',label:'',url:''}}});
  assert.throws(()=>run(a,{kind:'flow.publish',flowId,base:second.flows[0].seq,confirmed:true}),/source-required/);
  const save=run(a,{kind:'draft.save',flowId,base:second.flows[0].seq,draft:{...draft,title:'다음 판'}});
  const next=run(a,{kind:'flow.publish',flowId,base:save.flows[0].seq,confirmed:true});
  assert.equal(db.publishedFlow(flowId)?.number,2);assert.equal(db.publishedFlow(flowId,versionId),null);
  assert.deepEqual(db.publishedFlow(flowId,next.versionId),db.publishedFlow(flowId));
  assert.throws(()=>run(b,{...dup,folderName:'새 폴더'}),/not-found/);
  const again=run(b,{kind:'import.again',today,choice:dup.choice,importId:b1.importId,base:b1.imports[0].seq,folderName:'다시'});
  assert.equal(again.imports.length,2);assert(again.imports.every(i=>i.flow.title===draft.title&&i.canRepeat));
  run(a,{kind:'flow.withdraw',flowId,base:next.flows[0].seq});assert.equal(db.publishedFlow(flowId),null);
  const own=memoryFlow(db,b,{kind:'list'});assert(own.imports.every(i=>i.flow.versionId===versionId&&!i.canRepeat));
  assert.throws(()=>run(b,{kind:'import.again',today,choice:dup.choice,importId:b1.importId,base:b1.imports[0].seq,folderName:'내린 뒤'}),/not-found/);
  assert.equal(db.flowSnapshot(b).folders.length,2);
});
test('a "mine" source never carries a hidden name or address into a saved or published version (Codex P2-2)',()=>{
  const leftover={kind:'mine' as const,label:'예전 출처',url:'https://left.example/over'};
  const {db,run,created,flowId}=fixture({...draft,source:leftover});
  const saved=db.flowSnapshot(a).versions.find(v=>v.flow_id===flowId)!;
  assert.deepEqual(saved.source,{kind:'mine',label:'',url:''});
  const kept={kind:'official' as const,label:'정부24',url:'https://www.gov.kr/x'};
  const save=run(a,{kind:'draft.save',flowId,base:created.flows[0].seq,draft:{...draft,source:kept}});
  assert.deepEqual(db.flowSnapshot(a).versions.find(v=>v.flow_id===flowId&&v.status==='draft')!.source,kept,'other kinds keep name and address');
  run(a,{kind:'flow.publish',flowId,base:save.flows[0].seq,confirmed:true});
  assert.deepEqual(db.publishedFlow(flowId)!.source,kept);
});
test('Codex r2: the source kind is one of three strings on input, and a stored draft is checked again before it goes public',async()=>{
  const {validDraft}=await import('./flow-wire');const {cleanSource}=await import('../flow/source');const {planFlow}=await import('./flow-plan');
  const leftover={label:'숨은 이름',url:'https://left.example/over'};
  for(const kind of [['mine'],{toString:()=>'mine'},7,null,'MINE','mine ','other'])
    assert.equal(validDraft({...draft,source:{kind,...leftover}}),false,JSON.stringify(kind));
  for(const kind of ['mine','official','permission'])assert.ok(validDraft({...draft,source:{kind,...leftover}}),kind);
  // Whatever slips in, only official/permission keep a name and an address.
  for(const kind of [['mine'],7,'MINE','mine'])assert.deepEqual(cleanSource({kind,...leftover} as never),{kind:'mine',label:'',url:''});
  const {db,run,created,flowId}=fixture();
  const s=db.flowSnapshot(a),bad=structuredClone(s);
  for(const v of bad.versions)if(v.flow_id===flowId&&v.status==='draft')(v.source as {kind:unknown}).kind=['mine'];
  assert.throws(()=>planFlow(bad,{kind:'flow.publish',flowId,base:created.flows[0].seq,confirmed:true,requestId:randomUUID(),epoch:1},null,stamp),/source-required/);
  run(a,{kind:'flow.publish',flowId,base:created.flows[0].seq,confirmed:true});
  assert.equal(db.publishedFlow(flowId)!.source.kind,'mine','an ordinary stored draft still publishes');
});
test('reanchor and resume preserve active periods for tasks and repeats, and push-all keeps week/month units',()=>{
  const step=(id:string,unit:'week'|'month',repeat:FlowStep['repeat']=null)=>({...when(0),id,title:id,when:{unit,offset:0},time:null,repeat});
  const definition:FlowDraft={...draft,anchor:'first',steps:[when(0),step('week','week'),step('month','month'),
    step('repeat','week',{rule:{freq:'weekly',weekdays:[1]},count:3,untilOffset:null})]};
  const {db,run,publish,take}=fixture(definition);publish();const first=run(b,take(today)),i=first.imports[0];
  function periods(week:string,month:string){
    const rows=db.flowSnapshot(b),task=(id:string)=>rows.tasks.find(t=>t.title===id)!;
    assert.deepEqual([task('week').do_unit,task('week').do_date,task('month').do_unit,task('month').do_date],['week',week,'month',month]);
    assert.equal(rows.repeats[0].start_date,week);
  }
  periods('2026-11-16','2026-11-01');
  const anchored=run(b,{kind:'import.anchor',base:i.seq,importId:i.id,anchor:today,today});assert.equal(anchored.clamped,0);
  const paused=run(b,{kind:'import.pause',base:anchored.imports[0].seq,importId:i.id});
  const resumed=run(b,{kind:'import.resume',base:paused.imports[0].seq,importId:i.id,anchor:today,today});assert.equal(resumed.clamped,0);
  periods('2026-11-16','2026-11-01');
  const root=db.flowSnapshot(b).tasks.find(t=>t.title===definition.steps[0].title)!;
  run(b,{kind:'import.move',base:resumed.imports[0].seq,importId:i.id,taskId:root.id,day:'2026-12-24',today,push:'all',remember:false});
  periods('2026-12-21','2026-12-01');
});
test('stage6 import commits folder, dated roots, child, repeat and connection together and applies the final anchor on normal moves',()=>{
  const {db,op,run,publish,take}=fixture();publish();
  const res=run(b,take()),before=db.flowSnapshot(b),i=res.imports[0],root=before.tasks.find(t=>t.title===draft.steps[0].title)!;
  assert.equal(before.folders.length,1);assert.equal(before.tasks.length,4);assert.equal(before.repeats.length,1);assert.equal(i.items.length,5);
  assert.equal(before.tasks.find(t=>t.parent_id===root.id)?.folder_id,null);
  assert.equal(root.memo,'공개 설명');assert.equal(root.do_date,'2026-12-07');
  // A plain move past an anchor='last' Flow's anchor date lands, as in SQL since 20261123190000 (owner approval; Codex r6d P2).
  // Its undo puts the task back before the rest of this test.
  const past=newOpId(),device=newDeviceId();
  assert.equal(op(b,{kind:'task.move',id:root.id,opId:past,base:root.seq,at:stamp,today,to:{do_unit:'day',do_date:'2026-12-16',do_time:null},sort_key:'A'},device).result,'applied');
  const movedRoot=db.flowSnapshot(b).tasks.find(r=>r.id===root.id)!;assert.equal(movedRoot.do_date,'2026-12-16');
  const back=op(b,{kind:'task.move',id:root.id,opId:newOpId(),base:movedRoot.seq,at:stamp,today,to:{do_unit:'day',do_date:'2026-12-07',do_time:null},sort_key:'A',undoOf:past},device);
  assert.equal(back.result,'applied');
  assert.equal(db.flowSnapshot(b).tasks.find(r=>r.id===root.id)?.do_date,'2026-12-07');
  const moved=run(b,{kind:'import.move',taskId:root.id,importId:i.id,base:i.seq,day:'2026-12-14',time:'09:22',today,push:'all',remember:true});
  assert.equal(moved.clamped,3);assert.equal(db.flowSnapshot(b).tasks.find(r=>r.id===root.id)?.do_time?.slice(0,5),'09:22');
  const anchored=run(b,{kind:'import.anchor',importId:i.id,base:moved.imports[0].seq,anchor:'2026-12-25',today});assert.equal(anchored.affected,0);
  const paused=run(b,{kind:'import.pause',importId:i.id,base:anchored.imports[0].seq});assert.ok(db.flowSnapshot(b).folders[0].ext.flow_paused_at);
  const resumed=run(b,{kind:'import.resume',importId:i.id,base:paused.imports[0].seq,anchor:'2026-12-25',today});assert.equal(resumed.affected,4);
  assert.equal(db.flowSnapshot(b).tasks.find(r=>r.id===root.id)?.do_date,'2026-12-17');assert.ok(!db.flowSnapshot(b).folders[0].ext.flow_paused_at);
  const beforeBad=db.flowSnapshot(b);
  assert.throws(()=>run(b,take('2026-12-15','가져온 폴더')),/folder-name/);assert.deepEqual(beforeBad,db.flowSnapshot(b));
  const file=memoryBackupV2(b,new MemoryMigration(db,new Map()),stamp);assert.ok(isBackupDocument(file,b));assert.equal(Object.keys(file.tables).length,15);
  assert.equal(file.tables.tu_flow_imports_v1.length,1);assert.equal(file.tables.tu_flows_v1.length,0);
});
test('flow-import-v1: changing the anchor keeps hand-moved tasks unless "모두 다시 계산" (all) is chosen; done tasks never move',()=>{
  const {db,op,run,publish,take}=fixture();publish();
  const res=run(b,take()),i=res.imports[0];
  const rows=()=>db.flowSnapshot(b).tasks,byTitle=(t:string)=>rows().find(r=>r.title===t)!;
  const moved=byTitle(draft.steps[1].title),done=byTitle(draft.steps[3].title);
  assert.equal(op(b,{kind:'task.move',id:moved.id,opId:newOpId(),base:moved.seq,at:stamp,today,to:{do_unit:'day',do_date:'2026-12-11',do_time:null},sort_key:moved.sort_key}).result,'applied');
  assert.equal(byTitle(draft.steps[1].title).moved_by_hand,true);
  assert.equal(op(b,{kind:'task.set',group:'done',id:done.id,opId:newOpId(),base:done.seq,at:stamp,value:{status:'done',percent:100,done_on:today}}).result,'applied');
  const kept=run(b,{kind:'import.anchor',importId:i.id,base:db.flowSnapshot(b).imports[0].seq,anchor:'2026-12-20',today});
  assert.equal(byTitle(draft.steps[1].title).do_date,'2026-12-11','hand-moved task stays');
  assert.equal(byTitle(draft.steps[0].title).do_date,'2026-12-12','the rest moves (-8 days)');
  assert.equal(byTitle(draft.steps[3].title).do_date,'2026-12-15','a done task keeps its day');
  const all=run(b,{kind:'import.anchor',importId:i.id,base:kept.imports[0].seq,anchor:'2026-12-22',today,all:true});
  assert.equal(byTitle(draft.steps[1].title).do_date,'2026-12-17','re-placed from the anchor (-5 days)');
  assert.equal(byTitle(draft.steps[1].title).moved_by_hand,false);
  assert.equal(byTitle(draft.steps[3].title).do_date,'2026-12-15');
  assert.ok((all.affected??0)>(kept.affected??0));
  assert.throws(()=>run(b,{kind:'import.anchor',importId:i.id,base:all.imports[0].seq,anchor:'2026-12-22',today,all:false}),/invalid/);
  assert.throws(()=>run(b,{kind:'import.pause',importId:i.id,base:all.imports[0].seq,all:true}),/invalid/);
});
test('Codex int-v14 r2 FIX 2: a past step taken as done is done on its own day (done_on = the stored date): day, week, sub-check, repeat round',()=>{
  const def:FlowDraft={...draft,steps:[{...when(-8),subchecks:[{id:'check-a',title:'준비물'}]},{...when(-14),id:'step-week',when:{unit:'week',offset:-2},time:null},
    {...when(-3),repeat:{rule:{freq:'daily'},count:3,untilOffset:null}},when(-1),when(0)]};
  const {db,run,publish,take}=fixture(def);publish();
  const body=take(today);
  const res=run(b,{...body,choice:{...body.choice,past:{'step-m8':{action:'done'},'step-week':{action:'done'},'step-m3':{action:'done'}}}});
  const rows=db.inspectMigration(b).rows,items=res.imports[0].items;
  const task=(stepId:string,child=false)=>{const m=items.find(m=>m.stepId===stepId&&!!m.parentId===child)!;return rows.tasks.find(t=>t.id===m.id)!;};
  for(const [stepId,child] of [['step-m8',false],['step-m8',true],['step-week',false]] as const){
    const t=task(stepId,child);
    assert.equal(t.status,'done',stepId);
    assert.equal(t.done_on,(child?task(stepId):t).do_date,stepId+(child?' sub-check':'')+': done on its own day');
    assert.ok(t.done_on!<today);
  }
  assert.equal(task('step-week').do_unit,'week');
  const rep=items.find(m=>m.stepId==='step-m3')!,occ=(rows.occurrences??[]).find(o=>o.repeat_id===rep.id)!;
  assert.deepEqual([occ.status,occ.done_on],['done',occ.day]);
  assert.deepEqual([task('step-m1').status,task('step-m1').done_on,task('step-m1').do_date],['open',null,today],'a past step not taken as done moves to today, open');
});
test('flow-import-v1 (Codex QA 3489f442): the first date after an undated import takes per-step past choices',()=>{
  const {db,run,publish,take}=fixture();publish();
  const res=run(b,take(null)),i=res.imports[0];
  const byStep=(stepId:string)=>{const item=db.flowSnapshot(b).imports[0].items.find(m=>m.stepId===stepId&&!m.parentId);return item&&db.flowSnapshot(b).tasks.find(t=>t.id===item.id);};
  const kid=db.flowSnapshot(b).tasks.find(t=>t.parent_id===byStep('step-m8')!.id)!;
  // Anchor 11/21 (today 11/19): -8 and -5 are past. 했어요 for -8, 다른 날 11/20 for -5 (later than nothing but within the anchor).
  assert.throws(()=>run(b,{kind:'import.anchor',importId:i.id,base:i.seq,anchor:'2026-11-21',today,past:{'step-m5':{action:'date',day:'2026-11-22'}}}),/invalid/,'past the anchor');
  assert.throws(()=>run(b,{kind:'import.resume',importId:i.id,base:i.seq,anchor:'2026-11-21',today,past:{}}),/invalid/,'only on import.anchor');
  const anchored=run(b,{kind:'import.anchor',importId:i.id,base:i.seq,anchor:'2026-11-21',today,past:{'step-m8':{action:'done'},'step-m5':{action:'date',day:'2026-11-20'}}});
  const done=byStep('step-m8')!;
  // Codex int-v14 r2 FIX 2: 했어요 on a past step is done on its own day (done_on was the day of the anchor, 11/19).
  assert.deepEqual([done.status,done.done_on,done.do_date],['done','2026-11-13','2026-11-13']);
  assert.equal(byStep('step-m5')!.do_date,'2026-11-20');
  assert.equal(byStep('step-0')!.do_date,'2026-11-21');
  assert.equal(db.flowSnapshot(b).tasks.find(t=>t.id===kid.id)?.deleted_at,null,'the sub-task stays');
  // Once dated, choices are refused: a later anchor change keeps its plain rules.
  assert.throws(()=>run(b,{kind:'import.anchor',importId:i.id,base:anchored.imports[0].seq,anchor:'2026-11-25',today,past:{}}),/state/);
  // 빼기 removes that step's task and its sub-tasks from the folder.
  const second=fixture();second.publish();const r2=second.run(b,second.take(null)),i2=r2.imports[0];
  second.run(b,{kind:'import.anchor',importId:i2.id,base:i2.seq,anchor:'2026-11-21',today,past:{'step-m8':{action:'omit'}}});
  const s2=second.db.flowSnapshot(b);
  assert.ok(s2.tasks.filter(t=>t.title===draft.steps[0].title||t.title==='준비물').every(t=>t.deleted_at));
  assert.ok(!s2.imports[0].items.some(m=>m.stepId==='step-m8'));
});
test('stage6 undated repeat keeps the rule, promotes on anchor and late undo protects a new child, day history and folder notes',()=>{
  const {db,op,run,publish,take}=fixture();publish();
  const res=run(b,take(null)),i=res.imports[0];let rows=db.flowSnapshot(b);
  assert.equal(rows.repeats.length,0);assert.equal(rows.tasks.filter(t=>t.do_date).length,0);
  const anchored=run(b,{kind:'import.anchor',importId:i.id,base:i.seq,anchor:'2026-12-15',today});
  rows=db.flowSnapshot(b);assert.equal(rows.repeats.length,1);assert.deepEqual(rows.repeats[0].rule,{freq:'daily'});
  const root=rows.tasks.find(t=>t.title===draft.steps[0].title)!,other=rows.tasks.find(t=>t.title===draft.steps[1].title)!;
  assert.equal(op(b,{kind:'task.put',id:newTaskId(),at:stamp,opId:newOpId(),row:{title:'내 새 하위',parent_id:root.id,do_unit:'none',sort_key:'X'}}).result,'applied');
  assert.equal(op(b,{kind:'record.put',id:other.id,base:other.seq,at:stamp,opId:newOpId(),day:today,percent:20}).result,'applied');
  assert.equal(op(b,{kind:'memo.put',id:newMemoId(),opId:newOpId(),at:stamp,row:{day:null,folder_id:i.folderId,body:'내 메모'}}).result,'applied');
  const undone=run(b,{kind:'import.undo',importId:i.id,base:anchored.imports[0].seq});rows=db.flowSnapshot(b);
  assert.ok(undone.kept!>=2);assert.equal(rows.tasks.find(t=>t.id===root.id)?.deleted_at,null);assert.equal(rows.tasks.find(t=>t.id===other.id)?.deleted_at,null);
  assert.equal(rows.folders[0].deleted_at,null);assert.ok(rows.repeats[0].deleted_at);
  run(b,{kind:'import.restore',importId:i.id,base:undone.imports[0].seq});assert.equal(db.flowSnapshot(b).repeats[0].deleted_at,null);
});
test('stage6 separately approved anonymous reader sends only two keys and rejects unexpected publish data',async()=>{
  const {db,flowId,versionId,publish}=fixture();publish();const value=db.publishedFlow(flowId)!;
  const endpoint='https://'+'a'.repeat(20)+'.supabase.co',request=new Request('https://example.invalid/f/'+flowId);
  const env={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_TU_PUBLIC_APPROVAL:'approved',FLOWME_ALPHA_SUPABASE_URL:endpoint,FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture'};
  let calls=0;
  for(const payload of [value,{...value,owner:a},{...value,steps:[{...value.steps[0],memo:'private'}]},null]){
    const fetcher:typeof fetch=async(input,init)=>{calls++;assert.equal(String(input),endpoint+'/rest/v1/rpc/flowme_tu_flow_public_v1');assert.equal(new Headers(init?.headers).has('authorization'),false);
      assert.deepEqual(JSON.parse(String(init?.body)),{flow_id:flowId,version_id:versionId});return Response.json(payload);};
    assert.equal((await createPublicFlowReader(env,fetcher)(flowId,request,versionId))?.versionId,payload===value?versionId:undefined);
    assert.equal(await createPublicFlowReader({...env,FLOWME_ALPHA_TU_PUBLIC_APPROVAL:''},fetcher)(flowId,request,versionId),null);
  }
  assert.equal(calls,4);
  const localEnv={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_TU_BACKEND:'memory',FLOWME_ALPHA_STAGE:'development'};
  const local=createFlowHandler(localEnv,async()=>{throw Error();},db);
  const req=(owner:string)=>new Request('http://localhost:3104/api/alpha/flows',{method:'POST',headers:{authorization:'Bearer tu-local-fixture.'+owner,'Content-Type':'application/json'},body:'{"kind":"list"}'});
  assert.equal((await createFlowHandler({...localEnv,FLOWME_ALPHA_TU_PUBLIC:undefined},async()=>{throw Error();},db)(req(a))).status,404);
  assert.equal((await (await local(req(a))).json()).value.flows.length,1);assert.equal((await (await local(req(b))).json()).value.flows.length,0);
});

test('stage6 private gateway signs the validated owner, checks returned subject and never accepts a client owner',async()=>{
  const {db,folderId}=fixture(),project=ALPHA_ENVIRONMENT_POLICY.developmentProject,origin='http://localhost:3104',key=randomBytes(32);
  const env={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_STAGE:'development',FLOWME_ALPHA_ENABLED:'development-only',FLOWME_ALPHA_PROJECT_REF:project,
    FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',
    FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback',FLOWME_ALPHA_M3_SIGNING_KEY:key.toString('hex')};
  const url=origin+'/api/alpha/flows',requestId=randomUUID(),command={kind:'draft.create',epoch:1,requestId,folderId,draft};
  const send=(body:unknown)=>new Request(url,{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+randomUUID(),'Content-Type':'application/json'},body:JSON.stringify(body)});
  let calls=0,session=a,subject=a;
  const handler=createFlowHandler(env,async(input,init)=>{
    calls++;const path=new URL(String(input)).pathname;
    if(path==='/auth/v1/user')return Response.json({id:session,is_anonymous:false});
    if(path.endsWith('flow_read_v1'))return Response.json({ok:true,subject,snapshot:db.flowSnapshot(a),published:null,receipt:null});
    assert.ok(path.endsWith('flow_publish_v1'));const {command_text,proof}=JSON.parse(String(init?.body)),payload=JSON.parse(command_text);
    assert.equal(proof,createHmac('sha256',key).update(a+'\nflowme-tu-flow/1\n'+command_text).digest('hex'));
    assert.equal(payload.requestId,requestId);assert.equal(payload.plan.from,db.migrationHead(a).seq);
    assert.equal(payload.plan.rows.versions.length,1);return Response.json({ok:true,subject:a,replay:false});
  });
  assert.equal((await handler(send({...command,owner:b}))).status,400);assert.equal(calls,0);
  assert.equal((await handler(send(command))).status,200);assert.equal(calls,3);
  subject=b;assert.equal((await handler(send(command))).status,503);assert.equal(calls,5);
  session='invalid';assert.equal((await handler(send(command))).status,401);assert.equal(calls,6);
});
test('stage6 ordinary move preserves its manual flag across reanchor and undo, and linked postponement writes the existing daily record',()=>{
  const {db,run,op,publish,take}=fixture();publish();
  const state=run(b,take('2026-11-27')),i=state.imports[0],root=db.flowSnapshot(b).tasks.find(t=>t.title===draft.steps[0].title)!;
  assert.equal(root.do_date,today);
  const id=newOpId(),device=newDeviceId(),target='2026-11-21';
  const move={kind:'task.move' as const,id:root.id,at:stamp,today,opId:id,base:root.seq,sort_key:root.sort_key,to:{do_date:target,do_unit:'day' as const,do_time:null}};
  assert.equal(op(b,move,device).result,'applied');
  const anchored=run(b,{kind:'import.anchor',importId:i.id,base:i.seq,anchor:'2026-12-02',today});
  assert.equal(db.flowSnapshot(b).tasks.find(t=>t.id===root.id)?.do_date,target);
  assert.equal(db.flowSnapshot(b).tasks.find(t=>t.id===root.id)?.moved_by_hand,true);
  const current=db.flowSnapshot(b).tasks.find(t=>t.id===root.id)!;
  assert.equal(op(b,{...move,opId:newOpId(),base:current.seq,undoOf:id},device).result,'applied');
  assert.equal(db.flowSnapshot(b).tasks.find(t=>t.id===root.id)?.moved_by_hand,false);
  const second=run(b,take('2026-11-27','다른 폴더')),link=second.imports.find(q=>q.id===second.importId)!;
  const fresh=db.flowSnapshot(b).tasks.find(t=>t.folder_id===link.folderId&&t.title===draft.steps[0].title)!;
  const changed=run(b,{kind:'import.move',importId:link.id,base:link.seq,taskId:fresh.id,day:target,today,push:'one',remember:false});
  assert.equal(changed.affected,1);assert.equal(db.flowSnapshot(b).dayRecords.find(r=>r.task_id===fresh.id)?.moved_to,target);
  assert.equal(db.flowSnapshot(b).tasks.find(t=>t.id===fresh.id)?.postpone_count,1);assert.ok(anchored.cursor>i.seq);
});

test('Step B + r5 P1: Flow import emits own_values:{} on new repeat rows when REPEAT_EXTRAS_WRITE is true, and omits when writeExtras is false',async()=>{
  const {REPEAT_EXTRAS_WRITE}=await import('../model/task-extra');
  const {createImport}=await import('./flow-import');
  const {blankRows}=await import('./flow-state');
  assert.equal(REPEAT_EXTRAS_WRITE,true);
  const project=ALPHA_ENVIRONMENT_POLICY.developmentProject,origin='http://localhost:3104',key=randomBytes(32);
  const flowId='flow-00000000-0000-4000-8000-000000000051',versionId='fver-00000000-0000-4000-8000-000000000052';
  const db=new TuMemoryBackend([b],()=>stamp);
  const published={
    flowId,versionId,number:1,publishedAt:'2026-11-19T10:00:00Z',title:'반복 계획',summary:'',authorLabel:'',anchor:'first' as const,
    source:{kind:'mine' as const,label:'',url:''},
    steps:[{id:'one',title:'반복',description:'설명',completion:'',sourceUrl:'',caution:'',when:{unit:'day' as const,offset:0},time:null,dueOffset:null,subchecks:[],
      repeat:{rule:{freq:'daily' as const},untilOffset:null,count:3}}],
  };
  let rpcPlan:{rows:{repeats:Record<string,unknown>[]}}|undefined;
  const env={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_STAGE:'development',FLOWME_ALPHA_ENABLED:'development-only',
    FLOWME_ALPHA_PROJECT_REF:project,FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',
    FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback',FLOWME_ALPHA_M3_SIGNING_KEY:key.toString('hex')};
  const handler=createFlowHandler(env,async(input,init)=>{
    const path=new URL(String(input)).pathname;
    if(path==='/auth/v1/user')return Response.json({id:b,is_anonymous:false});
    if(path.endsWith('flow_read_v1'))return Response.json({ok:true,subject:b,snapshot:db.flowSnapshot(b),published,receipt:null});
    assert.ok(path.endsWith('flow_publish_v1'));
    rpcPlan=JSON.parse(JSON.parse(String(init?.body)).command_text).plan;
    return Response.json({ok:true,subject:b,replay:false});
  });
  const res=await handler(new Request(origin+'/api/alpha/flows',{
    method:'POST',headers:{Origin:origin,Authorization:'Bearer '+randomUUID(),'Content-Type':'application/json'},
    body:JSON.stringify({kind:'import.create',epoch:1,requestId:randomUUID(),flowId,versionId,folderName:'가져온 반복',today,choice:{anchor:today,selected:['one'],past:{}}}),
  }));
  assert.equal(res.status,200);
  assert.equal(rpcPlan?.rows.repeats.length,1);
  assert.deepEqual(rpcPlan!.rows.repeats[0].own_values,{},'Flow import RPC emits own_values:{} on new repeat rows when gate is true');

  // memoryFlow import.create also emits own_values:{}
  const fx=fixture();fx.publish();
  fx.run(b,fx.take('2026-12-15','메모리 반복'));
  const memRepeats=fx.db.flowSnapshot(b).repeats;
  assert.equal(memRepeats.length,1);
  assert.deepEqual(memRepeats[0].own_values,{});

  // Step A safety: createImport with writeExtras=false still omits own_values on new repeat rows
  const snap=db.flowSnapshot(b);
  const stepAPlan={from:snap.cursor,to:snap.cursor,epoch:snap.epoch,rows:blankRows(),removedDrafts:[],outcome:{},publication:null};
  createImport(snap,stepAPlan,published,{folderName:'StepA 반복',today,choice:{anchor:today,selected:['one'],past:{}}},new Date(stamp).toISOString(),false);
  assert.equal(stepAPlan.rows.repeats.length,1);
  assert.equal(Object.hasOwn(stepAPlan.rows.repeats[0],'own_values'),false,'Step A createImport omits own_values');
});

test('Codex r5 P1-1: public Flow import.pause then import.resume preserves all four repeat own_values',async()=>{
  const {editImport}=await import('./flow-import');
  const {blankRows}=await import('./flow-state');
  const fourValues={place:'강남 헬스장',cost:'월 8만원',supplies:'운동복 · 물통',duration:'1시간'};
  const fx=fixture();fx.publish();
  const imported=fx.run(b,fx.take('2026-12-15','보존 폴더'));
  const imp=imported.imports[0];

  // Seed stored extras (4 values) onto the imported repeat row, matching migrated tu_repeats_v1
  const beforeSnap=fx.db.flowSnapshot(b);
  const origRep=beforeSnap.repeats[0];
  assert.ok(origRep);
  fx.db.commitFlow(b,{
    from:beforeSnap.cursor,
    to:beforeSnap.cursor+1,
    epoch:beforeSnap.epoch,
    rows:{...blankRows(),repeats:[{...origRep,own_values:fourValues,seq:beforeSnap.cursor+1}]},
    removedDrafts:[],
    outcome:{},
    publication:null,
  },randomUUID(),'0'.repeat(64),'import.anchor');
  assert.deepEqual(fx.db.flowSnapshot(b).repeats[0].own_values,fourValues);

  // 1. Pause then resume through memoryFlow keeps all four values
  const paused=fx.run(b,{kind:'import.pause',importId:imp.id,base:imp.seq});
  assert.deepEqual(fx.db.flowSnapshot(b).repeats[0].own_values,fourValues,'pause keeps all four repeat extras');

  const resumed=fx.run(b,{kind:'import.resume',importId:imp.id,base:paused.imports[0].seq,anchor:'2026-12-25',today});
  assert.equal(resumed.affected,4);
  const afterResumeRep=fx.db.flowSnapshot(b).repeats.find(r=>r.id===origRep.id)!;
  assert.deepEqual(afterResumeRep.own_values,fourValues,'resume preserves all four repeat extras');

  // 2. Verify signed HTTP RPC payload (flowme_tu_flow_publish_v1) on pause -> resume explicitly carries all four values
  const project=ALPHA_ENVIRONMENT_POLICY.developmentProject,origin='http://localhost:3104',key=randomBytes(32);
  const env={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_STAGE:'development',FLOWME_ALPHA_ENABLED:'development-only',
    FLOWME_ALPHA_PROJECT_REF:project,FLOWME_ALPHA_SUPABASE_URL:'https://'+project+'.supabase.co',FLOWME_ALPHA_PUBLISHABLE_KEY:'sb_publishable_fixture',
    FLOWME_ALPHA_REDIRECT_URL:origin+'/auth/callback',FLOWME_ALPHA_M3_SIGNING_KEY:key.toString('hex')};
  let rpcPlan:{rows:{repeats:Record<string,unknown>[]}}|undefined;
  const handler=createFlowHandler(env,async(input,init)=>{
    const path=new URL(String(input)).pathname;
    if(path==='/auth/v1/user')return Response.json({id:b,is_anonymous:false});
    if(path.endsWith('flow_read_v1'))return Response.json({ok:true,subject:b,snapshot:fx.db.flowSnapshot(b),published:null,receipt:null});
    assert.ok(path.endsWith('flow_publish_v1'));
    const body=JSON.parse(JSON.parse(String(init?.body)).command_text);
    rpcPlan=body.plan;
    fx.db.commitFlow(b,body.plan,body.requestId,body.hash,body.kind);
    return Response.json({ok:true,subject:b,replay:false});
  });
  const send=(body:Record<string,unknown>)=>handler(new Request(origin+'/api/alpha/flows',{
    method:'POST',headers:{Origin:origin,Authorization:'Bearer '+randomUUID(),'Content-Type':'application/json'},
    body:JSON.stringify({epoch:1,requestId:randomUUID(),...body}),
  }));

  const pauseRes=await send({kind:'import.pause',importId:imp.id,base:resumed.imports[0].seq});
  assert.equal(pauseRes.status,200);
  const pausedJson=await pauseRes.json();
  assert.deepEqual(fx.db.flowSnapshot(b).repeats.find(r=>r.id===origRep.id)?.own_values,fourValues);

  const resumeRes=await send({kind:'import.resume',importId:imp.id,base:pausedJson.value.imports[0].seq,anchor:'2026-12-28',today});
  assert.equal(resumeRes.status,200);
  assert.equal(rpcPlan?.rows.repeats.length,1);
  assert.equal(Object.hasOwn(rpcPlan!.rows.repeats[0],'own_values'),true,'RPC payload must not omit own_values');
  assert.deepEqual(rpcPlan!.rows.repeats[0].own_values,fourValues,'RPC payload carries all four extras so SQL never overwrites them with {}');
  assert.deepEqual(fx.db.flowSnapshot(b).repeats.find(r=>r.id===origRep.id)?.own_values,fourValues);

  // 3. Even if writeExtras=false, editImport(writeRepeat) must still carry existing stored own_values (never strip/empty them)
  const pausedAgain=fx.run(b,{kind:'import.pause',importId:imp.id,base:fx.db.flowSnapshot(b).imports[0].seq});
  const snapPaused=fx.db.flowSnapshot(b);
  const stepAResumePlan={from:snapPaused.cursor,to:snapPaused.cursor,epoch:snapPaused.epoch,rows:blankRows(),removedDrafts:[],outcome:{},publication:null};
  editImport(snapPaused,stepAResumePlan,snapPaused.imports[0],{kind:'import.resume',epoch:1,requestId:randomUUID(),importId:imp.id,base:pausedAgain.imports[0].seq,anchor:'2026-12-30',today},new Date(stamp).toISOString(),false);
  assert.equal(stepAResumePlan.rows.repeats.length,1);
  assert.deepEqual(stepAResumePlan.rows.repeats[0].own_values,fourValues,'writeRepeat preserves existing own_values even when writeExtras=false');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash,randomUUID } from 'node:crypto';
import { createProgramPrivateSpace } from '../../integrated-poc/program-data';
import type { PersonalSeriesOwner } from '../../integrated-poc/personal-authoring';
import { newBatchId,newCmdId,newDeviceId,newFolderId,newOpId } from '../model/ids';
import { digest,previewSource, type MigrationArchive, type MigrationChanges, type MigrationInfo, type MigrationRequest, type MigrationResponse,type MigrationSource } from '../migration/session';
import type { Answers } from '../migration';
import { verifyMigration } from '../migration/verify';
import { hash } from '../migration/questions';
import { isTuPullResult } from '../model/wire';
import { TuMemoryBackend } from './memory-backend';
import { MemoryMigration } from './migration-memory';
import { runMigration } from './migration-service';
import { validMigrationRequest } from './migration-request';
import {memoryFlow} from './flow-handler';

function value<T>(r:MigrationResponse<unknown>){if(!r.ok)throw Error(r.reason);return r.value as T;}
function fixture(){
  let now=Date.UTC(2026,10,18,10);const db=new TuMemoryBackend([],()=>now);
  const a=createProgramPrivateSpace(),id='migration-fixture-doc',raw=['도입 글','[2026-11-18]','- [ ] 합성 메모 보존','  - 메모: 글자  둘','- [x] 합성 끝냄'];
  a.text.documents.push({id,title:'합성 문서',folder:'미분류',folderId:'folder-unfiled',lines:raw.map((text,i)=>({id:id+'-'+i,text}))});
  for(const i of [2,4])a.text.taskScopes[id+'-'+i]=a.text.itemScopes[id+'-'+i]='folder-unfiled';
  const owner='synthetic-A',other='synthetic-B',source=new Map([[owner,{revision:2,account:{space:a}}]]);
  const memory=new MemoryMigration(db,source,()=>now),repo=memory.repo(owner);
  const run=(req:MigrationRequest)=>runMigration(req,repo);
  async function prepare(answers:Answers={}){
    const source=value<MigrationSource>(await run({kind:'source'}));
    const deviceLines=[{doc_id:id,line_index:5,raw:'기기에만 남은 합성 줄'}];
    const p=previewSource(source,answers,deviceLines);assert(p.status==='preview');assert.deepEqual(p.plan.blockers,[]);
    return {kind:'commit',id:randomUUID(),expectedRevision:source.revision,sourceToken:source.sourceToken,answers,deviceLines,previewDigest:p.previewDigest} as const;
  }
  return {run,prepare,db,memory,source,owner,other,raw,id,advance:(days:number)=>{now+=days*86400000;}};
}

test('return export and replaced epoch preserve the complete import row received after migration',async()=>{
  const f=fixture(),first=value<MigrationInfo>(await f.run(await f.prepare()));
  const sourceRows=f.db.inspectMigration(f.owner).rows;
  const folderId=newFolderId();
  f.db.installMigration(f.other,sourceRows,first.cursor,1);
  const folder=f.db.handle(f.other,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:first.cursor,batchId:newBatchId(),deviceId:newDeviceId(),commands:[{cmdId:newCmdId(),ops:[{kind:'folder.put',id:folderId,opId:newOpId(),at:Date.now(),row:{title:'합성 출처',sort_key:'A'}}]}]}});
  assert(folder.ok);
  const flow=(owner:string,command:Record<string,unknown>)=>memoryFlow(f.db,owner,{...command,requestId:randomUUID(),epoch:1});
  const draft=flow(f.other,{kind:'draft.create',folderId,draft:{title:'합성 Flow',summary:'',authorLabel:'',source:{kind:'mine',label:'',url:''},anchor:'first',steps:[{id:'one',title:'준비',description:'',completion:'',sourceUrl:'',caution:'',when:{unit:'day',offset:0},time:null,dueOffset:null,subchecks:[],repeat:null}]}});
  flow(f.other,{kind:'flow.publish',flowId:draft.flowId,base:draft.flows[0].seq,confirmed:true});
  const taken=flow(f.owner,{kind:'import.create',flowId:draft.flowId,versionId:draft.versionId,folderName:'가져온 준비',today:'2026-11-19',choice:{anchor:'2026-11-20',selected:['one'],past:{}}});
  const imported=f.db.flowSnapshot(f.owner).imports[0];assert.equal(imported.id,taken.importId);
  const delta=value<MigrationChanges>(await f.run({kind:'changes'}));
  assert.deepEqual(JSON.parse(delta.text.split('\n전체 기록\n')[1]).changes.imports,[imported]);
  value(await f.run({kind:'return',id:first.id!,expectedCursor:delta.cursor,exportDigest:delta.digest}));
  value(await f.run(await f.prepare()));
  assert.deepEqual((f.memory.inspectBackup(f.owner).migrations[0].discarded as {rows:{imports:unknown[]}}).rows.imports,[imported]);
  assert.equal(f.db.flowSnapshot(f.owner).imports.length,0);
});

test('Stage4 preview and switches write zero rows, stale preview and owner crossing do not apply',async()=>{
  const f=fixture(),before=f.db.inspectMigration(f.owner);
  const req=await f.prepare();
  assert.deepEqual(f.db.inspectMigration(f.owner),before);
  assert.deepEqual(await f.run({...req,previewDigest:'0'.repeat(64)}),{ok:false,reason:'preview-changed'});
  assert.deepEqual(await runMigration(req,f.memory.repo(f.other)),{ok:false,reason:'no-source'});
  f.source.get(f.owner)!.revision++;
  assert.deepEqual(await f.run(req),{ok:false,reason:'source-changed'});
  assert.deepEqual(f.db.inspectMigration(f.owner),before);
});

for(const shape of ['mixed-order','orphan-history'] as const)test('preview, move, reopen, keep and restore '+shape,async()=>{
  const f=fixture(),account=f.source.get(f.owner)!.account,space=account.space;
  const days=['2026-11-18','2026-11-19'],text=space.text;
  let originalReviewValues:unknown[],ids:string[]=[];
  if(shape==='mixed-order'){
    text.documents=[];text.taskScopes={};text.itemScopes={};
    for(let n=0;n<6;n++){
      const id='synthetic-doc-'+n,day=days[n%2],count=n===5?240:241;
      const lines=Array.from({length:count},(_,i)=>({id:id+'-'+i,text:i===0?'['+day+']':i===1?'- [ ] 할 일 '+n:i===2?'- [x] 끝낸 일 '+n:
        '합성 원문 '+n+'-'+i+'  '+'가'.repeat(n===0?87:2)}));
      text.documents.push({id,title:'합성 문서 '+n,folder:'미분류',folderId:'folder-unfiled',lines});
      for(const line of lines.slice(1,3))text.itemScopes[line.id]=text.taskScopes[line.id]='folder-unfiled';
      text.progressRecords.push({taskId:lines[2].id,date:day,percent:100});
    }
    const ordinary=(n:number,i:number)=>JSON.stringify(['text-task',text.documents[n].id,text.documents[n].lines[i].id]);
    space.timelineOrders[days[0]]=[text.documents[4].lines[1].id,text.documents[0].lines[1].id];
    space.executionTimelineOrders={
      [days[0]]:[ordinary(0,1),JSON.stringify(['occurrence','native-creator','owner','flow','series','entry',days[0]]),ordinary(4,1)],
      [days[1]]:[ordinary(5,1),JSON.stringify(['text-task','missing-document','missing-task'])]
    };
    ids=[text.documents[4].lines[1].id,text.documents[0].lines[1].id];
    originalReviewValues=days.map(day=>({day,keys:space.executionTimelineOrders![day]}));
  }else{
    space.recurrenceExecution={version:1,entries:{},lines:{'missing-task':days}};
    originalReviewValues=[{lineId:'missing-task',days}];
  }
  const original=structuredClone(account),before=f.db.inspectMigration(f.owner);
  const source=value<MigrationSource>(await f.run({kind:'source'})),result=previewSource(source,{},[]);
  assert.equal(result.status,'preview');const plan=result.plan,reviewReason=shape==='mixed-order'?'legacy-order-preserved':'repeat-history-preserved';
  assert.deepEqual(plan.blockers,[]);assert.deepEqual(plan.reviews.filter(r=>r.reason===reviewReason).map(r=>JSON.parse(r.raw)),originalReviewValues);
  assert(Object.values(verifyMigration(account,{},plan)).every(Boolean));
  const changed=structuredClone(plan);changed.reviews.find(r=>r.reason===reviewReason)!.raw='{}';
  assert.equal(verifyMigration(account,{},changed).repeatsAndImports,false);
  const request={kind:'commit' as const,id:randomUUID(),expectedRevision:source.revision,sourceToken:source.sourceToken,answers:{},deviceLines:[],previewDigest:result.previewDigest};
  assert.deepEqual(f.db.inspectMigration(f.owner),before);assert.deepEqual(account,original);
  if(shape==='mixed-order')space.executionTimelineOrders![days[0]]=[...space.executionTimelineOrders![days[0]]].reverse();
  else space.recurrenceExecution!.lines!['missing-task']=[days[0]];
  assert.deepEqual(await f.run(request),{ok:false,reason:'source-changed'});assert.deepEqual(f.db.inspectMigration(f.owner),before);
  f.source.get(f.owner)!.account=structuredClone(original);
  const moved=value<MigrationInfo>(await f.run(request));assert.equal(moved.state,'moved');assert.deepEqual(value(await f.run(request)),moved);
  const reopen=(r:MigrationRequest)=>runMigration(r,f.memory.repo(f.owner));
  assert.deepEqual(value(await reopen({kind:'info'})),moved);
  const archive=value<MigrationArchive>(await reopen({kind:'archive'})),saved=archive.reviews.filter(r=>r.reason===reviewReason);
  assert.deepEqual(archive.documents.flatMap(d=>d.lines),original.space.text.documents.flatMap(d=>d.lines));
  assert.deepEqual(archive.ledger.map(r=>r.raw),archive.documents.flatMap(d=>d.lines.map(l=>l.text)));
  assert.deepEqual(saved.map(r=>JSON.parse(r.raw)),originalReviewValues);
  const rows=f.db.inspectMigration(f.owner).rows;
  assert.equal(rows.repeats?.length??0,0);assert.equal(rows.occurrences?.length??0,0);
  if(shape==='mixed-order'){
    assert.equal(archive.documents.length,6);assert.equal(archive.ledger.length,1445);assert.equal(rows.tasks.length,12);
    assert.equal(rows.tasks.filter(t=>t.status==='done').length,6);assert.equal(rows.dayRecords.length,6);
    for(const rec of original.space.text.progressRecords)assert(rows.dayRecords.some(r=>r.task_id===rec.taskId&&r.day===rec.date&&r.percent===rec.percent));
    assert.deepEqual(rows.tasks.filter(t=>t.do_date===days[0]).sort((a,b)=>a.sort_key.localeCompare(b.sort_key)).slice(0,2).map(t=>t.id),ids);
    assert(rows.dayMemos?.every(m=>Array.from(m.body).length<=20000));
  }else {
    assert.equal(rows.tasks.length,2);assert(!rows.tasks.some(t=>t.id==='missing-task'));assert.deepEqual(plan.retainedRepeatDays,[{line_id:'missing-task',days}]);
  }
  for(const r of saved){
    const review={kind:'review' as const,id:request.id,reviewId:r.id};
    for(const decision of [{kind:'memo'},{kind:'day',day:days[0]},{kind:'folder',folderId:'fake'}] as const)
      assert.deepEqual(await reopen({...review,decision}),{ok:false,reason:'invalid'});
    value(await reopen({...review,decision:{kind:'keep'}}));
  }
  assert.deepEqual(f.db.inspectMigration(f.owner).rows,rows);
  const kept=value<MigrationArchive>(await reopen({kind:'archive'})).reviews.filter(r=>r.reason===reviewReason);
  assert(kept.every(r=>r.state==='kept'));assert.deepEqual(kept.map(r=>JSON.parse(r.raw)),originalReviewValues);
  const backup=f.memory.inspectBackup(f.owner);assert.deepEqual(backup.migrations[0].snapshot.account,original);
  assert.deepEqual(backup.reviews.filter(r=>r.reason===reviewReason).map(r=>r.raw),saved.map(r=>r.raw));
  const changes=value<MigrationChanges>(await reopen({kind:'changes'}));
  const returned=value<MigrationInfo>(await reopen({kind:'return',id:request.id,expectedCursor:changes.cursor,exportDigest:changes.digest}));
  assert.equal(returned.state,'returned');assert.deepEqual(value<MigrationSource>(await reopen({kind:'source'})).account,original);
  assert.deepEqual(f.memory.inspectFrozenSource(f.owner,request.id)?.account,original);
});
test('old repeat settings, prior rule versions and materialized rounds survive preview, archive, keep and return',async()=>{
  const f=fixture(),account=f.source.get(f.owner)!.account,text=account.space.text;
  const taskId=f.id+'-2',roundId='round-task',day='2026-11-18';
  const series:PersonalSeriesOwner={id:'older-series',source:{kind:'task',taskId,version:{id:'task-version',
    taskRefs:[{taskId,parentTaskId:null,date:{kind:'relative',offsetDays:0}}],
    nodes:[{id:'frozen-action',kind:'action',taskId,parentId:null,title:'예전 제목',memo:'첫 줄\n  둘째 줄 ',time:'09:10',scopeId:'folder-unfiled',subchecks:[]}]}},
    currentRuleVersionId:'current-rule',ruleVersions:[
      {id:'first-rule',rule:{kind:'daily',startDate:day,end:{kind:'count',count:3}}},
      {id:'current-rule',rule:{kind:'daily',startDate:day,end:{kind:'count',count:2}}}],
    stopped:false,rounds:[{id:'round-1',index:1,anchorDate:day,ruleVersionId:'first-rule',executionDocumentId:'round-doc',taskIds:{[taskId]:roundId}}]};
  text.documents.push({id:'round-doc',title:'지난 회차',folder:'미분류',folderId:'folder-unfiled',lines:[{id:roundId,text:'- [x] 지난 회차에서 고친 제목'}]});
  text.taskScopes[roundId]=text.itemScopes[roundId]='folder-unfiled';
  text.progressRecords.push({taskId:roundId,date:day,percent:100});
  account.space.personalAuthoring={version:1,flows:[],series:[series]};
  const original=structuredClone(account);
  const source=value<MigrationSource>(await f.run({kind:'source'})),preview=previewSource(source,{},[]);
  assert.equal(preview.status,'preview');const plan=preview.plan;
  assert.deepEqual(plan.blockers,[]);assert.equal(plan.repeats.length,0);assert.equal(plan.counts.tasks,3);assert.equal(plan.counts.lines,6);
  assert.equal(plan.counts.done,2);assert.equal(plan.counts.review,2);assert.equal(plan.dayRecords[0].percent,100);
  assert(Object.values(verifyMigration(account,{},plan)).every(Boolean));
  const tampered=structuredClone(plan);tampered.reviews.find(r=>r.reason==='legacy-series-preserved')!.raw='{}';
  assert.equal(verifyMigration(account,{},tampered).repeatsAndImports,false);
  const request=await f.prepare(),before=f.db.inspectMigration(f.owner);
  series.stopped=true;
  assert.deepEqual(await f.run(request),{ok:false,reason:'source-changed'});assert.deepEqual(f.db.inspectMigration(f.owner),before);
  series.stopped=false;
  const moved=value<MigrationInfo>(await f.run(request));assert.deepEqual(value(await f.run(request)),moved);
  assert.deepEqual(f.memory.inspectFrozenSource(f.owner,request.id)?.account,original);
  const archive=value<MigrationArchive>(await f.run({kind:'archive'}));
  const saved=archive.reviews.find(r=>r.reason==='legacy-series-preserved')!;
  assert.deepEqual(JSON.parse(saved.raw),series);assert.equal(saved.state,'open');assert.equal(saved.line_index,0);
  assert.equal(archive.ledger.length,6);assert.deepEqual(archive.documents.flatMap(d=>d.lines),text.documents.flatMap(d=>d.lines));
  const rows=f.db.inspectMigration(f.owner).rows;
  assert.deepEqual(rows.repeats??[],[]);assert.deepEqual(rows.occurrences??[],[]);assert.equal(rows.tasks.find(t=>t.id===roundId)?.status,'done');
  const review={kind:'review' as const,id:request.id,reviewId:saved.id};
  assert.deepEqual(await f.run({...review,decision:{kind:'day',day}}),{ok:false,reason:'invalid'});
  value(await f.run({...review,decision:{kind:'keep'}}));assert.deepEqual(f.db.inspectMigration(f.owner).rows,rows);
  const kept=value<MigrationArchive>(await f.run({kind:'archive'})).reviews.find(r=>r.id===saved.id)!;
  assert.equal(kept.state,'kept');assert.equal(kept.raw,saved.raw);
  const changes=value<MigrationChanges>(await f.run({kind:'changes'}));
  assert.equal(value<MigrationInfo>(await f.run({kind:'return',id:request.id,expectedCursor:changes.cursor,exportDigest:changes.digest})).state,'returned');
  assert.deepEqual(value<MigrationSource>(await f.run({kind:'source'})).account,original);
  assert.deepEqual(f.memory.inspectFrozenSource(f.owner,request.id)?.account,original);
});
test('Stage4 commit once, raw archive, device review, export CAS, return and migration again use monotonic sequences',async()=>{
  const f=fixture(),req=await f.prepare(),first=value<MigrationInfo>(await f.run(req));
  assert.equal(first.state,'moved');assert.equal(first.epoch,1);assert.deepEqual(value(await f.run(req)),first);
  assert(isTuPullResult(f.db.handle(f.owner,{kind:'pull',cursor:0,max:500})), 'Every projected row must round-trip through the actual TU client');
  const archive=value<MigrationArchive>(await f.run({kind:'archive'}));
  assert.deepEqual(archive.documents.find(d=>d.id===f.id)?.lines.map(l=>l.text),f.raw);
  const review=archive.reviews.find(r=>r.source==='device')!;
  await f.run({kind:'device',id:req.id,lines:req.deviceLines});
  assert.equal(value<MigrationArchive>(await f.run({kind:'archive'})).reviews.filter(r=>r.source==='device').length,1);
  value(await f.run({kind:'review',id:req.id,reviewId:review.id,decision:{kind:'keep'}}));
  assert.equal(value<MigrationArchive>(await f.run({kind:'archive'})).reviews.find(r=>r.id===review.id)?.state,'kept');
  const stale=value<MigrationChanges>(await f.run({kind:'changes'})), task=f.db.inspectMigration(f.owner).rows.tasks[0];
  const next=f.db.handle(f.owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:first.cursor,batchId:newBatchId(),deviceId:newDeviceId(),commands:[{
    cmdId:newCmdId(),ops:[{kind:'task.set',id:task.id,opId:newOpId(),at:Date.UTC(2026,10,18),group:'title',base:task.seq,value:{title:'옮긴 뒤에 쓴 합성 제목'}}]}]}});
  assert(next.ok);
  assert.deepEqual(await f.run({kind:'return',id:req.id,expectedCursor:stale.cursor,exportDigest:stale.digest}),{ok:false,reason:'export-changed'});
  const current=value<MigrationChanges>(await f.run({kind:'changes'}));assert.match(current.text,/옮긴 뒤에 쓴 합성 제목/);
  assert.equal(value<MigrationInfo>(await f.run({kind:'return',id:req.id,expectedCursor:current.cursor,exportDigest:current.digest})).state,'returned');
  assert.deepEqual(value<MigrationArchive>(await f.run({kind:'archive'})).documents,archive.documents);
  const second=value<MigrationInfo>(await f.run(await f.prepare()));
  assert(second.cursor>current.cursor);assert.equal(second.epoch,2);
  assert.deepEqual(f.db.handle(f.owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),commands:[]}}),{ok:false,reason:'epoch-mismatch'});
});
test('Stage4 late device notes invalidate a downloaded return file and unique ownerless lines can become day memos',async()=>{
  const f=fixture(),req=await f.prepare();value(await f.run(req));
  const old=value<MigrationChanges>(await f.run({kind:'changes'}));
  const extra=[{doc_id:'old-device-only',line_index:0,raw:'연결할 할 일 없는 합성 기기 원문'}];
  value(await f.run({kind:'device',id:req.id,lines:extra}));
  const fresh=value<MigrationChanges>(await f.run({kind:'changes'}));
  assert(fresh.cursor>old.cursor);assert(fresh.text.includes(extra[0].raw));
  assert.deepEqual(await f.run({kind:'return',id:req.id,expectedCursor:old.cursor,exportDigest:old.digest}),{ok:false,reason:'export-changed'});
  const archive=value<MigrationArchive>(await f.run({kind:'archive'}));
  const review=archive.reviews.find(r=>r.raw===extra[0].raw)!;
  value(await f.run({kind:'review',id:req.id,reviewId:review.id,decision:{kind:'day',day:'2026-12-01'}}));
  const db=f.db.inspectMigration(f.owner);
  assert(db.rows.dayMemos?.some(m=>m.body===extra[0].raw&&m.day==='2026-12-01'));
  const saved=value<MigrationChanges>(await f.run({kind:'changes'}));assert(saved.cursor>fresh.cursor);
  assert.equal(value<MigrationInfo>(await f.run({kind:'review',id:req.id,reviewId:review.id,decision:{kind:'day',day:'2026-12-01'}})).cursor,saved.cursor);
});
test('Stage4 14-day return expires at the server while the original remains readable',async()=>{
  const f=fixture(),req=await f.prepare();value(await f.run(req));f.advance(14);
  assert.equal(value<MigrationInfo>(await f.run({kind:'info'})).canReturn,false);
  const exp=value<MigrationChanges>(await f.run({kind:'changes'}));
  assert.deepEqual(await f.run({kind:'return',id:req.id,expectedCursor:exp.cursor,exportDigest:exp.digest}),{ok:false,reason:'return-expired'});
  assert.deepEqual(value<MigrationArchive>(await f.run({kind:'archive'})).documents.find(d=>d.id===f.id)?.lines.map(l=>l.text),f.raw);
});
test('a move after global closure keeps its archive but cannot return even with a fresh matching export',async()=>{
  const f=fixture(),repo=f.memory.repo(f.owner,true),request=await f.prepare();
  const head=value<MigrationInfo>(await runMigration(request,repo));
  assert.equal(head.canReturn,false);assert.equal(head.legacyClosed,true);
  const file=value<MigrationChanges>(await runMigration({kind:'changes'},repo));
  assert.deepEqual(await runMigration({kind:'return',id:request.id,expectedCursor:file.cursor,exportDigest:file.digest},repo),{ok:false,reason:'return-closed'});
  assert.equal(value<MigrationInfo>(await repo.read('info')).state,'moved');
  assert.ok(value<MigrationArchive>(await repo.read('archive')).documents.some(d=>d.id===f.id));
});
test('Stage4 requests reject client-supplied owners, projections, negative cursors and invalid local text',async()=>{
  const f=fixture(),req=await f.prepare();
  assert(validMigrationRequest(req));
  for(const value of [{...req,owner:'B'},{...req,rows:{}},{...req,checks:{}},{...req,deviceLines:[{doc_id:'d',line_index:-1,raw:'x'}]},
    {...req,answers:{documents:[{pair:['a'],keep:'a'}]}},{kind:'archive',owner:f.owner},{kind:'return',id:req.id,expectedCursor:-1,exportDigest:digest('x')}])assert(!validMigrationRequest(value));
});

for(const keep of ['once','both'] as const)test('135 and 74 tasks with 72 shared rows, '+keep+', archive and exact return',async()=>{
  const f=fixture(),account=f.source.get(f.owner)!.account,s=account.space.text,day='2026-11-19';
  s.documents=[];s.itemScopes={};s.taskScopes={};
  for(const folder of ['first','second'])s.folders.push({id:folder,title:folder,parentId:null});
  for(const [doc,count] of [['A',135],['B',74]] as const){
    const lines=[{id:doc+'-day',text:'['+day+']'}];
    for(let i=0;i<count;i++){
      const id=doc+'-'+i,done=i>=20&&i<30,folder=doc==='B'&&i<18?'second':'first';
      const name=i<72?'겹친 할 일 '+i:doc+'에만 있는 할 일 '+i;
      lines.push({id,text:'- ['+(done?'x':' ')+'] '+name});
      if(i===18)lines.push({id:id+'-memo',text:'  - 메모: 공통'+(doc==='B'?'추가네자':'')});
      if(i<17)s.progressRecords.push({taskId:id,date:day,percent:doc==='A'?65:25});
      s.itemScopes[id]=s.taskScopes[id]=folder;
    }
    s.documents.push({id:doc,title:doc+' 원문',folder:'first',folderId:'first',lines});
  }
  const original=structuredClone(account),source=value<MigrationSource>(await f.run({kind:'source'}));
  const before=f.db.inspectMigration(f.owner),answers:Answers=keep==='once'?{}:{partialDuplicates:[{pair:['A','B'],keep}]};
  const preview=previewSource(source,answers,[]);assert.equal(preview.status,'preview');
  const {plan}=preview;assert.deepEqual(preview.questions.partialDuplicates,[{pair:['A','B'],taskCounts:[135,74],overlap:72}]);
  const once=keep==='once';assert.deepEqual(plan.blockers,[]);assert.equal(plan.counts.tasks,once?137:209);
  assert.equal(plan.counts.done,once?10:20);assert.equal(plan.reviews.filter(r=>r.reason==='duplicate-folder').length,once?18:0);
  assert.deepEqual(f.db.inspectMigration(f.owner),before);assert.deepEqual(account,original);
  const commit={kind:'commit' as const,id:randomUUID(),expectedRevision:source.revision,sourceToken:source.sourceToken,
    answers,deviceLines:[],previewDigest:preview.previewDigest};
  assert(validMigrationRequest(commit));
  const invalid={partialDuplicates:[{pair:['A','B'] as [string,string],keep:'both' as const},{pair:['B','A'] as [string,string],keep:'once' as const}]};
  assert.deepEqual(await f.run({...commit,answers:invalid}),{ok:false,reason:'unsupported-source'});
  assert(!validMigrationRequest({...commit,answers:{partialDuplicates:[{pair:['A','B'],keep:'B'}]}}));
  assert(!validMigrationRequest({...commit,answers:{partialDuplicates:[{pair:['A','B'],keep:'once',winner:'B-1'}]}}));
  assert.deepEqual(await f.run({...commit,answers:once?{partialDuplicates:[{pair:['A','B'],keep:'both'}]}:{}}),{ok:false,reason:'preview-changed'});
  assert.deepEqual(f.db.inspectMigration(f.owner),before);
  const moved=value<MigrationInfo>(await f.run(commit));assert.equal(moved.state,'moved');assert.deepEqual(value(await f.run(commit)),moved);
  const reopen=(req:MigrationRequest)=>runMigration(req,f.memory.repo(f.owner));
  const archive=value<MigrationArchive>(await reopen({kind:'archive'})),rows=f.db.inspectMigration(f.owner).rows;
  const sourceLines=s.documents.flatMap(d=>d.lines.map((l,i)=>[d.id,i,l.id,l.text]));
  assert.deepEqual(archive.ledger.map(r=>[r.doc_id,r.line_index,r.line_id,r.raw]),sourceLines);
  assert.deepEqual(archive.documents.flatMap(d=>d.lines),s.documents.flatMap(d=>d.lines));
  const losers=new Map(archive.ledger.filter(r=>r.note==='duplicate-task').map(r=>[r.line_id,r.dest_id]));
  assert.equal(losers.size,once?72:0);
  if(once){
    assert.equal(losers.get('A-18'),'B-18');assert.equal(losers.get('B-71'),'A-71');
    assert.equal(plan.excludedProgress.length,17);
    for(let i=0;i<17;i++){assert.equal(losers.get('B-'+i),'A-'+i);assert.equal(rows.tasks.find(t=>t.id==='A-'+i)?.percent,65);}
    assert.equal(rows.tasks.find(t=>t.id==='B-18')?.memo,'공통추가네자');
    const review=archive.reviews.find(r=>r.reason==='duplicate-folder'&&r.line_id==='B-1')!;
    const row=archive.ledger.find(r=>r.doc_id===review.doc_id&&r.line_index===review.line_index&&r.line_id===review.line_id&&r.raw===review.raw)!;
    assert.deepEqual([row.dest,row.dest_id],['task','A-1']);
    value(await reopen({kind:'review',id:commit.id,reviewId:review.id,decision:{kind:'folder',folderId:'second'}}));
    const after=f.db.inspectMigration(f.owner).rows;
    assert.equal(after.tasks.length,137);assert.equal(after.tasks.find(t=>t.id==='A-1')?.folder_id,'second');
    assert.deepEqual(after.dayMemos,rows.dayMemos);
    assert.deepEqual(after.tasks.filter(t=>t.id!=='A-1'),rows.tasks.filter(t=>t.id!=='A-1'));
  }else assert.equal(rows.tasks.find(t=>t.id==='B-1')?.percent,25);
  assert.deepEqual(f.memory.inspectFrozenSource(f.owner,commit.id)?.account,original);
  const delta=value<MigrationChanges>(await reopen({kind:'changes'}));
  assert.equal(value<MigrationInfo>(await reopen({kind:'return',id:commit.id,expectedCursor:delta.cursor,exportDigest:delta.digest})).state,'returned');
  assert.deepEqual(value<MigrationSource>(await reopen({kind:'source'})).account,original);
  assert.deepEqual(f.memory.inspectBackup(f.owner).migrations[0].snapshot.account,original);
});
test('Stage4 browser-safe hash exactly matches the original UTF-8 SHA for fixed IDs and Korean strings',()=>{
  for(const s of ['', '합성 글 · 🙂\r\n  두 칸', 'x'.repeat(8200)])assert.equal(hash(s),createHash('sha256').update(s).digest('hex'));
});

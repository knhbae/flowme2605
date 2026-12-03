import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';
import { createProgramPrivateSpace } from '../../../../lib/flow/integrated-poc/program-data';
import { digest,previewSource,type MigrationArchive,type MigrationInfo,type MigrationRequest,type MigrationSource } from '../../../../lib/flow/task-unit/migration/session';
import { originalLink,originalText,migrationClient } from './client';
import { checkReturnWrites } from './device';
import { AnswerForm,Preview,canUseDeviceScan } from './Preview';
import {attemptMigrationCommit,type CommitAttempt} from './commit';
import { Documents,Reviews,ReturnScreen } from './Archive';
Object.assign(globalThis,{React});
const req=createRequire(__filename);req.extensions['.css']=m=>{m.exports={};};
const {LineMenu}=req('../today/LineMenu') as typeof import('../today/LineMenu');
const {CommitStatus}=req('./MigrationApp') as typeof import('./MigrationApp');
const view=(type:React.ElementType,props:object)=>renderToStaticMarkup(React.createElement(type,props));
function example():MigrationSource{
  const space=createProgramPrivateSpace();
  space.text.folders.push({id:'folder-a',title:'가',parentId:null});
  for(const id of ['doc-a','doc-b']){
    const raw=['참고  문장','[2026-11-18]','- /가','- [ ] 적기','  - 메모: 띄어쓰기'];
    space.text.documents.push({id,title:id,folder:'미분류',folderId:'folder-unfiled',lines:raw.map((text,i)=>({id:id+i,text}))});
    space.text.itemScopes[id+'3']=space.text.taskScopes[id+'3']='folder-unfiled';
  }
  return {account:{space},revision:2,sourceToken:digest(space)};
}
const idle=()=>{};
test('a partial device scan requires both an owner exception and a fresh manual acknowledgement',()=>{
  const lines=[{doc_id:'doc',line_index:0,raw:'읽은 원문'}];
  for(const permitted of [false,true])for(const checked of [false,true]){
    assert.equal(canUseDeviceScan({ok:false,reason:'invalid',lines},permitted,checked),permitted&&checked);
    assert.equal(canUseDeviceScan({ok:true,lines},permitted,checked),true);
  }
});
const info:MigrationInfo={state:'moved',epoch:1,cursor:2,id:'f',returnUntil:'2026-12-02T00:00:00Z',canReturn:true,counts:null};
function memory(entries:Record<string,string>={}){
  return {length:Object.keys(entries).length,key:(i:number)=>Object.keys(entries)[i]??null,getItem:(k:string)=>entries[k]??null};
}
test('preview shows both required questions with no selected radios; toggling answers changes local counts and leaves original unchanged',()=>{
  const source=example(),before=JSON.stringify(source);
  const p=previewSource(source,{},[]);assert.equal(p.status,'questions');
  const empty=view(Preview,{source,initial:p,owner:'s4-local',busy:false,refresh:idle,commit:()=>assert.fail('preview cannot save')});
  for(const text of ['내용이 같은 문서가 2개 있어요(할 일 1개씩). 하나만 옮길까요?','이름이 같은 폴더로 넣기','폴더 없이 두기','하나만 옮기기','둘 다 옮기기','진행 기록'])assert.ok(empty.includes(text),text);
  assert.match(empty,/<li aria-current="step">미리 보기<\/li><li>남은 글<\/li><li>사본<\/li><li>옮기기<\/li>/);
  assert.doesNotMatch(empty,/type="radio"[^>]*checked/);
  assert.match(empty,/<button type="button" disabled="">이 기기에 남은 글 확인/);
  const pair=p.questions.duplicates[0].pair;
  const both={documents:[{pair,keep:'both'}],pendingFolders:'match' as const};
  const one={documents:[{pair,keep:pair[0]}],pendingFolders:'keep-without' as const};
  const rendered=view(AnswerForm,{source,questions:p.questions,answers:one,change:idle});
  assert.equal(rendered.match(/checked=""/g)?.length,2);
  const a=previewSource(source,both,[]),b=previewSource(source,one,[]);
  assert.equal(a.status,'preview');assert.equal(b.status,'preview');
  assert.equal(a.plan.counts.tasks,b.plan.counts.tasks+1);assert.notEqual(a.previewDigest,b.previewDigest);
  assert.equal(JSON.stringify(source),before);
});
test('near-duplicate prompt names differences and allows either original to be the single retained document',()=>{
  const source=example();
  source.account.space.text.documents[1].lines[3].text='- [x] 적기';
  const result=previewSource(source,{},[]);assert.equal(result.status,'questions');
  const pair=result.questions.duplicates[0].pair;
  const page=view(AnswerForm,{source,questions:result.questions,answers:{documents:[{pair,keep:pair[1]}]},change:idle});
  for(const label of ['내용이 비슷한 문서','서로 다른 줄 1개','옮길 문서','둘째 문서'])assert.ok(page.includes(label));
  assert.match(page,/<option value="doc-b" selected=""/);
});
test('partial copies show both titles and the smaller document count with only the requested choice selected',()=>{
  const source=example(),pair:[string,string]=['doc-a','doc-b'];
  const questions={duplicates:[],folderLines:0,partialDuplicates:[{pair,taskCounts:[135,74] as [number,number],overlap:72}]};
  for(const keep of ['once','both'] as const){
    const answers=keep==='once'?{}:{partialDuplicates:[{pair,keep}]};
    const page=view(AnswerForm,{source,questions,answers,change:idle});
    assert.match(page,/‘doc-b’의 할 일 74개 중 72개가 ‘doc-a’와 겹칩니다/);
    const labels=[...page.matchAll(/<label><input ([^>]+)\/?>([^<]+)<\/label>/g)];
    assert.deepEqual(labels.map(match=>[match[2],match[1].includes('checked=""')]),[
      ['겹친 줄 한 번만 옮기기',keep==='once'],['둘 다 옮기기',keep==='both']]);
  }
});
test('only a known rejection of the commit itself qualifies for the no-change copy, and progress counts are confirmed',async()=>{
  const pending:CommitAttempt={request:{kind:'commit',id:'f',expectedRevision:2,sourceToken:'t',previewDigest:'p',answers:{},deviceLines:[]},total:3,epoch:0};
  const same=async()=>true;
  const refused=migrationClient(async()=>({ok:false,reason:'migration-check'}));
  assert.equal(await attemptMigrationCommit(refused,pending,'initial',same),'refused');
  for(const reason of ['unavailable','already-moved','request-mismatch','not-a-known-rejection']){
    assert.equal(await attemptMigrationCommit(migrationClient(async()=>({ok:false,reason})),pending,'initial',same),'uncertain');
  }
  const readFailed=migrationClient(async body=>body.kind==='commit'?{ok:true,value:{}}:{ok:false,reason:'unauthenticated'});
  assert.equal(await attemptMigrationCommit(readFailed,pending,'initial',same),'uncertain');
  const show=(status:string)=>view(CommitStatus,{submission:{...pending,status},retry:idle,refresh:idle});
  assert.match(show('refused'),/옮기지 못했습니다. 아무것도 바뀌지 않았습니다/);
  assert.match(show('refused'),/다시 하기/);assert.doesNotMatch(show('uncertain'),/아무것도 바뀌지 않았습니다|개 확인/);
  assert.match(show('sending'),/할 일 3개 중 0개 확인/);assert.match(show('confirmed'),/할 일 3개 중 3개 확인/);
});
test('retry confirms the account, source and local lines before sending exactly the same request, or accepts a verified previous commit',async()=>{
  const source=example(),initialInfo={...info,state:'legacy',id:null,epoch:0,counts:null};
  const pending:CommitAttempt={request:{kind:'commit',id:'f',expectedRevision:source.revision,sourceToken:source.sourceToken,previewDigest:'p',answers:{},deviceLines:[]},total:1,epoch:0};
  const moved={...info,counts:{tasks:1,folders:0,dayMemos:0,review:0}};
  const calls:string[]=[];let current:object=initialInfo;
  const client=migrationClient(async body=>{
    calls.push(body.kind);
    if(body.kind==='info')return {ok:true,value:current};
    if(body.kind==='source')return {ok:true,value:source};
    assert.deepEqual(body,pending.request);current=moved;return {ok:true,value:moved};
  });
  const retry=(same:boolean)=>attemptMigrationCommit(client,pending,'uncertain',async()=>{calls.push('device');return same;});
  assert.equal(await retry(false),'changed');assert.deepEqual(calls.splice(0),['info','source','device']);
  assert.equal(await retry(true),'confirmed');assert.deepEqual(calls.splice(0),['info','source','device','commit','info']);
  assert.equal(await retry(true),'confirmed');assert.deepEqual(calls.splice(0),['info']);
  for(current of [{...moved,id:'other'},{...moved,counts:{...moved.counts,tasks:2}},{...initialInfo,state:'returned',epoch:2}]){
    assert.equal(await retry(true),'changed');assert.deepEqual(calls.splice(0),['info']);
  }
  const rejectedReplay=migrationClient(async body=>body.kind==='info'?{ok:true,value:initialInfo}:
    body.kind==='source'?{ok:true,value:source}:{ok:false,reason:'migration-check'});
  assert.equal(await attemptMigrationCommit(rejectedReplay,pending,'uncertain',async()=>true),'uncertain');
  assert.equal(await attemptMigrationCommit(rejectedReplay,pending,'refused',async()=>true),'refused');
});
const archive:MigrationArchive={id:'f',documents:[{id:'글 & 1',title:'원문',lines:[{id:'l1',text:'  원문  띄어쓰기 <예시>'},{id:'l2',text:''}]}],
  ledger:[{doc_id:'글 & 1',line_index:0,line_id:'l1',raw:'  원문  띄어쓰기 <예시>',kind:'task',dest:'task',dest_id:'새 줄&1'}],folders:[{id:'my-folder',title:'내 폴더'}],
  reviews:[{id:'r1',doc_id:'글 & 1',line_id:'l1',line_index:0,raw:'열린 원문',state:'open',source:'migration',reason:'bad-property',resolution:null},
    {id:'r2',doc_id:'글 & 1',line_id:'l2',line_index:1,raw:'그대로  둔 글',state:'kept',source:'device',reason:'device-leftover',resolution:{kind:'keep'}}]};
test('blocked previews explain the cause, keep continuation disabled, and offer original text and a full copy',()=>{
  const source=example();
  source.account.space.personalAuthoring={series:[{}]} as never;
  const show=()=>view(Preview,{source,initial:previewSource(source,{},[]),owner:'fixture',busy:false,refresh:idle,commit:idle});
  const blocked=show();
  assert.match(blocked,/예전 반복 일정의 규칙이나 연결된 할 일을 확인할 수 없습니다/);
  for(const label of ['글로 내보내기','전체 사본 내려받기'])assert.ok(blocked.includes(label));
  assert.match(blocked,/<button type="button" disabled="">이 기기에 남은 글 확인/);
  delete source.account.space.personalAuthoring;
  const space=createProgramPrivateSpace();
  space.text.documents.push({id:'d',title:'제목',folder:'미분류',folderId:'folder-unfiled',lines:[{id:'t',text:'- [ ] 저녁 준비'},{id:'p',text:'  - 시간: 18:30'}]});
  space.text.taskScopes.t=space.text.itemScopes.t='folder-unfiled';source.account.space=space;
  const unplaced=show();assert.match(unplaced,/날짜 없이 적은 시간/);assert.doesNotMatch(unplaced,/옮기기를 진행할 수 없습니다/);
  assert.equal(originalText([...archive.documents,{id:'f',title:'Flow',lines:[{id:'e',text:'  줄 끝  '}]}]),'원문\n  원문  띄어쓰기 <예시>\n\n\nFlow\n  줄 끝  ');
});
test('a preserved series stays readable and downloadable in the archive even after the review has been kept',()=>{
  const raw=JSON.stringify({source:{kind:'flow',flowId:'글 & 1'},currentRuleVersionId:'one',
    ruleVersions:[{id:'one',rule:{kind:'daily',startDate:'2026-11-19',end:{kind:'count',count:2}}}],rounds:[]});
  const saved={...archive.reviews[0],reason:'legacy-series-preserved' as const,raw};
  const data={...archive,reviews:[saved]};
  const review=view(Reviews,{archive:data,owner:'synthetic-A',busy:false,save:idle,device:idle});
  assert.match(review,/예전 글에 그대로 두기/);assert.doesNotMatch(review,/이 줄을 둘 곳/);
  saved.state='kept';
  const page=view(Documents,{archive:data,params:new URLSearchParams(),owner:'synthetic-A',backup:async()=>null});
  for(const s of ['예전 반복 일정 1개','예전 반복 일정 1 · 원문','매일','2회','반복 원본 내려받기'])assert.ok(page.includes(s),s);
  assert.ok(originalText(archive.documents,[raw]).endsWith('예전 반복 일정\n'+raw));
});
test('the archived line keeps literal spacing and links to its task; the task menu links back to the same document and line',()=>{
  const link=originalLink({legacy:{doc_id:'글 & 1',line_index:0}})!;
  const params=new URL(link,'https://fixture.invalid').searchParams;
  assert.deepEqual(Object.fromEntries(params),{view:'archive',doc:'글 & 1',line:'0'});
  const page=view(Documents,{archive,params,owner:'synthetic-A',backup:async()=>null});
  assert.match(page,/  원문  띄어쓰기 &lt;예시&gt;/);assert.ok(page.includes('/alpha?'+new URLSearchParams({task:'새 줄&1'})));
  assert.match(page,/data-highlight="true"/);assert.doesNotMatch(page,/<textarea|contenteditable/i);
  assert.equal(originalLink({legacy:{doc_id:'글 & 1',line_index:-1}}),null);
  assert.ok(view(LineMenu,{task:{id:'t',title:'할 일',origin:{legacy:{doc_id:'글 & 1',line_index:0}}},choose:idle,close:idle}).includes('예전 글에서 보기'));
});
test('saved ordering and detached completion days stay readable in preview, archive, kept reviews and text export',async()=>{
  const source=example(),day='2026-11-19';
  source.account.space=createProgramPrivateSpace();
  const doc={id:'one',folder:'미분류',folderId:'folder-unfiled',title:'문서',lines:[{id:'one-0',text:'['+day+']'}]};
  source.account.space.text.documents.push(doc);
  const keys=[JSON.stringify(['text-task',doc.id,'missing-task']),JSON.stringify(['occurrence','native-creator','owner','flow','series','entry',day])];
  source.account.space.executionTimelineOrders={[day]:keys};
  source.account.space.recurrenceExecution={version:1,entries:{},lines:{'previous-line':['2026-11-01','2026-11-08']}};
  const initial=previewSource(source,{},[]);assert.equal(initial.status,'preview');
  const saved=initial.plan.reviews.filter(r=>r.reason==='legacy-order-preserved'||r.reason==='repeat-history-preserved');
  assert.equal(saved.length,2);
  const data:MigrationArchive={...archive,reviews:saved.map(r=>({...r,source:'migration',state:'open',resolution:null}))};
  const client=migrationClient(async()=>({ok:true,value:data}));assert.deepEqual(await client.archive(),data);
  const before=view(Preview,{source,initial,owner:'fixture',busy:false,refresh:idle,commit:idle});
  const reviews=()=>view(Reviews,{archive:data,owner:'fixture',busy:false,save:idle,device:idle});
  const page=()=>view(Documents,{archive:data,owner:'fixture',params:new URLSearchParams(),backup:async()=>null});
  for(const output of [before,reviews(),page()]){
    for(const label of ['예전 실행 순서 · '+day,'원문을 찾을 수 없는 할 일','반복 회차','예전 반복 완료 기록','previous-line','2026-11-01, 2026-11-08','저장된 원본 보기'])assert(output.includes(label),label);
    assert.doesNotMatch(output,/space\.recurrenceExecution\.lines 1째 줄|기기에 남은 글 · 1째 줄/);
  }
  assert.match(reviews(),/예전 글에 그대로 두기/);assert.doesNotMatch(reviews(),/이 줄을 둘 곳/);
  for(const r of data.reviews)r.state='kept';
  assert.match(reviews(),/그대로 둔 것 2개/);assert.match(page(),/예전 실행 기록과 설정/);
  const file=originalText(data.documents,[],saved.map(r=>({title:r.reason,raw:r.raw})));
  for(const r of saved)assert(file.includes(r.raw));
});
test('a partial duplicate folder review names its source and offers moving or keeping the task',()=>{
  const item={...archive.reviews[0],reason:'duplicate-folder' as const};
  const page=view(Reviews,{archive:{...archive,reviews:[item]},owner:'fixture',busy:false,save:idle,device:idle});
  for(const label of ['원문 · 1째 줄','겹친 두 할 일의 폴더가 다릅니다','할 일을 둘 폴더','내 폴더','선택한 폴더로 옮기기','현재 폴더에 두기'])assert.ok(page.includes(label),label);
  assert.doesNotMatch(page,/이 날로|메모로 두기/);
});
test('review choices remain explicit, kept originals stay in a closed disclosure and an unscanned device cannot be called empty',()=>{
  const page=view(Reviews,{archive,owner:'synthetic-A',busy:false,save:idle,device:idle});
  for(const s of ['확인할 것 1개','열린 원문','이 날로','이 폴더로','메모로 두기','그대로 두기','그대로 둔 것 1개','그대로  둔 글','기기에 남은 글을 확인하고 있습니다.'])assert.ok(page.includes(s),s);
  assert.match(page,/<details><summary>그대로 둔 것/);assert.match(page,/<button type="button" disabled="">선택 저장/);
  const devicePage=view(Reviews,{archive:{...archive,reviews:archive.reviews.filter(r=>r.source==='device')},owner:'synthetic-A',busy:false,save:idle,device:idle});
  assert.doesNotMatch(devicePage,/value="memo"/);
  assert.match(devicePage,/value="day"/);assert.match(devicePage,/value="folder"/);
});
test('return after expiry exposes the archive and never renders confirmation or export controls',()=>{
  const page=view(ReturnScreen,{info:{...info,canReturn:false},client:migrationClient(async()=>assert.fail()),owner:'owner-a',returned:idle});
  assert.match(page,/기한이 지났습니다/);assert.match(page,/예전 글 보기/);
  assert.doesNotMatch(page,/파일을 받았습니다|새로 쓴 글 내려받기/);
  const closed=view(ReturnScreen,{info:{...info,canReturn:false,legacyClosed:true},client:migrationClient(async()=>assert.fail()),owner:'owner-a',returned:idle});
  assert.match(closed,/옛 화면의 글쓰기가 닫혔습니다/);assert.doesNotMatch(closed,/파일을 받았습니다|새로 쓴 글 내려받기|기한이 지났습니다/);
});
test('owner-scoped pending journal and day memo drafts block return before opening any database',async()=>{
  const prior=Object.getOwnPropertyDescriptor(globalThis,'window');
  try{
    const drafts:Record<string,string>[]=[{'flowme:tu:lines:owner-a':'{"row":{}}'},{'flowme:tu:lines:owner-a|entry|op':'{}'},{'flowme:tu:day-memo:owner-a:other-device:row':'{}'}];
    for(const entries of drafts){
      Object.defineProperty(globalThis,'window',{value:{localStorage:memory(entries)},configurable:true});
      await assert.rejects(checkReturnWrites('owner-a'),/unsent/);
      await assert.rejects(checkReturnWrites('owner-b'),e=>e instanceof Error&&e.message!=='unsent');
    }
  }finally{if(prior)Object.defineProperty(globalThis,'window',prior);else Reflect.deleteProperty(globalThis,'window');}
});
test('read helpers only send the requested read. Malformed source, archive, response and an explicit refusal are never shown as success',async()=>{
  const calls:MigrationRequest[]=[];
  const client=migrationClient(async request=>{calls.push(request);switch(request.kind){
    case 'info':return {ok:true,value:info};
    case 'archive':return {ok:true,value:{...archive,documents:[{title:'broken'}]}};
    case 'source':return {ok:true,value:{account:{},revision:0,sourceToken:'x'}};
    case 'changes':return {ok:false,reason:'return-expired'};
    default:throw Error('unexpected');}});
  assert.deepEqual(await client.info(),info);await assert.rejects(client.source(),/invalid-response/);await assert.rejects(client.archive(),/invalid-response/);
  await assert.rejects(client.changes(),/return-expired/);assert.deepEqual(calls.map(r=>r.kind),['info','source','archive','changes']);
});
test('G-02 (today2 r1): the move pages load on /alpha/migration only; the banner stays on the first load and the wait shows the gate\'s own first line',async()=>{
  const {readFileSync}=await import('node:fs');const {join}=await import('node:path');
  const app=readFileSync(join(__dirname,'../TuApp.tsx'),'utf8'),entry=readFileSync(join(__dirname,'MigrationEntry.tsx'),'utf8');
  assert.equal(app.includes("from './migration/MigrationApp'"),false,'TuApp does not import the move pages statically');
  assert.ok(app.includes("import { MigrationEntry } from './migration/MigrationEntry';"));
  assert.ok(app.includes('useEffect(()=>{if(migration)preloadMigrationGate();},[migration]);'),'a move page starts the download early');
  for(const heavy of ["'./Preview'","'./Archive'","'./work'","'./commit'","'./MigrationApp'"])assert.equal(entry.includes(heavy),false,heavy);
  const {MigrationGate}=req('./gate-lazy') as typeof import('./gate-lazy');
  const send=(async()=>({ok:false,reason:'unexpected'}))as never;
  const html=view(MigrationGate,{owner:'owner-a',transport:()=>send,backup:(async()=>{throw Error('no');})as never,preview:true});
  assert.ok(html.includes('옮길 글을 열고 있습니다.'),html);
  assert.ok(html.includes('class="tuMigration"')&&html.includes('data-tu-preview="today-v4"'),html);
});

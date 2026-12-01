/**
 * 20261124100000: a published Flow may carry its plan text and page words (공개 Flow v4.2). Memory backend through the Flow
 * API's own path, the wire checks, the import copy, and the SQL files (static: what the projection names, that the dry run
 * runs the migration's body, that the rollback restores the deployed body, and that nothing else changes).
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
import type {FlowDraft,FlowPage} from '../flow/types';
import {flowInfo} from '../flow/public-examples';
import {newBatchId,newCmdId,newDeviceId,newFolderId,newOpId} from '../model/ids';
import {memoryFlow} from './flow-handler';
import {lenientPublic,validDraft,validPage,validPublic} from './flow-wire';
import {createRequire} from 'node:module';
import React from 'react';

const req=createRequire(__filename);req.extensions['.css']=m=>{m.exports={};};
(globalThis as {React?:typeof React}).React=React;
const {pickDraft}=req('../../../../components/flow/task-unit/flows/FlowManager') as typeof import('../../../../components/flow/task-unit/flows/FlowManager');
import {TuMemoryBackend} from './memory-backend';

const author='00000000-0000-4000-8000-000000000001',taker='00000000-0000-4000-8000-000000000002',stamp=Date.UTC(2026,10,24),today='2026-11-24';
const item=(catalog as CatalogItem[]).find(x=>x.id==='C-01')!;
const steps=planToFlowDraft(buildPlanView(item.text,{today,anchorDate:null,on:[],picks:{}})).draft;
const page:FlowPage={check:'학교별 확인 필요',warn:'학교마다 달라요',where:'확인할 곳: 배정 학교',left:'',checkedOn:'2026-11-23',cover:{kind:'bag',label:'책가방'}};
const base:FlowDraft={...steps,summary:'입학식 날에 맞춰',authorLabel:'FlowMe',source:{kind:'official',label:'교육청 안내',url:'https://example.invalid/notice'}};

function fixture(){
  const db=new TuMemoryBackend([author,taker],()=>stamp);
  const folder=()=>{const id=newFolderId();
    const reply=db.handle(author,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:db.flowSnapshot(author).cursor,batchId:newBatchId(),deviceId:newDeviceId(),
      commands:[{cmdId:newCmdId(),ops:[{kind:'folder.put',id,opId:newOpId(),at:stamp,row:{title:'폴더 '+id.slice(-4),sort_key:'A'}}]}]}});
    assert.ok(reply.ok);return id;};
  const run=(owner:string,body:Record<string,unknown>)=>memoryFlow(db,owner,{requestId:randomUUID(),epoch:1,...body},stamp);
  const publish=(draft:FlowDraft)=>{
    const created=run(author,{kind:'draft.create',draft,folderId:folder()}),flowId=created.flowId!;
    const done=run(author,{kind:'flow.publish',flowId,base:created.flows.find(f=>f.id===flowId)!.seq,confirmed:true});
    return {flowId,versionId:done.flows.find(f=>f.id===flowId)!.published!.versionId};
  };
  return {db,run,publish};
}

test('a Flow published with its plan text and page words shows both; one without shows neither (as before)',()=>{
  const {db,publish}=fixture();
  const a=publish({...base,planText:item.text,page}),b=publish(base);
  const withText=db.publishedFlow(a.flowId)!,without=db.publishedFlow(b.flowId)!;
  assert.equal(withText.planText,item.text);
  assert.deepEqual(withText.page,page);
  assert.ok(validPublic(withText)&&validPublic(without));
  assert.deepEqual(Object.keys(without).sort(),['anchor','authorLabel','flowId','number','publishedAt','source','steps','summary','title','versionId'],
    'the old shape exactly: app code from before reads it unchanged');
  const v=db.flowSnapshot(author).versions;
  assert.deepEqual(v.find(x=>x.flow_id===a.flowId)!.ext,{planText:item.text,page},'kept in the version ext');
  assert.deepEqual(v.find(x=>x.flow_id===b.flowId)!.ext,{});
});

test('the import keeps the steps it runs, not the plan text or page words; importing works the same',()=>{
  const {db,run,publish}=fixture();
  const a=publish({...base,planText:item.text,page});
  const flow=db.publishedFlow(a.flowId)!;
  const res=run(taker,{kind:'import.create',flowId:a.flowId,versionId:a.versionId,folderName:'가져온 입학 준비',today,
    choice:{anchor:'2027-03-02',selected:flow.steps.map(s=>s.id),past:{}}});
  assert.ok(res.importId);
  const copy=db.flowSnapshot(taker).imports[0].flow_ref.flow;
  // r2 FIX 1 (12/2): only the plan's 기준 날 line may stay, never the plan text itself.
  assert.ok((copy.planText===undefined||/^기준 날: .+$/.test(copy.planText))&&!('page' in copy));
  assert.deepEqual(copy.steps,flow.steps);
  assert.equal(db.flowSnapshot(taker).tasks.filter(t=>!t.parent_id&&!t.deleted_at).length+db.flowSnapshot(taker).repeats.length,9);
});

test('Codex 11/24 P1: a save that leaves the keys out keeps them (older editor, 새 판); null removes them; a draft is never public',()=>{
  const {db,run}=fixture();
  const folderId=(()=>{const id=newFolderId();db.handle(author,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:0,batchId:newBatchId(),deviceId:newDeviceId(),
    commands:[{cmdId:newCmdId(),ops:[{kind:'folder.put',id,opId:newOpId(),at:stamp,row:{title:'초안 폴더',sort_key:'A'}}]}]}});return id;})();
  const created=run(author,{kind:'draft.create',draft:{...base,planText:item.text},folderId}),flowId=created.flowId!;
  assert.equal(db.publishedFlow(flowId),null);
  assert.equal(created.flows.find(f=>f.id===flowId)!.draft!.planText,item.text);
  const kept=run(author,{kind:'draft.save',flowId,base:created.flows.find(f=>f.id===flowId)!.seq,draft:{...base,summary:'소개만 고침'}});
  assert.equal(kept.flows.find(f=>f.id===flowId)!.draft!.planText,item.text,'kept');
  const removed=run(author,{kind:'draft.save',flowId,base:kept.flows.find(f=>f.id===flowId)!.seq,draft:{...base,planText:null,page:null}});
  assert.equal(removed.flows.find(f=>f.id===flowId)!.draft!.planText,undefined,'removed only when asked');
  // 초안 고치기 / 새 판으로 다시 내기 start from pickDraft, which carries both keys.
  const picked=pickDraft({...base,planText:item.text,page});
  assert.deepEqual([picked.planText,picked.page],[item.text,page]);
  assert.deepEqual(Object.keys(pickDraft(base)).sort(),['anchor','authorLabel','source','steps','summary','title']);
});

test('Codex int-e r3 P2: a 새 판 whose step moved goes without the plan text, so the public page and 넣기 date from the steps it lists',()=>{
  const {db,run}=fixture();
  const {editDraftStep,chooseStepUnit,savedDraft,authorCommand}=req('../../../../components/flow/task-unit/flows/Author') as typeof import('../../../../components/flow/task-unit/flows/Author');
  const folderId=newFolderId();
  assert.ok(db.handle(author,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:1,cursor:db.flowSnapshot(author).cursor,batchId:newBatchId(),deviceId:newDeviceId(),
    commands:[{cmdId:newCmdId(),ops:[{kind:'folder.put',id:folderId,opId:newOpId(),at:stamp,row:{title:'입학 준비',sort_key:'A'}}]}]}}).ok);
  const created=run(author,{kind:'draft.create',draft:{...base,planText:item.text,page},folderId}),flowId=created.flowId!;
  const owned=run(author,{kind:'flow.publish',flowId,base:created.flows.find(f=>f.id===flowId)!.seq,confirmed:true}).flows.find(f=>f.id===flowId)!;
  assert.equal(db.publishedFlow(flowId)!.planText,item.text);
  // 새 판으로 다시 내기 opens pickDraft(published). Words around the steps, or a step moved and moved back, keep the text.
  const opened=pickDraft(owned.published!),s1=opened.steps[0];
  assert.equal(savedDraft(opened,{...opened,summary:'소개만 고침',authorLabel:'다른 이름'}).planText,item.text);
  const moved=editDraftStep(editDraftStep(opened,s1.id,chooseStepUnit(s1,'day')),s1.id,{when:{unit:'day',offset:-88}});
  assert.equal(savedDraft(opened,editDraftStep(moved,s1.id,{when:s1.when})).planText,item.text,'moved back: the same steps');
  const reordered={...opened,steps:[Object.fromEntries(Object.entries(s1).reverse()) as typeof s1,...opened.steps.slice(1)]};
  assert.equal(savedDraft(opened,reordered).planText,item.text,'key order is not a change');
  // The first step moved to 88일 전: the text (3개월 전) would date it otherwise, so this version goes without it.
  const sent=authorCommand(folderId,savedDraft(opened,moved),owned);
  assert.equal(sent.kind,'draft.create');
  if(sent.kind!=='draft.create')return;
  assert.deepEqual([sent.draft.planText,sent.draft.page],[null,null]);
  assert.ok(validDraft(sent.draft));
  const drafted=run(author,sent);
  assert.equal(drafted.flows.find(f=>f.id===flowId)!.draft!.planText,undefined,'the publish confirmation shows no plan text');
  run(author,{kind:'flow.publish',flowId,base:drafted.flows.find(f=>f.id===flowId)!.seq,confirmed:true});
  const second=db.publishedFlow(flowId)!;
  assert.equal(second.number,2);
  assert.ok(!('planText' in second)&&!('page' in second),'the public page lists the steps (PublicFlowPage without planText)');
  assert.deepEqual(second.steps[0].when,{unit:'day',offset:-88});
  // 입학식 2027-03-02: the moved task lands 88 days before (Codex saw 12/2, the old text's day).
  assert.ok(run(taker,{kind:'import.create',flowId,versionId:second.versionId,folderName:'가져온 입학 준비',today,
    choice:{anchor:'2027-03-02',selected:second.steps.map(s=>s.id),past:{}}}).importId);
  assert.equal(db.flowSnapshot(taker).tasks.find(t=>!t.deleted_at&&!t.parent_id&&t.title===s1.title)!.do_date,'2026-12-04');
  // The editor saves through savedDraft (초안 고치기 and 새 판 both) and says so once a step changed.
  const editor=readFileSync(join(__dirname,'../../../../components/flow/task-unit/flows/Author.tsx'),'utf8');
  assert.match(editor,/send\(authorCommand\(folderId,savedDraft\(opened,draft\),original\)\)/);
  assert.match(editor,/\{dropsPlan&&<p data-flow-plan-dropped=""/);
});

test('wire: plan text and page words are checked like every other field',()=>{
  assert.ok(validDraft({...base,planText:item.text,page}));
  assert.ok(validDraft(base),'both stay optional');
  assert.ok(validDraft({...base,planText:null,page:null}),'null: remove on a save');
  // Codex 11/24 P2: one unit, characters (code points), as the projection's char_length: 20,000 Hangul or emoji pass.
  assert.ok(validDraft({...base,planText:'가'.repeat(20000)}));
  assert.ok(validDraft({...base,planText:'😀'.repeat(20000)}),'40,000 UTF-16 units, 20,000 characters');
  // 총괄 11/24: the one limit is 20,000 code points (Array.from length), not UTF-16 units or bytes.
  assert.ok(validDraft({...base,planText:'가'.repeat(19999)+'😀'}),'20,000 code points, 20,001 UTF-16 units');
  assert.equal(validDraft({...base,planText:'가'.repeat(20000)+'😀'}),false,'20,001 code points');
  for(const bad of [{planText:''},{planText:'   '},{planText:'x'.repeat(20001)},{planText:'가'.repeat(20001)},{planText:'😀'.repeat(20001)},{planText:'a\u0000b'},{page:{...page,extra:1}},{page:{...page,cover:{kind:'tank',label:'x'}}},
    {page:{...page,checkedOn:'11/23'}},{page:{...page,check:'두 줄\n확인'}},{page:{...page,warn:'w'.repeat(1001)}},{page:{...page,cover:{kind:'bag'}}},{secret:'x'}])
    assert.equal(validDraft({...base,...bad}),false,JSON.stringify(bad).slice(0,60));
  assert.ok(validPage({...page,cover:null,checkedOn:null,check:''}));
});

test('page words for a published Flow: summary, who wrote it, check, sources, picture',()=>{
  const info=flowInfo({flowId:'flow-x',summary:'한 줄',authorLabel:'FlowMe',source:{kind:'mine',label:'',url:''},page});
  assert.deepEqual([info.line,info.trust,info.check,info.cover,info.source.checked,info.tried],['한 줄','FlowMe가 정리','학교별 확인 필요',page.cover,'확인 날짜 2026-11-23',0]);
  const mine=flowInfo({flowId:'flow-y',summary:'',authorLabel:'은비',source:{kind:'mine',label:'',url:''}});
  assert.deepEqual([mine.trust,mine.check,mine.cover,mine.source.where],['은비 정리','',null,'만든 사람이 정리한 Flow예요.']);
  // Codex 11/24 P2: 공식 자료 cited by someone else is not 'FlowMe가 정리'; the cited source and its link reach 출처와 주의.
  const cites=flowInfo({flowId:'flow-z',summary:'',authorLabel:'은비',source:{kind:'official',label:'교육청 안내',url:'https://example.invalid/notice'}});
  assert.deepEqual([cites.trust,cites.source.cited],['은비 정리',{label:'공식 자료 · 교육청 안내',url:'https://example.invalid/notice'}]);
  assert.equal(flowInfo({flowId:'flow-w',summary:'',authorLabel:'',source:{kind:'official',label:'x',url:'javascript:alert(1)'}}).source.cited?.url,null,'only http(s) links');
  assert.equal(flowInfo({flowId:'flow-v',summary:'',authorLabel:'',source:{kind:'mine',label:'',url:''}}).trust,'작성자 표시 안 함');
});

test('Codex 11/24 P3: reading is lenient: a bad plan text or page word costs that value, not the Flow',()=>{
  const flow={...base,flowId:'flow-11111111-1111-4111-8111-111111111111',versionId:'fver-11111111-1111-4111-8111-111111111111',number:1,publishedAt:'2026-11-24T00:00:00.000Z'};
  const read=lenientPublic({...flow,planText:'   ',page:{check:'두 줄\n확인',warn:7,where:'w',left:'',checkedOn:'2026-13-45',cover:{kind:'tank',label:'x'},extra:1}})!;
  assert.ok(read,'the Flow still reads');
  assert.equal(read.planText,undefined);
  assert.deepEqual(read.page,{check:'두 줄',warn:'',where:'w',left:'',checkedOn:null,cover:null});
  assert.deepEqual(lenientPublic({...flow,planText:item.text,page})!.page,page,'good values pass unchanged');
  assert.equal(lenientPublic({...flow,steps:'x'}),null,'the old fields are as strict as before');
});

test('Codex 11/24 P1: the publish confirmation shows the plan text and page words that will be published',()=>{
  const src=readFileSync(join(__dirname,'../../../../components/flow/task-unit/flows/FlowManager.tsx'),'utf8');
  assert.ok(src.includes(`{data.planText&&<><dt>Flow 글</dt><dd data-flow-publish-plan="" style={{whiteSpace:'pre-wrap'}}>{data.planText}</dd></>}`));
  assert.ok(src.includes('data-flow-publish-page=""'));
});

// --- SQL files (static) --------------------------------------------------------------------------------------------
const root=join(__dirname,'../../../..'),name='20261124100000_flowme_tu_flow_plan_text_v1';
const read=(p:string)=>readFileSync(join(root,p),'utf8').replace(/\r\n/g,'\n');
const migration=read('supabase/migrations/'+name+'.sql'),rollback=read('supabase/rollback/'+name+'.sql'),dryrun=read('supabase/dryrun/'+name+'.dryrun.sql');
const code=(sql:string)=>sql.split('\n').filter(l=>!/^\s*--/.test(l)).join('\n');

test('SQL: the migration replaces the projection only; no table, column, index, policy or grant changes',()=>{
  const statements=code(migration);
  assert.equal((statements.match(/create or replace function/g)??[]).length,1);
  assert.match(statements,/create or replace function flowme_private\.tu_flow_project_v1\(source_flow text,source_version text\)\nreturns jsonb language sql stable security invoker set search_path=''/);
  for(const word of [/\bgrant\b/i,/\balter\b/i,/create table/i,/create index/i,/\bpolicy\b/i,/\bdrop\b/i,/\binsert\b/i,/\bupdate\b/i,/\bdelete\b/i,/security definer/i])
    assert.doesNotMatch(statements,word,String(word));
  assert.match(statements,/revoke all on function flowme_private\.tu_flow_project_v1\(text,text\) from public,anon,authenticated,service_role;/);
});

test('SQL: the projection names the old keys, then planText and page{check,warn,where,left,checkedOn,cover{kind,label}} only',()=>{
  const body=code(migration);
  // A key is a quoted word followed by its value (case, v.ext, jsonb_build_object, left); a listed picture name is followed
  // by another quote or the list's end.
  const additions=body.slice(body.indexOf('|| case'),body.indexOf('\n from flowme_private'));
  const keys=[...new Set([...additions.matchAll(/'([A-Za-z]+)',(?=[a-z])/g)].map(m=>m[1]))].sort();
  assert.deepEqual(keys,['check','checkedOn','cover','kind','label','left','page','planText','warn','where']);
  assert.match(body,/ext#>>'\{page,cover,kind\}' in \('bag','walk','car','box'\)/);
  // ext is read only through the two named keys.
  const extReads=[...body.matchAll(/v\.ext(->>?|#>>?)'([^']+)'/g)].map(m=>m[2]);
  assert.ok(extReads.every(p=>p==='planText'||p==='page'||p.startsWith('{page,')),extReads.join(' '));
  // The old projection is kept verbatim in front of the two additions, and the same rows are read (same from/where).
  const lines=read('supabase/migrations/20261119160300_flowme_tu_flows_v1.sql').split('\n');
  assert.ok(migration.includes(lines.slice(42,54).join('\n')+'\n  -- 20261124100000: the plan text'));
  assert.ok(migration.includes(lines.slice(54,58).join('\n')));
});

test('SQL: the dry run runs the migration body; the rollback restores the deployed body and the same privileges',()=>{
  const body=migration.slice(migration.indexOf('create or replace function'),migration.indexOf('commit;')).trimEnd();
  assert.ok(dryrun.includes(body));
  assert.match(dryrun,/raise exception 'DRYRUN_OK/);
  assert.match(dryrun,/rollback;\s*$/);
  assert.doesNotMatch(code(dryrun),/\bcommit;/);
  const deployed=read('supabase/migrations/20261119160300_flowme_tu_flows_v1.sql').split('\n').slice(39,59).join('\n').replace(/^create function/,'create or replace function');
  assert.ok(rollback.includes(deployed),'deployed body and its revoke, verbatim');
  assert.doesNotMatch(code(rollback),/planText|\bgrant\b|\bdrop\b/);
});

test('Codex 합친 후보 r2 FIX 1: the import keeps only the plan\'s 기준 날 line, so 밀린 일 still knows a birthday anchor',()=>{
  const {db,run,publish}=fixture();
  const a=publish({...base,planText:'영유아 예방접종\n기준 날: 아기 생일\n\n'+'긴 설명 '.repeat(500)});
  const flow=db.publishedFlow(a.flowId)!;
  run(taker,{kind:'import.create',flowId:a.flowId,versionId:a.versionId,folderName:'아기 접종',today,choice:{anchor:'2026-12-07',selected:flow.steps.map(s=>s.id),past:{}}});
  const copy=db.flowSnapshot(taker).imports[0].flow_ref.flow;
  assert.equal(copy.planText,'기준 날: 아기 생일');
  assert.ok(!('page' in copy));
  assert.ok(validPublic(copy),'the copy is still a valid public Flow');
});

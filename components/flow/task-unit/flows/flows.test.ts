import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {decide} from '../../../../lib/flow/task-unit/model/conflict';
import {newFolderId,newTaskId} from '../../../../lib/flow/task-unit/model/ids';
import {validDraft} from '../../../../lib/flow/task-unit/server/flow-wire';
import {publicFlowPath,FlowContext,type FlowAccess} from './FlowContext';
import {projectRepeats} from '../../../../lib/flow/task-unit/repeat/projection';
import type {TuRepeat} from '../../../../lib/flow/task-unit/model/types';
import {FlowReading} from '../flow-public/FlowReading';
import {folderDraft} from '../../../../lib/flow/task-unit/flow/tasks';
import type {FlowImport,FlowState} from '../../../../lib/flow/task-unit/flow/api';
import type {TuStore} from '../../../../lib/flow/task-unit/model/store-port';
import {anchorPreview,importLines,originalWhen,pausedFolders,pushPreview,upcomingFlows,visibleTasks} from './run-model';

const today='2026-11-19',folderId=newFolderId(),importId='import-fixture';
const folder={...decide(null,{kind:'folder.put',id:folderId,opId:'f',at:0,row:{title:'우리집 연습',sort_key:'a'}},'device',0,null).folder!,
  source:{import_id:importId,flow_id:'flow-synthetic'}};
function make(i:number,day:string){
  return {...decide(null,{kind:'task.put',id:newTaskId(),opId:'t',at:1,row:{title:'연습 '+i,sort_key:String.fromCharCode(65+i),do_unit:'day',do_date:day}},'device',1,null).row!,
    folder_id:folderId,memo:'개인 내용',origin:{import_id:importId,step_id:'step-'+i,offset:0}};
}
const tasks=[make(1,'2026-11-17'),make(2,'2026-11-20'),make(3,'2026-11-25'),make(4,'2026-11-26')];
function entry():FlowImport{
  const draft=folderDraft({tasks,folders:[folder],dayRecords:[]},folderId,'last');
  const flow={...draft,flowId:'flow-synthetic',versionId:'version-synthetic',number:1,publishedAt:'2026-01-02T00:00:00Z'};
  return {id:importId,folderId,flowId:flow.flowId,versionId:flow.versionId,anchor:'2026-11-26',pausedAt:null,pushChoice:null,undone:false,canRepeat:true,seq:12,flow,
    items:tasks.map((t,i)=>({id:t.id,kind:'task',stepId:flow.steps[i].id,createdSeq:t.seq}))};
}
test('L01/L02: one upcoming line, inclusive three-day boundary, hidden with present work or pause',()=>{
  const next=(rows:typeof tasks)=>upcomingFlows([folder],rows,[],[],today,new Set());
  assert.equal(next([make(1,'2026-11-23')]).length,0);
  assert.deepEqual(next([make(1,'2026-11-22')]).map(v=>v.day),['2026-11-22']);
  assert.deepEqual(next([make(1,'2026-11-21'),make(2,'2026-11-20')]).map(v=>v.day),['2026-11-20']);
  assert.equal(next([make(1,today),make(2,'2026-11-20')]).length,0);
  assert.equal(upcomingFlows([folder],tasks,[],[],today,new Set([folder.id])).length,0);
  assert.equal(originalWhen({unit:'week',offset:-8}),'8주 전');
});
test('L03/L06: re-anchor preserves manual and completed steps; resume includes manual. Folder membership and source remain unchanged',()=>{
  const item=entry(),rows=tasks.map((t,i)=>({...t,moved_by_hand:i===1,status:i===2?'done' as const:'open' as const}));
  const lines=importLines(item,rows,[]),before=JSON.stringify(rows);
  const preview=anchorPreview(lines,'2026-11-20',today,false,item.flow);
  assert.deepEqual(preview.map(l=>l.id),[rows[0].id,rows[3].id]);
  assert.equal(preview[0].next,today);assert.equal(preview[0].clamped,true);
  assert.deepEqual(anchorPreview(lines,'2026-11-20',today,true,item.flow).map(l=>l.id),[rows[0].id,rows[1].id,rows[3].id]);
  assert.equal(JSON.stringify(rows),before);
  const paused=pausedFolders([{...folder,ext:{flow_paused_at:'time'}}],[]);
  assert.deepEqual(visibleTasks(rows,paused).map(t=>t.id),[rows[2].id]);
  assert.strictEqual(visibleTasks(rows,new Set()),rows);
});
test('re-anchor and resume previews keep the week and month active through the last day of each period',()=>{
  const item=entry();
  item.flow.steps[0].when={unit:'week',offset:0};
  item.flow.steps[1].when={unit:'month',offset:0};
  const lines=importLines(item,tasks,[]).slice(0,2);
  for(const resume of [false,true]){
    const dates=(day:string)=>anchorPreview(lines,'2026-11-19',day,resume,item.flow).map(l=>[l.next,l.clamped]);
    assert.deepEqual(dates('2026-11-22'),[['2026-11-16',false],['2026-11-01',false]]);
    assert.deepEqual(dates('2026-11-30'),[['2026-11-30',true],['2026-11-01',false]]);
    assert.deepEqual(dates('2026-12-01'),[['2026-12-01',true],['2026-12-01',true]]);
  }
});
test('L04/L05: no collision skips prompt; a colliding move counts following open steps and caps only last-day flows',()=>{
  const item=entry(),lines=importLines(item,tasks,[]);
  assert.equal(pushPreview(item,lines,tasks[0].id,'2026-11-18'),null);
  const shift=pushPreview(item,lines,tasks[0].id,'2026-11-23')!;
  assert.equal(shift.delta,6);assert.equal(shift.shifted.length,3);
  assert.deepEqual(shift.shifted.filter(l=>l.clamped).map(l=>l.next),['2026-11-26','2026-11-26']);
  assert.equal(pushPreview({...item,flow:{...item.flow,anchor:'first'}},lines,tasks[0].id,'2026-11-23')!.shifted.some(l=>l.clamped),false);
  assert.equal(pushPreview(item,lines,newTaskId(),'2026-11-23'),null);
});
Object.assign(globalThis,{React});
const req=createRequire(__filename);req.extensions['.css']=m=>{m.exports={};};
const {FlowManager,pickDraft}=req('./FlowManager') as typeof import('./FlowManager');
const {DateSheet}=req('../line/DateSheet') as typeof import('../line/DateSheet');
const {signableDraft,editDraftStep,chooseStepUnit,chooseStepRepeat,authorCommand}=req('./Author') as typeof import('./Author');
test('folder publication and second edition take the public allowlist; private memo, dates and row id never appear in the publish view',()=>{
  const store={getTasks:()=>tasks,getFolders:()=>[folder],getRepeats:()=>[],getSettings:()=>({displayName:'연습 이름'})} as unknown as TuStore;
  const draft=signableDraft(store,folder.id,'last'),item=entry();
  const json=JSON.stringify(draft);for(const token of ['개인 내용',tasks[0].id,today,'2026-11-17','percent','done_on',folderId])assert(!json.includes(token));
  const state:FlowState={epoch:1,cursor:1,flows:[{id:'mine',folderId,seq:2,archived:false,published:null,draft:{...draft,number:1,versionId:'v'}}],imports:[item],dayCounts:{},folderNames:[]};
  function html(screen:Parameters<typeof FlowManager>[0]['screen']){return renderToStaticMarkup(React.createElement(FlowManager,{screen,store,state,today,
    owner:'synthetic',base:'/alpha/f',call:async()=>({ok:true as const,value:state}),busy:false,send:async()=>null,say:()=>{},close:()=>{},show:()=>{}}));}
  assert.match(html({kind:'owned',id:'mine'}),/초안 고치기/);
  for(const base of ['/f','/alpha/f'] as const)assert.equal(publicFlowPath(base,'flow-a'),base+'/flow-a');
  const published=html({kind:'publish',id:'mine'});
  assert.match(published,/확인하고 공개하기/);assert.equal(draft.authorLabel,'');assert(!published.includes('연습 이름'));assert(!published.includes('개인 내용'));
  assert.match(html({kind:'run',folderId}),/가져온 판 보기/);assert.match(html({kind:'anchor',folderId}),/손으로 옮긴/);
  item.canRepeat=false;
  assert(!html({kind:'run',folderId}).includes('한 번 더 하기'));
  const copy=html({kind:'copy',folderId});assert(copy.includes(item.flow.steps[0].title));assert(!copy.includes('?version='));
  // 첫 판 3: no '따라 하는 사람 수' entry while FLOW_FOLLOW_COUNT is off (and no notes call is given).
  assert(!html({kind:'run',folderId}).includes('data-follow-count-toggle'));
  // r5 rule 4: no 가져오기 되돌리기 entry on the run screen.
  assert(!html({kind:'run',folderId}).includes('가져오기 되돌리기'));
});
test('the publish confirm shows every field that goes public, the source as published (Codex P2-2)',()=>{
  const {cleanSource}=req('../../../../lib/flow/task-unit/flow/source') as typeof import('../../../../lib/flow/task-unit/flow/source');
  const base=entry().flow,store={getTasks:()=>tasks,getFolders:()=>[folder],getRepeats:()=>[],getSettings:()=>({})} as unknown as TuStore;
  const step={...base.steps[0],title:'견적 받기',description:'세 곳에 묻기',completion:'견적서 3장',caution:'계약금 주의',sourceUrl:'https://example.org/step',
    time:'09:30',dueOffset:-2,subchecks:[{id:'c1',title:'사진 찍어 두기'},{id:'c2',title:'날짜 맞추기'}]};
  const render=(source:typeof base.source)=>{
    const draft={...pickDraft(base),title:'우리집 연습',summary:'소개 한 줄',authorLabel:'만든 사람',source,steps:[step]};
    const state:FlowState={epoch:1,cursor:1,flows:[{id:'mine',folderId,seq:2,archived:false,published:null,draft:{...draft,number:1,versionId:'v'}}],imports:[],dayCounts:{},folderNames:[]};
    return renderToStaticMarkup(React.createElement(FlowManager,{screen:{kind:'publish',id:'mine'},store,state,today,owner:'synthetic',base:'/f',
      call:async()=>({ok:true as const,value:state}),busy:false,send:async()=>null,say:()=>{},close:()=>{},show:()=>{}}));
  };
  const page=render({kind:'official',label:'',url:'https://source.example/a'});
  for(const value of ['우리집 연습','소개 한 줄','만든 사람','공식 자료','https://source.example/a','마지막 날',step.title,step.description,step.completion,
    step.caution,step.sourceUrl,'09:30','사진 찍어 두기','날짜 맞추기'])assert(page.includes(value),value);
  const mine=render({kind:'mine',label:'예전 출처',url:'https://left.example/over'});
  assert(mine.includes('내가 만든 글'));assert(!mine.includes('left.example'));assert(!mine.includes('예전 출처'));
  // Switching the kind in the editor drops what "mine" would hide; other kinds keep both values.
  assert.deepEqual(cleanSource({kind:'mine',label:'x',url:'https://x.example'}),{kind:'mine',label:'',url:''});
  assert.deepEqual(cleanSource({kind:'permission',label:'x',url:'https://x.example'}),{kind:'permission',label:'x',url:'https://x.example'});
  const editor=readFileSync(join(__dirname,'Author.tsx'),'utf8');
  assert.match(editor,/set\(\{source:cleanSource\(\{\.\.\.draft\.source,kind:e\.target\.value/);
});
test('first draft and fresh edition preserve every public editorial field, and the editor exposes the saved value',()=>{
  const item=entry(),step={...item.flow.steps[0],completion:'연습 완료 기준',caution:'연습 주의',sourceUrl:'https://example.org/stage',dueOffset:-7};
  const published={...item.flow,steps:[step]},copy=pickDraft(published);
  const draft=editDraftStep(copy,step.id,{completion:step.completion,caution:step.caution,sourceUrl:step.sourceUrl,dueOffset:step.dueOffset});
  assert.deepEqual(draft.steps,[step]);assert(!Object.hasOwn(draft,'publishedAt'));assert(!Object.hasOwn(draft,'versionId'));
  const {DraftEditor}=req('./Author') as typeof import('./Author');
  for(const owned of [undefined,{id:'owned',folderId,seq:5,archived:false,published,draft:null}]){
    const write=authorCommand(folderId,draft,owned);assert(write.kind==='draft.create');assert.equal(write.flowId,owned?.id);assert.deepEqual(write.draft.steps,[step]);assert(validDraft(write.draft));
    const cleared=editDraftStep(draft,step.id,chooseStepUnit({...step,time:'07:45'},'none'));assert.equal(cleared.steps[0].time,null);assert.equal(cleared.steps[0].when.offset,0);assert(validDraft(cleared));const recurring={...cleared.steps[0],...chooseStepRepeat(cleared.steps[0],'daily')};assert.deepEqual(recurring.when,{unit:'day',offset:0});assert.equal(chooseStepUnit(recurring,'none').repeat,null);
    const html=renderToStaticMarkup(React.createElement(DraftEditor,{initial:draft,owned,folderId,busy:false,send:async()=>null,after:()=>{}}));
    for(const value of [step.completion,step.caution,step.sourceUrl,'value="-7"','끝내는 기준','마감일'])assert(html.includes(value));
  }
});
test('the step editor shows an interval as selected and preserves it until a regular frequency is chosen',()=>{
  const {DraftEditor,savedDraft}=req('./Author') as typeof import('./Author');
  const base=pickDraft(entry().flow);
  const render=(initial:typeof base)=>renderToStaticMarkup(React.createElement(DraftEditor,{initial,folderId,busy:false,send:async()=>null,after:()=>{}}));
  const cases:[TuRepeat['rule'],string][]=[
    [{freq:'weekly',interval:2,weekdays:[2]},'2주마다'],
    [{freq:'monthly',interval:6,month_day:17,from:'plan'},'6개월마다'],
  ];
  for(const [rule,label] of cases){
    const repeat={rule,count:3,untilOffset:null};
    const step={...base.steps[0],repeat},draft={...base,steps:[step]};
    const html=render(draft);
    assert.ok(html.includes('<option value="interval" selected="">'+label+'</option>'));
    assert.doesNotMatch(html,/type="checkbox"|반복일<input/);
    const owned={id:'flow-owned',seq:2,draft:{...draft,number:1,versionId:'version-owned'}};
    const command=authorCommand(folderId,savedDraft(draft,draft),owned);
    assert.ok(command.kind==='draft.save');
    assert.deepEqual(command.draft.steps[0].repeat,repeat);
    const regular=editDraftStep(draft,step.id,chooseStepRepeat(step,rule.freq));
    const changed=render(regular);
    assert.ok(!changed.includes('value="interval"'));
    assert.ok(changed.includes('<option value="'+rule.freq+'" selected="">'));
    assert.match(changed,rule.freq==='weekly'?/type="checkbox"/:/반복일<input/);
  }
});
test('a day with only an imported repeated step has one Flow folder heading and the occurrence inside that group',()=>{
  const item=entry(),step=item.flow.steps[1],id='repeat-fixture';
  const rule:TuRepeat={id,title:'매일 연습',memo:null,folder_id:folderId,time:null,checklist:[],rule:{freq:'daily'},start_date:today,ends:{kind:'none'},notify_off:false,
    seq:1,created_at:'',updated_at:'',deleted_at:null,origin:{import_id:importId,step_id:step.id},groups:{},ext:{},delete_batch:null,stopped_on:null,prev_repeat_id:null};
  item.items=[{id,kind:'repeat',stepId:step.id,createdSeq:1}];
  const store={deviceId:'device-synthetic',readOnly:true,getTask:()=>undefined,getFolders:()=>[folder],getDayRecords:()=>[],getRepeats:()=>[rule],getOccurrences:()=>[],subscribe:()=>()=>{}} as unknown as TuStore;
  const {DayBlock}=req('../today/DayBlock') as typeof import('../today/DayBlock');
  const children=React.createElement(DayBlock,{store,today,block:{unit:'day',date:today,unfiled:[],folders:[]},showBlank:false,flowHead:true,flowFolders:[folder],
    flowRepeats:projectRepeats([rule],[],today,today,today),menu:()=>{},menuBlock:null,childOf:null,memoId:null,onMemoClose:()=>{},editing:()=>{},heldIds:new Set<string>(),conflicts:new Map(),showHeld:()=>{},choose:()=>{},moveGroup:()=>{}});
  const html=renderToStaticMarkup(React.createElement(FlowContext.Provider,{value:{base:'/alpha/f',state:null,imports:[item],limit:()=>null,move:()=>false,setFoldersVisible:()=>{},openRun:()=>{},openLibrary:()=>{},startDraft:()=>{},putPlan:async()=>{throw Error('unused');}} satisfies FlowAccess},children));
  const text=html.replace(/<[^>]+>/g,'');
  assert.match(text,/우리집 연습 · 4개 중 2번째/);assert.equal((html.match(/data-tu-folder="/g)??[]).length,1);assert.match(html,/data-tu-repeat="repeat-fixture"/);
});
test('date chooser disables every quick date past the cutoff and links to changing the anchor',()=>{
  const html=renderToStaticMarkup(React.createElement(DateSheet,{value:'2000-01-01',maxDay:'2000-01-01',onAnchor:()=>{}}));
  assert.match(html,/1월 2일부터는 기준일 뒤라/);assert.match(html,/기준일 바꾸기/);
  assert.ok((html.match(/disabled=""/g)??[]).length>=9);
});

test('초안 만들기 carries the plan text 계획 만들기 put in on this device, only while the folder still holds it; the publish view shows it (총괄 11/24)',async()=>{
  const {draftWithPlan}=req('./Author') as typeof import('./Author');
  const {planSourceBox}=await import('../../../../lib/flow/task-unit/authoring/plan-source');
  const m=new Map<string,string>(),storage={getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v);}};
  const store={deviceId:'dev-a',getTasks:()=>tasks,getFolders:()=>[folder],getRepeats:()=>[],getSettings:()=>({displayName:'연습 이름'})} as unknown as TuStore;
  const plain=signableDraft(store,folder.id,'last');
  assert.deepEqual(await draftWithPlan(store,folder.id,'last',storage),plain,'no record on this device: as before');
  const text='우리집 연습\n기준 날: 이사 날\n\n  '+plain.steps.map(s=>s.title).join('\n  ');
  assert.ok(planSourceBox(storage,'dev-a').keep({v:1,folderId:folder.id,text,anchorDate:'2026-12-01',on:[],picks:{},from:null,cat:null,left:'',titles:plain.steps.map(s=>s.title),at:1}));
  const carried=await draftWithPlan(store,folder.id,'last',storage);
  assert.equal(carried.planText,text);
  assert.ok(validDraft(carried),'the wire takes it');
  const state:FlowState={epoch:1,cursor:1,flows:[{id:'mine',folderId,seq:2,archived:false,published:null,draft:{...carried,number:1,versionId:'v'}}],imports:[],dayCounts:{},folderNames:[]};
  const view=renderToStaticMarkup(React.createElement(FlowManager,{screen:{kind:'publish',id:'mine'},store,state,today,owner:'synthetic',base:'/alpha/f',
    call:async()=>({ok:true as const,value:state}),busy:false,send:async()=>null,say:()=>{},close:()=>{},show:()=>{}}));
  assert.match(view,/<dt>Flow 글<\/dt><dd data-flow-publish-plan=""/);
  assert.ok(view.includes('기준 날: 이사 날'),'the plan text as it will be published');
  // The folder changed since (other titles): the draft goes as before, without the text.
  assert.ok(planSourceBox(storage,'dev-a').keep({v:1,folderId:folder.id,text,anchorDate:'2026-12-01',on:[],picks:{},from:null,cat:null,left:'',titles:['다른 할 일'],at:2}));
  assert.equal((await draftWithPlan(store,folder.id,'last',storage)).planText,undefined);
});

test('D1 public reading, re-anchor and resume keep the source order even with omitted or manually moved steps', () => {
  const item = entry();
  item.flow.anchor = 'first';
  for (const step of item.flow.steps) step.when = { unit: 'none', offset: 0 };
  const anchor = '2026-12-30';
  const lines = importLines(item, tasks.map((t, i) => ({ ...t, moved_by_hand: i === 2 })), []).filter(l => l.order !== 1);
  assert.deepEqual(anchorPreview(lines, anchor, today, false, item.flow).map(l => l.next), [anchor, '2027-01-02']);
  assert.deepEqual(anchorPreview(lines, anchor, today, true, item.flow).map(l => l.next), [anchor, '2027-01-01', '2027-01-02']);
  const html = renderToStaticMarkup(React.createElement(FlowReading, { flow: item.flow, anchor, today }));
  assert.doesNotMatch(html, /날짜 없음/);
  assert.match(html, /2027년 1월 2일/);
});

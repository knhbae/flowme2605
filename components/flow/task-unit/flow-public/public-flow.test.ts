import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {addDays} from '../../../../lib/flow/task-unit/compute/dates';
import {publicCalendarSource,resolveFlowSelection} from '../../../../lib/flow/task-unit/flow/projection';
import {buildPublicCalendar} from '../../../../lib/flow/task-unit/export/calendar';
import type {FlowPublic,FlowStep,TakeChoice} from '../../../../lib/flow/task-unit/flow/types';
import type {FlowState} from '../../../../lib/flow/task-unit/flow/api';
import {allowsPublicFixture,anonymousRequest,publicRoute} from './route';
import {canonicalPublic} from './canonical';
import {choiceKey,duration,freshChoice,nextFolderName,normalizeChoice,recoverChoice,safeSource,saveChoice,suggestedAnchor} from './choices';
import {durableRequest,importErrorText,importReceipt,placement} from './ImportFolder';
import {PastSteps} from './PastSteps';
import {prepareImportWorkspace,watchFlowUser} from './Access';
import {TuMemoryBackend} from '../../../../lib/flow/task-unit/server/memory-backend';
import {ALPHA_AUTH_STORAGE_KEY} from '../../../../lib/flow/integrated-poc/alpha-auth/config';

Object.assign(globalThis,{React});
const req=createRequire(__filename);req.extensions['.css']=module=>{module.exports={};};
const {PublicFlowPage,FlowReading,OutputPreview}=req('./PublicFlowPage') as typeof import('./PublicFlowPage');
const render=(c:React.ElementType,props:object)=>renderToStaticMarkup(React.createElement(c,props));
const flowId='flow-00000000-0000-4000-8000-000000000011',versionId='fver-00000000-0000-4000-8000-000000000022';
const today='2026-12-30';
test('a cancelled public import is read-only and confirmation uses the epoch returned by start', async()=>{
  const repo=new TuMemoryBackend(), log:string[]=[];
  const send=async(request:{kind:'open'|'start'})=>{
    log.push(request.kind);
    const reply=repo.handle('new',request);
    return reply.ok && request.kind==='start'?{ok:true,value:{...reply.value,epoch:791}}:reply;
  };
  await prepareImportWorkspace(send,'list');
  assert.deepEqual(log,['open']);
  assert.deepEqual(repo.handle('new',{kind:'open'}),repo.handle('other',{kind:'open'}));
  assert.equal(await prepareImportWorkspace(send,'import.create'),791);
  assert.deepEqual(log,['open','open','start']);
});

test('another tab opening the workspace between preview and confirm prevents a second start', async()=>{
  const repo=new TuMemoryBackend();
  const read=async(request:{kind:'open'|'start'})=>{
    assert.equal(request.kind,'open');
    return repo.handle('other-tab',request);
  };
  assert.equal(await prepareImportWorkspace(read,'list'),null);
  repo.handle('other-tab',{kind:'start'});
  const before=repo.handle('other-tab',{kind:'open'});
  assert.equal(await prepareImportWorkspace(read,'import.create'),1);
  assert.deepEqual(repo.handle('other-tab',{kind:'open'}),before);
});

test('public import starts only the signed-in new workspace, once across retries',async()=>{
  const repo=new TuMemoryBackend(), log:string[]=[];
  const prepare=(owner:string)=>prepareImportWorkspace(request=>{
    log.push(request.kind);
    return Promise.resolve(repo.handle(owner,request));
  },'import.create');
  const other=repo.handle('other',{kind:'open'});
  await prepare('new');
  await prepare('new');
  assert.deepEqual(log,['open','start','open']);
  assert.deepEqual(repo.handle('other',{kind:'open'}),other);
  repo.noteLegacy('legacy');
  await assert.rejects(prepare('legacy'),/not-enabled/);
  assert.deepEqual(repo.handle('legacy',{kind:'open'}),other);
  await assert.rejects(prepareImportWorkspace(async()=>({ok:false,reason:'unauthenticated'}),'import.create'),/unauthenticated/);
  await assert.rejects(prepareImportWorkspace(async()=>({ok:true,value:{}}),'import.create'),/invalid/);
});
function step(id:string,title:string,unit:FlowStep['when']['unit'],offset:number):FlowStep{
  return {id,title,when:{unit,offset},sourceUrl:'https://example.invalid/guide',description:'작성자의 설명',completion:'준비가 끝남',
    caution:'원문 주의',subchecks:[],time:null,repeat:null,dueOffset:null};
}
const flow:FlowPublic={flowId,versionId,number:2,publishedAt:'2026-12-01T00:00:00Z',title:'이사 준비',summary:'처음부터 입주까지',authorLabel:'합성 작성자',
  anchor:'last',source:{kind:'official',label:'합성 기관 원문',url:'https://example.invalid/original'},steps:[
    step('early','준비 시작','day',-14),step('week-a','서류 확인','week',0),step('week-b','인사하기','week',0),
    {...step('month','달 정리','month',1),dueOffset:3},step('nodate','마음 적기','none',0),step('last','입주','day',8)]};
const choice={...freshChoice(flow),anchor:'2027-01-03'};
const memory=()=>{const slots=new Map<string,string>();return {getItem:(k:string)=>slots.get(k)??null,setItem:(k:string,v:string)=>{slots.set(k,v);},removeItem:(k:string)=>{slots.delete(k);},slots};};

test('public route keeps only the immutable version and explicit opening options; raw incoming host and forward checks remain available without session or choices',()=>{
  const enabled={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_STAGE:'development',FLOWME_ALPHA_TU_BACKEND:'memory'};
  assert(allowsPublicFixture(enabled));assert(!allowsPublicFixture({...enabled,FLOWME_ALPHA_TU_PUBLIC:undefined}));
  assert(!allowsPublicFixture({...enabled,FLOWME_ALPHA_TU_BACKEND:'remote',FLOWME_ALPHA_TU_PUBLIC_APPROVAL:'approved'}));
  assert(!allowsPublicFixture({...enabled,VERCEL_ENV:'production'}));
  assert.equal(publicRoute(flowId,{version:versionId,take:'1',again:'1',anchor:'2027-01-03',name:'비공개'}),'/alpha/f/'+flowId+'?version='+versionId+'&take=1&again=1');
  assert.equal(publicRoute('existing-legacy-slug',{}),null);
  assert.equal(publicRoute(flowId,{version:['bad']}),null);
  assert.equal(anonymousRequest('/alpha/f/'+flowId,new Headers({host:'someone.example'})),null);
  const input=new Headers({host:'localhost:3104',forwarded:'for=192.0.2.1',cookie:'synthetic-cookie',authorization:'synthetic',
    origin:'https://elsewhere.invalid','x-forwarded-proto':'https'});
  const request=anonymousRequest(publicRoute(flowId,{anchor:choice.anchor})!,input)!;
  assert.equal(request.url,'http://localhost:3104/alpha/f/'+flowId);
  assert.equal(request.headers.get('forwarded'),'for=192.0.2.1');assert.equal(request.headers.get('origin'),input.get('origin'));
  assert(!request.headers.has('cookie')&&!request.headers.has('authorization'));
});
test('anonymous first screen renders the publication in order without a registration gate, private fields or fabricated ratings',()=>{
  const output=render(PublicFlowPage,{flow:{...flow,privateMemo:'보이면 안 되는 계정 글'},config:null});
  for(const word of ['이사 준비','합성 작성자','할 일 6개','합성 기관 원문','나만 보여요','14일 전','가져가기'])assert(output.includes(word),word);
  assert(output.indexOf('준비 시작')<output.indexOf('서류 확인'));
  assert.doesNotMatch(output,/가입·로그인|별점|가져간 사람|보이면 안 되는 계정 글/);
  const dates=render(FlowReading,{flow,anchor:choice.anchor,today});
  assert.match(dates,/2027년/);assert.match(dates,/이미 지난 일/);assert.match(dates,/단계 원문/);
  for(const bad of ['javascript:alert(0)','https://private@example.invalid/'])assert.equal(safeSource(bad),null);
});
test('the approved canonical URL renders the requested immutable publication directly without viewer auth or device dates; unapproved and private rows stay closed',async()=>{
  const active={FLOWME_ALPHA_TU:'enabled',FLOWME_ALPHA_TU_PUBLIC:'enabled',FLOWME_ALPHA_TU_PUBLIC_APPROVAL:'approved'};
  let reads=0;
  const read=async(id:string,request:Request,v?:string)=>{
    reads++;assert.equal(id,flowId);assert.equal(v,versionId);
    assert.deepEqual(Array.from(request.headers.keys()),[]);
    assert.equal(new URL(request.url).search,'');return flow;
  };
  const noIncoming=async()=>assert.fail('approved route must not read cookies or incoming headers');
  const query={version:versionId,anchor:'2027-01-03',take:'1'};
  assert.deepEqual(await canonicalPublic(flowId,query,active,noIncoming,read),{kind:'page',flow});
  assert.equal(await canonicalPublic(flowId,query,{...active,FLOWME_ALPHA_TU_PUBLIC_APPROVAL:''},noIncoming,read),null);
  assert.equal(await canonicalPublic(flowId,query,{...active,FLOWME_ALPHA_TU:''},noIncoming,read),null);
  assert.equal(await canonicalPublic('other-old-slug',query,active,noIncoming,read),null);assert.equal(reads,1);
  assert.equal(await canonicalPublic(flowId,query,active,noIncoming,async()=>({...flow,privateMemo:'owner only'})),null);
  const local={...active,FLOWME_ALPHA_TU_BACKEND:'memory',FLOWME_ALPHA_STAGE:'development'};
  const dest=await canonicalPublic(flowId,query,local,async()=>new Headers({host:'localhost:3104',authorization:'synthetic'}),async(_,request)=>{
    assert.equal(request.headers.get('host'),'localhost:3104');assert(!request.headers.has('authorization'));
    return flow;
  });
  assert.deepEqual(dest,{kind:'redirect',path:'/alpha/f/'+flowId+'?version='+versionId+'&take=1'});
});
test('browser-held choices round-trip only the current flow version and preserve an empty anchor and partial range',()=>{
  const store=memory(),selected:TakeChoice={anchor:null,selected:['early','month'],past:{early:{action:'done'}}};
  saveChoice(flow,selected,store,10);assert.deepEqual(recoverChoice(flow,store),selected);
  assert.deepEqual(Object.keys(JSON.parse(store.getItem(choiceKey(flowId))!)).sort(),['anchor','at','past','range','versionId']);
  assert.deepEqual(recoverChoice({...flow,versionId:'next'},store),freshChoice(flow));
  assert.deepEqual(normalizeChoice({...selected,selected:['month']}).past,{});
  store.setItem(choiceKey(flowId),'{broken');assert.deepEqual(recoverChoice(flow,store),freshChoice(flow));
});
test('the original public tab resumes the saved selection after synthetic sign-in and a late old authentication read cannot reopen a previous account',async()=>{
  const storage=memory(),events=new EventTarget(),seen:(string|null)[]=[];
  saveChoice(flow,choice,storage);
  let notify:(event:string,session:unknown)=>void=()=>{},resolveRead:(value:unknown)=>void=()=>{};
  let cancelled=false;
  const auth={onAuthStateChange(fn:typeof notify){notify=fn;return {data:{subscription:{unsubscribe(){cancelled=true;}}}};},
    getSession(){return new Promise(resolve=>{resolveRead=resolve;});}};
  const close=watchFlowUser(auth as Parameters<typeof watchFlowUser>[0],events as Window,id=>seen.push(id));
  const session=(id:string)=>({user:{id,is_anonymous:false},access_token:'local-fixture'});
  notify('INITIAL_SESSION',null);events.dispatchEvent(new Event('focus'));
  notify('SIGNED_IN',session('owner-a'));
  resolveRead({data:{session:null},error:null});await Promise.resolve();assert.equal(seen.at(-1),'owner-a');
  assert.deepEqual(recoverChoice(flow,storage),choice);
  const change=Object.assign(new Event('storage'),{key:ALPHA_AUTH_STORAGE_KEY,newValue:JSON.stringify(session('owner-b'))});
  events.dispatchEvent(change);assert.equal(seen.at(-1),null);
  notify('SIGNED_IN',session('owner-b'));resolveRead({data:{session:session('owner-a')},error:null});await Promise.resolve();
  assert.equal(seen.at(-1),'owner-b');close();notify('SIGNED_IN',session('owner-a'));assert(cancelled);assert.equal(seen.at(-1),'owner-b');
});
test('late actions and unbounded imports show editable choices; clipping, reordering and place counts follow the same projection',()=>{
  const late={...flow,steps:[-9,-8,-7,-6,2].map((n,i)=>step('id'+i,'할 일 '+i,'day',n))};
  // The anchor is today here, so a past step can go no later than today (the anchor of a Flow counted back from it).
  const pick={...freshChoice(late),anchor:today,past:{id0:{action:'date' as const,day:today}}};
  assert.throws(()=>resolveFlowSelection(late,{...pick,past:{id0:{action:'date',day:addDays(today,1)}}},today));
  const page=render(PastSteps,{flow:late,choice:pick,today,onChange:()=>{}});
  for(const label of ['이미 지난 할 일 4개','모두 오늘로','모두 했어요','하루에 하나씩 나눠 놓기','날짜 고르기','빼기'])assert(page.includes(label),label);
  // flow-import-v1 (11/22): a past step may go up to the anchor of a Flow counted back from it, not only before the next step.
  assert(page.includes('max="'+today+'"'));assert(page.includes('min="2026-12-30"'));
  const undated=freshChoice(late);assert.deepEqual(placement(late,undated,today),[{date:null,end:null,count:5}]);
  assert.equal(placement(late,pick,today).reduce((sum,row)=>sum+row.count,0),resolveFlowSelection(late,pick,today).steps.length);
});
test('each selected weekly/monthly span agrees in preview and actual calendar while deadline, undated count, and unaffected span remain',()=>{
  const source=publicCalendarSource(flow,choice,today)!;
  const complete=buildPublicCalendar(source);
  assert.equal(complete.spans.length,2);assert.equal(complete.omittedUndated,1);
  const weekly=complete.spans.find(s=>s.id.startsWith('week:'))!,monthly=complete.spans.find(s=>s.id.startsWith('month:'))!;
  const result=buildPublicCalendar(source,{omitSpans:[weekly.id]});
  assert.equal(result.eventCount,complete.eventCount-1);assert.equal(result.preview.length,result.eventCount);
  const flat=result.text.replace(/\r\n /g,'');assert(!flat.includes('SUMMARY:'+weekly.title));assert(flat.includes('SUMMARY:'+monthly.title));assert(flat.includes('SUMMARY:마감: 달 정리'));
  assert.equal(flat.match(/BEGIN:VEVENT/g)?.length,result.eventCount);
  assert.equal(result.periodGroups,2);assert.equal(result.omittedUndated,complete.omittedUndated);
  const preview=render(OutputPreview,{format:'calendar',flow,choice,today,back:()=>{}});
  for(const span of complete.spans)assert(preview.includes(span.from+' ~ '+span.to));
  assert(!preview.includes('메모 글 복사'));
  const asMemo=render(OutputPreview,{format:'memo',flow,choice:{...choice,anchor:null},today,back:()=>{}});
  assert(asMemo.includes('원문 주의'));assert(asMemo.includes('https://example.invalid/original'));assert.doesNotMatch(asMemo,/캘린더 파일 받기/);
});
test('duplicate attempts use the same request for this owner/version; an unconfirmed previous choice cannot be replaced with another write',()=>{
  const s=memory(),intent={kind:'import.create' as const,epoch:1,flowId,versionId,folderName:'이사',choice,today};
  const a=durableRequest(intent,'owner-a',s),again=durableRequest({...intent},'owner-a',s);
  assert.equal(a.requestId,again.requestId);assert.throws(()=>durableRequest({...intent,folderName:'다른 시도'},'owner-a',s),/pending/);
  assert.notEqual(durableRequest(intent,'owner-b',s).requestId,a.requestId);
  s.removeItem('owner-a');assert.notEqual(durableRequest(intent,'owner-a',s).requestId,a.requestId);
  const row={id:'import-a',flowId,versionId,folderId:'folder-a',seq:12,undone:false};
  const state={importId:row.id,folderId:row.folderId,epoch:2,affected:6,imports:[row]} as FlowState;
  assert.equal(importReceipt(state,flow).affected,6);
  assert.throws(()=>importReceipt({...state,folderId:'other'},flow));
  assert.throws(()=>importReceipt({...state,affected:undefined},flow));
});
test('repeat import suggests a fresh folder name and an anchor that actually contains today for first day, week or month',()=>{
  for(const unit of ['day','week','month'] as const){
    const single={...flow,steps:[step('first','첫 일',unit,-2)]};
    const anchor=suggestedAnchor(single,today);
    const day=resolveFlowSelection(single,{...freshChoice(single),anchor},today).steps[0].date!;
    assert(day<=today);
    if(unit==='day')assert.equal(day,today);if(unit==='week')assert(today<=addDays(day,6));if(unit==='month')assert.equal(day.slice(0,7),today.slice(0,7));
  }
  assert.equal(nextFolderName('이사 준비',[' 이사   준비 ','이사 준비 (둘째)']),'이사 준비 (셋째)');
  assert(nextFolderName('a'.repeat(100),['a'.repeat(100)]).length<=100);assert(duration(flow));
});
test('next14c r2 #1: 400 invalid reply from an older handler shows failure copy and never claims anything was saved',()=>{
  const msg=importErrorText(Error('invalid'));
  assert.match(msg,/가져오지 못했어요/);
  assert.throws(()=>importReceipt({epoch:1,cursor:0,flows:[],imports:[],folderNames:[],dayCounts:{}},flow));
});
